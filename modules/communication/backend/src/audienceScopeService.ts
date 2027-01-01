import { Types } from 'mongoose';
import {
  AttendanceRecord,
  CourseOffering,
  Program,
  StudentEnrollment,
  StudentProfile,
  TimetableSlot,
  WEEK_DAYS,
} from '../../../../shared/academics-core/index.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { CourseTeachingBinding } from '../../../shivank-faculty/database/models/CourseTeachingBinding.js';
import { GuardianStudentLink } from '../../../shivank-parent/database/models/GuardianStudentLink.js';
import type { NoticeConfidenceLevel, NoticeScopeType } from '../../database/models/CommBroadcast.js';
import { extractEntitiesFromText } from './noticeFormalizer.js';
import { deriveActorScope } from './policy.js';
import { hydrateActorContext } from './service.js';

export type AllowedUniverse = {
  scopeType: NoticeScopeType;
  isCollegeWide: boolean;
  isExamOrFinanceCell: boolean;
  departmentIds: string[];
  allowedCourseIds: Set<string>;
  allowedClassIds: Set<string>;
  allowedStudentIds: Set<string>;
  allowedUserIds: Set<string>;
  courses: Array<{ id: string; courseCode: string; title: string; classId: string; semester: number; departmentId: string }>;
  programs: Array<{ id: string; code: string; name: string; departmentId: string }>;
  students: Array<{ userId: string; studentId: string; rollNumber: string; fullName: string; classId: string; semester: number; departmentId: string; program: string }>;
};

export type ManualScopeOverride = {
  courseOfferingIds?: string[];
  semester?: number | null;
  section?: string;
  studentUserIds?: string[];
  includeParents?: boolean;
};

export type AudienceResolutionResult = {
  confidence: NoticeConfidenceLevel;
  detectedSummary: string;
  recipientsCount: number;
  parentsCount: number;
  sampleRecipients: Array<{ userId: string; studentId: string; rollNumber: string; fullName: string; classId: string }>;
  matchedSignals: string[];
  outOfScopeBlockedSummary: string;
  excludedOutOfScopeCount: number;
  targetScope: {
    scopeType: NoticeScopeType;
    departmentId: string | null;
    programId: string | null;
    courseOfferingIds: string[];
    section: string;
    semester: number | null;
    resolvedUserIds: string[];
    includeParents: boolean;
  };
  selectableManualOptions: {
    courses: Array<{ id: string; courseCode: string; title: string; classId: string; semester: number }>;
    sections: string[];
    semesters: number[];
    students: Array<{ userId: string; studentId: string; rollNumber: string; fullName: string; classId: string }>;
  };
};

function expandRollRanges(
  ranges: Array<{ startPrefix: string; startNum: number; endNum: number; padLen: number }>,
): Set<string> {
  const result = new Set<string>();
  for (const r of ranges) {
    for (let n = r.startNum; n <= r.endNum && result.size < 400; n += 1) {
      result.add(`${r.startPrefix}${String(n).padStart(r.padLen, '0')}`.toUpperCase());
    }
  }
  return result;
}

function getWeekdayOffset(offsetDays: 0 | 1): (typeof WEEK_DAYS)[number] | null {
  const dt = new Date(Date.now() + offsetDays * 86_400_000);
  const ist = new Date(dt.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const day = ist.getDay();
  if (day === 0) return null; // Sunday has no regular timetable slots.
  const map: Record<number, (typeof WEEK_DAYS)[number]> = {
    1: 'MON', 2: 'TUE', 3: 'WED', 4: 'THU', 5: 'FRI', 6: 'SAT',
  };
  return map[day] ?? null;
}

/**
 * Purpose: Pure hard-intersection guard ensuring candidate recipients and manual course/user selections
 * can NEVER escape the sender's backend Allowed Universe (prevents RBAC breach via crafted payloads).
 * Inputs: candidate student IDs, allowedUserIds set, optional requestedUserIds, optional requestedCourseIds & allowedCourseIds.
 * Outputs: Clamped userIds array and exact excludedOutOfScopeCount.
 * Side Effects: None (pure function).
 */
export function intersectAllowedScope(input: {
  candidateUserIds: string[];
  allowedUserIds: Set<string>;
  requestedUserIds?: string[];
  requestedCourseIds?: string[];
  allowedCourseIds?: Set<string>;
}): { safeUserIds: string[]; excludedOutOfScopeCount: number } {
  let excluded = 0;
  let pool = input.candidateUserIds;

  if (input.requestedCourseIds && input.requestedCourseIds.length > 0 && input.allowedCourseIds) {
    const validCourses = input.requestedCourseIds.filter((id) => input.allowedCourseIds!.has(id));
    excluded += input.requestedCourseIds.length - validCourses.length;
    if (validCourses.length === 0) {
      return { safeUserIds: [], excludedOutOfScopeCount: excluded };
    }
  }

  if (input.requestedUserIds && input.requestedUserIds.length > 0) {
    const requested = new Set(input.requestedUserIds);
    const allowedReq = [...requested].filter((id) => input.allowedUserIds.has(id));
    excluded += requested.size - allowedReq.length;
    pool = allowedReq;
  }

  const safeSet = new Set<string>();
  for (const id of pool) {
    if (input.allowedUserIds.has(id)) {
      safeSet.add(id);
    } else {
      excluded += 1;
    }
  }
  return { safeUserIds: [...safeSet], excludedOutOfScopeCount: excluded };
}

/**
 * Purpose: Compute the strict backend Allowed Universe of courses, classes, and student user IDs that
 * the sender is legally authorized to target. Never trusts client-supplied scope or recipient IDs.
 * Inputs: Authenticated Actor.
 * Outputs: AllowedUniverse object.
 * Side Effects: Read-only queries against shared/academics-core, CourseTeachingBinding, and User.
 */
export async function getSenderAllowedUniverse(actor: Actor): Promise<AllowedUniverse> {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  // Require verified FinanceAccess (scope.isFinanceStaff), never bare STAFF role.
  const isExamOrFinanceCell = scope.isExamAdmin || scope.isFinanceStaff;
  const isCollegeWide = scope.isAdmin || scope.isPrincipal || isExamOrFinanceCell;

  const deptIds = Array.from(
    new Set([
      ...scope.hodDepartmentIds,
      ...scope.deanDepartmentIds,
      ...scope.facultyDepartmentIds,
      ...ctx.assignments.map((a) => a.departmentId).filter((d): d is string => Boolean(d)),
    ]),
  );

  const isLeader = scope.isAdmin || scope.isPrincipal || scope.isDean || scope.isHod;
  const isMentor = ctx.assignments.some((a) => a.role === 'CLASS_MENTOR');
  const mentoredClasses = new Set(
    ctx.assignments
      .filter((a) => a.role === 'CLASS_MENTOR' && a.classId)
      .map((a) => a.classId!.trim().toUpperCase()),
  );

  let courseFilter: Record<string, unknown> = { deletedAt: null };
  let studentFilter: Record<string, unknown> = { status: 'active', deletedAt: null };
  let allowedCourseIds = new Set<string>();
  let allowedClassIds = new Set<string>(mentoredClasses);

  const bindings = !isCollegeWide && !isLeader
    ? await CourseTeachingBinding.find({
        currentFacultyUserId: ctx.id,
        status: 'active',
        deletedAt: null,
      })
        .select('courseOfferingId classId section')
        .lean()
    : [];

  if (isCollegeWide) {
    // Full college visibility within role policy (audited on publish).
  } else if (isLeader && deptIds.length > 0) {
    const objDeptIds = deptIds.map((id) => new Types.ObjectId(id));
    courseFilter = { deletedAt: null, departmentId: { $in: objDeptIds } };
    studentFilter = { status: 'active', deletedAt: null, departmentId: { $in: objDeptIds } };
  } else {
    // Strictly isolated FACULTY / CLASS_MENTOR sandbox.
    const boundCourseIds = bindings.map((b) => b.courseOfferingId);
    for (const b of bindings) {
      allowedCourseIds.add(String(b.courseOfferingId));
      allowedClassIds.add(b.classId.trim().toUpperCase());
    }
    const courseOr: Array<Record<string, unknown>> = [];
    if (boundCourseIds.length > 0) courseOr.push({ _id: { $in: boundCourseIds } });
    if (allowedClassIds.size > 0) courseOr.push({ classId: { $in: [...allowedClassIds] } });
    courseFilter = courseOr.length > 0 ? { deletedAt: null, $or: courseOr } : { _id: null };

    const studentOr: Array<Record<string, unknown>> = [];
    if (allowedClassIds.size > 0) studentOr.push({ classId: { $in: [...allowedClassIds] } });
    if (boundCourseIds.length > 0) {
      const enrolledIds = await StudentEnrollment.distinct('studentId', {
        courseOfferingId: { $in: boundCourseIds },
        status: 'enrolled',
        deletedAt: null,
      });
      if (enrolledIds.length > 0) studentOr.push({ studentId: { $in: enrolledIds } });
    }
    studentFilter = studentOr.length > 0 ? { status: 'active', deletedAt: null, $or: studentOr } : { _id: null };
  }

  const [courseDocs, programDocs, studentDocs] = await Promise.all([
    CourseOffering.find(courseFilter).select('_id courseCode title classId semester departmentId').limit(300).lean(),
    Program.find(
      isCollegeWide || deptIds.length === 0
        ? { deletedAt: null }
        : { deletedAt: null, departmentId: { $in: deptIds.map((d) => new Types.ObjectId(d)) } },
    )
      .select('_id code name departmentId')
      .limit(100)
      .lean(),
    StudentProfile.find(studentFilter)
      .select('userId studentId rollNumber fullName classId semester departmentId program')
      .limit(1000)
      .lean(),
  ]);

  if (isCollegeWide || isLeader) {
    allowedCourseIds = new Set(courseDocs.map((c) => String(c._id)));
    allowedClassIds = new Set(courseDocs.map((c) => c.classId.trim().toUpperCase()));
  }

  // Ensure every student maps to an active User account.
  const studentIdsMissingUser = studentDocs.filter((s) => !s.userId).map((s) => s.studentId);
  const userLookup = studentIdsMissingUser.length > 0
    ? await User.find({ studentId: { $in: studentIdsMissingUser }, status: 'active', deletedAt: null })
        .select('_id studentId')
        .lean()
    : [];
  const userByStudentId = new Map(userLookup.map((u) => [String(u.studentId), String(u._id)]));

  const students = studentDocs
    .map((s) => ({
      userId: s.userId ? String(s.userId) : (userByStudentId.get(s.studentId) ?? ''),
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      classId: s.classId,
      semester: s.semester,
      departmentId: String(s.departmentId),
      program: s.program ?? '',
    }))
    .filter((s) => Boolean(s.userId));

  const scopeType: NoticeScopeType = scope.isAdmin || scope.isPrincipal
    ? 'COLLEGE'
    : scope.isExamAdmin
      ? 'EXAM_CELL'
      : isExamOrFinanceCell && !isLeader
        ? 'FINANCE_CELL'
        : isLeader
          ? 'DEPARTMENT'
          : isMentor
            ? 'MENTOR_CLASS'
            : 'ASSIGNED_CLASS';

  return {
    scopeType,
    isCollegeWide,
    isExamOrFinanceCell,
    departmentIds: deptIds,
    allowedCourseIds,
    allowedClassIds,
    allowedStudentIds: new Set(students.map((s) => s.studentId)),
    allowedUserIds: new Set(students.map((s) => s.userId)),
    courses: courseDocs.map((c) => ({
      id: String(c._id),
      courseCode: c.courseCode,
      title: c.title,
      classId: c.classId,
      semester: c.semester,
      departmentId: String(c.departmentId),
    })),
    programs: programDocs.map((p) => ({
      id: String(p._id),
      code: p.code,
      name: p.name,
      departmentId: String(p.departmentId),
    })),
    students,
  };
}

/**
 * Purpose: Deterministic 3-signal Auto-Audience Resolver intersecting detected/selected recipients strictly
 * against the sender's backend Allowed Universe (never leaking out-of-scope records).
 * Inputs: Authenticated Actor, { title, body, category, manualOverride?, includeParents? }.
 * Outputs: AudienceResolutionResult with confidence score, matchedSignals, out-of-scope block count, and selectableManualOptions.
 * Side Effects: Read-only queries on shared/academics-core and GuardianStudentLink.
 */
export async function resolveNoticeAudience(
  actor: Actor,
  input: {
    title?: string;
    body: string;
    category?: string;
    includeParents?: boolean;
    manualOverride?: ManualScopeOverride;
  },
): Promise<AudienceResolutionResult> {
  const universe = await getSenderAllowedUniverse(actor);
  const combinedText = `${input.title ?? ''}\n${input.body}`;
  const entities = extractEntitiesFromText(combinedText);
  const matchedSignals: string[] = [...entities.intentKeywords];
  let excludedOutOfScopeCount = 0;

  let candidateStudents = universe.students;
  let selectedCourseIds: string[] = [];
  let selectedSemester: number | null = null;
  let selectedSection = '';
  let selectedProgramId: string | null = null;
  let confidence: NoticeConfidenceLevel = 'MEDIUM';

  const hasManualOverride = Boolean(
    input.manualOverride &&
      (input.manualOverride.courseOfferingIds?.length ||
        input.manualOverride.studentUserIds?.length ||
        input.manualOverride.semester ||
        input.manualOverride.section),
  );

  if (hasManualOverride && input.manualOverride) {
    matchedSignals.push('MANUAL_SELECTION');
    const override = input.manualOverride;

    if (override.studentUserIds?.length) {
      const requested = new Set(override.studentUserIds);
      const inside = universe.students.filter((s) => requested.has(s.userId));
      excludedOutOfScopeCount += requested.size - inside.length;
      candidateStudents = inside;
      confidence = inside.length > 0 ? 'HIGH' : 'LOW';
    } else {
      if (override.courseOfferingIds?.length) {
        const reqIds = override.courseOfferingIds.filter((id) => Types.ObjectId.isValid(id));
        const invalidFormatCount = override.courseOfferingIds.length - reqIds.length;
        const validIds = reqIds.filter((id) => universe.allowedCourseIds.has(id));
        excludedOutOfScopeCount += invalidFormatCount + (reqIds.length - validIds.length);
        selectedCourseIds = validIds;
        if (validIds.length === 0) {
          // Crafted manual override contained only out-of-scope courses — never widen back to full universe.
          candidateStudents = [];
        } else {
          const enrolledIds = await StudentEnrollment.distinct('studentId', {
            courseOfferingId: { $in: validIds.map((id) => new Types.ObjectId(id)) },
            status: 'enrolled',
            deletedAt: null,
          });
          const courseClasses = new Set(
            universe.courses.filter((c) => validIds.includes(c.id)).map((c) => c.classId.toUpperCase()),
          );
          candidateStudents = candidateStudents.filter(
            (s) => enrolledIds.includes(s.studentId) || courseClasses.has(s.classId.toUpperCase()),
          );
        }
      }
      if (override.semester) {
        selectedSemester = override.semester;
        candidateStudents = candidateStudents.filter((s) => s.semester === override.semester);
      }
      if (override.section?.trim()) {
        selectedSection = override.section.trim().toUpperCase();
        candidateStudents = candidateStudents.filter((s) => s.classId.toUpperCase().endsWith(selectedSection));
      }
      confidence = candidateStudents.length > 0 ? 'HIGH' : 'LOW';
    }
  } else {
    // Signal 1: Timetable slot matching for time hints ("kal 10 baje ki class")
    if (entities.timeHints.dayOffset !== null && entities.timeHints.hour24 !== null && universe.courses.length > 0) {
      const targetDay = getWeekdayOffset(entities.timeHints.dayOffset);
      if (targetDay) {
        const classIds = Array.from(new Set(universe.courses.map((c) => c.classId)));
        const slots = await TimetableSlot.find({
          classId: { $in: classIds },
          dayOfWeek: targetDay,
          deletedAt: null,
        })
          .select('classId courseCode startTime semester')
          .lean();

        const matchingSlots = slots.filter((sl) => {
          const startHour = Number(String(sl.startTime).split(':')[0]);
          return Number.isFinite(startHour) && startHour === entities.timeHints.hour24;
        });
        if (matchingSlots.length > 0) {
          const slotClasses = new Set(matchingSlots.map((sl) => sl.classId.toUpperCase()));
          const slotCourses = universe.courses
            .filter((c) => slotClasses.has(c.classId.toUpperCase()) && matchingSlots.some((sl) => sl.courseCode === c.courseCode))
            .map((c) => c.id);
          if (slotCourses.length > 0) selectedCourseIds = slotCourses;
          candidateStudents = candidateStudents.filter((s) => slotClasses.has(s.classId.toUpperCase()));
          matchedSignals.push(`TIMETABLE:${targetDay}@${String(entities.timeHints.hour24).padStart(2, '0')}:00`);
        }
      }
    }

    // Signal 2: Explicit roll numbers & ranges (clamped strictly against Allowed Universe)
    const expandedRolls = expandRollRanges(entities.rollRanges);
    for (const r of entities.rollNumbers) expandedRolls.add(r.toUpperCase());
    if (expandedRolls.size > 0) {
      const inside = candidateStudents.filter((s) => expandedRolls.has(s.rollNumber.toUpperCase()));
      const unmatchedCount = Math.max(0, expandedRolls.size - inside.length);
      if (unmatchedCount > 0) excludedOutOfScopeCount += unmatchedCount;
      candidateStudents = inside;
      matchedSignals.push(`ROLLS:${expandedRolls.size}`);
    }

    // Signal 3: Course code matcher
    if (entities.courseCodes.length > 0) {
      const matchedCourses = universe.courses.filter((c) =>
        entities.courseCodes.includes(c.courseCode.replace('-', '').toUpperCase()),
      );
      if (matchedCourses.length > 0) {
        selectedCourseIds = matchedCourses.map((c) => c.id);
        const courseClasses = new Set(matchedCourses.map((c) => c.classId.toUpperCase()));
        candidateStudents = candidateStudents.filter((s) => courseClasses.has(s.classId.toUpperCase()));
        matchedSignals.push(`COURSE:${matchedCourses.map((c) => c.courseCode).join(',')}`);
      } else {
        excludedOutOfScopeCount += entities.courseCodes.length;
      }
    }

    // Signal 4: Program/Department token matcher (never silently widen if 0 students match requested program)
    if (entities.programTokens.length > 0) {
      const matchedProg = universe.programs.find((p) =>
        entities.programTokens.some(
          (tok) => p.code.toUpperCase().includes(tok.replace('.', '')) || p.name.toUpperCase().includes(tok.replace('.', '')),
        ),
      );
      if (matchedProg) selectedProgramId = matchedProg.id;
      const filtered = candidateStudents.filter((s) =>
        entities.programTokens.some(
          (tok) =>
            s.classId.toUpperCase().includes(tok.replace('.', '')) ||
            s.program.toUpperCase().includes(tok.replace('.', '')),
        ),
      );
      if (filtered.length > 0) {
        candidateStudents = filtered;
        matchedSignals.push(`PROGRAM:${entities.programTokens.join(',')}`);
      } else {
        excludedOutOfScopeCount += entities.programTokens.length;
        candidateStudents = [];
        matchedSignals.push(`PROGRAM_OUT_OF_SCOPE:${entities.programTokens.join(',')}`);
      }
    }

    // Signal 5: Semester & Section matcher
    if (entities.semesters.length > 0) {
      selectedSemester = entities.semesters[0];
      candidateStudents = candidateStudents.filter((s) => entities.semesters.includes(s.semester));
      matchedSignals.push(`SEM:${entities.semesters.join(',')}`);
    }
    if (entities.sections.length > 0) {
      selectedSection = entities.sections[0];
      candidateStudents = candidateStudents.filter((s) =>
        entities.sections.some((sec) => s.classId.toUpperCase().endsWith(sec)),
      );
      matchedSignals.push(`SEC:${entities.sections.join(',')}`);
    }

    // Signal 6: Low-attendance intent filter (below 75%)
    if (entities.mentionsLowAttendance && candidateStudents.length > 0) {
      const studentIds = candidateStudents.map((s) => s.studentId);
      const attRows = await AttendanceRecord.aggregate<{ _id: string; attended: number; total: number }>([
        { $match: { studentId: { $in: studentIds }, deletedAt: null } },
        { $group: { _id: '$studentId', attended: { $sum: '$attendedClasses' }, total: { $sum: '$totalClasses' } } },
      ]);
      const lowSet = new Set(
        attRows.filter((r) => r.total > 0 && (r.attended / r.total) * 100 < 75).map((r) => r._id),
      );
      candidateStudents = candidateStudents.filter((s) => lowSet.has(s.studentId));
      matchedSignals.push(`ATTENDANCE_BELOW_75:${lowSet.size}`);
    }

    // Confidence score
    const strongSignals = matchedSignals.filter((s) =>
      s.startsWith('TIMETABLE:') ||
      s.startsWith('COURSE:') ||
      s.startsWith('ROLLS:') ||
      s.startsWith('ATTENDANCE_BELOW_75:') ||
      s.startsWith('SEM:') ||
      s.startsWith('SEC:'),
    ).length;

    if (candidateStudents.length === 0) {
      confidence = 'LOW';
    } else if (strongSignals >= 2 || (universe.courses.length === 1 && universe.scopeType === 'ASSIGNED_CLASS')) {
      confidence = 'HIGH';
    } else if (strongSignals === 1 || matchedSignals.length > 0) {
      confidence = 'MEDIUM';
    } else {
      confidence = universe.scopeType === 'ASSIGNED_CLASS' && universe.students.length <= 100 ? 'MEDIUM' : 'LOW';
    }
  }

  // Final hard intersection against Sender Allowed Universe
  const safeStudents = candidateStudents.filter((s) => universe.allowedUserIds.has(s.userId));
  const includeParents = Boolean(input.includeParents || entities.mentionsFeeDue || entities.mentionsLowAttendance);

  let parentsCount = 0;
  if (includeParents && safeStudents.length > 0) {
    parentsCount = await GuardianStudentLink.countDocuments({
      studentId: { $in: safeStudents.map((s) => s.studentId) },
      verificationStatus: 'verified',
      deletedAt: null,
    });
  }

  const classLabels = Array.from(new Set(safeStudents.map((s) => s.classId))).slice(0, 3);
  const detectedSummary = safeStudents.length > 0
    ? `${classLabels.join(', ') || 'Scoped Audience'}${selectedSemester ? ` · Sem ${selectedSemester}` : ''}${selectedSection ? ` · Sec ${selectedSection}` : ''} — ${safeStudents.length} Student${safeStudents.length === 1 ? '' : 's'}${includeParents && parentsCount > 0 ? ` (+${parentsCount} Guardian${parentsCount === 1 ? '' : 's'})` : ''}`
    : 'No matching students inside your authorized scope — please select manually.';

  const outOfScopeBlockedSummary = excludedOutOfScopeCount > 0
    ? `${excludedOutOfScopeCount} out-of-scope target(s) blocked by your ${universe.scopeType.replaceAll('_', ' ')} boundary.`
    : '';

  const primaryDeptId = universe.departmentIds[0] ?? safeStudents[0]?.departmentId ?? null;

  return {
    confidence,
    detectedSummary,
    recipientsCount: safeStudents.length,
    parentsCount,
    sampleRecipients: safeStudents.slice(0, 12).map((s) => ({
      userId: s.userId,
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      classId: s.classId,
    })),
    matchedSignals: Array.from(new Set(matchedSignals)),
    outOfScopeBlockedSummary,
    excludedOutOfScopeCount,
    targetScope: {
      scopeType: universe.scopeType,
      departmentId: primaryDeptId,
      programId: selectedProgramId,
      courseOfferingIds: selectedCourseIds,
      section: selectedSection,
      semester: selectedSemester,
      resolvedUserIds: safeStudents.map((s) => s.userId),
      includeParents,
    },
    selectableManualOptions: {
      courses: universe.courses.map((c) => ({
        id: c.id,
        courseCode: c.courseCode,
        title: c.title,
        classId: c.classId,
        semester: c.semester,
      })),
      sections: Array.from(
        new Set(universe.students.map((s) => s.classId.slice(-1)).filter((ch) => /[A-Z]/.test(ch))),
      ).sort(),
      semesters: Array.from(new Set(universe.students.map((s) => s.semester))).sort((a, b) => a - b),
      students: universe.students.slice(0, 150).map((s) => ({
        userId: s.userId,
        studentId: s.studentId,
        rollNumber: s.rollNumber,
        fullName: s.fullName,
        classId: s.classId,
      })),
    },
  };
}
