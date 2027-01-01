import { Types } from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { DepartmentLibrarian } from '../../../saurabh-library/database/models/DepartmentLibrarian.js';
import { FinanceAccess } from '../../../yash-finance/database/models.js';
import {
  CommThread,
  type CommCategory,
  type CommPriority,
  type CommStatus,
  type CommTargetCell,
  type CommThreadType,
} from '../../database/models/CommThread.js';
import { CommMessage } from '../../database/models/CommMessage.js';
import {
  canAccessThread,
  canCreateThread,
  canUpdateThreadStatus,
  deriveActorScope,
  type CommActorContext,
  type ThreadAccessSubject,
} from './policy.js';
import { emitToUsers } from './wsHub.js';

export class CommServiceError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

/**
 * Purpose: Convert a Mongoose ObjectId or unknown value safely into a string or null.
 * Inputs: Optional ObjectId/string value.
 * Outputs: String ID or null.
 * Side Effects: None.
 */
function toId(value: unknown): string | null {
  if (!value) return null;
  return String(value);
}

/**
 * Purpose: Build a unique human-readable institutional thread code (COMM-YYYY-XXXXXX).
 * Inputs: None.
 * Outputs: Thread code string.
 * Side Effects: None.
 */
function generateThreadCode(): string {
  const year = new Date().getFullYear();
  const suffix = Math.floor(100000 + Math.random() * 900000);
  return `COMM-${year}-${suffix}`;
}

/**
 * Purpose: Hydrate an authenticated Actor with FinanceAccess and DepartmentLibrarian flags.
 * Inputs: Actor from sessionAuth middleware.
 * Outputs: CommActorContext used by RBAC policy checks.
 * Side Effects: Reads FinanceAccess and DepartmentLibrarian collections.
 */
export async function hydrateActorContext(actor: Actor): Promise<CommActorContext> {
  const [financeRecord, librarianRecords] = await Promise.all([
    FinanceAccess.exists({ userId: actor.id, enabled: true }),
    DepartmentLibrarian.find({ userId: actor.id, status: 'active', deletedAt: null })
      .select('departmentId')
      .lean(),
  ]);

  return {
    id: actor.id,
    loginId: actor.loginId,
    displayName: actor.displayName,
    assignments: actor.assignments.map((entry) => ({
      role: entry.role,
      departmentId: entry.departmentId,
      classId: entry.classId,
      permissions: entry.permissions,
    })),
    isFinanceStaff: Boolean(financeRecord),
    isLibrarian: librarianRecords.length > 0,
    librarianDepartmentIds: librarianRecords
      .map((entry) => (entry.departmentId ? String(entry.departmentId) : ''))
      .filter(Boolean),
  };
}

/**
 * Purpose: Project a Mongoose CommThread document into the pure ThreadAccessSubject shape for policy checks.
 * Inputs: Lean CommThread document.
 * Outputs: ThreadAccessSubject.
 * Side Effects: None.
 */
function toAccessSubject(thread: {
  type: CommThreadType;
  category: CommCategory;
  status: CommStatus;
  originDepartmentId?: unknown;
  targetDepartmentId?: unknown;
  targetCell: CommTargetCell;
  createdById: unknown;
  participantIds?: unknown[];
}): ThreadAccessSubject {
  return {
    type: thread.type,
    category: thread.category,
    status: thread.status,
    originDepartmentId: toId(thread.originDepartmentId),
    targetDepartmentId: toId(thread.targetDepartmentId),
    targetCell: thread.targetCell,
    createdById: String(thread.createdById),
    participantIds: (thread.participantIds ?? []).map((id) => String(id)),
  };
}

/**
 * Purpose: Record sensitive cross-department communication actions and IT_CELL_ADMIN inspections in AuditLog.
 * Inputs: CommActorContext, action code, target ID/label, and concise summary.
 * Outputs: Promise<void>.
 * Side Effects: Inserts an AuditLog record; swallows non-critical logging failures without leaking data.
 */
async function writeAudit(
  actor: CommActorContext,
  action: string,
  targetId: string,
  targetLabel: string,
  summary: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  try {
    await AuditLog.create({
      action: action.slice(0, 64),
      actorId: new Types.ObjectId(actor.id),
      actorLabel: actor.loginId.slice(0, 40),
      targetId: targetId.slice(0, 80),
      targetLabel: targetLabel.slice(0, 80),
      summary: summary.slice(0, 240),
      metadata,
    });
  } catch {
    // Non-blocking audit persistence failure should not break message delivery.
  }
}

/**
 * Purpose: Resolve MongoDB query filter matching only threads visible to the authenticated actor.
 * Inputs: CommActorContext and optional UI filter parameters.
 * Outputs: MongoDB filter object for CommThread.find.
 * Side Effects: None.
 */
function buildVisibilityFilter(
  actor: CommActorContext,
  filters: {
    status?: CommStatus;
    type?: CommThreadType;
    targetCell?: CommTargetCell;
    channel?: 'STUDENT' | 'STAFF' | 'CELL';
    departmentId?: string;
    search?: string;
  },
): Record<string, unknown> {
  const scope = deriveActorScope(actor);
  const query: Record<string, unknown> = { deletedAt: null };

  if (filters.status) query.status = filters.status;
  if (filters.type) query.type = filters.type;
  if (filters.targetCell) query.targetCell = filters.targetCell;
  if (filters.channel === 'STUDENT') {
    query.createdByRole = 'STUDENT';
  } else if (filters.channel === 'STAFF') {
    query.createdByRole = { $ne: 'STUDENT' };
  } else if (filters.channel === 'CELL' && !filters.targetCell) {
    query.targetCell = { $in: ['EXAM_CELL', 'FINANCE_CELL', 'LIBRARY'] };
  }
  if (filters.departmentId) {
    const deptOid = new Types.ObjectId(filters.departmentId);
    query.$and = [{ $or: [{ originDepartmentId: deptOid }, { targetDepartmentId: deptOid }] }];
  }
  if (filters.search) {
    const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    const existingAnd = Array.isArray(query.$and) ? query.$and : [];
    query.$and = [
      ...existingAnd,
      {
        $or: [
          { subject: regex },
          { threadCode: regex },
          { lastMessagePreview: regex },
          { createdByName: regex },
          { 'participants.loginId': regex },
          { 'participants.displayName': regex },
        ],
      },
    ];
  }

  // IT Cell Admin and Principal can oversee official institutional threads.
  if (scope.isAdmin || scope.isPrincipal) {
    return query;
  }

  const actorOid = new Types.ObjectId(actor.id);
  const orClauses: Array<Record<string, unknown>> = [
    { createdById: actorOid },
    { participantIds: actorOid },
  ];

  if (scope.isHod && scope.hodDepartmentIds.length > 0) {
    const deptOids = scope.hodDepartmentIds.map((id) => new Types.ObjectId(id));
    orClauses.push({ originDepartmentId: { $in: deptOids } }, { targetDepartmentId: { $in: deptOids } });
  }

  if (scope.isDean) {
    if (scope.isInstitutionalDean) {
      orClauses.push(
        { targetCell: { $in: ['DEAN', 'EXAM_CELL', 'FINANCE_CELL', 'LIBRARY'] } },
      );
    } else if (scope.deanDepartmentIds.length > 0) {
      const deptOids = scope.deanDepartmentIds.map((id) => new Types.ObjectId(id));
      orClauses.push(
        { originDepartmentId: { $in: deptOids } },
        { targetDepartmentId: { $in: deptOids } },
        { targetCell: 'DEAN', targetDepartmentId: null },
        { targetCell: 'DEAN', targetDepartmentId: { $in: deptOids } },
      );
    }
  }

  if (scope.isExamAdmin) orClauses.push({ targetCell: 'EXAM_CELL' });
  if (scope.isFinanceStaff) orClauses.push({ targetCell: 'FINANCE_CELL' });
  if (scope.isLibrarian) {
    if (scope.librarianDepartmentIds.length > 0) {
      const deptOids = scope.librarianDepartmentIds.map((id) => new Types.ObjectId(id));
      orClauses.push(
        { targetCell: 'LIBRARY', targetDepartmentId: null },
        { targetCell: 'LIBRARY', targetDepartmentId: { $in: deptOids } },
        { targetCell: 'LIBRARY', originDepartmentId: { $in: deptOids } },
      );
    } else {
      orClauses.push({ targetCell: 'LIBRARY' });
    }
  }

  const existingAnd = Array.isArray(query.$and) ? query.$and : [];
  query.$and = [...existingAnd, { $or: orClauses }];
  return query;
}

/**
 * Purpose: Return the current actor's communication scope, assigned departments, and active departments catalog.
 * Inputs: Actor from sessionAuth middleware.
 * Outputs: Scope summary and department list for UI selectors.
 * Side Effects: Reads Department, FinanceAccess, and DepartmentLibrarian collections.
 */
export async function getCommunicationMeta(actor: Actor) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const departments = await Department.find({ deletedAt: null, status: 'active' })
    .select('_id code name hodUserId')
    .sort({ name: 1 })
    .lean();

  const allowedTargets: CommTargetCell[] = [];
  if (scope.isAdmin || scope.isPrincipal) {
    allowedTargets.push('HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL', 'EXAM_CELL', 'FINANCE_CELL', 'LIBRARY');
  } else if (scope.isDean) {
    allowedTargets.push('HOD', 'EXAM_CELL', 'FINANCE_CELL', 'LIBRARY', 'PRINCIPAL', 'IT_CELL', 'DEAN');
  } else if (scope.isHod) {
    allowedTargets.push('DEAN', 'PRINCIPAL', 'IT_CELL', 'NONE');
  } else if (scope.isExamAdmin || scope.isFinanceStaff || scope.isLibrarian) {
    allowedTargets.push('DEAN', 'HOD', 'PRINCIPAL', 'IT_CELL');
  } else if (scope.isFaculty) {
    allowedTargets.push('HOD', 'PRINCIPAL', 'IT_CELL', 'DEAN');
  } else if (scope.isStudent) {
    allowedTargets.push('HOD', 'PRINCIPAL');
  }

  return {
    actor: {
      id: ctx.id,
      loginId: ctx.loginId,
      displayName: ctx.displayName,
      primaryRole: scope.primaryRole,
      isAdmin: scope.isAdmin,
      isPrincipal: scope.isPrincipal,
      isDean: scope.isDean,
      isInstitutionalDean: scope.isInstitutionalDean,
      deanDepartmentIds: scope.deanDepartmentIds,
      isHod: scope.isHod,
      hodDepartmentIds: scope.hodDepartmentIds,
      isFaculty: scope.isFaculty,
      facultyDepartmentIds: scope.facultyDepartmentIds,
      isStudent: scope.isStudent,
      studentDepartmentIds: scope.studentDepartmentIds,
      isExamAdmin: scope.isExamAdmin,
      isFinanceStaff: scope.isFinanceStaff,
      isLibrarian: scope.isLibrarian,
      allowedTargets,
      facultyCrossDeptRequestOnly: scope.isFaculty && !scope.isHod && !scope.isDean && !scope.isPrincipal && !scope.isAdmin,
      studentPrincipalRequestOnly: scope.isStudent && !scope.isFaculty && !scope.isHod && !scope.isDean && !scope.isPrincipal && !scope.isAdmin,
    },
    departments: departments.map((d) => ({
      id: String(d._id),
      code: d.code,
      name: d.name,
      hasHod: Boolean(d.hodUserId),
    })),
  };
}

/**
 * Purpose: List communication threads visible to the actor with pagination and summary counts.
 * Inputs: Actor and validated list filter options.
 * Outputs: Paginated threads list and status summary counters.
 * Side Effects: Reads CommThread collection.
 */
export async function listThreads(
  actor: Actor,
  filters: {
    status?: CommStatus;
    type?: CommThreadType;
    targetCell?: CommTargetCell;
    channel?: 'STUDENT' | 'STAFF' | 'CELL';
    departmentId?: string;
    search?: string;
    page: number;
    limit: number;
  },
) {
  const ctx = await hydrateActorContext(actor);
  const query = buildVisibilityFilter(ctx, filters);
  const skip = (filters.page - 1) * filters.limit;

  const [threads, total, departments] = await Promise.all([
    CommThread.find(query)
      .sort({ lastMessageAt: -1 })
      .skip(skip)
      .limit(filters.limit)
      .lean(),
    CommThread.countDocuments(query),
    Department.find({ deletedAt: null }).select('_id code name').lean(),
  ]);

  const deptMap = new Map(departments.map((d) => [String(d._id), { code: d.code, name: d.name }]));

  const summaryCounts = { open: 0, inReview: 0, resolved: 0, urgent: 0 };
  for (const t of threads) {
    if (t.status === 'OPEN') summaryCounts.open += 1;
    if (t.status === 'IN_REVIEW') summaryCounts.inReview += 1;
    if (t.status === 'RESOLVED' || t.status === 'APPROVED') summaryCounts.resolved += 1;
    if (t.priority === 'URGENT' && t.status !== 'CLOSED' && t.status !== 'RESOLVED') summaryCounts.urgent += 1;
  }

  return {
    items: threads.map((t) => ({
      id: String(t._id),
      threadCode: t.threadCode,
      type: t.type,
      category: t.category,
      priority: t.priority,
      status: t.status,
      subject: t.subject,
      originDepartment: t.originDepartmentId ? deptMap.get(String(t.originDepartmentId)) ?? null : null,
      originDepartmentId: toId(t.originDepartmentId),
      targetDepartment: t.targetDepartmentId ? deptMap.get(String(t.targetDepartmentId)) ?? null : null,
      targetDepartmentId: toId(t.targetDepartmentId),
      targetCell: t.targetCell,
      createdById: String(t.createdById),
      createdByRole: t.createdByRole,
      createdByName: t.createdByName,
      lastMessagePreview: t.lastMessagePreview,
      lastMessageAt: t.lastMessageAt,
      messageCount: t.messageCount,
      resolutionNote: t.resolutionNote,
      participantCount: t.participants.length,
    })),
    total,
    page: filters.page,
    limit: filters.limit,
    summary: summaryCounts,
  };
}

/**
 * Purpose: Create a department-isolated thread, resolve target cell/HOD/Dean recipients, persist initial message, and push real-time WS notifications.
 * Inputs: Actor and validated thread creation payload.
 * Outputs: Newly created thread summary and initial message.
 * Side Effects: Inserts CommThread, CommMessage, optional AuditLog, and emits WebSocket events to authorized recipients.
 */
export async function createThread(
  actor: Actor,
  input: {
    type: CommThreadType;
    category: CommCategory;
    priority: CommPriority;
    targetCell: CommTargetCell;
    targetDepartmentId?: string | null;
    recipientIds: string[];
    subject: string;
    body: string;
  },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);

  const originDepartmentId =
    scope.studentDepartmentIds[0] ??
    scope.facultyDepartmentIds[0] ??
    scope.hodDepartmentIds[0] ??
    scope.deanDepartmentIds[0] ??
    scope.librarianDepartmentIds[0] ??
    null;

  const targetDepartmentId = input.targetDepartmentId ?? (input.targetCell === 'HOD' ? originDepartmentId : null);

  const explicitRecipients = input.recipientIds.length > 0
    ? await User.find({ _id: { $in: input.recipientIds }, status: 'active', deletedAt: null })
        .select('_id loginId displayName assignments')
        .lean()
    : [];

  const [financeRecipientIds, librarianRecipientIds] = explicitRecipients.length > 0
    ? await Promise.all([
        FinanceAccess.find({ userId: { $in: explicitRecipients.map((u) => u._id) }, enabled: true })
          .select('userId')
          .lean(),
        DepartmentLibrarian.find({ userId: { $in: explicitRecipients.map((u) => u._id) }, status: 'active', deletedAt: null })
          .select('userId')
          .lean(),
      ])
    : [[], []];

  const financeSet = new Set(financeRecipientIds.map((r) => String(r.userId)));
  const librarianSet = new Set(librarianRecipientIds.map((r) => String(r.userId)));

  const recipientRoles = explicitRecipients.flatMap((u) => u.assignments.map((a) => a.role));
  const recipientDepartmentIds = explicitRecipients.flatMap((u) =>
    u.assignments.length > 0 ? u.assignments.map((a) => (a.departmentId ? String(a.departmentId) : null)) : [null],
  );

  const decision = canCreateThread(ctx, {
    type: input.type,
    category: input.category,
    targetCell: input.targetCell,
    originDepartmentId,
    targetDepartmentId,
    recipientRoles,
    recipientDepartmentIds,
    recipientIsFinance: explicitRecipients.some((u) => financeSet.has(String(u._id))),
    recipientIsLibrarian: explicitRecipients.some((u) => librarianSet.has(String(u._id))),
  });
  if (!decision.allowed) {
    throw new CommServiceError(403, decision.reason);
  }

  // Auto-resolve responsible target users (HOD, Dean, Principal, IT Cell, Exam, Finance, Librarian) for instant WS delivery.
  const autoRecipientUsers = await resolveTargetCellUsers(input.targetCell, targetDepartmentId);
  const participantMap = new Map<
    string,
    { userId: Types.ObjectId; loginId: string; displayName: string; role: string; departmentId: Types.ObjectId | null; addedBy: Types.ObjectId }
  >();

  participantMap.set(ctx.id, {
    userId: new Types.ObjectId(ctx.id),
    loginId: ctx.loginId,
    displayName: ctx.displayName,
    role: scope.primaryRole,
    departmentId: originDepartmentId ? new Types.ObjectId(originDepartmentId) : null,
    addedBy: new Types.ObjectId(ctx.id),
  });

  for (const user of [...explicitRecipients, ...autoRecipientUsers]) {
    const uid = String(user._id);
    if (participantMap.has(uid)) continue;
    const primaryDept = user.assignments.find((a) => a.departmentId)?.departmentId ?? null;
    const role = user.assignments[0]?.role ?? 'STAFF';
    participantMap.set(uid, {
      userId: new Types.ObjectId(uid),
      loginId: user.loginId,
      displayName: user.displayName,
      role,
      departmentId: primaryDept ? new Types.ObjectId(String(primaryDept)) : null,
      addedBy: new Types.ObjectId(ctx.id),
    });
  }

  const participants = Array.from(participantMap.values());
  const participantIds = participants.map((p) => p.userId);
  const now = new Date();
  const threadCode = generateThreadCode();

  const thread = await CommThread.create({
    threadCode,
    type: input.type,
    category: input.category,
    priority: input.priority,
    status: 'OPEN',
    subject: input.subject,
    originDepartmentId: originDepartmentId ? new Types.ObjectId(originDepartmentId) : null,
    targetDepartmentId: targetDepartmentId ? new Types.ObjectId(targetDepartmentId) : null,
    targetCell: input.targetCell,
    createdById: new Types.ObjectId(ctx.id),
    createdByRole: scope.primaryRole,
    createdByName: ctx.displayName,
    participants,
    participantIds,
    lastMessagePreview: input.body.slice(0, 180),
    lastMessageAt: now,
    lastMessageById: new Types.ObjectId(ctx.id),
    messageCount: 1,
  });

  const message = await CommMessage.create({
    threadId: thread._id,
    senderId: new Types.ObjectId(ctx.id),
    senderLoginId: ctx.loginId,
    senderName: ctx.displayName,
    senderRole: scope.primaryRole,
    senderDepartmentId: originDepartmentId ? new Types.ObjectId(originDepartmentId) : null,
    kind: 'TEXT',
    body: input.body,
  });

  if (input.targetCell !== 'NONE' && input.targetCell !== 'HOD') {
    await writeAudit(
      ctx,
      'COMM_THREAD_CREATED',
      String(thread._id),
      thread.threadCode,
      `Opened ${input.type} to ${input.targetCell}: ${input.subject}`,
      { targetCell: input.targetCell, targetDepartmentId },
    );
  }

  emitToUsers(
    participantIds.map((id) => String(id)),
    {
      event: 'thread:created',
      threadId: String(thread._id),
      threadCode: thread.threadCode,
      subject: thread.subject,
      status: thread.status,
      targetCell: thread.targetCell,
      timestamp: now.toISOString(),
    },
  );

  return {
    id: String(thread._id),
    threadCode: thread.threadCode,
    status: thread.status,
    initialMessageId: String(message._id),
  };
}

/**
 * Purpose: Find active user accounts responsible for a given target cell and optional department.
 * Inputs: CommTargetCell and optional targetDepartmentId.
 * Outputs: Lean array of User summaries.
 * Side Effects: Reads Department, User, FinanceAccess, and DepartmentLibrarian collections.
 */
async function resolveTargetCellUsers(targetCell: CommTargetCell, targetDepartmentId: string | null) {
  if (targetCell === 'NONE') return [];
  if (targetCell === 'PRINCIPAL') {
    return User.find({ 'assignments.role': 'PRINCIPAL', status: 'active', deletedAt: null })
      .select('_id loginId displayName assignments')
      .lean();
  }
  if (targetCell === 'IT_CELL') {
    return User.find({ 'assignments.role': 'IT_CELL_ADMIN', status: 'active', deletedAt: null })
      .select('_id loginId displayName assignments')
      .lean();
  }
  if (targetCell === 'EXAM_CELL') {
    return User.find({ 'assignments.role': 'EXAM_ADMIN', status: 'active', deletedAt: null })
      .select('_id loginId displayName assignments')
      .lean();
  }
  if (targetCell === 'FINANCE_CELL') {
    const financeUsers = await FinanceAccess.find({ enabled: true }).select('userId').lean();
    if (financeUsers.length === 0) return [];
    return User.find({ _id: { $in: financeUsers.map((f) => f.userId) }, status: 'active', deletedAt: null })
      .select('_id loginId displayName assignments')
      .lean();
  }
  if (targetCell === 'LIBRARY') {
    const filter: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (targetDepartmentId) filter.departmentId = new Types.ObjectId(targetDepartmentId);
    const libs = await DepartmentLibrarian.find(filter).select('userId').lean();
    if (libs.length === 0) return [];
    return User.find({ _id: { $in: libs.map((l) => l.userId) }, status: 'active', deletedAt: null })
      .select('_id loginId displayName assignments')
      .lean();
  }
  if (targetCell === 'HOD' && targetDepartmentId) {
    const dept = await Department.findOne({ _id: targetDepartmentId, deletedAt: null }).select('hodUserId').lean();
    if (dept?.hodUserId) {
      return User.find({ _id: dept.hodUserId, status: 'active', deletedAt: null })
        .select('_id loginId displayName assignments')
        .lean();
    }
    return User.find({
      assignments: { $elemMatch: { role: 'HOD', departmentId: new Types.ObjectId(targetDepartmentId) } },
      status: 'active',
      deletedAt: null,
    })
      .select('_id loginId displayName assignments')
      .lean();
  }
  if (targetCell === 'DEAN') {
    const orFilter: Array<Record<string, unknown>> = [
      { assignments: { $elemMatch: { role: 'DEAN', departmentId: { $exists: false } } } },
      { assignments: { $elemMatch: { role: 'DEAN', departmentId: null } } },
    ];
    if (targetDepartmentId) {
      orFilter.push({
        assignments: { $elemMatch: { role: 'DEAN', departmentId: new Types.ObjectId(targetDepartmentId) } },
      });
    }
    return User.find({ status: 'active', deletedAt: null, $or: orFilter })
      .select('_id loginId displayName assignments')
      .lean();
  }
  return [];
}

/**
 * Purpose: Fetch thread details and chronological messages after verifying strict RBAC/department access.
 * Inputs: Actor and thread ID string.
 * Outputs: Thread details, participants, permissions, and message list.
 * Side Effects: Reads CommThread/CommMessage and audits cross-department IT_CELL_ADMIN inspection.
 */
export async function getThreadDetail(actor: Actor, threadId: string) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const thread = await CommThread.findOne({ _id: threadId, deletedAt: null }).lean();
  if (!thread) throw new CommServiceError(404, 'Communication thread not found.');

  const access = canAccessThread(ctx, toAccessSubject(thread));
  if (!access.allowed) throw new CommServiceError(403, access.reason);

  const [messages, deptIds] = await Promise.all([
    CommMessage.find({ threadId: thread._id }).sort({ createdAt: 1 }).limit(300).lean(),
    Department.find({
      _id: { $in: [thread.originDepartmentId, thread.targetDepartmentId].filter(Boolean) },
    })
      .select('_id code name')
      .lean(),
  ]);

  const deptMap = new Map(deptIds.map((d) => [String(d._id), { code: d.code, name: d.name }]));

  const isParticipant = thread.participantIds.some((id) => String(id) === ctx.id);
  if (scope.isAdmin && !isParticipant) {
    await writeAudit(ctx, 'COMM_ADMIN_INSPECT', String(thread._id), thread.threadCode, `IT Cell Admin inspected thread ${thread.threadCode}`);
  }

  return {
    thread: {
      id: String(thread._id),
      threadCode: thread.threadCode,
      type: thread.type,
      category: thread.category,
      priority: thread.priority,
      status: thread.status,
      subject: thread.subject,
      originDepartment: thread.originDepartmentId ? deptMap.get(String(thread.originDepartmentId)) ?? null : null,
      targetDepartment: thread.targetDepartmentId ? deptMap.get(String(thread.targetDepartmentId)) ?? null : null,
      targetCell: thread.targetCell,
      createdById: String(thread.createdById),
      createdByRole: thread.createdByRole,
      createdByName: thread.createdByName,
      resolutionNote: thread.resolutionNote,
      resolvedAt: thread.resolvedAt,
      participants: thread.participants.map((p) => ({
        userId: String(p.userId),
        loginId: p.loginId,
        displayName: p.displayName,
        role: p.role,
      })),
      canUpdateStatus: canUpdateThreadStatus(ctx, toAccessSubject(thread), 'RESOLVED').allowed,
    },
    messages: messages.map((m) => ({
      id: String(m._id),
      senderId: String(m.senderId),
      senderLoginId: m.senderLoginId,
      senderName: m.senderName,
      senderRole: m.senderRole,
      kind: m.kind,
      body: m.deletedAt ? 'Message withdrawn by sender' : m.body,
      isWithdrawn: Boolean(m.deletedAt),
      statusFrom: m.statusFrom,
      statusTo: m.statusTo,
      createdAt: m.createdAt,
    })),
  };
}

/**
 * Purpose: Append a live message to an authorized thread and push it immediately via WebSocket to thread participants.
 * Inputs: Actor, threadId string, and sanitized message body.
 * Outputs: Created message DTO.
 * Side Effects: Inserts CommMessage, updates CommThread metadata, and emits WS message:created event.
 */
export async function sendMessage(actor: Actor, threadId: string, body: string) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const thread = await CommThread.findOne({ _id: threadId, deletedAt: null });
  if (!thread) throw new CommServiceError(404, 'Communication thread not found.');

  const access = canAccessThread(ctx, toAccessSubject(thread));
  if (!access.allowed) throw new CommServiceError(403, access.reason);

  const originDepartmentId =
    scope.studentDepartmentIds[0] ??
    scope.facultyDepartmentIds[0] ??
    scope.hodDepartmentIds[0] ??
    scope.deanDepartmentIds[0] ??
    null;

  const now = new Date();
  const message = await CommMessage.create({
    threadId: thread._id,
    senderId: new Types.ObjectId(ctx.id),
    senderLoginId: ctx.loginId,
    senderName: ctx.displayName,
    senderRole: scope.primaryRole,
    senderDepartmentId: originDepartmentId ? new Types.ObjectId(originDepartmentId) : null,
    kind: 'TEXT',
    body,
  });

  if (!thread.participantIds.some((id) => String(id) === ctx.id)) {
    thread.participantIds.push(new Types.ObjectId(ctx.id));
    thread.participants.push({
      userId: new Types.ObjectId(ctx.id),
      loginId: ctx.loginId,
      displayName: ctx.displayName,
      role: scope.primaryRole,
      departmentId: originDepartmentId ? new Types.ObjectId(originDepartmentId) : null,
      addedBy: new Types.ObjectId(ctx.id),
      lastReadAt: now,
    });
  }

  thread.lastMessagePreview = body.slice(0, 180);
  thread.lastMessageAt = now;
  thread.lastMessageById = new Types.ObjectId(ctx.id);
  thread.messageCount += 1;
  await thread.save();

  const messageDto = {
    id: String(message._id),
    senderId: String(message.senderId),
    senderLoginId: message.senderLoginId,
    senderName: message.senderName,
    senderRole: message.senderRole,
    kind: message.kind,
    body: message.body,
    statusFrom: null,
    statusTo: null,
    createdAt: message.createdAt,
  };

  // Fan out live event strictly to thread participants + responsible HOD/Dean/Cell watchers connected over WS.
  const notifyIds = thread.participantIds.map((id) => String(id));
  emitToUsers(notifyIds, {
    event: 'message:created',
    threadId: String(thread._id),
    message: messageDto,
    timestamp: now.toISOString(),
  });

  return messageDto;
}

/**
 * Purpose: Transition thread status (OPEN/IN_REVIEW/APPROVED/REJECTED/RESOLVED/CLOSED) with policy verification and live WS update.
 * Inputs: Actor, threadId, nextStatus, and optional resolution note.
 * Outputs: Updated thread status DTO.
 * Side Effects: Updates CommThread, appends STATUS_CHANGE CommMessage, records AuditLog, emits WS thread:status.
 */
export async function updateThreadStatus(
  actor: Actor,
  threadId: string,
  nextStatus: CommStatus,
  note: string,
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const thread = await CommThread.findOne({ _id: threadId, deletedAt: null });
  if (!thread) throw new CommServiceError(404, 'Communication thread not found.');

  const decision = canUpdateThreadStatus(ctx, toAccessSubject(thread), nextStatus);
  if (!decision.allowed) throw new CommServiceError(403, decision.reason);

  const previousStatus = thread.status;
  const now = new Date();
  thread.status = nextStatus;
  if (note) thread.resolutionNote = note;
  if (nextStatus === 'RESOLVED' || nextStatus === 'APPROVED' || nextStatus === 'REJECTED' || nextStatus === 'CLOSED') {
    thread.resolvedById = new Types.ObjectId(ctx.id);
    thread.resolvedAt = now;
  }
  thread.lastMessageAt = now;
  thread.lastMessagePreview = `Status changed: ${previousStatus} → ${nextStatus}`;
  thread.messageCount += 1;
  await thread.save();

  const statusMessage = await CommMessage.create({
    threadId: thread._id,
    senderId: new Types.ObjectId(ctx.id),
    senderLoginId: ctx.loginId,
    senderName: ctx.displayName,
    senderRole: scope.primaryRole,
    kind: 'STATUS_CHANGE',
    body: note ? `Status updated from ${previousStatus} to ${nextStatus}: ${note}` : `Status updated from ${previousStatus} to ${nextStatus}.`,
    statusFrom: previousStatus,
    statusTo: nextStatus,
  });

  await writeAudit(
    ctx,
    'COMM_STATUS_UPDATED',
    String(thread._id),
    thread.threadCode,
    `Updated ${thread.threadCode} status ${previousStatus} -> ${nextStatus}`,
  );

  emitToUsers(
    thread.participantIds.map((id) => String(id)),
    {
      event: 'thread:status',
      threadId: String(thread._id),
      status: nextStatus,
      resolutionNote: thread.resolutionNote,
      updatedBy: ctx.displayName,
      timestamp: now.toISOString(),
    },
  );

  emitToUsers(
    thread.participantIds.map((id) => String(id)),
    {
      event: 'message:created',
      threadId: String(thread._id),
      message: {
        id: String(statusMessage._id),
        senderId: String(statusMessage.senderId),
        senderLoginId: statusMessage.senderLoginId,
        senderName: statusMessage.senderName,
        senderRole: statusMessage.senderRole,
        kind: statusMessage.kind,
        body: statusMessage.body,
        statusFrom: statusMessage.statusFrom,
        statusTo: statusMessage.statusTo,
        createdAt: statusMessage.createdAt,
      },
      timestamp: now.toISOString(),
    },
  );

  return {
    id: String(thread._id),
    status: thread.status,
    resolutionNote: thread.resolutionNote,
    resolvedAt: thread.resolvedAt,
  };
}

/**
 * Purpose: Return the scoped contact directory showing only ERP members this actor is permitted to message directly.
 * Inputs: Actor and optional search/department/role filters.
 * Outputs: Filtered list of eligible recipients.
 * Side Effects: Reads User, Department, FinanceAccess, and DepartmentLibrarian collections.
 */
export async function getDirectory(
  actor: Actor,
  filters: { search?: string; departmentId?: string; role?: string },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);

  const userQuery: Record<string, unknown> = {
    _id: { $ne: new Types.ObjectId(ctx.id) },
    status: 'active',
    deletedAt: null,
  };

  if (filters.search) {
    const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    userQuery.$or = [{ displayName: regex }, { loginId: regex }];
  }

  // Apply strict directory isolation matching policy.ts.
  if (scope.isAdmin || scope.isPrincipal) {
    if (filters.departmentId) userQuery['assignments.departmentId'] = new Types.ObjectId(filters.departmentId);
  } else if (scope.isDean) {
    // Dean sees all HODs, Deans, Principal, IT Cell, Exam Admin, Finance, Librarians, and assigned department staff.
    userQuery['assignments.role'] = { $in: ['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN', 'EXAM_ADMIN', 'FACULTY', 'CLASS_MENTOR', 'STAFF'] };
  } else if (scope.isHod) {
    const deptOids = scope.hodDepartmentIds.map((id) => new Types.ObjectId(id));
    userQuery.$and = [
      {
        $or: [
          { 'assignments.departmentId': { $in: deptOids } },
          { 'assignments.role': { $in: ['DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'] } },
        ],
      },
    ];
  } else if (scope.isFaculty) {
    const deptOids = scope.facultyDepartmentIds.map((id) => new Types.ObjectId(id));
    userQuery.$and = [
      {
        $or: [
          { 'assignments.departmentId': { $in: deptOids } },
          { 'assignments.role': { $in: ['DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'] } },
        ],
      },
    ];
  } else if (scope.isStudent) {
    const deptOids = scope.studentDepartmentIds.map((id) => new Types.ObjectId(id));
    userQuery['assignments'] = {
      $elemMatch: {
        role: { $in: ['HOD', 'FACULTY', 'CLASS_MENTOR'] },
        departmentId: { $in: deptOids },
      },
    };
  } else {
    userQuery['assignments.role'] = { $in: ['DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN', 'HOD'] };
  }

  const users = await User.find(userQuery)
    .select('_id loginId displayName assignments')
    .sort({ displayName: 1 })
    .limit(60)
    .lean();

  const userIds = users.map((u) => u._id);
  const [financeIds, libIds, departments] = await Promise.all([
    FinanceAccess.find({ userId: { $in: userIds }, enabled: true }).select('userId').lean(),
    DepartmentLibrarian.find({ userId: { $in: userIds }, status: 'active', deletedAt: null }).select('userId departmentId').lean(),
    Department.find({ deletedAt: null }).select('_id code name').lean(),
  ]);

  const financeSet = new Set(financeIds.map((f) => String(f.userId)));
  const libSet = new Set(libIds.map((l) => String(l.userId)));
  const deptMap = new Map(departments.map((d) => [String(d._id), d.code]));

  return users.map((u) => {
    const roles = u.assignments.map((a) => a.role);
    const deptCodes = Array.from(
      new Set(
        u.assignments
          .map((a) => (a.departmentId ? deptMap.get(String(a.departmentId)) : undefined))
          .filter((code): code is string => Boolean(code)),
      ),
    );
    return {
      id: String(u._id),
      loginId: u.loginId,
      displayName: u.displayName,
      roles,
      departmentCodes: deptCodes,
      isFinanceStaff: financeSet.has(String(u._id)),
      isLibrarian: libSet.has(String(u._id)),
    };
  });
}

/**
 * Purpose: Send an instant real-time WebSocket summon/discussion ping between authorized faculty/staff/leadership members.
 * Inputs: Actor and validated recipientId, location, reason, and urgency.
 * Outputs: Delivery summary including pingId and online socket count.
 * Side Effects: Validates scope, writes AuditLog for urgent pings, and emits WS communicator:ping strictly to target user.
 */
export async function sendCommunicatorPing(
  actor: Actor,
  input: { recipientId: string; location: string; reason: string; urgency: 'NORMAL' | 'URGENT' },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);

  const canUseCommunicator =
    scope.isAdmin ||
    scope.isPrincipal ||
    scope.isDean ||
    scope.isHod ||
    scope.isFaculty ||
    scope.isExamAdmin ||
    scope.isFinanceStaff ||
    scope.isLibrarian;

  if (!canUseCommunicator) {
    throw new CommServiceError(403, 'Live Faculty Communicator is restricted to faculty, staff, and leadership roles.');
  }

  if (input.recipientId === ctx.id) {
    throw new CommServiceError(400, 'Cannot send a communicator ping to yourself.');
  }

  const recipient = await User.findOne({ _id: input.recipientId, status: 'active', deletedAt: null })
    .select('_id loginId displayName assignments')
    .lean();
  if (!recipient) {
    throw new CommServiceError(404, 'Recipient not found or inactive.');
  }

  const now = new Date();
  const pingId = `PING-${now.getTime()}-${Math.floor(100 + Math.random() * 900)}`;

  const deliveredSockets = emitToUsers([String(recipient._id)], {
    event: 'communicator:ping',
    pingId,
    fromUserId: ctx.id,
    fromName: ctx.displayName,
    fromRole: scope.primaryRole,
    location: input.location,
    reason: input.reason,
    urgency: input.urgency,
    timestamp: now.toISOString(),
  });

  if (input.urgency === 'URGENT') {
    await writeAudit(
      ctx,
      'COMM_URGENT_PING',
      String(recipient._id),
      recipient.loginId,
      `Urgent communicator ping to ${recipient.displayName} (${input.location}): ${input.reason}`,
    );
  }

  return {
    pingId,
    deliveredSockets,
    recipientName: recipient.displayName,
    recipientOnline: deliveredSockets > 0,
    timestamp: now.toISOString(),
  };
}

/**
 * Purpose: Soft-delete/withdraw a thread message while preserving thread order ("Message withdrawn by sender").
 * Inputs: Actor, threadId, and messageId.
 * Outputs: Withdrawal confirmation DTO.
 * Side Effects: Sets deletedAt/deletedById/deletedByName on CommMessage and emits WS message:recalled.
 */
export async function recallThreadMessage(actor: Actor, threadId: string, messageId: string) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const [thread, msg] = await Promise.all([
    CommThread.findOne({ _id: threadId, deletedAt: null }).select('originDepartmentId targetDepartmentId participantIds').lean(),
    CommMessage.findOne({ _id: messageId, threadId, deletedAt: null }),
  ]);
  if (!thread || !msg) throw new CommServiceError(404, 'Message not found.');

  const isOwner = String(msg.senderId) === ctx.id;
  const targetDeptId = thread.targetDepartmentId ? String(thread.targetDepartmentId) : '';
  const originDeptId = thread.originDepartmentId ? String(thread.originDepartmentId) : '';
  const isModerator =
    scope.isAdmin ||
    scope.isPrincipal ||
    (scope.isHod && (scope.hodDepartmentIds.includes(targetDeptId) || scope.hodDepartmentIds.includes(originDeptId)));
  if (!isOwner && !isModerator) {
    throw new CommServiceError(403, 'You can only withdraw your own messages.');
  }

  const now = new Date();
  msg.deletedAt = now;
  msg.deletedById = new Types.ObjectId(ctx.id);
  msg.deletedByName = ctx.displayName;
  await msg.save();

  emitToUsers(
    thread.participantIds.map((id) => String(id)),
    {
      event: 'message:recalled',
      threadId,
      messageId: String(msg._id),
      timestamp: now.toISOString(),
    },
  );

  return { id: String(msg._id), withdrawn: true };
}
