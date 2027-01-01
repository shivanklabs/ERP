import { Types } from 'mongoose';
import type { Router, Response } from 'express';
import { z } from 'zod';
import { StudentProfile } from '../../../shared/academics-core/index.js';
import { actorFrom } from '../../../shared/auth/backend/sessionAuth.js';
import { resolveErpPublicUrl } from '../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../shared/utils/notificationOutbox.js';
import { CommBroadcast } from '../../communication/database/models/CommBroadcast.js';
import { buildCircularRefNumber, formatSmartNotice } from '../../communication/backend/src/noticeFormalizer.js';
import { emitToUsers } from '../../communication/backend/src/wsHub.js';
import { GuardianStudentLink } from '../../shivank-parent/database/models/GuardianStudentLink.js';
import { ParentNotification } from '../../shivank-parent/database/models/ParentNotification.js';
import { Invoice } from '../database/models.js';

export type FeeNoticeFilter = {
  filterMode: 'OVERDUE' | 'DUE_WITHIN_DAYS' | 'ALL_PENDING';
  dueWithinDays?: number;
  departmentId?: string;
  semester?: number;
};

/**
 * Purpose: Pure pending-balance filter determining whether an invoice matches OVERDUE / DUE_WITHIN_DAYS / ALL_PENDING.
 */
export function matchPendingInvoiceFilter(
  dueDateIso: string,
  pendingPaise: number,
  filter: FeeNoticeFilter,
  now: Date = new Date(),
): boolean {
  if (pendingPaise <= 0) return false;
  const due = new Date(`${dueDateIso.slice(0, 10)}T23:59:59Z`);
  if (Number.isNaN(due.getTime())) return filter.filterMode === 'ALL_PENDING';
  if (filter.filterMode === 'OVERDUE') return due.getTime() < now.getTime();
  if (filter.filterMode === 'DUE_WITHIN_DAYS') {
    const days = Math.max(1, Math.min(90, filter.dueWithinDays ?? 7));
    const cutoff = now.getTime() + days * 86_400_000;
    return due.getTime() >= now.getTime() && due.getTime() <= cutoff;
  }
  return true;
}

async function resolveFeeNoticeTargets(filter: FeeNoticeFilter) {
  const query: Record<string, unknown> = { voidedAt: null };
  if (filter.semester) query.semester = filter.semester;

  const invoices = await Invoice.find(query)
    .select('invoiceNo studentId title semester dueDate grossPaise scholarshipPaise receipts.amountPaise receipts.reversedAt')
    .lean();

  const now = new Date();
  const matched = invoices
    .map((inv) => {
      const billed = Math.max(0, (inv.grossPaise ?? 0) - (inv.scholarshipPaise ?? 0));
      const paid = (inv.receipts ?? [])
        .filter((r) => !r.reversedAt)
        .reduce((sum, r) => sum + (r.amountPaise ?? 0), 0);
      const pendingPaise = Math.max(0, billed - paid);
      return { inv, pendingPaise };
    })
    .filter(({ inv, pendingPaise }) => matchPendingInvoiceFilter(inv.dueDate, pendingPaise, filter, now));

  const studentIds = Array.from(new Set(matched.map((m) => m.inv.studentId)));
  const profileFilter: Record<string, unknown> = { studentId: { $in: studentIds }, deletedAt: null };
  if (filter.departmentId && Types.ObjectId.isValid(filter.departmentId)) {
    profileFilter.departmentId = new Types.ObjectId(filter.departmentId);
  }

  const [profiles, guardianLinks] = await Promise.all([
    studentIds.length
      ? StudentProfile.find(profileFilter).select('studentId userId fullName rollNumber departmentId classId semester collegeEmail').lean()
      : Promise.resolve([]),
    studentIds.length
      ? GuardianStudentLink.find({ studentId: { $in: studentIds }, verificationStatus: 'verified', deletedAt: null })
          .select('studentId parentProfileId')
          .lean()
      : Promise.resolve([]),
  ]);

  const profileMap = new Map(profiles.map((p) => [p.studentId, p]));
  const parentCountByStudent = new Map<string, number>();
  const parentProfilesByStudent = new Map<string, string[]>();
  for (const l of guardianLinks) {
    parentCountByStudent.set(l.studentId, (parentCountByStudent.get(l.studentId) ?? 0) + 1);
    const list = parentProfilesByStudent.get(l.studentId) ?? [];
    if (l.parentProfileId) list.push(l.parentProfileId);
    parentProfilesByStudent.set(l.studentId, list);
  }

  const items = matched
    .filter((m) => profileMap.has(m.inv.studentId))
    .map(({ inv, pendingPaise }) => {
      const p = profileMap.get(inv.studentId)!;
      return {
        invoiceNo: inv.invoiceNo,
        studentId: inv.studentId,
        userId: p.userId ? String(p.userId) : '',
        studentName: p.fullName,
        rollNumber: p.rollNumber,
        classId: p.classId,
        semester: inv.semester,
        departmentId: String(p.departmentId),
        collegeEmail: p.collegeEmail ?? '',
        title: inv.title,
        dueDate: inv.dueDate,
        pendingRupees: Math.round(pendingPaise / 100),
        verifiedParentsCount: parentCountByStudent.get(inv.studentId) ?? 0,
        verifiedParentProfileIds: parentProfilesByStudent.get(inv.studentId) ?? [],
      };
    });

  return {
    items,
    totalPendingRupees: items.reduce((sum, i) => sum + i.pendingRupees, 0),
    studentsCount: new Set(items.map((i) => i.studentId)).size,
    parentsCount: items.reduce((sum, i) => sum + i.verifiedParentsCount, 0),
  };
}

const feeNoticeFilterSchema = z.object({
  filterMode: z.enum(['OVERDUE', 'DUE_WITHIN_DAYS', 'ALL_PENDING']).default('OVERDUE'),
  dueWithinDays: z.coerce.number().int().min(1).max(90).optional().default(7),
  departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  semester: z.coerce.number().int().min(1).max(12).optional(),
}).strict();

/**
 * Purpose: Register Finance Cell 1-Click Fee Due / Arrears Notice Studio endpoints on financeRouter.
 */
export function registerFeeNoticeStudio(
  router: Router,
  audit: (res: Response, action: string, target: string) => Promise<void>,
): void {
  router.post('/notices/preview', async (req, res) => {
    const filter = feeNoticeFilterSchema.parse(req.body ?? {});
    const data = await resolveFeeNoticeTargets(filter);
    res.json({ data });
  });

  router.post('/notices/send', async (req, res) => {
    const input = feeNoticeFilterSchema.extend({
      title: z.string().trim().min(2).max(160).default('Fee Payment Reminder'),
      messageTemplate: z.string().trim().min(5).max(2000).optional(),
      includeParents: z.boolean().default(true),
    }).strict().parse(req.body ?? {});

    const actor = actorFrom(res);
    const resolved = await resolveFeeNoticeTargets(input);
    if (resolved.items.length === 0) {
      res.status(400).json({ error: 'No pending invoices match the selected filter.' });
      return;
    }

    const firstDeptId = resolved.items[0].departmentId;
    const seq = (await CommBroadcast.countDocuments({ departmentId: firstDeptId })) + 1;
    const refNumber = buildCircularRefNumber('FIN', seq);
    const targetUserIds = Array.from(new Set(resolved.items.map((i) => i.userId).filter(Boolean)));
    const defaultMsg =
      input.messageTemplate?.trim() ||
      'Our records show a pending tuition/fee balance on your student account. Please clear the dues at the earliest to avoid late penalties.';

    const formatted = formatSmartNotice({
      title: input.title,
      rawBody: defaultMsg,
      category: 'FINE_ALERT',
      formatMode: 'FORMAL',
      refNumber,
      issuedByName: actor.displayName,
      issuedByDesignation: 'Accounts & Finance Cell',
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
      category: 'FINE_ALERT',
      priority: input.filterMode === 'OVERDUE' ? 'URGENT' : 'HIGH',
      status: 'APPROVED',
      departmentId: new Types.ObjectId(firstDeptId),
      targetAudience: 'STUDENTS',
      targetScope: {
        scopeType: 'FINANCE_CELL',
        departmentId: new Types.ObjectId(firstDeptId),
        resolvedUserIds: targetUserIds.map((id) => new Types.ObjectId(id)),
        includeParents: input.includeParents,
      },
      resolutionMeta: {
        mode: 'ERP_GENERATED',
        confidence: 'HIGH',
        matchedSignals: [`FINANCE_${input.filterMode}`],
        excludedOutOfScopeCount: 0,
      },
      createdById: new Types.ObjectId(actor.id),
      createdByName: actor.displayName,
      createdByRole: 'FINANCE_CELL',
      publishedAt: new Date(),
      externalDispatchStatus: 'QUEUED_PROVIDER',
    });

    emitToUsers(targetUserIds, {
      event: 'broadcast:published',
      broadcastId: String(bc._id),
      broadcastCode: bc.broadcastCode,
      title: bc.title,
      category: bc.category,
      priority: bc.priority,
      timestamp: new Date().toISOString(),
    });

    // Individualized NotificationOutbox reminders (zero sync SMTP/WhatsApp blocking).
    const portalUrl = `${resolveErpPublicUrl()}/finance`;
    await Promise.allSettled(
      resolved.items.slice(0, 250).map((item) => {
        if (!item.collegeEmail) return Promise.resolve();
        return enqueueNotificationOutbox({
          recipientName: item.studentName,
          email: item.collegeEmail,
          subject: `[${refNumber}] ${input.title} — ₹${item.pendingRupees.toLocaleString('en-IN')} Due`,
          message: `Hello ${item.studentName} (${item.rollNumber}),\n\n${defaultMsg}\n\nInvoice: ${item.invoiceNo}\nPending Amount: ₹${item.pendingRupees.toLocaleString('en-IN')}\nDue Date: ${item.dueDate}\n\nView details: ${portalUrl}`,
          preferredChannel: 'email',
        });
      }),
    );

    if (input.includeParents) {
      const parentDocs = resolved.items.slice(0, 250).flatMap((item) => {
        const title = `${input.title} (₹${item.pendingRupees.toLocaleString('en-IN')} pending)`.slice(0, 160);
        const message = `Invoice ${item.invoiceNo} due ${item.dueDate}. ${defaultMsg}`.slice(0, 800);
        const parentIds = item.verifiedParentProfileIds.length > 0 ? item.verifiedParentProfileIds : [null];
        return parentIds.map((parentProfileId) => ({
          studentId: item.studentId,
          parentProfileId,
          category: 'fee',
          tone: input.filterMode === 'OVERDUE' ? 'warning' : 'info',
          title,
          message,
        }));
      });
      await ParentNotification.insertMany(parentDocs.slice(0, 400)).catch(() => undefined);
    }

    await audit(res, 'FEE_NOTICE_SENT', refNumber);
    res.status(201).json({
      data: {
        broadcastId: String(bc._id),
        refNumber,
        studentsNotified: resolved.studentsCount,
        parentsNotified: input.includeParents ? resolved.parentsCount : 0,
        totalPendingRupees: resolved.totalPendingRupees,
      },
    });
  });
}
