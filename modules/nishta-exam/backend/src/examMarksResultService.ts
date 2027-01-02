import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { ExamFacultyAssignment } from '../../database/models/ExamFacultyAssignment.js';
import { Examination } from '../../database/models/Examination.js';
import { getModulePolicyValue } from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { ExamMark } from '../../database/models/ExamMark.js';
import { ExamNotification } from '../../database/models/ExamNotification.js';
import { ExamRegistration } from '../../database/models/ExamRegistration.js';
import { ExamResult } from '../../database/models/ExamResult.js';
import { ExamSubject } from '../../database/models/ExamSubject.js';
import { RevaluationRequest } from '../../database/models/RevaluationRequest.js';
import {
  ExamError,
  computeMarkMetrics,
  computeSgpa,
  csvCell,
  escapeRegex,
  facultyDepartmentIds,
  hodDepartmentIds,
  isExamAdmin,
  isFaculty,
  isHod,
  isStudent,
  recordExamAudit,
  roundTwo,
  xmlEscape,
} from './examHelpers.js';

async function recomputeStudentResultFromMarks(examinationId: Types.ObjectId | string, studentId: string, actorId: string) {
  const [exam, reg, marks] = await Promise.all([
    Examination.findOne({ _id: examinationId, deletedAt: null }).lean(),
    ExamRegistration.findOne({ examinationId, studentId, deletedAt: null }).lean(),
    ExamMark.find({ examinationId, studentId, deletedAt: null })
      .populate('subjectId', 'subjectCode title credits')
      .lean(),
  ]);
  if (!exam || !reg || marks.length === 0) return null;

  const subjectResults = marks.map((m) => {
    const subj = m.subjectId as unknown as { _id: Types.ObjectId; subjectCode: string; title: string; credits: number };
    return {
      subjectId: subj._id,
      subjectCode: subj.subjectCode,
      subjectTitle: subj.title,
      credits: subj.credits ?? 4,
      internalMarks: m.internalMarks,
      externalMarks: m.externalMarks,
      practicalMarks: m.practicalMarks,
      totalMarks: m.totalMarks,
      maxMarks: m.maxTotalMarks,
      percentage: m.percentage,
      grade: m.grade,
      gradePoints: m.gradePoints,
      status: m.isAbsent ? ('ABSENT' as const) : m.passed ? ('PASS' as const) : ('FAIL' as const),
    };
  });

  const totalObtained = roundTwo(subjectResults.reduce((sum, s) => sum + s.totalMarks, 0));
  const totalMax = Math.max(1, subjectResults.reduce((sum, s) => sum + s.maxMarks, 0));
  const percentage = roundTwo((totalObtained / totalMax) * 100);
  const sgpa = computeSgpa(subjectResults.map((s) => ({ credits: s.credits, gradePoints: s.gradePoints })));

  const failedCount = subjectResults.filter((s) => s.status !== 'PASS').length;
  let resultStatus: 'PASS' | 'FAIL' | 'SUPPLEMENTARY' | 'WITHHELD' = 'PASS';
  if (reg.eligibilityStatus === 'DETAINED') {
    resultStatus = 'WITHHELD';
  } else if (failedCount >= 3) {
    resultStatus = 'FAIL';
  } else if (failedCount > 0) {
    resultStatus = 'SUPPLEMENTARY';
  }

  const priorResults = await ExamResult.find({
    studentId,
    examinationId: { $ne: exam._id },
    deletedAt: null,
  })
    .select('sgpa')
    .lean();

  const sgpaSeries = [...priorResults.map((r) => r.sgpa), sgpa];
  const cgpa = roundTwo(sgpaSeries.reduce((sum, val) => sum + val, 0) / sgpaSeries.length);

  const existingResult = await ExamResult.findOne({ examinationId: exam._id, studentId, deletedAt: null });
  if (existingResult) {
    existingResult.set('subjectResults', subjectResults);
    existingResult.totalObtained = totalObtained;
    existingResult.totalMax = totalMax;
    existingResult.percentage = percentage;
    existingResult.sgpa = sgpa;
    existingResult.cgpa = cgpa;
    existingResult.resultStatus = resultStatus;
    await existingResult.save();
    return existingResult.toObject();
  }

  const created = await ExamResult.create({
    examinationId: exam._id,
    studentId,
    rollNumber: reg.rollNumber,
    studentName: reg.studentName,
    departmentId: reg.departmentId,
    classId: reg.classId,
    semester: exam.semester,
    academicYear: exam.academicYear,
    subjectResults,
    totalObtained,
    totalMax,
    percentage,
    sgpa,
    cgpa,
    resultStatus,
    isPublished: false,
    publishedBy: actorId,
  });
  return created.toObject();
}

export async function listMarks(
  actor: Actor,
  query: { examinationId?: string; subjectId?: string; approvalStatus?: string; q?: string },
) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (query.examinationId) filter.examinationId = query.examinationId;
  if (query.subjectId) filter.subjectId = query.subjectId;
  if (query.approvalStatus) filter.approvalStatus = query.approvalStatus;
  if (query.q?.trim()) {
    const pattern = escapeRegex(query.q.trim());
    filter.$or = [
      { rollNumber: { $regex: pattern, $options: 'i' } },
      { studentName: { $regex: pattern, $options: 'i' } },
      { studentId: { $regex: pattern, $options: 'i' } },
    ];
  }

  if (isExamAdmin(actor)) {
    // full visibility
  } else if (isHod(actor)) {
    filter.departmentId = { $in: hodDepartmentIds(actor) };
  } else if (isFaculty(actor)) {
    const assigned = await ExamFacultyAssignment.find({ facultyUserId: actor.id, deletedAt: null }).select('subjectId').lean();
    const subjectIds = assigned.map((a) => a.subjectId);
    if (query.subjectId && !subjectIds.some((id) => String(id) === query.subjectId)) {
      throw new ExamError(403, 'You are not assigned to enter or view marks for this subject.');
    }
    filter.subjectId = query.subjectId ? query.subjectId : { $in: subjectIds };
  } else if (isStudent(actor) && actor.studentId) {
    filter.studentId = actor.studentId.toUpperCase();
    filter.approvalStatus = 'PUBLISHED';
  } else {
    throw new ExamError(403, 'Access denied for marks.');
  }

  const rows = await ExamMark.find(filter)
    .populate('examinationId', 'examCode title examType')
    .populate('subjectId', 'subjectCode title maxInternalMarks maxExternalMarks maxPracticalMarks')
    .populate('departmentId', 'code name')
    .sort({ rollNumber: 1 })
    .lean();

  return rows.map((row) => {
    const exam = row.examinationId as unknown as { _id?: Types.ObjectId; examCode?: string; title?: string } | null;
    const subj = row.subjectId as unknown as {
      _id?: Types.ObjectId;
      subjectCode?: string;
      title?: string;
      maxInternalMarks?: number;
      maxExternalMarks?: number;
      maxPracticalMarks?: number;
    } | null;
    const dept = row.departmentId as unknown as { _id?: Types.ObjectId; code?: string } | null;
    return {
      _id: String(row._id),
      examinationId: exam?._id ? String(exam._id) : String(row.examinationId),
      examCode: exam?.examCode ?? '',
      examTitle: exam?.title ?? '',
      subjectId: subj?._id ? String(subj._id) : String(row.subjectId),
      subjectCode: subj?.subjectCode ?? '',
      subjectTitle: subj?.title ?? '',
      maxInternalMarks: subj?.maxInternalMarks ?? 30,
      maxExternalMarks: subj?.maxExternalMarks ?? 70,
      maxPracticalMarks: subj?.maxPracticalMarks ?? 0,
      departmentId: dept?._id ? String(dept._id) : String(row.departmentId),
      departmentCode: dept?.code ?? '',
      studentId: row.studentId,
      rollNumber: row.rollNumber,
      studentName: row.studentName,
      semester: row.semester,
      internalMarks: row.internalMarks,
      externalMarks: row.externalMarks,
      practicalMarks: row.practicalMarks,
      totalMarks: row.totalMarks,
      maxTotalMarks: row.maxTotalMarks,
      percentage: row.percentage,
      grade: row.grade,
      gradePoints: row.gradePoints,
      passed: row.passed,
      isAbsent: row.isAbsent,
      marksheetFileName: row.marksheetFileName,
      marksheetNote: row.marksheetNote,
      approvalStatus: row.approvalStatus,
      hodRemarks: row.hodRemarks,
      submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    };
  });
}

export async function upsertMarksBatch(
  actor: Actor,
  input: {
    examinationId: string;
    subjectId: string;
    submitForApproval: boolean;
    entries: Array<{
      studentId: string;
      internalMarks: number;
      externalMarks: number;
      practicalMarks: number;
      isAbsent: boolean;
      marksheetFileName?: string;
      marksheetNote?: string;
    }>;
  },
) {
  if (!isExamAdmin(actor) && !isFaculty(actor)) {
    throw new ExamError(403, 'Only assigned Faculty or Examination Admin can enter marks.');
  }

  const [exam, subject] = await Promise.all([
    Examination.findOne({ _id: input.examinationId, deletedAt: null }).lean(),
    ExamSubject.findOne({ _id: input.subjectId, deletedAt: null }).lean(),
  ]);
  if (!exam) throw new ExamError(404, 'Examination not found.');
  if (!subject) throw new ExamError(404, 'Subject not found.');
  if (exam.status === 'CANCELLED') throw new ExamError(400, 'Cannot enter marks for a cancelled examination.');

  if (!isExamAdmin(actor)) {
    const assigned = await ExamFacultyAssignment.findOne({
      facultyUserId: actor.id,
      subjectId: subject._id,
      deletedAt: null,
    }).lean();
    if (!assigned) {
      throw new ExamError(403, `You are not assigned as an examiner for ${subject.subjectCode}.`);
    }
  }

  const studentIds = input.entries.map((e) => e.studentId);
  const registrations = await ExamRegistration.find({
    examinationId: exam._id,
    studentId: { $in: studentIds },
    registrationStatus: 'REGISTERED',
    deletedAt: null,
  }).lean();
  const regMap = new Map(registrations.map((r) => [r.studentId, r]));

  let savedCount = 0;
  for (const entry of input.entries) {
    const reg = regMap.get(entry.studentId);
    if (!reg) {
      throw new ExamError(400, `Student ${entry.studentId} is not registered for examination ${exam.examCode}.`);
    }

    const existingMark = await ExamMark.findOne({
      examinationId: exam._id,
      subjectId: subject._id,
      studentId: entry.studentId,
      deletedAt: null,
    });

    if (existingMark && !isExamAdmin(actor) && !['DRAFT', 'RETURNED'].includes(existingMark.approvalStatus)) {
      throw new ExamError(409, `Marks for ${reg.rollNumber} are already ${existingMark.approvalStatus} and locked for editing.`);
    }

    const computed = computeMarkMetrics({
      internalMarks: entry.internalMarks,
      externalMarks: entry.externalMarks,
      practicalMarks: entry.practicalMarks,
      maxInternalMarks: subject.maxInternalMarks,
      maxExternalMarks: subject.maxExternalMarks,
      maxPracticalMarks: subject.maxPracticalMarks,
      passingPercentage: subject.passingPercentage,
      isAbsent: entry.isAbsent,
    });

    const nextStatus = input.submitForApproval ? 'SUBMITTED' : existingMark?.approvalStatus === 'HOD_APPROVED' ? 'HOD_APPROVED' : 'DRAFT';

    await ExamMark.findOneAndUpdate(
      { examinationId: exam._id, subjectId: subject._id, studentId: entry.studentId, deletedAt: null },
      {
        $set: {
          rollNumber: reg.rollNumber,
          studentName: reg.studentName,
          departmentId: subject.departmentId,
          semester: subject.semester,
          facultyUserId: actor.id,
          internalMarks: entry.isAbsent ? 0 : entry.internalMarks,
          externalMarks: entry.isAbsent ? 0 : entry.externalMarks,
          practicalMarks: entry.isAbsent ? 0 : entry.practicalMarks,
          totalMarks: computed.totalMarks,
          maxTotalMarks: computed.maxTotalMarks,
          percentage: computed.percentage,
          grade: computed.grade,
          gradePoints: computed.gradePoints,
          passed: computed.passed,
          isAbsent: entry.isAbsent,
          marksheetFileName: entry.marksheetFileName ?? existingMark?.marksheetFileName ?? '',
          marksheetNote: entry.marksheetNote ?? existingMark?.marksheetNote ?? '',
          approvalStatus: nextStatus,
          submittedAt: input.submitForApproval ? new Date() : existingMark?.submittedAt ?? null,
        },
      },
      { upsert: true, new: true, runValidators: true },
    );
    savedCount++;
  }

  await recordExamAudit(
    actor,
    input.submitForApproval ? 'EXAM_MARKS_SUBMITTED' : 'EXAM_MARKS_SAVED',
    `${input.submitForApproval ? 'Submitted' : 'Saved'} ${savedCount} mark record(s) for ${subject.subjectCode} (${exam.examCode}).`,
    String(exam._id),
    subject.subjectCode,
  );
  return { savedCount, submitted: input.submitForApproval };
}

export async function hodReviewMarks(
  actor: Actor,
  input: { examinationId: string; subjectId: string; decision: 'APPROVE' | 'RETURN'; hodRemarks?: string },
) {
  if (!isExamAdmin(actor) && !isHod(actor)) {
    throw new ExamError(403, 'Only HOD or Examination Admin can approve or return submitted marks.');
  }
  const subject = await ExamSubject.findOne({ _id: input.subjectId, deletedAt: null }).lean();
  if (!subject) throw new ExamError(404, 'Subject not found.');

  if (!isExamAdmin(actor) && !hodDepartmentIds(actor).includes(String(subject.departmentId))) {
    throw new ExamError(403, 'HOD can only review marks for subjects within their assigned department.');
  }

  const nextStatus = input.decision === 'APPROVE' ? 'HOD_APPROVED' : 'RETURNED';
  const result = await ExamMark.updateMany(
    {
      examinationId: input.examinationId,
      subjectId: input.subjectId,
      approvalStatus: { $in: ['SUBMITTED', 'DRAFT', 'RETURNED'] },
      deletedAt: null,
    },
    {
      $set: {
        approvalStatus: nextStatus,
        hodRemarks: input.hodRemarks ?? '',
        approvedBy: actor.id,
        approvedAt: input.decision === 'APPROVE' ? new Date() : null,
      },
    },
  );

  if (result.matchedCount === 0) {
    throw new ExamError(400, 'No pending submitted marks found for this examination and subject.');
  }

  await recordExamAudit(
    actor,
    input.decision === 'APPROVE' ? 'EXAM_MARKS_HOD_APPROVED' : 'EXAM_MARKS_HOD_RETURNED',
    `${input.decision === 'APPROVE' ? 'Approved' : 'Returned'} ${result.modifiedCount || result.matchedCount} mark entries for ${subject.subjectCode}.`,
    String(subject._id),
    subject.subjectCode,
  );
  return { updatedCount: result.modifiedCount || result.matchedCount, approvalStatus: nextStatus };
}

export async function computeResultsForExam(
  actor: Actor,
  input: { examinationId: string; publishImmediately: boolean },
) {
  if (!isExamAdmin(actor)) {
    throw new ExamError(403, 'Only Examination Admin can compute and publish results.');
  }
  const exam = await Examination.findOne({ _id: input.examinationId, deletedAt: null });
  if (!exam) throw new ExamError(404, 'Examination not found.');

  const approvedMarks = await ExamMark.find({
    examinationId: exam._id,
    approvalStatus: { $in: ['HOD_APPROVED', 'PUBLISHED'] },
    deletedAt: null,
  })
    .select('studentId')
    .lean();

  const distinctStudents = Array.from(new Set(approvedMarks.map((m) => m.studentId)));
  if (distinctStudents.length === 0) {
    throw new ExamError(400, 'No HOD-approved marks exist yet for this examination. Approve marks before generating results.');
  }

  let computedCount = 0;
  for (const studentId of distinctStudents) {
    const resRecord = await recomputeStudentResultFromMarks(exam._id, studentId, actor.id);
    if (resRecord) computedCount++;
  }

  if (input.publishImmediately) {
    await publishResults(actor, String(exam._id));
  } else {
    await recordExamAudit(actor, 'EXAM_RESULTS_COMPUTED', `Computed ${computedCount} result(s) for ${exam.examCode}.`, String(exam._id), exam.examCode);
  }

  return { computedCount, published: input.publishImmediately };
}

export async function publishResults(actor: Actor, examinationId: string) {
  if (!isExamAdmin(actor)) {
    throw new ExamError(403, 'Only Examination Admin can publish results.');
  }
  const allowPublish = await getModulePolicyValue('exam', 'allowResultPublish', true);
  if (!allowPublish && !actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN')) {
    throw new ExamError(403, 'Result publication is temporarily disabled by IT Cell Admin policy.');
  }
  const exam = await Examination.findOne({ _id: examinationId, deletedAt: null });
  if (!exam) throw new ExamError(404, 'Examination not found.');

  const countExisting = await ExamResult.countDocuments({ examinationId: exam._id, deletedAt: null });
  if (countExisting === 0) {
    await computeResultsForExam(actor, { examinationId, publishImmediately: false });
  }

  const now = new Date();
  const updateRes = await ExamResult.updateMany(
    { examinationId: exam._id, deletedAt: null },
    { $set: { isPublished: true, publishedAt: now, publishedBy: actor.id } },
  );
  await ExamMark.updateMany(
    { examinationId: exam._id, approvalStatus: 'HOD_APPROVED', deletedAt: null },
    { $set: { approvalStatus: 'PUBLISHED' } },
  );
  exam.status = 'COMPLETED';
  await exam.save();

  await ExamNotification.create({
    title: `Results Published: ${exam.title}`,
    message: `Official results for ${exam.examCode} (Semester ${exam.semester}, ${exam.academicYear}) have been published. Students can now view marksheets and apply for revaluation if needed.`,
    category: 'RESULT',
    examinationId: exam._id,
    departmentId: exam.departmentId,
    semester: exam.semester,
    targetRoles: ['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'],
    isPinned: true,
    createdBy: actor.id,
    createdByName: actor.displayName,
  });

  await recordExamAudit(actor, 'EXAM_RESULTS_PUBLISHED', `Published ${updateRes.matchedCount} result(s) for ${exam.examCode}.`, String(exam._id), exam.examCode);
  return { publishedCount: updateRes.matchedCount };
}

export async function listResults(
  actor: Actor,
  query: { examinationId?: string; semester?: number; studentId?: string; q?: string },
) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (query.examinationId) filter.examinationId = query.examinationId;
  if (query.semester) filter.semester = query.semester;
  if (query.q?.trim()) {
    const pattern = escapeRegex(query.q.trim());
    filter.$or = [
      { rollNumber: { $regex: pattern, $options: 'i' } },
      { studentName: { $regex: pattern, $options: 'i' } },
      { studentId: { $regex: pattern, $options: 'i' } },
    ];
  }

  if (isExamAdmin(actor)) {
    if (query.studentId) filter.studentId = query.studentId.toUpperCase();
  } else if (isHod(actor)) {
    filter.departmentId = { $in: hodDepartmentIds(actor) };
    if (query.studentId) filter.studentId = query.studentId.toUpperCase();
  } else if (isStudent(actor) && actor.studentId) {
    filter.studentId = actor.studentId.toUpperCase();
    filter.isPublished = true;
  } else if (isFaculty(actor)) {
    const deptIds = facultyDepartmentIds(actor);
    if (deptIds.length === 0) {
      throw new ExamError(403, 'No department scope assigned to view examination results.');
    }
    filter.departmentId = { $in: deptIds };
    filter.isPublished = true;
  } else {
    throw new ExamError(403, 'Access denied for examination results.');
  }

  const rows = await ExamResult.find(filter)
    .populate('examinationId', 'examCode title examType')
    .populate('departmentId', 'code name')
    .sort({ semester: -1, rollNumber: 1 })
    .lean();

  return rows.map((row) => {
    const exam = row.examinationId as unknown as { _id?: Types.ObjectId; examCode?: string; title?: string; examType?: string } | null;
    const dept = row.departmentId as unknown as { _id?: Types.ObjectId; code?: string; name?: string } | null;
    return {
      _id: String(row._id),
      examinationId: exam?._id ? String(exam._id) : String(row.examinationId),
      examCode: exam?.examCode ?? '',
      examTitle: exam?.title ?? '',
      examType: exam?.examType ?? '',
      studentId: row.studentId,
      rollNumber: row.rollNumber,
      studentName: row.studentName,
      departmentId: dept?._id ? String(dept._id) : String(row.departmentId),
      departmentCode: dept?.code ?? '',
      departmentName: dept?.name ?? '',
      classId: row.classId,
      semester: row.semester,
      academicYear: row.academicYear,
      subjectResults: row.subjectResults.map((s) => ({
        subjectId: String(s.subjectId),
        subjectCode: s.subjectCode,
        subjectTitle: s.subjectTitle,
        credits: s.credits,
        internalMarks: s.internalMarks,
        externalMarks: s.externalMarks,
        practicalMarks: s.practicalMarks,
        totalMarks: s.totalMarks,
        maxMarks: s.maxMarks,
        percentage: s.percentage,
        grade: s.grade,
        gradePoints: s.gradePoints,
        status: s.status,
      })),
      totalObtained: row.totalObtained,
      totalMax: row.totalMax,
      percentage: row.percentage,
      sgpa: row.sgpa,
      cgpa: row.cgpa,
      resultStatus: row.resultStatus,
      isPublished: row.isPublished,
      publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    };
  });
}

export async function listRevaluationRequests(actor: Actor, query: { status?: string; examinationId?: string }) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (query.status) filter.status = query.status;
  if (query.examinationId) filter.examinationId = query.examinationId;

  if (isExamAdmin(actor)) {
    // all
  } else if (isHod(actor)) {
    filter.departmentId = { $in: hodDepartmentIds(actor) };
  } else if (isStudent(actor) && actor.studentId) {
    filter.studentId = actor.studentId.toUpperCase();
  } else {
    throw new ExamError(403, 'Access denied for revaluation requests.');
  }

  const rows = await RevaluationRequest.find(filter)
    .populate('examinationId', 'examCode title')
    .sort({ createdAt: -1 })
    .lean();

  return rows.map((row) => {
    const exam = row.examinationId as unknown as { _id?: Types.ObjectId; examCode?: string; title?: string } | null;
    return {
      _id: String(row._id),
      requestNumber: row.requestNumber,
      resultId: String(row.resultId),
      markId: String(row.markId),
      examinationId: exam?._id ? String(exam._id) : String(row.examinationId),
      examCode: exam?.examCode ?? '',
      examTitle: exam?.title ?? '',
      subjectId: String(row.subjectId),
      subjectCode: row.subjectCode,
      subjectTitle: row.subjectTitle,
      studentId: row.studentId,
      rollNumber: row.rollNumber,
      studentName: row.studentName,
      requestType: row.requestType,
      reason: row.reason,
      originalInternalMarks: row.originalInternalMarks,
      originalExternalMarks: row.originalExternalMarks,
      originalPracticalMarks: row.originalPracticalMarks,
      originalTotalMarks: row.originalTotalMarks,
      revisedInternalMarks: row.revisedInternalMarks,
      revisedExternalMarks: row.revisedExternalMarks,
      revisedPracticalMarks: row.revisedPracticalMarks,
      revisedTotalMarks: row.revisedTotalMarks,
      status: row.status,
      adminRemarks: row.adminRemarks,
      createdAt: row.createdAt.toISOString(),
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    };
  });
}

export async function submitRevaluationRequest(
  actor: Actor,
  input: { resultId: string; subjectId: string; requestType: 'RECHECKING' | 'REVALUATION'; reason: string },
) {
  if (!isStudent(actor) || !actor.studentId) {
    throw new ExamError(403, 'Only students can submit revaluation or rechecking requests.');
  }
  const sid = actor.studentId.toUpperCase();
  const result = await ExamResult.findOne({ _id: input.resultId, studentId: sid, isPublished: true, deletedAt: null }).lean();
  if (!result) throw new ExamError(404, 'Published result record not found for your account.');

  const mark = await ExamMark.findOne({
    examinationId: result.examinationId,
    subjectId: input.subjectId,
    studentId: sid,
    deletedAt: null,
  })
    .populate('subjectId', 'subjectCode title')
    .lean();
  if (!mark) throw new ExamError(404, 'Subject mark record not found.');

  const openDuplicate = await RevaluationRequest.findOne({
    markId: mark._id,
    studentId: sid,
    status: { $in: ['SUBMITTED', 'UNDER_REVIEW'] },
    deletedAt: null,
  }).lean();
  if (openDuplicate) {
    throw new ExamError(409, 'An active revaluation request already exists for this subject.');
  }

  const subj = mark.subjectId as unknown as { _id: Types.ObjectId; subjectCode: string; title: string };
  const requestNumber = `REV-${randomBytes(3).toString('hex').toUpperCase()}`;

  const created = await RevaluationRequest.create({
    requestNumber,
    resultId: result._id,
    markId: mark._id,
    examinationId: result.examinationId,
    subjectId: subj._id,
    subjectCode: subj.subjectCode,
    subjectTitle: subj.title,
    studentId: sid,
    rollNumber: result.rollNumber,
    studentName: result.studentName,
    departmentId: result.departmentId,
    requestType: input.requestType,
    reason: input.reason,
    originalInternalMarks: mark.internalMarks,
    originalExternalMarks: mark.externalMarks,
    originalPracticalMarks: mark.practicalMarks,
    originalTotalMarks: mark.totalMarks,
  });

  await recordExamAudit(actor, 'EXAM_REVALUATION_SUBMITTED', `Submitted ${input.requestType} request ${requestNumber} for ${subj.subjectCode}.`, String(created._id), requestNumber);
  return { _id: String(created._id), requestNumber };
}

export async function reviewRevaluationRequest(
  actor: Actor,
  requestId: string,
  input: {
    status: 'SUBMITTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';
    revisedInternalMarks?: number | null;
    revisedExternalMarks?: number | null;
    revisedPracticalMarks?: number | null;
    adminRemarks?: string;
  },
) {
  if (!isExamAdmin(actor)) {
    throw new ExamError(403, 'Only Examination Admin can review and revise revaluation requests.');
  }
  const reqDoc = await RevaluationRequest.findOne({ _id: requestId, deletedAt: null });
  if (!reqDoc) throw new ExamError(404, 'Revaluation request not found.');

  const mark = await ExamMark.findOne({ _id: reqDoc.markId, deletedAt: null });
  const subject = mark ? await ExamSubject.findOne({ _id: mark.subjectId, deletedAt: null }).lean() : null;
  if (!mark || !subject) throw new ExamError(404, 'Underlying mark or subject record not found.');

  reqDoc.status = input.status;
  reqDoc.adminRemarks = input.adminRemarks ?? reqDoc.adminRemarks;
  reqDoc.reviewedBy = new Types.ObjectId(actor.id);
  reqDoc.reviewedAt = new Date();

  if (input.status === 'APPROVED') {
    const nextInternal = input.revisedInternalMarks ?? mark.internalMarks;
    const nextExternal = input.revisedExternalMarks ?? mark.externalMarks;
    const nextPractical = input.revisedPracticalMarks ?? mark.practicalMarks;

    const computed = computeMarkMetrics({
      internalMarks: nextInternal,
      externalMarks: nextExternal,
      practicalMarks: nextPractical,
      maxInternalMarks: subject.maxInternalMarks,
      maxExternalMarks: subject.maxExternalMarks,
      maxPracticalMarks: subject.maxPracticalMarks,
      passingPercentage: subject.passingPercentage,
      isAbsent: false,
    });

    mark.internalMarks = nextInternal;
    mark.externalMarks = nextExternal;
    mark.practicalMarks = nextPractical;
    mark.totalMarks = computed.totalMarks;
    mark.maxTotalMarks = computed.maxTotalMarks;
    mark.percentage = computed.percentage;
    mark.grade = computed.grade;
    mark.gradePoints = computed.gradePoints;
    mark.passed = computed.passed;
    mark.isAbsent = false;
    await mark.save();

    reqDoc.revisedInternalMarks = nextInternal;
    reqDoc.revisedExternalMarks = nextExternal;
    reqDoc.revisedPracticalMarks = nextPractical;
    reqDoc.revisedTotalMarks = computed.totalMarks;

    await recomputeStudentResultFromMarks(reqDoc.examinationId, reqDoc.studentId, actor.id);

    await ExamNotification.create({
      title: `Revaluation Completed: ${reqDoc.subjectCode}`,
      message: `Your ${reqDoc.requestType.toLowerCase()} request (${reqDoc.requestNumber}) has been approved. Revised total: ${computed.totalMarks}/${computed.maxTotalMarks}.`,
      category: 'RESULT',
      examinationId: reqDoc.examinationId,
      departmentId: reqDoc.departmentId,
      targetRoles: ['STUDENT'],
      createdBy: actor.id,
      createdByName: actor.displayName,
    });
  }

  await reqDoc.save();
  await recordExamAudit(actor, 'EXAM_REVALUATION_REVIEWED', `Updated revaluation ${reqDoc.requestNumber} to ${reqDoc.status}.`, String(reqDoc._id), reqDoc.requestNumber);
  return { _id: String(reqDoc._id), status: reqDoc.status, revisedTotalMarks: reqDoc.revisedTotalMarks };
}

export async function listNotifications(actor: Actor) {
  const roles: string[] = [];
  if (isExamAdmin(actor)) roles.push('EXAM_ADMIN');
  if (isHod(actor)) roles.push('HOD');
  if (isFaculty(actor)) roles.push('FACULTY');
  if (isStudent(actor)) roles.push('STUDENT');

  const filter: Record<string, unknown> = { deletedAt: null };
  if (!isExamAdmin(actor) && roles.length > 0) {
    filter.targetRoles = { $in: roles };
  }

  const rows = await ExamNotification.find(filter)
    .populate('departmentId', 'code name')
    .sort({ isPinned: -1, createdAt: -1 })
    .limit(50)
    .lean();

  return rows.map((row) => {
    const dept = row.departmentId as unknown as { _id?: Types.ObjectId; code?: string; name?: string } | null;
    return {
      _id: String(row._id),
      title: row.title,
      message: row.message,
      category: row.category,
      examinationId: row.examinationId ? String(row.examinationId) : null,
      targetRoles: row.targetRoles,
      departmentCode: dept?.code ?? 'ALL',
      semester: row.semester,
      isPinned: row.isPinned,
      createdByName: row.createdByName,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

export async function createNotification(
  actor: Actor,
  input: {
    title: string;
    message: string;
    category: 'UPCOMING_EXAM' | 'TIMETABLE' | 'ADMIT_CARD' | 'RESULT' | 'NOTICE';
    examinationId?: string | null;
    targetRoles: Array<'EXAM_ADMIN' | 'HOD' | 'FACULTY' | 'STUDENT'>;
    departmentId?: string | null;
    semester?: number | null;
    isPinned: boolean;
  },
) {
  if (!isExamAdmin(actor) && !isHod(actor)) {
    throw new ExamError(403, 'Only Examination Admin or HOD can publish examination notices.');
  }
  const created = await ExamNotification.create({
    title: input.title,
    message: input.message,
    category: input.category,
    examinationId: input.examinationId || null,
    targetRoles: input.targetRoles,
    departmentId: input.departmentId || null,
    semester: input.semester ?? null,
    isPinned: input.isPinned,
    createdBy: actor.id,
    createdByName: actor.displayName,
  });
  await recordExamAudit(actor, 'EXAM_NOTIFICATION_CREATED', `Published exam notice: ${created.title}.`, String(created._id));
  return { _id: String(created._id) };
}

export async function deleteNotification(actor: Actor, id: string) {
  if (!isExamAdmin(actor)) {
    throw new ExamError(403, 'Only Examination Admin can delete notices.');
  }
  const existing = await ExamNotification.findOne({ _id: id, deletedAt: null });
  if (!existing) throw new ExamError(404, 'Notification not found.');
  existing.deletedAt = new Date();
  existing.deletedBy = new Types.ObjectId(actor.id);
  await existing.save();
  return { deleted: true, _id: id };
}

/**
 * Purpose: Restore a previously archived exam notification (10s Undo support).
 * Inputs: Actor and notification id string.
 * Outputs: { restored: true, _id }.
 * Side Effects: Clears deletedAt/deletedBy on ExamNotification.
 */
export async function restoreNotification(actor: Actor, id: string) {
  if (!isExamAdmin(actor)) {
    throw new ExamError(403, 'Only Examination Admin can restore notices.');
  }
  const existing = await ExamNotification.findOne({ _id: id, deletedAt: { $ne: null } });
  if (!existing) throw new ExamError(404, 'Archived notification not found.');
  existing.deletedAt = null;
  existing.deletedBy = null;
  await existing.save();
  return { restored: true, _id: id };
}

export async function getExamAnalytics(actor: Actor, query: { examinationId?: string; departmentId?: string; semester?: number }) {
  if (!isExamAdmin(actor) && !isHod(actor)) {
    throw new ExamError(403, 'Only Examination Admin or HOD can access analytics and reports.');
  }

  const resultFilter: Record<string, unknown> = { deletedAt: null };
  const markFilter: Record<string, unknown> = { deletedAt: null };
  if (query.examinationId) {
    resultFilter.examinationId = query.examinationId;
    markFilter.examinationId = query.examinationId;
  }
  if (query.semester) {
    resultFilter.semester = query.semester;
    markFilter.semester = query.semester;
  }
  if (!isExamAdmin(actor) && isHod(actor)) {
    const depts = hodDepartmentIds(actor);
    resultFilter.departmentId = { $in: depts };
    markFilter.departmentId = { $in: depts };
  } else if (query.departmentId) {
    resultFilter.departmentId = query.departmentId;
    markFilter.departmentId = query.departmentId;
  }

  const [results, marks] = await Promise.all([
    ExamResult.find(resultFilter).populate('departmentId', 'code name').lean(),
    ExamMark.find(markFilter).populate('subjectId', 'subjectCode title').lean(),
  ]);

  const totalStudentsEvaluated = results.length;
  const passedStudents = results.filter((r) => r.resultStatus === 'PASS').length;
  const overallPassRate = totalStudentsEvaluated > 0 ? roundTwo((passedStudents / totalStudentsEvaluated) * 100) : 0;
  const averagePercentage = totalStudentsEvaluated > 0 ? roundTwo(results.reduce((s, r) => s + r.percentage, 0) / totalStudentsEvaluated) : 0;
  const averageSgpa = totalStudentsEvaluated > 0 ? roundTwo(results.reduce((s, r) => s + r.sgpa, 0) / totalStudentsEvaluated) : 0;

  const deptMap = new Map<string, { departmentCode: string; departmentName: string; total: number; passed: number; sumPercent: number }>();
  const semMap = new Map<number, { semester: number; total: number; passed: number; sumSgpa: number }>();

  for (const r of results) {
    const dept = r.departmentId as unknown as { code?: string; name?: string } | null;
    const deptCode = dept?.code ?? 'GEN';
    const deptEntry = deptMap.get(deptCode) ?? { departmentCode: deptCode, departmentName: dept?.name ?? deptCode, total: 0, passed: 0, sumPercent: 0 };
    deptEntry.total += 1;
    if (r.resultStatus === 'PASS') deptEntry.passed += 1;
    deptEntry.sumPercent += r.percentage;
    deptMap.set(deptCode, deptEntry);

    const semEntry = semMap.get(r.semester) ?? { semester: r.semester, total: 0, passed: 0, sumSgpa: 0 };
    semEntry.total += 1;
    if (r.resultStatus === 'PASS') semEntry.passed += 1;
    semEntry.sumSgpa += r.sgpa;
    semMap.set(r.semester, semEntry);
  }

  const subjectMap = new Map<string, { subjectCode: string; subjectTitle: string; appeared: number; passed: number; sumPercent: number }>();
  for (const m of marks) {
    const subj = m.subjectId as unknown as { subjectCode?: string; title?: string } | null;
    const code = subj?.subjectCode ?? 'SUB';
    const entry = subjectMap.get(code) ?? { subjectCode: code, subjectTitle: subj?.title ?? code, appeared: 0, passed: 0, sumPercent: 0 };
    entry.appeared += 1;
    if (m.passed) entry.passed += 1;
    entry.sumPercent += m.percentage;
    subjectMap.set(code, entry);
  }

  return {
    summary: {
      totalStudentsEvaluated,
      passedStudents,
      overallPassRate,
      averagePercentage,
      averageSgpa,
    },
    departmentPerformance: Array.from(deptMap.values()).map((d) => ({
      departmentCode: d.departmentCode,
      departmentName: d.departmentName,
      totalStudents: d.total,
      passedStudents: d.passed,
      passPercentage: roundTwo((d.passed / d.total) * 100),
      averagePercentage: roundTwo(d.sumPercent / d.total),
    })),
    semesterPerformance: Array.from(semMap.values())
      .sort((a, b) => a.semester - b.semester)
      .map((s) => ({
        semester: s.semester,
        totalStudents: s.total,
        passedStudents: s.passed,
        passPercentage: roundTwo((s.passed / s.total) * 100),
        averageSgpa: roundTwo(s.sumSgpa / s.total),
      })),
    subjectPerformance: Array.from(subjectMap.values()).map((s) => ({
      subjectCode: s.subjectCode,
      subjectTitle: s.subjectTitle,
      appeared: s.appeared,
      passed: s.passed,
      passPercentage: roundTwo((s.passed / s.appeared) * 100),
      averagePercentage: roundTwo(s.sumPercent / s.appeared),
    })),
    studentResults: results.map((r) => {
      const dept = r.departmentId as unknown as { code?: string } | null;
      return {
        rollNumber: r.rollNumber,
        studentName: r.studentName,
        departmentCode: dept?.code ?? '',
        semester: r.semester,
        academicYear: r.academicYear,
        totalObtained: r.totalObtained,
        totalMax: r.totalMax,
        percentage: r.percentage,
        sgpa: r.sgpa,
        cgpa: r.cgpa,
        resultStatus: r.resultStatus,
        isPublished: r.isPublished,
      };
    }),
  };
}

export async function exportResultsSpreadsheet(
  actor: Actor,
  query: { examinationId?: string; departmentId?: string; semester?: number; format: 'csv' | 'xls' },
) {
  const analytics = await getExamAnalytics(actor, query);
  const headers = ['Roll Number', 'Student Name', 'Department', 'Semester', 'Academic Year', 'Obtained', 'Maximum', 'Percentage', 'SGPA', 'CGPA', 'Status', 'Published'];
  const rows = analytics.studentResults.map((r) => [
    r.rollNumber,
    r.studentName,
    r.departmentCode,
    r.semester,
    r.academicYear,
    r.totalObtained,
    r.totalMax,
    `${r.percentage}%`,
    r.sgpa,
    r.cgpa,
    r.resultStatus,
    r.isPublished ? 'YES' : 'NO',
  ]);

  if (query.format === 'csv') {
    const csvLines = [headers.map(csvCell).join(','), ...rows.map((line) => line.map(csvCell).join(','))];
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: 'exam-results-report.csv',
      body: csvLines.join('\r\n'),
    };
  }

  const xmlRows = [
    `<Row>${headers.map((h) => `<Cell><Data ss:Type="String">${xmlEscape(h)}</Data></Cell>`).join('')}</Row>`,
    ...rows.map(
      (line) =>
        `<Row>${line
          .map((cell) => {
            const isNum = typeof cell === 'number';
            return `<Cell><Data ss:Type="${isNum ? 'Number' : 'String'}">${xmlEscape(cell)}</Data></Cell>`;
          })
          .join('')}</Row>`,
    ),
  ].join('');

  const workbook = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Exam Report">
  <Table>${xmlRows}</Table>
 </Worksheet>
</Workbook>`;

  return {
    contentType: 'application/vnd.ms-excel; charset=utf-8',
    filename: 'exam-results-report.xls',
    body: workbook,
  };
}
