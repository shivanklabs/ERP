import mongoose, { type ClientSession } from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { sessionOpt, withTransaction } from '../../../../shared/auth/backend/transaction.js';
import { emitToUsers } from '../../../communication/backend/src/wsHub.js';
import { AttendanceRecord } from '../../../../shared/academics-core/index.js';
import { computeCanonicalAttendanceSummary, CourseOffering, TimetableSlot } from '../../../../shared/academics-core/index.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { getModulePolicyValue } from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { FacultyAttendanceSession } from '../../../shivank-faculty/database/models/FacultyAttendanceSession.js';
import { computeSessionAttendanceDeltas } from '../../../shivank-faculty/backend/src/facultyAcademicPolicy.js';
import { getAttendanceWindowStatus } from '../../../shivank-faculty/backend/src/facultyAcademicService.js';
import { requireFacultyContext } from '../../../shivank-faculty/backend/src/facultyService.js';
import { QrAttendanceRecord } from '../../database/models/QrAttendanceRecord.js';
import { QrAttendanceSession } from '../../database/models/QrAttendanceSession.js';
import {
  DEFAULT_RADIUS_METERS,
  resolveLocationRefSource,
  selectRandomSpotCheck,
} from '../../shared/qrCrypto.js';
import type {
  QrRecordDto,
  QrScanMode,
  QrScanPhase,
  TeacherSessionDetailDto,
} from '../../shared/types.js';
import {
  createCampusBuilding,
  deleteCampusBuilding,
  listCampusBuildings,
  restoreCampusBuilding,
  updateCampusBuilding,
} from './buildingService.js';
import { generateSessionSecret } from './cryptoService.js';
import {
  getSessionReports,
  getStudentQrHistory,
  getTeacherTodaySchedule,
  getTopDownDrilldown,
} from './qrReportsService.js';
import {
  getActiveSessionsForStudent,
  markStudentAttendance,
} from './qrScanService.js';
import {
  authorizeCourseForTeacher,
  authorizeSessionAccess,
  buildTeacherSessionDetail,
  getCourseRoster,
  mapRecordDto,
} from './qrSessionCore.js';
import {
  ADMIN_WIDE_ROLES,
  assertObjectId,
  hasRole,
  QrAttendanceError,
  todayIsoDate,
  writeSystemAudit,
} from './qrShared.js';
import {
  getClockInTimeZone,
  matchBuildingForRoom,
  resolveTimetableSlotForNow,
  type TimetableSlotLike,
} from './timetableSync.js';

export {
  createCampusBuilding,
  deleteCampusBuilding,
  getActiveSessionsForStudent,
  getSessionReports,
  getStudentQrHistory,
  getTeacherTodaySchedule,
  getTopDownDrilldown,
  listCampusBuildings,
  markStudentAttendance,
  QrAttendanceError,
  restoreCampusBuilding,
  updateCampusBuilding,
};

// Session helpers, student scanning, and reports are modularized in:
// ./buildingService.ts, ./qrSessionCore.ts, ./qrScanService.ts, ./qrReportsService.ts
// and re-exported above so existing route and caller imports remain unchanged.

// ---------------------------------------------------------------------------
// Teacher / Admin Session Lifecycle
// ---------------------------------------------------------------------------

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

// Student active session discovery & scan verification are modularized in ./qrScanService.ts
// and re-exported at the top of this facade.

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
  txSession: ClientSession | null = null,
): Promise<void> {
  const sOpt = sessionOpt(txSession);
  const qrRecords = await QrAttendanceRecord.find({ sessionId: session._id }, null, sOpt).lean();
  const normalizedEntries = qrRecords.map((r) => ({
    studentId: r.studentId,
    status: (r.status === 'PRESENT' ? 'present' : 'absent') as 'present' | 'absent',
  }));

  const existingDaily = await FacultyAttendanceSession.findOne(
    {
      courseOfferingId: session.courseOfferingId,
      classId: session.classId,
      section: session.section,
      date: session.date,
      deletedAt: null,
    },
    null,
    sOpt,
  );

  const previousEntries = existingDaily
    ? existingDaily.entries.map((e) => ({ studentId: e.studentId, status: e.status }))
    : [];
  const deltas = computeSessionAttendanceDeltas(previousEntries, normalizedEntries);

  const course = await CourseOffering.findById(session.courseOfferingId, 'courseCode title semester', sOpt).lean();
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
    { upsert: true, new: true, runValidators: true, ...sOpt },
  );

  const statusByStudent = new Map(normalizedEntries.map((e) => [e.studentId, e.status]));
  const logDate = new Date(`${session.date}T09:00:00Z`);
  const deltaStudentIds = [...deltas.keys()];

  if (deltaStudentIds.length > 0) {
    const existingSummaries = await AttendanceRecord.find(
      {
        studentId: { $in: deltaStudentIds },
        courseOfferingId: session.courseOfferingId,
        deletedAt: null,
      },
      'studentId recentLogs',
      sOpt,
    ).lean();
    const logsMap = new Map(
      existingSummaries.map((doc) => [doc.studentId, doc.recentLogs ?? []]),
    );

    await AttendanceRecord.collection.bulkWrite(
      deltaStudentIds.map((studentId) => {
        const delta = deltas.get(studentId)!;
        const status = statusByStudent.get(studentId) ?? 'absent';
        const prevLogs = logsMap.get(studentId) ?? [];
        const canonical = computeCanonicalAttendanceSummary([
          ...prevLogs.map((l) => ({
            date: new Date(l.date).toISOString().slice(0, 10),
            status: (l.status === 'present' ? 'present' : 'absent') as 'present' | 'absent',
            topic: l.topic ?? '',
          })),
          { date: session.date, status, topic: session.topic ?? '' },
        ]);
        const nextLogs = canonical.recentLogs;
        const nowTs = new Date();

        return {
          updateOne: {
            filter: { studentId, courseOfferingId: session.courseOfferingId, deletedAt: null },
            update: {
              $setOnInsert: {
                departmentId: session.departmentId,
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
      { ordered: false, ...(txSession ? { session: txSession } : {}) },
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
  const finalized = await withTransaction(async (txSession) => {
    const sOpt = sessionOpt(txSession);

    // Atomic transition guard prevents double-sync under concurrent Final Submit retries.
    const claimed = await QrAttendanceSession.findOneAndUpdate(
      { _id: session._id, status: 'LOCKED', deletedAt: null },
      { $set: { status: 'SUBMITTED', submittedAt: now } },
      { new: true, ...sOpt },
    );
    if (!claimed) {
      const current = await QrAttendanceSession.findById(session._id, null, sOpt).lean();
      if (current && current.status === 'SUBMITTED') return { session: current, alreadySubmitted: true };
      throw new QrAttendanceError(409, 'Lock the session before final submission.');
    }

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
      sOpt,
    );
    const missingCheckoutCount = incompleteResult.modifiedCount ?? 0;

    // Create ABSENT rows for remaining unscanned enrolled students (no deviceHash).
    const [roster, existingRecords] = await Promise.all([
      getCourseRoster(session.courseOfferingId, session.classId),
      QrAttendanceRecord.find({ sessionId: session._id }, 'studentId', sOpt).lean(),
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
          { ordered: false, ...sOpt },
        );
      } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 11000)) {
          throw error;
        }
      }
    }

    await syncToLegacyAttendanceModels(claimed, actor.id, txSession);
    return {
      session: claimed.toObject(),
      alreadySubmitted: false,
      autoAbsentCount: missingStudents.length,
      missingCheckoutCount,
    };
  });

  if (!finalized.alreadySubmitted) {
    await writeSystemAudit(
      actor,
      'QR_SESSION_SUBMITTED',
      `Submitted QR session for ${session.classId}-${session.section} on ${session.date}.`,
      String(session._id),
      `${session.classId}-${session.section} ${session.date}`,
      { autoAbsentCount: finalized.autoAbsentCount, missingCheckoutCount: finalized.missingCheckoutCount },
    );
  }

  return buildTeacherSessionDetail(finalized.session, false);
}

// History, reports, and top-down drill-down are modularized in ./qrReportsService.ts
// and re-exported at the top of this facade.
