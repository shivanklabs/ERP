import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { CourseOffering } from '../../../../shared/academics-core/index.js';
import { StudentEnrollment } from '../../../../shared/academics-core/index.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { CourseTeachingBinding } from '../../../shivank-faculty/database/models/CourseTeachingBinding.js';
import { QrAttendanceRecord } from '../../database/models/QrAttendanceRecord.js';
import { QrAttendanceSession } from '../../database/models/QrAttendanceSession.js';
import type {
  QrRecordDto,
  QrSessionSummaryDto,
  TeacherSessionDetailDto,
  UnscannedStudentDto,
} from '../../shared/types.js';
import {
  actorDepartmentIds,
  ADMIN_WIDE_ROLES,
  assertObjectId,
  hasRole,
  QrAttendanceError,
} from './qrShared.js';

export type SummarySessionInput = {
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
 * Purpose: Verify a faculty/admin actor can start or manage QR sessions for the specified CourseOffering + class/section.
 * Inputs: Actor, courseOfferingId, classId, section.
 * Outputs: CourseOffering doc, normalized classId, normalized section.
 * Side Effects: Reads CourseOffering and CourseTeachingBinding.
 */
export async function authorizeCourseForTeacher(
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
export async function authorizeSessionAccess(actor: Actor, sessionId: string, selectSecret = false) {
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
export async function getCourseRoster(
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

export function mapRecordDto(doc: {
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
 * Purpose: Batch-build QrSessionSummaryDto[] for any number of sessions using exactly 4 MongoDB queries (eliminating 4N N+1 round trips on slow networks).
 * Inputs: Array of QrAttendanceSession documents.
 * Outputs: Ordered array of QrSessionSummaryDto.
 * Side Effects: Runs 4 parallel read queries (CourseOffering, Department, User, and QrAttendanceRecord aggregate).
 */
export async function batchBuildSessionSummaries(sessions: SummarySessionInput[]): Promise<QrSessionSummaryDto[]> {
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

export async function buildTeacherSessionDetail(
  session: SummarySessionInput & { sessionSecret?: string },
  includeSecret = false,
): Promise<TeacherSessionDetailDto> {
  const [[summary], rawRecords, roster] = await Promise.all([
    batchBuildSessionSummaries([session]),
    QrAttendanceRecord.find({ sessionId: session._id }).sort({ riskScore: -1, createdAt: -1 }).lean(),
    getCourseRoster(String(session.courseOfferingId), session.classId),
  ]);

  const records = rawRecords.map(mapRecordDto);
  const scannedIds = new Set(records.map((r) => r.studentId));
  const spotSet = new Set(summary.spotCheckStudentIds);

  return {
    session: summary,
    ...(includeSecret && session.sessionSecret ? { sessionSecret: session.sessionSecret } : {}),
    records,
    spotCheckRecords: records.filter((r) => spotSet.has(r.studentId) || r.spotCheckStatus !== 'NONE'),
    flaggedRecords: records.filter((r) =>
      r.flags.some((f) => f === 'OUTSIDE_RADIUS' || f === 'FLAGGED_PROXY' || f === 'GEO_UNAVAILABLE' || f === 'MISSING_CHECKOUT'),
    ),
    unscannedStudents: roster.filter((student) => !scannedIds.has(student.studentId)),
  };
}
