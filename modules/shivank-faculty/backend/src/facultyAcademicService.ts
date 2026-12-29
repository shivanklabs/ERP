import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AdminSetting } from '../../../shivank-admin/database/models/AdminSetting.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { AttendanceRecord } from '../../../../shared/academics-core/index.js';
import { computeCanonicalAttendanceSummary, CourseOffering, TimetableSlot } from '../../../../shared/academics-core/index.js';
import { sessionOpt, withTransaction } from '../../../../shared/db/withTransaction.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { CourseTeachingBinding } from '../../database/models/CourseTeachingBinding.js';
import { FacultyAttendanceSession } from '../../database/models/FacultyAttendanceSession.js';
import { FacultyCourseMarksConfig } from '../../database/models/FacultyCourseMarksConfig.js';
import { FacultyStudentMarks } from '../../database/models/FacultyStudentMarks.js';
import type { WorkspaceManifest } from '../../shared/contracts.js';
import {
  computeAssessmentTotals,
  computeAttendanceMarks,
  computeSessionAttendanceDeltas,
  evaluateAttendanceWindow,
  type AttendanceEntryInput,
  type MarksConfigValues,
} from './facultyAcademicPolicy.js';
import { isCollegeWideActor } from './facultyPolicy.js';
import { FacultyServiceError } from './facultyService.js';

const ATTENDANCE_WINDOW_SETTING_KEY = 'faculty-attendance-window';

/**
 * Purpose: Read college off time and Sunday maintenance flag from AdminSetting with safe defaults (17:00 IST, Sunday ON).
 * Inputs: None.
 * Outputs: Object containing collegeOffTime and sundayMaintenanceEnabled.
 * Side Effects: Reads AdminSetting collection.
 */
async function loadAttendanceWindowConfig(): Promise<{ collegeOffTime: string; sundayMaintenanceEnabled: boolean }> {
  const saved = await AdminSetting.findOne({ key: ATTENDANCE_WINDOW_SETTING_KEY }).lean();
  const value = (saved?.value ?? {}) as { collegeOffTime?: string; sundayMaintenanceEnabled?: boolean };
  return {
    collegeOffTime: typeof value.collegeOffTime === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value.collegeOffTime)
      ? value.collegeOffTime
      : '17:00',
    sundayMaintenanceEnabled: typeof value.sundayMaintenanceEnabled === 'boolean' ? value.sundayMaintenanceEnabled : true,
  };
}

/**
 * Purpose: Verify the actor can operate on a specific CourseOffering + class/section via active binding, dept scope, or IT_CELL_ADMIN access.
 * Inputs: Actor, WorkspaceManifest, courseOfferingId, classId, section.
 * Outputs: CourseOffering lean document and optional active binding.
 * Side Effects: Reads CourseOffering and CourseTeachingBinding.
 */
async function resolveAuthorizedCourseBinding(
  actor: Actor,
  manifest: WorkspaceManifest,
  courseOfferingId: string,
  classId: string,
  section = 'A',
) {
  const course = await CourseOffering.findOne({ _id: courseOfferingId, deletedAt: null }).lean();
  if (!course) throw new FacultyServiceError(404, 'Course offering not found.');

  const normClass = classId.trim().toUpperCase();
  const normSection = section.trim().toUpperCase() || 'A';
  const binding = await CourseTeachingBinding.findOne({
    courseOfferingId: course._id,
    classId: normClass,
    section: normSection,
    deletedAt: null,
  }).lean();

  if (isCollegeWideActor(actor)) return { course, binding, normClass, normSection };

  const inDeptSupervisor =
    ['DEAN', 'HOD'].includes(manifest.highestRole) &&
    manifest.departmentIds.includes(String(course.departmentId));
  const isBoundTeacher = binding && String(binding.currentFacultyUserId) === actor.id;
  const isNameMatchedFallback =
    !binding &&
    course.facultyName.trim().toLowerCase() === actor.displayName.trim().toLowerCase();
  const isClassMentor =
    manifest.highestRole === 'CLASS_MENTOR' &&
    manifest.classIds.includes(normClass);

  if (!inDeptSupervisor && !isBoundTeacher && !isNameMatchedFallback && !isClassMentor) {
    throw new FacultyServiceError(403, 'You are not assigned to this course and class/section.');
  }

  return { course, binding, normClass, normSection };
}

/**
 * Purpose: Write an audit entry for course handover, attendance sessions, and marks uploads.
 * Inputs: Actor, action code, summary, targetId, targetLabel, optional metadata.
 * Outputs: Promise<void>.
 * Side Effects: Inserts AuditLog document.
 */
async function writeAcademicAudit(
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
    summary,
    metadata,
  });
}

/**
 * Purpose: List persistent course/class/section bindings visible to the actor (for attendance, assignments, marks, and HOD handover).
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Array of binding DTOs enriched with course and current faculty metadata.
 * Side Effects: Reads CourseTeachingBinding, CourseOffering, Department, and User.
 */
export async function listCourseBindings(actor: Actor, manifest: WorkspaceManifest) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (!isCollegeWideActor(actor)) {
    if (['DEAN', 'HOD'].includes(manifest.highestRole) && manifest.departmentIds.length > 0) {
      filter.departmentId = {
        $in: manifest.departmentIds.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)),
      };
    } else {
      filter.currentFacultyUserId = actor.id;
    }
  }

  const bindings = await CourseTeachingBinding.find(filter).sort({ classId: 1, section: 1 }).limit(200).lean();
  const courseIds = bindings.map((b) => b.courseOfferingId);
  const facultyIds = bindings.map((b) => b.currentFacultyUserId);
  const deptIds = bindings.map((b) => b.departmentId);

  const [courses, facultyUsers, depts] = await Promise.all([
    courseIds.length ? CourseOffering.find({ _id: { $in: courseIds } }).select('courseCode title credits semester').lean() : Promise.resolve([]),
    facultyIds.length ? User.find({ _id: { $in: facultyIds } }).select('displayName loginId').lean() : Promise.resolve([]),
    deptIds.length ? Department.find({ _id: { $in: deptIds } }).select('code name').lean() : Promise.resolve([]),
  ]);

  const courseMap = new Map(courses.map((c) => [String(c._id), c]));
  const userMap = new Map(facultyUsers.map((u) => [String(u._id), u]));
  const deptMap = new Map(depts.map((d) => [String(d._id), d]));

  return bindings.map((b) => {
    const course = courseMap.get(String(b.courseOfferingId));
    const user = userMap.get(String(b.currentFacultyUserId));
    const dept = deptMap.get(String(b.departmentId));
    return {
      id: String(b._id),
      courseOfferingId: String(b.courseOfferingId),
      courseCode: course?.courseCode ?? '',
      courseTitle: course?.title ?? '',
      departmentId: String(b.departmentId),
      departmentCode: dept?.code ?? '',
      classId: b.classId,
      section: b.section,
      semester: b.semester,
      academicYear: b.academicYear,
      currentFacultyUserId: String(b.currentFacultyUserId),
      currentFacultyName: user?.displayName ?? '',
      currentFacultyLoginId: user?.loginId ?? '',
      handoverCount: b.handoverHistory.length,
    };
  });
}

/**
 * Purpose: Create or reassign a persistent CourseTeachingBinding to a new teacher WITHOUT moving or losing any old attendance, assignment, or marks data.
 * Inputs: Authorized supervisor actor (IT_CELL_ADMIN/PRINCIPAL/DEAN/HOD), manifest, and handover payload.
 * Outputs: Updated binding ID and teacher summary.
 * Side Effects: Upserts CourseTeachingBinding with handoverHistory entry and updates CourseOffering.facultyName for display.
 */
export async function handoverCourseBinding(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: {
    courseOfferingId: string;
    classId: string;
    section: string;
    semester: number;
    academicYear: string;
    newFacultyUserId: string;
    reason?: string;
  },
) {
  if (!['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(manifest.highestRole)) {
    throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin may assign or hand over courses.');
  }
  const course = await CourseOffering.findOne({ _id: input.courseOfferingId, deletedAt: null });
  if (!course) throw new FacultyServiceError(404, 'Course offering not found.');
  if (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(String(course.departmentId))) {
    throw new FacultyServiceError(403, 'You can only manage course bindings in your own department.');
  }

  const newTeacher = await User.findOne({ _id: input.newFacultyUserId, status: 'active', deletedAt: null })
    .select('displayName loginId')
    .lean();
  if (!newTeacher) throw new FacultyServiceError(404, 'Target faculty account not found or inactive.');

  const normClass = input.classId.trim().toUpperCase();
  const normSection = input.section.trim().toUpperCase() || 'A';

  const existing = await CourseTeachingBinding.findOne({
    courseOfferingId: course._id,
    classId: normClass,
    section: normSection,
    semester: input.semester,
    deletedAt: null,
  });

  const previousFacultyUserId = existing?.currentFacultyUserId ?? null;
  const saved = await CourseTeachingBinding.findOneAndUpdate(
    {
      courseOfferingId: course._id,
      classId: normClass,
      section: normSection,
      semester: input.semester,
      deletedAt: null,
    },
    {
      $set: {
        departmentId: course.departmentId,
        academicYear: input.academicYear,
        currentFacultyUserId: newTeacher._id,
        status: 'active',
      },
      $push: {
        handoverHistory: {
          previousFacultyUserId,
          newFacultyUserId: newTeacher._id,
          changedByUserId: actor.id,
          reason: input.reason ?? 'Course handover',
          changedAt: new Date(),
        },
      },
    },
    { upsert: true, new: true, runValidators: true },
  );

  course.facultyName = newTeacher.displayName;
  await course.save();

  await writeAcademicAudit(
    actor,
    'FACULTY_COURSE_HANDOVER',
    `Bound ${course.courseCode} (${normClass}-${normSection}) to ${newTeacher.loginId}; historical records preserved.`,
    String(saved._id),
    `${course.courseCode} ${normClass}-${normSection}`,
    { previousFacultyUserId: previousFacultyUserId ? String(previousFacultyUserId) : null, newFacultyUserId: String(newTeacher._id) },
  );

  return {
    id: String(saved._id),
    courseCode: course.courseCode,
    classId: normClass,
    section: normSection,
    currentFacultyName: newTeacher.displayName,
  };
}

/**
 * Purpose: Determine the live attendance window status dynamically from the current IST TimetableSlot(s), college off time, and Sunday maintenance.
 * Automatically reflects any timetable reschedule, afternoon lab slot, or room update without hardcoded times.
 * Inputs: Actor, manifest, courseOfferingId, classId, optional section.
 * Outputs: AttendanceWindowResult plus matched timetable metadata (lectureEndTime, room, slotType, hasTimetableSlot).
 * Side Effects: Reads TimetableSlot and AdminSetting.
 */
export async function getAttendanceWindowStatus(
  actor: Actor,
  manifest: WorkspaceManifest,
  courseOfferingId: string,
  classId: string,
  section = 'A',
) {
  const { course, normClass } = await resolveAuthorizedCourseBinding(actor, manifest, courseOfferingId, classId, section);
  const { collegeOffTime, sundayMaintenanceEnabled } = await loadAttendanceWindowConfig();
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const todayCode = (parts.find((p) => p.type === 'weekday')?.value ?? 'MON').toUpperCase().slice(0, 3);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const nowMinutes = (rawHour === 24 ? 0 : rawHour) * 60 + Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  const todaySlots = todayCode !== 'SUN'
    ? await TimetableSlot.find({
        classId: normClass,
        courseCode: course.courseCode,
        semester: course.semester,
        dayOfWeek: todayCode,
        deletedAt: null,
      })
        .sort({ startTime: 1 })
        .lean()
    : [];

  const toMin = (hhmm: string): number | null => {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const liveSlot = todaySlots.find((s) => {
    const sm = toMin(s.startTime);
    const em = toMin(s.endTime);
    return sm !== null && em !== null && nowMinutes >= sm - 5 && nowMinutes <= em + 10;
  });
  const upcomingSlot = todaySlots.find((s) => {
    const sm = toMin(s.startTime);
    return sm !== null && sm > nowMinutes;
  });
  const matchedSlot = liveSlot ?? upcomingSlot ?? todaySlots[0] ?? null;

  const baseWindow = evaluateAttendanceWindow({
    now,
    lectureStartTime: matchedSlot?.startTime ?? '09:00',
    collegeOffTime,
    sundayMaintenanceEnabled,
  });

  return {
    ...baseWindow,
    lectureEndTime: matchedSlot?.endTime ?? '',
    room: matchedSlot?.room ?? '',
    slotType: matchedSlot?.slotType ?? '',
    hasTimetableSlot: Boolean(matchedSlot),
  };
}

/**
 * Purpose: Fetch an existing daily attendance session (if already marked) plus active student roster for the course/class/section.
 * Inputs: Actor, manifest, courseOfferingId, classId, section, date (YYYY-MM-DD).
 * Outputs: Object with window status, session metadata, and student roster with current statuses.
 * Side Effects: Reads StudentProfile and FacultyAttendanceSession.
 */
export async function getAttendanceSession(
  actor: Actor,
  manifest: WorkspaceManifest,
  courseOfferingId: string,
  classId: string,
  section: string,
  date: string,
) {
  const { course, normClass, normSection } = await resolveAuthorizedCourseBinding(actor, manifest, courseOfferingId, classId, section);
  const [windowStatus, session, students] = await Promise.all([
    getAttendanceWindowStatus(actor, manifest, courseOfferingId, normClass, normSection),
    FacultyAttendanceSession.findOne({
      courseOfferingId: course._id,
      classId: normClass,
      section: normSection,
      date,
      deletedAt: null,
    }).lean(),
    StudentProfile.find({ classId: normClass, status: 'active', deletedAt: null })
      .select('studentId rollNumber fullName')
      .sort({ rollNumber: 1 })
      .lean(),
  ]);

  const statusMap = new Map((session?.entries ?? []).map((e) => [e.studentId, e.status]));
  return {
    window: windowStatus,
    course: { id: String(course._id), courseCode: course.courseCode, title: course.title, semester: course.semester },
    classId: normClass,
    section: normSection,
    date,
    topic: session?.topic ?? '',
    alreadyMarked: Boolean(session),
    students: students.map((s) => ({
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      status: (statusMap.get(s.studentId) ?? 'present') as 'present' | 'absent' | 'late',
    })),
  };
}

/**
 * Purpose: Save or update an idempotent daily attendance session enforcing live lecture/college-off/Sunday maintenance window on the server.
 * Inputs: Actor, manifest, validated session payload.
 * Outputs: Updated session summary and window metadata.
 * Side Effects: Upserts FacultyAttendanceSession, applies delta to AttendanceRecord, and writes AuditLog.
 */
export async function saveAttendanceSession(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: {
    courseOfferingId: string;
    classId: string;
    section: string;
    date: string;
    topic?: string;
    entries: AttendanceEntryInput[];
  },
) {
  if (!manifest.capabilities.attendance.write) {
    throw new FacultyServiceError(403, 'Attendance marking is disabled for your role under the Admin policy.');
  }
  const { course, normClass, normSection } = await resolveAuthorizedCourseBinding(
    actor,
    manifest,
    input.courseOfferingId,
    input.classId,
    input.section,
  );

  const windowStatus = await getAttendanceWindowStatus(actor, manifest, input.courseOfferingId, normClass, normSection);
  if (!windowStatus.isOpen && manifest.highestRole !== 'IT_CELL_ADMIN') {
    throw new FacultyServiceError(403, windowStatus.reason);
  }

  const existing = await FacultyAttendanceSession.findOne({
    courseOfferingId: course._id,
    classId: normClass,
    section: normSection,
    date: input.date,
    deletedAt: null,
  });

  const previousEntries: AttendanceEntryInput[] = existing
    ? existing.entries.map((e) => ({ studentId: e.studentId, status: e.status }))
    : [];
  const normalizedEntries: AttendanceEntryInput[] = input.entries.map((e) => ({
    studentId: e.studentId.trim().toUpperCase(),
    status: e.status,
  }));

  const deltas = computeSessionAttendanceDeltas(previousEntries, normalizedEntries);

  await withTransaction(async (txSession) => {
    const sOpt = sessionOpt(txSession);
    await FacultyAttendanceSession.findOneAndUpdate(
      {
        courseOfferingId: course._id,
        classId: normClass,
        section: normSection,
        date: input.date,
        deletedAt: null,
      },
      {
        $set: {
          departmentId: course.departmentId,
          semester: course.semester,
          topic: input.topic ?? '',
          entries: normalizedEntries,
          markedByUserId: actor.id,
          isSundayMaintenance: windowStatus.isSundayMaintenance,
        },
      },
      { upsert: true, new: true, runValidators: true, ...sOpt },
    );

    const statusByStudent = new Map(normalizedEntries.map((e) => [e.studentId, e.status]));
    for (const [studentId, delta] of deltas.entries()) {
      const existingRec = await AttendanceRecord.findOne(
        { studentId, courseOfferingId: course._id, deletedAt: null },
        null,
        sOpt,
      ).lean();
      const canonical = computeCanonicalAttendanceSummary([
        ...(existingRec?.recentLogs ?? []).map((log) => ({
          date: new Date(log.date).toISOString().slice(0, 10),
          status: (log.status === 'present' ? 'present' : 'absent') as 'present' | 'absent',
          topic: log.topic ?? '',
        })),
        {
          date: input.date,
          status: statusByStudent.get(studentId) ?? 'absent',
          topic: input.topic ?? '',
        },
      ]);
      await AttendanceRecord.findOneAndUpdate(
        { studentId, courseOfferingId: course._id, deletedAt: null },
        {
          $setOnInsert: {
            departmentId: course.departmentId,
            courseCode: course.courseCode,
            courseTitle: course.title,
            semester: course.semester,
          },
          $inc: {
            totalClasses: delta.totalDelta,
            attendedClasses: delta.attendedDelta,
          },
          $set: { recentLogs: canonical.recentLogs },
        },
        { upsert: true, new: true, ...sOpt },
      );
    }
  });

  await writeAcademicAudit(
    actor,
    existing ? 'FACULTY_ATTENDANCE_SESSION_UPDATED' : 'FACULTY_ATTENDANCE_SESSION_MARKED',
    `${existing ? 'Updated' : 'Marked'} attendance for ${course.courseCode} (${normClass}-${normSection}) on ${input.date}.`,
    String(course._id),
    `${course.courseCode} ${input.date}`,
    { count: normalizedEntries.length, sundayMaintenance: windowStatus.isSundayMaintenance },
  );

  return {
    saved: true,
    courseCode: course.courseCode,
    classId: normClass,
    section: normSection,
    date: input.date,
    entriesCount: normalizedEntries.length,
    isSundayMaintenance: windowStatus.isSundayMaintenance,
  };
}

/**
 * Purpose: Load course assessment max-mark config and student marks sheet with live server-computed attendance marks.
 * Inputs: Actor, manifest, courseOfferingId, classId, section.
 * Outputs: Config + student marks rows including attendancePercent, attendanceMarks, grandTotal, and grandMax.
 * Side Effects: Reads CourseMarksConfig, StudentProfile, AttendanceRecord, and FacultyStudentMarks.
 */
export async function getCourseMarksSheet(
  actor: Actor,
  manifest: WorkspaceManifest,
  courseOfferingId: string,
  classId: string,
  section = 'A',
) {
  if (!manifest.capabilities.marks.read) {
    throw new FacultyServiceError(403, 'Marks access is disabled for your role.');
  }
  const { course, normClass, normSection } = await resolveAuthorizedCourseBinding(actor, manifest, courseOfferingId, classId, section);

  const [savedConfig, students, attendanceRows, savedMarks] = await Promise.all([
    FacultyCourseMarksConfig.findOne({
      courseOfferingId: course._id,
      classId: normClass,
      section: normSection,
      semester: course.semester,
      deletedAt: null,
    }).lean(),
    StudentProfile.find({ classId: normClass, status: 'active', deletedAt: null })
      .select('studentId rollNumber fullName')
      .sort({ rollNumber: 1 })
      .lean(),
    AttendanceRecord.find({ courseOfferingId: course._id, deletedAt: null }).lean(),
    FacultyStudentMarks.find({
      courseOfferingId: course._id,
      classId: normClass,
      section: normSection,
      semester: course.semester,
      deletedAt: null,
    }).lean(),
  ]);

  const config: MarksConfigValues = {
    assignmentMax: savedConfig?.assignmentMax ?? 10,
    sessional1Max: savedConfig?.sessional1Max ?? 20,
    sessional2Max: savedConfig?.sessional2Max ?? 20,
    pptMax: savedConfig?.pptMax ?? 10,
    attendanceMax: savedConfig?.attendanceMax ?? 10,
  };

  const attMap = new Map(attendanceRows.map((a) => [a.studentId, a]));
  const marksMap = new Map(savedMarks.map((m) => [m.studentId, m]));
  const grandMax =
    Math.round(
      (config.assignmentMax + config.sessional1Max + config.sessional2Max + config.pptMax + config.attendanceMax) * 100,
    ) / 100;

  return {
    course: { id: String(course._id), courseCode: course.courseCode, title: course.title, semester: course.semester },
    classId: normClass,
    section: normSection,
    config,
    grandMax,
    students: students.map((s) => {
      const att = attMap.get(s.studentId);
      const saved = marksMap.get(s.studentId);
      const { attendancePercent, attendanceMarks } = computeAttendanceMarks(
        att?.attendedClasses ?? 0,
        att?.totalClasses ?? 0,
        config.attendanceMax,
      );
      const assignmentMarks = saved?.assignmentMarks ?? 0;
      const sessional1Marks = saved?.sessional1Marks ?? 0;
      const sessional2Marks = saved?.sessional2Marks ?? 0;
      const pptMarks = saved?.pptMarks ?? 0;
      const grandTotal =
        Math.round((assignmentMarks + sessional1Marks + sessional2Marks + pptMarks + attendanceMarks) * 100) / 100;

      return {
        studentId: s.studentId,
        rollNumber: s.rollNumber,
        fullName: s.fullName,
        assignmentMarks,
        sessional1Marks,
        sessional2Marks,
        pptMarks,
        attendancePercent,
        attendanceMarks,
        grandTotal,
        grandMax,
      };
    }),
  };
}

/**
 * Purpose: Save course-specific maximum marks (including attendanceMax that varies semester to semester).
 * Inputs: Actor, manifest, courseOfferingId, classId, section, and MarksConfigValues.
 * Outputs: Saved config values.
 * Side Effects: Upserts FacultyCourseMarksConfig and writes AuditLog.
 */
export async function saveCourseMarksConfig(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: {
    courseOfferingId: string;
    classId: string;
    section: string;
  } & MarksConfigValues,
) {
  if (!manifest.capabilities.marks.write) {
    throw new FacultyServiceError(403, 'Editing marks configuration is disabled for your role.');
  }
  const { course, normClass, normSection } = await resolveAuthorizedCourseBinding(
    actor,
    manifest,
    input.courseOfferingId,
    input.classId,
    input.section,
  );

  const saved = await FacultyCourseMarksConfig.findOneAndUpdate(
    {
      courseOfferingId: course._id,
      classId: normClass,
      section: normSection,
      semester: course.semester,
      deletedAt: null,
    },
    {
      $set: {
        departmentId: course.departmentId,
        assignmentMax: input.assignmentMax,
        sessional1Max: input.sessional1Max,
        sessional2Max: input.sessional2Max,
        pptMax: input.pptMax,
        attendanceMax: input.attendanceMax,
        updatedByUserId: actor.id,
      },
    },
    { upsert: true, new: true, runValidators: true },
  ).lean();

  await writeAcademicAudit(
    actor,
    'FACULTY_MARKS_CONFIG_UPDATED',
    `Updated assessment max marks for ${course.courseCode} (${normClass}-${normSection}).`,
    String(course._id),
    course.courseCode,
    { attendanceMax: input.attendanceMax },
  );

  return {
    assignmentMax: saved?.assignmentMax ?? input.assignmentMax,
    sessional1Max: saved?.sessional1Max ?? input.sessional1Max,
    sessional2Max: saved?.sessional2Max ?? input.sessional2Max,
    pptMax: saved?.pptMax ?? input.pptMax,
    attendanceMax: saved?.attendanceMax ?? input.attendanceMax,
  };
}

/**
 * Purpose: Upload/update student internal marks (Assignment, Sessional 1, Sessional 2, PPT) and auto-compute attendance marks + grand total on the server.
 * Inputs: Actor, manifest, courseOfferingId, classId, section, and entries array.
 * Outputs: Updated record count.
 * Side Effects: Upserts FacultyStudentMarks documents and writes AuditLog.
 */
export async function saveStudentMarksEntries(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: {
    courseOfferingId: string;
    classId: string;
    section: string;
    entries: Array<{
      studentId: string;
      assignmentMarks: number;
      sessional1Marks: number;
      sessional2Marks: number;
      pptMarks: number;
    }>;
  },
) {
  if (!manifest.capabilities.marks.write) {
    throw new FacultyServiceError(403, 'Uploading marks is disabled for your role.');
  }
  const { course, normClass, normSection } = await resolveAuthorizedCourseBinding(
    actor,
    manifest,
    input.courseOfferingId,
    input.classId,
    input.section,
  );

  const savedConfig = await FacultyCourseMarksConfig.findOne({
    courseOfferingId: course._id,
    classId: normClass,
    section: normSection,
    semester: course.semester,
    deletedAt: null,
  }).lean();

  const config: MarksConfigValues = {
    assignmentMax: savedConfig?.assignmentMax ?? 10,
    sessional1Max: savedConfig?.sessional1Max ?? 20,
    sessional2Max: savedConfig?.sessional2Max ?? 20,
    pptMax: savedConfig?.pptMax ?? 10,
    attendanceMax: savedConfig?.attendanceMax ?? 10,
  };

  const attRows = await AttendanceRecord.find({ courseOfferingId: course._id, deletedAt: null }).lean();
  const attMap = new Map(attRows.map((a) => [a.studentId, a]));

  for (const entry of input.entries) {
    const studentId = entry.studentId.trim().toUpperCase();
    const att = attMap.get(studentId);
    let totals;
    try {
      totals = computeAssessmentTotals(
        entry,
        config,
        att?.attendedClasses ?? 0,
        att?.totalClasses ?? 0,
      );
    } catch (err) {
      throw new FacultyServiceError(400, `${studentId}: ${err instanceof Error ? err.message : 'Invalid marks.'}`);
    }

    await FacultyStudentMarks.findOneAndUpdate(
      {
        courseOfferingId: course._id,
        classId: normClass,
        section: normSection,
        semester: course.semester,
        studentId,
        deletedAt: null,
      },
      {
        $set: {
          departmentId: course.departmentId,
          assignmentMarks: entry.assignmentMarks,
          sessional1Marks: entry.sessional1Marks,
          sessional2Marks: entry.sessional2Marks,
          pptMarks: entry.pptMarks,
          attendancePercent: totals.attendancePercent,
          attendanceMarks: totals.attendanceMarks,
          grandTotal: totals.grandTotal,
          grandMax: totals.grandMax,
          updatedByUserId: actor.id,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
  }

  await writeAcademicAudit(
    actor,
    'FACULTY_MARKS_UPLOADED',
    `Uploaded marks for ${input.entries.length} students in ${course.courseCode} (${normClass}-${normSection}).`,
    String(course._id),
    course.courseCode,
    { count: input.entries.length },
  );

  return { updated: input.entries.length, courseCode: course.courseCode };
}

/**
 * Purpose: Format a Date timestamp into an IST clock label (e.g. "09:14 AM") for HOD attendance compliance tracking.
 * Inputs: Date or null/undefined.
 * Outputs: Formatted IST time string or empty string.
 * Side Effects: None.
 */
function formatIstTime(date: Date | null | undefined): string {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

/**
 * Purpose: Return a full department-scoped inspection profile for a single faculty member when clicked by HOD/Dean/Principal/Admin.
 * Inputs: Authenticated supervisor Actor, WorkspaceManifest, and target facultyUserId.
 * Outputs: Profile metadata, assigned courses, students in those classes, tasks (kaam), and recent attendance session logs.
 * Side Effects: Performs read-only MongoDB queries scoped strictly to supervisor's department.
 */
export async function getFacultyMemberDetail(
  actor: Actor,
  manifest: WorkspaceManifest,
  facultyUserId: string,
) {
  if (!['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(manifest.highestRole)) {
    throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can inspect faculty profiles.');
  }

  const targetUser = await User.findOne({ _id: facultyUserId, status: 'active', deletedAt: null })
    .select('-passwordHash')
    .lean();
  if (!targetUser) {
    throw new FacultyServiceError(404, 'Faculty member not found.');
  }

  const targetDeptIds = targetUser.assignments
    .filter((a) => a.departmentId)
    .map((a) => String(a.departmentId));
  if (!isCollegeWideActor(actor) && !targetDeptIds.some((d) => manifest.departmentIds.includes(d))) {
    throw new FacultyServiceError(403, 'This faculty member is outside your authorized department.');
  }

  const allowedDeptObjectIds = isCollegeWideActor(actor)
    ? targetDeptIds.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id))
    : manifest.departmentIds.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));

  const deptFilter = allowedDeptObjectIds.length > 0 ? { departmentId: { $in: allowedDeptObjectIds } } : {};

  const { FacultyTask } = await import('../../database/models/FacultyTask.js');

  const [departments, bindings, nameCourses, tasks, sessions] = await Promise.all([
    allowedDeptObjectIds.length
      ? Department.find({ _id: { $in: allowedDeptObjectIds } }).select('code name').lean()
      : Promise.resolve([]),
    CourseTeachingBinding.find({
      currentFacultyUserId: targetUser._id,
      deletedAt: null,
      ...deptFilter,
    }).lean(),
    CourseOffering.find({
      deletedAt: null,
      ...deptFilter,
      facultyName: { $regex: `^${targetUser.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
    }).lean(),
    FacultyTask.find({
      deletedAt: null,
      $or: [{ assignedToUserId: targetUser._id }, { assignedByUserId: targetUser._id }],
      ...deptFilter,
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean(),
    FacultyAttendanceSession.find({
      markedByUserId: targetUser._id,
      deletedAt: null,
      ...deptFilter,
    })
      .sort({ date: -1, updatedAt: -1 })
      .limit(30)
      .lean(),
  ]);

  const boundCourseIds = bindings.map((b) => b.courseOfferingId);
  const boundCourses = boundCourseIds.length
    ? await CourseOffering.find({ _id: { $in: boundCourseIds }, deletedAt: null }).lean()
    : [];

  const courseMap = new Map<string, { id: string; courseCode: string; title: string; classId: string; semester: number; credits: number }>();
  for (const c of [...boundCourses, ...nameCourses]) {
    courseMap.set(String(c._id), {
      id: String(c._id),
      courseCode: c.courseCode,
      title: c.title,
      classId: c.classId,
      semester: c.semester,
      credits: c.credits,
    });
  }
  const courses = Array.from(courseMap.values());
  const classIds = [...new Set(courses.map((c) => c.classId))];

  const students = classIds.length
    ? await StudentProfile.find({ classId: { $in: classIds }, status: 'active', deletedAt: null, ...deptFilter })
        .select('studentId rollNumber fullName classId semester')
        .sort({ classId: 1, rollNumber: 1 })
        .limit(120)
        .lean()
    : [];

  const sessionCourseMap = new Map(courses.map((c) => [c.id, c]));

  return {
    profile: {
      id: String(targetUser._id),
      loginId: targetUser.loginId,
      displayName: targetUser.displayName,
      email: targetUser.email ?? '',
      role: targetUser.assignments[0]?.role ?? 'FACULTY',
      departmentCode: departments[0]?.code ?? '',
      departmentName: departments[0]?.name ?? '',
    },
    courses,
    students: students.map((s) => ({
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      classId: s.classId,
      semester: s.semester,
    })),
    tasks: tasks.map((t) => ({
      id: String(t._id),
      title: t.title,
      status: t.status,
      priority: t.priority,
      assignedByName: t.assignedByName,
      assignedToName: t.assignedToName,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
    })),
    attendanceSessions: sessions.map((s) => {
      const course = sessionCourseMap.get(String(s.courseOfferingId));
      const presentCount = s.entries.filter((e) => e.status === 'present').length;
      const absentCount = s.entries.filter((e) => e.status === 'absent').length;
      const lateCount = s.entries.filter((e) => e.status === 'late').length;
      const ts = (s as { updatedAt?: Date; createdAt?: Date }).updatedAt ?? (s as { createdAt?: Date }).createdAt ?? null;
      return {
        id: String(s._id),
        date: s.date,
        courseCode: course?.courseCode ?? '',
        courseTitle: course?.title ?? '',
        classId: s.classId,
        section: s.section,
        markedAt: ts ? ts.toISOString() : null,
        markedTimeLabel: formatIstTime(ts),
        presentCount,
        absentCount,
        lateCount,
        isSundayMaintenance: Boolean(s.isSundayMaintenance),
      };
    }),
  };
}

/**
 * Purpose: Build a daily department attendance compliance report for HOD/Dean/Principal/Admin showing
 * which teacher took attendance in which class, whether it was taken or missed, and the exact IST time.
 * Inputs: Authenticated supervisor Actor, WorkspaceManifest, and date string (YYYY-MM-DD).
 * Outputs: Summary counts and joined lecture/session compliance items.
 * Side Effects: Performs read-only MongoDB queries scoped to supervisor's department.
 */
export async function getDepartmentAttendanceMonitor(
  actor: Actor,
  manifest: WorkspaceManifest,
  date: string,
) {
  if (!['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(manifest.highestRole)) {
    throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can view department attendance logs.');
  }

  const deptObjectIds = manifest.departmentIds
    .filter((id) => mongoose.isValidObjectId(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  const courseFilter: Record<string, unknown> = { deletedAt: null };
  if (!isCollegeWideActor(actor)) {
    if (!deptObjectIds.length) return { date, dayOfWeek: '', summary: { totalScheduled: 0, takenCount: 0, pendingCount: 0 }, items: [] };
    courseFilter.departmentId = { $in: deptObjectIds };
  }

  const dayCodes = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const parsedDate = new Date(`${date}T12:00:00+05:30`);
  const dayOfWeek = dayCodes[parsedDate.getDay()] ?? 'MON';

  const courses = await CourseOffering.find(courseFilter).lean();
  const classIds = [...new Set(courses.map((c) => c.classId))];
  const courseIds = courses.map((c) => c._id);

  const [slots, sessions] = await Promise.all([
    dayOfWeek !== 'SUN' && classIds.length > 0
      ? TimetableSlot.find({ classId: { $in: classIds }, dayOfWeek, deletedAt: null }).sort({ startTime: 1 }).lean()
      : Promise.resolve([]),
    courseIds.length > 0
      ? FacultyAttendanceSession.find({ courseOfferingId: { $in: courseIds }, date, deletedAt: null }).lean()
      : Promise.resolve([]),
  ]);

  const userIds = [...new Set(sessions.map((s) => String(s.markedByUserId)))];
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } }).select('displayName loginId').lean()
    : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const courseByCodeClass = new Map(courses.map((c) => [`${c.courseCode}|${c.classId}`, c]));
  const courseById = new Map(courses.map((c) => [String(c._id), c]));
  const sessionByCourseClass = new Map(sessions.map((s) => [`${String(s.courseOfferingId)}|${s.classId}`, s]));
  const matchedSessionIds = new Set<string>();

  const items: Array<{
    key: string;
    courseCode: string;
    courseTitle: string;
    classId: string;
    section: string;
    facultyName: string;
    scheduledTime: string;
    status: 'taken' | 'pending';
    markedByName: string;
    markedAt: string | null;
    markedTimeLabel: string;
    presentCount: number;
    absentCount: number;
    lateCount: number;
    isSundayMaintenance: boolean;
  }> = [];

  for (const slot of slots) {
    const course = courseByCodeClass.get(`${slot.courseCode}|${slot.classId}`);
    const session = course ? sessionByCourseClass.get(`${String(course._id)}|${slot.classId}`) : undefined;
    if (session) matchedSessionIds.add(String(session._id));
    const marker = session ? userMap.get(String(session.markedByUserId)) : undefined;
    const ts = session ? ((session as { updatedAt?: Date; createdAt?: Date }).updatedAt ?? (session as { createdAt?: Date }).createdAt ?? null) : null;

    items.push({
      key: `slot-${String(slot._id)}`,
      courseCode: slot.courseCode,
      courseTitle: slot.courseTitle,
      classId: slot.classId,
      section: session?.section ?? 'A',
      facultyName: slot.facultyName,
      scheduledTime: `${slot.startTime}–${slot.endTime}`,
      status: session ? 'taken' : 'pending',
      markedByName: marker?.displayName ?? '',
      markedAt: ts ? ts.toISOString() : null,
      markedTimeLabel: formatIstTime(ts),
      presentCount: session ? session.entries.filter((e) => e.status === 'present').length : 0,
      absentCount: session ? session.entries.filter((e) => e.status === 'absent').length : 0,
      lateCount: session ? session.entries.filter((e) => e.status === 'late').length : 0,
      isSundayMaintenance: Boolean(session?.isSundayMaintenance),
    });
  }

  for (const session of sessions) {
    if (matchedSessionIds.has(String(session._id))) continue;
    const course = courseById.get(String(session.courseOfferingId));
    const marker = userMap.get(String(session.markedByUserId));
    const ts = (session as { updatedAt?: Date; createdAt?: Date }).updatedAt ?? (session as { createdAt?: Date }).createdAt ?? null;
    items.push({
      key: `sess-${String(session._id)}`,
      courseCode: course?.courseCode ?? '',
      courseTitle: course?.title ?? '',
      classId: session.classId,
      section: session.section,
      facultyName: course?.facultyName ?? marker?.displayName ?? '',
      scheduledTime: session.isSundayMaintenance ? 'Sunday Maintenance' : 'Extra / Unscheduled',
      status: 'taken',
      markedByName: marker?.displayName ?? '',
      markedAt: ts ? ts.toISOString() : null,
      markedTimeLabel: formatIstTime(ts),
      presentCount: session.entries.filter((e) => e.status === 'present').length,
      absentCount: session.entries.filter((e) => e.status === 'absent').length,
      lateCount: session.entries.filter((e) => e.status === 'late').length,
      isSundayMaintenance: Boolean(session.isSundayMaintenance),
    });
  }

  const takenCount = items.filter((i) => i.status === 'taken').length;
  const pendingCount = items.filter((i) => i.status === 'pending').length;

  return {
    date,
    dayOfWeek,
    summary: {
      totalScheduled: items.length,
      takenCount,
      pendingCount,
    },
    items,
  };
}

/**
 * Purpose: Return a side-by-side multi-department breakdown for Dean, Principal, and IT Cell Admin oversight.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Array of department summaries (HOD name, faculty/course/student counts, pending gate passes, open/completed tasks, today's attendance sessions).
 * Side Effects: Performs read-only MongoDB aggregations scoped to the actor's assigned departments (or all departments for Principal/Admin).
 */
export async function getMultiDepartmentSummary(
  actor: Actor,
  manifest: WorkspaceManifest,
) {
  if (!['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'].includes(manifest.highestRole)) {
    throw new FacultyServiceError(403, 'Multi-department comparison requires Dean, Principal, or IT Cell Admin role.');
  }

  const deptFilter: Record<string, unknown> = { status: 'active', deletedAt: null };
  if (!isCollegeWideActor(actor)) {
    const allowedIds = manifest.departmentIds
      .filter((id) => mongoose.isValidObjectId(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (!allowedIds.length) return [];
    deptFilter._id = { $in: allowedIds };
  }

  const departments = await Department.find(deptFilter).sort({ name: 1 }).lean();
  if (!departments.length) return [];

  const deptIds = departments.map((d) => d._id);
  const hodIds = departments.map((d) => d.hodUserId).filter(Boolean);
  const todayIso = new Date().toISOString().slice(0, 10);
  const { FacultyTask } = await import('../../database/models/FacultyTask.js');

  const [hodUsers, facultyAgg, courseAgg, studentAgg, openTaskAgg, completedTaskAgg, todayAttAgg] = await Promise.all([
    hodIds.length
      ? User.find({ _id: { $in: hodIds }, status: 'active', deletedAt: null }).select('displayName').lean()
      : Promise.resolve([]),
    User.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { status: 'active', deletedAt: null } },
      { $unwind: '$assignments' },
      { $match: { 'assignments.role': { $in: ['HOD', 'CLASS_MENTOR', 'FACULTY', 'STAFF'] }, 'assignments.departmentId': { $in: deptIds } } },
      { $group: { _id: '$assignments.departmentId', count: { $sum: 1 } } },
    ]),
    CourseOffering.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { departmentId: { $in: deptIds }, deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
    StudentProfile.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { departmentId: { $in: deptIds }, status: 'active', deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
    FacultyTask.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { departmentId: { $in: deptIds }, status: { $in: ['pending', 'in_progress', 'submitted', 'revision_requested'] }, deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
    FacultyTask.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { departmentId: { $in: deptIds }, status: 'completed', deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
    FacultyAttendanceSession.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { departmentId: { $in: deptIds }, date: todayIso, deletedAt: null } },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
  ]);

  const toCountMap = (rows: Array<{ _id: mongoose.Types.ObjectId; count: number }>) =>
    new Map(rows.map((r) => [String(r._id), r.count]));

  const hodMap = new Map(hodUsers.map((u) => [String(u._id), u.displayName]));
  const facultyMap = toCountMap(facultyAgg);
  const courseMap = toCountMap(courseAgg);
  const studentMap = toCountMap(studentAgg);
  const openTaskMap = toCountMap(openTaskAgg);
  const completedTaskMap = toCountMap(completedTaskAgg);
  const todayAttMap = toCountMap(todayAttAgg);

  return departments.map((dept) => {
    const id = String(dept._id);
    return {
      departmentId: id,
      code: dept.code,
      name: dept.name,
      hodName: dept.hodUserId ? (hodMap.get(String(dept.hodUserId)) ?? 'Unassigned') : 'Unassigned',
      facultyCount: facultyMap.get(id) ?? 0,
      coursesCount: courseMap.get(id) ?? 0,
      studentsCount: studentMap.get(id) ?? 0,
      openTasksCount: openTaskMap.get(id) ?? 0,
      completedTasksCount: completedTaskMap.get(id) ?? 0,
      todayAttendanceMarked: todayAttMap.get(id) ?? 0,
    };
  });
}
