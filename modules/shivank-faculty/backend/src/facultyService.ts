import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { getHierarchySnapshot, getSubordinateUserIds } from '../../../../shared/auth/backend/hierarchyGraph.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { AdminSetting } from '../../../shivank-admin/database/models/AdminSetting.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { AttendanceRecord } from '../../../../shared/academics-core/index.js';
import { CourseOffering } from '../../../../shared/academics-core/index.js';
import { GatepassRequest } from '../../../dev-student/database/models/GatepassRequest.js';
import { StudentAnnouncement } from '../../../dev-student/database/models/StudentAnnouncement.js';
import { StudentAssignment } from '../../../dev-student/database/models/StudentAssignment.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { TimetableSlot } from '../../../../shared/academics-core/index.js';
import { CourseTeachingBinding } from '../../database/models/CourseTeachingBinding.js';
import { FacultyAppointment } from '../../database/models/FacultyAppointment.js';
import { FacultyStudentMarks } from '../../database/models/FacultyStudentMarks.js';
import { FacultyTask } from '../../database/models/FacultyTask.js';
import {
  FACULTY_PORTAL_ROLES,
  ROLE_HIERARCHY_RANK,
  type FacultyAccessPolicy,
  type FacultyTaskCategory,
  type FacultyTaskPriority,
  type FacultyTaskStatus,
  type WorkspaceManifest,
} from '../../shared/contracts.js';
import {
  buildWorkspaceManifest,
  canAssignTaskTo,
  extractClassIds,
  extractDepartmentIds,
  isCollegeWideActor,
  normalizeFacultyAccessPolicy,
  resolveHighestFacultyRole,
} from './facultyPolicy.js';

export const FACULTY_POLICY_SETTING_KEY = 'faculty-access-policy';

/**
 * Purpose: Create a typed HTTP error for predictable status mapping in centralized Express error handling.
 * Inputs: HTTP status code and user-safe message string.
 * Outputs: Error instance carrying statusCode.
 * Side Effects: None.
 */
export class FacultyServiceError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'FacultyServiceError';
    this.statusCode = statusCode;
  }
}

/**
 * Purpose: Escape special regular expression characters for safe MongoDB regex queries.
 * Inputs: Raw search string.
 * Outputs: Regex-safe string.
 * Side Effects: None.
 */
function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Purpose: Convert valid hex department ID strings into Mongoose ObjectIds.
 * Inputs: Array of department ID strings.
 * Outputs: Array of valid mongoose.Types.ObjectId instances.
 * Side Effects: None.
 */
function toObjectIds(ids: string[]): mongoose.Types.ObjectId[] {
  return ids.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));
}

/**
 * Purpose: Write an institutional audit log entry for sensitive Faculty Portal mutations.
 * Inputs: Actor, action code, summary, optional target ID/label, and metadata object.
 * Outputs: Promise<void>.
 * Side Effects: Inserts a record into AuditLog collection.
 */
async function writeFacultyAudit(
  actor: Actor,
  action: string,
  summary: string,
  targetId?: string,
  targetLabel?: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await AuditLog.create({
    action,
    actorId: actor.id,
    actorLabel: actor.loginId,
    targetId,
    targetLabel,
    summary,
    metadata,
  });
}

/**
 * Purpose: Load and normalize the Admin-controlled Faculty Access Policy from MongoDB AdminSetting.
 * Inputs: None.
 * Outputs: Normalized FacultyAccessPolicy (defaults when not yet saved).
 * Side Effects: Reads AdminSetting collection.
 */
export async function loadFacultyAccessPolicy(): Promise<FacultyAccessPolicy> {
  const saved = await AdminSetting.findOne({ key: FACULTY_POLICY_SETTING_KEY }).lean();
  return normalizeFacultyAccessPolicy(saved?.value);
}

/**
 * Purpose: Persist an updated Faculty Access Policy from the Admin Portal and record an audit event.
 * Inputs: IT_CELL_ADMIN actor and validated FacultyAccessPolicy payload.
 * Outputs: Normalized saved FacultyAccessPolicy.
 * Side Effects: Upserts AdminSetting document and creates AuditLog record.
 */
export async function saveFacultyAccessPolicy(
  actor: Actor,
  policy: FacultyAccessPolicy,
): Promise<FacultyAccessPolicy> {
  const normalized = normalizeFacultyAccessPolicy(policy);
  await AdminSetting.findOneAndUpdate(
    { key: FACULTY_POLICY_SETTING_KEY },
    { $set: { value: normalized, updatedBy: actor.id } },
    { upsert: true, new: true, runValidators: true },
  );
  await writeFacultyAudit(
    actor,
    'FACULTY_POLICY_UPDATED',
    'Updated Faculty Portal role access policy matrix.',
    undefined,
    FACULTY_POLICY_SETTING_KEY,
  );
  return normalized;
}

/**
 * Purpose: Resolve the authenticated actor's WorkspaceManifest or throw 403 if unauthorized.
 * Inputs: Authenticated Actor.
 * Outputs: Object containing normalized policy and WorkspaceManifest.
 * Side Effects: Reads AdminSetting collection.
 */
export async function requireFacultyContext(actor: Actor): Promise<{
  policy: FacultyAccessPolicy;
  manifest: WorkspaceManifest;
}> {
  const policy = await loadFacultyAccessPolicy();
  const manifest = buildWorkspaceManifest(actor, policy);
  if (!manifest) {
    throw new FacultyServiceError(403, 'You do not have access to the Faculty Portal.');
  }
  return { policy, manifest };
}

/**
 * Purpose: Build MongoDB department/class scoping filter for CourseOffering queries.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: MongoDB query filter object.
 * Side Effects: None.
 */
function buildCourseScopeFilter(actor: Actor, manifest: WorkspaceManifest): Record<string, unknown> {
  if (isCollegeWideActor(actor)) return { deletedAt: null };
  const clauses: Array<Record<string, unknown>> = [];
  const deptIds = toObjectIds(manifest.departmentIds);
  if (deptIds.length > 0) clauses.push({ departmentId: { $in: deptIds } });
  if (manifest.classIds.length > 0) clauses.push({ classId: { $in: manifest.classIds } });
  if (manifest.highestRole === 'FACULTY' && actor.displayName) {
    clauses.push({ facultyName: { $regex: `^${escapeRegex(actor.displayName)}$`, $options: 'i' } });
  }
  return clauses.length > 0 ? { deletedAt: null, $or: clauses } : { _id: null };
}

/**
 * Purpose: Build MongoDB scoping filter for StudentProfile queries.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: MongoDB query filter object.
 * Side Effects: None.
 */
function buildStudentScopeFilter(actor: Actor, manifest: WorkspaceManifest): Record<string, unknown> {
  if (isCollegeWideActor(actor)) return { deletedAt: null, status: 'active' };
  const clauses: Array<Record<string, unknown>> = [];
  const deptIds = toObjectIds(manifest.departmentIds);
  if (deptIds.length > 0) clauses.push({ departmentId: { $in: deptIds } });
  if (manifest.classIds.length > 0) clauses.push({ classId: { $in: manifest.classIds } });
  return clauses.length > 0 ? { deletedAt: null, status: 'active', $or: clauses } : { _id: null };
}

/**
 * Purpose: Strictly resolve StudentProfile query scope so random faculty without assigned classes/courses see 0 students,
 * while HOD/Dean see only their department(s) and Principal/IT Cell Admin/Exam Admin see the whole college.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: MongoDB query filter object for StudentProfile.
 * Side Effects: Reads CourseTeachingBinding when actor is a regular FACULTY member.
 */
export async function resolveStrictStudentScopeFilter(
  actor: Actor,
  manifest: WorkspaceManifest,
): Promise<Record<string, unknown>> {
  const roles = actor.assignments.map((a) => a.role);
  if (
    isCollegeWideActor(actor) ||
    roles.includes('EXAM_ADMIN')
  ) {
    return { deletedAt: null, status: 'active' };
  }

  // HOD and Dean see only their assigned department(s).
  if (roles.includes('DEAN') || roles.includes('HOD')) {
    const deptIds = toObjectIds(manifest.departmentIds);
    return deptIds.length > 0
      ? { deletedAt: null, status: 'active', departmentId: { $in: deptIds } }
      : { _id: null };
  }

  // Class Mentors and regular Faculty see ONLY students in explicitly assigned classId(s), active teaching bindings,
  // active HOD appointments, or CourseOfferings assigned by faculty display name.
  const assignedClasses = new Set<string>(
    manifest.classIds.map((c) => c.trim().toUpperCase()).filter(Boolean),
  );
  if (mongoose.isValidObjectId(actor.id)) {
    const actorOid = new mongoose.Types.ObjectId(actor.id);
    const [bindings, appointments, nameCourses] = await Promise.all([
      CourseTeachingBinding.find({
        currentFacultyUserId: actorOid,
        status: 'active',
        deletedAt: null,
      })
        .select('classId')
        .lean(),
      FacultyAppointment.find({
        facultyUserId: actorOid,
        status: 'active',
        deletedAt: null,
      })
        .select('classId')
        .lean(),
      actor.displayName
        ? CourseOffering.find({
            facultyName: { $regex: `^${escapeRegex(actor.displayName.trim())}$`, $options: 'i' },
            deletedAt: null,
          })
            .select('classId')
            .lean()
        : Promise.resolve([]),
    ]);
    for (const row of [...bindings, ...appointments, ...nameCourses]) {
      if (row.classId) assignedClasses.add(row.classId.trim().toUpperCase());
    }
  }
  const classList = [...assignedClasses];
  if (classList.length === 0) {
    return { _id: null };
  }
  return { deletedAt: null, status: 'active', classId: { $in: classList } };
}

/**
 * Purpose: Return the initial bootstrap payload containing actor identity, department names, and adaptive WorkspaceManifest.
 * Inputs: Authenticated Actor.
 * Outputs: Bootstrap data object for /api/faculty/bootstrap.
 * Side Effects: Reads AdminSetting, Department, and FacultyTask badge counts.
 */
export async function getFacultyBootstrap(actor: Actor) {
  const { manifest } = await requireFacultyContext(actor);
  const deptIds = toObjectIds(manifest.departmentIds);
  const [departments, pendingTasksCount, pendingGatepassesCount] = await Promise.all([
    deptIds.length > 0
      ? Department.find({ _id: { $in: deptIds }, deletedAt: null }).select('code name').lean()
      : Promise.resolve([]),
    FacultyTask.countDocuments({
      assignedToUserId: actor.id,
      status: { $in: ['pending', 'in_progress', 'revision_requested'] },
      deletedAt: null,
    }),
    manifest.capabilities.gatepasses.read
      ? countPendingGatepassesInScope(actor, manifest)
      : Promise.resolve(0),
  ]);

  return {
    user: {
      id: actor.id,
      loginId: actor.loginId,
      displayName: actor.displayName,
      departments: departments.map((d) => ({ id: String(d._id), code: d.code, name: d.name })),
    },
    manifest,
    badges: {
      tasks: pendingTasksCount,
      gatepasses: pendingGatepassesCount,
    },
  };
}

/**
 * Purpose: Count pending student gatepasses visible within the actor's authorized scope.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Pending gatepass count.
 * Side Effects: Queries StudentProfile and GatepassRequest.
 */
async function countPendingGatepassesInScope(actor: Actor, manifest: WorkspaceManifest): Promise<number> {
  if (isCollegeWideActor(actor)) {
    return GatepassRequest.countDocuments({ status: 'pending', deletedAt: null });
  }
  const studentFilter = await resolveStrictStudentScopeFilter(actor, manifest);
  const studentIds = await StudentProfile.distinct('studentId', studentFilter);
  if (!studentIds.length) return 0;
  return GatepassRequest.countDocuments({
    studentId: { $in: studentIds },
    status: 'pending',
    deletedAt: null,
  });
}

/**
 * Purpose: Build persona-tailored dashboard overview metrics and recent task/notice snapshots.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Dashboard summary object shaped by the actor's effective capabilities.
 * Side Effects: Performs read-only scoped MongoDB queries.
 */
export async function getFacultyDashboard(actor: Actor, manifest: WorkspaceManifest) {
  const courseFilter = buildCourseScopeFilter(actor, manifest);
  const studentFilter = await resolveStrictStudentScopeFilter(actor, manifest);
  const todayDay = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date().getDay()];

  const [
    myOpenTasks,
    delegatedOpenTasks,
    coursesCount,
    studentsCount,
    facultyCount,
    pendingGatepasses,
    recentTasks,
    todayClasses,
    recentAnnouncements,
  ] = await Promise.all([
    FacultyTask.countDocuments({
      assignedToUserId: actor.id,
      status: { $in: ['pending', 'in_progress', 'revision_requested'] },
      deletedAt: null,
    }),
    manifest.capabilities.tasks.assign
      ? FacultyTask.countDocuments({
          assignedByUserId: actor.id,
          status: { $in: ['pending', 'in_progress', 'submitted', 'revision_requested'] },
          deletedAt: null,
        })
      : Promise.resolve(0),
    manifest.capabilities.courses.read ? CourseOffering.countDocuments(courseFilter) : Promise.resolve(0),
    manifest.capabilities.students.read ? StudentProfile.countDocuments(studentFilter) : Promise.resolve(0),
    manifest.capabilities.directory.read
      ? countScopedDirectoryUsers(actor, manifest)
      : Promise.resolve(0),
    manifest.capabilities.gatepasses.read ? countPendingGatepassesInScope(actor, manifest) : Promise.resolve(0),
    FacultyTask.find({
      $or: [
        { assignedToUserId: actor.id },
        { assignedByUserId: actor.id },
      ],
      deletedAt: null,
    })
      .sort({ updatedAt: -1 })
      .limit(5)
      .lean(),
    manifest.capabilities.timetable.read && todayDay !== 'SUN'
      ? listTimetableSlotsInternal(actor, manifest, { dayOfWeek: todayDay })
      : Promise.resolve([]),
    manifest.capabilities.announcements.read
      ? listAnnouncementsInternal(actor, manifest, 4)
      : Promise.resolve([]),
  ]);

  return {
    persona: manifest.persona,
    metrics: {
      myOpenTasks,
      delegatedOpenTasks,
      coursesCount,
      studentsCount,
      facultyCount,
      pendingGatepasses,
      todayClassesCount: todayClasses.length,
    },
    recentTasks: recentTasks.map(serializeTask),
    todayClasses: todayClasses.slice(0, 6),
    recentAnnouncements,
  };
}

/**
 * Purpose: Count active Faculty Portal users visible inside the actor's directory scope.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Integer count of users.
 * Side Effects: Queries User collection.
 */
async function countScopedDirectoryUsers(actor: Actor, manifest: WorkspaceManifest): Promise<number> {
  const snapshot = await getHierarchySnapshot();
  return getSubordinateUserIds(snapshot, actor.id, manifest.hierarchyRank).size;
}

/**
 * Purpose: Serialize a FacultyTask Mongoose lean document into a clean JSON-safe API object.
 * Inputs: Lean FacultyTask document.
 * Outputs: Serialized task DTO.
 * Side Effects: None.
 */
function serializeTask(task: {
  _id: mongoose.Types.ObjectId;
  title: string;
  description?: string | null;
  priority: FacultyTaskPriority;
  category: FacultyTaskCategory;
  status: FacultyTaskStatus;
  assignedByUserId: mongoose.Types.ObjectId;
  assignedByName: string;
  assignedByRole: string;
  assignedByRank: number;
  assignedToUserId: mongoose.Types.ObjectId;
  assignedToName: string;
  assignedToRole: string;
  assignedToRank: number;
  departmentId?: mongoose.Types.ObjectId | null;
  classId?: string | null;
  dueDate?: Date | null;
  submissionNote?: string | null;
  reviewNote?: string | null;
  completedAt?: Date | null;
  updates?: Array<{
    authorId: mongoose.Types.ObjectId;
    authorName: string;
    authorRole: string;
    message: string;
    createdAt?: Date | null;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}) {
  return {
    id: String(task._id),
    title: task.title,
    description: task.description ?? '',
    priority: task.priority,
    category: task.category,
    status: task.status,
    assignedByUserId: String(task.assignedByUserId),
    assignedByName: task.assignedByName,
    assignedByRole: task.assignedByRole,
    assignedByRank: task.assignedByRank,
    assignedToUserId: String(task.assignedToUserId),
    assignedToName: task.assignedToName,
    assignedToRole: task.assignedToRole,
    assignedToRank: task.assignedToRank,
    departmentId: task.departmentId ? String(task.departmentId) : null,
    classId: task.classId ?? null,
    dueDate: task.dueDate ? task.dueDate.toISOString() : null,
    submissionNote: task.submissionNote ?? '',
    reviewNote: task.reviewNote ?? '',
    completedAt: task.completedAt ? task.completedAt.toISOString() : null,
    updates: (task.updates ?? []).map((u) => ({
      authorId: String(u.authorId),
      authorName: u.authorName,
      authorRole: u.authorRole,
      message: u.message,
      createdAt: u.createdAt ? u.createdAt.toISOString() : new Date().toISOString(),
    })),
    createdAt: task.createdAt ? task.createdAt.toISOString() : new Date().toISOString(),
    updatedAt: task.updatedAt ? task.updatedAt.toISOString() : new Date().toISOString(),
  };
}

/**
 * Purpose: List FacultyTask records scoped to the requested view tab (assigned_to_me, assigned_by_me, or department).
 * Inputs: Authenticated Actor, WorkspaceManifest, view filter, and optional status filter.
 * Outputs: Array of serialized FacultyTask objects.
 * Side Effects: Reads FacultyTask collection.
 */
export async function listFacultyTasks(
  actor: Actor,
  manifest: WorkspaceManifest,
  scope: 'assigned_to_me' | 'assigned_by_me' | 'department',
  status?: FacultyTaskStatus,
) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (status) filter.status = status;

  if (scope === 'assigned_to_me') {
    filter.assignedToUserId = actor.id;
  } else if (scope === 'assigned_by_me') {
    filter.assignedByUserId = actor.id;
  } else {
    if (isCollegeWideActor(actor)) {
      // College-wide leadership inspects all active tasks.
    } else if (['DEAN', 'HOD'].includes(manifest.highestRole) && manifest.departmentIds.length > 0) {
      filter.departmentId = { $in: toObjectIds(manifest.departmentIds) };
    } else {
      throw new FacultyServiceError(403, 'Department-wide task overview requires HOD, Dean, Principal, or Admin role.');
    }
  }

  const tasks = await FacultyTask.find(filter).sort({ createdAt: -1 }).limit(150).lean();
  return tasks.map(serializeTask);
}

/**
 * Purpose: List active faculty/staff recipients whom the current actor is STRICTLY allowed to assign work to (assignerRank > assigneeRank + scope match).
 * Inputs: Authenticated Actor, FacultyAccessPolicy, and WorkspaceManifest.
 * Outputs: Array of eligible recipient summaries for the Assign Work UI.
 * Side Effects: Reads User and Department collections with passwordHash excluded.
 */
export async function listAssignableTargets(
  actor: Actor,
  policy: FacultyAccessPolicy,
  manifest: WorkspaceManifest,
) {
  if (!manifest.capabilities.tasks.assign && manifest.highestRole !== 'IT_CELL_ADMIN') {
    return [];
  }

  const query: Record<string, unknown> = {
    _id: { $ne: actor.id },
    status: 'active',
    deletedAt: null,
    'assignments.role': { $in: FACULTY_PORTAL_ROLES },
  };
  if (!isCollegeWideActor(actor)) {
    const deptIds = toObjectIds(manifest.departmentIds);
    const classIds = manifest.classIds;
    const scopeClauses: Array<Record<string, unknown>> = [];
    if (deptIds.length > 0) scopeClauses.push({ 'assignments.departmentId': { $in: deptIds } });
    if (classIds.length > 0) scopeClauses.push({ 'assignments.classId': { $in: classIds } });
    if (scopeClauses.length === 0) return [];
    query.$or = scopeClauses;
  }

  const [candidates, departments] = await Promise.all([
    User.find(query).select('-passwordHash').sort({ displayName: 1 }).limit(200).lean(),
    Department.find({ deletedAt: null }).select('code name').lean(),
  ]);
  const deptMap = new Map(departments.map((d) => [String(d._id), d]));

  return candidates
    .filter((candidate) => {
      const check = canAssignTaskTo(
        actor,
        {
          id: String(candidate._id),
          assignments: candidate.assignments.map((a) => ({
            role: a.role,
            departmentId: a.departmentId ? String(a.departmentId) : undefined,
            classId: a.classId ?? undefined,
          })),
        },
        policy,
      );
      return check.allowed;
    })
    .map((candidate) => {
      const role = resolveHighestFacultyRole(
        candidate.assignments.map((a) => ({
          role: a.role,
          departmentId: a.departmentId ? String(a.departmentId) : undefined,
          classId: a.classId ?? undefined,
          permissions: a.permissions,
        })),
      ) ?? 'STAFF';
      const primaryDept = candidate.assignments.find((a) => a.departmentId)?.departmentId;
      const dept = primaryDept ? deptMap.get(String(primaryDept)) : undefined;
      return {
        id: String(candidate._id),
        loginId: candidate.loginId,
        displayName: candidate.displayName,
        role,
        rank: ROLE_HIERARCHY_RANK[role],
        departmentId: primaryDept ? String(primaryDept) : null,
        departmentCode: dept?.code ?? '',
        departmentName: dept?.name ?? '',
      };
    });
}

/**
 * Purpose: Create a new FacultyTask while strictly enforcing hierarchy rank (assignerRank > assigneeRank) and department/class scope.
 * Inputs: Authenticated Actor, FacultyAccessPolicy, WorkspaceManifest, and validated task payload.
 * Outputs: Serialized newly created FacultyTask.
 * Side Effects: Inserts FacultyTask document and writes AuditLog record.
 */
export async function createFacultyTask(
  actor: Actor,
  policy: FacultyAccessPolicy,
  manifest: WorkspaceManifest,
  input: {
    title: string;
    description: string;
    priority: FacultyTaskPriority;
    category: FacultyTaskCategory;
    assignedToUserId: string;
    departmentId?: string;
    classId?: string;
    dueDate?: string;
  },
) {
  const assignee = await User.findOne({ _id: input.assignedToUserId, status: 'active', deletedAt: null })
    .select('-passwordHash')
    .lean();
  if (!assignee) {
    throw new FacultyServiceError(404, 'Selected recipient account not found or inactive.');
  }

  const check = canAssignTaskTo(
    actor,
    {
      id: String(assignee._id),
      assignments: assignee.assignments.map((a) => ({
        role: a.role,
        departmentId: a.departmentId ? String(a.departmentId) : undefined,
        classId: a.classId ?? undefined,
      })),
    },
    policy,
  );
  if (!check.allowed) {
    throw new FacultyServiceError(403, check.reason ?? 'You are not allowed to assign work to this user.');
  }

  const assigneeRole = resolveHighestFacultyRole(
    assignee.assignments.map((a) => ({
      role: a.role,
      departmentId: a.departmentId ? String(a.departmentId) : undefined,
      classId: a.classId ?? undefined,
      permissions: a.permissions,
    })),
  );
  if (!assigneeRole) {
    throw new FacultyServiceError(400, 'Recipient does not have a valid Faculty Portal role.');
  }

  const assigneeDeptId = extractDepartmentIds(
    assignee.assignments.map((a) => ({
      role: a.role,
      departmentId: a.departmentId ? String(a.departmentId) : undefined,
    })),
  )[0];
  const resolvedDeptId = input.departmentId ?? assigneeDeptId ?? manifest.departmentIds[0] ?? null;

  const task = await FacultyTask.create({
    title: input.title,
    description: input.description,
    priority: input.priority,
    category: input.category,
    status: 'pending',
    assignedByUserId: actor.id,
    assignedByName: actor.displayName,
    assignedByRole: manifest.highestRole,
    assignedByRank: manifest.hierarchyRank,
    assignedToUserId: assignee._id,
    assignedToName: assignee.displayName,
    assignedToRole: assigneeRole,
    assignedToRank: ROLE_HIERARCHY_RANK[assigneeRole],
    departmentId: resolvedDeptId && mongoose.isValidObjectId(resolvedDeptId) ? new mongoose.Types.ObjectId(resolvedDeptId) : null,
    classId: input.classId ? input.classId.trim().toUpperCase() : null,
    dueDate: input.dueDate ? new Date(input.dueDate) : null,
    updates: [
      {
        authorId: actor.id,
        authorName: actor.displayName,
        authorRole: manifest.highestRole,
        message: `Task assigned to ${assignee.displayName} (${assigneeRole}).`,
        createdAt: new Date(),
      },
    ],
  });

  await writeFacultyAudit(
    actor,
    'FACULTY_TASK_ASSIGNED',
    `Assigned task "${task.title}" to ${assignee.loginId} (${assigneeRole}).`,
    String(task._id),
    assignee.loginId,
    { assignerRole: manifest.highestRole, assigneeRole, departmentId: resolvedDeptId },
  );

  return serializeTask(task.toObject());
}

/**
 * Purpose: Transition a FacultyTask status respecting assignee vs assigner workflow permissions.
 * Inputs: Authenticated Actor, WorkspaceManifest, taskId, next status, and optional note.
 * Outputs: Updated serialized FacultyTask.
 * Side Effects: Mutates FacultyTask document and writes AuditLog record.
 */
export async function updateFacultyTaskStatus(
  actor: Actor,
  manifest: WorkspaceManifest,
  taskId: string,
  status: FacultyTaskStatus,
  note = '',
) {
  const task = await FacultyTask.findOne({ _id: taskId, deletedAt: null });
  if (!task) throw new FacultyServiceError(404, 'Task not found.');

  const isAssignee = String(task.assignedToUserId) === actor.id;
  const isAssigner = String(task.assignedByUserId) === actor.id;
  const isHigherAdmin = manifest.highestRole === 'IT_CELL_ADMIN' || manifest.hierarchyRank > task.assignedByRank;

  const assigneeAllowed: FacultyTaskStatus[] = ['in_progress', 'submitted'];
  const reviewerAllowed: FacultyTaskStatus[] = ['completed', 'revision_requested', 'cancelled'];

  if (assigneeAllowed.includes(status) && !isAssignee && !isHigherAdmin) {
    throw new FacultyServiceError(403, 'Only the assigned faculty member can move this task to in-progress or submitted.');
  }
  if (reviewerAllowed.includes(status) && !isAssigner && !isHigherAdmin) {
    throw new FacultyServiceError(403, 'Only the assigning authority or higher leadership can complete, revise, or cancel this task.');
  }

  task.status = status;
  if (status === 'submitted' && note) task.submissionNote = note;
  if (reviewerAllowed.includes(status) && note) task.reviewNote = note;
  if (status === 'completed') task.completedAt = new Date();
  task.updates.push({
    authorId: new mongoose.Types.ObjectId(actor.id),
    authorName: actor.displayName,
    authorRole: manifest.highestRole,
    message: note ? `Status changed to ${status.replaceAll('_', ' ')}: ${note}` : `Status changed to ${status.replaceAll('_', ' ')}.`,
    createdAt: new Date(),
  });
  await task.save();

  await writeFacultyAudit(
    actor,
    'FACULTY_TASK_STATUS_UPDATED',
    `Changed task "${task.title}" status to ${status}.`,
    String(task._id),
    task.title,
    { status },
  );

  return serializeTask(task.toObject());
}

/**
 * Purpose: Append a progress comment update to an authorized FacultyTask.
 * Inputs: Authenticated Actor, WorkspaceManifest, taskId, and message text.
 * Outputs: Updated serialized FacultyTask.
 * Side Effects: Updates FacultyTask.updates array.
 */
export async function addFacultyTaskUpdate(
  actor: Actor,
  manifest: WorkspaceManifest,
  taskId: string,
  message: string,
) {
  const task = await FacultyTask.findOne({ _id: taskId, deletedAt: null });
  if (!task) throw new FacultyServiceError(404, 'Task not found.');

  const isParticipant = String(task.assignedToUserId) === actor.id || String(task.assignedByUserId) === actor.id;
  const isDeptSupervisor =
    ['DEAN', 'HOD'].includes(manifest.highestRole) &&
    !!task.departmentId &&
    manifest.departmentIds.includes(String(task.departmentId));
  if (!isParticipant && !isDeptSupervisor && !isCollegeWideActor(actor)) {
    throw new FacultyServiceError(403, 'You do not have permission to comment on this task.');
  }

  task.updates.push({
    authorId: new mongoose.Types.ObjectId(actor.id),
    authorName: actor.displayName,
    authorRole: manifest.highestRole,
    message,
    createdAt: new Date(),
  });
  await task.save();
  return serializeTask(task.toObject());
}

/**
 * Purpose: Soft-delete a FacultyTask created by the actor (or higher admin/supervisor).
 * Inputs: Authenticated Actor, WorkspaceManifest, and taskId.
 * Outputs: Confirmation object.
 * Side Effects: Sets deletedAt/deletedBy on FacultyTask and writes AuditLog record.
 */
export async function archiveFacultyTask(actor: Actor, manifest: WorkspaceManifest, taskId: string) {
  const task = await FacultyTask.findOne({ _id: taskId, deletedAt: null });
  if (!task) throw new FacultyServiceError(404, 'Task not found.');

  const canArchive =
    String(task.assignedByUserId) === actor.id ||
    manifest.highestRole === 'IT_CELL_ADMIN' ||
    manifest.hierarchyRank > task.assignedByRank;
  if (!canArchive) {
    throw new FacultyServiceError(403, 'Only the assigning authority or higher leadership may archive this task.');
  }

  task.deletedAt = new Date();
  task.deletedBy = new mongoose.Types.ObjectId(actor.id);
  await task.save();
  await writeFacultyAudit(actor, 'FACULTY_TASK_ARCHIVED', `Archived task "${task.title}".`, String(task._id), task.title);
  return { archived: true };
}

/**
 * Purpose: Return the scoped Faculty & Staff directory with password hashes excluded.
 * Inputs: Authenticated Actor, WorkspaceManifest, and optional search query.
 * Outputs: Array of directory member summaries.
 * Side Effects: Reads User and Department collections.
 */
export async function listFacultyDirectory(actor: Actor, manifest: WorkspaceManifest, q = '') {
  if (!manifest.capabilities.directory.read) {
    throw new FacultyServiceError(403, 'Directory access is disabled for your role.');
  }

  const snapshot = await getHierarchySnapshot();
  const subordinateIds = Array.from(getSubordinateUserIds(snapshot, actor.id, manifest.hierarchyRank));
  if (!subordinateIds.length) return [];

  const filter: Record<string, unknown> = {
    _id: { $in: toObjectIds(subordinateIds) },
    status: 'active',
    deletedAt: null,
  };
  const escaped = escapeRegex(q.trim());
  if (escaped) {
    filter.$or = [
      { displayName: { $regex: escaped, $options: 'i' } },
      { loginId: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
    ];
  }

  const [users, departments] = await Promise.all([
    User.find(filter).select('-passwordHash').sort({ displayName: 1 }).limit(200).lean(),
    Department.find({ deletedAt: null }).select('code name').lean(),
  ]);
  const deptMap = new Map(departments.map((d) => [String(d._id), d]));

  return users
    .map((u) => {
      const role = resolveHighestFacultyRole(
        u.assignments.map((a) => ({
          role: a.role,
          departmentId: a.departmentId ? String(a.departmentId) : undefined,
          classId: a.classId ?? undefined,
          permissions: a.permissions,
        })),
      ) ?? 'STAFF';
      const primaryDept = u.assignments.find((a) => a.departmentId)?.departmentId;
      const dept = primaryDept ? deptMap.get(String(primaryDept)) : undefined;
      return {
        id: String(u._id),
        loginId: u.loginId,
        displayName: u.displayName,
        email: u.email ?? '',
        role,
        rank: ROLE_HIERARCHY_RANK[role],
        departmentCode: dept?.code ?? '',
        departmentName: dept?.name ?? '',
        classIds: extractClassIds(u.assignments.map((a) => ({ role: a.role, classId: a.classId ?? undefined }))),
      };
    })
    .filter((entry) => entry.rank < manifest.hierarchyRank);
}

/**
 * Purpose: Return scoped CourseOffering records for the actor's Faculty Portal workspace.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Array of course offering items.
 * Side Effects: Reads CourseOffering and Department collections.
 */
export async function listFacultyCourses(actor: Actor, manifest: WorkspaceManifest) {
  if (!manifest.capabilities.courses.read) {
    throw new FacultyServiceError(403, 'Course access is disabled for your role.');
  }
  const courses = await CourseOffering.find(buildCourseScopeFilter(actor, manifest))
    .sort({ semester: 1, classId: 1, courseCode: 1 })
    .limit(200)
    .lean();
  const deptIds = [...new Set(courses.map((c) => String(c.departmentId)))];
  const depts = deptIds.length > 0 ? await Department.find({ _id: { $in: toObjectIds(deptIds) } }).select('code name').lean() : [];
  const deptMap = new Map(depts.map((d) => [String(d._id), d]));

  return courses.map((c) => ({
    id: String(c._id),
    courseCode: c.courseCode,
    title: c.title,
    credits: c.credits,
    departmentId: String(c.departmentId),
    departmentCode: deptMap.get(String(c.departmentId))?.code ?? '',
    classId: c.classId,
    semester: c.semester,
    facultyName: c.facultyName,
    syllabusUrl: c.syllabusUrl ?? '',
  }));
}

/**
 * Purpose: Internal helper to list TimetableSlot records within actor scope.
 * Inputs: Authenticated Actor, WorkspaceManifest, and optional dayOfWeek filter.
 * Outputs: Array of timetable slot items.
 * Side Effects: Reads CourseOffering and TimetableSlot collections.
 */
async function listTimetableSlotsInternal(
  actor: Actor,
  manifest: WorkspaceManifest,
  options: { dayOfWeek?: string; classId?: string } = {},
) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (options.dayOfWeek) filter.dayOfWeek = options.dayOfWeek.toUpperCase();
  if (options.classId) filter.classId = options.classId.toUpperCase();

  if (!isCollegeWideActor(actor)) {
    const classSet = new Set(manifest.classIds);
    const courses = await CourseOffering.find(buildCourseScopeFilter(actor, manifest)).select('classId').lean();
    for (const c of courses) classSet.add(c.classId);
    if (manifest.highestRole === 'FACULTY' && actor.displayName) {
      filter.$or = [
        ...(classSet.size > 0 ? [{ classId: { $in: Array.from(classSet) } }] : []),
        { facultyName: { $regex: `^${escapeRegex(actor.displayName)}$`, $options: 'i' } },
      ];
    } else if (classSet.size > 0) {
      filter.classId = options.classId ? options.classId.toUpperCase() : { $in: Array.from(classSet) };
    } else {
      return [];
    }
  }

  const slots = await TimetableSlot.find(filter).sort({ dayOfWeek: 1, startTime: 1 }).limit(200).lean();
  return slots.map((s) => ({
    id: String(s._id),
    classId: s.classId,
    semester: s.semester,
    dayOfWeek: s.dayOfWeek,
    startTime: s.startTime,
    endTime: s.endTime,
    courseCode: s.courseCode,
    courseTitle: s.courseTitle,
    facultyName: s.facultyName,
    room: s.room,
    slotType: s.slotType,
  }));
}

/**
 * Purpose: Return scoped TimetableSlot items after checking capabilities.
 * Inputs: Authenticated Actor, WorkspaceManifest, optional day/class filters.
 * Outputs: Array of timetable slots.
 * Side Effects: Reads TimetableSlot.
 */
export async function listFacultyTimetable(
  actor: Actor,
  manifest: WorkspaceManifest,
  options: { dayOfWeek?: string; classId?: string } = {},
) {
  if (!manifest.capabilities.timetable.read) {
    throw new FacultyServiceError(403, 'Timetable access is disabled for your role.');
  }
  return listTimetableSlotsInternal(actor, manifest, options);
}

/**
 * Purpose: Return scoped StudentProfile roster for authorized faculty roles.
 * Inputs: Authenticated Actor, WorkspaceManifest, optional classId/search filter.
 * Outputs: Array of student summary items.
 * Side Effects: Reads StudentProfile collection.
 */
export async function listFacultyStudents(
  actor: Actor,
  manifest: WorkspaceManifest,
  options: { classId?: string; q?: string } = {},
) {
  if (!manifest.capabilities.students.read) {
    throw new FacultyServiceError(403, 'Student roster access is disabled for your role.');
  }
  const filter: Record<string, unknown> = await resolveStrictStudentScopeFilter(actor, manifest);
  if (options.classId) {
    const reqClass = options.classId.trim().toUpperCase();
    if (filter.classId && typeof filter.classId === 'object' && '$in' in (filter.classId as Record<string, unknown>)) {
      const allowed = ((filter.classId as { $in: string[] }).$in) ?? [];
      if (!allowed.includes(reqClass)) return [];
    }
    filter.classId = reqClass;
  }
  const escaped = escapeRegex((options.q ?? '').trim());
  if (escaped) {
    filter.$and = [
      {
        $or: [
          { fullName: { $regex: escaped, $options: 'i' } },
          { studentId: { $regex: escaped, $options: 'i' } },
          { rollNumber: { $regex: escaped, $options: 'i' } },
        ],
      },
    ];
  }

  const students = await StudentProfile.find(filter)
    .select('studentId rollNumber fullName avatarUrl program departmentCode classId semester academicYear admissionBatch status')
    .sort({ classId: 1, rollNumber: 1 })
    .limit(250)
    .lean();

  return students.map((s) => ({
    studentId: s.studentId,
    rollNumber: s.rollNumber,
    fullName: s.fullName,
    avatarUrl: s.avatarUrl ?? '',
    program: s.program ?? '',
    departmentCode: s.departmentCode,
    classId: s.classId,
    semester: s.semester,
    academicYear: s.academicYear,
    admissionBatch: s.admissionBatch ?? '',
    status: s.status,
  }));
}

/**
 * Purpose: Return a full non-sensitive Student Bio-Data Card (photo, college details, contact, attendance, and internal marks)
 * while strictly excluding residential address and any government documents and enforcing assigned-class/department scope.
 * Inputs: Authenticated Actor, WorkspaceManifest, and target studentId.
 * Outputs: Non-sensitive student card object.
 * Side Effects: Reads StudentProfile, AttendanceRecord, FacultyStudentMarks, and CourseOffering collections.
 */
export async function getFacultyStudentCard(
  actor: Actor,
  manifest: WorkspaceManifest,
  studentId: string,
) {
  if (!manifest.capabilities.students.read) {
    throw new FacultyServiceError(403, 'Student roster access is disabled for your role.');
  }
  const scopeFilter = await resolveStrictStudentScopeFilter(actor, manifest);
  const student = await StudentProfile.findOne({
    ...scopeFilter,
    studentId: studentId.trim(),
  })
    .select('studentId rollNumber fullName avatarUrl program departmentCode classId semester academicYear admissionBatch mentorName collegeEmail phone guardianContactName guardianPhone status')
    .lean();

  if (!student) {
    throw new FacultyServiceError(404, 'Student not found in your assigned class/course scope.');
  }

  const [attendanceRows, markRows] = await Promise.all([
    AttendanceRecord.find({ studentId: student.studentId })
      .select('courseOfferingId courseCode courseTitle semester attendedClasses totalClasses')
      .lean(),
    FacultyStudentMarks.find({ studentId: student.studentId.toUpperCase(), deletedAt: null })
      .select('courseOfferingId classId section semester assignmentMarks sessional1Marks sessional2Marks pptMarks attendancePercent attendanceMarks grandTotal grandMax')
      .lean(),
  ]);

  const courseIds = [...new Set(markRows.map((m) => String(m.courseOfferingId)))];
  const courseMap = new Map<string, { courseCode: string; title: string }>();
  if (courseIds.length > 0) {
    const courses = await CourseOffering.find({ _id: { $in: toObjectIds(courseIds) } })
      .select('_id courseCode title')
      .lean();
    for (const c of courses) {
      courseMap.set(String(c._id), { courseCode: c.courseCode, title: c.title });
    }
  }

  return {
    student: {
      studentId: student.studentId,
      rollNumber: student.rollNumber,
      fullName: student.fullName,
      avatarUrl: student.avatarUrl ?? '',
      program: student.program ?? '',
      departmentCode: student.departmentCode,
      classId: student.classId,
      semester: student.semester,
      academicYear: student.academicYear ?? '',
      admissionBatch: student.admissionBatch ?? '',
      mentorName: student.mentorName ?? '',
      collegeEmail: student.collegeEmail ?? '',
      phone: student.phone ?? '',
      guardianContactName: student.guardianContactName ?? '',
      guardianPhone: student.guardianPhone ?? '',
      status: student.status,
    },
    attendance: attendanceRows.map((r) => ({
      courseCode: r.courseCode,
      courseTitle: r.courseTitle,
      semester: r.semester,
      attendedClasses: r.attendedClasses,
      totalClasses: r.totalClasses,
      percent: r.totalClasses > 0 ? Math.round((r.attendedClasses / r.totalClasses) * 100) : 0,
    })),
    marks: markRows.map((m) => {
      const course = courseMap.get(String(m.courseOfferingId));
      return {
        courseCode: course?.courseCode ?? 'COURSE',
        courseTitle: course?.title ?? '',
        semester: m.semester,
        assignmentMarks: m.assignmentMarks,
        sessional1Marks: m.sessional1Marks,
        sessional2Marks: m.sessional2Marks,
        pptMarks: m.pptMarks,
        attendancePercent: m.attendancePercent,
        attendanceMarks: m.attendanceMarks,
        grandTotal: m.grandTotal,
        grandMax: m.grandMax,
      };
    }),
  };
}

/**
 * Purpose: Return attendance summary rows for courses in the actor's authorized scope.
 * Inputs: Authenticated Actor, WorkspaceManifest, optional courseOfferingId.
 * Outputs: Attendance record summaries.
 * Side Effects: Reads CourseOffering and AttendanceRecord.
 */
export async function listFacultyAttendance(
  actor: Actor,
  manifest: WorkspaceManifest,
  courseOfferingId?: string,
) {
  if (!manifest.capabilities.attendance.read) {
    throw new FacultyServiceError(403, 'Attendance access is disabled for your role.');
  }
  const courses = await CourseOffering.find(buildCourseScopeFilter(actor, manifest)).select('_id courseCode title classId semester').lean();
  const allowedCourseIds = courses.map((c) => String(c._id));
  if (!allowedCourseIds.length) return [];

  const targetIds = courseOfferingId && allowedCourseIds.includes(courseOfferingId)
    ? [new mongoose.Types.ObjectId(courseOfferingId)]
    : allowedCourseIds.map((id) => new mongoose.Types.ObjectId(id));

  const records = await AttendanceRecord.find({ courseOfferingId: { $in: targetIds }, deletedAt: null })
    .sort({ updatedAt: -1 })
    .limit(300)
    .lean();

  return records.map((r) => ({
    id: String(r._id),
    studentId: r.studentId,
    courseOfferingId: String(r.courseOfferingId),
    courseCode: r.courseCode,
    courseTitle: r.courseTitle,
    semester: r.semester,
    totalClasses: r.totalClasses,
    attendedClasses: r.attendedClasses,
    percentage: r.totalClasses > 0 ? Math.round((r.attendedClasses / r.totalClasses) * 100) : 0,
  }));
}

/**
 * Purpose: Mark daily attendance for a scoped course offering when capabilities.attendance.write is enabled.
 * Inputs: Authenticated Actor, WorkspaceManifest, courseOfferingId, date string, and student status entries.
 * Outputs: Count of updated student records.
 * Side Effects: Upserts AttendanceRecord counters and writes AuditLog event.
 */
export async function markFacultyAttendance(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: {
    courseOfferingId: string;
    date: string;
    entries: Array<{ studentId: string; status: 'present' | 'absent' | 'late' }>;
  },
) {
  if (!manifest.capabilities.attendance.write) {
    throw new FacultyServiceError(403, 'Attendance marking is disabled for your role under the Admin policy.');
  }
  const course = await CourseOffering.findOne({ _id: input.courseOfferingId, ...buildCourseScopeFilter(actor, manifest) }).lean();
  if (!course) {
    throw new FacultyServiceError(403, 'Course offering not found in your authorized scope.');
  }

  let updated = 0;
  for (const entry of input.entries) {
    const attendedDelta = entry.status === 'present' || entry.status === 'late' ? 1 : 0;
    await AttendanceRecord.findOneAndUpdate(
      { studentId: entry.studentId.toUpperCase(), courseOfferingId: course._id, deletedAt: null },
      {
        $setOnInsert: {
          courseCode: course.courseCode,
          courseTitle: course.title,
          semester: course.semester,
        },
        $inc: {
          totalClasses: 1,
          attendedClasses: attendedDelta,
        },
      },
      { upsert: true, new: true },
    );
    updated += 1;
  }

  await writeFacultyAudit(
    actor,
    'FACULTY_ATTENDANCE_MARKED',
    `Marked attendance for ${course.courseCode} (${input.date}) across ${updated} students.`,
    String(course._id),
    course.courseCode,
    { date: input.date, count: updated },
  );

  return { updated, courseCode: course.courseCode, date: input.date };
}

/**
 * Purpose: List StudentAssignment records belonging to courses in the actor's scope.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Array of assignment summaries.
 * Side Effects: Reads CourseOffering and StudentAssignment.
 */
export async function listFacultyAssignments(actor: Actor, manifest: WorkspaceManifest) {
  if (!manifest.capabilities.assignments.read) {
    throw new FacultyServiceError(403, 'Assignments access is disabled for your role.');
  }
  const courses = await CourseOffering.find(buildCourseScopeFilter(actor, manifest)).select('_id').lean();
  const ids = courses.map((c) => c._id);
  if (!ids.length) return [];

  const items = await StudentAssignment.find({ courseOfferingId: { $in: ids }, deletedAt: null })
    .sort({ dueDate: 1 })
    .limit(150)
    .lean();

  return items.map((a) => ({
    id: String(a._id),
    courseOfferingId: String(a.courseOfferingId),
    courseCode: a.courseCode,
    courseTitle: a.courseTitle,
    classId: a.classId,
    semester: a.semester,
    title: a.title,
    description: a.description ?? '',
    dueDate: a.dueDate.toISOString(),
    maxMarks: a.maxMarks,
  }));
}

/**
 * Purpose: Create a new StudentAssignment for a scoped CourseOffering.
 * Inputs: Authenticated Actor, WorkspaceManifest, and validated assignment payload.
 * Outputs: Created assignment summary.
 * Side Effects: Inserts StudentAssignment and writes AuditLog record.
 */
export async function createFacultyAssignment(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: {
    courseOfferingId: string;
    title: string;
    description: string;
    dueDate: string;
    maxMarks: number;
  },
) {
  if (!manifest.capabilities.assignments.write) {
    throw new FacultyServiceError(403, 'Creating assignments is disabled for your role under the Admin policy.');
  }
  const course = await CourseOffering.findOne({ _id: input.courseOfferingId, ...buildCourseScopeFilter(actor, manifest) }).lean();
  if (!course) {
    throw new FacultyServiceError(403, 'Course offering not found in your authorized scope.');
  }

  const created = await StudentAssignment.create({
    courseOfferingId: course._id,
    courseCode: course.courseCode,
    courseTitle: course.title,
    classId: course.classId,
    semester: course.semester,
    title: input.title,
    description: input.description,
    dueDate: new Date(input.dueDate),
    maxMarks: input.maxMarks,
  });

  await writeFacultyAudit(
    actor,
    'FACULTY_ASSIGNMENT_CREATED',
    `Created assignment "${created.title}" for ${course.courseCode}.`,
    String(created._id),
    course.courseCode,
  );

  return {
    id: String(created._id),
    title: created.title,
    courseCode: created.courseCode,
    dueDate: created.dueDate.toISOString(),
  };
}

/**
 * Purpose: Internal helper to fetch announcements visible within actor scope.
 * Inputs: Authenticated Actor, WorkspaceManifest, and limit.
 * Outputs: Array of announcement DTOs.
 * Side Effects: Reads StudentAnnouncement collection.
 */
async function listAnnouncementsInternal(actor: Actor, manifest: WorkspaceManifest, limit = 50) {
  const filter: Record<string, unknown> = { deletedAt: null };
  if (!isCollegeWideActor(actor)) {
    const clauses: Array<Record<string, unknown>> = [{ audienceScope: 'all' }];
    const deptIds = toObjectIds(manifest.departmentIds);
    if (deptIds.length > 0) clauses.push({ audienceScope: 'department', departmentId: { $in: deptIds } });
    if (manifest.classIds.length > 0) clauses.push({ audienceScope: 'class', classId: { $in: manifest.classIds } });
    filter.$or = clauses;
  }

  const items = await StudentAnnouncement.find(filter).sort({ publishedAt: -1 }).limit(limit).lean();
  return items.map((n) => ({
    id: String(n._id),
    title: n.title,
    message: n.message,
    category: n.category,
    tone: n.tone,
    audienceScope: n.audienceScope,
    publishedAt: n.publishedAt.toISOString(),
  }));
}

/**
 * Purpose: Return announcements visible to the actor.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Array of announcements.
 * Side Effects: Reads StudentAnnouncement.
 */
export async function listFacultyAnnouncements(actor: Actor, manifest: WorkspaceManifest) {
  if (!manifest.capabilities.announcements.read) {
    throw new FacultyServiceError(403, 'Announcements access is disabled for your role.');
  }
  return listAnnouncementsInternal(actor, manifest, 80);
}

/**
 * Purpose: Publish an announcement within the actor's authorized audience scope.
 * Inputs: Authenticated Actor, WorkspaceManifest, and validated announcement payload.
 * Outputs: Published announcement summary.
 * Side Effects: Inserts StudentAnnouncement and writes AuditLog record.
 */
export async function createFacultyAnnouncement(
  actor: Actor,
  manifest: WorkspaceManifest,
  input: {
    title: string;
    message: string;
    category: 'academic' | 'exam' | 'campus' | 'general';
    tone: 'info' | 'warning';
    audienceScope: 'all' | 'department' | 'class';
    departmentId?: string;
    classId?: string;
  },
) {
  if (!manifest.capabilities.announcements.write) {
    throw new FacultyServiceError(403, 'Publishing announcements is disabled for your role under the Admin policy.');
  }
  if (input.audienceScope === 'all' && !isCollegeWideActor(actor)) {
    throw new FacultyServiceError(403, 'Only Principal or IT Cell Admin may publish college-wide announcements.');
  }
  const targetDeptId = input.audienceScope === 'department' ? (input.departmentId ?? manifest.departmentIds[0]) : undefined;
  if (input.audienceScope === 'department' && (!targetDeptId || (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(targetDeptId)))) {
    throw new FacultyServiceError(403, 'You can only publish department notices for your assigned department.');
  }

  const created = await StudentAnnouncement.create({
    title: input.title,
    message: input.message,
    category: input.category,
    tone: input.tone,
    audienceScope: input.audienceScope,
    departmentId: targetDeptId && mongoose.isValidObjectId(targetDeptId) ? new mongoose.Types.ObjectId(targetDeptId) : null,
    classId: input.audienceScope === 'class' && input.classId ? input.classId.toUpperCase() : null,
    publishedAt: new Date(),
  });

  await writeFacultyAudit(actor, 'FACULTY_ANNOUNCEMENT_PUBLISHED', `Published notice "${created.title}".`, String(created._id), created.title);

  // Email published announcement to active scoped students & faculty (non-blocking, capped safely).
  if (process.env.BREVO_API_KEY?.trim() || process.env.EMAIL_WEBHOOK_URL?.trim()) {
    const userQuery: Record<string, unknown> = { status: 'active', deletedAt: null, email: { $ne: '' } };
    if (input.audienceScope === 'department' && targetDeptId && mongoose.isValidObjectId(targetDeptId)) {
      userQuery['assignments.departmentId'] = new mongoose.Types.ObjectId(targetDeptId);
      userQuery['assignments.role'] = { $in: ['STUDENT', 'FACULTY', 'CLASS_MENTOR', 'HOD'] };
    } else if (input.audienceScope === 'class' && input.classId) {
      userQuery['assignments.classId'] = input.classId.toUpperCase();
      userQuery['assignments.role'] = { $in: ['STUDENT', 'CLASS_MENTOR', 'FACULTY'] };
    } else {
      userQuery['assignments.role'] = { $in: ['STUDENT', 'FACULTY', 'CLASS_MENTOR', 'HOD'] };
    }
    const portalUrl = `${resolveErpPublicUrl()}/erp`;
    void User.find(userQuery)
      .select('displayName email')
      .limit(250)
      .lean()
      .then((recipients) =>
        Promise.allSettled(
          recipients
            .filter((r) => typeof r.email === 'string' && r.email.includes('@'))
            .map((r) =>
              enqueueNotificationOutbox({
                recipientName: r.displayName || 'CampusOS User',
                email: r.email as string,
                subject: `[${input.category.toUpperCase()}] ${input.title}`,
                message: [
                  `Hello ${r.displayName || 'User'},`,
                  input.message,
                  `Open ${portalUrl} for full details.`,
                ].join('\n\n'),
                preferredChannel: 'email',
              }),
            ),
        ),
      )
      .catch(() => undefined);
  }

  return { id: String(created._id), title: created.title };
}

/**
 * Purpose: List student gatepass requests inside the actor's authorized scope.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Array of gatepass requests enriched with student name/class.
 * Side Effects: Reads StudentProfile and GatepassRequest.
 */
export async function listFacultyGatepasses(actor: Actor, manifest: WorkspaceManifest) {
  if (!manifest.capabilities.gatepasses.read) {
    throw new FacultyServiceError(403, 'Gate pass access is disabled for your role.');
  }
  const strictStudentFilter = await resolveStrictStudentScopeFilter(actor, manifest);
  const students = await StudentProfile.find(strictStudentFilter)
    .select('studentId fullName classId rollNumber')
    .lean();
  const studentMap = new Map(students.map((s) => [s.studentId, s]));
  const ids = students.map((s) => s.studentId);
  if (!isCollegeWideActor(actor) && ids.length === 0) return [];

  const filter: Record<string, unknown> = { deletedAt: null };
  if (!isCollegeWideActor(actor)) filter.studentId = { $in: ids };

  const requests = await GatepassRequest.find(filter).sort({ createdAt: -1 }).limit(120).lean();
  return requests.map((r) => {
    const student = studentMap.get(r.studentId);
    return {
      id: String(r._id),
      studentId: r.studentId,
      studentName: student?.fullName ?? r.studentId,
      classId: student?.classId ?? '',
      passType: r.passType,
      destination: r.destination,
      reason: r.reason,
      outDate: r.outDate.toISOString(),
      returnDate: r.returnDate.toISOString(),
      status: r.status,
      remarks: r.remarks ?? '',
    };
  });
}

/**
 * Purpose: Approve or reject a student gatepass request inside the actor's authorized scope.
 * Inputs: Authenticated Actor, WorkspaceManifest, gatepass ID, status ('approved' | 'rejected'), and optional remarks.
 * Outputs: Updated gatepass summary.
 * Side Effects: Updates GatepassRequest and writes AuditLog event.
 */
export async function decideFacultyGatepass(
  actor: Actor,
  manifest: WorkspaceManifest,
  gatepassId: string,
  status: 'approved' | 'rejected',
  remarks = '',
) {
  if (!manifest.capabilities.gatepasses.approve) {
    throw new FacultyServiceError(403, 'Approving gate passes is disabled for your role under the Admin policy.');
  }
  const reqDoc = await GatepassRequest.findOne({ _id: gatepassId, deletedAt: null });
  if (!reqDoc) throw new FacultyServiceError(404, 'Gate pass request not found.');

  if (!isCollegeWideActor(actor)) {
    const strictStudentFilter = await resolveStrictStudentScopeFilter(actor, manifest);
    const inScope = await StudentProfile.exists({ studentId: reqDoc.studentId, ...strictStudentFilter });
    if (!inScope) throw new FacultyServiceError(403, 'This student is outside your authorized department or class scope.');
  }

  reqDoc.status = status;
  reqDoc.remarks = remarks;
  await reqDoc.save();
  await writeFacultyAudit(
    actor,
    `FACULTY_GATEPASS_${status.toUpperCase()}`,
    `${status === 'approved' ? 'Approved' : 'Rejected'} gate pass for ${reqDoc.studentId}.`,
    String(reqDoc._id),
    reqDoc.studentId,
  );
  return { id: String(reqDoc._id), status: reqDoc.status };
}

/**
 * Purpose: Generate a lightweight scoped operational report summary for HOD/Dean/Principal/Admin roles.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Report metrics object covering task completion, students, courses, and gatepasses.
 * Side Effects: Performs read-only aggregations.
 */
export async function getFacultyReportSummary(actor: Actor, manifest: WorkspaceManifest) {
  if (!manifest.capabilities.reports.read) {
    throw new FacultyServiceError(403, 'Reports access is disabled for your role.');
  }
  const taskFilter: Record<string, unknown> = { deletedAt: null };
  if (!isCollegeWideActor(actor)) {
    taskFilter.departmentId = { $in: toObjectIds(manifest.departmentIds) };
  }

  const strictStudentFilter = await resolveStrictStudentScopeFilter(actor, manifest);
  const [taskCounts, studentsCount, coursesCount, pendingGatepasses] = await Promise.all([
    FacultyTask.aggregate<{ _id: string; count: number }>([
      { $match: taskFilter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    StudentProfile.countDocuments(strictStudentFilter),
    CourseOffering.countDocuments(buildCourseScopeFilter(actor, manifest)),
    countPendingGatepassesInScope(actor, manifest),
  ]);

  const byStatus = Object.fromEntries(taskCounts.map((t) => [t._id, t.count]));
  return {
    scopeSummary: manifest.scopeSummary,
    studentsCount,
    coursesCount,
    pendingGatepasses,
    tasks: {
      pending: byStatus.pending ?? 0,
      in_progress: byStatus.in_progress ?? 0,
      submitted: byStatus.submitted ?? 0,
      completed: byStatus.completed ?? 0,
      revision_requested: byStatus.revision_requested ?? 0,
      cancelled: byStatus.cancelled ?? 0,
    },
    canExport: Boolean(manifest.capabilities.reports.export),
  };
}
