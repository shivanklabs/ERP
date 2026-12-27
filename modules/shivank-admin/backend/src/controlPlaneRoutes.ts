import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, requireAnyRole } from '../../../../shared/auth/backend/sessionAuth.js';
import { AdminOverrideRequest } from '../../database/models/AdminOverrideRequest.js';
import { AdminSetting } from '../../database/models/AdminSetting.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import {
  buildPolicyZodSchema,
  ControlPlaneError,
  diffSnapshots,
  getAdminContract,
  getDefaultPolicyValues,
  invalidateControlPlanePolicyCache,
  listAdminContracts,
} from './controlPlaneRegistry.js';

export const controlPlaneRouter = Router();

const SETTING_PREFIX = 'control-plane:';

/**
 * Purpose: Convert a ControlPlaneError or LibraryError-like HTTP error into a clean JSON response.
 * Inputs: Unknown error, Express Response, Express NextFunction.
 * Outputs: Sends JSON error with matching HTTP status code or forwards to global handler.
 * Side Effects: Writes HTTP response on handled domain errors.
 */
function handleControlPlaneError(error: unknown, res: Parameters<Parameters<typeof controlPlaneRouter.get>[1]>[1], next: Parameters<Parameters<typeof controlPlaneRouter.get>[1]>[2]) {
  if (error instanceof ControlPlaneError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  if (error && typeof error === 'object' && 'statusCode' in error && typeof (error as { statusCode?: unknown }).statusCode === 'number') {
    const status = (error as { statusCode: number }).statusCode;
    const msg = error instanceof Error ? error.message : 'Request failed.';
    res.status(status).json({ error: msg });
    return;
  }
  next(error);
}

/**
 * Purpose: Return all registered module contracts, their declarative policy schemas, persisted values, and override actions.
 * Inputs: Authenticated IT_CELL_ADMIN session.
 * Outputs: JSON { data: { modules: [...] } }.
 * Side Effects: Read-only query on AdminSetting collection.
 */
controlPlaneRouter.get('/control-plane/registry', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const contracts = listAdminContracts();
    const keys = contracts.map((c) => `${SETTING_PREFIX}${c.moduleId}`);
    const savedDocs = keys.length
      ? await AdminSetting.find({ key: { $in: keys } }).select('key value updatedAt').lean()
      : [];
    const savedMap = new Map(savedDocs.map((d) => [d.key, d]));

    const modules = contracts.map((c) => {
      const defaults = getDefaultPolicyValues(c.policies);
      const saved = savedMap.get(`${SETTING_PREFIX}${c.moduleId}`);
      const mergedValues = {
        ...defaults,
        ...(saved?.value && typeof saved.value === 'object' ? (saved.value as Record<string, unknown>) : {}),
      };
      return {
        moduleId: c.moduleId,
        label: c.label,
        description: c.description ?? '',
        policies: c.policies,
        values: mergedValues,
        updatedAt: saved && 'updatedAt' in saved && saved.updatedAt ? new Date(saved.updatedAt as Date).toISOString() : null,
        overrides: Object.values(c.overrides).map((o) => ({
          key: o.key,
          label: o.label,
          description: o.description,
          danger: Boolean(o.danger),
        })),
      };
    });

    res.json({ data: { modules } });
  } catch (error) {
    handleControlPlaneError(error, res, next);
  }
});

/**
 * Purpose: Validate and update a module's Control Plane policies with optimistic concurrency (409) and AuditLog before/after diff.
 * Inputs: Path param moduleId, body { values, reason, expectedUpdatedAt? }.
 * Outputs: JSON { data: { moduleId, values, updatedAt } }.
 * Side Effects: Upserts AdminSetting('control-plane:<moduleId>') and writes AuditLog diff.
 */
controlPlaneRouter.put('/control-plane/policies/:moduleId', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const contract = getAdminContract(req.params.moduleId);
    if (!contract) {
      res.status(404).json({ error: `No Control Plane contract registered for module "${req.params.moduleId}".` });
      return;
    }

    const envelope = z.object({
      values: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3, 'Enter a reason (min 3 characters) for audit log.').max(300),
      expectedUpdatedAt: z.string().trim().optional().nullable(),
    }).strict().parse(req.body ?? {});

    const validatedValues = buildPolicyZodSchema(contract.policies).parse(envelope.values) as Record<string, unknown>;
    const settingKey = `${SETTING_PREFIX}${contract.moduleId}`;
    const existing = await AdminSetting.findOne({ key: settingKey }).select('value updatedAt').lean();

    if (envelope.expectedUpdatedAt && existing && 'updatedAt' in existing && existing.updatedAt) {
      const expectedMs = Date.parse(envelope.expectedUpdatedAt);
      const actualMs = new Date(existing.updatedAt as Date).getTime();
      if (!Number.isNaN(expectedMs) && expectedMs !== actualMs) {
        res.status(409).json({
          error: 'Policy settings were modified by someone else. Reload and try again.',
        });
        return;
      }
    }

    const beforeValues: Record<string, unknown> = {
      ...getDefaultPolicyValues(contract.policies),
      ...(existing?.value && typeof existing.value === 'object' ? (existing.value as Record<string, unknown>) : {}),
    };

    const updated = await AdminSetting.findOneAndUpdate(
      { key: settingKey },
      { $set: { value: validatedValues, updatedBy: actor.id } },
      { upsert: true, new: true, runValidators: true },
    ).lean();
    invalidateControlPlanePolicyCache(contract.moduleId);

    const diff = diffSnapshots(beforeValues, validatedValues);
    await AuditLog.create({
      action: 'CONTROL_PLANE_POLICY_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: contract.moduleId,
      targetLabel: contract.label,
      summary: `Updated ${contract.label} policies (${Object.keys(diff).length} field(s)). Reason: ${envelope.reason}`.slice(0, 240),
      metadata: { moduleId: contract.moduleId, reason: envelope.reason, diff },
    });

    res.json({
      data: {
        moduleId: contract.moduleId,
        values: validatedValues,
        updatedAt: updated && 'updatedAt' in updated && updated.updatedAt ? new Date(updated.updatedAt as Date).toISOString() : null,
      },
    });
  } catch (error) {
    handleControlPlaneError(error, res, next);
  }
});

/**
 * Purpose: Submit an Emergency Override Request from authorized staff/HOD/Dean/Principal/Admin for IT_CELL_ADMIN execution.
 * Inputs: Body { moduleId, actionKey, targetId, reason, payload?, expectedUpdatedAt? }.
 * Outputs: 201 JSON { data: { id, status: 'pending' } }.
 * Side Effects: Inserts AdminOverrideRequest and writes AuditLog.
 */
controlPlaneRouter.post(
  '/override-requests',
  requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'STAFF'),
  async (req, res, next) => {
    try {
      const actor = actorFrom(res);
      const input = z.object({
        moduleId: z.string().trim().min(1).max(48),
        actionKey: z.string().trim().min(1).max(64),
        targetId: z.string().trim().min(1).max(120),
        reason: z.string().trim().min(3, 'Enter a clear reason for this override request.').max(300),
        payload: z.record(z.string(), z.unknown()).optional().default({}),
        expectedUpdatedAt: z.string().trim().optional().nullable(),
      }).strict().parse(req.body ?? {});

      const contract = getAdminContract(input.moduleId);
      if (!contract || !contract.overrides[input.actionKey]) {
        res.status(400).json({ error: `Unknown override action "${input.moduleId}.${input.actionKey}".` });
        return;
      }

      const created = await AdminOverrideRequest.create({
        moduleId: contract.moduleId,
        actionKey: input.actionKey,
        targetId: input.targetId,
        payload: input.payload,
        expectedUpdatedAt: input.expectedUpdatedAt ?? null,
        reason: input.reason,
        status: 'pending',
        requestedByUserId: actor.id,
        requestedByLoginId: actor.loginId,
        requestedByName: actor.displayName,
      });

      await AuditLog.create({
        action: 'OVERRIDE_REQUEST_CREATED',
        actorId: actor.id,
        actorLabel: actor.loginId,
        targetId: String(created._id),
        targetLabel: `${contract.moduleId}.${input.actionKey}`,
        summary: `Requested ${contract.label} override "${input.actionKey}" on ${input.targetId}.`.slice(0, 240),
        metadata: { moduleId: contract.moduleId, actionKey: input.actionKey, targetId: input.targetId, reason: input.reason },
      });

      res.status(201).json({ data: { id: String(created._id), status: 'pending' } });
    } catch (error) {
      handleControlPlaneError(error, res, next);
    }
  },
);

/**
 * Purpose: List Emergency Override Requests for IT_CELL_ADMIN review and execution.
 * Inputs: Optional query param status ('pending' | 'executed' | 'rejected').
 * Outputs: JSON { data: { items: [...] } }.
 * Side Effects: Read-only query on AdminOverrideRequest.
 */
controlPlaneRouter.get('/override-requests', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const statusFilter = typeof req.query.status === 'string' && ['pending', 'executed', 'rejected'].includes(req.query.status)
      ? req.query.status
      : null;
    const filter = statusFilter ? { status: statusFilter } : {};
    const items = await AdminOverrideRequest.find(filter)
      .select('_id moduleId actionKey targetId reason status requestedByName requestedByLoginId executedByLoginId executedAt expectedUpdatedAt beforeSnapshot afterSnapshot createdAt')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({
      data: {
        items: items.map((r) => ({
          id: String(r._id),
          moduleId: r.moduleId,
          actionKey: r.actionKey,
          targetId: r.targetId,
          reason: r.reason,
          status: r.status,
          requestedByName: r.requestedByName,
          requestedByLoginId: r.requestedByLoginId,
          executedByLoginId: r.executedByLoginId ?? '',
          executedAt: r.executedAt ? new Date(r.executedAt).toISOString() : null,
          expectedUpdatedAt: r.expectedUpdatedAt ?? null,
          beforeSnapshot: r.beforeSnapshot ?? null,
          afterSnapshot: r.afterSnapshot ?? null,
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
        })),
      },
    });
  } catch (error) {
    handleControlPlaneError(error, res, next);
  }
});

/**
 * Purpose: Execute a pending Emergency Override Request via the registered module service handler.
 * Inputs: Path param id and body { reason, decision?: 'execute' | 'reject' }.
 * Outputs: JSON { data: { id, status, diff } } or 409 Conflict when stale.
 * Side Effects: Invokes module service override handler, updates AdminOverrideRequest, writes before/after diff to AuditLog.
 */
controlPlaneRouter.patch('/override-requests/:id/execute', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      res.status(400).json({ error: 'Invalid override request ID.' });
      return;
    }
    const input = z.object({
      reason: z.string().trim().min(3, 'Enter an execution reason (min 3 characters).').max(300),
      decision: z.enum(['execute', 'reject']).optional().default('execute'),
    }).strict().parse(req.body ?? {});

    const actor = actorFrom(res);
    const requestDoc = await AdminOverrideRequest.findById(req.params.id);
    if (!requestDoc) { res.status(404).json({ error: 'Override request not found.' }); return; }
    if (requestDoc.status !== 'pending') {
      res.status(409).json({ error: `Override request is already ${requestDoc.status}.` });
      return;
    }

    if (input.decision === 'reject') {
      requestDoc.status = 'rejected';
      requestDoc.executedByLoginId = actor.loginId;
      requestDoc.executedAt = new Date();
      requestDoc.errorMessage = input.reason;
      await requestDoc.save();
      await AuditLog.create({
        action: 'OVERRIDE_REQUEST_REJECTED',
        actorId: actor.id,
        actorLabel: actor.loginId,
        targetId: String(requestDoc._id),
        targetLabel: `${requestDoc.moduleId}.${requestDoc.actionKey}`,
        summary: `Rejected override request ${requestDoc.moduleId}.${requestDoc.actionKey}. Reason: ${input.reason}`.slice(0, 240),
        metadata: { moduleId: requestDoc.moduleId, actionKey: requestDoc.actionKey, reason: input.reason },
      });
      res.json({ data: { id: String(requestDoc._id), status: 'rejected' } });
      return;
    }

    const contract = getAdminContract(requestDoc.moduleId);
    const action = contract?.overrides[requestDoc.actionKey];
    if (!contract || !action) {
      res.status(400).json({ error: `Handler "${requestDoc.moduleId}.${requestDoc.actionKey}" is not registered.` });
      return;
    }

    const result = await action.handler({
      actor,
      targetId: requestDoc.targetId,
      payload: (requestDoc.payload ?? {}) as Record<string, unknown>,
      reason: input.reason,
      expectedUpdatedAt: requestDoc.expectedUpdatedAt,
    });

    const diff = diffSnapshots(result.before, result.after);
    requestDoc.status = 'executed';
    requestDoc.executedByLoginId = actor.loginId;
    requestDoc.executedAt = new Date();
    requestDoc.beforeSnapshot = result.before;
    requestDoc.afterSnapshot = result.after;
    await requestDoc.save();

    await AuditLog.create({
      action: 'CONTROL_PLANE_OVERRIDE_EXECUTED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: requestDoc.targetId,
      targetLabel: result.targetLabel ?? requestDoc.targetId,
      summary: (result.summary ?? `Executed ${contract.moduleId}.${action.key}. Reason: ${input.reason}`).slice(0, 240),
      metadata: {
        requestId: String(requestDoc._id),
        moduleId: contract.moduleId,
        actionKey: action.key,
        reason: input.reason,
        diff,
      },
    });

    res.json({ data: { id: String(requestDoc._id), status: 'executed', diff } });
  } catch (error) {
    handleControlPlaneError(error, res, next);
  }
});
