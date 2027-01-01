import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import { BROADCAST_CATEGORIES, BROADCAST_PRIORITIES, NOTICE_FORMAT_MODES } from '../../database/models/CommBroadcast.js';
import { resolveNoticeAudience } from './audienceScopeService.js';
import { createSmartNotice, previewNoticeFormat } from './smartNoticeService.js';
import {
  CommServiceError,
  createThread,
  getCommunicationMeta,
  getDirectory,
  getThreadDetail,
  listThreads,
  recallThreadMessage,
  sendCommunicatorPing,
  sendMessage,
  updateThreadStatus,
} from './service.js';
import {
  communicatorPingBodySchema,
  createBroadcastBodySchema,
  createGroupBodySchema,
  createThreadBodySchema,
  directoryQuerySchema,
  groupJoinRequestBodySchema,
  groupJoinRequestParamsSchema,
  listBroadcastsQuerySchema,
  listGroupsQuerySchema,
  listThreadsQuerySchema,
  reviewBroadcastBodySchema,
  reviewGroupJoinRequestBodySchema,
  sendGroupMessageBodySchema,
  sendMessageBodySchema,
  threadIdParamsSchema,
  updateStatusBodySchema,
} from './validators.js';
import {
  acknowledgeBroadcast,
  createBroadcast,
  createGroup,
  getGroupDetail,
  listBroadcasts,
  listGroups,
  recallBroadcast,
  recallGroupMessage,
  requestJoinGroup,
  reviewBroadcast,
  reviewGroupJoinRequest,
  undoBroadcast,
  sendGroupMessage,
} from './groupsBroadcastService.js';
import { getWsStats } from './wsHub.js';

/**
 * Purpose: Translate service/validation errors into clean HTTP JSON responses without exposing stack traces.
 * Inputs: Unknown error, Express Response, NextFunction.
 * Outputs: Sends exact HTTP error response or delegates unexpected errors to global middleware.
 * Side Effects: Writes HTTP response.
 */
function handleError(error: unknown, res: Response, next: NextFunction): void {
  if (error instanceof CommServiceError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  next(error);
}

/**
 * Purpose: Return communication scope metadata, allowed targets, and active departments catalog for the actor.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: 200 JSON containing actor scope, departments, and WebSocket connection diagnostics.
 * Side Effects: None.
 */
export async function handleGetMeta(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const meta = await getCommunicationMeta(actorFrom(res));
    res.json({ data: { ...meta, ws: getWsStats() } });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Return paginated communication threads isolated to the actor's authorized scope.
 * Inputs: Express Request with query filters, Response, NextFunction.
 * Outputs: 200 JSON with items, total, page, limit, and summary counts.
 * Side Effects: None.
 */
export async function handleListThreads(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const query = listThreadsQuerySchema.parse(req.query);
    const result = await listThreads(actorFrom(res), query);
    res.json({ data: result });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Create a new department-isolated communication thread or formal request.
 * Inputs: Express Request with validated body, Response, NextFunction.
 * Outputs: 201 JSON with created thread ID and code.
 * Side Effects: Persists thread/message and broadcasts live WS event to recipients.
 */
export async function handleCreateThread(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = createThreadBodySchema.parse(req.body);
    const created = await createThread(actorFrom(res), body);
    res.status(201).json({ data: created });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Fetch thread details and chronological message history for an authorized actor.
 * Inputs: Express Request with thread ID param, Response, NextFunction.
 * Outputs: 200 JSON with thread metadata and messages.
 * Side Effects: May record IT_CELL_ADMIN inspection audit log.
 */
export async function handleGetThreadDetail(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const detail = await getThreadDetail(actorFrom(res), id);
    res.json({ data: detail });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Post a new live message into an authorized communication thread.
 * Inputs: Express Request with thread ID param and message body, Response, NextFunction.
 * Outputs: 201 JSON with created message DTO.
 * Side Effects: Persists message and pushes WS update to thread participants.
 */
export async function handleSendMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const { body } = sendMessageBodySchema.parse(req.body);
    const message = await sendMessage(actorFrom(res), id, body);
    res.status(201).json({ data: message });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Update the workflow status of an issue or formal request (HOD/Dean/Cell/Principal/Admin).
 * Inputs: Express Request with thread ID param and status/note body, Response, NextFunction.
 * Outputs: 200 JSON with updated status metadata.
 * Side Effects: Updates thread status, logs audit event, and pushes WS status update.
 */
export async function handleUpdateStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const { status, note } = updateStatusBodySchema.parse(req.body);
    const updated = await updateThreadStatus(actorFrom(res), id, status, note);
    res.json({ data: updated });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Return the role- and department-scoped directory of contacts eligible for direct messaging.
 * Inputs: Express Request with optional search/departmentId/role query params, Response, NextFunction.
 * Outputs: 200 JSON with contact list.
 * Side Effects: None.
 */
export async function handleGetDirectory(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const query = directoryQuerySchema.parse(req.query);
    const contacts = await getDirectory(actorFrom(res), query);
    res.json({ data: contacts });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Dispatch an instant live WebSocket summon/discussion ping to a colleague or leadership member.
 * Inputs: Express Request with validated ping body, Response, NextFunction.
 * Outputs: 200 JSON with delivery status and recipient online indicator.
 * Side Effects: Emits WS event and logs audit record for urgent pings.
 */
export async function handleSendCommunicatorPing(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = communicatorPingBodySchema.parse(req.body);
    const result = await sendCommunicatorPing(actorFrom(res), body);
    res.json({ data: result });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Return official class/batch groups visible to the actor.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: 200 JSON array of group summaries.
 * Side Effects: None.
 */
export async function handleListGroups(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const query = listGroupsQuerySchema.parse(req.query);
    const groups = await listGroups(actorFrom(res), query);
    res.json({ data: groups });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Create an official class/batch group (e.g. BCA Sem 1) replacing informal WhatsApp groups.
 * Inputs: Express Request with validated group body, Response, NextFunction.
 * Outputs: 201 JSON with created group ID and code.
 * Side Effects: Inserts CommGroup, emits WS group:created.
 */
export async function handleCreateGroup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = createGroupBodySchema.parse(req.body);
    const created = await createGroup(actorFrom(res), body);
    res.status(201).json({ data: created });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Fetch an official class group's details and messages.
 * Inputs: Express Request with group ID param, Response, NextFunction.
 * Outputs: 200 JSON with group metadata and message list.
 * Side Effects: None.
 */
export async function handleGetGroupDetail(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const detail = await getGroupDetail(actorFrom(res), id);
    res.json({ data: detail });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Post a real-time message into an official class group.
 * Inputs: Express Request with group ID param and message body, Response, NextFunction.
 * Outputs: 201 JSON with created group message DTO.
 * Side Effects: Persists message and pushes WS group:message.
 */
export async function handleSendGroupMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const body = sendGroupMessageBodySchema.parse(req.body);
    const msg = await sendGroupMessage(actorFrom(res), id, body);
    res.status(201).json({ data: msg });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: List official notices/datesheets visible to the actor (students only see HOD-approved notices).
 * Inputs: Express Request with optional query filters, Response, NextFunction.
 * Outputs: 200 JSON array of broadcast notices.
 * Side Effects: None.
 */
export async function handleListBroadcasts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const query = listBroadcastsQuerySchema.parse(req.query);
    const items = await listBroadcasts(actorFrom(res), query);
    res.json({ data: items });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Submit an official notice/datesheet/low-attendance/fine alert (auto-published for HOD/Dean/Principal/Admin).
 * Inputs: Express Request with validated broadcast body, Response, NextFunction.
 * Outputs: 201 JSON with broadcast ID and approval status.
 * Side Effects: Persists CommBroadcast and pushes live WS notification.
 */
export async function handleCreateBroadcast(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = createBroadcastBodySchema.parse(req.body);
    const created = await createBroadcast(actorFrom(res), body);
    res.status(201).json({ data: created });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Approve or reject a pending official notice/datesheet (HOD/Dean/Principal/Admin only).
 * Inputs: Express Request with broadcast ID param and review body, Response, NextFunction.
 * Outputs: 200 JSON with updated approval status.
 * Side Effects: Updates CommBroadcast, logs AuditLog, pushes WS broadcast:published on approval.
 */
export async function handleReviewBroadcast(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const body = reviewBroadcastBodySchema.parse(req.body);
    const updated = await reviewBroadcast(actorFrom(res), id, body);
    res.json({ data: updated });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Submit a join request for a department faculty group to be approved by HOD/Admin.
 * Inputs: Express Request with group ID param and optional note, Response, NextFunction.
 * Outputs: 200 JSON with join request status.
 * Side Effects: Appends join request to CommGroup, logs audit event, notifies HOD via WebSocket.
 */
export async function handleRequestJoinGroup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const body = groupJoinRequestBodySchema.parse(req.body ?? {});
    const result = await requestJoinGroup(actorFrom(res), id, body.note);
    res.json({ data: result });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Approve or reject a pending group join request (HOD/Dean/Principal/Admin/Group Admin).
 * Inputs: Express Request with group ID + userId params and decision body, Response, NextFunction.
 * Outputs: 200 JSON with updated membership status.
 * Side Effects: Updates CommGroup.memberIds and joinRequests, logs audit event.
 */
export async function handleReviewGroupJoinRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id, userId } = groupJoinRequestParamsSchema.parse(req.params);
    const body = reviewGroupJoinRequestBodySchema.parse(req.body);
    const result = await reviewGroupJoinRequest(actorFrom(res), id, userId, body.decision);
    res.json({ data: result });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Record a student/faculty acknowledgement on an approved broadcast notice.
 * Inputs: Express Request with broadcast ID param, Response, NextFunction.
 * Outputs: 200 JSON with updated acknowledgedCount.
 * Side Effects: Updates CommBroadcast.acknowledgedByIds.
 */
export async function handleAcknowledgeBroadcast(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const result = await acknowledgeBroadcast(actorFrom(res), id);
    res.json({ data: result });
  } catch (error) {
    handleError(error, res, next);
  }
}

const manualOverrideSchema = z.object({
  courseOfferingIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(50).optional(),
  semester: z.coerce.number().int().min(1).max(12).nullable().optional(),
  section: z.string().trim().max(8).optional(),
  studentUserIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(300).optional(),
  includeParents: z.boolean().optional(),
}).strict();

const resolveAudienceBodySchema = z.object({
  title: z.string().trim().max(160).optional().default(''),
  body: z.string().trim().min(1).max(2500),
  category: z.enum(BROADCAST_CATEGORIES).optional(),
  includeParents: z.boolean().optional(),
  manualOverride: manualOverrideSchema.optional(),
}).strict();

const previewFormatBodySchema = z.object({
  title: z.string().trim().max(160).default(''),
  body: z.string().trim().min(1).max(2500),
  category: z.enum(BROADCAST_CATEGORIES).default('GENERAL_NOTICE'),
  formatMode: z.enum(NOTICE_FORMAT_MODES).default('FORMAL'),
}).strict();

const attachmentSchema = z.object({
  fileId: z.string().trim().min(1).max(120),
  filename: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().min(3).max(100),
  sizeBytes: z.coerce.number().int().min(1).max(10_000_000),
  kind: z.enum(['IMAGE', 'PDF']),
}).strict();

const createSmartNoticeBodySchema = z.object({
  title: z.string().trim().min(2).max(160),
  body: z.string().trim().min(3).max(2500),
  editedFormattedBody: z.string().trim().max(4000).optional(),
  category: z.enum(BROADCAST_CATEGORIES).default('GENERAL_NOTICE'),
  priority: z.enum(BROADCAST_PRIORITIES).default('NORMAL'),
  formatMode: z.enum(NOTICE_FORMAT_MODES).default('FORMAL'),
  includeParents: z.boolean().optional(),
  manualOverride: manualOverrideSchema.optional(),
  requestCommonPortalPush: z.boolean().optional().default(false),
  attachments: z.array(attachmentSchema).max(5).optional(),
}).strict();

/**
 * Purpose: Deterministically resolve the scope-isolated target audience from text signals or manual selection.
 * Inputs: Express Request with { title, body, category, includeParents, manualOverride }.
 * Outputs: 200 JSON with confidence, counts, sampleRecipients, out-of-scope block summary, and selectableManualOptions.
 * Side Effects: Read-only queries against shared/academics-core.
 */
export async function handleResolveNoticeAudience(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = resolveAudienceBodySchema.parse(req.body ?? {});
    const data = await resolveNoticeAudience(actorFrom(res), input);
    res.json({ data });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Generate a live editable formal or informal circular preview.
 * Inputs: Express Request with { title, body, category, formatMode }.
 * Outputs: 200 JSON FormattedNoticePayload.
 * Side Effects: Read-only department/sequence lookup.
 */
export async function handlePreviewNoticeFormat(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = previewFormatBodySchema.parse(req.body ?? {});
    const data = await previewNoticeFormat(actorFrom(res), input);
    res.json({ data });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Publish (or route to PENDING_HOD) a Scope-Isolated Smart Notice via CommBroadcast + NotificationOutbox.
 * Inputs: Express Request with validated Smart Notice payload.
 * Outputs: 201 JSON created notice summary.
 * Side Effects: Persists CommBroadcast, optional AuditLog, WS emit, and async NotificationOutbox jobs.
 */
export async function handleCreateSmartNotice(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const input = createSmartNoticeBodySchema.parse(req.body ?? {});
    const data = await createSmartNotice(actorFrom(res), input);
    res.status(201).json({ data });
  } catch (error) {
    handleError(error, res, next);
  }
}

const recallBroadcastBodySchema = z.object({
  reason: z.string().trim().max(300).optional().default(''),
}).strict();

const messageIdParamsSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid thread or group ID.'),
  messageId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid message ID.'),
});

/**
 * Purpose: Undo a newly published notice within its 15-second grace window and cancel queued outbox deliveries.
 * Inputs: Express Request with :id broadcast param.
 * Outputs: 200 JSON { data: { id, status, cancelledOutboxCount, draft } }.
 * Side Effects: Calls undoBroadcast.
 */
export async function handleUndoBroadcast(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const data = await undoBroadcast(actorFrom(res), id);
    res.json({ data });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Withdraw/recall a published notice after the 15s window (hides from Student/Parent feeds & blocks attachment downloads).
 * Inputs: Express Request with :id broadcast param and optional { reason }.
 * Outputs: 200 JSON { data: { id, status, recalledAt, cancelledOutboxCount } }.
 * Side Effects: Calls recallBroadcast.
 */
export async function handleRecallBroadcast(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = threadIdParamsSchema.parse(req.params);
    const body = recallBroadcastBodySchema.parse(req.body ?? {});
    const data = await recallBroadcast(actorFrom(res), id, body.reason);
    res.json({ data });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Soft-delete/withdraw a thread message while keeping thread order intact.
 * Inputs: Express Request with :id and :messageId params.
 * Outputs: 200 JSON { data: { id, withdrawn: true } }.
 * Side Effects: Calls recallThreadMessage.
 */
export async function handleRecallThreadMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id, messageId } = messageIdParamsSchema.parse(req.params);
    const data = await recallThreadMessage(actorFrom(res), id, messageId);
    res.json({ data });
  } catch (error) {
    handleError(error, res, next);
  }
}

/**
 * Purpose: Soft-delete/withdraw a group message while keeping group history intact.
 * Inputs: Express Request with :id and :messageId params.
 * Outputs: 200 JSON { data: { id, withdrawn: true } }.
 * Side Effects: Calls recallGroupMessage.
 */
export async function handleRecallGroupMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id, messageId } = messageIdParamsSchema.parse(req.params);
    const data = await recallGroupMessage(actorFrom(res), id, messageId);
    res.json({ data });
  } catch (error) {
    handleError(error, res, next);
  }
}
