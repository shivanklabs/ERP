import type { NextFunction, Request, Response } from 'express';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import {
  CommServiceError,
  createThread,
  getCommunicationMeta,
  getDirectory,
  getThreadDetail,
  listThreads,
  sendCommunicatorPing,
  sendMessage,
  updateThreadStatus,
} from './service.js';
import {
  communicatorPingBodySchema,
  createThreadBodySchema,
  directoryQuerySchema,
  listThreadsQuerySchema,
  sendMessageBodySchema,
  threadIdParamsSchema,
  updateStatusBodySchema,
} from './validators.js';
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
