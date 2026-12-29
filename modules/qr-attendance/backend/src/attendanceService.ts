import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { emitToUsers } from '../../../communication/backend/src/wsHub.js';
import { AttendanceRecord } from '../../../dev-student/database/models/AttendanceRecord.js';
import { CourseOffering } from '../../../dev-student/database/models/CourseOffering.js';
import { StudentEnrollment } from '../../../dev-student/database/models/StudentEnrollment.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import { TimetableSlot } from '../../../dev-student/database/models/TimetableSlot.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { getModulePolicyValue } from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { CourseTeachingBinding } from '../../../shivank-faculty/database/models/CourseTeachingBinding.js';
import { FacultyAttendanceSession } from '../../../shivank-faculty/database/models/FacultyAttendanceSession.js';
import { computeSessionAttendanceDeltas } from '../../../shivank-faculty/backend/src/facultyAcademicPolicy.js';
import { getAttendanceWindowStatus } from '../../../shivank-faculty/backend/src/facultyAcademicService.js';
import { requireFacultyContext } from '../../../shivank-faculty/backend/src/facultyService.js';
import { CampusBuilding } from '../../database/models/CampusBuilding.js';
import { QrAttendanceRecord } from '../../database/models/QrAttendanceRecord.js';
import { QrAttendanceSession } from '../../database/models/QrAttendanceSession.js';
import {
  DEFAULT_RADIUS_METERS,
  haversineMeters,
  parseOpaqueToken,
  POOR_GPS_ACCURACY_METERS,
  resolveLocationRefSource,
  selectRandomSpotCheck,
  type QrFlag,
} from '../../shared/qrCrypto.js';
import type {
  CampusBuildingDto,
  MarkAttendanceResultDto,
  QrRecordDto,
  QrScanMode,
  QrScanPhase,
  QrSessionSummaryDto,
  TeacherSessionDetailDto,
  TeacherTodayScheduleItemDto,
  UnscannedStudentDto,
} from '../../shared/types.js';
import { generateSessionSecret, verifyQrToken, verifySessionPin } from './cryptoService.js';
import {
  getClockInTimeZone,
  matchBuildingForRoom,
  parseClockToMinutes,
  resolveTimetableSlotForNow,
  type TimetableSlotLike,
} from './timetableSync.js';

export class QrAttendanceError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const ADMIN_WIDE_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL']);
const BUILDING_ADMIN_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN']);
const SUPERVISOR_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD']);

function hasRole(actor: Actor, allowed: Set<string>): boolean {
  return actor.assignments.some((a) => allowed.has(a.role));
}

function actorDepartmentIds(actor: Actor): string[] {
  return actor.assignments
    .map((a) => a.departmentId)
    .filter((id): id is string => Boolean(id && mongoose.isValidObjectId(id)));
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function assertObjectId(id: string, label: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new QrAttendanceError(400, `Invalid ${label}.`);
  }
}

async function writeSystemAudit(
  actor: Actor,
  action: string,
  summary: string,
  targetId?: string,
  targetLabel?: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await AuditLog.create({
    action,
    actorId: actor.id,
    actorLabel: actor.loginId,
    targetId,
    targetLabel,
    summary: summary.slice(0, 240),
    metadata,
  });
}

function readDuplicateKeyMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 11000) return null;
  const msg = error instanceof Error ? error.message : '';
  if (msg.includes('deviceHash')) {
    return 'This device has already marked attendance for another student in this session.';
  }
  return 'Attendance is already marked for this student in this session.';
}

/**
 * Purpose: Verify a faculty/admin actor can start or manage QR sessions for the specified CourseOffering + class/section.
 * Inputs: Actor, courseOfferingId, classId, section.
 * Outputs: CourseOffering doc, normalized classId, normalized section.
 * Side Effects: Reads CourseOffering and CourseTeachingBinding.
 */
async function authorizeCourseForTeacher(
  actor: Actor,
  courseOfferingId: string,
  classId: string,
  section = 'A',
) {
  assertObjectId(courseOfferingId, 'course offering ID');
  const course = await CourseOffering.findOne({ _id: courseOfferingId, deletedAt: null }).lean();
  if (!course) throw new QrAttendanceError(404, 'Course offering not found.');

  const normClass = classId.trim().toUpperCase();
  const normSection = section.trim().toUpperCase() || 'A';

  if (hasRole(actor, ADMIN_WIDE_ROLES)) {
    return { course, normClass, normSection };
  }

  const deptIds = actorDepartmentIds(actor);
  const isDeptSupervisor =
    actor.assignments.some((a) => a.role === 'DEAN' || a.role === 'HOD') &&
    deptIds.includes(String(course.departmentId));
  const binding = await CourseTeachingBinding.findOne({
    courseOfferingId: course._id,
    classId: normClass,
    section: normSection,
    deletedAt: null,
  }).lean();
  const isBoundTeacher = binding && String(binding.currentFacultyUserId) === actor.id;
  const isNameMatchedFallback =
    !binding && course.facultyName.trim().toLowerCase() === actor.displayName.trim().toLowerCase();
  const isClassMentor = actor.assignments.some(
    (a) => a.role === 'CLASS_MENTOR' && (a.classId ?? '').trim().toUpperCase() === normClass,
  );

  if (!isDeptSupervisor && !isBoundTeacher && !isNameMatchedFallback && !isClassMentor) {
    throw new QrAttendanceError(403, 'You are not assigned to this course and class/section.');
  }

  return { course, normClass, normSection };
}

/**
 * Purpose: Verify a teacher/supervisor actor can access or mutate an existing QrAttendanceSession.
 * Inputs: Actor, sessionId, optional selectSecret flag (only for active owner resume).
 * Outputs: Mongoose QrAttendanceSession document.
 * Side Effects: Reads QrAttendanceSession.
 */
async function authorizeSessionAccess(actor: Actor, sessionId: string, selectSecret = false) {
  assertObjectId(sessionId, 'session ID');
  const query = QrAttendanceSession.findOne({ _id: sessionId, deletedAt: null });
  if (selectSecret) query.select('+sessionSecret');
  const session = await query;
  if (!session) throw new QrAttendanceError(404, 'Attendance session not found.');

  if (hasRole(actor, ADMIN_WIDE_ROLES)) return session;
  if (String(session.teacherUserId) === actor.id) return session;
  const deptIds = actorDepartmentIds(actor);
  if (
    actor.assignments.some((a) => a.role === 'DEAN' || a.role === 'HOD') &&
    deptIds.includes(String(session.departmentId))
  ) {
    return session;
  }
  throw new QrAttendanceError(403, 'You do not have permission to manage this attendance session.');
}

/**
 * Purpose: Resolve enrolled students for a CourseOffering + classId, preferring StudentEnrollment and falling back to classId when no enrollment records exist.
 * Inputs: courseOfferingId and normalized classId.
 * Outputs: Array of active UnscannedStudentDto items sorted by rollNumber.
 * Side Effects: Reads StudentEnrollment and StudentProfile.
 */
async function getCourseRoster(
  courseOfferingId: mongoose.Types.ObjectId | string,
  classId: string,
): Promise<UnscannedStudentDto[]> {
  const enrolledRows = await StudentEnrollment.find({
    courseOfferingId,
    status: 'enrolled',
    deletedAt: null,
  })
    .select('studentId')
    .lean();

  if (enrolledRows.length > 0) {
    const studentIds = enrolledRows.map((e) => e.studentId);
    const profiles = await StudentProfile.find({
      studentId: { $in: studentIds },
      status: 'active',
      deletedAt: null,
    })
      .select('studentId rollNumber fullName')
      .sort({ rollNumber: 1 })
      .lean();
    return profiles.map((p) => ({
      studentId: p.studentId,
      rollNumber: p.rollNumber,
      fullName: p.fullName,
    }));
  }

  const classProfiles = await StudentProfile.find({
    classId: classId.trim().toUpperCase(),
    status: 'active',
    deletedAt: null,
  })
    .select('studentId rollNumber fullName')
    .sort({ rollNumber: 1 })
    .lean();

  return classProfiles.map((p) => ({
    studentId: p.studentId,
    rollNumber: p.rollNumber,
    fullName: p.fullName,
  }));
}

function mapRecordDto(doc: {
  _id: unknown;
  sessionId: unknown;
  studentId: string;
  rollNumber: string;
  studentName: string;
  status: string;
  source: string;
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
  scanMeta?: {
    distanceMeters?: number | null;
    accuracyMeters?: number | null;
    mode?: string | null;
  } | null;
  flags?: string[];
  riskScore?: number;
  spotCheckStatus?: string;
  auditLog?: Array<{
    action: string;
    byUserId: unknown;
    byLabel: string;
    reason?: string;
    timestamp: Date;
  }>;
}): QrRecordDto {
  return {
    id: String(doc._id),
    sessionId: String(doc.sessionId),
    studentId: doc.studentId,
    rollNumber: doc.rollNumber,
    studentName: doc.studentName,
    status: doc.status as QrRecordDto['status'],
    source: doc.source as QrRecordDto['source'],
    checkInAt: doc.checkInAt ? new Date(doc.checkInAt).toISOString() : null,
    checkOutAt: doc.checkOutAt ? new Date(doc.checkOutAt).toISOString() : null,
    distanceMeters: doc.scanMeta?.distanceMeters ?? null,
    accuracyMeters: doc.scanMeta?.accuracyMeters ?? null,
    mode: doc.scanMeta?.mode ?? 'STANDARD',
    flags: [...(doc.flags ?? [])],
    riskScore: doc.riskScore ?? 0,
    spotCheckStatus: (doc.spotCheckStatus ?? 'NONE') as QrRecordDto['spotCheckStatus'],
    auditLog: (doc.auditLog ?? []).map((entry) => ({
      action: entry.action,
      byUserId: String(entry.byUserId),
      byLabel: entry.byLabel,
      reason: entry.reason ?? '',
      timestamp: new Date(entry.timestamp).toISOString(),
    })),
  };
}

/**
 * Purpose: Build rich QrSessionSummaryDto with live counts by joining course, department, teacher, and record aggregates.
 * Inputs: Lean or hydrated QrAttendanceSession document.
 * Outputs: QrSessionSummaryDto.
 * Side Effects: Reads CourseOffering, Department, User, and QrAttendanceRecord counts.
 */
type SummarySessionInput = {
  _id: unknown;
  courseOfferingId: unknown;
  departmentId: unknown;
  classId: string;
  section: string;
  semester: number;
  date: string;
  topic?: string;
  teacherUserId: unknown;
  status: string;
  scanMode: string;
  phase: string;
  strictTwoFrame: boolean;
  pinEnabled: boolean;
  locationRef: {
    source: string;
    lat?: number | null;
    lng?: number | null;
    accuracy?: number | null;
    buildingId?: unknown;
    buildingName?: string;
    radiusMeters: number;
  };
  scheduleRef?: {
    timetableSlotId?: unknown;
    dayOfWeek?: string;
    scheduledStartTime?: string;
    scheduledEndTime?: string;
    room?: string;
    slotType?: string;
  } | null;
  startedAt: Date;
  lockedAt?: Date | null;
  submittedAt?: Date | null;
  enrolledCount: number;
  spotCheckStudentIds?: string[];
};

/**
 * Purpose: Batch-build QrSessionSummaryDto[] for any number of sessions using exactly 4 MongoDB queries (eliminating 4N N+1 round trips on slow networks).
 * Inputs: Array of QrAttendanceSession documents.
 * Outputs: Ordered array of QrSessionSummaryDto.
 * Side Effects: Runs 4 parallel read queries (CourseOffering, Department, User, and QrAttendanceRecord aggregate).
 */
async function batchBuildSessionSummaries(sessions: SummarySessionInput[]): Promise<QrSessionSummaryDto[]> {
  if (sessions.length === 0) return [];

  const sessionIds = sessions.map((s) => new mongoose.Types.ObjectId(String(s._id)));
  const courseIds = Array.from(new Set(sessions.map((s) => String(s.courseOfferingId))));
  const deptIds = Array.from(new Set(sessions.map((s) => String(s.departmentId))));
  const teacherIds = Array.from(new Set(sessions.map((s) => String(s.teacherUserId))));

  const [courses, depts, teachers, recordStats] = await Promise.all([
    CourseOffering.find({ _id: { $in: courseIds } }).select('courseCode title').lean(),
    Department.find({ _id: { $in: deptIds } }).select('code name').lean(),
    User.find({ _id: { $in: teacherIds } }).select('displayName').lean(),
    QrAttendanceRecord.aggregate<{
      _id: mongoose.Types.ObjectId;
      presentCount: number;
      pendingCheckoutCount: number;
      absentCount: number;
      flaggedCount: number;
      proxyCount: number;
    }>([
      { $match: { sessionId: { $in: sessionIds } } },
      {
        $project: {
          sessionId: 1,
          isPresent: { $cond: [{ $eq: ['$status', 'PRESENT'] }, 1, 0] },
          isPending: { $cond: [{ $eq: ['$status', 'PENDING_CHECKOUT'] }, 1, 0] },
          isAbsent: { $cond: [{ $eq: ['$status', 'ABSENT'] }, 1, 0] },
          isFlagged: {
            $cond: [
              { $gt: [{ $size: { $setIntersection: [{ $ifNull: ['$flags', []] }, ['OUTSIDE_RADIUS', 'FLAGGED_PROXY', 'GEO_UNAVAILABLE']] } }, 0] },
              1,
              0,
            ],
          },
          isProxy: { $cond: [{ $in: ['FLAGGED_PROXY', { $ifNull: ['$flags', []] }] }, 1, 0] },
        },
      },
      {
        $group: {
          _id: '$sessionId',
          presentCount: { $sum: '$isPresent' },
          pendingCheckoutCount: { $sum: '$isPending' },
          absentCount: { $sum: '$isAbsent' },
          flaggedCount: { $sum: '$isFlagged' },
          proxyCount: { $sum: '$isProxy' },
        },
      },
    ]),
  ]);

  const courseMap = new Map(courses.map((c) => [String(c._id), c]));
  const deptMap = new Map(depts.map((d) => [String(d._id), d]));
  const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));
  const statsMap = new Map(recordStats.map((st) => [String(st._id), st]));

  return sessions.map((session) => {
    const course = courseMap.get(String(session.courseOfferingId));
    const dept = deptMap.get(String(session.departmentId));
    const teacher = teacherMap.get(String(session.teacherUserId));
    const st = statsMap.get(String(session._id));
    return {
      id: String(session._id),
      courseOfferingId: String(session.courseOfferingId),
      courseCode: course?.courseCode ?? '',
      courseTitle: course?.title ?? '',
      departmentId: String(session.departmentId),
      departmentCode: dept?.code ?? '',
      departmentName: dept?.name ?? '',
      classId: session.classId,
      section: session.section,
      semester: session.semester,
      date: session.date,
      topic: session.topic ?? '',
      teacherUserId: String(session.teacherUserId),
      teacherName: teacher?.displayName ?? '',
      status: session.status as QrSessionSummaryDto['status'],
      scanMode: session.scanMode as QrSessionSummaryDto['scanMode'],
      phase: session.phase as QrSessionSummaryDto['phase'],
      strictTwoFrame: Boolean(session.strictTwoFrame),
      pinEnabled: Boolean(session.pinEnabled),
      locationRef: {
        source: session.locationRef.source as QrSessionSummaryDto['locationRef']['source'],
        lat: session.locationRef.lat ?? null,
        lng: session.locationRef.lng ?? null,
        accuracy: session.locationRef.accuracy ?? null,
        buildingId: session.locationRef.buildingId ? String(session.locationRef.buildingId) : null,
        buildingName: session.locationRef.buildingName ?? '',
        radiusMeters: session.locationRef.radiusMeters,
      },
      scheduleRef: session.scheduleRef
        ? {
            timetableSlotId: session.scheduleRef.timetableSlotId ? String(session.scheduleRef.timetableSlotId) : null,
            dayOfWeek: session.scheduleRef.dayOfWeek ?? '',
            scheduledStartTime: session.scheduleRef.scheduledStartTime ?? '',
            scheduledEndTime: session.scheduleRef.scheduledEndTime ?? '',
            room: session.scheduleRef.room ?? '',
            slotType: (session.scheduleRef.slotType ?? '') as '' | 'lecture' | 'lab' | 'tutorial',
          }
        : undefined,
      startedAt: new Date(session.startedAt).toISOString(),
      lockedAt: session.lockedAt ? new Date(session.lockedAt).toISOString() : null,
      submittedAt: session.submittedAt ? new Date(session.submittedAt).toISOString() : null,
      enrolledCount: session.enrolledCount,
      presentCount: st?.presentCount ?? 0,
      pendingCheckoutCount: st?.pendingCheckoutCount ?? 0,
      absentCount: st?.absentCount ?? 0,
      flaggedCount: st?.flaggedCount ?? 0,
      proxyCount: st?.proxyCount ?? 0,
      spotCheckStudentIds: [...(session.spotCheckStudentIds ?? [])],
    };
  });
}

async function buildSessionSummary(session: SummarySessionInput): Promise<QrSessionSummaryDto> {
  const [summary] = await batchBuildSessionSummaries([session]);
  return summary;
}

/**
 * Purpose: Build full teacher/review detail payload including records, spot-check subset, flagged rows, and unscanned students.
 * Inputs: Session document and optional includeSecret flag.
 * Outputs: TeacherSessionDetailDto.
 * Side Effects: Reads QrAttendanceRecord and roster.
 */
async function buildTeacherSessionDetail(
  session: Parameters<typeof buildSessionSummary>[0] & { sessionSecret?: string },
  includeSecret = false,
): Promise<TeacherSessionDetailDto> {
  const [summary, rawRecords, roster] = await Promise.all([
    buildSessionSummary(session),
    QrAttendanceRecord.find({ sessionId: session._id }).sort({ riskScore: -1, createdAt: -1 }).lean(),
    getCourseRoster(String(session.courseOfferingId), session.classId),
  ]);

  const records = rawRecords.map(mapRecordDto);
  const scannedIds = new Set(records.map((r) => r.studentId));
  const spotSet = new Set(summary.spotCheckStudentIds);

  const spotCheckRecords = records.filter((r) => spotSet.has(r.studentId) || r.spotCheckStatus !== 'NONE');
  const flaggedRecords = records.filter((r) =>
    r.flags.some((f) => f === 'OUTSIDE_RADIUS' || f === 'FLAGGED_PROXY' || f === 'GEO_UNAVAILABLE' || f === 'MISSING_CHECKOUT'),
  );
  const unscannedStudents = roster.filter((student) => !scannedIds.has(student.studentId));

  return {
    session: summary,
    ...(includeSecret && session.sessionSecret ? { sessionSecret: session.sessionSecret } : {}),
    records,
    spotCheckRecords,
    flaggedRecords,
    unscannedStudents,
  };
}

// ---------------------------------------------------------------------------
// Campus Building CRUD
// ---------------------------------------------------------------------------

/**
 * Purpose: List campus buildings with GPS coordinates for geofence fallback selection and Admin management.
 * Inputs: Optional includeInactive flag.
 * Outputs: Array of CampusBuildingDto.
 * Side Effects: Reads CampusBuilding collection.
 */
export async function listCampusBuildings(includeInactive = false): Promise<CampusBuildingDto[]> {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (!includeInactive) filter.status = 'active';
  const rows = await CampusBuilding.find(filter).sort({ code: 1 }).lean();
  return rows.map((b) => ({
    id: String(b._id),
    code: b.code,
    name: b.name,
    departmentId: b.departmentId ? String(b.departmentId) : null,
    lat: b.lat,
    lng: b.lng,
    defaultRadiusMeters: b.defaultRadiusMeters,
    roomPrefixes: [...(b.roomPrefixes ?? [])],
    status: b.status,
  }));
}

export async function createCampusBuilding(
  actor: Actor,
  input: {
    code: string;
    name: string;
    departmentId?: string | null;
    lat: number;
    lng: number;
    defaultRadiusMeters?: number;
    roomPrefixes?: string[];
  },
): Promise<CampusBuildingDto> {
  if (!hasRole(actor, BUILDING_ADMIN_ROLES)) {
    throw new QrAttendanceError(403, 'Only IT Cell Admin, Principal, or Dean can manage campus buildings.');
  }
  const departmentId = input.departmentId && mongoose.isValidObjectId(input.departmentId) ? input.departmentId : null;
  try {
    const created = await CampusBuilding.create({
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      departmentId,
      lat: input.lat,
      lng: input.lng,
      defaultRadiusMeters: input.defaultRadiusMeters ?? DEFAULT_RADIUS_METERS,
      roomPrefixes: (input.roomPrefixes ?? []).map((p) => p.trim().toUpperCase()).filter(Boolean),
    });
    await writeSystemAudit(actor, 'QR_BUILDING_CREATED', `Added campus building ${created.code} (${created.name}).`, String(created._id), created.code);
    return {
      id: String(created._id),
      code: created.code,
      name: created.name,
      departmentId: created.departmentId ? String(created.departmentId) : null,
      lat: created.lat,
      lng: created.lng,
      defaultRadiusMeters: created.defaultRadiusMeters,
      roomPrefixes: [...created.roomPrefixes],
      status: created.status,
    };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      throw new QrAttendanceError(409, 'A building with this code already exists.');
    }
    throw error;
  }
}

export async function updateCampusBuilding(
  actor: Actor,
  id: string,
  patch: {
    name?: string;
    departmentId?: string | null;
    lat?: number;
    lng?: number;
    defaultRadiusMeters?: number;
    roomPrefixes?: string[];
    status?: 'active' | 'inactive';
  },
): Promise<CampusBuildingDto> {
  if (!hasRole(actor, BUILDING_ADMIN_ROLES)) {
    throw new QrAttendanceError(403, 'Only IT Cell Admin, Principal, or Dean can manage campus buildings.');
  }
  assertObjectId(id, 'building ID');
  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = patch.name.trim();
  if (patch.departmentId !== undefined) {
    update.departmentId = patch.departmentId && mongoose.isValidObjectId(patch.departmentId) ? patch.departmentId : null;
  }
  if (patch.lat !== undefined) update.lat = patch.lat;
  if (patch.lng !== undefined) update.lng = patch.lng;
  if (patch.defaultRadiusMeters !== undefined) update.defaultRadiusMeters = patch.defaultRadiusMeters;
  if (patch.roomPrefixes !== undefined) {
    update.roomPrefixes = patch.roomPrefixes.map((p) => p.trim().toUpperCase()).filter(Boolean);
  }
  if (patch.status !== undefined) update.status = patch.status;

  const updated = await CampusBuilding.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: update },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) throw new QrAttendanceError(404, 'Campus building not found.');
  await writeSystemAudit(actor, 'QR_BUILDING_UPDATED', `Updated campus building ${updated.code}.`, String(updated._id), updated.code);
  return {
    id: String(updated._id),
    code: updated.code,
    name: updated.name,
    departmentId: updated.departmentId ? String(updated.departmentId) : null,
    lat: updated.lat,
    lng: updated.lng,
    defaultRadiusMeters: updated.defaultRadiusMeters,
    roomPrefixes: [...(updated.roomPrefixes ?? [])],
    status: updated.status,
  };
}

export async function deleteCampusBuilding(actor: Actor, id: string): Promise<void> {
  if (!hasRole(actor, BUILDING_ADMIN_ROLES)) {
    throw new QrAttendanceError(403, 'Only IT Cell Admin, Principal, or Dean can delete campus buildings.');
  }
  assertObjectId(id, 'building ID');
  const deleted = await CampusBuilding.findOneAndUpdate(
    { _id: id, deletedAt: null },
    { $set: { deletedAt: new Date(), status: 'inactive' } },
    { new: true },
  ).lean();
  if (!deleted) throw new QrAttendanceError(404, 'Campus building not found.');
  await writeSystemAudit(actor, 'QR_BUILDING_DELETED', `Archived campus building ${deleted.code}.`, String(deleted._id), deleted.code);
}

// ---------------------------------------------------------------------------
// Teacher / Admin Session Lifecycle
// ---------------------------------------------------------------------------

/**
 * Purpose: Return the teacher's live IST today timetable synced from TimetableSlot with auto-matched CampusBuilding
 * (via roomPrefixes), suggested scanMode (DUAL_SCAN for labs), and existing session status.
 * Inputs: Authenticated Actor.
 * Outputs: { dayOfWeek, currentTimeLabel, items: TeacherTodayScheduleItemDto[] }.
 * Side Effects: Reads CourseTeachingBinding, CourseOffering, TimetableSlot, CampusBuilding, and QrAttendanceSession.
 */
export async function getTeacherTodaySchedule(actor: Actor): Promise<{
  dayOfWeek: string;
  currentTimeLabel: string;
  items: TeacherTodayScheduleItemDto[];
}> {
  const now = new Date();
  const { dayOfWeek, minutes, timeLabel } = getClockInTimeZone(now);
  const dateIso = todayIsoDate();

  const bindings = await CourseTeachingBinding.find({
    ...(hasRole(actor, ADMIN_WIDE_ROLES) ? {} : { currentFacultyUserId: actor.id }),
    status: 'active',
    deletedAt: null,
  })
    .limit(100)
    .lean();

  const boundCourseIds = bindings.map((b) => b.courseOfferingId);
  const courseFilter = hasRole(actor, ADMIN_WIDE_ROLES)
    ? { deletedAt: null }
    : {
        deletedAt: null,
        $or: [
          ...(boundCourseIds.length ? [{ _id: { $in: boundCourseIds } }] : []),
          { facultyName: actor.displayName },
        ],
      };

  const [courses, buildings] = await Promise.all([
    CourseOffering.find(courseFilter).select('courseCode title departmentId classId semester').limit(100).lean(),
    listCampusBuildings(false),
  ]);

  if (courses.length === 0) {
    return { dayOfWeek, currentTimeLabel: timeLabel, items: [] };
  }

  const courseByKey = new Map(courses.map((c) => [`${c.classId}:${c.courseCode}:${c.semester}`, c]));
  const sectionByCourse = new Map(bindings.map((b) => [`${String(b.courseOfferingId)}:${b.classId}`, b.section]));

  const slots = await TimetableSlot.find({
    classId: { $in: Array.from(new Set(courses.map((c) => c.classId))) },
    courseCode: { $in: Array.from(new Set(courses.map((c) => c.courseCode))) },
    dayOfWeek,
    deletedAt: null,
  })
    .sort({ startTime: 1 })
    .lean();

  const courseIds = courses.map((c) => c._id);
  const todaySessions = await QrAttendanceSession.find({
    courseOfferingId: { $in: courseIds },
    date: dateIso,
    deletedAt: null,
  })
    .select('courseOfferingId classId section status')
    .lean();
  const sessionMap = new Map(
    todaySessions.map((s) => [`${String(s.courseOfferingId)}:${s.classId}:${s.section}`, s]),
  );

  const items: TeacherTodayScheduleItemDto[] = [];
  for (const s of slots) {
    const course = courseByKey.get(`${s.classId}:${s.courseCode}:${s.semester}`);
    if (!course) continue;
    const startMin = parseClockToMinutes(s.startTime);
    const endMin = parseClockToMinutes(s.endTime);
    const status: TeacherTodayScheduleItemDto['status'] =
      startMin !== null && endMin !== null && minutes >= startMin - 5 && minutes <= endMin + 10
        ? 'LIVE_NOW'
        : startMin !== null && minutes < startMin
          ? 'UPCOMING'
          : 'ENDED';

    const section = sectionByCourse.get(`${String(course._id)}:${course.classId}`) ?? 'A';
    const matchedBuilding = matchBuildingForRoom(s.room, buildings, String(course.departmentId));
    const existing = sessionMap.get(`${String(course._id)}:${course.classId}:${section}`);

    items.push({
      timetableSlotId: String(s._id),
      courseOfferingId: String(course._id),
      courseCode: course.courseCode,
      courseTitle: course.title,
      classId: course.classId,
      section,
      semester: course.semester,
      dayOfWeek: s.dayOfWeek,
      startTime: s.startTime,
      endTime: s.endTime,
      room: s.room,
      slotType: s.slotType,
      status,
      suggestedScanMode: s.slotType === 'lab' ? 'DUAL_SCAN' : 'SINGLE_SCAN',
      autoBuildingId: matchedBuilding?.id ?? null,
      autoBuildingName: matchedBuilding?.name ?? '',
      autoRadiusMeters: matchedBuilding?.defaultRadiusMeters ?? DEFAULT_RADIUS_METERS,
      existingSessionId: existing ? String(existing._id) : null,
      existingSessionStatus: existing ? (existing.status as TeacherTodayScheduleItemDto['existingSessionStatus']) : null,
    });
  }

  return { dayOfWeek, currentTimeLabel: timeLabel, items };
}

/**
 * Purpose: Start a new live anti-proxy QR attendance session, locking TEACHER_GPS (<= 25m) or BUILDING_FIXED fallback and returning the ephemeral 32-byte sessionSecret solely to the teacher client.
 * Inputs: Authenticated Actor and validated start payload.
 * Outputs: TeacherSessionDetailDto including sessionSecret.
 * Side Effects: Inserts QrAttendanceSession and AuditLog; cancels duplicate active session check returns 409 if one is already live for same course/class/section/date.
 */
export async function startQrSession(
  actor: Actor,
  input: {
    courseOfferingId: string;
    classId: string;
    section?: string;
    date?: string;
    topic?: string;
    scanMode?: QrScanMode;
    strictTwoFrame?: boolean;
    pinEnabled?: boolean;
    buildingId?: string;
    radiusMeters?: number;
    gps?: { lat: number; lng: number; accuracy: number } | null;
  },
): Promise<TeacherSessionDetailDto> {
  const { course, normClass, normSection } = await authorizeCourseForTeacher(
    actor,
    input.courseOfferingId,
    input.classId,
    input.section ?? 'A',
  );

  // Optional respect of college-wide attendance window policy controlled by IT_CELL_ADMIN.
  const respectWindow = Boolean(await getModulePolicyValue('qr-attendance', 'respectAttendanceWindow', false));
  if (respectWindow && !hasRole(actor, new Set(['IT_CELL_ADMIN']))) {
    const { manifest } = await requireFacultyContext(actor);
    const windowStatus = await getAttendanceWindowStatus(actor, manifest, String(course._id), normClass, normSection);
    if (!windowStatus.isOpen) {
      throw new QrAttendanceError(403, windowStatus.reason);
    }
  }

  const sessionDate = input.date || todayIsoDate();
  const existingActive = await QrAttendanceSession.findOne({
    courseOfferingId: course._id,
    classId: normClass,
    section: normSection,
    date: sessionDate,
    status: 'ACTIVE',
    deletedAt: null,
  }).lean();
  if (existingActive) {
    throw new QrAttendanceError(409, 'An active QR session already exists for this course and class today.');
  }

  const defaultPolicyRadius = Number(
    await getModulePolicyValue('qr-attendance', 'defaultRadiusMeters', DEFAULT_RADIUS_METERS),
  );

  // Dynamically resolve live TimetableSlot (IST) so any schedule/room change reflects automatically.
  const now = new Date();
  const { dayOfWeek: istDay } = getClockInTimeZone(now);
  const [candidateSlots, activeBuildings, roster] = await Promise.all([
    TimetableSlot.find({
      classId: normClass,
      courseCode: course.courseCode,
      semester: course.semester,
      dayOfWeek: istDay,
      deletedAt: null,
    })
      .sort({ startTime: 1 })
      .lean(),
    listCampusBuildings(false),
    getCourseRoster(course._id, normClass),
  ]);
  const resolvedSchedule = resolveTimetableSlotForNow(candidateSlots as TimetableSlotLike[], now);
  const matchedSlot = resolvedSchedule.slot;
  const scheduleRef = matchedSlot
    ? {
        timetableSlotId: new mongoose.Types.ObjectId(String(matchedSlot._id)),
        dayOfWeek: matchedSlot.dayOfWeek,
        scheduledStartTime: matchedSlot.startTime,
        scheduledEndTime: matchedSlot.endTime,
        room: matchedSlot.room,
        slotType: matchedSlot.slotType,
      }
    : {
        timetableSlotId: null,
        dayOfWeek: istDay,
        scheduledStartTime: '',
        scheduledEndTime: '',
        room: '',
        slotType: '' as const,
      };

  const selectedBuildingDto = input.buildingId && mongoose.isValidObjectId(input.buildingId)
    ? activeBuildings.find((b) => b.id === input.buildingId) ?? null
    : matchBuildingForRoom(matchedSlot?.room ?? '', activeBuildings, String(course.departmentId));

  const fallbackBuilding = selectedBuildingDto
    ? {
        _id: new mongoose.Types.ObjectId(selectedBuildingDto.id),
        lat: selectedBuildingDto.lat,
        lng: selectedBuildingDto.lng,
        name: selectedBuildingDto.name,
        defaultRadiusMeters: selectedBuildingDto.defaultRadiusMeters,
      }
    : null;

  const hasValidTeacherCoords = Boolean(
    input.gps &&
      Number.isFinite(input.gps.lat) &&
      Number.isFinite(input.gps.lng) &&
      Math.abs(input.gps.lat) <= 90 &&
      Math.abs(input.gps.lng) <= 180,
  );
  const source = resolveLocationRefSource(input.gps?.accuracy, hasValidTeacherCoords, Boolean(fallbackBuilding));

  const radiusMeters = Math.max(
    10,
    Math.min(500, input.radiusMeters ?? fallbackBuilding?.defaultRadiusMeters ?? defaultPolicyRadius ?? DEFAULT_RADIUS_METERS),
  );

  const locationRef =
    source === 'TEACHER_GPS' && input.gps
      ? {
          source: 'TEACHER_GPS' as const,
          lat: input.gps.lat,
          lng: input.gps.lng,
          accuracy: Math.round(input.gps.accuracy * 10) / 10,
          buildingId: fallbackBuilding?._id ?? null,
          buildingName: fallbackBuilding?.name ?? '',
          radiusMeters,
        }
      : source === 'BUILDING_FIXED' && fallbackBuilding
        ? {
            source: 'BUILDING_FIXED' as const,
            lat: fallbackBuilding.lat,
            lng: fallbackBuilding.lng,
            accuracy: null,
            buildingId: fallbackBuilding._id,
            buildingName: fallbackBuilding.name,
            radiusMeters,
          }
        : {
            source: 'NONE' as const,
            lat: null,
            lng: null,
            accuracy: null,
            buildingId: null,
            buildingName: '',
            radiusMeters,
          };

  const sessionSecret = generateSessionSecret();

  const created = await QrAttendanceSession.create({
    courseOfferingId: course._id,
    departmentId: course.departmentId,
    classId: normClass,
    section: normSection,
    semester: course.semester,
    date: sessionDate,
    topic: (input.topic ?? '').trim(),
    teacherUserId: actor.id,
    sessionSecret,
    status: 'ACTIVE',
    scanMode: input.scanMode ?? resolvedSchedule.suggestedScanMode,
    phase: 'CHECK_IN',
    strictTwoFrame: Boolean(input.strictTwoFrame),
    pinEnabled: Boolean(input.pinEnabled),
    locationRef,
    scheduleRef,
    startedAt: now,
    enrolledCount: roster.length,
  });

  await writeSystemAudit(
    actor,
    'QR_SESSION_STARTED',
    `Started live QR session for ${course.courseCode} (${normClass}-${normSection}) [${locationRef.source}].`,
    String(created._id),
    `${course.courseCode} ${sessionDate}`,
    { scanMode: created.scanMode, strictTwoFrame: created.strictTwoFrame, pinEnabled: created.pinEnabled },
  );

  const hydrated = created.toObject();
  return buildTeacherSessionDetail({ ...hydrated, sessionSecret }, true);
}

/**
 * Purpose: Resume the teacher's latest ACTIVE or LOCKED QR session on page reload.
 * Inputs: Authenticated Actor.
 * Outputs: TeacherSessionDetailDto (with sessionSecret if ACTIVE) or null.
 * Side Effects: Reads QrAttendanceSession.
 */
export async function getActiveSessionForTeacher(actor: Actor): Promise<TeacherSessionDetailDto | null> {
  const session = await QrAttendanceSession.findOne({
    teacherUserId: actor.id,
    status: { $in: ['ACTIVE', 'LOCKED'] },
    deletedAt: null,
  })
    .select('+sessionSecret')
    .sort({ createdAt: -1 })
    .lean();
  if (!session) return null;
  return buildTeacherSessionDetail(session, session.status === 'ACTIVE');
}

/**
 * Purpose: Fetch a specific session detail (including sessionSecret only if caller is teacher/admin and session is ACTIVE).
 * Inputs: Actor and sessionId.
 * Outputs: TeacherSessionDetailDto.
 * Side Effects: Reads QrAttendanceSession and records.
 */
export async function getSessionDetailForTeacher(actor: Actor, sessionId: string): Promise<TeacherSessionDetailDto> {
  const session = await authorizeSessionAccess(actor, sessionId, true);
  const obj = session.toObject();
  const canSeeSecret = obj.status === 'ACTIVE' && (String(obj.teacherUserId) === actor.id || hasRole(actor, ADMIN_WIDE_ROLES));
  return buildTeacherSessionDetail(obj, canSeeSecret);
}

/**
 * Purpose: Live-toggle Strict 2-Frame mode, 6-digit PIN fallback, or Dual-Scan Check-In/Check-Out phase on an active session.
 * Inputs: Actor, sessionId, patch object.
 * Outputs: Updated TeacherSessionDetailDto.
 * Side Effects: Updates QrAttendanceSession document.
 */
export async function updateSessionControls(
  actor: Actor,
  sessionId: string,
  patch: { strictTwoFrame?: boolean; pinEnabled?: boolean; phase?: QrScanPhase },
): Promise<TeacherSessionDetailDto> {
  const session = await authorizeSessionAccess(actor, sessionId, true);
  if (session.status !== 'ACTIVE') {
    throw new QrAttendanceError(409, 'Session controls can only be changed while the session is ACTIVE.');
  }
  if (patch.strictTwoFrame !== undefined) session.strictTwoFrame = patch.strictTwoFrame;
  if (patch.pinEnabled !== undefined) session.pinEnabled = patch.pinEnabled;
  if (patch.phase !== undefined) {
    if (session.scanMode !== 'DUAL_SCAN' && patch.phase === 'CHECK_OUT') {
      throw new QrAttendanceError(400, 'Check-Out phase is only available for DUAL_SCAN sessions.');
    }
    session.phase = patch.phase;
  }
  await session.save();
  return buildTeacherSessionDetail(session.toObject(), true);
}

// ---------------------------------------------------------------------------
// Student Active Sessions & Marking
// ---------------------------------------------------------------------------

/**
 * Purpose: Return active QR attendance sessions relevant to the authenticated student's enrolled courses/class.
 * Inputs: StudentProfile metadata (studentId, classId).
 * Outputs: Array of StudentActiveSessionDto.
 * Side Effects: Reads StudentEnrollment, QrAttendanceSession, QrAttendanceRecord.
 */
export async function getActiveSessionsForStudent(profile: {
  studentId: string;
  classId: string;
}): Promise<Array<{
  id: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  classId: string;
  section: string;
  date: string;
  topic: string;
  teacherName: string;
  scanMode: QrScanMode;
  phase: QrScanPhase;
  strictTwoFrame: boolean;
  pinEnabled: boolean;
  radiusMeters: number;
  locationSource: string;
  myRecord: { status: string; checkInAt: string | null; checkOutAt: string | null; flags: string[] } | null;
}>> {
  const enrollments = await StudentEnrollment.find({
    studentId: profile.studentId,
    status: 'enrolled',
    deletedAt: null,
  })
    .select('courseOfferingId')
    .lean();
  const enrolledCourseIds = enrollments.map((e) => e.courseOfferingId);

  const orFilter: Array<Record<string, unknown>> = [{ classId: profile.classId.trim().toUpperCase() }];
  if (enrolledCourseIds.length > 0) {
    orFilter.push({ courseOfferingId: { $in: enrolledCourseIds } });
  }

  const sessions = await QrAttendanceSession.find({
    status: 'ACTIVE',
    deletedAt: null,
    $or: orFilter,
  })
    .sort({ startedAt: -1 })
    .limit(10)
    .lean();

  if (sessions.length === 0) return [];

  const sessionIds = sessions.map((s) => s._id);
  const courseIds = sessions.map((s) => s.courseOfferingId);
  const teacherIds = sessions.map((s) => s.teacherUserId);

  const [courses, teachers, myRecords] = await Promise.all([
    CourseOffering.find({ _id: { $in: courseIds } }).select('courseCode title').lean(),
    User.find({ _id: { $in: teacherIds } }).select('displayName').lean(),
    QrAttendanceRecord.find({ sessionId: { $in: sessionIds }, studentId: profile.studentId }).lean(),
  ]);

  const courseMap = new Map(courses.map((c) => [String(c._id), c]));
  const teacherMap = new Map(teachers.map((t) => [String(t._id), t]));
  const recordMap = new Map(myRecords.map((r) => [String(r.sessionId), r]));

  return sessions.map((s) => {
    const course = courseMap.get(String(s.courseOfferingId));
    const teacher = teacherMap.get(String(s.teacherUserId));
    const rec = recordMap.get(String(s._id));
    return {
      id: String(s._id),
      courseOfferingId: String(s.courseOfferingId),
      courseCode: course?.courseCode ?? '',
      courseTitle: course?.title ?? '',
      classId: s.classId,
      section: s.section,
      date: s.date,
      topic: s.topic ?? '',
      teacherName: teacher?.displayName ?? '',
      scanMode: s.scanMode as QrScanMode,
      phase: s.phase as QrScanPhase,
      strictTwoFrame: Boolean(s.strictTwoFrame),
      pinEnabled: Boolean(s.pinEnabled),
      radiusMeters: s.locationRef.radiusMeters,
      locationSource: s.locationRef.source,
      myRecord: rec
        ? {
            status: rec.status,
            checkInAt: rec.checkInAt ? new Date(rec.checkInAt).toISOString() : null,
            checkOutAt: rec.checkOutAt ? new Date(rec.checkOutAt).toISOString() : null,
            flags: [...(rec.flags ?? [])],
          }
        : null,
    };
  });
}

/**
 * Purpose: Verify opaque QR token or 20s PIN, check enrollment, enforce one-device lock & duplicate prevention, apply Haversine soft-flagging, record attendance, and emit live WS event.
 * Inputs: Student actor, StudentProfile info, and validated mark payload.
 * Outputs: MarkAttendanceResultDto confirmation with live updated subject attendance percentage.
 * Side Effects: Inserts/updates QrAttendanceRecord and emits `attendance:scan` to teacher's active WebSocket.
 */
export async function markStudentAttendance(
  actor: Actor,
  profile: { studentId: string; rollNumber: string; fullName: string; classId: string },
  input: {
    sessionId?: string;
    token?: string;
    pin?: string;
    twoFrameVerified?: boolean;
    deviceHash: string;
    gps?: { lat: number; lng: number; accuracy: number } | null;
  },
): Promise<MarkAttendanceResultDto> {
  const deviceHash = input.deviceHash.trim().toLowerCase();
  if (deviceHash.length < 16 || deviceHash.length > 128) {
    throw new QrAttendanceError(400, 'Invalid device fingerprint.');
  }

  let resolvedSessionId = input.sessionId?.trim() ?? '';
  if (input.token) {
    const parsed = parseOpaqueToken(input.token);
    if (!parsed) throw new QrAttendanceError(400, 'Invalid QR token format.');
    resolvedSessionId = parsed.sessionId;
  }
  assertObjectId(resolvedSessionId, 'session ID');

  const session = await QrAttendanceSession.findOne({ _id: resolvedSessionId, deletedAt: null })
    .select('+sessionSecret')
    .lean();
  if (!session) throw new QrAttendanceError(404, 'Attendance session not found.');
  if (session.status !== 'ACTIVE') {
    throw new QrAttendanceError(409, 'This attendance session is already locked or closed.');
  }

  // Enrollment verification: prefer StudentEnrollment; fall back to StudentProfile.classId when none exist for this course.
  const enrollmentCount = await StudentEnrollment.countDocuments({
    courseOfferingId: session.courseOfferingId,
    status: 'enrolled',
    deletedAt: null,
  });
  if (enrollmentCount > 0) {
    const enrolled = await StudentEnrollment.exists({
      studentId: profile.studentId,
      courseOfferingId: session.courseOfferingId,
      status: 'enrolled',
      deletedAt: null,
    });
    if (!enrolled) {
      throw new QrAttendanceError(403, 'You are not enrolled in this course.');
    }
  } else if (profile.classId.trim().toUpperCase() !== session.classId.trim().toUpperCase()) {
    throw new QrAttendanceError(403, 'You are not assigned to this class section.');
  }

  // Layer 1 verification (QR or 6-digit PIN).
  let source: 'QR_SCAN' | 'PIN_ENTRY' = 'QR_SCAN';
  let acceptedSlot: number | null = null;
  let scanModeLabel: 'STANDARD' | 'TWO_FRAME' | 'PIN' = 'STANDARD';

  if (input.token) {
    if (session.strictTwoFrame && !input.twoFrameVerified) {
      throw new QrAttendanceError(
        400,
        'Strict 2-Frame Mode is active. Capture both alternating A and B frames with the live camera.',
      );
    }
    const verified = verifyQrToken(input.token, String(session._id), session.sessionSecret);
    if (!verified.valid) {
      throw new QrAttendanceError(400, verified.reason ?? 'Invalid or expired QR code.');
    }
    acceptedSlot = verified.slot;
    scanModeLabel = session.strictTwoFrame ? 'TWO_FRAME' : 'STANDARD';
  } else if (input.pin) {
    if (!session.pinEnabled) {
      throw new QrAttendanceError(403, 'Fallback PIN entry is disabled for this session.');
    }
    const verifiedPin = verifySessionPin(input.pin, String(session._id), session.sessionSecret);
    if (!verifiedPin.valid) {
      throw new QrAttendanceError(400, verifiedPin.reason ?? 'Invalid or expired PIN.');
    }
    source = 'PIN_ENTRY';
    acceptedSlot = verifiedPin.pinSlot;
    scanModeLabel = 'PIN';
  } else {
    throw new QrAttendanceError(400, 'Provide either a scanned QR token or a 6-digit PIN.');
  }

  // Layer 2: Hybrid Geofencing (soft-flag, never hard-block).
  const geoFlags: QrFlag[] = [];
  let distanceMeters: number | null = null;
  let accuracyMeters: number | null = null;
  let lat: number | null = null;
  let lng: number | null = null;

  if (
    input.gps &&
    Number.isFinite(input.gps.lat) &&
    Number.isFinite(input.gps.lng) &&
    Math.abs(input.gps.lat) <= 90 &&
    Math.abs(input.gps.lng) <= 180
  ) {
    lat = input.gps.lat;
    lng = input.gps.lng;
    accuracyMeters = Number.isFinite(input.gps.accuracy) ? Math.round(input.gps.accuracy * 10) / 10 : null;
    if (accuracyMeters !== null && accuracyMeters > POOR_GPS_ACCURACY_METERS) {
      geoFlags.push('POOR_GPS_ACCURACY');
    }
    if (
      session.locationRef.source !== 'NONE' &&
      typeof session.locationRef.lat === 'number' &&
      typeof session.locationRef.lng === 'number'
    ) {
      distanceMeters = haversineMeters(lat, lng, session.locationRef.lat, session.locationRef.lng);
      if (distanceMeters > session.locationRef.radiusMeters) {
        geoFlags.push('OUTSIDE_RADIUS');
      }
    }
  } else if (session.locationRef.source !== 'NONE') {
    geoFlags.push('GEO_UNAVAILABLE');
  }

  const now = new Date();
  let savedRecord;

  // Dual-scan Check-Out branch updates the student's existing Check-In record.
  if (session.scanMode === 'DUAL_SCAN' && session.phase === 'CHECK_OUT') {
    const existing = await QrAttendanceRecord.findOne({
      sessionId: session._id,
      studentId: profile.studentId,
    });
    if (!existing) {
      throw new QrAttendanceError(409, 'Check-In record not found for this lab session. Ask your teacher for manual help.');
    }
    if (existing.status === 'PRESENT' && existing.checkOutAt) {
      throw new QrAttendanceError(409, 'Check-Out is already recorded for this session.');
    }
    if (existing.deviceHash && existing.deviceHash !== deviceHash) {
      throw new QrAttendanceError(409, 'Check-Out must be completed from the same device used for Check-In.');
    }
    const mergedFlags = Array.from(new Set([...(existing.flags ?? []), ...geoFlags]));
    existing.status = 'PRESENT';
    existing.checkOutAt = now;
    existing.flags = mergedFlags as typeof existing.flags;
    if (existing.scanMeta) {
      existing.scanMeta.checkOutDistanceMeters = distanceMeters;
      existing.scanMeta.checkOutAccuracyMeters = accuracyMeters;
    }
    existing.auditLog.push({
      action: 'DUAL_SCAN_CHECK_OUT',
      byUserId: new mongoose.Types.ObjectId(actor.id),
      byLabel: actor.loginId,
      reason: `Check-out via ${scanModeLabel}`,
      timestamp: now,
    });
    await existing.save();
    savedRecord = existing.toObject();
  } else {
    const initialStatus = session.scanMode === 'DUAL_SCAN' ? 'PENDING_CHECKOUT' : 'PRESENT';
    try {
      const created = await QrAttendanceRecord.create({
        sessionId: session._id,
        courseOfferingId: session.courseOfferingId,
        studentId: profile.studentId,
        rollNumber: profile.rollNumber,
        studentName: profile.fullName,
        status: initialStatus,
        source,
        deviceHash,
        checkInAt: now,
        scanMeta: {
          slot: acceptedSlot,
          mode: scanModeLabel,
          twoFrameVerified: Boolean(input.twoFrameVerified),
          distanceMeters,
          accuracyMeters,
          lat,
          lng,
        },
        flags: geoFlags,
        riskScore: geoFlags.includes('OUTSIDE_RADIUS') ? 50 : geoFlags.includes('POOR_GPS_ACCURACY') ? 10 : 0,
        spotCheckStatus: 'NONE',
        auditLog: [
          {
            action: initialStatus === 'PENDING_CHECKOUT' ? 'DUAL_SCAN_CHECK_IN' : 'MARKED_PRESENT',
            byUserId: new mongoose.Types.ObjectId(actor.id),
            byLabel: actor.loginId,
            reason: `Marked via ${scanModeLabel}`,
            timestamp: now,
          },
        ],
      });
      savedRecord = created.toObject();
    } catch (error) {
      const dupMsg = readDuplicateKeyMessage(error);
      if (dupMsg) throw new QrAttendanceError(409, dupMsg);
      throw error;
    }
  }

  // Push live headcount update using lightweight indexed counts instead of pulling every session record.
  const [course, attSummary, livePresent, liveFlagged] = await Promise.all([
    CourseOffering.findById(session.courseOfferingId).select('courseCode title').lean(),
    AttendanceRecord.findOne({
      studentId: profile.studentId,
      courseOfferingId: session.courseOfferingId,
      deletedAt: null,
    })
      .select('attendedClasses totalClasses')
      .lean(),
    QrAttendanceRecord.countDocuments({
      sessionId: session._id,
      status: { $in: ['PRESENT', 'PENDING_CHECKOUT'] },
    }),
    QrAttendanceRecord.countDocuments({
      sessionId: session._id,
      flags: { $in: ['OUTSIDE_RADIUS', 'GEO_UNAVAILABLE', 'FLAGGED_PROXY'] },
    }),
  ]);

  emitToUsers([String(session.teacherUserId)], {
    event: 'attendance:scan',
    sessionId: String(session._id),
    presentCount: livePresent,
    flaggedCount: liveFlagged,
    enrolledCount: session.enrolledCount,
    latestRecord: {
      studentId: profile.studentId,
      rollNumber: profile.rollNumber,
      studentName: profile.fullName,
      status: savedRecord.status,
      flags: [...(savedRecord.flags ?? [])],
      distanceMeters,
    },
    timestamp: now.toISOString(),
  });

  // Compute projected attendance % (existing submitted + current session if PRESENT and not yet synced).
  const baseAttended = attSummary?.attendedClasses ?? 0;
  const baseTotal = attSummary?.totalClasses ?? 0;
  const projectedAttended = baseAttended + (savedRecord.status === 'PRESENT' ? 1 : 0);
  const projectedTotal = baseTotal + (savedRecord.status === 'PRESENT' ? 1 : 0);
  const updatedPercentage =
    projectedTotal > 0 ? Math.round((projectedAttended / projectedTotal) * 1000) / 10 : null;

  return {
    recordId: String(savedRecord._id),
    sessionId: String(session._id),
    courseCode: course?.courseCode ?? '',
    courseTitle: course?.title ?? '',
    date: session.date,
    markedAt: now.toISOString(),
    status: savedRecord.status as MarkAttendanceResultDto['status'],
    flags: [...(savedRecord.flags ?? [])],
    distanceMeters,
    updatedPercentage,
    attendedClasses: projectedAttended,
    totalClasses: projectedTotal,
  };
}

// ---------------------------------------------------------------------------
// Lock, Random-3 Spot-Check, Overrides & Final Submit
// ---------------------------------------------------------------------------

/**
 * Purpose: Immediately invalidate the live QR/PIN, risk-score all scanned students, select Random-3 spot-check names, and return Review Mode payload.
 * Inputs: Actor and sessionId.
 * Outputs: TeacherSessionDetailDto without sessionSecret.
 * Side Effects: Sets session status to LOCKED, updates record riskScore/flags/spotCheckStatus, emits WS event.
 */
export async function lockQrSession(actor: Actor, sessionId: string): Promise<TeacherSessionDetailDto> {
  const session = await authorizeSessionAccess(actor, sessionId, false);
  if (session.status === 'LOCKED') {
    return buildTeacherSessionDetail(session.toObject(), false);
  }
  if (session.status !== 'ACTIVE') {
    throw new QrAttendanceError(409, `Cannot lock a session with status ${session.status}.`);
  }

  const now = new Date();
  const spotCheckCount = Number(await getModulePolicyValue('qr-attendance', 'spotCheckCount', 3));
  const records = await QrAttendanceRecord.find({
    sessionId: session._id,
    status: { $in: ['PRESENT', 'PENDING_CHECKOUT'] },
  });

  const { scored, selected } = selectRandomSpotCheck(
    records.map((r) => ({
      id: String(r._id),
      studentId: r.studentId,
      flags: [...(r.flags ?? [])],
      checkInAt: r.checkInAt ?? null,
      accuracyMeters: r.scanMeta?.accuracyMeters ?? null,
    })),
    now.getTime(),
    Math.max(1, Math.min(10, spotCheckCount)),
  );

  const selectedSet = new Set(selected.map((s) => s.id));
  const scoreMap = new Map(scored.map((s) => [s.id, s]));

  const bulkOps = records
    .map((rec) => {
      const info = scoreMap.get(String(rec._id));
      if (!info) return null;
      const flags = new Set(rec.flags ?? []);
      if (info.scannedInLast10s) flags.add('LAST_10S_SCAN');
      if (info.poorAccuracy) flags.add('POOR_GPS_ACCURACY');
      return {
        updateOne: {
          filter: { _id: rec._id },
          update: {
            $set: {
              flags: Array.from(flags),
              riskScore: info.riskScore,
              spotCheckStatus: selectedSet.has(String(rec._id)) ? ('SELECTED' as const) : ('NONE' as const),
            },
          },
        },
      };
    })
    .filter((op): op is NonNullable<typeof op> => op !== null);

  if (bulkOps.length > 0) {
    await QrAttendanceRecord.bulkWrite(bulkOps, { ordered: false });
  }

  session.status = 'LOCKED';
  session.lockedAt = now;
  session.spotCheckStudentIds = selected.map((s) => s.studentId);
  await session.save();

  emitToUsers([String(session.teacherUserId)], {
    event: 'attendance:locked',
    sessionId: String(session._id),
    spotCheckStudentIds: session.spotCheckStudentIds,
    timestamp: now.toISOString(),
  });

  await writeSystemAudit(
    actor,
    'QR_SESSION_LOCKED',
    `Locked QR session ${String(session._id)} with ${selected.length} spot-check selections.`,
    String(session._id),
    `${session.classId}-${session.section} ${session.date}`,
    { spotCheckStudentIds: session.spotCheckStudentIds, scannedCount: records.length },
  );

  return buildTeacherSessionDetail(session.toObject(), false);
}

/**
 * Purpose: Idempotently sync a finalized QR session's records into FacultyAttendanceSession and dev-student AttendanceRecord summaries using existing delta logic.
 * Inputs: Hydrated QrAttendanceSession doc, actor ID.
 * Outputs: Promise<void>.
 * Side Effects: Upserts FacultyAttendanceSession and applies counter deltas to AttendanceRecord.
 */
async function syncToLegacyAttendanceModels(
  session: {
    _id: unknown;
    courseOfferingId: mongoose.Types.ObjectId;
    departmentId: mongoose.Types.ObjectId;
    classId: string;
    section: string;
    semester: number;
    date: string;
    topic?: string;
  },
  actorId: string,
): Promise<void> {
  const qrRecords = await QrAttendanceRecord.find({ sessionId: session._id }).lean();
  const normalizedEntries = qrRecords.map((r) => ({
    studentId: r.studentId,
    status: (r.status === 'PRESENT' ? 'present' : 'absent') as 'present' | 'absent',
  }));

  const existingDaily = await FacultyAttendanceSession.findOne({
    courseOfferingId: session.courseOfferingId,
    classId: session.classId,
    section: session.section,
    date: session.date,
    deletedAt: null,
  });

  const previousEntries = existingDaily
    ? existingDaily.entries.map((e) => ({ studentId: e.studentId, status: e.status }))
    : [];
  const deltas = computeSessionAttendanceDeltas(previousEntries, normalizedEntries);

  const course = await CourseOffering.findById(session.courseOfferingId).select('courseCode title semester').lean();
  if (!course) return;

  await FacultyAttendanceSession.findOneAndUpdate(
    {
      courseOfferingId: session.courseOfferingId,
      classId: session.classId,
      section: session.section,
      date: session.date,
      deletedAt: null,
    },
    {
      $set: {
        departmentId: session.departmentId,
        semester: session.semester,
        topic: session.topic ?? '',
        entries: normalizedEntries,
        markedByUserId: actorId,
        isSundayMaintenance: new Date(`${session.date}T00:00:00Z`).getUTCDay() === 0,
      },
    },
    { upsert: true, new: true, runValidators: true },
  );

  const statusByStudent = new Map(normalizedEntries.map((e) => [e.studentId, e.status]));
  const logDate = new Date(`${session.date}T09:00:00Z`);
  const deltaStudentIds = [...deltas.keys()];

  if (deltaStudentIds.length > 0) {
    const existingSummaries = await AttendanceRecord.find({
      studentId: { $in: deltaStudentIds },
      courseOfferingId: session.courseOfferingId,
      deletedAt: null,
    })
      .select('studentId recentLogs')
      .lean();
    const logsMap = new Map(
      existingSummaries.map((doc) => [doc.studentId, doc.recentLogs ?? []]),
    );

    await AttendanceRecord.collection.bulkWrite(
      deltaStudentIds.map((studentId) => {
        const delta = deltas.get(studentId)!;
        const status = statusByStudent.get(studentId) ?? 'absent';
        const prevLogs = logsMap.get(studentId) ?? [];
        const nextLogs = [
          { date: logDate, status, topic: session.topic ?? '' },
          ...prevLogs
            .filter((l) => new Date(l.date).toISOString().slice(0, 10) !== session.date)
            .map((l) => ({ date: l.date, status: l.status, topic: l.topic ?? '' })),
        ].slice(0, 60);
        const nowTs = new Date();

        return {
          updateOne: {
            filter: { studentId, courseOfferingId: session.courseOfferingId, deletedAt: null },
            update: {
              $setOnInsert: {
                courseCode: course.courseCode,
                courseTitle: course.title,
                semester: course.semester,
                academicYear: '2026-27',
                monthlyStats: [],
                createdAt: nowTs,
              },
              $inc: {
                totalClasses: delta.totalDelta,
                attendedClasses: delta.attendedDelta,
              },
              $set: { recentLogs: nextLogs, updatedAt: nowTs },
            },
            upsert: true,
          },
        };
      }),
      { ordered: false },
    );
  }
}

/**
 * Purpose: Override an existing QrAttendanceRecord (Spot-Check VERIFIED, FLAGGED_PROXY, MARK_PRESENT, or MARK_ABSENT) with immutable audit logging.
 * Inputs: Actor, recordId, action, reason.
 * Outputs: Updated QrRecordDto.
 * Side Effects: Mutates QrAttendanceRecord, appends immutable auditLog entry, writes AuditLog, emits WS event, re-syncs if session already submitted.
 */
export async function overrideAttendanceRecord(
  actor: Actor,
  recordId: string,
  input: { action: 'VERIFY_SPOT_CHECK' | 'FLAG_PROXY' | 'MARK_PRESENT' | 'MARK_ABSENT'; reason: string },
): Promise<QrRecordDto> {
  assertObjectId(recordId, 'record ID');
  const record = await QrAttendanceRecord.findById(recordId);
  if (!record) throw new QrAttendanceError(404, 'Attendance record not found.');

  const session = await authorizeSessionAccess(actor, String(record.sessionId), false);
  const flags = new Set(record.flags ?? []);
  const reason = input.reason.trim() || input.action;

  if (input.action === 'VERIFY_SPOT_CHECK') {
    record.spotCheckStatus = 'VERIFIED';
    record.status = 'PRESENT';
    flags.add('SPOT_CHECK_VERIFIED');
    flags.delete('FLAGGED_PROXY');
  } else if (input.action === 'FLAG_PROXY') {
    record.spotCheckStatus = 'FLAGGED_PROXY';
    record.status = 'ABSENT';
    flags.add('FLAGGED_PROXY');
    flags.delete('SPOT_CHECK_VERIFIED');
  } else if (input.action === 'MARK_PRESENT') {
    record.status = 'PRESENT';
    flags.delete('FLAGGED_PROXY');
    flags.delete('MISSING_CHECKOUT');
  } else if (input.action === 'MARK_ABSENT') {
    record.status = 'ABSENT';
  }

  record.flags = Array.from(flags) as typeof record.flags;
  record.auditLog.push({
    action: input.action,
    byUserId: new mongoose.Types.ObjectId(actor.id),
    byLabel: actor.loginId,
    reason,
    timestamp: new Date(),
  });
  await record.save();

  if (session.status === 'SUBMITTED') {
    await syncToLegacyAttendanceModels(session, actor.id);
  }

  emitToUsers([String(session.teacherUserId)], {
    event: 'attendance:override',
    sessionId: String(session._id),
    recordId: String(record._id),
    studentId: record.studentId,
    status: record.status,
    timestamp: new Date().toISOString(),
  });

  await writeSystemAudit(
    actor,
    `QR_RECORD_${input.action}`,
    `${input.action} for ${record.studentId} (${reason}).`,
    String(record._id),
    record.studentId,
    { sessionId: String(session._id), status: record.status },
  );

  return mapRecordDto(record.toObject());
}

/**
 * Purpose: 1-click manually mark an unscanned enrolled student PRESENT with reason and NO deviceHash (preventing partial unique index conflicts).
 * Inputs: Actor, sessionId, studentId, reason.
 * Outputs: Created or updated QrRecordDto.
 * Side Effects: Inserts QrAttendanceRecord without deviceHash, logs audit trail, re-syncs if session already submitted.
 */
export async function manualAddUnscannedStudent(
  actor: Actor,
  sessionId: string,
  input: { studentId: string; reason: string },
): Promise<QrRecordDto> {
  const session = await authorizeSessionAccess(actor, sessionId, false);
  if (session.status === 'CANCELLED') {
    throw new QrAttendanceError(409, 'Cannot modify a cancelled session.');
  }
  const studentId = input.studentId.trim().toUpperCase();
  const profile = await StudentProfile.findOne({ studentId, status: 'active', deletedAt: null })
    .select('studentId rollNumber fullName')
    .lean();
  if (!profile) throw new QrAttendanceError(404, 'Student profile not found.');

  const existing = await QrAttendanceRecord.findOne({ sessionId: session._id, studentId });
  if (existing) {
    return overrideAttendanceRecord(actor, String(existing._id), {
      action: 'MARK_PRESENT',
      reason: input.reason.trim() || 'Manual teacher override',
    });
  }

  const now = new Date();
  const created = await QrAttendanceRecord.create({
    sessionId: session._id,
    courseOfferingId: session.courseOfferingId,
    studentId: profile.studentId,
    rollNumber: profile.rollNumber,
    studentName: profile.fullName,
    status: 'PRESENT',
    source: 'MANUAL_OVERRIDE',
    // deviceHash intentionally omitted so partial unique index never conflicts across manual overrides.
    checkInAt: now,
    scanMeta: { mode: 'MANUAL', twoFrameVerified: false },
    flags: ['MANUAL_ADDED'],
    riskScore: 0,
    spotCheckStatus: 'NONE',
    auditLog: [
      {
        action: 'MANUAL_OVERRIDE_PRESENT',
        byUserId: new mongoose.Types.ObjectId(actor.id),
        byLabel: actor.loginId,
        reason: input.reason.trim() || 'Manual override — missed scan',
        timestamp: now,
      },
    ],
  });

  if (session.status === 'SUBMITTED') {
    await syncToLegacyAttendanceModels(session, actor.id);
  }

  await writeSystemAudit(
    actor,
    'QR_MANUAL_ADD',
    `Manually marked ${studentId} PRESENT (${input.reason}).`,
    String(created._id),
    studentId,
    { sessionId: String(session._id) },
  );

  return mapRecordDto(created.toObject());
}

/**
 * Purpose: Finalize a LOCKED attendance session: mark unscanned enrolled students ABSENT, flip incomplete DUAL_SCAN rows to ABSENT + MISSING_CHECKOUT, and idempotently sync into FacultyAttendanceSession & AttendanceRecord.
 * Inputs: Actor and sessionId.
 * Outputs: Final TeacherSessionDetailDto.
 * Side Effects: Writes missing ABSENT rows, updates session to SUBMITTED, syncs aggregate summaries, logs AuditLog.
 */
export async function submitQrSession(actor: Actor, sessionId: string): Promise<TeacherSessionDetailDto> {
  const session = await authorizeSessionAccess(actor, sessionId, false);
  if (session.status === 'SUBMITTED') {
    return buildTeacherSessionDetail(session.toObject(), false);
  }
  if (session.status !== 'LOCKED') {
    throw new QrAttendanceError(409, 'Lock the session before final submission.');
  }

  const now = new Date();

  // Flip incomplete DUAL_SCAN check-in rows to ABSENT with MISSING_CHECKOUT flag in one atomic updateMany.
  const incompleteResult = await QrAttendanceRecord.updateMany(
    { sessionId: session._id, status: 'PENDING_CHECKOUT' },
    {
      $set: { status: 'ABSENT' },
      $addToSet: { flags: 'MISSING_CHECKOUT' },
      $push: {
        auditLog: {
          action: 'AUTO_ABSENT_MISSING_CHECKOUT',
          byUserId: new mongoose.Types.ObjectId(actor.id),
          byLabel: actor.loginId,
          reason: 'Did not complete Dual-Scan check-out before final submit',
          timestamp: now,
        },
      },
    },
  );
  const missingCheckoutCount = incompleteResult.modifiedCount ?? 0;

  // Create ABSENT rows for remaining unscanned enrolled students (no deviceHash).
  const [roster, existingRecords] = await Promise.all([
    getCourseRoster(session.courseOfferingId, session.classId),
    QrAttendanceRecord.find({ sessionId: session._id }).select('studentId').lean(),
  ]);
  const existingSet = new Set(existingRecords.map((r) => r.studentId));
  const missingStudents = roster.filter((s) => !existingSet.has(s.studentId));

  if (missingStudents.length > 0) {
    try {
      await QrAttendanceRecord.insertMany(
        missingStudents.map((s) => ({
          sessionId: session._id,
          courseOfferingId: session.courseOfferingId,
          studentId: s.studentId,
          rollNumber: s.rollNumber,
          studentName: s.fullName,
          status: 'ABSENT',
          source: 'SYSTEM_FINALIZE',
          flags: [],
          riskScore: 0,
          spotCheckStatus: 'NONE',
          auditLog: [
            {
              action: 'SYSTEM_MARKED_ABSENT',
              byUserId: new mongoose.Types.ObjectId(actor.id),
              byLabel: actor.loginId,
              reason: 'Not scanned before final session submission',
              timestamp: now,
            },
          ],
        })),
        { ordered: false },
      );
    } catch (error) {
      // Ignore concurrent duplicate insert (11000) if a manual override landed mid-submit.
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 11000)) {
        throw error;
      }
    }
  }

  session.status = 'SUBMITTED';
  session.submittedAt = now;
  await session.save();

  await syncToLegacyAttendanceModels(session, actor.id);

  await writeSystemAudit(
    actor,
    'QR_SESSION_SUBMITTED',
    `Submitted QR session for ${session.classId}-${session.section} on ${session.date}.`,
    String(session._id),
    `${session.classId}-${session.section} ${session.date}`,
    { autoAbsentCount: missingStudents.length, missingCheckoutCount },
  );

  return buildTeacherSessionDetail(session.toObject(), false);
}

// ---------------------------------------------------------------------------
// Student History & Teacher/Admin Reports + Top-Down Drill-Down
// ---------------------------------------------------------------------------

/**
 * Purpose: Return the student's recent QR scan history along with current course attendance percentages.
 * Inputs: studentId.
 * Outputs: Recent QR records list.
 * Side Effects: Reads QrAttendanceRecord, QrAttendanceSession, and CourseOffering.
 */
export async function getStudentQrHistory(studentId: string) {
  const rows = await QrAttendanceRecord.find({ studentId: studentId.toUpperCase() })
    .sort({ createdAt: -1 })
    .limit(40)
    .lean();

  const sessionIds = rows.map((r) => r.sessionId);
  const courseIds = rows.map((r) => r.courseOfferingId);
  const [sessions, courses] = await Promise.all([
    sessionIds.length ? QrAttendanceSession.find({ _id: { $in: sessionIds } }).select('date topic locationRef').lean() : Promise.resolve([]),
    courseIds.length ? CourseOffering.find({ _id: { $in: courseIds } }).select('courseCode title').lean() : Promise.resolve([]),
  ]);
  const sessionMap = new Map(sessions.map((s) => [String(s._id), s]));
  const courseMap = new Map(courses.map((c) => [String(c._id), c]));

  return rows.map((r) => {
    const s = sessionMap.get(String(r.sessionId));
    const c = courseMap.get(String(r.courseOfferingId));
    return {
      id: String(r._id),
      sessionId: String(r.sessionId),
      date: s?.date ?? new Date(r.createdAt).toISOString().slice(0, 10),
      topic: s?.topic ?? '',
      courseCode: c?.courseCode ?? '',
      courseTitle: c?.title ?? '',
      status: r.status,
      source: r.source,
      flags: [...(r.flags ?? [])],
      distanceMeters: r.scanMeta?.distanceMeters ?? null,
      markedAt: (r.checkInAt ?? r.createdAt).toISOString(),
    };
  });
}

/**
 * Purpose: List recent QR attendance sessions scoped to teacher (own), HOD/DEAN (department), or Principal/IT_CELL_ADMIN (all).
 * Inputs: Actor and optional limit.
 * Outputs: Array of QrSessionSummaryDto plus aggregate flag totals.
 * Side Effects: Reads QrAttendanceSession.
 */
export async function getSessionReports(actor: Actor, limit = 30) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (!hasRole(actor, ADMIN_WIDE_ROLES)) {
    const deptIds = actorDepartmentIds(actor);
    if (actor.assignments.some((a) => a.role === 'DEAN' || a.role === 'HOD') && deptIds.length > 0) {
      filter.departmentId = { $in: deptIds.map((id) => new mongoose.Types.ObjectId(id)) };
    } else {
      filter.teacherUserId = actor.id;
    }
  }

  const sessions = await QrAttendanceSession.find(filter)
    .sort({ startedAt: -1 })
    .limit(Math.min(100, Math.max(1, limit)))
    .lean();

  const items = await batchBuildSessionSummaries(sessions);
  const totals = items.reduce(
    (acc, s) => ({
      sessions: acc.sessions + 1,
      present: acc.present + s.presentCount,
      absent: acc.absent + s.absentCount,
      flagged: acc.flagged + s.flaggedCount,
      proxies: acc.proxies + s.proxyCount,
    }),
    { sessions: 0, present: 0, absent: 0, flagged: 0, proxies: 0 },
  );
  return { items, totals };
}

/**
 * Purpose: Top-down Admin/HOD drill-down aggregation: Department -> Course/Subject -> Class/Section Sessions -> Student Record.
 * Inputs: Actor and optional departmentId, courseOfferingId, sessionId query filters.
 * Outputs: Level-specific summary payload respecting HOD department scope.
 * Side Effects: Read-only MongoDB aggregations.
 */
export async function getTopDownDrilldown(
  actor: Actor,
  query: { departmentId?: string; courseOfferingId?: string; sessionId?: string },
) {
  if (!hasRole(actor, SUPERVISOR_ROLES)) {
    throw new QrAttendanceError(403, 'Top-down attendance drill-down requires HOD, Dean, Principal, or Admin role.');
  }

  if (query.sessionId) {
    const detail = await getSessionDetailForTeacher(actor, query.sessionId);
    return { level: 'session' as const, detail };
  }

  const scopedDeptIds = hasRole(actor, ADMIN_WIDE_ROLES) ? null : actorDepartmentIds(actor);
  const baseFilter: Record<string, unknown> = { deletedAt: null };
  if (scopedDeptIds) {
    baseFilter.departmentId = { $in: scopedDeptIds.map((id) => new mongoose.Types.ObjectId(id)) };
  }

  if (query.courseOfferingId) {
    assertObjectId(query.courseOfferingId, 'course offering ID');
    baseFilter.courseOfferingId = new mongoose.Types.ObjectId(query.courseOfferingId);
    if (query.departmentId && mongoose.isValidObjectId(query.departmentId)) {
      if (scopedDeptIds && !scopedDeptIds.includes(query.departmentId)) {
        throw new QrAttendanceError(403, 'Outside your assigned department scope.');
      }
      baseFilter.departmentId = new mongoose.Types.ObjectId(query.departmentId);
    }
    const sessions = await QrAttendanceSession.find(baseFilter).sort({ startedAt: -1 }).limit(100).lean();
    const items = await batchBuildSessionSummaries(sessions);
    return { level: 'sessions' as const, items };
  }

  if (query.departmentId) {
    assertObjectId(query.departmentId, 'department ID');
    if (scopedDeptIds && !scopedDeptIds.includes(query.departmentId)) {
      throw new QrAttendanceError(403, 'Outside your assigned department scope.');
    }
    const deptObjId = new mongoose.Types.ObjectId(query.departmentId);
    const sessions = await QrAttendanceSession.find({ ...baseFilter, departmentId: deptObjId }).lean();
    const sessionSummaries = await batchBuildSessionSummaries(sessions);
    const byCourse = new Map<
      string,
      { courseOfferingId: string; courseCode: string; courseTitle: string; sessionsCount: number; present: number; absent: number; flagged: number; proxies: number }
    >();
    for (const s of sessionSummaries) {
      const existing = byCourse.get(s.courseOfferingId) ?? {
        courseOfferingId: s.courseOfferingId,
        courseCode: s.courseCode,
        courseTitle: s.courseTitle,
        sessionsCount: 0,
        present: 0,
        absent: 0,
        flagged: 0,
        proxies: 0,
      };
      existing.sessionsCount += 1;
      existing.present += s.presentCount;
      existing.absent += s.absentCount;
      existing.flagged += s.flaggedCount;
      existing.proxies += s.proxyCount;
      byCourse.set(s.courseOfferingId, existing);
    }
    const items = [...byCourse.values()].sort((a, b) => a.courseCode.localeCompare(b.courseCode));
    return { level: 'courses' as const, items };
  }

  // Level 1: Department summary
  const sessions = await QrAttendanceSession.find(baseFilter).lean();
  const sessionSummaries = await batchBuildSessionSummaries(sessions);
  const deptFilter: Record<string, unknown> = { deletedAt: null };
  if (scopedDeptIds) {
    deptFilter._id = { $in: scopedDeptIds.map((id) => new mongoose.Types.ObjectId(id)) };
  }
  const allDepts = await Department.find(deptFilter).select('code name').sort({ code: 1 }).lean();
  const byDept = new Map<
    string,
    { departmentId: string; departmentCode: string; departmentName: string; sessionsCount: number; activeCount: number; present: number; absent: number; flagged: number; proxies: number }
  >(
    allDepts.map((d) => [
      String(d._id),
      {
        departmentId: String(d._id),
        departmentCode: d.code,
        departmentName: d.name,
        sessionsCount: 0,
        activeCount: 0,
        present: 0,
        absent: 0,
        flagged: 0,
        proxies: 0,
      },
    ]),
  );

  for (const s of sessionSummaries) {
    const entry = byDept.get(s.departmentId) ?? {
      departmentId: s.departmentId,
      departmentCode: s.departmentCode,
      departmentName: s.departmentName,
      sessionsCount: 0,
      activeCount: 0,
      present: 0,
      absent: 0,
      flagged: 0,
      proxies: 0,
    };
    entry.sessionsCount += 1;
    if (s.status === 'ACTIVE') entry.activeCount += 1;
    entry.present += s.presentCount;
    entry.absent += s.absentCount;
    entry.flagged += s.flaggedCount;
    entry.proxies += s.proxyCount;
    byDept.set(s.departmentId, entry);
  }

  return { level: 'departments' as const, items: [...byDept.values()] };
}
