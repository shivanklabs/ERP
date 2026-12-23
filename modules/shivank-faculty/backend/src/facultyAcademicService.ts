import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AdminSetting } from '../../../shivank-admin/database/models/AdminSetting.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { AttendanceRecord } from '../../../dev-student/database/models/AttendanceRecord.js';
import { CourseOffering } from '../../../dev-student/database/models/CourseOffering.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import { TimetableSlot } from '../../../dev-student/database/models/TimetableSlot.js';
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
 * Purpose: Determine the live attendance window status for a course/class based on its timetable start time, college off time, and Sunday maintenance.
 * Inputs: Actor, manifest, courseOfferingId, classId, optional section.
 * Outputs: AttendanceWindowResult object.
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
  const dayCodes = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const todayCode = dayCodes[new Date().getDay()];
  const slot = todayCode !== 'SUN'
    ? await TimetableSlot.findOne({
        classId: normClass,
        courseCode: course.courseCode,
        dayOfWeek: todayCode,
        deletedAt: null,
      })
        .sort({ startTime: 1 })
        .lean()
    : null;

  return evaluateAttendanceWindow({
    now: new Date(),
    lectureStartTime: slot?.startTime ?? '09:00',
    collegeOffTime,
    sundayMaintenanceEnabled,
  });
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
    { upsert: true, new: true, runValidators: true },
  );

  for (const [studentId, delta] of deltas.entries()) {
    await AttendanceRecord.findOneAndUpdate(
      { studentId, courseOfferingId: course._id, deletedAt: null },
      {
        $setOnInsert: {
          courseCode: course.courseCode,
          courseTitle: course.title,
          semester: course.semester,
        },
        $inc: {
          totalClasses: delta.totalDelta,
          attendedClasses: delta.attendedDelta,
        },
      },
      { upsert: true, new: true },
    );
  }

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
