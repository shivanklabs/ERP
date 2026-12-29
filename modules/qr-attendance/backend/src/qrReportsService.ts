import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { CourseOffering } from '../../../../shared/academics-core/index.js';
import { TimetableSlot } from '../../../../shared/academics-core/index.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { CourseTeachingBinding } from '../../../shivank-faculty/database/models/CourseTeachingBinding.js';
import { QrAttendanceRecord } from '../../database/models/QrAttendanceRecord.js';
import { QrAttendanceSession } from '../../database/models/QrAttendanceSession.js';
import { DEFAULT_RADIUS_METERS } from '../../shared/qrCrypto.js';
import type { TeacherTodayScheduleItemDto } from '../../shared/types.js';
import { listCampusBuildings } from './buildingService.js';
import {
  authorizeSessionAccess,
  batchBuildSessionSummaries,
  buildTeacherSessionDetail,
} from './qrSessionCore.js';
import {
  actorDepartmentIds,
  ADMIN_WIDE_ROLES,
  assertObjectId,
  hasRole,
  QrAttendanceError,
  SUPERVISOR_ROLES,
  todayIsoDate,
} from './qrShared.js';
import {
  getClockInTimeZone,
  matchBuildingForRoom,
  parseClockToMinutes,
} from './timetableSync.js';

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
 * Purpose: Return the student's recent QR scan history.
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
 * Side Effects: Reads QrAttendanceSession and batched summaries.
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
    const session = await authorizeSessionAccess(actor, query.sessionId, true);
    const obj = session.toObject();
    const canSeeSecret = obj.status === 'ACTIVE' && (String(obj.teacherUserId) === actor.id || hasRole(actor, ADMIN_WIDE_ROLES));
    const detail = await buildTeacherSessionDetail(obj, canSeeSecret);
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
