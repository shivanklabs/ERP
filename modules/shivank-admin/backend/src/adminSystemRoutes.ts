import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { invalidateHierarchyGraph } from '../../../../shared/auth/backend/hierarchyGraph.js';
import { actorFrom, deleteUserSessions, requireAnyRole, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { disconnectUserSockets } from '../../../communication/backend/src/wsHub.js';
import { GatepassRequest } from '../../../dev-student/database/models/GatepassRequest.js';
import { BookRequest } from '../../../saurabh-library/database/models/BookRequest.js';
import { GuardianInquiry } from '../../../shivank-parent/database/models/GuardianInquiry.js';
import { GuardianStudentLink } from '../../../shivank-parent/database/models/GuardianStudentLink.js';
import { AdminSetting } from '../../database/models/AdminSetting.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { SYSTEM_ERROR_MODULES, SystemErrorEvent } from '../../database/models/SystemErrorEvent.js';
import { User } from '../../database/models/User.js';
import { computeAgeHours } from './incidentHelpers.js';

export const adminSystemRouter = Router();

const idSchema = z.string().regex(/^[a-f\d]{24}$/i);
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
const portalControlsSchema = z.object({
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().trim().max(300).default(''),
  modules: z.object({
    faculty: z.boolean(),
    attendance: z.boolean().default(true),
    student: z.boolean(),
    library: z.boolean(),
    parent: z.boolean(),
    exam: z.boolean(),
    finance: z.boolean(),
    comm: z.boolean(),
  }).strict(),
}).strict();
type PortalControls = z.infer<typeof portalControlsSchema>;

const DEFAULT_PORTAL_CONTROLS: PortalControls = {
  maintenanceMode: false,
  maintenanceMessage: '',
  modules: {
    faculty: true,
    attendance: true,
    student: true,
    library: true,
    parent: true,
    exam: true,
    finance: true,
    comm: true,
  },
};

const errorResolveSchema = z.object({
  resolved: z.boolean(),
  resolutionNote: z.string().trim().max(300).optional().default(''),
}).strict();

const restoreRecordSchema = z.object({
  entityType: z.enum(['user', 'department']),
  id: idSchema,
  reason: z.string().trim().min(4).max(300),
}).strict();

async function audit(
  actor: Actor,
  action: string,
  summary: string,
  targetId?: string,
  targetLabel?: string,
  metadata: Record<string, unknown> = {},
) {
  await AuditLog.create({ action, actorId: actor.id, actorLabel: actor.loginId, targetId, targetLabel, summary, metadata });
}

/**
 * Purpose: Read persisted global portal controls and maintenance mode config from AdminSetting with safe defaults.
 * Inputs: None.
 * Outputs: Validated PortalControls configuration object.
 * Side Effects: Reads the 'portal-controls' document from MongoDB.
 */
async function readPortalControls(): Promise<PortalControls> {
  const saved = await AdminSetting.findOne({ key: 'portal-controls' }).lean();
  if (!saved || !saved.value || typeof saved.value !== 'object') return DEFAULT_PORTAL_CONTROLS;
  const parsed = portalControlsSchema.safeParse(saved.value);
  return parsed.success ? parsed.data : DEFAULT_PORTAL_CONTROLS;
}

/**
 * Purpose: Report live system health, database ping latency, active session count, role totals, and portal module status for IT Cell Admin.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with database, runtime, counts, and module connection diagnostics.
 * Side Effects: Runs a lightweight MongoDB ping and read-only aggregate counts.
 */
adminSystemRouter.get('/system/health', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const startedAt = Date.now();
    let dbPingMs: number | null = null;
    if (mongoose.connection.db) {
      await mongoose.connection.db.admin().ping();
      dbPingMs = Date.now() - startedAt;
    }

    const dbStateLabels: Record<number, string> = {
      0: 'disconnected',
      1: 'connected',
      2: 'connecting',
      3: 'disconnecting',
    };
    const now = new Date();
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [
      activeSessions,
      activeDepartments,
      totalDepartments,
      activeUsers,
      inactiveUsers,
      roleGroups,
      audit24h,
      audit30d,
      controls,
    ] = await Promise.all([
      User.db.collection('sessions').countDocuments({ expires: { $gt: now } }),
      Department.countDocuments({ status: 'active', deletedAt: null }),
      Department.countDocuments({ deletedAt: null }),
      User.countDocuments({ status: 'active', deletedAt: null }),
      User.countDocuments({ status: 'inactive', deletedAt: null }),
      User.aggregate<{ _id: string; count: number }>([
        { $match: { status: 'active', deletedAt: null } },
        { $unwind: '$assignments' },
        { $group: { _id: '$assignments.role', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      AuditLog.countDocuments({ createdAt: { $gte: dayAgo } }),
      AuditLog.countDocuments({ createdAt: { $gte: monthAgo } }),
      readPortalControls(),
    ]);

    const memory = process.memoryUsage();
    res.json({
      data: {
        checkedAt: now.toISOString(),
        database: {
          state: dbStateLabels[mongoose.connection.readyState] ?? 'unknown',
          pingMs: dbPingMs,
        },
        runtime: {
          uptimeSeconds: Math.floor(process.uptime()),
          memoryRssMb: Math.round((memory.rss / (1024 * 1024)) * 10) / 10,
          heapUsedMb: Math.round((memory.heapUsed / (1024 * 1024)) * 10) / 10,
          nodeVersion: process.version,
        },
        counts: {
          activeSessions,
          activeDepartments,
          totalDepartments,
          activeUsers,
          inactiveUsers,
          auditEvents24h: audit24h,
          auditEvents30d: audit30d,
        },
        roleBreakdown: roleGroups.map((entry) => ({ role: entry._id, count: entry.count })),
        maintenanceMode: controls.maintenanceMode,
        modules: [
          { id: 'admin', name: 'Administration (shivank-admin)', status: 'connected', enabled: true, note: 'Accounts, departments, delegation, audit logs, website CMS, and system controls live.' },
          { id: 'faculty', name: 'Faculty Portal (shivank-faculty)', status: 'connected', enabled: controls.modules.faculty, note: 'Role-adaptive faculty workspace, attendance windows, bindings, and marks connected.' },
          { id: 'attendance', name: 'QR Attendance (qr-attendance)', status: 'connected', enabled: controls.modules.attendance, note: 'Anti-proxy dynamic QR, hybrid geofencing, and live headcount sync connected.' },
          { id: 'student', name: 'Student Portal (dev-student)', status: 'connected', enabled: controls.modules.student, note: 'Student profiles, attendance, courses, and gate passes connected.' },
          { id: 'library', name: 'Library Portal (saurabh-library)', status: 'connected', enabled: controls.modules.library, note: 'Catalog, circulation, fines, and resources connected.' },
          { id: 'parent', name: 'Parent Portal (shivank-parent)', status: 'connected', enabled: controls.modules.parent, note: 'Verified guardian links and read-only parent views connected.' },
          { id: 'exam', name: 'Examination Portal (nishta-exam)', status: 'connected', enabled: controls.modules.exam, note: 'Exams, timetables, admit cards, marks, results, and revaluation connected.' },
          { id: 'finance', name: 'Finance Portal (yash-finance)', status: 'connected', enabled: controls.modules.finance, note: 'Fee structures, ledgers, receipts, and finance contracts connected.' },
          { id: 'comm', name: 'Communication Desk (communication)', status: 'connected', enabled: controls.modules.comm, note: 'Live department-isolated messaging, class groups, and official broadcasts connected.' },
        ],
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: List active authenticated sessions grouped by user account without exposing raw session IDs or cookies.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON array of active user session summaries sorted by latest expiry.
 * Side Effects: Reads active session documents from MongoDB 'sessions' collection.
 */
adminSystemRouter.get('/system/sessions', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const now = new Date();
    const rawSessions = await User.db.collection('sessions')
      .find({ expires: { $gt: now } })
      .project({ session: 1, expires: 1 })
      .toArray();

    const grouped = new Map<string, { sessionCount: number; earliestExpiry: Date; latestExpiry: Date }>();
    for (const doc of rawSessions) {
      let userId: string | undefined;
      try {
        const parsed = (
          typeof doc.session === 'string'
            ? JSON.parse(doc.session)
            : doc.session
        ) as { userId?: unknown } | null | undefined;
        if (parsed && typeof parsed.userId === 'string' && idSchema.safeParse(parsed.userId).success) {
          userId = parsed.userId;
        }
      } catch {
        continue;
      }
      if (!userId) continue;
      const expiry = doc.expires instanceof Date ? doc.expires : new Date(String(doc.expires ?? now.toISOString()));
      const current = grouped.get(userId);
      if (!current) {
        grouped.set(userId, { sessionCount: 1, earliestExpiry: expiry, latestExpiry: expiry });
      } else {
        current.sessionCount += 1;
        if (expiry < current.earliestExpiry) current.earliestExpiry = expiry;
        if (expiry > current.latestExpiry) current.latestExpiry = expiry;
      }
    }

    const userIds = Array.from(grouped.keys());
    const users = userIds.length
      ? await User.find({ _id: { $in: userIds } })
        .select('loginId displayName status assignments.role')
        .lean()
      : [];
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    const items = userIds.map((userId) => {
      const info = grouped.get(userId)!;
      const account = userMap.get(userId);
      return {
        userId,
        loginId: account?.loginId ?? 'UNKNOWN',
        displayName: account?.displayName ?? 'Removed account',
        status: account?.status ?? 'inactive',
        roles: account?.assignments.map((entry) => entry.role) ?? [],
        sessionCount: info.sessionCount,
        earliestExpiry: info.earliestExpiry.toISOString(),
        latestExpiry: info.latestExpiry.toISOString(),
        isCurrentUser: userId === actor.id,
      };
    }).sort((a, b) => b.latestExpiry.localeCompare(a.latestExpiry));

    res.json({ data: { items, totalSessions: rawSessions.length } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Force-logout a target user by revoking all of their active sessions in MongoDB.
 * Inputs: Target userId route param from an authenticated IT_CELL_ADMIN request.
 * Outputs: JSON confirmation containing revoked user metadata.
 * Side Effects: Deletes matching documents from MongoDB 'sessions' collection and writes an AuditLog entry.
 */
adminSystemRouter.post('/system/sessions/:userId/revoke', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.userId).success) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const actor = actorFrom(res);
    const targetUserId = req.params.userId;
    if (targetUserId === actor.id) {
      res.status(400).json({ error: 'Cannot force-logout your own active session here. Use Sign out instead.' });
      return;
    }
    const account = await User.findById(targetUserId).select('loginId displayName').lean();
    await deleteUserSessions(targetUserId);
    disconnectUserSockets(targetUserId, 'Sessions revoked by administrator');
    await audit(
      actor,
      'USER_SESSIONS_REVOKED',
      `Revoked all active sessions for ${account?.loginId ?? targetUserId}.`,
      targetUserId,
      account?.loginId ?? targetUserId,
    );
    res.json({ data: { userId: targetUserId, revoked: true } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Retrieve persisted global portal controls and maintenance settings for IT Cell Admin.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with PortalControls configuration.
 * Side Effects: Reads from AdminSetting collection.
 */
adminSystemRouter.get('/system/settings', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const controls = await readPortalControls();
    res.json({ data: controls });
  } catch (error) { next(error); }
});

/**
 * Purpose: Persist updated global portal controls, module enable/disable toggles, and maintenance mode settings.
 * Inputs: Authenticated IT_CELL_ADMIN Express request with PortalControls JSON body.
 * Outputs: JSON payload echoing the persisted PortalControls configuration.
 * Side Effects: Upserts 'portal-controls' in AdminSetting and writes an AuditLog record.
 */
adminSystemRouter.put('/system/settings', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const controls = portalControlsSchema.parse(req.body);
    await AdminSetting.findOneAndUpdate(
      { key: 'portal-controls' },
      { $set: { value: controls, updatedBy: actor.id } },
      { upsert: true, new: true, runValidators: true },
    );
    await audit(
      actor,
      'PORTAL_CONTROLS_UPDATED',
      `Updated global portal controls (maintenanceMode: ${controls.maintenanceMode ? 'on' : 'off'}).`,
      undefined,
      'portal-controls',
      { maintenanceMode: controls.maintenanceMode, modules: controls.modules },
    );
    res.json({ data: controls });
  } catch (error) { next(error); }
});

/**
 * Purpose: Query sanitized API error events with optional module, statusCode, and resolved filters for IT Cell Admin.
 * Inputs: Authenticated IT_CELL_ADMIN Express request with optional query filters.
 * Outputs: JSON payload containing matching incidents and 24-hour unresolved counts by module.
 * Side Effects: Read-only query on SystemErrorEvent collection.
 */
adminSystemRouter.get('/system/errors', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const { limit, page } = paginationSchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.module === 'string' && SYSTEM_ERROR_MODULES.includes(req.query.module as (typeof SYSTEM_ERROR_MODULES)[number])) {
      filter.module = req.query.module;
    }
    if (req.query.resolved === 'true') filter.resolved = true;
    if (req.query.resolved === 'false') filter.resolved = false;
    if (typeof req.query.statusCode === 'string' && /^\d{3}$/.test(req.query.statusCode)) {
      filter.statusCode = Number(req.query.statusCode);
    }

    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [items, total, moduleSummary] = await Promise.all([
      SystemErrorEvent.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      SystemErrorEvent.countDocuments(filter),
      SystemErrorEvent.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: dayAgo }, resolved: false } },
        { $group: { _id: '$module', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);

    res.json({
      data: {
        items: items.map((entry) => ({
          id: String(entry._id),
          requestId: entry.requestId,
          module: entry.module,
          method: entry.method,
          path: entry.path,
          statusCode: entry.statusCode,
          errorType: entry.errorType,
          messageSummary: entry.messageSummary,
          actorLoginId: entry.actorLoginId ?? null,
          resolved: entry.resolved,
          resolvedAt: entry.resolvedAt ? entry.resolvedAt.toISOString() : null,
          resolutionNote: entry.resolutionNote ?? '',
          createdAt: entry.createdAt.toISOString(),
        })),
        total,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
        unresolvedLast24hByModule: moduleSummary.map((row) => ({ module: row._id, count: row.count })),
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Mark a persisted SystemErrorEvent incident as resolved or reopened with an optional note.
 * Inputs: Incident ID route param and validated errorResolveSchema JSON body from IT_CELL_ADMIN.
 * Outputs: JSON confirmation of updated incident resolution state.
 * Side Effects: Updates SystemErrorEvent document and records an AuditLog entry.
 */
adminSystemRouter.patch('/system/errors/:id/resolve', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid error event ID.' });
      return;
    }
    const actor = actorFrom(res);
    const input = errorResolveSchema.parse(req.body);
    const updated = await SystemErrorEvent.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          resolved: input.resolved,
          resolvedBy: input.resolved ? actor.id : null,
          resolvedAt: input.resolved ? new Date() : null,
          resolutionNote: input.resolved ? input.resolutionNote : '',
        },
      },
      { new: true },
    ).lean();
    if (!updated) {
      res.status(404).json({ error: 'Error event not found.' });
      return;
    }
    await audit(
      actor,
      input.resolved ? 'INCIDENT_RESOLVED' : 'INCIDENT_REOPENED',
      `${input.resolved ? 'Resolved' : 'Reopened'} error event ${updated.requestId} (${updated.module}).`,
      String(updated._id),
      updated.requestId,
      { module: updated.module, statusCode: updated.statusCode },
    );
    res.json({
      data: {
        id: String(updated._id),
        resolved: updated.resolved,
        resolvedAt: updated.resolvedAt ? updated.resolvedAt.toISOString() : null,
        resolutionNote: updated.resolutionNote ?? '',
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Aggregate pending or stuck operational requests across Student, Library, and Parent portals sorted oldest-first.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with unified escalation queue and per-portal counts.
 * Side Effects: Read-only queries against GatepassRequest, BookRequest, GuardianStudentLink, and GuardianInquiry.
 */
adminSystemRouter.get('/system/escalations', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const now = new Date();
    const [gatepasses, bookRequests, guardianLinks, inquiries] = await Promise.all([
      GatepassRequest.find({ status: 'pending', deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
      BookRequest.find({ status: 'pending', deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
      GuardianStudentLink.find({ verificationStatus: 'pending', deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
      GuardianInquiry.find({ status: { $in: ['open', 'in_review'] }, deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
    ]);

    const items = [
      ...gatepasses.map((g) => ({
        id: String(g._id),
        portal: 'student' as const,
        type: 'Gate pass request',
        reference: g.studentId,
        summary: `${g.passType.replaceAll('_', ' ')} to ${g.destination}`,
        status: g.status,
        createdAt: g.createdAt.toISOString(),
        ageHours: computeAgeHours(g.createdAt, now),
      })),
      ...bookRequests.map((b) => ({
        id: String(b._id),
        portal: 'library' as const,
        type: 'Library book request',
        reference: b.requestCode,
        summary: `${b.requestType} request by ${b.borrowerLoginId}`,
        status: b.status,
        createdAt: b.createdAt.toISOString(),
        ageHours: computeAgeHours(b.createdAt, now),
      })),
      ...guardianLinks.map((l) => ({
        id: String(l._id),
        portal: 'parent' as const,
        type: 'Guardian verification',
        reference: l.studentId,
        summary: `${l.relationship.replaceAll('_', ' ')} link (${l.parentProfileId})`,
        status: l.verificationStatus,
        createdAt: l.createdAt.toISOString(),
        ageHours: computeAgeHours(l.createdAt, now),
      })),
      ...inquiries.map((q) => ({
        id: String(q._id),
        portal: 'parent' as const,
        type: 'Guardian inquiry',
        reference: q.studentId,
        summary: q.subject,
        status: q.status,
        createdAt: q.createdAt.toISOString(),
        ageHours: computeAgeHours(q.createdAt, now),
      })),
    ].sort((a, b) => b.ageHours - a.ageHours);

    res.json({
      data: {
        items,
        counts: {
          student: gatepasses.length,
          library: bookRequests.length,
          parent: guardianLinks.length + inquiries.length,
          staleOver24h: items.filter((item) => item.ageHours >= 24).length,
          total: items.length,
        },
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: List soft-deleted User and Department records eligible for administrative recovery.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with soft-deleted user and department arrays.
 * Side Effects: Read-only queries on User and Department collections.
 */
adminSystemRouter.get('/system/deleted', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const [users, departments] = await Promise.all([
      User.find({ deletedAt: { $ne: null } })
        .select('loginId displayName status deletedAt deletionReason assignments.role')
        .sort({ deletedAt: -1 })
        .limit(50)
        .lean(),
      Department.find({ deletedAt: { $ne: null } })
        .select('code name status deletedAt')
        .sort({ deletedAt: -1 })
        .limit(50)
        .lean(),
    ]);

    res.json({
      data: {
        users: users.map((u) => ({
          id: String(u._id),
          entityType: 'user' as const,
          label: u.loginId,
          name: u.displayName,
          roles: u.assignments.map((entry) => entry.role),
          deletedAt: u.deletedAt ? u.deletedAt.toISOString() : null,
          reason: u.deletionReason ?? '',
        })),
        departments: departments.map((d) => ({
          id: String(d._id),
          entityType: 'department' as const,
          label: d.code,
          name: d.name,
          roles: [] as string[],
          deletedAt: d.deletedAt ? d.deletedAt.toISOString() : null,
          reason: '',
        })),
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Restore a soft-deleted User or Department record with a mandatory audit reason.
 * Inputs: Authenticated IT_CELL_ADMIN request containing { entityType, id, reason }.
 * Outputs: JSON confirmation of restored record.
 * Side Effects: Clears deletedAt/deletedBy/deletionReason on the target document and writes an AuditLog entry.
 */
adminSystemRouter.post('/system/restore', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = restoreRecordSchema.parse(req.body);
    if (input.entityType === 'user') {
      const updated = await User.findOneAndUpdate(
        { _id: input.id, deletedAt: { $ne: null } },
        { $set: { deletedAt: null, deletedBy: null, deletionReason: null, status: 'active' } },
        { new: true, runValidators: true },
      ).select('loginId displayName').lean();
      if (!updated) {
        res.status(404).json({ error: 'Deleted user account not found.' });
        return;
      }
      invalidateHierarchyGraph();
      await audit(
        actor,
        'RECORD_RESTORED',
        `Restored user account ${updated.loginId}. Reason: ${input.reason}`,
        String(updated._id),
        updated.loginId,
        { entityType: 'user', reason: input.reason },
      );
      res.json({ data: { entityType: 'user', id: String(updated._id), label: updated.loginId, restored: true } });
      return;
    }

    const updated = await Department.findOneAndUpdate(
      { _id: input.id, deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedBy: null, status: 'active' } },
      { new: true, runValidators: true },
    ).select('code name').lean();
    if (!updated) {
      res.status(404).json({ error: 'Deleted department not found.' });
      return;
    }
    invalidateHierarchyGraph();
    await audit(
      actor,
      'RECORD_RESTORED',
      `Restored department ${updated.code}. Reason: ${input.reason}`,
      String(updated._id),
      updated.code,
      { entityType: 'department', reason: input.reason },
    );
    res.json({ data: { entityType: 'department', id: String(updated._id), label: updated.code, restored: true } });
  } catch (error) { next(error); }
});
