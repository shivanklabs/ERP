import { Types } from 'mongoose';
import { Department } from '../../../../shared/academics-core/index.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import {
  CommBroadcast,
  type BroadcastCategory,
  type BroadcastPriority,
  type NoticeFormatMode,
} from '../../database/models/CommBroadcast.js';
import { resolveNoticeAudience, type ManualScopeOverride } from './audienceScopeService.js';
import { buildCircularRefNumber, formatSmartNotice } from './noticeFormalizer.js';
import { deriveActorScope } from './policy.js';
import { CommServiceError, hydrateActorContext } from './service.js';
import { emitToUsers } from './wsHub.js';

export const NOTICE_UNDO_WINDOW_MS = 15_000;

function makeCode(): string {
  return `NTC-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
}

/**
 * Purpose: Generate a live editable formal or informal circular preview without persisting anything to MongoDB.
 * Inputs: Authenticated Actor and { title, body, category, formatMode }.
 * Outputs: FormattedNoticePayload with preview reference number.
 * Side Effects: Read-only lookup of actor department name and annual sequence count.
 */
export async function previewNoticeFormat(
  actor: Actor,
  input: {
    title: string;
    body: string;
    category: BroadcastCategory;
    formatMode: NoticeFormatMode;
  },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const deptId = scope.hodDepartmentIds[0] ?? scope.facultyDepartmentIds[0] ?? ctx.assignments.find((a) => a.departmentId)?.departmentId ?? null;
  const dept = deptId ? await Department.findById(deptId).select('code name').lean() : null;
  const seq = dept ? (await CommBroadcast.countDocuments({ departmentId: dept._id })) + 1 : 1;
  const refNumber = input.formatMode === 'FORMAL'
    ? buildCircularRefNumber(dept?.code ?? (scope.isExamAdmin ? 'EXAM' : 'CAMPUS'), seq)
    : '';
  const designation = scope.isAdmin
    ? 'IT Cell Administrator'
    : scope.isPrincipal
      ? 'Principal'
      : scope.isDean
        ? 'Dean'
        : scope.isHod
          ? `Head of Department${dept?.code ? ` (${dept.code})` : ''}`
          : scope.isExamAdmin
            ? 'Controller of Examinations'
            : `Faculty${dept?.code ? ` (${dept.code})` : ''}`;

  return formatSmartNotice({
    title: input.title,
    rawBody: input.body,
    category: input.category,
    formatMode: input.formatMode,
    refNumber,
    issuedByName: ctx.displayName,
    issuedByDesignation: designation,
    departmentName: dept?.name ?? '',
  });
}

/**
 * Purpose: Create and publish (or route to PENDING_HOD) a Scope-Isolated Smart Notice using hard backend
 * audience intersection, sequential circular refNumber, live WebSocket emit, and async NotificationOutbox delivery.
 * Inputs: Authenticated Actor and validated smart notice payload.
 * Outputs: Created CommBroadcast summary DTO.
 * Side Effects: Writes CommBroadcast, AuditLog (college-wide/admin), NotificationOutbox jobs, and WS events.
 */
export async function createSmartNotice(
  actor: Actor,
  input: {
    title: string;
    body: string;
    editedFormattedBody?: string;
    category: BroadcastCategory;
    priority: BroadcastPriority;
    formatMode: NoticeFormatMode;
    includeParents?: boolean;
    manualOverride?: ManualScopeOverride;
    requestCommonPortalPush?: boolean;
    attachments?: Array<{
      fileId: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      kind: 'IMAGE' | 'PDF';
    }>;
  },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  if (scope.isStudent && !scope.isAdmin && !scope.isPrincipal && !scope.isDean && !scope.isHod && !scope.isFaculty && !scope.isExamAdmin) {
    throw new CommServiceError(403, 'Students cannot publish smart notices.');
  }

  const resolution = await resolveNoticeAudience(actor, {
    title: input.title,
    body: input.body,
    category: input.category,
    includeParents: input.includeParents,
    manualOverride: input.manualOverride,
  });

  const isLeaderOrCell = scope.isAdmin || scope.isPrincipal || scope.isDean || scope.isHod || scope.isExamAdmin;
  if (!isLeaderOrCell && !input.requestCommonPortalPush && resolution.recipientsCount === 0) {
    throw new CommServiceError(
      400,
      'No authorized recipients matched within your scope. Edit the audience manually or request HOD Common Portal approval.',
    );
  }

  const canDirectPublish =
    isLeaderOrCell ||
    (!input.requestCommonPortalPush && resolution.targetScope.resolvedUserIds.length > 0);

  const status = input.requestCommonPortalPush && !(scope.isAdmin || scope.isPrincipal || scope.isDean || scope.isHod)
    ? 'PENDING_HOD'
    : canDirectPublish
      ? 'APPROVED'
      : 'PENDING_HOD';

  const departmentIdStr =
    resolution.targetScope.departmentId ??
    scope.hodDepartmentIds[0] ??
    scope.facultyDepartmentIds[0] ??
    ctx.assignments.find((a) => a.departmentId)?.departmentId ??
    null;

  let deptDoc = departmentIdStr
    ? await Department.findById(departmentIdStr).select('_id code name').lean()
    : await Department.findOne({ deletedAt: null }).select('_id code name').lean();
  if (!deptDoc) {
    throw new CommServiceError(400, 'No active department found for this notice.');
  }

  const seq = (await CommBroadcast.countDocuments({ departmentId: deptDoc._id })) + 1;
  const refNumber = input.formatMode === 'FORMAL'
    ? buildCircularRefNumber(deptDoc.code || (scope.isExamAdmin ? 'EXAM' : 'GEN'), seq)
    : '';

  const designation = scope.isAdmin
    ? 'IT Cell Administrator'
    : scope.isPrincipal
      ? 'Principal'
      : scope.isDean
        ? 'Dean'
        : scope.isHod
          ? `Head of Department (${deptDoc.code})`
          : scope.isExamAdmin
            ? 'Controller of Examinations'
            : `Faculty (${deptDoc.code})`;

  const formatted = formatSmartNotice({
    title: input.title,
    rawBody: input.body,
    category: input.category,
    formatMode: input.formatMode,
    refNumber,
    issuedByName: ctx.displayName,
    issuedByDesignation: designation,
    departmentName: deptDoc.name,
  });

  const finalBody = input.editedFormattedBody?.trim() || formatted.body;
  const now = new Date();
  const undoWindowUntil = status === 'APPROVED' ? new Date(now.getTime() + NOTICE_UNDO_WINDOW_MS) : null;
  const isManual = Boolean(
    input.manualOverride &&
      (input.manualOverride.courseOfferingIds?.length ||
        input.manualOverride.studentUserIds?.length ||
        input.manualOverride.semester ||
        input.manualOverride.section),
  );

  const created = await CommBroadcast.create({
    broadcastCode: makeCode(),
    refNumber,
    formatMode: input.formatMode,
    title: input.title.trim(),
    body: finalBody.slice(0, 2500),
    formattedBody: {
      header: formatted.header,
      subject: formatted.subject,
      body: finalBody.slice(0, 4000),
      issuedByName: formatted.issuedByName,
      issuedByDesignation: formatted.issuedByDesignation,
      issuedAt: now,
    },
    category: input.category,
    priority: input.priority,
    status,
    departmentId: deptDoc._id,
    targetAudience: 'STUDENTS',
    targetScope: {
      scopeType: resolution.targetScope.scopeType,
      departmentId: deptDoc._id,
      programId: resolution.targetScope.programId ? new Types.ObjectId(resolution.targetScope.programId) : null,
      courseOfferingIds: resolution.targetScope.courseOfferingIds.map((id) => new Types.ObjectId(id)),
      section: resolution.targetScope.section,
      semester: resolution.targetScope.semester,
      resolvedUserIds: resolution.targetScope.resolvedUserIds.map((id) => new Types.ObjectId(id)),
      includeParents: resolution.targetScope.includeParents,
    },
    resolutionMeta: {
      mode: isManual ? 'MANUAL_EDITED' : 'AUTO_DETECTED',
      confidence: resolution.confidence,
      matchedSignals: resolution.matchedSignals,
      excludedOutOfScopeCount: resolution.excludedOutOfScopeCount,
    },
    attachments: input.attachments ?? [],
    createdById: new Types.ObjectId(ctx.id),
    createdByName: ctx.displayName,
    createdByRole: scope.isAdmin ? 'IT_CELL_ADMIN' : scope.isPrincipal ? 'PRINCIPAL' : scope.isHod ? 'HOD' : scope.isExamAdmin ? 'EXAM_ADMIN' : 'FACULTY',
    publishedAt: status === 'APPROVED' ? now : null,
    undoWindowUntil,
    externalDispatchStatus: status === 'APPROVED' ? 'QUEUED_PROVIDER' : 'NOT_REQUIRED',
  });

  if (scope.isAdmin || scope.isPrincipal || resolution.targetScope.scopeType === 'COLLEGE') {
    await AuditLog.create({
      action: 'SMART_NOTICE_CREATED',
      actorId: ctx.id,
      actorLabel: ctx.loginId,
      targetId: String(created._id),
      targetLabel: created.refNumber || created.broadcastCode,
      summary: `Issued ${input.formatMode} notice (${status}) to ${resolution.recipientsCount} recipient(s).`,
      metadata: { category: input.category, confidence: resolution.confidence, excludedOutOfScopeCount: resolution.excludedOutOfScopeCount },
    }).catch(() => undefined);
  }

  if (status === 'PENDING_HOD') {
    const hodUsers = await User.find({
      status: 'active',
      deletedAt: null,
      assignments: { $elemMatch: { departmentId: deptDoc._id, role: { $in: ['HOD', 'DEAN'] } } },
    })
      .select('_id')
      .limit(20)
      .lean();
    emitToUsers(
      hodUsers.map((u) => String(u._id)),
      {
        event: 'broadcast:pending',
        broadcastId: String(created._id),
        broadcastCode: created.broadcastCode,
        title: created.title,
        category: created.category,
        timestamp: now.toISOString(),
      },
    );
  } else {
    const targetIds = resolution.targetScope.resolvedUserIds;
    emitToUsers(targetIds, {
      event: 'broadcast:published',
      broadcastId: String(created._id),
      broadcastCode: created.broadcastCode,
      title: created.title,
      category: created.category,
      priority: created.priority,
      timestamp: now.toISOString(),
    });

    // Always async via NotificationOutbox (never blocking HTTP handler).
    if (targetIds.length > 0) {
      const recipients = await User.find({
        _id: { $in: targetIds.slice(0, 250).map((id) => new Types.ObjectId(id)) },
        status: 'active',
        deletedAt: null,
      })
        .select('displayName email')
        .lean();
      const portalUrl = `${resolveErpPublicUrl()}/student`;
      void Promise.allSettled(
        recipients
          .filter((r) => typeof r.email === 'string' && r.email.includes('@'))
          .map((r) =>
            enqueueNotificationOutbox({
              recipientName: r.displayName || 'Student',
              email: r.email as string,
              subject: `${created.refNumber ? `[${created.refNumber}] ` : ''}${created.title}`,
              message: `${formatted.renderedText}\n\nView online: ${portalUrl}`,
              preferredChannel: 'email',
              broadcastId: String(created._id),
              nextRunAt: undoWindowUntil ?? now,
            }),
          ),
      );
    }
  }

  return {
    id: String(created._id),
    broadcastCode: created.broadcastCode,
    refNumber: created.refNumber,
    formatMode: created.formatMode,
    status: created.status,
    undoWindowUntil: undoWindowUntil ? undoWindowUntil.toISOString() : null,
    recipientsCount: resolution.recipientsCount,
    parentsCount: resolution.parentsCount,
    confidence: resolution.confidence,
    excludedOutOfScopeCount: resolution.excludedOutOfScopeCount,
  };
}
