import mongoose from 'mongoose';
import { InMemoryCacheAdapter } from '../../../../shared/auth/backend/cacheAdapter.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { emitToUsers } from '../../../communication/backend/src/wsHub.js';
import { AttendanceRecord, CourseOffering, StudentEnrollment } from '../../../../shared/academics-core/index.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { QrAttendanceRecord } from '../../database/models/QrAttendanceRecord.js';
import { QrAttendanceSession } from '../../database/models/QrAttendanceSession.js';
import {
  haversineMeters,
  parseOpaqueToken,
  POOR_GPS_ACCURACY_METERS,
  type QrFlag,
} from '../../shared/qrCrypto.js';
import type {
  MarkAttendanceResultDto,
  QrScanMode,
  QrScanPhase,
} from '../../shared/types.js';
import { verifyQrToken, verifySessionPin } from './cryptoService.js';
import { assertObjectId, QrAttendanceError, readDuplicateKeyMessage } from './qrShared.js';

const COURSE_SCAN_META_TTL_MS = 15_000;
const courseScanMetaCache = new InMemoryCacheAdapter<{
  courseCode: string;
  courseTitle: string;
  hasEnrollments: boolean;
}>(200);

/**
 * Purpose: Fetch and briefly cache immutable course metadata and enrollment mode so a 500-student QR burst
 * avoids redundant StudentEnrollment.countDocuments + CourseOffering.findById calls on every scan.
 * Inputs: CourseOffering ObjectId.
 * Outputs: Cached { courseCode, courseTitle, hasEnrollments }.
 * Side Effects: Reads CourseOffering & StudentEnrollment only on cache miss (15s TTL).
 */
async function getCourseScanMeta(courseOfferingId: mongoose.Types.ObjectId) {
  const key = String(courseOfferingId);
  const cached = courseScanMetaCache.get(key);
  if (cached) return cached;
  const [course, hasEnrollments] = await Promise.all([
    CourseOffering.findById(courseOfferingId).select('courseCode title').lean(),
    StudentEnrollment.exists({ courseOfferingId, status: 'enrolled', deletedAt: null }).then(Boolean),
  ]);
  const value = {
    courseCode: course?.courseCode ?? '',
    courseTitle: course?.title ?? '',
    hasEnrollments,
  };
  courseScanMetaCache.set(key, value, COURSE_SCAN_META_TTL_MS);
  return value;
}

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

  const courseMeta = await getCourseScanMeta(session.courseOfferingId);
  if (courseMeta.hasEnrollments) {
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

  const [attSummary, liveStats] = await Promise.all([
    AttendanceRecord.findOne({
      studentId: profile.studentId,
      courseOfferingId: session.courseOfferingId,
      deletedAt: null,
    })
      .select('attendedClasses totalClasses')
      .lean(),
    QrAttendanceRecord.aggregate<{ livePresent: number; liveFlagged: number }>([
      { $match: { sessionId: session._id } },
      {
        $group: {
          _id: null,
          livePresent: {
            $sum: { $cond: [{ $in: ['$status', ['PRESENT', 'PENDING_CHECKOUT']] }, 1, 0] },
          },
          liveFlagged: {
            $sum: {
              $cond: [
                {
                  $gt: [
                    { $size: { $setIntersection: [{ $ifNull: ['$flags', []] }, ['OUTSIDE_RADIUS', 'GEO_UNAVAILABLE', 'FLAGGED_PROXY']] } },
                    0,
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);
  const livePresent = liveStats[0]?.livePresent ?? 0;
  const liveFlagged = liveStats[0]?.liveFlagged ?? 0;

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

  const baseAttended = attSummary?.attendedClasses ?? 0;
  const baseTotal = attSummary?.totalClasses ?? 0;
  const projectedAttended = baseAttended + (savedRecord.status === 'PRESENT' ? 1 : 0);
  const projectedTotal = baseTotal + (savedRecord.status === 'PRESENT' ? 1 : 0);
  const updatedPercentage =
    projectedTotal > 0 ? Math.round((projectedAttended / projectedTotal) * 1000) / 10 : null;

  return {
    recordId: String(savedRecord._id),
    sessionId: String(session._id),
    courseCode: courseMeta.courseCode,
    courseTitle: courseMeta.courseTitle,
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
