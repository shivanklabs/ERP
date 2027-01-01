import { Types } from 'mongoose';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { sessionOpt, withTransaction } from '../../../../shared/db/withTransaction.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { CommBroadcast } from '../../../communication/database/models/CommBroadcast.js';
import { buildCircularRefNumber, formatSmartNotice } from '../../../communication/backend/src/noticeFormalizer.js';
import { emitToUsers } from '../../../communication/backend/src/wsHub.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { GuardianStudentLink } from '../../../shivank-parent/database/models/GuardianStudentLink.js';
import { ParentNotification } from '../../../shivank-parent/database/models/ParentNotification.js';
import { AdmitCard } from '../../database/models/AdmitCard.js';
import { Examination } from '../../database/models/Examination.js';
import { ExamRegistration } from '../../database/models/ExamRegistration.js';
import { ExamSeatingPlan } from '../../database/models/ExamSeatingPlan.js';
import { ExamTimetable } from '../../database/models/ExamTimetable.js';
import { ExamError } from './examHelpers.js';
import {
  generateSeatingAllocations,
  type SeatingAllocationItem,
  type SeatingRoomInput,
  type SeatingStudentInput,
} from './examSeatingMath.js';

export {
  generateSeatingAllocations,
  type SeatingAllocationItem,
  type SeatingRoomInput,
  type SeatingStudentInput,
};

function assertExamPublisher(actor: Actor): void {
  const allowed = actor.assignments.some((a) =>
    ['EXAM_ADMIN', 'IT_CELL_ADMIN', 'PRINCIPAL'].includes(a.role),
  );
  if (!allowed) {
    throw new ExamError(403, 'Only Examination Cell, Principal, or IT Cell Admin can publish official exam notices.');
  }
}

async function resolveRegisteredRecipients(examinationId: string) {
  const regs = await ExamRegistration.find({
    examinationId,
    registrationStatus: 'REGISTERED',
    deletedAt: null,
  })
    .select('studentId rollNumber studentName departmentId')
    .lean();
  const studentIds = regs.map((r) => r.studentId);
  const profiles = studentIds.length
    ? await StudentProfile.find({ studentId: { $in: studentIds }, deletedAt: null })
        .select('studentId userId')
        .lean()
    : [];
  const userIds = profiles.map((p) => (p.userId ? String(p.userId) : '')).filter(Boolean);
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds }, status: 'active', deletedAt: null })
        .select('_id displayName email')
        .lean()
    : [];
  return { regs, studentIds, userIds: users.map((u) => String(u._id)), users };
}

/**
 * Purpose: Set Examination.expectedResultDate and optionally publish a formal EXAM_NOTICE circular to registered students + parents.
 */
export async function announceExpectedResultDate(
  actor: Actor,
  examinationId: string,
  input: { expectedResultDate: string; note?: string; publishNotice?: boolean },
) {
  assertExamPublisher(actor);
  const parsedDate = new Date(input.expectedResultDate);
  if (Number.isNaN(parsedDate.getTime())) throw new ExamError(400, 'Invalid expectedResultDate.');

  const exam = await Examination.findOneAndUpdate(
    { _id: examinationId, deletedAt: null },
    {
      $set: {
        expectedResultDate: parsedDate,
        resultAnnouncementNote: (input.note ?? '').trim(),
      },
    },
    { new: true, runValidators: true },
  );
  if (!exam) throw new ExamError(404, 'Examination not found.');

  let broadcastId: string | null = null;
  let notifiedCount = 0;

  if (input.publishNotice) {
    const { studentIds, userIds, users } = await resolveRegisteredRecipients(String(exam._id));
    const dateStr = parsedDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const deptId = exam.departmentId ?? (await User.findById(actor.id).select('assignments.departmentId').lean())?.assignments?.[0]?.departmentId;
    if (!deptId) throw new ExamError(400, 'Examination is missing departmentId.');

    const seq = (await CommBroadcast.countDocuments({ departmentId: deptId })) + 1;
    const refNumber = buildCircularRefNumber('EXAM', seq);
    const rawBody = [
      `The expected result declaration date for ${exam.title} (${exam.examCode}, Semester ${exam.semester}) is ${dateStr}.`,
      input.note?.trim() || 'Students and guardians will be notified immediately once results are officially published.',
    ].join('\n\n');

    const formatted = formatSmartNotice({
      title: `Expected Result Date — ${exam.title}`,
      rawBody,
      category: 'EXAM_NOTICE',
      formatMode: 'FORMAL',
      refNumber,
      issuedByName: actor.displayName,
      issuedByDesignation: 'Controller of Examinations',
    });

    const bc = await CommBroadcast.create({
      broadcastCode: `NTC-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`,
      refNumber,
      formatMode: 'FORMAL',
      title: formatted.subject,
      body: formatted.body,
      formattedBody: {
        header: formatted.header,
        subject: formatted.subject,
        body: formatted.body,
        issuedByName: formatted.issuedByName,
        issuedByDesignation: formatted.issuedByDesignation,
        issuedAt: new Date(),
      },
      category: 'EXAM_NOTICE',
      priority: 'HIGH',
      status: 'APPROVED',
      departmentId: deptId,
      targetAudience: 'STUDENTS',
      targetScope: {
        scopeType: 'EXAM_CELL',
        departmentId: deptId,
        resolvedUserIds: userIds.map((id) => new Types.ObjectId(id)),
        includeParents: true,
      },
      resolutionMeta: {
        mode: 'ERP_GENERATED',
        confidence: 'HIGH',
        matchedSignals: ['EXAM_EXPECTED_RESULT_DATE'],
        excludedOutOfScopeCount: 0,
      },
      createdById: new Types.ObjectId(actor.id),
      createdByName: actor.displayName,
      createdByRole: 'EXAM_ADMIN',
      publishedAt: new Date(),
      externalDispatchStatus: 'QUEUED_PROVIDER',
    });
    broadcastId = String(bc._id);

    emitToUsers(userIds, {
      event: 'broadcast:published',
      broadcastId,
      broadcastCode: bc.broadcastCode,
      title: bc.title,
      category: bc.category,
      priority: bc.priority,
      timestamp: new Date().toISOString(),
    });

    const portalUrl = `${resolveErpPublicUrl()}/exam`;
    await Promise.allSettled(
      users
        .filter((u) => typeof u.email === 'string' && u.email.includes('@'))
        .slice(0, 250)
        .map((u) =>
          enqueueNotificationOutbox({
            recipientName: u.displayName || 'Student',
            email: u.email as string,
            subject: `[${refNumber}] ${formatted.subject}`,
            message: `${formatted.renderedText}\n\nCheck Exam Portal: ${portalUrl}`,
            preferredChannel: 'email',
          }),
        ),
    );
    notifiedCount = users.length;

    // Also post parent notification records for verified guardians.
    if (studentIds.length > 0) {
      const links = await GuardianStudentLink.find({
        studentId: { $in: studentIds },
        verificationStatus: 'verified',
        deletedAt: null,
      })
        .select('parentProfileId studentId')
        .lean();
      if (links.length > 0) {
        await ParentNotification.insertMany(
          links.slice(0, 300).map((l) => ({
            studentId: l.studentId,
            parentProfileId: l.parentProfileId ?? null,
            category: 'exam',
            tone: 'info',
            title: formatted.subject.slice(0, 160),
            message: `Expected result date: ${dateStr}. ${input.note?.trim() || ''}`.trim().slice(0, 800),
          })),
        ).catch(() => undefined);
      }
    }
  }

  return {
    examinationId: String(exam._id),
    expectedResultDate: parsedDate.toISOString(),
    broadcastId,
    notifiedCount,
  };
}

/**
 * Purpose: Build an editable formal Datesheet circular preview straight from ExamTimetable rows.
 */
export async function buildDatesheetDraft(actor: Actor, examinationId: string) {
  assertExamPublisher(actor);
  const exam = await Examination.findOne({ _id: examinationId, deletedAt: null }).lean();
  if (!exam) throw new ExamError(404, 'Examination not found.');
  const rows = await ExamTimetable.find({ examinationId: exam._id, deletedAt: null })
    .sort({ examDate: 1, startTime: 1 })
    .lean();
  if (rows.length === 0) throw new ExamError(400, 'No timetable slots found for this examination yet.');

  const lines = rows.map((r) => {
    const dt = new Date(r.examDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    return `• ${dt} | ${r.startTime}–${r.endTime} | ${r.subjectCode} — ${r.subjectTitle} | Room ${r.roomNumber}`;
  });
  const deptId = exam.departmentId ?? rows[0].departmentId;
  const seq = (await CommBroadcast.countDocuments({ departmentId: deptId })) + 1;
  const refNumber = buildCircularRefNumber('EXAM', seq);
  const formatted = formatSmartNotice({
    title: `Official Datesheet — ${exam.title} (Sem ${exam.semester})`,
    rawBody: lines.join('\n'),
    category: 'DATESHEET',
    formatMode: 'FORMAL',
    refNumber,
    issuedByName: actor.displayName,
    issuedByDesignation: 'Controller of Examinations',
  });
  const { userIds } = await resolveRegisteredRecipients(String(exam._id));
  return { examinationId: String(exam._id), refNumber, recipientsCount: userIds.length, formatted, rowsCount: rows.length };
}

/**
 * Purpose: Publish a formal DATESHEET CommBroadcast to exact registered students + Outbox.
 */
export async function publishDatesheetCircular(
  actor: Actor,
  examinationId: string,
  editedBody?: string,
) {
  const draft = await buildDatesheetDraft(actor, examinationId);
  const exam = await Examination.findById(examinationId).select('departmentId').lean();
  const { userIds, users } = await resolveRegisteredRecipients(examinationId);
  const deptId = exam?.departmentId ?? (await ExamTimetable.findOne({ examinationId }).select('departmentId').lean())?.departmentId;
  if (!deptId) throw new ExamError(400, 'Department ID missing for datesheet.');

  const finalBody = editedBody?.trim() || draft.formatted.body;
  const bc = await CommBroadcast.create({
    broadcastCode: `NTC-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`,
    refNumber: draft.refNumber,
    formatMode: 'FORMAL',
    title: draft.formatted.subject,
    body: finalBody.slice(0, 2500),
    formattedBody: {
      header: draft.formatted.header,
      subject: draft.formatted.subject,
      body: finalBody.slice(0, 4000),
      issuedByName: draft.formatted.issuedByName,
      issuedByDesignation: draft.formatted.issuedByDesignation,
      issuedAt: new Date(),
    },
    category: 'DATESHEET',
    priority: 'HIGH',
    status: 'APPROVED',
    departmentId: deptId,
    targetAudience: 'STUDENTS',
    targetScope: {
      scopeType: 'EXAM_CELL',
      departmentId: deptId,
      resolvedUserIds: userIds.map((id) => new Types.ObjectId(id)),
      includeParents: true,
    },
    resolutionMeta: {
      mode: 'ERP_GENERATED',
      confidence: 'HIGH',
      matchedSignals: ['EXAM_DATESHEET_GENERATOR'],
      excludedOutOfScopeCount: 0,
    },
    createdById: new Types.ObjectId(actor.id),
    createdByName: actor.displayName,
    createdByRole: 'EXAM_ADMIN',
    publishedAt: new Date(),
    externalDispatchStatus: 'QUEUED_PROVIDER',
  });

  emitToUsers(userIds, {
    event: 'broadcast:published',
    broadcastId: String(bc._id),
    broadcastCode: bc.broadcastCode,
    title: bc.title,
    category: bc.category,
    priority: bc.priority,
    timestamp: new Date().toISOString(),
  });

  const portalUrl = `${resolveErpPublicUrl()}/exam`;
  await Promise.allSettled(
    users
      .filter((u) => typeof u.email === 'string' && u.email.includes('@'))
      .slice(0, 250)
      .map((u) =>
        enqueueNotificationOutbox({
          recipientName: u.displayName || 'Student',
          email: u.email as string,
          subject: `[${draft.refNumber}] ${bc.title}`,
          message: `${finalBody}\n\nExam Portal: ${portalUrl}`,
          preferredChannel: 'email',
        }),
      ),
  );

  return { broadcastId: String(bc._id), refNumber: draft.refNumber, recipientsCount: userIds.length };
}

/**
 * Purpose: Generate a DRAFT bench-wise ExamSeatingPlan using registered students and room capacities.
 */
export async function generateSeatingPlanDraft(
  actor: Actor,
  input: {
    examinationId: string;
    timetableSlotId?: string;
    examDate: string;
    shift?: 'MORNING' | 'AFTERNOON' | 'EVENING';
    interleaveBySubject?: boolean;
    rooms: SeatingRoomInput[];
  },
) {
  assertExamPublisher(actor);
  const exam = await Examination.findOne({ _id: input.examinationId, deletedAt: null }).lean();
  if (!exam) throw new ExamError(404, 'Examination not found.');

  const slot = input.timetableSlotId
    ? await ExamTimetable.findOne({ _id: input.timetableSlotId, deletedAt: null }).select('subjectCode examDate').lean()
    : null;

  const { regs } = await resolveRegisteredRecipients(String(exam._id));
  if (regs.length === 0) throw new ExamError(400, 'No registered students found for this examination.');

  const allocations = generateSeatingAllocations({
    students: regs.map((r) => ({
      studentId: r.studentId,
      rollNo: r.rollNumber,
      courseCode: slot?.subjectCode ?? exam.examCode,
    })),
    rooms: input.rooms,
    interleaveBySubject: input.interleaveBySubject ?? true,
  });

  const plan = await ExamSeatingPlan.create({
    examinationId: exam._id,
    timetableSlotId: input.timetableSlotId ? new Types.ObjectId(input.timetableSlotId) : null,
    examDate: slot?.examDate ?? new Date(input.examDate),
    shift: input.shift ?? 'MORNING',
    interleaveBySubject: input.interleaveBySubject ?? true,
    rooms: input.rooms,
    allocations,
    status: 'DRAFT',
    createdBy: new Types.ObjectId(actor.id),
  });

  return plan.toObject();
}

/**
 * Purpose: Atomically publish a DRAFT ExamSeatingPlan inside withTransaction, sync room/seat labels into
 * each student's AdmitCard, and enqueue personalized seat alerts via NotificationOutbox.
 */
export async function publishSeatingPlan(actor: Actor, seatingPlanId: string) {
  assertExamPublisher(actor);
  const now = new Date();

  const plan = await withTransaction(async (txSession) => {
    const sOpt = sessionOpt(txSession);
    const updated = await ExamSeatingPlan.findOneAndUpdate(
      { _id: seatingPlanId, status: 'DRAFT', deletedAt: null },
      { $set: { status: 'PUBLISHED', publishedAt: now } },
      { new: true, ...sOpt },
    ).lean();
    if (!updated) return null;

    // Update each student's AdmitCard entries with roomNumber & seatLabel.
    for (const alloc of updated.allocations) {
      await AdmitCard.updateOne(
        { examinationId: updated.examinationId, studentId: alloc.studentId, deletedAt: null },
        {
          $set: {
            'entries.$[].roomNumber': alloc.roomNumber,
            'entries.$[].seatLabel': alloc.seatLabel,
          },
        },
        sOpt,
      );
    }
    return updated;
  });

  if (!plan) throw new ExamError(409, 'Seating plan not found or already published.');

  // Personalized seat alerts enqueued via async NotificationOutbox.
  const studentIds = plan.allocations.map((a) => a.studentId);
  const profiles = await StudentProfile.find({ studentId: { $in: studentIds }, deletedAt: null })
    .select('studentId userId fullName collegeEmail')
    .lean();
  const profileMap = new Map(profiles.map((p) => [p.studentId, p]));
  const dateLabel = new Date(plan.examDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  await Promise.allSettled(
    plan.allocations.slice(0, 300).map((alloc) => {
      const p = profileMap.get(alloc.studentId);
      if (!p?.collegeEmail) return Promise.resolve();
      return enqueueNotificationOutbox({
        recipientName: p.fullName || alloc.studentId,
        email: p.collegeEmail,
        subject: `Exam Seat Allocated — ${alloc.courseCode} (${dateLabel})`,
        message: `Hello ${p.fullName || alloc.studentId},\n\nYour seat for ${alloc.courseCode} on ${dateLabel} (${plan.shift}) is:\n${alloc.seatLabel}\n\nPlease arrive 20 minutes early with your Admit Card.`,
        preferredChannel: 'email',
      });
    }),
  );

  return {
    id: String(plan._id),
    status: plan.status,
    allocatedCount: plan.allocations.length,
    publishedAt: now.toISOString(),
  };
}

/**
 * Purpose: Soft-delete a DRAFT exam seating plan (blocks PUBLISHED seating plans with 400).
 * Inputs: Actor and seatingPlanId string.
 * Outputs: { deleted: true, id }.
 * Side Effects: Sets deletedAt on ExamSeatingPlan.
 */
export async function deleteDraftSeatingPlan(actor: Actor, id: string) {
  assertExamPublisher(actor);
  const plan = await ExamSeatingPlan.findOne({ _id: id, deletedAt: null });
  if (!plan) throw new ExamError(404, 'Seating plan not found.');
  if (plan.status === 'PUBLISHED') {
    throw new ExamError(400, 'Published seating plans cannot be deleted. Create a revised notice instead.');
  }
  plan.deletedAt = new Date();
  await plan.save();
  return { deleted: true, id: String(plan._id) };
}

/**
 * Purpose: Restore a previously archived draft exam seating plan (10s Undo support).
 * Inputs: Actor and seatingPlanId string.
 * Outputs: { restored: true, id }.
 * Side Effects: Clears deletedAt on ExamSeatingPlan.
 */
export async function restoreSeatingPlan(actor: Actor, id: string) {
  assertExamPublisher(actor);
  const plan = await ExamSeatingPlan.findOne({ _id: id, deletedAt: { $ne: null } });
  if (!plan) throw new ExamError(404, 'Archived seating plan not found.');
  plan.deletedAt = null;
  await plan.save();
  return { restored: true, id: String(plan._id) };
}
