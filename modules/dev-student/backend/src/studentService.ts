import {
  AcademicHoliday,
  AttendanceRecord,
  CourseOffering,
  StudentEnrollment,
  StudentProfile,
  TimetableSlot,
  WEEK_DAYS,
} from '../../../../shared/academics-core/index.js';
import { CommBroadcast } from '../../../communication/database/models/CommBroadcast.js';
import { AssignmentSubmission } from '../../database/models/AssignmentSubmission.js';
import { GatepassRequest } from '../../database/models/GatepassRequest.js';
import { ProfileChangeRequest } from '../../database/models/ProfileChangeRequest.js';
import { StudentAnnouncement } from '../../database/models/StudentAnnouncement.js';
import { StudentAssignment } from '../../database/models/StudentAssignment.js';
import { StudentComplaint } from '../../database/models/StudentComplaint.js';
import { fetchStudentFeeContract } from './contracts/crossModuleContracts.js';
import type { HydratedStudentProfile } from './middleware/studentAuth.js';
import { roundAttendancePercent } from './studentPolicy.js';

/**
 * Purpose: Return the current weekday code matching TimetableSlot WEEK_DAYS (mapping Sunday to MON).
 * Inputs: Optional Date instance (defaults to current time).
 * Outputs: Weekday enum code ('MON'..'SAT').
 * Side Effects: None.
 */
export function todayWeekdayCode(date: Date = new Date()): (typeof WEEK_DAYS)[number] {
  const map: Record<number, (typeof WEEK_DAYS)[number]> = {
    0: 'MON',
    1: 'MON',
    2: 'TUE',
    3: 'WED',
    4: 'THU',
    5: 'FRI',
    6: 'SAT',
  };
  return map[date.getDay()] ?? 'MON';
}

/**
 * Purpose: Build the Student Portal dashboard payload aggregating enrollments, attendance, schedule, assignments, announcements, and fee summary.
 * Inputs: Verified StudentProfileContext from middleware.
 * Outputs: Structured dashboard DTO ready for JSON response.
 * Side Effects: Runs parallel read-only queries across student collections and fee contract.
 */
export async function getStudentDashboard(profile: HydratedStudentProfile) {
  const activeDay = todayWeekdayCode();

  const [
    enrollments,
    classCourses,
    attendanceRecords,
    assignments,
    submissions,
    todaySlots,
    announcements,
    commBroadcasts,
    feeSummary,
    gatepassCount,
    complaintCount,
  ] = await Promise.all([
    StudentEnrollment.find({ studentId: profile.studentId, semester: profile.semester, status: 'enrolled', deletedAt: null }).lean(),
    CourseOffering.find({ departmentId: profile.departmentId, classId: profile.classId, semester: profile.semester, deletedAt: null }).select('_id').lean(),
    AttendanceRecord.find({ studentId: profile.studentId, semester: profile.semester, deletedAt: null }).sort({ courseCode: 1 }).lean(),
    StudentAssignment.find({ classId: profile.classId, semester: profile.semester, deletedAt: null }).sort({ dueDate: 1 }).lean(),
    AssignmentSubmission.find({ studentId: profile.studentId, deletedAt: null }).lean(),
    TimetableSlot.find({ classId: profile.classId, semester: profile.semester, dayOfWeek: activeDay, deletedAt: null })
      .sort({ startTime: 1 })
      .lean(),
    StudentAnnouncement.find({
      deletedAt: null,
      $or: [
        { audienceScope: 'all' },
        { audienceScope: 'department', departmentId: profile.departmentId },
        { audienceScope: 'class', classId: profile.classId },
      ],
    })
      .sort({ publishedAt: -1 })
      .limit(12)
      .lean(),
    CommBroadcast.find({
      deletedAt: null,
      status: 'APPROVED',
      $or: [
        ...(profile.userId ? [{ 'targetScope.resolvedUserIds': profile.userId }] : []),
        { departmentId: profile.departmentId, targetAudience: { $in: ['ALL_DEPT', 'STUDENTS'] }, 'targetScope.resolvedUserIds': { $size: 0 } },
        { departmentId: profile.departmentId, targetAudience: { $in: ['ALL_DEPT', 'STUDENTS'] }, targetScope: { $exists: false } },
      ],
    })
      .select('title body refNumber category priority publishedAt createdAt formatMode')
      .sort({ publishedAt: -1, createdAt: -1 })
      .limit(12)
      .lean(),
    fetchStudentFeeContract(profile.studentId),
    GatepassRequest.countDocuments({ studentId: profile.studentId, deletedAt: null }),
    StudentComplaint.countDocuments({ studentId: profile.studentId, deletedAt: null }),
  ]);

  const totalClasses = attendanceRecords.reduce((sum, record) => sum + record.totalClasses, 0);
  const attendedClasses = attendanceRecords.reduce((sum, record) => sum + record.attendedClasses, 0);
  const overallAttendancePercent = roundAttendancePercent(attendedClasses, totalClasses);

  const submittedIds = new Set(
    submissions
      .filter((item) => item.status !== 'pending')
      .map((item) => String(item.assignmentId)),
  );
  const pendingAssignments = assignments.filter((item) => !submittedIds.has(String(item._id)));

  return {
    profile: {
      studentId: profile.studentId,
      rollNumber: profile.rollNumber,
      fullName: profile.fullName,
      program: profile.program,
      avatarUrl: profile.avatarUrl,
      departmentCode: profile.departmentCode,
      departmentName: profile.departmentName,
      classId: profile.classId,
      semester: profile.semester,
      academicYear: profile.academicYear,
      mentorName: profile.mentorName,
    },
    metrics: {
      enrolledCourses: new Set([
        ...enrollments.map((item) => String(item.courseOfferingId)),
        ...classCourses.map((item) => String(item._id)),
      ]).size,
      overallAttendancePercent,
      attendedClasses,
      totalClasses,
      pendingAssignments: pendingAssignments.length,
      gatepassesCount: gatepassCount,
      complaintsCount: complaintCount,
    },
    subjectAttendance: attendanceRecords.map((record) => ({
      courseCode: record.courseCode,
      courseTitle: record.courseTitle,
      attendedClasses: record.attendedClasses,
      totalClasses: record.totalClasses,
      percentage: roundAttendancePercent(record.attendedClasses, record.totalClasses) ?? 0,
    })),
    feeSummary: {
      available: feeSummary.available,
      totalBilled: feeSummary.totalBilled,
      totalPaid: feeSummary.totalPaid,
      totalDue: feeSummary.totalDue,
    },
    activeDay,
    todaySchedule: todaySlots.map((slot) => ({
      id: String(slot._id),
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      courseCode: slot.courseCode,
      courseTitle: slot.courseTitle,
      facultyName: slot.facultyName,
      room: slot.room,
      slotType: slot.slotType,
    })),
    upcomingAssignments: pendingAssignments.slice(0, 4).map((item) => ({
      id: String(item._id),
      courseCode: item.courseCode,
      title: item.title,
      dueDate: item.dueDate,
    })),
    announcements: [
      ...announcements.map((item) => ({
        id: String(item._id),
        title: item.title,
        message: item.message,
        category: item.category,
        tone: item.tone,
        publishedAt: item.publishedAt,
      })),
      ...commBroadcasts.map((item) => ({
        id: `bc-${String(item._id)}`,
        title: item.refNumber ? `[${item.refNumber}] ${item.title}` : item.title,
        message: item.body,
        category: item.category,
        tone: item.priority === 'URGENT' || item.priority === 'HIGH' ? ('warning' as const) : ('info' as const),
        publishedAt: item.publishedAt ?? item.createdAt,
      })),
    ]
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
      .slice(0, 16),
  };
}

/**
 * Purpose: Build attendance summary filtered by scope (semester, month, or academic year) plus upcoming holidays.
 * Inputs: StudentProfileContext and raw query parameters (scope, month, semester).
 * Outputs: Normalized attendance summary DTO with subject breakdown and available filters.
 * Side Effects: Read-only queries on AttendanceRecord and AcademicHoliday.
 */
export async function getStudentAttendanceSummary(
  profile: HydratedStudentProfile,
  params: { scopeRaw?: string; requestedMonth?: string; semesterParam?: string },
) {
  const scope: 'semester' | 'month' | 'year' =
    params.scopeRaw === 'month' || params.scopeRaw === 'year' ? params.scopeRaw : 'semester';
  const requestedMonth = params.requestedMonth?.trim() ?? '';
  const parsedSemester = params.semesterParam?.trim() ? Number(params.semesterParam.trim()) : NaN;
  const activeSemester =
    Number.isInteger(parsedSemester) && parsedSemester >= 1 && parsedSemester <= 12
      ? parsedSemester
      : profile.semester;

  const queryFilter =
    scope === 'year'
      ? { studentId: profile.studentId, academicYear: profile.academicYear, deletedAt: null }
      : { studentId: profile.studentId, semester: activeSemester, deletedAt: null };

  const [records, semesterRows, holidays] = await Promise.all([
    AttendanceRecord.find(queryFilter).sort({ semester: -1, courseCode: 1 }).lean(),
    AttendanceRecord.distinct('semester', { studentId: profile.studentId, deletedAt: null }),
    AcademicHoliday.find({ date: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }, deletedAt: null })
      .sort({ date: 1 })
      .limit(10)
      .lean(),
  ]);

  const semestersAvailable = Array.from(
    new Set([...(semesterRows as number[]), profile.semester].filter((n) => Number.isInteger(n) && n >= 1)),
  ).sort((a, b) => b - a);

  const monthMap = new Map<string, string>();
  for (const rec of records) {
    for (const m of rec.monthlyStats ?? []) {
      if (!monthMap.has(m.month)) monthMap.set(m.month, m.label);
    }
  }
  const availableMonths = [...monthMap.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, label]) => ({ month, label }));

  const activeMonth = requestedMonth && monthMap.has(requestedMonth)
    ? requestedMonth
    : availableMonths[0]?.month ?? '';

  const subjects = records.map((item) => {
    const monthStat = scope === 'month' && activeMonth
      ? (item.monthlyStats ?? []).find((m) => m.month === activeMonth)
      : null;
    const total = monthStat ? monthStat.totalClasses : scope === 'month' && activeMonth ? 0 : item.totalClasses;
    const attended = monthStat ? monthStat.attendedClasses : scope === 'month' && activeMonth ? 0 : item.attendedClasses;

    return {
      id: String(item._id),
      semester: item.semester,
      courseCode: item.courseCode,
      courseTitle: item.courseTitle,
      totalClasses: total,
      attendedClasses: attended,
      percentage: roundAttendancePercent(attended, total),
      recentLogs: [...item.recentLogs]
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        .slice(0, 5),
    };
  });

  const totalClasses = subjects.reduce((sum, item) => sum + item.totalClasses, 0);
  const attendedClasses = subjects.reduce((sum, item) => sum + item.attendedClasses, 0);

  return {
    scope,
    activeMonth,
    availableMonths,
    semester: activeSemester,
    semestersAvailable,
    academicYear: profile.academicYear,
    overallPercentage: roundAttendancePercent(attendedClasses, totalClasses),
    totalClasses,
    attendedClasses,
    subjects,
    upcomingHolidays: holidays.map((h) => ({
      id: String(h._id),
      title: h.title,
      date: h.date,
      holidayType: h.holidayType,
      description: h.description,
    })),
  };
}

/**
 * Purpose: List active student profiles matching optional search text for IT_CELL_ADMIN portal inspection.
 * Inputs: Optional search string q.
 * Outputs: Up to 100 student summary items.
 * Side Effects: Read-only query on StudentProfile.
 */
export async function listInspectableStudents(q: string) {
  const filter: Record<string, unknown> = { status: 'active', deletedAt: null };
  if (q) {
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { studentId: { $regex: escaped, $options: 'i' } },
      { rollNumber: { $regex: escaped, $options: 'i' } },
      { fullName: { $regex: escaped, $options: 'i' } },
      { classId: { $regex: escaped, $options: 'i' } },
      { departmentCode: { $regex: escaped, $options: 'i' } },
    ];
  }
  const rows = await StudentProfile.find(filter)
    .sort({ studentId: 1 })
    .limit(100)
    .select('studentId rollNumber fullName departmentCode classId program semester')
    .lean();
  return rows.map((row) => ({
    studentId: row.studentId,
    rollNumber: row.rollNumber,
    fullName: row.fullName,
    departmentCode: row.departmentCode,
    classId: row.classId,
    program: row.program ?? 'B.Tech',
    semester: row.semester,
  }));
}

/**
 * Purpose: Fetch student profile paired with active semester courses and pending contact change requests.
 * Inputs: StudentProfileContext.
 * Outputs: Full student profile DTO including courses and changeRequests arrays.
 * Side Effects: Read-only queries on StudentEnrollment, CourseOffering, and ProfileChangeRequest.
 */
export async function getStudentProfileDetail(profile: HydratedStudentProfile) {
  const [enrollments, changeRequests] = await Promise.all([
    StudentEnrollment.find({ studentId: profile.studentId, semester: profile.semester, deletedAt: null }).lean(),
    ProfileChangeRequest.find({ studentId: profile.studentId, deletedAt: null }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);

  const courseIdSet = new Set<string>(enrollments.map((e) => String(e.courseOfferingId)));
  const classCourseFilter = {
    departmentId: profile.departmentId,
    classId: profile.classId,
    semester: profile.semester,
    deletedAt: null,
  };
  const courseQuery =
    courseIdSet.size > 0
      ? { deletedAt: null, $or: [{ _id: { $in: [...courseIdSet] } }, classCourseFilter] }
      : classCourseFilter;
  const courses = await CourseOffering.find(courseQuery).sort({ courseCode: 1 }).lean();

  return {
    ...profile,
    courses: courses.map((course) => ({
      courseCode: course.courseCode,
      title: course.title,
      credits: course.credits,
      facultyName: course.facultyName,
    })),
    changeRequests: changeRequests.map((reqItem) => ({
      id: String(reqItem._id),
      requestedPhone: reqItem.requestedPhone,
      requestedAlternateEmail: reqItem.requestedAlternateEmail,
      requestedGuardianContactName: reqItem.requestedGuardianContactName ?? '',
      requestedGuardianPhone: reqItem.requestedGuardianPhone ?? '',
      requestedCurrentAddress: reqItem.requestedCurrentAddress ?? '',
      reason: reqItem.reason,
      status: reqItem.status,
      reviewNote: reqItem.reviewNote,
      createdAt: reqItem.createdAt,
    })),
  };
}

/**
 * Purpose: Fetch enrolled courses and assignments merged with student submission state for the current semester.
 * Inputs: StudentProfileContext.
 * Outputs: { semester, courses, assignments }.
 * Side Effects: Read-only queries on StudentEnrollment, CourseOffering, StudentAssignment, AssignmentSubmission.
 */
export async function getStudentCoursesAndAssignments(profile: HydratedStudentProfile) {
  const enrollments = await StudentEnrollment.find({
    studentId: profile.studentId,
    semester: profile.semester,
    deletedAt: null,
  }).lean();

  const courseIds = enrollments.map((item) => item.courseOfferingId);
  const classCourseFilter = {
    departmentId: profile.departmentId,
    classId: profile.classId,
    semester: profile.semester,
    deletedAt: null,
  };
  const courseQuery =
    courseIds.length > 0
      ? { deletedAt: null, $or: [{ _id: { $in: courseIds } }, classCourseFilter] }
      : classCourseFilter;
  const [offerings, assignments, submissions] = await Promise.all([
    CourseOffering.find(courseQuery).sort({ courseCode: 1 }).lean(),
    StudentAssignment.find({
      classId: profile.classId,
      semester: profile.semester,
      deletedAt: null,
    })
      .sort({ dueDate: 1 })
      .lean(),
    AssignmentSubmission.find({ studentId: profile.studentId, deletedAt: null }).lean(),
  ]);

  const enrollmentByCourseId = new Map(enrollments.map((item) => [String(item.courseOfferingId), item]));
  const submissionByAssignmentId = new Map(submissions.map((item) => [String(item.assignmentId), item]));

  return {
    semester: profile.semester,
    courses: offerings.map((course) => ({
      id: String(course._id),
      courseCode: course.courseCode,
      title: course.title,
      credits: course.credits,
      facultyName: course.facultyName,
      syllabusUrl: course.syllabusUrl ?? '',
      materials: course.materials ?? [],
      enrollmentStatus: enrollmentByCourseId.get(String(course._id))?.status ?? 'enrolled',
    })),
    assignments: assignments.map((assignment) => {
      const submission = submissionByAssignmentId.get(String(assignment._id));
      return {
        id: String(assignment._id),
        courseCode: assignment.courseCode,
        courseTitle: assignment.courseTitle,
        title: assignment.title,
        description: assignment.description ?? '',
        dueDate: assignment.dueDate,
        maxMarks: assignment.maxMarks,
        resourceUrl: assignment.resourceUrl ?? '',
        materials: assignment.materials ?? [],
        submission: {
          status: submission?.status ?? 'pending',
          submittedAt: submission?.submittedAt ?? null,
          submissionText: submission?.submissionText ?? '',
          attachmentUrl: submission?.attachmentUrl ?? '',
          marksObtained: submission?.marksObtained ?? null,
          feedback: submission?.feedback ?? '',
        },
      };
    }),
  };
}
