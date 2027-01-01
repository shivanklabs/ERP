import { Types } from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { getAccessibleClassKeys, getHierarchySnapshot, matchesStudentGroupKeys } from '../../../../shared/auth/backend/hierarchyGraph.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { cancelOutboxByBroadcast, enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { CourseTeachingBinding } from '../../../shivank-faculty/database/models/CourseTeachingBinding.js';
import { CommGroup, type CommGroupType } from '../../database/models/CommGroup.js';
import { CommGroupMessage } from '../../database/models/CommGroupMessage.js';
import {
  CommBroadcast,
  type BroadcastCategory,
  type BroadcastPriority,
  type BroadcastStatus,
} from '../../database/models/CommBroadcast.js';
import { deanCoversDepartment, deriveActorScope, type ActorScope } from './policy.js';
import { CommServiceError, hydrateActorContext } from './service.js';
import { dispatchHighPriorityNotice } from './externalDispatch.js';
import { emitToUsers } from './wsHub.js';

/**
 * Purpose: Generate a unique readable code with prefix (GRP or NTC).
 * Inputs: Prefix string.
 * Outputs: Formatted code string.
 * Side Effects: None.
 */
function makeCode(prefix: string): string {
  return `${prefix}-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
}

/**
 * Purpose: Determine whether an actor can create or administer official class groups inside a department.
 * Inputs: ActorScope and target departmentId.
 * Outputs: Boolean true when authorized.
 * Side Effects: None.
 */
function canManageDepartmentGroup(scope: ActorScope, departmentId: string): boolean {
  if (scope.isAdmin || scope.isPrincipal) return true;
  if (deanCoversDepartment(scope, departmentId)) return true;
  if (scope.isHod && scope.hodDepartmentIds.includes(departmentId)) return true;
  if (scope.isFaculty && scope.facultyDepartmentIds.includes(departmentId)) return true;
  return false;
}

/**
 * Purpose: Determine whether an actor can approve/reject official department broadcasts/datesheets.
 * Inputs: ActorScope and target departmentId.
 * Outputs: Boolean true for HOD of that department, covering Dean, Principal, or IT Cell Admin.
 * Side Effects: None.
 */
function canApproveDepartmentBroadcast(scope: ActorScope, departmentId: string): boolean {
  if (scope.isAdmin || scope.isPrincipal) return true;
  if (deanCoversDepartment(scope, departmentId)) return true;
  if (scope.isHod && scope.hodDepartmentIds.includes(departmentId)) return true;
  return false;
}

/**
 * Purpose: Record group/broadcast governance events in AuditLog without blocking real-time delivery.
 * Inputs: actorId, actorLoginId, action code, targetId, targetLabel, and summary string.
 * Outputs: Promise<void>.
 * Side Effects: Inserts AuditLog document.
 */
async function logGovernance(
  actorId: string,
  actorLoginId: string,
  action: string,
  targetId: string,
  targetLabel: string,
  summary: string,
): Promise<void> {
  try {
    await AuditLog.create({
      action: action.slice(0, 64),
      actorId: new Types.ObjectId(actorId),
      actorLabel: actorLoginId.slice(0, 40),
      targetId: targetId.slice(0, 80),
      targetLabel: targetLabel.slice(0, 80),
      summary: summary.slice(0, 240),
    });
  } catch {
    // Non-blocking audit persistence.
  }
}

/**
 * Purpose: Check whether an actor is strictly a student account without any faculty, leadership, or staff privilege.
 * Inputs: ActorScope.
 * Outputs: Boolean true when the actor must be blocked from staff-only official groups.
 * Side Effects: None.
 */
function isStudentOnly(scope: ActorScope): boolean {
  return (
    scope.isStudent &&
    !scope.isAdmin &&
    !scope.isPrincipal &&
    !scope.isDean &&
    !scope.isHod &&
    !scope.isFaculty &&
    !scope.isExamAdmin &&
    !scope.isFinanceStaff &&
    !scope.isLibrarian
  );
}

/**
 * Purpose: Collect normalized class/section keys assigned to a faculty member via User assignments or active CourseTeachingBinding rows.
 * Inputs: actorId string and assignment list from hydrated actor context.
 * Outputs: Set of uppercase class/section keys (e.g., 'BCA-FSD', 'BCA-FSD-A').
 * Side Effects: Reads active CourseTeachingBinding documents.
 */
/**
 * Purpose: Collect normalized class/section and bound course keys assigned to a faculty member via User assignments or active CourseTeachingBinding rows.
 * Inputs: actorId string and assignment list from hydrated actor context.
 * Outputs: Set of uppercase class/section/course keys (e.g., 'BCA01', 'BCA01-A', 'MATH101', 'MATHEMATICS').
 * Side Effects: Reads active CourseTeachingBinding and CourseOffering documents.
 */
async function resolveFacultyAssignedClassKeys(
  actorId: string,
  assignments: Array<{ classId?: string }>,
): Promise<Set<string>> {
  const snapshot = await getHierarchySnapshot();
  const explicitClassIds = assignments
    .map((a) => a.classId?.trim() ?? '')
    .filter(Boolean);
  return getAccessibleClassKeys(snapshot, actorId, explicitClassIds);
}

/**
 * Purpose: Determine whether a student class group matches any class/subject assigned to a faculty member.
 * Inputs: group type/classLabel/name and normalized faculty class key set.
 * Outputs: Boolean true when the faculty teaches that class.
 * Side Effects: None.
 */
function groupMatchesFacultyClass(
  groupType: CommGroupType,
  classLabel: string,
  name: string,
  classKeys: Set<string>,
): boolean {
  return matchesStudentGroupKeys(groupType, classLabel, name, classKeys);
}

/**
 * Purpose: List official class/batch and faculty staff groups visible to the authenticated actor.
 * Inputs: Actor from sessionAuth and optional groupType filter.
 * Outputs: Array of group summaries with groupType, membership state, join-request status, and HOD review queue.
 * Side Effects: Reads CommGroup/Department/CourseTeachingBinding and auto-enrolls faculty into matching assigned-class student groups.
 */
export async function listGroups(actor: Actor, filters?: { groupType?: CommGroupType }) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const studentOnly = isStudentOnly(scope);
  const isStaffFaculty = !studentOnly && (scope.isFaculty || scope.isHod || scope.isDean);
  const query: Record<string, unknown> = { deletedAt: null };

  // Enforce strict backend isolation: students can never see official faculty-only groups.
  if (studentOnly) {
    if (filters?.groupType === 'FACULTY_OFFICIAL') {
      return [];
    }
    query.groupType = { $ne: 'FACULTY_OFFICIAL' };
  } else if (filters?.groupType === 'FACULTY_OFFICIAL') {
    query.groupType = 'FACULTY_OFFICIAL';
  } else if (filters?.groupType === 'STUDENT_CHAT') {
    query.groupType = { $ne: 'FACULTY_OFFICIAL' };
  }

  const facultyClassKeys = isStaffFaculty
    ? await resolveFacultyAssignedClassKeys(ctx.id, ctx.assignments)
    : new Set<string>();

  if (!scope.isAdmin && !scope.isPrincipal) {
    const actorOid = new Types.ObjectId(ctx.id);
    const orClauses: Array<Record<string, unknown>> = [{ memberIds: actorOid }, { adminIds: actorOid }];
    const managedDepts = [...scope.hodDepartmentIds, ...(scope.isInstitutionalDean ? [] : scope.deanDepartmentIds)];
    if (scope.isInstitutionalDean) {
      // Institutional Dean sees all official class and faculty groups.
      delete query.memberIds;
    } else {
      if (managedDepts.length > 0) {
        orClauses.push({ departmentId: { $in: managedDepts.map((id) => new Types.ObjectId(id)) } });
      }
      // Show department FACULTY_OFFICIAL groups (for request-to-join) and assigned-class STUDENT_CHAT groups to faculty.
      if (isStaffFaculty && scope.facultyDepartmentIds.length > 0) {
        const facultyDeptOids = scope.facultyDepartmentIds
          .filter((id) => Types.ObjectId.isValid(id))
          .map((id) => new Types.ObjectId(id));
        if (facultyDeptOids.length > 0) {
          orClauses.push({
            groupType: 'FACULTY_OFFICIAL',
            departmentId: { $in: facultyDeptOids },
          });
          if (facultyClassKeys.size > 0) {
            orClauses.push({
              groupType: { $ne: 'FACULTY_OFFICIAL' },
              departmentId: { $in: facultyDeptOids },
            });
          }
        }
      }
      query.$or = orClauses;
    }
  }

  const [groups, departments] = await Promise.all([
    CommGroup.find(query).sort({ lastMessageAt: -1 }).limit(100).lean(),
    Department.find({ deletedAt: null }).select('_id code name').lean(),
  ]);
  const deptMap = new Map(departments.map((d) => [String(d._id), { code: d.code, name: d.name }]));

  const results: Array<{
    id: string;
    groupCode: string;
    groupType: CommGroupType;
    name: string;
    classLabel: string;
    description: string;
    departmentId: string;
    department: { code: string; name: string } | null;
    announcementOnly: boolean;
    memberCount: number;
    lastMessagePreview: string;
    lastMessageAt: Date;
    messageCount: number;
    canPost: boolean;
    isGroupAdmin: boolean;
    isMember: boolean;
    joinRequestStatus: 'NONE' | 'PENDING';
    pendingJoinRequestCount: number;
    joinRequests?: Array<{
      userId: string;
      loginId: string;
      displayName: string;
      role: string;
      note: string;
      requestedAt: Date;
    }>;
  }> = [];

  const autoJoinIds: Types.ObjectId[] = [];
  const hodEnrollGroupIds: Types.ObjectId[] = [];

  for (const g of groups) {
    const deptId = String(g.departmentId);
    const groupType: CommGroupType = g.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT';
    const isDeptHod = scope.isHod && scope.hodDepartmentIds.includes(deptId);
    const isGroupAdmin = g.adminIds.some((id) => String(id) === ctx.id) || canApproveDepartmentBroadcast(scope, deptId);
    const isStoredMember = g.memberIds.some((id) => String(id) === ctx.id);
    const isCreator = String(g.createdById) === ctx.id;
    const alreadyMember = isStoredMember || isGroupAdmin;
    const matchesClass = groupMatchesFacultyClass(groupType, g.classLabel ?? '', g.name ?? '', facultyClassKeys);

    // Ensure department HOD is always persisted as a default member + admin of every group in their department.
    if (isDeptHod && (!isStoredMember || !g.adminIds.some((id) => String(id) === ctx.id))) {
      hodEnrollGroupIds.push(g._id as Types.ObjectId);
    }

    // Strict class/course scoping for regular FACULTY on STUDENT_CHAT groups:
    // only show student groups matching their assigned class/course (or ones they created).
    const isRegularFacultyOnly =
      groupType === 'STUDENT_CHAT' &&
      !studentOnly &&
      !scope.isAdmin &&
      !scope.isPrincipal &&
      !deanCoversDepartment(scope, deptId) &&
      !isDeptHod &&
      !isCreator;
    if (isRegularFacultyOnly && !matchesClass) {
      continue;
    }

    let isMember = alreadyMember;
    if (!alreadyMember && matchesClass) {
      autoJoinIds.push(g._id as Types.ObjectId);
      isMember = true;
    }

    // Do not expose unrelated student class groups to faculty who are neither members nor assigned to that class.
    if (!isMember && groupType !== 'FACULTY_OFFICIAL' && !isGroupAdmin) {
      continue;
    }

    const rawRequests = Array.isArray(g.joinRequests) ? g.joinRequests : [];
    const hasPendingRequest = rawRequests.some((r) => String(r.userId) === ctx.id);

    results.push({
      id: String(g._id),
      groupCode: g.groupCode,
      groupType,
      name: g.name,
      classLabel: g.classLabel,
      description: g.description,
      departmentId: deptId,
      department: deptMap.get(deptId) ?? null,
      announcementOnly: g.announcementOnly,
      memberCount: g.memberIds.length + (!alreadyMember && matchesClass ? 1 : 0),
      lastMessagePreview: g.lastMessagePreview,
      lastMessageAt: g.lastMessageAt,
      messageCount: g.messageCount,
      canPost: isMember && (!g.announcementOnly || isGroupAdmin),
      isGroupAdmin,
      isMember,
      joinRequestStatus: hasPendingRequest ? 'PENDING' : 'NONE',
      pendingJoinRequestCount: isGroupAdmin ? rawRequests.length : 0,
      ...(isGroupAdmin
        ? {
            joinRequests: rawRequests.map((r) => ({
              userId: String(r.userId),
              loginId: r.loginId,
              displayName: r.displayName,
              role: r.role,
              note: r.note ?? '',
              requestedAt: r.requestedAt,
            })),
          }
        : {}),
    });
  }

  if (autoJoinIds.length > 0 && Types.ObjectId.isValid(ctx.id)) {
    const actorOid = new Types.ObjectId(ctx.id);
    try {
      await CommGroup.updateMany(
        { _id: { $in: autoJoinIds } },
        { $addToSet: { memberIds: actorOid }, $pull: { joinRequests: { userId: actorOid } } },
      );
    } catch {
      // Non-fatal: keep returning visible group list if background auto-join fails transiently.
    }
  }
  if (hodEnrollGroupIds.length > 0 && Types.ObjectId.isValid(ctx.id)) {
    const actorOid = new Types.ObjectId(ctx.id);
    try {
      await CommGroup.updateMany(
        { _id: { $in: hodEnrollGroupIds } },
        { $addToSet: { memberIds: actorOid, adminIds: actorOid }, $pull: { joinRequests: { userId: actorOid } } },
      );
    } catch {
      // Non-fatal HOD default enrollment sync.
    }
  }

  return results;
}

/**
 * Purpose: Create a student chit-chat group or official faculty-only group and auto-enroll scoped members when requested.
 * Inputs: Actor and validated createGroup payload.
 * Outputs: Created group summary DTO.
 * Side Effects: Persists CommGroup, logs audit event, emits WS group:created to enrolled members.
 */
export async function createGroup(
  actor: Actor,
  input: {
    groupType?: CommGroupType;
    name: string;
    classLabel: string;
    description: string;
    departmentId: string;
    announcementOnly: boolean;
    autoIncludeDepartmentStudents: boolean;
    memberIds: string[];
  },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const groupType: CommGroupType = input.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT';

  if (groupType === 'FACULTY_OFFICIAL' && isStudentOnly(scope)) {
    throw new CommServiceError(403, 'Students cannot create or access official faculty groups.');
  }

  if (!canManageDepartmentGroup(scope, input.departmentId)) {
    throw new CommServiceError(403, 'Only Faculty, HOD, Dean, Principal, or IT Cell Admin of this department can create an official class group.');
  }

  const department = await Department.findOne({ _id: input.departmentId, deletedAt: null }).select('_id code hodUserId').lean();
  if (!department) throw new CommServiceError(404, 'Department not found.');

  const memberSet = new Set<string>([ctx.id, ...input.memberIds]);
  const adminSet = new Set<string>([ctx.id]);

  // Always enroll department HOD(s) as default member and admin of every group in their department.
  if (department.hodUserId) {
    memberSet.add(String(department.hodUserId));
    adminSet.add(String(department.hodUserId));
  }
  const deptHods = await User.find({
    status: 'active',
    deletedAt: null,
    assignments: { $elemMatch: { departmentId: new Types.ObjectId(input.departmentId), role: 'HOD' } },
  })
    .select('_id')
    .lean();
  for (const hod of deptHods) {
    memberSet.add(String(hod._id));
    adminSet.add(String(hod._id));
  }

  if (input.autoIncludeDepartmentStudents) {
    if (groupType === 'FACULTY_OFFICIAL') {
      const deptUsers = await User.find({
        status: 'active',
        deletedAt: null,
        assignments: {
          $elemMatch: {
            departmentId: new Types.ObjectId(input.departmentId),
            role: { $in: ['FACULTY', 'CLASS_MENTOR', 'HOD', 'DEAN'] },
          },
        },
      })
        .select('_id')
        .limit(500)
        .lean();
      for (const user of deptUsers) memberSet.add(String(user._id));
    } else {
      // For student groups, auto-include active students of the department (and class-matching students when classLabel is given),
      // while faculty are added strictly by class/course assignment (plus department HOD already added above).
      const studentMatch: Record<string, unknown> = {
        departmentId: new Types.ObjectId(input.departmentId),
        role: 'STUDENT',
      };
      const deptStudents = await User.find({
        status: 'active',
        deletedAt: null,
        assignments: { $elemMatch: studentMatch },
      })
        .select('_id')
        .limit(500)
        .lean();
      for (const user of deptStudents) memberSet.add(String(user._id));

      const normalizedClass = input.classLabel.trim().toUpperCase();
      if (normalizedClass) {
        const classBindings = await CourseTeachingBinding.find({
          departmentId: new Types.ObjectId(input.departmentId),
          classId: normalizedClass,
          status: 'active',
          deletedAt: null,
        })
          .select('currentFacultyUserId')
          .lean();
        for (const b of classBindings) {
          if (b.currentFacultyUserId) memberSet.add(String(b.currentFacultyUserId));
        }
      }
    }
  }

  const groupCode = makeCode(groupType === 'FACULTY_OFFICIAL' ? 'FGP' : 'GRP');
  const now = new Date();
  const group = await CommGroup.create({
    groupCode,
    groupType,
    name: input.name,
    classLabel: input.classLabel,
    description: input.description,
    departmentId: new Types.ObjectId(input.departmentId),
    createdById: new Types.ObjectId(ctx.id),
    createdByName: ctx.displayName,
    announcementOnly: input.announcementOnly,
    adminIds: Array.from(adminSet).map((id) => new Types.ObjectId(id)),
    memberIds: Array.from(memberSet).map((id) => new Types.ObjectId(id)),
    lastMessagePreview:
      groupType === 'FACULTY_OFFICIAL'
        ? `Official faculty group created by ${ctx.displayName}`
        : `Student chat group created by ${ctx.displayName}`,
    lastMessageAt: now,
    messageCount: 0,
  });

  await logGovernance(
    ctx.id,
    ctx.loginId,
    groupType === 'FACULTY_OFFICIAL' ? 'COMM_FACULTY_GROUP_CREATED' : 'COMM_GROUP_CREATED',
    String(group._id),
    group.groupCode,
    `Created ${groupType} group ${group.name} (${department.code}) with ${memberSet.size} members`,
  );

  emitToUsers(Array.from(memberSet), {
    event: 'group:created',
    groupId: String(group._id),
    groupCode: group.groupCode,
    groupType,
    name: group.name,
    timestamp: now.toISOString(),
  });

  return {
    id: String(group._id),
    groupCode: group.groupCode,
    groupType,
    name: group.name,
    memberCount: memberSet.size,
  };
}

/**
 * Purpose: Fetch an official group's details and messages after verifying membership and staff-only restrictions.
 * Inputs: Actor and groupId string.
 * Outputs: Group metadata (including groupType) and chronological message history.
 * Side Effects: Reads CommGroup and CommGroupMessage collections.
 */
export async function getGroupDetail(actor: Actor, groupId: string) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const group = await CommGroup.findOne({ _id: groupId, deletedAt: null }).lean();
  if (!group) throw new CommServiceError(404, 'Official group not found.');

  const groupType: CommGroupType = group.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT';
  if (groupType === 'FACULTY_OFFICIAL' && isStudentOnly(scope)) {
    throw new CommServiceError(403, 'This group is strictly reserved for faculty and staff.');
  }

  const deptId = String(group.departmentId);
  const isMember = group.memberIds.some((id) => String(id) === ctx.id);
  const isAdmin = group.adminIds.some((id) => String(id) === ctx.id) || canApproveDepartmentBroadcast(scope, deptId);
  if (!isMember && !isAdmin) {
    throw new CommServiceError(403, 'You are not a member of this official class group.');
  }

  // Enforce strict class/course access on STUDENT_CHAT groups for regular faculty
  // so stale legacy memberIds entries cannot bypass listGroups() isolation.
  const isRegularFacultyOnStudentGroup =
    groupType === 'STUDENT_CHAT' &&
    !isStudentOnly(scope) &&
    !scope.isAdmin &&
    !scope.isPrincipal &&
    !deanCoversDepartment(scope, deptId) &&
    !(scope.isHod && scope.hodDepartmentIds.includes(deptId)) &&
    String(group.createdById) !== ctx.id;
  if (isRegularFacultyOnStudentGroup) {
    const facultyClassKeys = await resolveFacultyAssignedClassKeys(ctx.id, ctx.assignments);
    if (!groupMatchesFacultyClass(groupType, group.classLabel ?? '', group.name ?? '', facultyClassKeys)) {
      throw new CommServiceError(403, 'This student group is outside your assigned classes and courses.');
    }
  }

  const rawJoinRequests = Array.isArray(group.joinRequests) ? group.joinRequests : [];
  const [messages, dept, memberUsers, allDepts] = await Promise.all([
    CommGroupMessage.find({ groupId: group._id }).sort({ createdAt: 1 }).limit(300).lean(),
    Department.findOne({ _id: group.departmentId }).select('code name').lean(),
    User.find({ _id: { $in: group.memberIds }, deletedAt: null })
      .select('_id loginId displayName assignments')
      .lean(),
    Department.find({ deletedAt: null }).select('_id code').lean(),
  ]);

  const deptCodeMap = new Map(allDepts.map((d) => [String(d._id), d.code]));
  const adminIdSet = new Set(group.adminIds.map((id) => String(id)));

  const members = memberUsers
    .map((u) => {
      const uid = String(u._id);
      const roles = Array.from(new Set(u.assignments.map((a) => a.role)));
      const deptCodes = Array.from(
        new Set(
          u.assignments
            .map((a) => (a.departmentId ? deptCodeMap.get(String(a.departmentId)) : undefined))
            .filter((code): code is string => Boolean(code)),
        ),
      );
      return {
        id: uid,
        loginId: u.loginId,
        displayName: u.displayName,
        roles,
        departmentCodes: deptCodes,
        isGroupAdmin: adminIdSet.has(uid),
      };
    })
    .sort((a, b) => {
      if (a.isGroupAdmin !== b.isGroupAdmin) return a.isGroupAdmin ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  return {
    group: {
      id: String(group._id),
      groupCode: group.groupCode,
      groupType,
      name: group.name,
      classLabel: group.classLabel,
      description: group.description,
      department: dept ? { code: dept.code, name: dept.name } : null,
      announcementOnly: group.announcementOnly,
      memberCount: group.memberIds.length,
      canPost: !group.announcementOnly || isAdmin,
      isGroupAdmin: isAdmin,
      isMember: true,
      members,
      ...(isAdmin
        ? {
            joinRequests: rawJoinRequests.map((r) => ({
              userId: String(r.userId),
              loginId: r.loginId,
              displayName: r.displayName,
              role: r.role,
              note: r.note ?? '',
              requestedAt: r.requestedAt,
            })),
          }
        : {}),
    },
    messages: messages.map((m) => ({
      id: String(m._id),
      senderId: String(m.senderId),
      senderLoginId: m.senderLoginId,
      senderName: m.senderName,
      senderRole: m.senderRole,
      body: m.deletedAt ? 'Message withdrawn by sender' : m.body,
      isWithdrawn: Boolean(m.deletedAt),
      isAnnouncement: m.isAnnouncement,
      createdAt: m.createdAt,
    })),
  };
}

/**
 * Purpose: Post a real-time message to a student or faculty official group respecting staff-only and announcementOnly controls.
 * Inputs: Actor, groupId, body text, and isAnnouncement flag.
 * Outputs: Created group message DTO.
 * Side Effects: Inserts CommGroupMessage, updates CommGroup counters, emits WS group:message to members.
 */
export async function sendGroupMessage(
  actor: Actor,
  groupId: string,
  input: { body: string; isAnnouncement: boolean },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const group = await CommGroup.findOne({ _id: groupId, deletedAt: null });
  if (!group) throw new CommServiceError(404, 'Official group not found.');

  const groupType: CommGroupType = group.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT';
  if (groupType === 'FACULTY_OFFICIAL' && isStudentOnly(scope)) {
    throw new CommServiceError(403, 'Students cannot post in official faculty groups.');
  }

  const deptId = String(group.departmentId);
  const isMember = group.memberIds.some((id) => String(id) === ctx.id);
  const isAdmin = group.adminIds.some((id) => String(id) === ctx.id) || canApproveDepartmentBroadcast(scope, deptId);
  if (!isMember && !isAdmin) {
    throw new CommServiceError(403, 'You are not a member of this official class group.');
  }

  // Enforce strict class/course access on STUDENT_CHAT groups for regular faculty
  // so stale legacy memberIds entries cannot bypass listGroups() isolation.
  const isRegularFacultyOnStudentGroup =
    groupType === 'STUDENT_CHAT' &&
    !isStudentOnly(scope) &&
    !scope.isAdmin &&
    !scope.isPrincipal &&
    !deanCoversDepartment(scope, deptId) &&
    !(scope.isHod && scope.hodDepartmentIds.includes(deptId)) &&
    String(group.createdById) !== ctx.id;
  if (isRegularFacultyOnStudentGroup) {
    const facultyClassKeys = await resolveFacultyAssignedClassKeys(ctx.id, ctx.assignments);
    if (!groupMatchesFacultyClass(groupType, group.classLabel ?? '', group.name ?? '', facultyClassKeys)) {
      throw new CommServiceError(403, 'This student group is outside your assigned classes and courses.');
    }
  }
  if (group.announcementOnly && !isAdmin) {
    throw new CommServiceError(403, 'Only assigned teachers, HOD, or Dean can post in this announcement-only group.');
  }

  const now = new Date();
  const msg = await CommGroupMessage.create({
    groupId: group._id,
    senderId: new Types.ObjectId(ctx.id),
    senderLoginId: ctx.loginId,
    senderName: ctx.displayName,
    senderRole: scope.primaryRole,
    body: input.body,
    isAnnouncement: isAdmin && input.isAnnouncement,
  });

  group.lastMessagePreview = input.body.slice(0, 180);
  group.lastMessageAt = now;
  group.messageCount += 1;
  await group.save();

  const dto = {
    id: String(msg._id),
    senderId: String(msg.senderId),
    senderLoginId: msg.senderLoginId,
    senderName: msg.senderName,
    senderRole: msg.senderRole,
    body: msg.body,
    isAnnouncement: msg.isAnnouncement,
    createdAt: msg.createdAt,
  };

  emitToUsers(
    group.memberIds.map((id) => String(id)),
    {
      event: 'group:message',
      groupId: String(group._id),
      message: dto,
      timestamp: now.toISOString(),
    },
  );

  return dto;
}

/**
 * Purpose: List official notices/datesheets visible to the actor (students see ONLY HOD-approved broadcasts).
 * Inputs: Actor and optional status/category filters.
 * Outputs: Array of broadcast items with acknowledgement flags and review permissions.
 * Side Effects: Reads CommBroadcast and Department collections.
 */
export async function listBroadcasts(
  actor: Actor,
  filters: { status?: BroadcastStatus; category?: BroadcastCategory },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const query: Record<string, unknown> = { deletedAt: null };
  if (filters.status) query.status = filters.status;
  if (filters.category) query.category = filters.category;

  const isLeadershipOrFaculty =
    scope.isAdmin ||
    scope.isPrincipal ||
    scope.isInstitutionalDean ||
    scope.isHod ||
    scope.isDean ||
    scope.isFaculty ||
    scope.isExamAdmin ||
    scope.isFinanceStaff;

  if (!scope.isAdmin && !scope.isPrincipal && !scope.isInstitutionalDean) {
    const deptSet = Array.from(
      new Set([
        ...scope.studentDepartmentIds,
        ...scope.facultyDepartmentIds,
        ...scope.hodDepartmentIds,
        ...scope.deanDepartmentIds,
      ]),
    );
    if (deptSet.length > 0) {
      query.departmentId = { $in: deptSet.map((id) => new Types.ObjectId(id)) };
    }
    // Strict approval gate + recipient isolation: students only see APPROVED notices targeted to them or untargeted dept-wide notices.
    if (!isLeadershipOrFaculty) {
      query.status = 'APPROVED';
      query.$or = [
        { 'targetScope.resolvedUserIds': new Types.ObjectId(ctx.id) },
        { 'targetScope.resolvedUserIds': { $size: 0 } },
        { targetScope: { $exists: false } },
      ];
    } else if (!filters.status) {
      query.status = { $nin: ['DRAFT', 'RECALLED'] };
    }
  } else if (!filters.status) {
    query.status = { $nin: ['DRAFT'] };
  }

  const [items, departments] = await Promise.all([
    CommBroadcast.find(query).sort({ createdAt: -1 }).limit(100).lean(),
    Department.find({ deletedAt: null }).select('_id code name').lean(),
  ]);
  const deptMap = new Map(departments.map((d) => [String(d._id), { code: d.code, name: d.name }]));

  return items.map((b) => {
    const deptId = String(b.departmentId);
    const isCreator = String(b.createdById) === ctx.id;
    const canUndo =
      b.status === 'APPROVED' &&
      Boolean(b.undoWindowUntil && new Date(b.undoWindowUntil).getTime() >= Date.now()) &&
      (isCreator || scope.isAdmin);
    const canRecall =
      b.status === 'APPROVED' &&
      (scope.isAdmin ||
        scope.isPrincipal ||
        deanCoversDepartment(scope, deptId) ||
        (scope.isHod && scope.hodDepartmentIds.includes(deptId)) ||
        isCreator);
    return {
      id: String(b._id),
      broadcastCode: b.broadcastCode,
      refNumber: b.refNumber ?? '',
      formatMode: b.formatMode ?? 'FORMAL',
      title: b.title,
      body: b.body,
      category: b.category,
      priority: b.priority,
      status: b.status,
      departmentId: deptId,
      department: deptMap.get(deptId) ?? null,
      targetAudience: b.targetAudience,
      attachments: Array.isArray(b.attachments) ? b.attachments : [],
      createdById: String(b.createdById),
      createdByName: b.createdByName,
      createdByRole: b.createdByRole,
      reviewedByName: b.reviewedByName,
      reviewNote: b.reviewNote,
      publishedAt: b.publishedAt,
      undoWindowUntil: b.undoWindowUntil ?? null,
      recalledAt: b.recalledAt ?? null,
      recallReason: b.recallReason ?? '',
      externalDispatchStatus: b.externalDispatchStatus,
      acknowledgedCount: b.acknowledgedByIds.length,
      acknowledgedByMe: b.acknowledgedByIds.some((id) => String(id) === ctx.id),
      canReview: b.status === 'PENDING_HOD' && canApproveDepartmentBroadcast(scope, deptId),
      canUndo,
      canRecall,
      createdAt: b.createdAt,
    };
  });
}

/**
 * Purpose: Create an official notice/datesheet/low-attendance/fine alert (auto-published if created by HOD/Dean/Principal/Admin, otherwise queued as PENDING_HOD).
 * Inputs: Actor and validated createBroadcast payload.
 * Outputs: Created broadcast status DTO.
 * Side Effects: Inserts CommBroadcast, writes AuditLog, pushes live WS event to HOD (for approval) or target recipients (if auto-approved).
 */
export async function createBroadcast(
  actor: Actor,
  input: {
    title: string;
    body: string;
    category: BroadcastCategory;
    priority: BroadcastPriority;
    departmentId: string;
    targetAudience: 'ALL_DEPT' | 'STUDENTS' | 'FACULTY' | 'GROUP';
    targetGroupId?: string | null;
  },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);

  const canDraft =
    scope.isAdmin ||
    scope.isPrincipal ||
    scope.isDean ||
    scope.isHod ||
    scope.isFaculty ||
    scope.isExamAdmin ||
    scope.isFinanceStaff ||
    scope.isLibrarian;
  if (!canDraft) {
    throw new CommServiceError(403, 'Students cannot publish official department notices or broadcasts.');
  }

  const department = await Department.findOne({ _id: input.departmentId, deletedAt: null }).select('_id code hodUserId').lean();
  if (!department) throw new CommServiceError(404, 'Department not found.');

  const autoApprove = canApproveDepartmentBroadcast(scope, input.departmentId);
  const status: BroadcastStatus = autoApprove ? 'APPROVED' : 'PENDING_HOD';
  const now = new Date();
  const undoWindowUntil = autoApprove ? new Date(now.getTime() + 15_000) : null;
  const needsExternalAlert =
    autoApprove &&
    (input.priority === 'URGENT' || input.priority === 'HIGH') &&
    ['DATESHEET', 'LOW_ATTENDANCE', 'FINE_ALERT', 'URGENT_CIRCULAR'].includes(input.category);

  const broadcast = await CommBroadcast.create({
    broadcastCode: makeCode('NTC'),
    title: input.title,
    body: input.body,
    category: input.category,
    priority: input.priority,
    status,
    departmentId: new Types.ObjectId(input.departmentId),
    targetGroupId: input.targetGroupId ? new Types.ObjectId(input.targetGroupId) : null,
    targetAudience: input.targetAudience,
    createdById: new Types.ObjectId(ctx.id),
    createdByName: ctx.displayName,
    createdByRole: scope.primaryRole,
    reviewedById: autoApprove ? new Types.ObjectId(ctx.id) : null,
    reviewedByName: autoApprove ? ctx.displayName : '',
    publishedAt: autoApprove ? now : null,
    undoWindowUntil,
    externalDispatchStatus: needsExternalAlert ? 'QUEUED_PROVIDER' : 'NOT_REQUIRED',
  });

  await logGovernance(
    ctx.id,
    ctx.loginId,
    autoApprove ? 'COMM_BROADCAST_PUBLISHED' : 'COMM_BROADCAST_SUBMITTED',
    String(broadcast._id),
    broadcast.broadcastCode,
    `${autoApprove ? 'Published' : 'Submitted for HOD approval'}: ${broadcast.title}`,
  );

  if (autoApprove) {
    // Defer external WhatsApp/SMS webhook dispatch until the 15s Undo grace window expires.
    if (needsExternalAlert) {
      const deferredId = broadcast._id;
      const deferredCode = broadcast.broadcastCode;
      const deferredTitle = broadcast.title;
      const deferredBody = broadcast.body;
      const deferredCategory = broadcast.category;
      const deferredPriority = broadcast.priority;
      const deferredDeptCode = department.code;
      const deferredAudience = input.targetAudience;
      const timer = setTimeout(() => {
        void (async () => {
          const live = await CommBroadcast.findOne({ _id: deferredId, status: 'APPROVED', deletedAt: null });
          if (!live) return;
          const dispatchResult = await dispatchHighPriorityNotice({
            broadcastId: String(deferredId),
            broadcastCode: deferredCode,
            title: deferredTitle,
            body: deferredBody,
            category: deferredCategory,
            priority: deferredPriority,
            departmentCode: deferredDeptCode,
            targetAudience: deferredAudience,
          });
          if (dispatchResult.status !== live.externalDispatchStatus) {
            live.externalDispatchStatus = dispatchResult.status;
            await live.save();
          }
        })().catch(() => undefined);
      }, 15_000);
      timer.unref?.();
    }
    await notifyBroadcastAudience(broadcast._id, broadcast.broadcastCode, broadcast.title, broadcast.category, broadcast.priority, input.departmentId, input.targetAudience, input.targetGroupId ?? null, now, undoWindowUntil);
  } else if (department.hodUserId) {
    emitToUsers([String(department.hodUserId)], {
      event: 'broadcast:pending',
      broadcastId: String(broadcast._id),
      broadcastCode: broadcast.broadcastCode,
      title: broadcast.title,
      category: broadcast.category,
      timestamp: now.toISOString(),
    });
  }

  return {
    id: String(broadcast._id),
    broadcastCode: broadcast.broadcastCode,
    status: broadcast.status,
    undoWindowUntil: undoWindowUntil ? undoWindowUntil.toISOString() : null,
    externalDispatchStatus: broadcast.externalDispatchStatus,
  };
}

/**
 * Purpose: Allow HOD/Dean/Principal/Admin to approve (publish live) or reject a pending official notice.
 * Inputs: Actor, broadcastId, status ('APPROVED' | 'REJECTED'), and optional reviewNote.
 * Outputs: Updated broadcast status DTO.
 * Side Effects: Updates CommBroadcast, logs AuditLog, and pushes WS broadcast:published on approval.
 */
export async function reviewBroadcast(
  actor: Actor,
  broadcastId: string,
  input: { status: 'APPROVED' | 'REJECTED'; reviewNote: string },
) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const broadcast = await CommBroadcast.findOne({ _id: broadcastId, deletedAt: null });
  if (!broadcast) throw new CommServiceError(404, 'Official notice not found.');

  const deptId = String(broadcast.departmentId);
  if (!canApproveDepartmentBroadcast(scope, deptId)) {
    throw new CommServiceError(403, 'Only the department HOD, covering Dean, Principal, or IT Cell Admin can approve or reject notices.');
  }

  const now = new Date();
  broadcast.status = input.status;
  broadcast.reviewedById = new Types.ObjectId(ctx.id);
  broadcast.reviewedByName = ctx.displayName;
  broadcast.reviewNote = input.reviewNote;
  if (input.status === 'APPROVED') {
    broadcast.publishedAt = now;
    broadcast.undoWindowUntil = new Date(now.getTime() + 15_000);
    if (
      (broadcast.priority === 'URGENT' || broadcast.priority === 'HIGH') &&
      ['DATESHEET', 'LOW_ATTENDANCE', 'FINE_ALERT', 'URGENT_CIRCULAR'].includes(broadcast.category)
    ) {
      broadcast.externalDispatchStatus = 'QUEUED_PROVIDER';
    }
  }
  await broadcast.save();

  await logGovernance(
    ctx.id,
    ctx.loginId,
    `COMM_BROADCAST_${input.status}`,
    String(broadcast._id),
    broadcast.broadcastCode,
    `${input.status} notice ${broadcast.broadcastCode}: ${broadcast.title}`,
  );

  if (input.status === 'APPROVED') {
    const dept = await Department.findOne({ _id: broadcast.departmentId }).select('code').lean();
    // Defer external WhatsApp/SMS webhook dispatch until the 15s Undo grace window expires.
    if (broadcast.externalDispatchStatus === 'QUEUED_PROVIDER') {
      const deferredId = broadcast._id;
      const deferredCode = broadcast.broadcastCode;
      const deferredTitle = broadcast.title;
      const deferredBody = broadcast.body;
      const deferredCategory = broadcast.category;
      const deferredPriority = broadcast.priority;
      const deferredDeptCode = dept?.code ?? 'DEPT';
      const deferredAudience = broadcast.targetAudience;
      const timer = setTimeout(() => {
        void (async () => {
          const live = await CommBroadcast.findOne({ _id: deferredId, status: 'APPROVED', deletedAt: null });
          if (!live) return;
          const dispatchResult = await dispatchHighPriorityNotice({
            broadcastId: String(deferredId),
            broadcastCode: deferredCode,
            title: deferredTitle,
            body: deferredBody,
            category: deferredCategory,
            priority: deferredPriority,
            departmentCode: deferredDeptCode,
            targetAudience: deferredAudience,
          });
          if (dispatchResult.status !== live.externalDispatchStatus) {
            live.externalDispatchStatus = dispatchResult.status;
            await live.save();
          }
        })().catch(() => undefined);
      }, 15_000);
      timer.unref?.();
    }
    await notifyBroadcastAudience(
      broadcast._id,
      broadcast.broadcastCode,
      broadcast.title,
      broadcast.category,
      broadcast.priority,
      deptId,
      broadcast.targetAudience,
      broadcast.targetGroupId ? String(broadcast.targetGroupId) : null,
      now,
      broadcast.undoWindowUntil ?? null,
    );
  }

  return {
    id: String(broadcast._id),
    status: broadcast.status,
    externalDispatchStatus: broadcast.externalDispatchStatus,
  };
}

/**
 * Purpose: Record a student/faculty acknowledgement ("I have read this notice") on an approved broadcast.
 * Inputs: Actor and broadcastId string.
 * Outputs: Updated acknowledgement count.
 * Side Effects: Adds actor ObjectId via $addToSet on CommBroadcast.acknowledgedByIds.
 */
export async function acknowledgeBroadcast(actor: Actor, broadcastId: string) {
  const ctx = await hydrateActorContext(actor);
  const updated = await CommBroadcast.findOneAndUpdate(
    { _id: broadcastId, deletedAt: null, status: 'APPROVED' },
    { $addToSet: { acknowledgedByIds: new Types.ObjectId(ctx.id) } },
    { new: true },
  )
    .select('acknowledgedByIds')
    .lean();
  if (!updated) throw new CommServiceError(404, 'Approved notice not found.');
  return { acknowledgedCount: updated.acknowledgedByIds.length };
}

/**
 * Purpose: Push a live WebSocket notification to all users targeted by an approved broadcast notice.
 * Inputs: Broadcast metadata, target departmentId, audience filter, optional groupId, and timestamp.
 * Outputs: Promise<void>.
 * Side Effects: Reads target user IDs and calls emitToUsers.
 */
async function notifyBroadcastAudience(
  broadcastId: Types.ObjectId,
  broadcastCode: string,
  title: string,
  category: string,
  priority: string,
  departmentId: string,
  targetAudience: string,
  targetGroupId: string | null,
  now: Date,
  undoWindowUntil: Date | null = null,
): Promise<void> {
  let users: Array<{ _id: unknown; displayName?: string; email?: string | null }> = [];
  if (targetAudience === 'GROUP' && targetGroupId) {
    const group = await CommGroup.findOne({ _id: targetGroupId, deletedAt: null }).select('memberIds').lean();
    const memberIds = group?.memberIds ?? [];
    if (memberIds.length > 0) {
      users = await User.find({ _id: { $in: memberIds }, status: 'active', deletedAt: null })
        .select('_id displayName email')
        .limit(1000)
        .lean();
    }
  } else {
    const roles =
      targetAudience === 'STUDENTS'
        ? ['STUDENT']
        : targetAudience === 'FACULTY'
          ? ['FACULTY', 'CLASS_MENTOR', 'HOD']
          : ['STUDENT', 'FACULTY', 'CLASS_MENTOR', 'HOD'];
    users = await User.find({
      status: 'active',
      deletedAt: null,
      assignments: { $elemMatch: { departmentId: new Types.ObjectId(departmentId), role: { $in: roles } } },
    })
      .select('_id displayName email')
      .limit(1000)
      .lean();
  }

  const userIds = users.map((u) => String(u._id));
  emitToUsers(userIds, {
    event: 'broadcast:published',
    broadcastId: String(broadcastId),
    broadcastCode,
    title,
    category,
    priority,
    timestamp: now.toISOString(),
  });

  // Dispatch every important (HIGH/URGENT) notice directly to recipient emails via Brevo/Email provider (non-blocking, capped safely).
  const isImportantNotice = priority === 'HIGH' || priority === 'URGENT' ||
    ['DATESHEET', 'LOW_ATTENDANCE', 'FINE_ALERT', 'URGENT_CIRCULAR'].includes(category);
  if (isImportantNotice && (process.env.BREVO_API_KEY?.trim() || process.env.EMAIL_WEBHOOK_URL?.trim())) {
    const recipients = users
      .filter((u) => typeof u.email === 'string' && u.email.includes('@'))
      .slice(0, 250);
    if (recipients.length > 0) {
      const portalUrl = `${resolveErpPublicUrl()}/erp`;
      void Promise.allSettled(
        recipients.map((u) =>
          enqueueNotificationOutbox({
            recipientName: u.displayName || 'CampusOS User',
            email: u.email as string,
            subject: `[${priority}] ${title} (${broadcastCode})`,
            message: [
              `Hello ${u.displayName || 'User'},`,
              `A new official CampusOS notice has been published:`,
              `Category: ${category}`,
              `Priority: ${priority}`,
              `Title: ${title}`,
              `Notice Code: ${broadcastCode}`,
              `Open ${portalUrl} to read the full notice and acknowledge it.`,
            ].join('\n'),
            preferredChannel: 'email',
            broadcastId: String(broadcastId),
            nextRunAt: undoWindowUntil ?? now,
          }),
        ),
      );
    }
  }
}

/**
 * Purpose: Submit a request for a faculty member to join a department group, routed to HOD/Group Admins for approval.
 * Inputs: Actor, groupId, and optional note string.
 * Outputs: Status object ('ALREADY_MEMBER' | 'PENDING').
 * Side Effects: Appends join request to CommGroup, logs audit event, and notifies HOD/admins over WebSocket.
 */
export async function requestJoinGroup(
  actor: Actor,
  groupId: string,
  note: string,
): Promise<{ status: 'ALREADY_MEMBER' | 'PENDING'; groupId: string }> {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  if (isStudentOnly(scope)) {
    throw new CommServiceError(403, 'Only faculty and staff can request to join official faculty groups.');
  }

  const group = await CommGroup.findOne({ _id: groupId, deletedAt: null });
  if (!group) throw new CommServiceError(404, 'Group not found.');

  const deptId = String(group.departmentId);
  const isDeptStaff =
    scope.isAdmin ||
    scope.isPrincipal ||
    deanCoversDepartment(scope, deptId) ||
    scope.hodDepartmentIds.includes(deptId) ||
    scope.facultyDepartmentIds.includes(deptId);

  if (group.groupType === 'FACULTY_OFFICIAL' && !isDeptStaff) {
    throw new CommServiceError(403, 'You can only request to join your own department faculty group.');
  }

  const alreadyMember =
    group.memberIds.some((id) => String(id) === ctx.id) ||
    group.adminIds.some((id) => String(id) === ctx.id) ||
    canApproveDepartmentBroadcast(scope, deptId);
  if (alreadyMember) {
    return { status: 'ALREADY_MEMBER', groupId: String(group._id) };
  }

  const existing = (group.joinRequests ?? []).some((r) => String(r.userId) === ctx.id);
  if (existing) {
    return { status: 'PENDING', groupId: String(group._id) };
  }

  const now = new Date();
  await CommGroup.updateOne(
    { _id: group._id },
    {
      $push: {
        joinRequests: {
          userId: new Types.ObjectId(ctx.id),
          loginId: ctx.loginId,
          displayName: ctx.displayName,
          role: scope.primaryRole,
          note: note.trim().slice(0, 240),
          requestedAt: now,
        },
      },
    },
  );

  await logGovernance(
    ctx.id,
    ctx.loginId,
    'COMM_GROUP_JOIN_REQUESTED',
    String(group._id),
    group.groupCode,
    `${ctx.displayName} requested to join ${group.name}`,
  );

  const dept = await Department.findOne({ _id: group.departmentId }).select('hodUserId').lean();
  const notifyIds = new Set<string>(group.adminIds.map((id) => String(id)));
  if (dept?.hodUserId) notifyIds.add(String(dept.hodUserId));
  emitToUsers(Array.from(notifyIds), {
    event: 'group:created',
    groupId: String(group._id),
    groupCode: group.groupCode,
    groupType: group.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT',
    name: group.name,
    timestamp: now.toISOString(),
  });

  return { status: 'PENDING', groupId: String(group._id) };
}

/**
 * Purpose: Approve or reject a faculty member's pending request to join a group (HOD/Dean/Principal/Admin/Group Admin).
 * Inputs: Actor, groupId, targetUserId, and decision ('APPROVE' | 'REJECT').
 * Outputs: Decision summary object.
 * Side Effects: Updates CommGroup.memberIds and joinRequests, logs audit event, notifies requester via WebSocket.
 */
export async function reviewGroupJoinRequest(
  actor: Actor,
  groupId: string,
  targetUserId: string,
  decision: 'APPROVE' | 'REJECT',
): Promise<{ status: 'APPROVED' | 'REJECTED'; groupId: string; userId: string }> {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const group = await CommGroup.findOne({ _id: groupId, deletedAt: null });
  if (!group) throw new CommServiceError(404, 'Group not found.');

  const deptId = String(group.departmentId);
  const isAdmin = group.adminIds.some((id) => String(id) === ctx.id) || canApproveDepartmentBroadcast(scope, deptId);
  if (!isAdmin) {
    throw new CommServiceError(403, 'Only HOD, Dean, Principal, IT Cell Admin, or a Group Admin can review join requests.');
  }

  const targetOid = new Types.ObjectId(targetUserId);
  const update =
    decision === 'APPROVE'
      ? { $addToSet: { memberIds: targetOid }, $pull: { joinRequests: { userId: targetOid } } }
      : { $pull: { joinRequests: { userId: targetOid } } };

  await CommGroup.updateOne({ _id: group._id }, update);

  await logGovernance(
    ctx.id,
    ctx.loginId,
    decision === 'APPROVE' ? 'COMM_GROUP_JOIN_APPROVED' : 'COMM_GROUP_JOIN_REJECTED',
    String(group._id),
    group.groupCode,
    `${decision === 'APPROVE' ? 'Approved' : 'Rejected'} join request for user ${targetUserId} in ${group.name}`,
  );

  if (decision === 'APPROVE') {
    emitToUsers([targetUserId], {
      event: 'group:created',
      groupId: String(group._id),
      groupCode: group.groupCode,
      groupType: group.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT',
      name: group.name,
      timestamp: new Date().toISOString(),
    });
  }

  return {
    status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
    groupId: String(group._id),
    userId: targetUserId,
  };
}

/**
 * Purpose: Instantly undo a newly published notice within its 15-second grace window (cancelling pending external outbox jobs).
 * Inputs: Actor and broadcastId string.
 * Outputs: Original draft payload so SmartNoticeComposer can re-open pre-filled, plus cancelledOutboxCount.
 * Side Effects: Marks NotificationOutbox jobs CANCELLED, reverts CommBroadcast to DRAFT, emits WS broadcast:recalled, writes AuditLog.
 */
export async function undoBroadcast(actor: Actor, broadcastId: string) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  if (isStudentOnly(scope)) {
    throw new CommServiceError(403, 'Students cannot undo institutional notices.');
  }
  const broadcast = await CommBroadcast.findOne({ _id: broadcastId, deletedAt: null });
  if (!broadcast) throw new CommServiceError(404, 'Notice not found.');

  const isCreator = String(broadcast.createdById) === ctx.id;
  if (!isCreator && !scope.isAdmin) {
    throw new CommServiceError(403, 'Only the original sender or IT Cell Admin can undo this notice.');
  }
  if (!broadcast.undoWindowUntil || Date.now() > new Date(broadcast.undoWindowUntil).getTime()) {
    throw new CommServiceError(400, 'The 15-second undo window has expired. Use Withdraw / Recall instead.');
  }

  const cancelledOutboxCount = await cancelOutboxByBroadcast(String(broadcast._id));
  const now = new Date();
  broadcast.status = 'DRAFT';
  broadcast.undoneAt = now;
  broadcast.publishedAt = null;
  broadcast.undoWindowUntil = null;
  broadcast.externalDispatchStatus = 'NOT_REQUIRED';
  await broadcast.save();

  await logGovernance(
    ctx.id,
    ctx.loginId,
    'COMM_BROADCAST_UNDONE',
    String(broadcast._id),
    broadcast.broadcastCode,
    `Undid notice ${broadcast.broadcastCode} within 15s grace window (${cancelledOutboxCount} outbox job(s) cancelled).`,
  );

  const notifyIds = (broadcast.targetScope?.resolvedUserIds ?? []).map((id) => String(id));
  emitToUsers(notifyIds.length > 0 ? notifyIds : [ctx.id], {
    event: 'broadcast:recalled',
    broadcastId: String(broadcast._id),
    broadcastCode: broadcast.broadcastCode,
    reason: 'Undone by sender',
    timestamp: now.toISOString(),
  });

  return {
    id: String(broadcast._id),
    status: broadcast.status,
    cancelledOutboxCount,
    draft: {
      title: broadcast.title,
      body: broadcast.body,
      category: broadcast.category,
      priority: broadcast.priority,
      formatMode: broadcast.formatMode ?? 'FORMAL',
      attachments: Array.isArray(broadcast.attachments) ? broadcast.attachments : [],
      includeParents: Boolean(broadcast.targetScope?.includeParents),
    },
  };
}

/**
 * Purpose: Withdraw/recall a published notice after the 15-second undo window (hides from Student/Parent feeds & blocks attachment downloads).
 * Inputs: Actor, broadcastId string, optional recallReason string.
 * Outputs: Recall confirmation DTO with cancelledOutboxCount.
 * Side Effects: Cancels any pending outbox jobs, sets status RECALLED + recalledAt/recalledBy, emits WS broadcast:recalled, writes AuditLog.
 */
export async function recallBroadcast(actor: Actor, broadcastId: string, reason = '') {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  if (isStudentOnly(scope)) {
    throw new CommServiceError(403, 'Students cannot recall institutional notices.');
  }
  const broadcast = await CommBroadcast.findOne({ _id: broadcastId, deletedAt: null });
  if (!broadcast) throw new CommServiceError(404, 'Notice not found.');

  const deptId = String(broadcast.departmentId);
  const isCreator = String(broadcast.createdById) === ctx.id;
  const authorized =
    scope.isAdmin ||
    scope.isPrincipal ||
    deanCoversDepartment(scope, deptId) ||
    (scope.isHod && scope.hodDepartmentIds.includes(deptId)) ||
    isCreator;
  if (!authorized) {
    throw new CommServiceError(403, 'You do not have permission to recall this notice.');
  }

  const cancelledOutboxCount = await cancelOutboxByBroadcast(String(broadcast._id));
  const now = new Date();
  const cleanReason = reason.trim().slice(0, 300);
  broadcast.status = 'RECALLED';
  broadcast.recalledAt = now;
  broadcast.recalledById = new Types.ObjectId(ctx.id);
  broadcast.recalledByName = ctx.displayName;
  broadcast.recallReason = cleanReason;
  broadcast.undoWindowUntil = null;
  await broadcast.save();

  await logGovernance(
    ctx.id,
    ctx.loginId,
    'COMM_BROADCAST_RECALLED',
    String(broadcast._id),
    broadcast.broadcastCode,
    `Recalled notice ${broadcast.broadcastCode}${cleanReason ? `: ${cleanReason}` : ''}`,
  );

  const notifyIds = (broadcast.targetScope?.resolvedUserIds ?? []).map((id) => String(id));
  if (notifyIds.length > 0) {
    emitToUsers(notifyIds, {
      event: 'broadcast:recalled',
      broadcastId: String(broadcast._id),
      broadcastCode: broadcast.broadcastCode,
      reason: cleanReason || 'Notice withdrawn',
      timestamp: now.toISOString(),
    });
  }

  return {
    id: String(broadcast._id),
    status: broadcast.status,
    recalledAt: now.toISOString(),
    cancelledOutboxCount,
  };
}

/**
 * Purpose: Soft-delete/withdraw a group message while preserving thread order ("Message withdrawn by sender").
 * Inputs: Actor, groupId, and messageId.
 * Outputs: Withdrawal confirmation DTO.
 * Side Effects: Sets deletedAt/deletedById/deletedByName on CommGroupMessage and emits WS group:message_recalled.
 */
export async function recallGroupMessage(actor: Actor, groupId: string, messageId: string) {
  const ctx = await hydrateActorContext(actor);
  const scope = deriveActorScope(ctx);
  const [group, msg] = await Promise.all([
    CommGroup.findOne({ _id: groupId, deletedAt: null }).select('departmentId memberIds adminIds').lean(),
    CommGroupMessage.findOne({ _id: messageId, groupId, deletedAt: null }),
  ]);
  if (!group || !msg) throw new CommServiceError(404, 'Message not found.');

  const deptId = String(group.departmentId);
  const isOwner = String(msg.senderId) === ctx.id;
  const isModerator =
    scope.isAdmin ||
    scope.isPrincipal ||
    deanCoversDepartment(scope, deptId) ||
    (scope.isHod && scope.hodDepartmentIds.includes(deptId)) ||
    group.adminIds.some((id) => String(id) === ctx.id);

  if (!isOwner && !isModerator) {
    throw new CommServiceError(403, 'You can only withdraw your own messages.');
  }

  const now = new Date();
  msg.deletedAt = now;
  msg.deletedById = new Types.ObjectId(ctx.id);
  msg.deletedByName = ctx.displayName;
  await msg.save();

  emitToUsers(
    group.memberIds.map((id) => String(id)),
    {
      event: 'group:message_recalled',
      groupId,
      messageId: String(msg._id),
      timestamp: now.toISOString(),
    },
  );

  return { id: String(msg._id), withdrawn: true };
}
