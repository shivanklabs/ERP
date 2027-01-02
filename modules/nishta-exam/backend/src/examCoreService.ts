import { Types } from 'mongoose';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AcademicSemester } from '../../database/models/AcademicSemester.js';
import { AdmitCard } from '../../database/models/AdmitCard.js';
import { ExamFacultyAssignment } from '../../database/models/ExamFacultyAssignment.js';
import { Examination } from '../../database/models/Examination.js';
import { ExamMark } from '../../database/models/ExamMark.js';
import { ExamNotification } from '../../database/models/ExamNotification.js';
import { ExamRegistration } from '../../database/models/ExamRegistration.js';
import { ExamResult } from '../../database/models/ExamResult.js';
import { ExamSubject } from '../../database/models/ExamSubject.js';
import { ExamTimetable } from '../../database/models/ExamTimetable.js';
import { RevaluationRequest } from '../../database/models/RevaluationRequest.js';
import {
  ExamError,
  escapeRegex,
  hodDepartmentIds,
  isExamAdmin,
  isFaculty,
  isHod,
  isStudent,
  recordExamAudit,
  resolveExamPortalCapabilities,
} from './examHelpers.js';

function assertExamAdmin(actor: Actor) {
  if (!isExamAdmin(actor)) {
    throw new ExamError(403, 'Only Examination Cell Administrators can perform this action.');
  }
}

function timeRangesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  return startA < endB && startB < endA;
}

function sameCalendarDay(a: Date, b: Date): boolean {
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
}

export async function getExamContext(actor: Actor) {
  const capabilities = resolveExamPortalCapabilities(actor);
  const [departments, semesters, studentProfile] = await Promise.all([
    Department.find({ status: 'active', deletedAt: null }).sort({ name: 1 }).select('_id code name').lean(),
    AcademicSemester.find({ deletedAt: null }).sort({ academicYear: -1, semesterNumber: 1 }).lean(),
    actor.studentId
      ? StudentProfile.findOne({ studentId: actor.studentId.toUpperCase(), deletedAt: null }).lean()
      : Promise.resolve(null),
  ]);

  return {
    actor: {
      id: actor.id,
      loginId: actor.loginId,
      displayName: actor.displayName,
      studentId: actor.studentId ?? null,
      roles: actor.assignments.map((a) => a.role),
    },
    capabilities,
    departments: departments.map((d) => ({ _id: String(d._id), code: d.code, name: d.name })),
    semesters: semesters.map((s) => ({
      _id: String(s._id),
      code: s.code,
      title: s.title,
      semesterNumber: s.semesterNumber,
      academicYear: s.academicYear,
      status: s.status,
    })),
    studentProfile: studentProfile
      ? {
          studentId: studentProfile.studentId,
          rollNumber: studentProfile.rollNumber,
          fullName: studentProfile.fullName,
          departmentId: String(studentProfile.departmentId),
          departmentCode: studentProfile.departmentCode,
          departmentName: studentProfile.departmentName,
          classId: studentProfile.classId,
          semester: studentProfile.semester,
          academicYear: studentProfile.academicYear,
        }
      : null,
  };
}

export async function getExamDashboard(actor: Actor) {
  const capabilities = resolveExamPortalCapabilities(actor);
  const hodDepts = hodDepartmentIds(actor);
  const now = new Date();

  const examFilter: Record<string, unknown> = { deletedAt: null };
  const regFilter: Record<string, unknown> = { deletedAt: null, registrationStatus: 'REGISTERED' };
  const markFilter: Record<string, unknown> = { deletedAt: null };
  const resultFilter: Record<string, unknown> = { deletedAt: null, isPublished: true };
  const revalFilter: Record<string, unknown> = { deletedAt: null, status: { $in: ['SUBMITTED', 'UNDER_REVIEW'] } };
  const timetableFilter: Record<string, unknown> = { deletedAt: null, examDate: { $gte: new Date(now.toISOString().slice(0, 10)) } };

  if (capabilities.isExamAdmin) {
    // College-wide scope
  } else if (capabilities.isHod && hodDepts.length > 0) {
    const deptObjIds = hodDepts.map((id) => new Types.ObjectId(id));
    examFilter.$or = [{ departmentId: { $in: deptObjIds } }, { departmentId: null }];
    regFilter.departmentId = { $in: deptObjIds };
    markFilter.departmentId = { $in: deptObjIds };
    resultFilter.departmentId = { $in: deptObjIds };
    revalFilter.departmentId = { $in: deptObjIds };
    timetableFilter.departmentId = { $in: deptObjIds };
  } else if (capabilities.isFaculty) {
    const assignments = await ExamFacultyAssignment.find({ facultyUserId: actor.id, deletedAt: null }).select('subjectId').lean();
    const subjectIds = assignments.map((a) => a.subjectId);
    markFilter.subjectId = { $in: subjectIds };
    timetableFilter.subjectId = { $in: subjectIds };
    timetableFilter.isPublished = true;
    regFilter.subjectIds = { $in: subjectIds };
  } else if (capabilities.isStudent && actor.studentId) {
    const sid = actor.studentId.toUpperCase();
    regFilter.studentId = sid;
    markFilter.studentId = sid;
    markFilter.approvalStatus = 'PUBLISHED';
    resultFilter.studentId = sid;
    revalFilter.studentId = sid;
    timetableFilter.isPublished = true;
  }

  const roleTargets = new Set<string>();
  if (capabilities.isExamAdmin) roleTargets.add('EXAM_ADMIN');
  if (capabilities.isHod) roleTargets.add('HOD');
  if (capabilities.isFaculty) roleTargets.add('FACULTY');
  if (capabilities.isStudent) roleTargets.add('STUDENT');

  const [
    registeredStudentIds,
    upcomingExaminations,
    completedExaminations,
    pendingMarksSubmissions,
    resultsPublished,
    revaluationRequests,
    recentNotifications,
    upcomingTimetables,
    recentActivity,
  ] = await Promise.all([
    ExamRegistration.distinct('studentId', regFilter),
    Examination.countDocuments({ ...examFilter, status: { $in: ['SCHEDULED', 'ONGOING'] } }),
    Examination.countDocuments({ ...examFilter, status: 'COMPLETED' }),
    ExamMark.countDocuments({
      ...markFilter,
      approvalStatus: capabilities.isHod ? 'SUBMITTED' : { $in: ['DRAFT', 'SUBMITTED', 'RETURNED'] },
    }),
    ExamResult.countDocuments(resultFilter),
    RevaluationRequest.countDocuments(revalFilter),
    ExamNotification.find({
      deletedAt: null,
      targetRoles: { $in: Array.from(roleTargets.size ? roleTargets : ['STUDENT']) },
    })
      .sort({ isPinned: -1, createdAt: -1 })
      .limit(6)
      .lean(),
    ExamTimetable.find(timetableFilter).sort({ examDate: 1, startTime: 1 }).limit(6).lean(),
    AuditLog.find({ action: /^EXAM_/ }).sort({ createdAt: -1 }).limit(8).lean(),
  ]);

  return {
    stats: {
      totalRegisteredStudents: registeredStudentIds.length,
      upcomingExaminations,
      completedExaminations,
      pendingMarksSubmissions,
      resultsPublished,
      revaluationRequests,
    },
    upcomingTimetables: upcomingTimetables.map((item) => ({
      _id: String(item._id),
      examinationId: String(item.examinationId),
      subjectCode: item.subjectCode,
      subjectTitle: item.subjectTitle,
      semester: item.semester,
      examDate: item.examDate.toISOString(),
      startTime: item.startTime,
      endTime: item.endTime,
      roomNumber: item.roomNumber,
      isPublished: item.isPublished,
    })),
    recentNotifications: recentNotifications.map((n) => ({
      _id: String(n._id),
      title: n.title,
      message: n.message,
      category: n.category,
      isPinned: n.isPinned,
      createdByName: n.createdByName,
      createdAt: n.createdAt.toISOString(),
    })),
    recentActivity: recentActivity.map((a) => ({
      _id: String(a._id),
      action: a.action,
      actorLabel: a.actorLabel,
      targetLabel: a.targetLabel ?? '',
      summary: a.summary,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export async function listSemesters() {
  const rows = await AcademicSemester.find({ deletedAt: null }).sort({ academicYear: -1, semesterNumber: 1 }).lean();
  return rows.map((row) => ({
    ...row,
    _id: String(row._id),
    departmentId: row.departmentId ? String(row.departmentId) : null,
  }));
}

export async function createSemester(
  actor: Actor,
  input: {
    code: string;
    title: string;
    semesterNumber: number;
    academicYear: string;
    departmentId?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    status: 'ACTIVE' | 'UPCOMING' | 'CLOSED';
  },
) {
  assertExamAdmin(actor);
  const created = await AcademicSemester.create({
    code: input.code,
    title: input.title,
    semesterNumber: input.semesterNumber,
    academicYear: input.academicYear,
    departmentId: input.departmentId || null,
    startDate: input.startDate ? new Date(input.startDate) : null,
    endDate: input.endDate ? new Date(input.endDate) : null,
    status: input.status,
  });
  await recordExamAudit(actor, 'EXAM_SEMESTER_CREATED', `Created semester ${created.code}.`, String(created._id), created.code);
  return { ...created.toObject(), _id: String(created._id) };
}

export async function listSubjects(actor: Actor, query: { departmentId?: string; semester?: number; q?: string }) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (query.departmentId) filter.departmentId = query.departmentId;
  if (query.semester) filter.semester = query.semester;
  if (query.q?.trim()) {
    const pattern = escapeRegex(query.q.trim());
    filter.$or = [{ subjectCode: { $regex: pattern, $options: 'i' } }, { title: { $regex: pattern, $options: 'i' } }];
  }

  if (!isExamAdmin(actor) && isHod(actor)) {
    const depts = hodDepartmentIds(actor);
    if (depts.length) filter.departmentId = { $in: depts };
  } else if (!isExamAdmin(actor) && isFaculty(actor)) {
    const assigned = await ExamFacultyAssignment.find({ facultyUserId: actor.id, deletedAt: null }).select('subjectId').lean();
    filter._id = { $in: assigned.map((a) => a.subjectId) };
  }

  const rows = await ExamSubject.find(filter).populate('departmentId', 'code name').sort({ semester: 1, subjectCode: 1 }).lean();
  return rows.map((row) => {
    const dept = row.departmentId as unknown as { _id?: Types.ObjectId; code?: string; name?: string } | null;
    return {
      ...row,
      _id: String(row._id),
      departmentId: dept?._id ? String(dept._id) : String(row.departmentId),
      departmentCode: dept?.code ?? '',
      departmentName: dept?.name ?? '',
    };
  });
}

export async function createSubject(
  actor: Actor,
  input: {
    subjectCode: string;
    title: string;
    departmentId: string;
    semester: number;
    credits: number;
    maxInternalMarks: number;
    maxExternalMarks: number;
    maxPracticalMarks: number;
    passingPercentage: number;
    hasPractical: boolean;
  },
) {
  assertExamAdmin(actor);
  const dept = await Department.findOne({ _id: input.departmentId, deletedAt: null }).lean();
  if (!dept) throw new ExamError(404, 'Selected department was not found.');

  const totalMax = input.maxInternalMarks + input.maxExternalMarks + input.maxPracticalMarks;
  if (totalMax <= 0) throw new ExamError(400, 'Subject maximum marks must be greater than zero.');

  const created = await ExamSubject.create(input);
  await recordExamAudit(actor, 'EXAM_SUBJECT_CREATED', `Created subject ${created.subjectCode} (${created.title}).`, String(created._id), created.subjectCode);
  return { ...created.toObject(), _id: String(created._id), departmentCode: dept.code, departmentName: dept.name };
}

export async function listFacultyDirectory(actor: Actor, departmentId?: string) {
  if (!isExamAdmin(actor) && !isHod(actor)) {
    throw new ExamError(403, 'Only Examination Admin or HOD can view faculty assignments.');
  }
  const filter: Record<string, unknown> = {
    status: 'active',
    deletedAt: null,
    'assignments.role': { $in: ['FACULTY', 'CLASS_MENTOR', 'HOD'] },
  };
  if (departmentId) {
    filter['assignments.departmentId'] = departmentId;
  } else if (!isExamAdmin(actor) && isHod(actor)) {
    filter['assignments.departmentId'] = { $in: hodDepartmentIds(actor) };
  }
  const users = await User.find(filter).select('_id loginId displayName assignments').sort({ displayName: 1 }).lean();
  return users.map((u) => ({
    _id: String(u._id),
    loginId: u.loginId,
    displayName: u.displayName,
    assignments: u.assignments.map((a) => ({ role: a.role, departmentId: a.departmentId ? String(a.departmentId) : undefined })),
  }));
}

export async function listFacultyAssignments(actor: Actor, departmentId?: string) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (isExamAdmin(actor)) {
    if (departmentId) filter.departmentId = departmentId;
  } else if (isHod(actor)) {
    filter.departmentId = { $in: hodDepartmentIds(actor) };
  } else if (isFaculty(actor)) {
    filter.facultyUserId = actor.id;
  } else {
    throw new ExamError(403, 'Access denied.');
  }

  const rows = await ExamFacultyAssignment.find(filter)
    .populate('subjectId', 'subjectCode title semester credits maxInternalMarks maxExternalMarks maxPracticalMarks')
    .populate('departmentId', 'code name')
    .sort({ semester: 1, facultyName: 1 })
    .lean();

  return rows.map((row) => {
    const subj = row.subjectId as unknown as { _id?: Types.ObjectId; subjectCode?: string; title?: string } | null;
    const dept = row.departmentId as unknown as { _id?: Types.ObjectId; code?: string; name?: string } | null;
    return {
      _id: String(row._id),
      facultyUserId: String(row.facultyUserId),
      facultyLoginId: row.facultyLoginId,
      facultyName: row.facultyName,
      departmentId: dept?._id ? String(dept._id) : String(row.departmentId),
      departmentCode: dept?.code ?? '',
      subjectId: subj?._id ? String(subj._id) : String(row.subjectId),
      subjectCode: subj?.subjectCode ?? '',
      subjectTitle: subj?.title ?? '',
      academicYear: row.academicYear,
      semester: row.semester,
      roleType: row.roleType,
    };
  });
}

export async function assignFacultySubject(
  actor: Actor,
  input: { facultyUserId: string; subjectId: string; academicYear: string; roleType: 'EXAMINER' | 'INVIGILATOR' },
) {
  if (!isExamAdmin(actor) && !isHod(actor)) {
    throw new ExamError(403, 'Only Examination Admin or HOD can assign faculty examiners.');
  }
  const [facultyUser, subject] = await Promise.all([
    User.findOne({ _id: input.facultyUserId, status: 'active', deletedAt: null }).lean(),
    ExamSubject.findOne({ _id: input.subjectId, deletedAt: null }).lean(),
  ]);
  if (!facultyUser) throw new ExamError(404, 'Faculty user not found.');
  if (!subject) throw new ExamError(404, 'Subject not found.');
  if (!isExamAdmin(actor) && !hodDepartmentIds(actor).includes(String(subject.departmentId))) {
    throw new ExamError(403, 'HOD can only assign faculty for subjects within their own department.');
  }

  const created = await ExamFacultyAssignment.create({
    facultyUserId: facultyUser._id,
    facultyLoginId: facultyUser.loginId,
    facultyName: facultyUser.displayName,
    departmentId: subject.departmentId,
    subjectId: subject._id,
    academicYear: input.academicYear,
    semester: subject.semester,
    roleType: input.roleType,
    assignedBy: actor.id,
  });

  await recordExamAudit(
    actor,
    'EXAM_FACULTY_ASSIGNED',
    `Assigned ${facultyUser.displayName} (${facultyUser.loginId}) as ${input.roleType} for ${subject.subjectCode}.`,
    String(created._id),
    subject.subjectCode,
  );
  return { _id: String(created._id) };
}

export async function removeFacultyAssignment(actor: Actor, assignmentId: string) {
  if (!isExamAdmin(actor) && !isHod(actor)) {
    throw new ExamError(403, 'Only Examination Admin or HOD can remove faculty assignments.');
  }
  const existing = await ExamFacultyAssignment.findOne({ _id: assignmentId, deletedAt: null });
  if (!existing) throw new ExamError(404, 'Faculty assignment not found.');
  if (!isExamAdmin(actor) && !hodDepartmentIds(actor).includes(String(existing.departmentId))) {
    throw new ExamError(403, 'Cannot remove assignment outside your department.');
  }
  existing.deletedAt = new Date();
  existing.deletedBy = new Types.ObjectId(actor.id);
  await existing.save();
  await recordExamAudit(actor, 'EXAM_FACULTY_UNASSIGNED', `Removed examiner assignment for ${existing.facultyLoginId}.`, assignmentId);
  return { removed: true };
}

export async function listExaminations(actor: Actor, query: { status?: string; examType?: string; semester?: number; q?: string }) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (query.status) filter.status = query.status;
  if (query.examType) filter.examType = query.examType;
  if (query.semester) filter.semester = query.semester;
  if (query.q?.trim()) {
    const pattern = escapeRegex(query.q.trim());
    filter.$or = [{ examCode: { $regex: pattern, $options: 'i' } }, { title: { $regex: pattern, $options: 'i' } }];
  }

  if (!isExamAdmin(actor) && isHod(actor)) {
    const depts = hodDepartmentIds(actor);
    if (depts.length) filter.$or = [{ departmentId: { $in: depts } }, { departmentId: null }];
  }

  const rows = await Examination.find(filter)
    .populate('departmentId', 'code name')
    .populate('subjectIds', 'subjectCode title semester credits maxInternalMarks maxExternalMarks maxPracticalMarks')
    .sort({ startDate: -1, createdAt: -1 })
    .lean();

  return rows.map((row) => {
    const dept = row.departmentId as unknown as { _id?: Types.ObjectId; code?: string; name?: string } | null;
    const subjects = (row.subjectIds as unknown as Array<{ _id: Types.ObjectId; subjectCode: string; title: string; semester: number; credits: number; maxInternalMarks: number; maxExternalMarks: number; maxPracticalMarks: number }>) ?? [];
    return {
      _id: String(row._id),
      examCode: row.examCode,
      title: row.title,
      academicYear: row.academicYear,
      semester: row.semester,
      departmentId: dept?._id ? String(dept._id) : null,
      departmentCode: dept?.code ?? 'ALL',
      departmentName: dept?.name ?? 'All Departments',
      examType: row.examType,
      subjects: subjects.map((s) => ({
        _id: String(s._id),
        subjectCode: s.subjectCode,
        title: s.title,
        semester: s.semester,
        credits: s.credits,
        maxInternalMarks: s.maxInternalMarks,
        maxExternalMarks: s.maxExternalMarks,
        maxPracticalMarks: s.maxPracticalMarks,
      })),
      startDate: row.startDate.toISOString(),
      endDate: row.endDate.toISOString(),
      durationMinutes: row.durationMinutes,
      instructions: row.instructions,
      status: row.status,
      cancelReason: row.cancelReason,
    };
  });
}

export async function createExamination(
  actor: Actor,
  input: {
    examCode: string;
    title: string;
    academicYear: string;
    semester: number;
    semesterId?: string | null;
    departmentId?: string | null;
    examType: 'INTERNAL' | 'EXTERNAL' | 'PRACTICAL' | 'MID_TERM' | 'END_TERM';
    subjectIds: string[];
    startDate: string;
    endDate: string;
    durationMinutes: number;
    instructions?: string;
    status: 'DRAFT' | 'SCHEDULED' | 'ONGOING' | 'COMPLETED' | 'CANCELLED';
  },
) {
  assertExamAdmin(actor);
  const startDate = new Date(input.startDate);
  const endDate = new Date(input.endDate);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
    throw new ExamError(400, 'Examination end date must be on or after the start date.');
  }

  const subjects = await ExamSubject.find({ _id: { $in: input.subjectIds }, deletedAt: null }).lean();
  if (subjects.length !== input.subjectIds.length) {
    throw new ExamError(400, 'One or more selected subjects do not exist.');
  }

  const created = await Examination.create({
    examCode: input.examCode,
    title: input.title,
    academicYear: input.academicYear,
    semester: input.semester,
    semesterId: input.semesterId || null,
    departmentId: input.departmentId || null,
    examType: input.examType,
    subjectIds: input.subjectIds,
    startDate,
    endDate,
    durationMinutes: input.durationMinutes,
    instructions: input.instructions ?? '',
    status: input.status,
    createdBy: actor.id,
  });

  if (created.status === 'SCHEDULED') {
    await ExamNotification.create({
      title: `Examination Scheduled: ${created.title}`,
      message: `${created.examType.replace('_', ' ')} examination (${created.examCode}) for Semester ${created.semester} is scheduled from ${startDate.toLocaleDateString()} to ${endDate.toLocaleDateString()}.`,
      category: 'UPCOMING_EXAM',
      examinationId: created._id,
      departmentId: created.departmentId,
      semester: created.semester,
      targetRoles: ['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'],
      createdBy: actor.id,
      createdByName: actor.displayName,
    });
  }

  await recordExamAudit(actor, 'EXAM_CREATED', `Created examination ${created.examCode} (${created.title}).`, String(created._id), created.examCode);
  return { _id: String(created._id), examCode: created.examCode };
}

export async function updateExamination(
  actor: Actor,
  examId: string,
  input: Record<string, unknown>,
) {
  assertExamAdmin(actor);
  const existing = await Examination.findOne({ _id: examId, deletedAt: null });
  if (!existing) throw new ExamError(404, 'Examination not found.');

  if (typeof input.title === 'string') existing.title = input.title;
  if (typeof input.academicYear === 'string') existing.academicYear = input.academicYear;
  if (typeof input.semester === 'number') existing.semester = input.semester;
  if (typeof input.examType === 'string') existing.examType = input.examType as typeof existing.examType;
  if (typeof input.durationMinutes === 'number') existing.durationMinutes = input.durationMinutes;
  if (typeof input.instructions === 'string') existing.instructions = input.instructions;
  if (typeof input.status === 'string') existing.status = input.status as typeof existing.status;
  if (Array.isArray(input.subjectIds)) existing.subjectIds = input.subjectIds.map((id) => new Types.ObjectId(String(id)));
  if (typeof input.startDate === 'string') existing.startDate = new Date(input.startDate);
  if (typeof input.endDate === 'string') existing.endDate = new Date(input.endDate);
  if (existing.endDate < existing.startDate) {
    throw new ExamError(400, 'Examination end date must be on or after the start date.');
  }

  await existing.save();
  await recordExamAudit(actor, 'EXAM_UPDATED', `Updated examination ${existing.examCode}.`, String(existing._id), existing.examCode);
  return { _id: String(existing._id), status: existing.status };
}

export async function cancelExamination(actor: Actor, examId: string, cancelReason: string) {
  assertExamAdmin(actor);
  const existing = await Examination.findOne({ _id: examId, deletedAt: null });
  if (!existing) throw new ExamError(404, 'Examination not found.');
  existing.status = 'CANCELLED';
  existing.cancelReason = cancelReason;
  await existing.save();

  await ExamNotification.create({
    title: `Examination Cancelled: ${existing.title}`,
    message: `${existing.examCode} has been cancelled. Reason: ${cancelReason}`,
    category: 'NOTICE',
    examinationId: existing._id,
    departmentId: existing.departmentId,
    semester: existing.semester,
    targetRoles: ['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'],
    isPinned: true,
    createdBy: actor.id,
    createdByName: actor.displayName,
  });

  await recordExamAudit(actor, 'EXAM_CANCELLED', `Cancelled examination ${existing.examCode}: ${cancelReason}`, String(existing._id), existing.examCode);
  return { _id: String(existing._id), status: existing.status };
}

/**
 * Purpose: Soft-delete a DRAFT examination (strictly blocks published/completed examinations to preserve result integrity).
 * Inputs: Actor and examId string.
 * Outputs: { deleted: true, _id }.
 * Side Effects: Sets deletedAt/deletedBy on Examination and writes AuditLog.
 */
export async function deleteDraftExamination(actor: Actor, examId: string) {
  assertExamAdmin(actor);
  const existing = await Examination.findOne({ _id: examId, deletedAt: null });
  if (!existing) throw new ExamError(404, 'Examination not found.');
  if (['RESULTS_PUBLISHED', 'PUBLISHED', 'COMPLETED', 'LIVE'].includes(existing.status)) {
    throw new ExamError(400, 'Published or completed examinations cannot be deleted to preserve official result integrity.');
  }
  existing.deletedAt = new Date();
  existing.deletedBy = new Types.ObjectId(actor.id);
  await existing.save();
  await recordExamAudit(actor, 'EXAM_DRAFT_DELETED', `Archived draft examination ${existing.examCode}.`, String(existing._id), existing.examCode);
  return { deleted: true, _id: String(existing._id) };
}

/**
 * Purpose: Restore a previously archived draft examination (10s Undo support).
 * Inputs: Actor and examId string.
 * Outputs: { restored: true, _id }.
 * Side Effects: Clears deletedAt/deletedBy on Examination and writes AuditLog.
 */
export async function restoreDraftExamination(actor: Actor, examId: string) {
  assertExamAdmin(actor);
  const existing = await Examination.findOne({ _id: examId, deletedAt: { $ne: null } });
  if (!existing) throw new ExamError(404, 'Archived examination not found.');
  existing.deletedAt = null;
  existing.deletedBy = null;
  await existing.save();
  await recordExamAudit(actor, 'EXAM_DRAFT_RESTORED', `Restored examination ${existing.examCode}.`, String(existing._id), existing.examCode);
  return { restored: true, _id: String(existing._id) };
}

export async function listCandidateStudents(actor: Actor, query: { departmentId?: string; semester?: number; q?: string }) {
  if (!isExamAdmin(actor) && !isHod(actor)) {
    throw new ExamError(403, 'Only Examination Admin or HOD can view candidate student records.');
  }
  const filter: Record<string, unknown> = { status: 'active', deletedAt: null };
  if (query.departmentId) filter.departmentId = query.departmentId;
  if (query.semester) filter.semester = query.semester;
  if (!isExamAdmin(actor) && isHod(actor)) {
    filter.departmentId = { $in: hodDepartmentIds(actor) };
  }
  if (query.q?.trim()) {
    const pattern = escapeRegex(query.q.trim());
    filter.$or = [
      { studentId: { $regex: pattern, $options: 'i' } },
      { rollNumber: { $regex: pattern, $options: 'i' } },
      { fullName: { $regex: pattern, $options: 'i' } },
    ];
  }
  const students = await StudentProfile.find(filter).sort({ rollNumber: 1 }).limit(200).lean();
  return students.map((s) => ({
    studentId: s.studentId,
    rollNumber: s.rollNumber,
    fullName: s.fullName,
    departmentId: String(s.departmentId),
    departmentCode: s.departmentCode,
    departmentName: s.departmentName,
    classId: s.classId,
    semester: s.semester,
    academicYear: s.academicYear,
  }));
}

export async function listExamRegistrations(actor: Actor, query: { examinationId?: string; eligibilityStatus?: string; q?: string }) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (query.examinationId) filter.examinationId = query.examinationId;
  if (query.eligibilityStatus) filter.eligibilityStatus = query.eligibilityStatus;
  if (query.q?.trim()) {
    const pattern = escapeRegex(query.q.trim());
    filter.$or = [
      { studentId: { $regex: pattern, $options: 'i' } },
      { rollNumber: { $regex: pattern, $options: 'i' } },
      { studentName: { $regex: pattern, $options: 'i' } },
    ];
  }

  if (isExamAdmin(actor)) {
    // all
  } else if (isHod(actor)) {
    filter.departmentId = { $in: hodDepartmentIds(actor) };
  } else if (isStudent(actor) && actor.studentId) {
    filter.studentId = actor.studentId.toUpperCase();
  } else if (isFaculty(actor)) {
    const assigned = await ExamFacultyAssignment.find({ facultyUserId: actor.id, deletedAt: null }).select('subjectId').lean();
    filter.subjectIds = { $in: assigned.map((a) => a.subjectId) };
  } else {
    throw new ExamError(403, 'Access denied.');
  }

  const rows = await ExamRegistration.find(filter)
    .populate('examinationId', 'examCode title semester academicYear examType')
    .populate('departmentId', 'code name')
    .populate('subjectIds', 'subjectCode title')
    .sort({ rollNumber: 1 })
    .lean();

  return rows.map((r) => {
    const exam = r.examinationId as unknown as { _id?: Types.ObjectId; examCode?: string; title?: string; academicYear?: string; examType?: string } | null;
    const dept = r.departmentId as unknown as { _id?: Types.ObjectId; code?: string; name?: string } | null;
    const subjects = (r.subjectIds as unknown as Array<{ _id: Types.ObjectId; subjectCode: string; title: string }>) ?? [];
    return {
      _id: String(r._id),
      examinationId: exam?._id ? String(exam._id) : String(r.examinationId),
      examCode: exam?.examCode ?? '',
      examTitle: exam?.title ?? '',
      studentId: r.studentId,
      rollNumber: r.rollNumber,
      studentName: r.studentName,
      departmentId: dept?._id ? String(dept._id) : String(r.departmentId),
      departmentCode: dept?.code ?? '',
      classId: r.classId,
      semester: r.semester,
      subjects: subjects.map((s) => ({ _id: String(s._id), subjectCode: s.subjectCode, title: s.title })),
      eligibilityStatus: r.eligibilityStatus,
      eligibilityRemarks: r.eligibilityRemarks,
      registrationStatus: r.registrationStatus,
    };
  });
}

export async function registerStudentsForExam(
  actor: Actor,
  input: {
    examinationId: string;
    studentIds: string[];
    subjectIds?: string[];
    eligibilityStatus: 'ELIGIBLE' | 'DETAINED' | 'PENDING';
    eligibilityRemarks?: string;
  },
) {
  assertExamAdmin(actor);
  const exam = await Examination.findOne({ _id: input.examinationId, deletedAt: null }).lean();
  if (!exam) throw new ExamError(404, 'Examination not found.');
  if (exam.status === 'CANCELLED') throw new ExamError(400, 'Cannot register students for a cancelled examination.');

  const subjectIdsToUse = input.subjectIds?.length ? input.subjectIds : exam.subjectIds.map((id) => String(id));
  const profiles = await StudentProfile.find({ studentId: { $in: input.studentIds }, status: 'active', deletedAt: null }).lean();
  if (profiles.length === 0) throw new ExamError(404, 'No matching active student profiles were found.');

  let registeredCount = 0;
  for (const profile of profiles) {
    await ExamRegistration.findOneAndUpdate(
      { examinationId: exam._id, studentId: profile.studentId, deletedAt: null },
      {
        $set: {
          rollNumber: profile.rollNumber,
          studentName: profile.fullName,
          departmentId: profile.departmentId,
          classId: profile.classId,
          semester: profile.semester,
          subjectIds: subjectIdsToUse,
          eligibilityStatus: input.eligibilityStatus,
          eligibilityRemarks: input.eligibilityRemarks ?? '',
          registrationStatus: 'REGISTERED',
          registeredBy: actor.id,
        },
      },
      { upsert: true, new: true },
    );
    registeredCount++;
  }

  await recordExamAudit(
    actor,
    'EXAM_STUDENTS_REGISTERED',
    `Registered ${registeredCount} student(s) for examination ${exam.examCode}.`,
    String(exam._id),
    exam.examCode,
  );
  return { registeredCount };
}

export async function updateRegistration(
  actor: Actor,
  registrationId: string,
  input: {
    eligibilityStatus?: 'ELIGIBLE' | 'DETAINED' | 'PENDING';
    eligibilityRemarks?: string;
    registrationStatus?: 'REGISTERED' | 'CANCELLED';
    subjectIds?: string[];
  },
) {
  assertExamAdmin(actor);
  const registration = await ExamRegistration.findOne({ _id: registrationId, deletedAt: null });
  if (!registration) throw new ExamError(404, 'Examination registration record not found.');

  if (input.eligibilityStatus) registration.eligibilityStatus = input.eligibilityStatus;
  if (input.eligibilityRemarks !== undefined) registration.eligibilityRemarks = input.eligibilityRemarks;
  if (input.registrationStatus) registration.registrationStatus = input.registrationStatus;
  if (input.subjectIds) registration.subjectIds = input.subjectIds.map((id) => new Types.ObjectId(id));
  await registration.save();

  await recordExamAudit(
    actor,
    'EXAM_REGISTRATION_UPDATED',
    `Updated eligibility/registration for ${registration.rollNumber} (${registration.eligibilityStatus}).`,
    String(registration._id),
    registration.rollNumber,
  );
  return { _id: String(registration._id), eligibilityStatus: registration.eligibilityStatus, registrationStatus: registration.registrationStatus };
}

export async function listTimetables(actor: Actor, examinationId?: string) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (examinationId) filter.examinationId = examinationId;
  if (isStudent(actor) && !isExamAdmin(actor) && !isHod(actor) && !isFaculty(actor)) {
    filter.isPublished = true;
  }

  const rows = await ExamTimetable.find(filter)
    .populate('examinationId', 'examCode title examType academicYear status')
    .populate('departmentId', 'code name')
    .sort({ examDate: 1, startTime: 1 })
    .lean();

  return rows.map((row) => {
    const exam = row.examinationId as unknown as { _id?: Types.ObjectId; examCode?: string; title?: string; examType?: string; academicYear?: string; status?: string } | null;
    const dept = row.departmentId as unknown as { _id?: Types.ObjectId; code?: string; name?: string } | null;
    return {
      _id: String(row._id),
      examinationId: exam?._id ? String(exam._id) : String(row.examinationId),
      examCode: exam?.examCode ?? '',
      examTitle: exam?.title ?? '',
      examType: exam?.examType ?? '',
      academicYear: exam?.academicYear ?? '',
      subjectId: String(row.subjectId),
      subjectCode: row.subjectCode,
      subjectTitle: row.subjectTitle,
      departmentId: dept?._id ? String(dept._id) : String(row.departmentId),
      departmentCode: dept?.code ?? '',
      semester: row.semester,
      examDate: row.examDate.toISOString(),
      startTime: row.startTime,
      endTime: row.endTime,
      durationMinutes: row.durationMinutes,
      roomNumber: row.roomNumber,
      seatCapacity: row.seatCapacity,
      invigilatorName: row.invigilatorName,
      isPublished: row.isPublished,
    };
  });
}

export async function upsertTimetableSlot(
  actor: Actor,
  input: {
    examinationId: string;
    subjectId: string;
    examDate: string;
    startTime: string;
    endTime: string;
    durationMinutes: number;
    roomNumber: string;
    seatCapacity: number;
    invigilatorName?: string;
  },
) {
  assertExamAdmin(actor);
  if (input.endTime <= input.startTime) {
    throw new ExamError(400, 'End time must be after start time.');
  }

  const [exam, subject] = await Promise.all([
    Examination.findOne({ _id: input.examinationId, deletedAt: null }).lean(),
    ExamSubject.findOne({ _id: input.subjectId, deletedAt: null }).lean(),
  ]);
  if (!exam) throw new ExamError(404, 'Examination not found.');
  if (!subject) throw new ExamError(404, 'Subject not found.');
  if (exam.status === 'CANCELLED') throw new ExamError(400, 'Cannot schedule timetable for a cancelled examination.');

  const examDate = new Date(input.examDate);
  if (Number.isNaN(examDate.getTime())) throw new ExamError(400, 'Invalid exam date.');

  // Check room collision on the same day across active timetable slots
  const sameRoomSlots = await ExamTimetable.find({
    roomNumber: input.roomNumber,
    deletedAt: null,
    $or: [{ examinationId: { $ne: exam._id } }, { subjectId: { $ne: subject._id } }],
  }).lean();

  const conflict = sameRoomSlots.find(
    (slot) => sameCalendarDay(slot.examDate, examDate) && timeRangesOverlap(slot.startTime, slot.endTime, input.startTime, input.endTime),
  );
  if (conflict) {
    throw new ExamError(409, `Room ${input.roomNumber} is already booked for ${conflict.subjectCode} (${conflict.startTime}-${conflict.endTime}) on that date.`);
  }

  const slot = await ExamTimetable.findOneAndUpdate(
    { examinationId: exam._id, subjectId: subject._id, deletedAt: null },
    {
      $set: {
        subjectCode: subject.subjectCode,
        subjectTitle: subject.title,
        departmentId: subject.departmentId,
        semester: subject.semester,
        examDate,
        startTime: input.startTime,
        endTime: input.endTime,
        durationMinutes: input.durationMinutes,
        roomNumber: input.roomNumber,
        seatCapacity: input.seatCapacity,
        invigilatorName: input.invigilatorName ?? '',
      },
    },
    { upsert: true, new: true },
  );

  await recordExamAudit(
    actor,
    'EXAM_TIMETABLE_UPSERTED',
    `Scheduled ${subject.subjectCode} in room ${input.roomNumber} on ${examDate.toISOString().slice(0, 10)}.`,
    String(slot._id),
    subject.subjectCode,
  );
  return { _id: String(slot._id) };
}

export async function deleteTimetableSlot(actor: Actor, slotId: string) {
  assertExamAdmin(actor);
  const slot = await ExamTimetable.findOne({ _id: slotId, deletedAt: null });
  if (!slot) throw new ExamError(404, 'Timetable slot not found.');
  slot.deletedAt = new Date();
  slot.deletedBy = new Types.ObjectId(actor.id);
  await slot.save();
  await recordExamAudit(actor, 'EXAM_TIMETABLE_DELETED', `Removed timetable slot for ${slot.subjectCode}.`, slotId);
  return { deleted: true, _id: slotId };
}

/**
 * Purpose: Restore a previously removed exam timetable slot (10s Undo support).
 * Inputs: Actor and slotId string.
 * Outputs: { restored: true, _id }.
 * Side Effects: Clears deletedAt/deletedBy on ExamTimetable and writes AuditLog.
 */
export async function restoreTimetableSlot(actor: Actor, slotId: string) {
  assertExamAdmin(actor);
  const slot = await ExamTimetable.findOne({ _id: slotId, deletedAt: { $ne: null } });
  if (!slot) throw new ExamError(404, 'Removed timetable slot not found.');
  slot.deletedAt = null;
  slot.deletedBy = null;
  await slot.save();
  await recordExamAudit(actor, 'EXAM_TIMETABLE_RESTORED', `Restored timetable slot for ${slot.subjectCode}.`, slotId);
  return { restored: true, _id: slotId };
}

export async function publishTimetable(actor: Actor, examinationId: string) {
  assertExamAdmin(actor);
  const exam = await Examination.findOne({ _id: examinationId, deletedAt: null }).lean();
  if (!exam) throw new ExamError(404, 'Examination not found.');

  const result = await ExamTimetable.updateMany(
    { examinationId: exam._id, deletedAt: null },
    { $set: { isPublished: true, publishedAt: new Date(), publishedBy: actor.id } },
  );
  if (result.matchedCount === 0) {
    throw new ExamError(400, 'Add at least one subject timetable slot before publishing.');
  }

  await ExamNotification.create({
    title: `Timetable Published: ${exam.title}`,
    message: `The official examination timetable for ${exam.examCode} (Semester ${exam.semester}) is now published. Check your exam dates and rooms.`,
    category: 'TIMETABLE',
    examinationId: exam._id,
    departmentId: exam.departmentId,
    semester: exam.semester,
    targetRoles: ['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'],
    createdBy: actor.id,
    createdByName: actor.displayName,
  });

  await recordExamAudit(actor, 'EXAM_TIMETABLE_PUBLISHED', `Published timetable for ${exam.examCode}.`, String(exam._id), exam.examCode);
  return { publishedSlots: result.modifiedCount || result.matchedCount };
}

export async function listAdmitCards(actor: Actor, examinationId?: string) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (examinationId) filter.examinationId = examinationId;

  if (isExamAdmin(actor)) {
    // all
  } else if (isHod(actor)) {
    filter.departmentId = { $in: hodDepartmentIds(actor) };
  } else if (isStudent(actor) && actor.studentId) {
    filter.studentId = actor.studentId.toUpperCase();
  } else {
    throw new ExamError(403, 'Access denied for admit cards.');
  }

  const rows = await AdmitCard.find(filter)
    .populate('examinationId', 'examCode title examType academicYear startDate endDate')
    .sort({ rollNumber: 1 })
    .lean();

  return rows.map((row) => {
    const exam = row.examinationId as unknown as { _id?: Types.ObjectId; examCode?: string; title?: string; examType?: string; academicYear?: string } | null;
    return {
      _id: String(row._id),
      admitCardNumber: row.admitCardNumber,
      examinationId: exam?._id ? String(exam._id) : String(row.examinationId),
      examCode: exam?.examCode ?? '',
      examTitle: exam?.title ?? '',
      examType: exam?.examType ?? '',
      academicYear: exam?.academicYear ?? '',
      studentId: row.studentId,
      rollNumber: row.rollNumber,
      studentName: row.studentName,
      photoUrl: row.photoUrl,
      departmentName: row.departmentName,
      classId: row.classId,
      semester: row.semester,
      examCenter: row.examCenter,
      entries: row.entries.map((e) => ({
        subjectCode: e.subjectCode,
        subjectTitle: e.subjectTitle,
        examDate: e.examDate.toISOString(),
        startTime: e.startTime,
        endTime: e.endTime,
        roomNumber: e.roomNumber,
      })),
      status: row.status,
      revokeReason: row.revokeReason,
      issuedAt: row.issuedAt.toISOString(),
    };
  });
}

export async function generateAdmitCards(
  actor: Actor,
  input: { examinationId: string; examCenter: string; studentIds?: string[] },
) {
  assertExamAdmin(actor);
  const exam = await Examination.findOne({ _id: input.examinationId, deletedAt: null }).lean();
  if (!exam) throw new ExamError(404, 'Examination not found.');
  if (exam.status === 'CANCELLED') throw new ExamError(400, 'Cannot generate admit cards for a cancelled examination.');

  const timetableSlots = await ExamTimetable.find({ examinationId: exam._id, deletedAt: null }).sort({ examDate: 1, startTime: 1 }).lean();
  if (timetableSlots.length === 0) {
    throw new ExamError(400, 'Create timetable entries for this examination before generating admit cards.');
  }

  const regQuery: Record<string, unknown> = {
    examinationId: exam._id,
    eligibilityStatus: 'ELIGIBLE',
    registrationStatus: 'REGISTERED',
    deletedAt: null,
  };
  if (input.studentIds?.length) regQuery.studentId = { $in: input.studentIds };

  const registrations = await ExamRegistration.find(regQuery).populate('departmentId', 'name').lean();
  if (registrations.length === 0) {
    throw new ExamError(400, 'No eligible registered students found for this examination.');
  }

  let generatedCount = 0;
  for (const reg of registrations) {
    const allowedSubjectIds = new Set(reg.subjectIds.map((id) => String(id)));
    const studentSlots = timetableSlots.filter((slot) => allowedSubjectIds.has(String(slot.subjectId)));
    const entries = (studentSlots.length > 0 ? studentSlots : timetableSlots).map((slot) => ({
      subjectCode: slot.subjectCode,
      subjectTitle: slot.subjectTitle,
      examDate: slot.examDate,
      startTime: slot.startTime,
      endTime: slot.endTime,
      roomNumber: slot.roomNumber,
    }));

    const deptName = (reg.departmentId as unknown as { name?: string } | null)?.name ?? 'Academic Department';
    const admitCardNumber = `AC-${exam.examCode.slice(0, 16)}-${reg.rollNumber}`.slice(0, 40);

    await AdmitCard.findOneAndUpdate(
      { examinationId: exam._id, studentId: reg.studentId, deletedAt: null },
      {
        $set: {
          admitCardNumber,
          registrationId: reg._id,
          rollNumber: reg.rollNumber,
          studentName: reg.studentName,
          departmentId: reg.departmentId,
          departmentName: deptName,
          classId: reg.classId,
          semester: reg.semester,
          examCenter: input.examCenter,
          entries,
          status: 'ISSUED',
          revokeReason: '',
          issuedAt: new Date(),
          issuedBy: actor.id,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
    generatedCount++;
  }

  await ExamNotification.create({
    title: `Admit Cards Available: ${exam.title}`,
    message: `Admit cards for ${exam.examCode} have been issued. Eligible students can download and print their admit card from the Admit Cards section.`,
    category: 'ADMIT_CARD',
    examinationId: exam._id,
    departmentId: exam.departmentId,
    semester: exam.semester,
    targetRoles: ['STUDENT', 'HOD', 'EXAM_ADMIN'],
    createdBy: actor.id,
    createdByName: actor.displayName,
  });

  await recordExamAudit(actor, 'EXAM_ADMIT_CARDS_GENERATED', `Issued ${generatedCount} admit card(s) for ${exam.examCode}.`, String(exam._id), exam.examCode);
  return { generatedCount };
}

export async function revokeAdmitCard(actor: Actor, admitCardId: string, revokeReason: string) {
  assertExamAdmin(actor);
  const card = await AdmitCard.findOne({ _id: admitCardId, deletedAt: null });
  if (!card) throw new ExamError(404, 'Admit card not found.');
  card.status = 'REVOKED';
  card.revokeReason = revokeReason;
  await card.save();
  await recordExamAudit(actor, 'EXAM_ADMIT_CARD_REVOKED', `Revoked admit card ${card.admitCardNumber}: ${revokeReason}`, String(card._id), card.admitCardNumber);
  return { _id: String(card._id), status: card.status };
}
