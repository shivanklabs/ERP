import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import type { Actor } from '../../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../../../shivank-admin/database/models/AuditLog.js';
import { User } from '../../../../shivank-admin/database/models/User.js';
import {
  AcademicHoliday,
  AttendanceRecord,
  CourseOffering,
  StudentEnrollment,
  StudentProfile,
  TimetableSlot,
  WEEK_DAYS,
  formatUsernameLoginId,
  generateTempPassword,
} from '../../../../../shared/academics-core/index.js';
import { AssignmentSubmission } from '../../../../dev-student/database/models/AssignmentSubmission.js';
import { StudentAnnouncement } from '../../../../dev-student/database/models/StudentAnnouncement.js';
import { StudentAssignment } from '../../../../dev-student/database/models/StudentAssignment.js';
import {
  fetchStudentExamContract,
  fetchStudentFeeContract,
  fetchStudentLibraryContract,
} from '../../../../dev-student/backend/src/contracts/crossModuleContracts.js';
import {
  GuardianInquiry,
  type GuardianInquiryCategory,
  type GuardianInquiryStatus,
} from '../../../database/models/GuardianInquiry.js';
import {
  GuardianStudentLink,
  type GuardianRelationship,
  type GuardianVerificationMethod,
  type GuardianVerificationStatus,
} from '../../../database/models/GuardianStudentLink.js';
import { ParentNotification } from '../../../database/models/ParentNotification.js';
import { ParentProfile } from '../../../database/models/ParentProfile.js';
import type {
  AuthorizedChildContext,
  HydratedGuardianLink,
  HydratedParentProfile,
} from '../middleware/parentAuth.js';
import {
  canManageStudentGuardianLink,
  canPublishParentNotification,
  isVerifiedActiveLink,
  resolveAuthorizedChildLink,
  type ParentScopeKey,
} from '../policy.js';

export class ParentServiceError extends Error {
  readonly status: number;

  /**
   * Purpose: Represent domain and authorization errors with explicit HTTP status codes in the Parent Portal service.
   * Inputs: HTTP status code and human-readable error message.
   * Outputs: ParentServiceError instance.
   * Side Effects: None.
   */
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Purpose: Round an attendance ratio to one decimal place while guarding against zero denominators.
 * Inputs: attended class count and total class count.
 * Outputs: Percentage rounded to 0.1 or null if total is zero or negative.
 * Side Effects: None.
 */
function roundPercent(attended: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((attended / total) * 1000) / 10;
}

/**
 * Purpose: Escape special regular-expression characters before building a MongoDB case-insensitive search pattern.
 * Inputs: Raw search string.
 * Outputs: Escaped regex-safe string.
 * Side Effects: None.
 */
function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Purpose: Allocate a unique login ID with the PAR prefix for a new Parent user account.
 * Inputs: None.
 * Outputs: Unique uppercase login ID string.
 * Side Effects: Queries User collection to prevent collisions.
 */
/**
 * Purpose: Allocate a unified readable username-style ID (e.g. RAMESH101) used as both parent loginId and parentProfileId.
 * Inputs: Parent fullName string.
 * Outputs: Unique uppercase username ID string.
 * Side Effects: Queries User and ParentProfile collections to prevent collisions.
 */
async function allocateUniqueParentLoginId(fullName: string): Promise<string> {
  const seed = formatUsernameLoginId(fullName, [], 'PARENT');
  const stem = seed.replace(/\d+$/, '');
  const [existingUsers, existingProfiles] = await Promise.all([
    User.find({ loginId: { $regex: `^${stem}\\d+$` } }).select('loginId').lean(),
    ParentProfile.find({ parentProfileId: { $regex: `^${stem}\\d+$` } }).select('parentProfileId').lean(),
  ]);
  const taken = [
    ...existingUsers.map((u) => u.loginId),
    ...existingProfiles.map((p) => p.parentProfileId),
  ];
  const candidate = formatUsernameLoginId(fullName, taken, 'PARENT');
  if (
    !(await User.exists({ loginId: candidate })) &&
    !(await ParentProfile.exists({ parentProfileId: candidate }))
  ) {
    return candidate;
  }
  for (let suffix = 101; suffix <= 9999; suffix += 1) {
    const next = `${stem}${suffix}`;
    if (
      !(await User.exists({ loginId: next })) &&
      !(await ParentProfile.exists({ parentProfileId: next }))
    ) {
      return next;
    }
  }
  throw new ParentServiceError(500, 'Could not allocate a unique parent login ID.');
}

/**
 * Purpose: Record an audit log entry for guardian provisioning and verification changes.
 * Inputs: Acting staff member, audit action name, summary string, targetId, targetLabel, and optional metadata.
 * Outputs: Resolves when AuditLog document is persisted.
 * Side Effects: Inserts a document into AuditLog.
 */
async function writeGuardianAudit(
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
 * Purpose: Build the initial Parent Portal context including guardian profile, verified children, pending link notices, and unread alert count.
 * Inputs: HydratedParentProfile and all HydratedGuardianLink records for the parent.
 * Outputs: Parent context summary payload without leaking unverified child details.
 * Side Effects: Queries StudentProfile and ParentNotification collections.
 */
export async function getParentContext(
  parentProfile: HydratedParentProfile,
  links: HydratedGuardianLink[],
) {
  const verifiedLinks = links.filter(isVerifiedActiveLink);
  const unverifiedLinks = links.filter((link) => !isVerifiedActiveLink(link));
  const verifiedStudentIds = verifiedLinks.map((link) => link.studentId);

  const [students, unreadNotifications] = await Promise.all([
    verifiedStudentIds.length
      ? StudentProfile.find({ studentId: { $in: verifiedStudentIds }, deletedAt: null })
          .select('studentId rollNumber fullName departmentCode departmentName classId semester academicYear program avatarUrl mentorName status')
          .lean()
      : Promise.resolve([]),
    ParentNotification.countDocuments({
      deletedAt: null,
      acknowledgedByParentIds: { $ne: parentProfile.parentProfileId },
      $or: [
        { parentProfileId: parentProfile.parentProfileId },
        ...(verifiedStudentIds.length ? [{ studentId: { $in: verifiedStudentIds }, parentProfileId: null }] : []),
        { studentId: null, parentProfileId: null },
      ],
    }),
  ]);

  const studentMap = new Map(students.map((student) => [student.studentId, student]));

  const verifiedChildren = verifiedLinks
    .map((link) => {
      const student = studentMap.get(link.studentId);
      if (!student || student.status === 'inactive') return null;
      return {
        linkId: link._id,
        studentId: student.studentId,
        rollNumber: student.rollNumber,
        fullName: student.fullName,
        departmentCode: student.departmentCode,
        departmentName: student.departmentName,
        classId: student.classId,
        semester: student.semester,
        academicYear: student.academicYear,
        program: student.program ?? 'B.Tech',
        avatarUrl: student.avatarUrl ?? '',
        mentorName: student.mentorName ?? 'Assigned Class Mentor',
        relationship: link.relationship,
        isPrimaryGuardian: link.isPrimaryGuardian,
        verificationStatus: link.verificationStatus,
        accessMode: link.accessMode,
        scopes: link.scopes,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    parentProfile: {
      parentProfileId: parentProfile.parentProfileId,
      fullName: parentProfile.fullName,
      email: parentProfile.email,
      phone: parentProfile.phone,
      alternatePhone: parentProfile.alternatePhone,
      occupation: parentProfile.occupation,
      address: parentProfile.address,
      preferredContactMethod: parentProfile.preferredContactMethod,
    },
    accessPolicy: {
      mode: 'read_only' as const,
      notice: 'Guardian access is strictly read-only. Marks, attendance, results, and fee records cannot be edited from the Parent Portal.',
    },
    verifiedChildren,
    pendingOrRestrictedLinks: unverifiedLinks.map((link) => ({
      linkId: link._id,
      studentId: link.studentId,
      relationship: link.relationship,
      verificationStatus: link.verificationStatus,
      verificationNote: link.verificationNote,
    })),
    unreadNotifications,
  };
}

/**
 * Purpose: Build a high-level multi-child summary list for all verified children linked to a guardian.
 * Inputs: HydratedGuardianLink array.
 * Outputs: Array of verified child summaries with attendance, SGPA, and fee balance snapshots.
 * Side Effects: Queries StudentProfile, AttendanceRecord, and cross-module exam/fee contracts.
 */
export async function listVerifiedChildrenOverview(links: HydratedGuardianLink[]) {
  const verifiedLinks = links.filter(isVerifiedActiveLink);
  const studentIds = verifiedLinks.map((link) => link.studentId);
  if (!studentIds.length) return [];

  const students = await StudentProfile.find({
    studentId: { $in: studentIds },
    status: { $ne: 'inactive' },
    deletedAt: null,
  }).lean();

  const studentMap = new Map(students.map((student) => [student.studentId, student]));

  const summaries = await Promise.all(
    verifiedLinks.map(async (link) => {
      const student = studentMap.get(link.studentId);
      if (!student) return null;

      const [attendanceRecords, examContract, feeContract] = await Promise.all([
        link.scopes.attendance
          ? AttendanceRecord.find({ studentId: student.studentId, semester: student.semester, deletedAt: null }).lean()
          : Promise.resolve([]),
        link.scopes.results ? fetchStudentExamContract(student.studentId) : Promise.resolve(null),
        link.scopes.fees ? fetchStudentFeeContract(student.studentId) : Promise.resolve(null),
      ]);

      const totalClasses = attendanceRecords.reduce((sum, item) => sum + item.totalClasses, 0);
      const attendedClasses = attendanceRecords.reduce((sum, item) => sum + item.attendedClasses, 0);
      const latestResult = examContract?.publishedResults
        ? [...examContract.publishedResults].sort((a, b) => b.semester - a.semester)[0] ?? null
        : null;

      return {
        studentId: student.studentId,
        rollNumber: student.rollNumber,
        fullName: student.fullName,
        departmentCode: student.departmentCode,
        departmentName: student.departmentName,
        classId: student.classId,
        semester: student.semester,
        academicYear: student.academicYear,
        program: student.program ?? 'B.Tech',
        mentorName: student.mentorName ?? 'Assigned Class Mentor',
        relationship: link.relationship,
        isPrimaryGuardian: link.isPrimaryGuardian,
        scopes: link.scopes,
        attendancePercent: link.scopes.attendance ? roundPercent(attendedClasses, totalClasses) : null,
        latestSgpa: latestResult ? latestResult.sgpa : null,
        latestCgpa: latestResult ? latestResult.cgpa : null,
        totalFeeDue: feeContract ? feeContract.totalDue : null,
      };
    }),
  );

  return summaries.filter((item): item is NonNullable<typeof item> => item !== null);
}

/**
 * Purpose: Assemble the comprehensive read-only academic, attendance, exam, fee, and co-guardian overview for one verified child.
 * Inputs: AuthorizedChildContext containing the verified link and StudentProfile.
 * Outputs: Structured read-only child overview payload.
 * Side Effects: Queries enrollments, attendance, assignments, submissions, announcements, co-guardians, and cross-module contracts.
 */
export async function getChildOverview(context: AuthorizedChildContext) {
  const { link, student } = context;

  const [
    enrollments,
    attendanceRecords,
    assignments,
    submissions,
    coGuardianLinks,
    announcements,
    parentNotices,
    examContract,
    feeContract,
  ] = await Promise.all([
    link.scopes.academics
      ? StudentEnrollment.find({ studentId: student.studentId, semester: student.semester, status: 'enrolled', deletedAt: null }).lean()
      : Promise.resolve([]),
    link.scopes.attendance
      ? AttendanceRecord.find({ studentId: student.studentId, semester: student.semester, deletedAt: null }).sort({ courseCode: 1 }).lean()
      : Promise.resolve([]),
    link.scopes.academics
      ? StudentAssignment.find({ classId: student.classId, semester: student.semester, deletedAt: null }).sort({ dueDate: 1 }).lean()
      : Promise.resolve([]),
    link.scopes.academics
      ? AssignmentSubmission.find({ studentId: student.studentId, deletedAt: null }).lean()
      : Promise.resolve([]),
    GuardianStudentLink.find({
      studentId: student.studentId,
      verificationStatus: 'verified',
      deletedAt: null,
    }).lean(),
    link.scopes.notifications
      ? StudentAnnouncement.find({
          deletedAt: null,
          $or: [
            { audienceScope: 'all' },
            { audienceScope: 'department', departmentId: student.departmentId },
            { audienceScope: 'class', classId: student.classId },
          ],
        }).sort({ publishedAt: -1 }).limit(6).lean()
      : Promise.resolve([]),
    link.scopes.notifications
      ? ParentNotification.find({
          deletedAt: null,
          $or: [
            { parentProfileId: link.parentProfileId, studentId: student.studentId },
            { studentId: student.studentId, parentProfileId: null },
          ],
        }).sort({ publishedAt: -1 }).limit(6).lean()
      : Promise.resolve([]),
    link.scopes.results ? fetchStudentExamContract(student.studentId) : Promise.resolve(null),
    link.scopes.fees ? fetchStudentFeeContract(student.studentId) : Promise.resolve(null),
  ]);

  const coGuardianProfileIds = coGuardianLinks.map((entry) => entry.parentProfileId);
  const coGuardianProfiles = coGuardianProfileIds.length
    ? await ParentProfile.find({ parentProfileId: { $in: coGuardianProfileIds }, deletedAt: null })
        .select('parentProfileId fullName status')
        .lean()
    : [];
  const coProfileMap = new Map(coGuardianProfiles.map((p) => [p.parentProfileId, p]));

  const totalClasses = attendanceRecords.reduce((sum, item) => sum + item.totalClasses, 0);
  const attendedClasses = attendanceRecords.reduce((sum, item) => sum + item.attendedClasses, 0);
  const overallAttendancePercent = roundPercent(attendedClasses, totalClasses);

  const submittedMap = new Map(submissions.map((item) => [String(item.assignmentId), item]));
  const pendingAssignments = assignments.filter((item) => {
    const sub = submittedMap.get(String(item._id));
    return !sub || sub.status === 'pending';
  });
  const gradedCount = submissions.filter((item) => item.status === 'graded').length;

  const latestResult = examContract?.publishedResults
    ? [...examContract.publishedResults].sort((a, b) => b.semester - a.semester)[0] ?? null
    : null;

  const lowAttendanceSubjects = attendanceRecords
    .map((rec) => ({
      courseCode: rec.courseCode,
      courseTitle: rec.courseTitle,
      percentage: roundPercent(rec.attendedClasses, rec.totalClasses) ?? 0,
    }))
    .filter((item) => item.percentage < 75);

  return {
    student,
    link: {
      linkId: link._id,
      relationship: link.relationship,
      isPrimaryGuardian: link.isPrimaryGuardian,
      verificationStatus: link.verificationStatus,
      verificationMethod: link.verificationMethod,
      verifiedAt: link.verifiedAt,
      accessMode: link.accessMode,
      scopes: link.scopes,
    },
    coGuardians: coGuardianLinks.map((entry) => ({
      parentProfileId: entry.parentProfileId,
      fullName: coProfileMap.get(entry.parentProfileId)?.fullName ?? 'Verified Guardian',
      relationship: entry.relationship,
      isPrimaryGuardian: Boolean(entry.isPrimaryGuardian),
      isSelf: entry.parentProfileId === link.parentProfileId,
    })),
    metrics: {
      enrolledCourses: link.scopes.academics ? enrollments.length : null,
      overallAttendancePercent: link.scopes.attendance ? overallAttendancePercent : null,
      attendedClasses: link.scopes.attendance ? attendedClasses : null,
      totalClasses: link.scopes.attendance ? totalClasses : null,
      pendingAssignments: link.scopes.academics ? pendingAssignments.length : null,
      gradedAssignments: link.scopes.academics ? gradedCount : null,
      latestSgpa: latestResult ? latestResult.sgpa : null,
      latestCgpa: latestResult ? latestResult.cgpa : null,
      totalFeeDue: feeContract ? feeContract.totalDue : null,
      totalFeeBilled: feeContract ? feeContract.totalBilled : null,
      totalFeePaid: feeContract ? feeContract.totalPaid : null,
    },
    subjectAttendance: attendanceRecords.map((rec) => ({
      courseCode: rec.courseCode,
      courseTitle: rec.courseTitle,
      attendedClasses: rec.attendedClasses,
      totalClasses: rec.totalClasses,
      percentage: roundPercent(rec.attendedClasses, rec.totalClasses) ?? 0,
    })),
    lowAttendanceAlerts: lowAttendanceSubjects,
    upcomingExams: examContract?.upcomingExams ?? [],
    recentNotices: [
      ...parentNotices.map((n) => ({
        id: String(n._id),
        source: 'parent_notice' as const,
        title: n.title,
        message: n.message,
        category: n.category,
        tone: n.tone,
        publishedAt: n.publishedAt,
      })),
      ...announcements.map((a) => ({
        id: String(a._id),
        source: 'campus_announcement' as const,
        title: a.title,
        message: a.message,
        category: a.category,
        tone: a.tone,
        publishedAt: a.publishedAt,
      })),
    ]
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
      .slice(0, 8),
  };
}

/**
 * Purpose: Retrieve read-only attendance metrics, subject breakdown, recent logs, and upcoming academic holidays for a verified child.
 * Inputs: AuthorizedChildContext, scope ('semester' | 'month' | 'year'), and optional month filter ('YYYY-MM').
 * Outputs: Read-only child attendance payload.
 * Side Effects: Queries AttendanceRecord and AcademicHoliday collections.
 */
export async function getChildAttendance(
  context: AuthorizedChildContext,
  scope: 'semester' | 'month' | 'year',
  requestedMonth: string,
) {
  const { student } = context;
  const queryFilter =
    scope === 'year'
      ? { studentId: student.studentId, academicYear: student.academicYear, deletedAt: null }
      : { studentId: student.studentId, semester: student.semester, deletedAt: null };

  const [records, holidays] = await Promise.all([
    AttendanceRecord.find(queryFilter).sort({ semester: -1, courseCode: 1 }).lean(),
    AcademicHoliday.find({ date: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }, deletedAt: null })
      .sort({ date: 1 })
      .limit(10)
      .lean(),
  ]);

  const monthMap = new Map<string, string>();
  for (const record of records) {
    for (const monthEntry of record.monthlyStats ?? []) {
      if (!monthMap.has(monthEntry.month)) monthMap.set(monthEntry.month, monthEntry.label);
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
      ? (item.monthlyStats ?? []).find((entry) => entry.month === activeMonth)
      : null;

    const total = monthStat ? monthStat.totalClasses : scope === 'month' && activeMonth ? 0 : item.totalClasses;
    const attended = monthStat ? monthStat.attendedClasses : scope === 'month' && activeMonth ? 0 : item.attendedClasses;

    return {
      id: String(item._id),
      semester: item.semester,
      courseCode: recString(item.courseCode),
      courseTitle: item.courseTitle,
      totalClasses: total,
      attendedClasses: attended,
      percentage: roundPercent(attended, total),
      belowThreshold: (roundPercent(attended, total) ?? 100) < 75,
      recentLogs: [...item.recentLogs]
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        .slice(0, 5),
    };
  });

  const totalClasses = subjects.reduce((sum, item) => sum + item.totalClasses, 0);
  const attendedClasses = subjects.reduce((sum, item) => sum + item.attendedClasses, 0);

  return {
    studentId: student.studentId,
    studentName: student.fullName,
    scope,
    activeMonth,
    availableMonths,
    semester: student.semester,
    academicYear: student.academicYear,
    overallPercentage: roundPercent(attendedClasses, totalClasses),
    totalClasses,
    attendedClasses,
    subjects,
    upcomingHolidays: holidays.map((holiday) => ({
      id: String(holiday._id),
      title: holiday.title,
      date: holiday.date,
      holidayType: holiday.holidayType,
      description: holiday.description,
    })),
  };
}

/**
 * Purpose: Normalize optional string field cleanly without returning undefined.
 * Inputs: String value.
 * Outputs: Trimmed string.
 * Side Effects: None.
 */
function recString(value: string): string {
  return value.trim();
}

/**
 * Purpose: Retrieve read-only academic progress (enrolled courses, assignment completion/marks, and weekly timetable) for a verified child.
 * Inputs: AuthorizedChildContext.
 * Outputs: Read-only academic progress payload.
 * Side Effects: Queries StudentEnrollment, CourseOffering, StudentAssignment, AssignmentSubmission, and TimetableSlot collections.
 */
export async function getChildAcademics(context: AuthorizedChildContext) {
  const { student } = context;

  const enrollments = await StudentEnrollment.find({
    studentId: student.studentId,
    semester: student.semester,
    deletedAt: null,
  }).lean();

  const courseIds = enrollments.map((item) => item.courseOfferingId);
  const classCourseFilter = {
    departmentId: student.departmentId,
    classId: student.classId,
    semester: student.semester,
    deletedAt: null,
  };
  const courseQuery =
    courseIds.length > 0
      ? { deletedAt: null, $or: [{ _id: { $in: courseIds } }, classCourseFilter] }
      : classCourseFilter;
  const [offerings, assignments, submissions, timetableSlots] = await Promise.all([
    CourseOffering.find(courseQuery).sort({ courseCode: 1 }).lean(),
    StudentAssignment.find({
      classId: student.classId,
      semester: student.semester,
      deletedAt: null,
    }).sort({ dueDate: 1 }).lean(),
    AssignmentSubmission.find({ studentId: student.studentId, deletedAt: null }).lean(),
    TimetableSlot.find({ classId: student.classId, semester: student.semester, deletedAt: null }).sort({ startTime: 1 }).lean(),
  ]);

  const enrollmentByCourseId = new Map(enrollments.map((item) => [String(item.courseOfferingId), item]));
  const submissionByAssignmentId = new Map(submissions.map((item) => [String(item.assignmentId), item]));
  const dayOrder = new Map(WEEK_DAYS.map((day, index) => [day, index]));
  const sortedSlots = [...timetableSlots].sort((a, b) => {
    const dayDiff = (dayOrder.get(a.dayOfWeek) ?? 99) - (dayOrder.get(b.dayOfWeek) ?? 99);
    return dayDiff !== 0 ? dayDiff : a.startTime.localeCompare(b.startTime);
  });

  return {
    studentId: student.studentId,
    studentName: student.fullName,
    classId: student.classId,
    semester: student.semester,
    academicYear: student.academicYear,
    courses: offerings.map((course) => ({
      id: String(course._id),
      courseCode: course.courseCode,
      title: course.title,
      credits: course.credits,
      facultyName: course.facultyName,
      enrollmentStatus: enrollmentByCourseId.get(String(course._id))?.status ?? 'enrolled',
    })),
    assignments: assignments.map((assignment) => {
      const submission = submissionByAssignmentId.get(String(assignment._id));
      return {
        id: String(assignment._id),
        courseCode: assignment.courseCode,
        courseTitle: assignment.courseTitle,
        title: assignment.title,
        dueDate: assignment.dueDate,
        maxMarks: assignment.maxMarks,
        status: submission?.status ?? 'pending',
        submittedAt: submission?.submittedAt ?? null,
        marksObtained: submission?.marksObtained ?? null,
        feedback: submission?.feedback ?? '',
      };
    }),
    timetable: {
      days: WEEK_DAYS,
      slots: sortedSlots.map((slot) => ({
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
    },
  };
}

/**
 * Purpose: Retrieve read-only published exam results, internal marks, and upcoming exams for a verified child via the nishta-exam contract.
 * Inputs: AuthorizedChildContext and optional semester filter string ('all' or integer string).
 * Outputs: Read-only child examination results payload.
 * Side Effects: Queries nishta-exam contract provider or snapshot collection.
 */
export async function getChildResults(context: AuthorizedChildContext, semesterParam: string) {
  const { student } = context;
  const contractData = await fetchStudentExamContract(student.studentId);

  const semestersAvailable = contractData.publishedResults.map((r) => r.semester).sort((a, b) => b - a);
  const parsedSemester = semesterParam !== 'all' ? Number(semesterParam) : null;
  const filteredResults = parsedSemester && Number.isInteger(parsedSemester)
    ? contractData.publishedResults.filter((r) => r.semester === parsedSemester)
    : contractData.publishedResults;

  return {
    ...contractData,
    studentMeta: {
      studentId: student.studentId,
      rollNumber: student.rollNumber,
      fullName: student.fullName,
      program: student.program,
      departmentName: student.departmentName,
      currentSemester: student.semester,
    },
    semestersAvailable,
    selectedSemester: parsedSemester ? String(parsedSemester) : 'all',
    publishedResults: filteredResults,
    readOnlyNotice: 'Published examination records are read-only for parents and guardians.',
  };
}

/**
 * Purpose: Retrieve read-only authorized fee ledger, invoices, and receipts for a verified child via the yash-finance contract.
 * Inputs: AuthorizedChildContext.
 * Outputs: Read-only fee status payload (payment gateway remains disabled).
 * Side Effects: Queries yash-finance contract provider or snapshot collection.
 */
export async function getChildFees(context: AuthorizedChildContext) {
  const { student } = context;
  const contractData = await fetchStudentFeeContract(student.studentId);

  return {
    ...contractData,
    studentMeta: {
      studentId: student.studentId,
      rollNumber: student.rollNumber,
      fullName: student.fullName,
      program: student.program,
      departmentName: student.departmentName,
      semester: student.semester,
    },
  };
}

/**
 * Purpose: Retrieve read-only library book circulation and fine summary for a verified child via the saurabh-library contract.
 * Inputs: AuthorizedChildContext.
 * Outputs: Read-only library summary payload.
 * Side Effects: Queries saurabh-library contract provider or snapshot collection.
 */
export async function getChildLibrary(context: AuthorizedChildContext) {
  const { student } = context;
  const contractData = await fetchStudentLibraryContract(student.studentId);

  return {
    ...contractData,
    studentMeta: {
      studentId: student.studentId,
      rollNumber: student.rollNumber,
      fullName: student.fullName,
    },
  };
}

/**
 * Purpose: Aggregate relevant notifications and campus announcements across all verified linked children for a parent.
 * Inputs: HydratedParentProfile, HydratedGuardianLink array, optional studentId filter, and category filter.
 * Outputs: Sorted list of notifications with acknowledgement status.
 * Side Effects: Queries StudentProfile, ParentNotification, and StudentAnnouncement collections.
 */
export async function listParentNotifications(
  parentProfile: HydratedParentProfile,
  links: HydratedGuardianLink[],
  studentIdFilter: string,
  categoryFilter: string,
) {
  const verifiedNotificationLinks = links.filter(
    (link) => isVerifiedActiveLink(link) && link.scopes.notifications,
  );
  const authorizedStudentIds = verifiedNotificationLinks.map((link) => link.studentId);

  const normalizedFilter = studentIdFilter.trim().toUpperCase();
  if (normalizedFilter && normalizedFilter !== 'ALL' && !authorizedStudentIds.includes(normalizedFilter)) {
    throw new ParentServiceError(403, 'Access denied: you cannot view notifications for an unlinked or unverified student.');
  }

  const targetStudentIds = normalizedFilter && normalizedFilter !== 'ALL'
    ? [normalizedFilter]
    : authorizedStudentIds;

  const students = targetStudentIds.length
    ? await StudentProfile.find({ studentId: { $in: targetStudentIds }, status: { $ne: 'inactive' }, deletedAt: null })
        .select('studentId fullName departmentId classId')
        .lean()
    : [];
  const studentMap = new Map(students.map((s) => [s.studentId, s]));

  const deptIds = [...new Set(students.map((s) => s.departmentId))];
  const classIds = [...new Set(students.map((s) => s.classId))];

  const notificationOrClauses: Array<Record<string, unknown>> = [
    { parentProfileId: parentProfile.parentProfileId },
    { studentId: null, parentProfileId: null },
  ];
  if (targetStudentIds.length) {
    notificationOrClauses.push({ studentId: { $in: targetStudentIds }, parentProfileId: null });
  }

  const parentNoticeQuery: Record<string, unknown> = { deletedAt: null, $or: notificationOrClauses };
  if (categoryFilter && categoryFilter !== 'all') parentNoticeQuery.category = categoryFilter;

  const announcementOrClauses: Array<Record<string, unknown>> = [{ audienceScope: 'all' }];
  if (deptIds.length) announcementOrClauses.push({ audienceScope: 'department', departmentId: { $in: deptIds } });
  if (classIds.length) announcementOrClauses.push({ audienceScope: 'class', classId: { $in: classIds } });

  const announcementQuery: Record<string, unknown> = { deletedAt: null, $or: announcementOrClauses };
  if (categoryFilter && categoryFilter !== 'all' && ['academic', 'exam', 'general'].includes(categoryFilter)) {
    announcementQuery.category = categoryFilter;
  }

  const [parentNotices, announcements] = await Promise.all([
    ParentNotification.find(parentNoticeQuery).sort({ publishedAt: -1 }).limit(50).lean(),
    targetStudentIds.length && (!categoryFilter || categoryFilter === 'all' || ['academic', 'exam', 'general'].includes(categoryFilter))
      ? StudentAnnouncement.find(announcementQuery).sort({ publishedAt: -1 }).limit(25).lean()
      : Promise.resolve([]),
  ]);

  const items = [
    ...parentNotices.map((notice) => ({
      id: String(notice._id),
      source: 'parent_notice' as const,
      studentId: notice.studentId ?? null,
      studentName: notice.studentId ? studentMap.get(notice.studentId)?.fullName ?? notice.studentId : 'All linked wards',
      category: notice.category,
      tone: notice.tone,
      title: notice.title,
      message: notice.message,
      publishedAt: notice.publishedAt,
      acknowledged: (notice.acknowledgedByParentIds ?? []).includes(parentProfile.parentProfileId),
      canAcknowledge: true,
    })),
    ...announcements.map((announcement) => ({
      id: String(announcement._id),
      source: 'campus_announcement' as const,
      studentId: null,
      studentName: 'Campus Announcement',
      category: announcement.category,
      tone: announcement.tone,
      title: announcement.title,
      message: announcement.message,
      publishedAt: announcement.publishedAt,
      acknowledged: true,
      canAcknowledge: false,
    })),
  ].sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  return {
    items,
    unreadCount: items.filter((item) => item.canAcknowledge && !item.acknowledged).length,
  };
}

/**
 * Purpose: Acknowledge a ParentNotification on behalf of the authenticated guardian without modifying any student records.
 * Inputs: HydratedParentProfile, HydratedGuardianLink array, and target notification ObjectId string.
 * Outputs: Object confirming acknowledgement.
 * Side Effects: Updates acknowledgedByParentIds on ParentNotification.
 */
export async function acknowledgeParentNotification(
  parentProfile: HydratedParentProfile,
  links: HydratedGuardianLink[],
  notificationId: string,
) {
  const verifiedStudentIds = links
    .filter((link) => isVerifiedActiveLink(link) && link.scopes.notifications)
    .map((link) => link.studentId);

  const notification = await ParentNotification.findOne({ _id: notificationId, deletedAt: null });
  if (!notification) {
    throw new ParentServiceError(404, 'Notification not found.');
  }

  const targetedToParent = notification.parentProfileId === parentProfile.parentProfileId;
  const targetedToGeneral = !notification.parentProfileId && !notification.studentId;
  const targetedToVerifiedChild =
    Boolean(notification.studentId) &&
    !notification.parentProfileId &&
    verifiedStudentIds.includes(notification.studentId ?? '');

  if (!targetedToParent && !targetedToGeneral && !targetedToVerifiedChild) {
    throw new ParentServiceError(403, 'You do not have permission to acknowledge this notification.');
  }

  await ParentNotification.updateOne(
    { _id: notification._id },
    { $addToSet: { acknowledgedByParentIds: parentProfile.parentProfileId } },
  );

  return { id: String(notification._id), acknowledged: true };
}

/**
 * Purpose: List guardian-student links within the acting college staff member's authorized department or class scope.
 * Inputs: Staff Actor and query filters (status, q, page, limit).
 * Outputs: Paginated list of guardian-student link records hydrated with parent and student metadata.
 * Side Effects: Queries StudentProfile, GuardianStudentLink, and ParentProfile collections.
 */
export async function listScopedGuardianLinks(
  actor: Actor,
  filters: { status: string; q: string; page: number; limit: number },
) {
  const studentScopeFilter: Record<string, unknown> = { deletedAt: null };
  const isCollegeWide = actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN' || a.role === 'PRINCIPAL');

  if (!isCollegeWide) {
    const deptIds = actor.assignments
      .filter((a) => (a.role === 'DEAN' || a.role === 'HOD') && a.departmentId)
      .map((a) => new mongoose.Types.ObjectId(a.departmentId!));
    const classIds = actor.assignments
      .filter((a) => a.role === 'CLASS_MENTOR' && a.classId)
      .map((a) => a.classId!.trim().toUpperCase());

    const scopeClauses: Array<Record<string, unknown>> = [];
    if (deptIds.length) scopeClauses.push({ departmentId: { $in: deptIds } });
    if (classIds.length) scopeClauses.push({ classId: { $in: classIds } });
    if (!scopeClauses.length) return { items: [], total: 0, page: 1, pages: 1 };
    studentScopeFilter.$or = scopeClauses;
  }

  const scopedStudents = await StudentProfile.find(studentScopeFilter)
    .select('studentId rollNumber fullName departmentCode departmentName classId semester')
    .lean();

  const scopedStudentMap = new Map(scopedStudents.map((s) => [s.studentId, s]));
  const scopedStudentIds = scopedStudents.map((s) => s.studentId);
  if (!scopedStudentIds.length) return { items: [], total: 0, page: 1, pages: 1 };

  const linkQuery: Record<string, unknown> = {
    studentId: { $in: scopedStudentIds },
    deletedAt: null,
  };
  if (filters.status && filters.status !== 'all') {
    linkQuery.verificationStatus = filters.status;
  }

  const trimmedQuery = filters.q.trim();
  if (trimmedQuery) {
    const pattern = escapeRegex(trimmedQuery);
    const matchingParents = await ParentProfile.find({
      deletedAt: null,
      $or: [
        { fullName: { $regex: pattern, $options: 'i' } },
        { phone: { $regex: pattern, $options: 'i' } },
        { parentProfileId: { $regex: pattern, $options: 'i' } },
      ],
    })
      .select('parentProfileId')
      .lean();
    const searchRegex = new RegExp(pattern, 'i');
    const matchingStudentIds = scopedStudents
      .filter(
        (s) =>
          searchRegex.test(s.studentId) ||
          searchRegex.test(s.rollNumber) ||
          searchRegex.test(s.fullName),
      )
      .map((s) => s.studentId);

    linkQuery.$or = [
      { parentProfileId: { $in: matchingParents.map((p) => p.parentProfileId) } },
      { studentId: { $in: matchingStudentIds } },
    ];
  }

  const [links, total] = await Promise.all([
    GuardianStudentLink.find(linkQuery)
      .sort({ createdAt: -1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    GuardianStudentLink.countDocuments(linkQuery),
  ]);

  const parentIds = [...new Set(links.map((l) => l.parentProfileId))];
  const parentUserIds = [...new Set(links.map((l) => String(l.parentUserId)))];
  const [parents, parentUsers] = await Promise.all([
    parentIds.length ? ParentProfile.find({ parentProfileId: { $in: parentIds }, deletedAt: null }).lean() : Promise.resolve([]),
    parentUserIds.length ? User.find({ _id: { $in: parentUserIds } }).select('loginId status').lean() : Promise.resolve([]),
  ]);
  const parentMap = new Map(parents.map((p) => [p.parentProfileId, p]));
  const userMap = new Map(parentUsers.map((u) => [String(u._id), u]));

  const items = links.map((link) => {
    const parent = parentMap.get(link.parentProfileId);
    const student = scopedStudentMap.get(link.studentId);
    const account = userMap.get(String(link.parentUserId));
    return {
      linkId: String(link._id),
      parentProfileId: link.parentProfileId,
      parentLoginId: account?.loginId ?? '',
      parentAccountStatus: account?.status ?? 'inactive',
      parentName: parent?.fullName ?? 'Unknown Guardian',
      parentPhone: parent?.phone ?? '',
      parentEmail: parent?.email ?? '',
      studentId: link.studentId,
      studentRollNumber: student?.rollNumber ?? '',
      studentName: student?.fullName ?? link.studentId,
      studentClassId: student?.classId ?? '',
      studentDepartmentCode: student?.departmentCode ?? '',
      relationship: link.relationship,
      isPrimaryGuardian: Boolean(link.isPrimaryGuardian),
      verificationStatus: link.verificationStatus,
      verificationMethod: link.verificationMethod,
      verifiedAt: link.verifiedAt ?? null,
      verificationNote: link.verificationNote ?? '',
      accessMode: link.accessMode,
      scopes: {
        academics: link.scopes?.academics ?? true,
        attendance: link.scopes?.attendance ?? true,
        results: link.scopes?.results ?? true,
        fees: link.scopes?.fees ?? true,
        notifications: link.scopes?.notifications ?? true,
        library: link.scopes?.library ?? true,
      },
      createdAt: link.createdAt,
    };
  });

  return {
    items,
    total,
    page: filters.page,
    pages: Math.max(1, Math.ceil(total / filters.limit)),
  };
}

/**
 * Purpose: List active student candidates (in staff scope) and active parent profiles for creating new guardian-student links.
 * Inputs: Staff Actor.
 * Outputs: Lists of scoped StudentProfile summaries and active ParentProfile summaries.
 * Side Effects: Queries StudentProfile and ParentProfile collections.
 */
export async function listGuardianLinkCandidates(actor: Actor) {
  const studentFilter: Record<string, unknown> = { status: 'active', deletedAt: null };
  const isCollegeWide = actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN' || a.role === 'PRINCIPAL');

  if (!isCollegeWide) {
    const deptIds = actor.assignments
      .filter((a) => (a.role === 'DEAN' || a.role === 'HOD') && a.departmentId)
      .map((a) => new mongoose.Types.ObjectId(a.departmentId!));
    const classIds = actor.assignments
      .filter((a) => a.role === 'CLASS_MENTOR' && a.classId)
      .map((a) => a.classId!.trim().toUpperCase());

    const scopeClauses: Array<Record<string, unknown>> = [];
    if (deptIds.length) scopeClauses.push({ departmentId: { $in: deptIds } });
    if (classIds.length) scopeClauses.push({ classId: { $in: classIds } });
    if (!scopeClauses.length) return { students: [], parents: [] };
    studentFilter.$or = scopeClauses;
  }

  const [students, parents] = await Promise.all([
    StudentProfile.find(studentFilter)
      .select('studentId rollNumber fullName departmentCode classId semester')
      .sort({ studentId: 1 })
      .limit(200)
      .lean(),
    ParentProfile.find({ status: 'active', deletedAt: null })
      .select('parentProfileId fullName phone email')
      .sort({ fullName: 1 })
      .limit(200)
      .lean(),
  ]);

  return {
    students: students.map((s) => ({
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      departmentCode: s.departmentCode,
      classId: s.classId,
      semester: s.semester,
    })),
    parents: parents.map((p) => ({
      parentProfileId: p.parentProfileId,
      fullName: p.fullName,
      phone: p.phone,
      email: p.email ?? '',
    })),
  };
}

/**
 * Purpose: Provision a new PARENT User account, ParentProfile, and initial GuardianStudentLink atomically with audit logging.
 * Inputs: Acting staff Actor and validated provisioning input payload.
 * Outputs: Created loginId, one-time initialPassword, parentProfileId, and linkId.
 * Side Effects: Inserts User, ParentProfile, GuardianStudentLink, and AuditLog documents (rolling back on failure).
 */
export async function provisionParentWithLink(
  actor: Actor,
  input: {
    fullName: string;
    email?: string;
    phone: string;
    alternatePhone?: string;
    occupation: string;
    address: string;
    preferredContactMethod: 'in_app' | 'email' | 'phone';
    studentId: string;
    relationship: GuardianRelationship;
    isPrimaryGuardian: boolean;
    verificationStatus: 'pending' | 'verified';
    verificationMethod: GuardianVerificationMethod;
    verificationNote: string;
  },
) {
  const student = await StudentProfile.findOne({
    studentId: input.studentId,
    status: { $ne: 'inactive' },
    deletedAt: null,
  }).lean();

  if (!student) {
    throw new ParentServiceError(404, 'Target student profile was not found or is inactive.');
  }

  if (!canManageStudentGuardianLink(actor, String(student.departmentId), student.classId)) {
    throw new ParentServiceError(403, 'You do not have department or class scope to link a guardian to this student.');
  }

  const loginId = await allocateUniqueParentLoginId(input.fullName);
  const parentProfileId = loginId;
  const temporaryPassword = generateTempPassword();
  const passwordHash = await bcrypt.hash(temporaryPassword, 12);

  const user = await User.create({
    loginId,
    displayName: input.fullName,
    email: input.email ? input.email.toLowerCase() : undefined,
    passwordHash,
    status: 'active',
    mustChangePassword: true,
    parentProfileId,
    assignments: [{ role: 'PARENT', permissions: ['parent:read_only'] }],
  });

  try {
    const profile = await ParentProfile.create({
      parentProfileId,
      userId: user._id,
      fullName: input.fullName,
      email: input.email ? input.email.toLowerCase() : '',
      phone: input.phone,
      alternatePhone: input.alternatePhone ?? '',
      occupation: input.occupation,
      address: input.address,
      preferredContactMethod: input.preferredContactMethod,
      status: 'active',
    });

    const isVerified = input.verificationStatus === 'verified';
    const link = await GuardianStudentLink.create({
      parentProfileId,
      parentUserId: user._id,
      studentId: student.studentId,
      relationship: input.relationship,
      isPrimaryGuardian: input.isPrimaryGuardian,
      verificationStatus: input.verificationStatus,
      verificationMethod: input.verificationMethod,
      verifiedBy: isVerified ? new mongoose.Types.ObjectId(actor.id) : null,
      verifiedAt: isVerified ? new Date() : null,
      verificationNote: input.verificationNote,
      accessMode: 'read_only',
    });

    await writeGuardianAudit(
      actor,
      'PARENT_ACCOUNT_LINKED',
      `Provisioned parent account ${loginId} and ${input.verificationStatus} link to ${student.studentId}.`,
      String(link._id),
      loginId,
      { parentProfileId, studentId: student.studentId, verificationStatus: input.verificationStatus },
    );

    return {
      loginId: user.loginId,
      initialPassword: temporaryPassword,
      parentProfileId: profile.parentProfileId,
      linkId: String(link._id),
      studentId: student.studentId,
      verificationStatus: link.verificationStatus,
    };
  } catch (error) {
    await Promise.all([
      GuardianStudentLink.deleteMany({ parentProfileId }),
      ParentProfile.deleteMany({ parentProfileId }),
      User.updateOne(
        { _id: user._id },
        { $set: { status: 'inactive', deletedAt: new Date(), deletedBy: actor.id, deletionReason: 'Parent provisioning rollback.' } },
      ),
    ]);
    throw error;
  }
}

/**
 * Purpose: Link an existing active ParentProfile to an additional student (multi-child) or add a co-guardian (multi-guardian).
 * Inputs: Acting staff Actor and validated guardian-link payload.
 * Outputs: Created link summary.
 * Side Effects: Inserts GuardianStudentLink and AuditLog documents.
 */
export async function createAdditionalGuardianLink(
  actor: Actor,
  input: {
    parentProfileId: string;
    studentId: string;
    relationship: GuardianRelationship;
    isPrimaryGuardian: boolean;
    verificationStatus: 'pending' | 'verified';
    verificationMethod: GuardianVerificationMethod;
    verificationNote: string;
  },
) {
  const [parent, student] = await Promise.all([
    ParentProfile.findOne({ parentProfileId: input.parentProfileId, status: 'active', deletedAt: null }).lean(),
    StudentProfile.findOne({ studentId: input.studentId, status: { $ne: 'inactive' }, deletedAt: null }).lean(),
  ]);

  if (!parent || !parent.userId) {
    throw new ParentServiceError(404, 'Active guardian profile was not found.');
  }
  if (!student) {
    throw new ParentServiceError(404, 'Target student profile was not found or is inactive.');
  }
  if (!canManageStudentGuardianLink(actor, String(student.departmentId), student.classId)) {
    throw new ParentServiceError(403, 'You do not have department or class scope to link a guardian to this student.');
  }

  const existing = await GuardianStudentLink.exists({
    parentProfileId: parent.parentProfileId,
    studentId: student.studentId,
    deletedAt: null,
  });
  if (existing) {
    throw new ParentServiceError(409, 'This guardian is already linked to the selected student.');
  }

  const isVerified = input.verificationStatus === 'verified';
  const link = await GuardianStudentLink.create({
    parentProfileId: parent.parentProfileId,
    parentUserId: parent.userId,
    studentId: student.studentId,
    relationship: input.relationship,
    isPrimaryGuardian: input.isPrimaryGuardian,
    verificationStatus: input.verificationStatus,
    verificationMethod: input.verificationMethod,
    verifiedBy: isVerified ? new mongoose.Types.ObjectId(actor.id) : null,
    verifiedAt: isVerified ? new Date() : null,
    verificationNote: input.verificationNote,
    accessMode: 'read_only',
  });

  try {
    await writeGuardianAudit(
      actor,
      'GUARDIAN_LINK_CREATED',
      `Linked guardian ${parent.parentProfileId} to student ${student.studentId} (${input.verificationStatus}).`,
      String(link._id),
      parent.parentProfileId,
      { studentId: student.studentId, relationship: input.relationship },
    );
  } catch (error) {
    await GuardianStudentLink.updateOne(
      { _id: link._id },
      { $set: { deletedAt: new Date(), deletedBy: actor.id, deletionReason: 'Audit rollback.' } },
    );
    throw error;
  }

  return {
    linkId: String(link._id),
    parentProfileId: parent.parentProfileId,
    studentId: student.studentId,
    verificationStatus: link.verificationStatus,
  };
}

/**
 * Purpose: Update the verification status (verified, rejected, revoked, pending) of a guardian-student link with audit logging.
 * Inputs: Acting staff Actor, link ObjectId string, and verification update payload.
 * Outputs: Updated link status summary.
 * Side Effects: Updates GuardianStudentLink and inserts an AuditLog document.
 */
export async function updateGuardianLinkVerification(
  actor: Actor,
  linkId: string,
  input: {
    verificationStatus: GuardianVerificationStatus;
    verificationMethod?: GuardianVerificationMethod;
    verificationNote: string;
  },
) {
  const link = await GuardianStudentLink.findOne({ _id: linkId, deletedAt: null });
  if (!link) {
    throw new ParentServiceError(404, 'Guardian-student link not found.');
  }

  const student = await StudentProfile.findOne({ studentId: link.studentId, deletedAt: null }).lean();
  if (!student || !canManageStudentGuardianLink(actor, String(student.departmentId), student.classId)) {
    throw new ParentServiceError(403, 'You do not have scope to modify this guardian-student link.');
  }

  const previousStatus = link.verificationStatus;
  const previousMethod = link.verificationMethod;
  const previousNote = link.verificationNote;
  const previousVerifiedBy = link.verifiedBy;
  const previousVerifiedAt = link.verifiedAt;

  link.verificationStatus = input.verificationStatus;
  if (input.verificationMethod) link.verificationMethod = input.verificationMethod;
  link.verificationNote = input.verificationNote;
  if (input.verificationStatus === 'verified') {
    link.verifiedBy = new mongoose.Types.ObjectId(actor.id);
    link.verifiedAt = new Date();
  } else {
    link.verifiedBy = null;
    link.verifiedAt = null;
  }
  await link.save();

  try {
    await writeGuardianAudit(
      actor,
      'GUARDIAN_LINK_VERIFICATION_UPDATED',
      `Changed guardian link for ${link.studentId} from ${previousStatus} to ${input.verificationStatus}.`,
      String(link._id),
      link.parentProfileId,
      { previousStatus, nextStatus: input.verificationStatus, studentId: link.studentId },
    );
  } catch (error) {
    link.verificationStatus = previousStatus;
    link.verificationMethod = previousMethod;
    link.verificationNote = previousNote;
    link.verifiedBy = previousVerifiedBy;
    link.verifiedAt = previousVerifiedAt;
    await link.save();
    throw error;
  }

  return {
    linkId: String(link._id),
    parentProfileId: link.parentProfileId,
    studentId: link.studentId,
    verificationStatus: link.verificationStatus,
    verifiedAt: link.verifiedAt,
  };
}

/**
 * Purpose: Update read-only visibility scopes for a guardian-student link while preserving accessMode as read_only.
 * Inputs: Acting staff Actor, link ObjectId string, and partial scope flags.
 * Outputs: Updated scopes object.
 * Side Effects: Updates GuardianStudentLink.scopes and inserts an AuditLog document.
 */
export async function updateGuardianLinkScopes(
  actor: Actor,
  linkId: string,
  scopesPatch: Partial<Record<ParentScopeKey, boolean>>,
) {
  const link = await GuardianStudentLink.findOne({ _id: linkId, deletedAt: null });
  if (!link) {
    throw new ParentServiceError(404, 'Guardian-student link not found.');
  }

  const student = await StudentProfile.findOne({ studentId: link.studentId, deletedAt: null }).lean();
  if (!student || !canManageStudentGuardianLink(actor, String(student.departmentId), student.classId)) {
    throw new ParentServiceError(403, 'You do not have scope to modify scopes for this guardian link.');
  }

  const nextScopes = {
    academics: scopesPatch.academics ?? link.scopes?.academics ?? true,
    attendance: scopesPatch.attendance ?? link.scopes?.attendance ?? true,
    results: scopesPatch.results ?? link.scopes?.results ?? true,
    fees: scopesPatch.fees ?? link.scopes?.fees ?? true,
    notifications: scopesPatch.notifications ?? link.scopes?.notifications ?? true,
    library: scopesPatch.library ?? link.scopes?.library ?? true,
  };

  link.scopes = nextScopes;
  link.accessMode = 'read_only';
  await link.save();

  await writeGuardianAudit(
    actor,
    'GUARDIAN_LINK_SCOPES_UPDATED',
    `Updated read-only visibility scopes for ${link.parentProfileId} on ${link.studentId}.`,
    String(link._id),
    link.parentProfileId,
    { studentId: link.studentId, scopes: nextScopes },
  );

  return { linkId: String(link._id), scopes: nextScopes };
}

/**
 * Purpose: Update the authenticated guardian's own contact details and communication preferences without modifying any child records.
 * Inputs: HydratedParentProfile and validated partial profile contact fields.
 * Outputs: Updated guardian profile summary.
 * Side Effects: Updates ParentProfile document in MongoDB.
 */
export async function updateOwnParentProfile(
  parentProfile: HydratedParentProfile,
  patch: {
    email?: string;
    phone?: string;
    alternatePhone?: string;
    occupation?: string;
    address?: string;
    preferredContactMethod?: 'in_app' | 'email' | 'phone';
  },
) {
  const updates: Record<string, unknown> = {};
  if (patch.email !== undefined) updates.email = patch.email.toLowerCase();
  if (patch.phone !== undefined) updates.phone = patch.phone;
  if (patch.alternatePhone !== undefined) updates.alternatePhone = patch.alternatePhone;
  if (patch.occupation !== undefined) updates.occupation = patch.occupation;
  if (patch.address !== undefined) updates.address = patch.address;
  if (patch.preferredContactMethod !== undefined) updates.preferredContactMethod = patch.preferredContactMethod;

  const updated = await ParentProfile.findOneAndUpdate(
    { parentProfileId: parentProfile.parentProfileId, deletedAt: null },
    { $set: updates },
    { new: true, runValidators: true },
  ).lean();

  if (!updated) {
    throw new ParentServiceError(404, 'Parent guardian profile not found.');
  }

  return {
    parentProfileId: updated.parentProfileId,
    fullName: updated.fullName,
    email: updated.email ?? '',
    phone: updated.phone,
    alternatePhone: updated.alternatePhone ?? '',
    occupation: updated.occupation ?? '',
    address: updated.address ?? '',
    preferredContactMethod: updated.preferredContactMethod ?? 'in_app',
  };
}

/**
 * Purpose: List guardian inquiries and PTM requests created by the authenticated parent for their verified children.
 * Inputs: HydratedParentProfile, HydratedGuardianLink array, and status/studentId filters.
 * Outputs: Array of formatted inquiry records.
 * Side Effects: Queries GuardianInquiry and StudentProfile collections.
 */
export async function listParentInquiries(
  parentProfile: HydratedParentProfile,
  links: HydratedGuardianLink[],
  filters: { status: string; studentId: string },
) {
  const verifiedStudentIds = links.filter(isVerifiedActiveLink).map((l) => l.studentId);
  if (!verifiedStudentIds.length) return [];

  const normalizedStudent = filters.studentId.trim().toUpperCase();
  if (normalizedStudent && normalizedStudent !== 'ALL' && !verifiedStudentIds.includes(normalizedStudent)) {
    throw new ParentServiceError(403, 'Access denied: you cannot view inquiries for an unlinked or unverified student.');
  }

  const query: Record<string, unknown> = {
    parentProfileId: parentProfile.parentProfileId,
    studentId: normalizedStudent && normalizedStudent !== 'ALL' ? normalizedStudent : { $in: verifiedStudentIds },
    deletedAt: null,
  };
  if (filters.status && filters.status !== 'all') query.status = filters.status;

  const [inquiries, students] = await Promise.all([
    GuardianInquiry.find(query).sort({ createdAt: -1 }).limit(50).lean(),
    StudentProfile.find({ studentId: { $in: verifiedStudentIds }, deletedAt: null })
      .select('studentId fullName rollNumber classId')
      .lean(),
  ]);
  const studentMap = new Map(students.map((s) => [s.studentId, s]));

  return inquiries.map((item) => {
    const student = studentMap.get(item.studentId);
    return {
      id: String(item._id),
      studentId: item.studentId,
      studentName: student?.fullName ?? item.studentId,
      studentRollNumber: student?.rollNumber ?? '',
      studentClassId: student?.classId ?? '',
      category: item.category,
      subject: item.subject,
      message: item.message,
      preferredMeetingDate: item.preferredMeetingDate ?? null,
      status: item.status,
      staffResponse: item.staffResponse ?? '',
      respondedByLabel: item.respondedByLabel ?? '',
      respondedAt: item.respondedAt ?? null,
      createdAt: item.createdAt,
    };
  });
}

/**
 * Purpose: Submit a new guardian inquiry or PTM request strictly for a verified linked child.
 * Inputs: HydratedParentProfile, HydratedGuardianLink array, and validated inquiry payload.
 * Outputs: Created inquiry summary.
 * Side Effects: Inserts GuardianInquiry document in MongoDB.
 */
export async function createParentInquiry(
  parentProfile: HydratedParentProfile,
  links: HydratedGuardianLink[],
  input: {
    studentId: string;
    category: GuardianInquiryCategory;
    subject: string;
    message: string;
    preferredMeetingDate?: string;
  },
) {
  const auth = resolveAuthorizedChildLink(input.studentId, links);
  if (!auth.ok) {
    throw new ParentServiceError(auth.status, auth.error);
  }

  let meetingDate: Date | null = null;
  if (input.preferredMeetingDate && input.preferredMeetingDate.trim()) {
    const parsed = new Date(input.preferredMeetingDate);
    if (Number.isNaN(parsed.getTime())) {
      throw new ParentServiceError(400, 'Provide a valid preferred meeting date.');
    }
    meetingDate = parsed;
  }

  const created = await GuardianInquiry.create({
    parentProfileId: parentProfile.parentProfileId,
    parentUserId: new mongoose.Types.ObjectId(parentProfile.userId),
    studentId: auth.link.studentId,
    category: input.category,
    subject: input.subject,
    message: input.message,
    preferredMeetingDate: meetingDate,
    status: 'open',
  });

  return {
    id: String(created._id),
    studentId: created.studentId,
    category: created.category,
    subject: created.subject,
    message: created.message,
    preferredMeetingDate: created.preferredMeetingDate,
    status: created.status,
    createdAt: created.createdAt,
  };
}

/**
 * Purpose: List guardian inquiries across students inside the acting staff member's authorized department or class scope.
 * Inputs: Staff Actor and status filter.
 * Outputs: Array of scoped guardian inquiry rows hydrated with parent and student metadata.
 * Side Effects: Queries StudentProfile, GuardianInquiry, and ParentProfile collections.
 */
export async function listScopedGuardianInquiries(actor: Actor, statusFilter: string) {
  const studentFilter: Record<string, unknown> = { deletedAt: null };
  const isCollegeWide = actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN' || a.role === 'PRINCIPAL');

  if (!isCollegeWide) {
    const deptIds = actor.assignments
      .filter((a) => (a.role === 'DEAN' || a.role === 'HOD') && a.departmentId)
      .map((a) => new mongoose.Types.ObjectId(a.departmentId!));
    const classIds = actor.assignments
      .filter((a) => a.role === 'CLASS_MENTOR' && a.classId)
      .map((a) => a.classId!.trim().toUpperCase());

    const clauses: Array<Record<string, unknown>> = [];
    if (deptIds.length) clauses.push({ departmentId: { $in: deptIds } });
    if (classIds.length) clauses.push({ classId: { $in: classIds } });
    if (!clauses.length) return [];
    studentFilter.$or = clauses;
  }

  const students = await StudentProfile.find(studentFilter)
    .select('studentId rollNumber fullName classId departmentCode')
    .lean();
  const studentIds = students.map((s) => s.studentId);
  if (!studentIds.length) return [];

  const inquiryQuery: Record<string, unknown> = { studentId: { $in: studentIds }, deletedAt: null };
  if (statusFilter && statusFilter !== 'all') inquiryQuery.status = statusFilter;

  const inquiries = await GuardianInquiry.find(inquiryQuery).sort({ createdAt: -1 }).limit(60).lean();
  const parentIds = [...new Set(inquiries.map((i) => i.parentProfileId))];
  const parents = parentIds.length
    ? await ParentProfile.find({ parentProfileId: { $in: parentIds }, deletedAt: null })
        .select('parentProfileId fullName phone')
        .lean()
    : [];

  const studentMap = new Map(students.map((s) => [s.studentId, s]));
  const parentMap = new Map(parents.map((p) => [p.parentProfileId, p]));

  return inquiries.map((item) => {
    const student = studentMap.get(item.studentId);
    const parent = parentMap.get(item.parentProfileId);
    return {
      id: String(item._id),
      parentProfileId: item.parentProfileId,
      parentName: parent?.fullName ?? item.parentProfileId,
      parentPhone: parent?.phone ?? '',
      studentId: item.studentId,
      studentName: student?.fullName ?? item.studentId,
      studentClassId: student?.classId ?? '',
      category: item.category,
      subject: item.subject,
      message: item.message,
      preferredMeetingDate: item.preferredMeetingDate ?? null,
      status: item.status,
      staffResponse: item.staffResponse ?? '',
      respondedByLabel: item.respondedByLabel ?? '',
      respondedAt: item.respondedAt ?? null,
      createdAt: item.createdAt,
    };
  });
}

/**
 * Purpose: Record a staff response to a guardian inquiry within authorized department or class scope and write an audit log entry.
 * Inputs: Acting staff Actor, inquiry ObjectId string, and validated status/response payload.
 * Outputs: Updated inquiry status summary.
 * Side Effects: Updates GuardianInquiry and inserts an AuditLog document.
 */
export async function respondToGuardianInquiry(
  actor: Actor,
  inquiryId: string,
  input: { status: GuardianInquiryStatus; staffResponse: string },
) {
  const inquiry = await GuardianInquiry.findOne({ _id: inquiryId, deletedAt: null });
  if (!inquiry) {
    throw new ParentServiceError(404, 'Guardian inquiry not found.');
  }

  const student = await StudentProfile.findOne({ studentId: inquiry.studentId, deletedAt: null }).lean();
  if (!student || !canManageStudentGuardianLink(actor, String(student.departmentId), student.classId)) {
    throw new ParentServiceError(403, 'You do not have scope to respond to this guardian inquiry.');
  }

  inquiry.status = input.status;
  inquiry.staffResponse = input.staffResponse;
  inquiry.respondedBy = new mongoose.Types.ObjectId(actor.id);
  inquiry.respondedByLabel = actor.loginId;
  inquiry.respondedAt = new Date();
  await inquiry.save();

  await writeGuardianAudit(
    actor,
    'GUARDIAN_INQUIRY_RESPONDED',
    `Responded to ${inquiry.parentProfileId} inquiry on ${inquiry.studentId} (${input.status}).`,
    String(inquiry._id),
    inquiry.parentProfileId,
    { studentId: inquiry.studentId, status: input.status },
  );

  return {
    id: String(inquiry._id),
    status: inquiry.status,
    staffResponse: inquiry.staffResponse,
    respondedByLabel: inquiry.respondedByLabel,
    respondedAt: inquiry.respondedAt,
  };
}

/**
 * Purpose: Publish a targeted ParentNotification from authorized staff to a student's verified guardians, a specific parent, or all parents (college-wide).
 * Inputs: Acting staff Actor and validated notification payload.
 * Outputs: Created ParentNotification summary.
 * Side Effects: Inserts ParentNotification and AuditLog documents.
 */
export async function publishParentNotificationByStaff(
  actor: Actor,
  input: {
    studentId: string;
    parentProfileId: string;
    category: 'academic' | 'attendance' | 'exam' | 'fee' | 'general';
    tone: 'info' | 'warning' | 'alert';
    title: string;
    message: string;
  },
) {
  const targetStudentId = input.studentId.trim().toUpperCase();
  const targetParentId = input.parentProfileId.trim().toUpperCase();

  let studentRecord: { studentId: string; departmentId: unknown; classId: string } | null = null;
  if (targetStudentId) {
    studentRecord = await StudentProfile.findOne({ studentId: targetStudentId, deletedAt: null })
      .select('studentId departmentId classId')
      .lean();
    if (!studentRecord) {
      throw new ParentServiceError(404, 'Target student profile was not found.');
    }
  }

  if (
    !canPublishParentNotification(
      actor,
      studentRecord ? { departmentId: String(studentRecord.departmentId), classId: studentRecord.classId } : null,
    )
  ) {
    throw new ParentServiceError(
      403,
      targetStudentId
        ? 'You do not have scope to send parent alerts for this student.'
        : 'Only IT Cell Admin or Principal may send college-wide parent notices. Specify a student in your scope.',
    );
  }

  if (targetParentId) {
    const exists = await ParentProfile.exists({ parentProfileId: targetParentId, status: 'active', deletedAt: null });
    if (!exists) {
      throw new ParentServiceError(404, 'Target parent profile was not found or is inactive.');
    }
  }

  const created = await ParentNotification.create({
    studentId: targetStudentId || null,
    parentProfileId: targetParentId || null,
    category: input.category,
    tone: input.tone,
    title: input.title,
    message: input.message,
    publishedAt: new Date(),
  });

  await writeGuardianAudit(
    actor,
    'PARENT_NOTIFICATION_PUBLISHED',
    `Published parent notification "${input.title}"${targetStudentId ? ` for ${targetStudentId}` : ' (college-wide)'}.`,
    String(created._id),
    targetParentId || targetStudentId || 'ALL_PARENTS',
    { category: input.category, tone: input.tone },
  );

  return {
    id: String(created._id),
    studentId: created.studentId,
    parentProfileId: created.parentProfileId,
    category: created.category,
    tone: created.tone,
    title: created.title,
    publishedAt: created.publishedAt,
  };
}

/**
 * Purpose: Verify whether a given parent user holds an active, verified read-only guardian link with library scope for a student.
 * Inputs: parentUserId MongoDB User ID string, studentId target student identifier.
 * Outputs: Promise resolving to true when verified and authorized for library scope, otherwise false.
 * Side Effects: Reads ParentProfile and GuardianStudentLink collections in MongoDB.
 */
export async function isVerifiedLibraryGuardian(parentUserId: string, studentId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(parentUserId)) return false;
  const normalizedStudentId = studentId.trim().toUpperCase();
  if (!normalizedStudentId) return false;

  const profile = await ParentProfile.findOne({ userId: parentUserId, status: 'active', deletedAt: null })
    .select('parentProfileId')
    .lean();
  if (!profile) return false;

  const link = await GuardianStudentLink.findOne({
    parentUserId,
    parentProfileId: profile.parentProfileId,
    studentId: normalizedStudentId,
    verificationStatus: 'verified',
    accessMode: 'read_only',
    deletedAt: null,
    'scopes.library': true,
  })
    .select('_id')
    .lean();

  return Boolean(link);
}
