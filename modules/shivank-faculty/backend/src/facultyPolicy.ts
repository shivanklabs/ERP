import { csrfMatches } from '../../../../shared/auth/backend/csrf.js';
import {
  CONFIGURABLE_FACULTY_ROLES,
  FACULTY_PORTAL_ROLES,
  FACULTY_RESOURCE_LABELS,
  FACULTY_RESOURCES,
  ROLE_HIERARCHY_RANK,
  type ConfigurableFacultyRole,
  type FacultyAccessPolicy,
  type FacultyPersona,
  type FacultyPortalRole,
  type FacultyResource,
  type NavItemManifest,
  type ResourceCapability,
  type RoleCapabilityMap,
  type WorkspaceManifest,
} from '../../shared/contracts.js';

export type PolicyAssignment = {
  role: string;
  departmentId?: string | null;
  classId?: string | null;
  permissions?: string[];
};

export type PolicyActor = {
  id: string;
  displayName?: string;
  assignments: PolicyAssignment[];
};

/**
 * Purpose: Create an explicit full-access capability map for IT_CELL_ADMIN direct inspection and control.
 * Inputs: None.
 * Outputs: RoleCapabilityMap with every read/write/assign/approve/export flag enabled.
 * Side Effects: None.
 */
export function buildFullCapabilities(): RoleCapabilityMap {
  return Object.fromEntries(
    FACULTY_RESOURCES.map((resource) => [
      resource,
      {
        read: true,
        write: true,
        ...(FACULTY_RESOURCE_LABELS[resource].supportsAssign ? { assign: true } : {}),
        ...(FACULTY_RESOURCE_LABELS[resource].supportsApprove ? { approve: true } : {}),
        ...(FACULTY_RESOURCE_LABELS[resource].supportsExport ? { export: true } : {}),
      },
    ]),
  ) as RoleCapabilityMap;
}

/**
 * Purpose: Build a zero-access capability baseline so ungranted permissions are always denied by default.
 * Inputs: None.
 * Outputs: RoleCapabilityMap with all flags set to false.
 * Side Effects: None.
 */
function buildEmptyCapabilities(): RoleCapabilityMap {
  return Object.fromEntries(
    FACULTY_RESOURCES.map((resource) => [
      resource,
      {
        read: false,
        write: false,
        ...(FACULTY_RESOURCE_LABELS[resource].supportsAssign ? { assign: false } : {}),
        ...(FACULTY_RESOURCE_LABELS[resource].supportsApprove ? { approve: false } : {}),
        ...(FACULTY_RESOURCE_LABELS[resource].supportsExport ? { export: false } : {}),
      },
    ]),
  ) as RoleCapabilityMap;
}

/**
 * Purpose: Helper to construct a role capability matrix cleanly from per-resource overrides over an empty baseline.
 * Inputs: Partial resource capability map.
 * Outputs: Complete RoleCapabilityMap.
 * Side Effects: None.
 */
function makeRoleMap(overrides: Partial<Record<FacultyResource, Partial<ResourceCapability>>>): RoleCapabilityMap {
  const base = buildEmptyCapabilities();
  for (const resource of FACULTY_RESOURCES) {
    const patch = overrides[resource];
    if (!patch) continue;
    base[resource] = {
      ...base[resource],
      ...patch,
    };
  }
  return base;
}

export const DEFAULT_FACULTY_ACCESS_POLICY: FacultyAccessPolicy = {
  roles: {
    PRINCIPAL: makeRoleMap({
      dashboard: { read: true, write: false },
      tasks: { read: true, write: true, assign: true, approve: true },
      directory: { read: true, write: false },
      courses: { read: true, write: true },
      timetable: { read: true, write: true },
      students: { read: true, write: false },
      attendance: { read: true, write: true },
      assignments: { read: true, write: false },
      marks: { read: true, write: false },
      announcements: { read: true, write: true },
      gatepasses: { read: true, write: true, approve: true },
      counselling: { read: true, write: true },
      reports: { read: true, write: false, export: true },
    }),
    DEAN: makeRoleMap({
      dashboard: { read: true, write: false },
      tasks: { read: true, write: true, assign: true, approve: true },
      directory: { read: true, write: false },
      courses: { read: true, write: true },
      timetable: { read: true, write: true },
      students: { read: true, write: false },
      attendance: { read: true, write: true },
      assignments: { read: true, write: true },
      marks: { read: true, write: true },
      announcements: { read: true, write: true },
      gatepasses: { read: true, write: true, approve: true },
      counselling: { read: true, write: true },
      reports: { read: true, write: false, export: true },
    }),
    HOD: makeRoleMap({
      dashboard: { read: true, write: false },
      tasks: { read: true, write: true, assign: true, approve: true },
      directory: { read: true, write: false },
      courses: { read: true, write: true },
      timetable: { read: true, write: true },
      students: { read: true, write: false },
      attendance: { read: true, write: true },
      assignments: { read: true, write: true },
      marks: { read: true, write: true },
      announcements: { read: true, write: true },
      gatepasses: { read: true, write: true, approve: true },
      counselling: { read: true, write: true },
      reports: { read: true, write: false, export: true },
    }),
    CLASS_MENTOR: makeRoleMap({
      dashboard: { read: true, write: false },
      tasks: { read: true, write: true, assign: false, approve: false },
      directory: { read: true, write: false },
      courses: { read: true, write: false },
      timetable: { read: true, write: true },
      students: { read: true, write: false },
      attendance: { read: true, write: true },
      assignments: { read: true, write: true },
      marks: { read: true, write: true },
      announcements: { read: true, write: true },
      gatepasses: { read: true, write: true, approve: true },
      counselling: { read: true, write: true },
      reports: { read: true, write: false, export: false },
    }),
    FACULTY: makeRoleMap({
      dashboard: { read: true, write: false },
      tasks: { read: true, write: true, assign: false, approve: false },
      directory: { read: false, write: false },
      courses: { read: true, write: false },
      timetable: { read: true, write: false },
      students: { read: true, write: false },
      attendance: { read: true, write: true },
      assignments: { read: true, write: true },
      marks: { read: true, write: true },
      counselling: { read: true, write: true },
      announcements: { read: true, write: false },
      gatepasses: { read: false, write: false, approve: false },
      reports: { read: false, write: false, export: false },
    }),
    STAFF: makeRoleMap({
      dashboard: { read: true, write: false },
      tasks: { read: true, write: true, assign: false, approve: false },
      directory: { read: false, write: false },
      courses: { read: false, write: false },
      timetable: { read: true, write: false },
      students: { read: false, write: false },
      attendance: { read: false, write: false },
      assignments: { read: false, write: false },
      marks: { read: false, write: false },
      announcements: { read: true, write: false },
      gatepasses: { read: false, write: false, approve: false },
      reports: { read: false, write: false, export: false },
    }),
  },
  userOverrides: {},
};

/**
 * Purpose: Validate CSRF token on mutating Faculty Portal HTTP requests.
 * Inputs: HTTP method string, expected session token, and supplied header token.
 * Outputs: Boolean true when safe method or matching CSRF token.
 * Side Effects: None.
 */
export function facultyRequestHasValidCsrf(
  method: string,
  expected: string | undefined,
  supplied: string | undefined,
): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return true;
  return csrfMatches(expected, supplied);
}

/**
 * Purpose: Check whether a string role belongs to the authorized Faculty Portal role set.
 * Inputs: Role string.
 * Outputs: Type guard boolean for FacultyPortalRole.
 * Side Effects: None.
 */
export function isFacultyPortalRole(role: string): role is FacultyPortalRole {
  return (FACULTY_PORTAL_ROLES as readonly string[]).includes(role);
}

/**
 * Purpose: Determine the highest-ranked Faculty Portal role held by a user.
 * Inputs: Array of user role assignments.
 * Outputs: Highest FacultyPortalRole or null if the user has no Faculty Portal role.
 * Side Effects: None.
 */
export function resolveHighestFacultyRole(assignments: PolicyAssignment[]): FacultyPortalRole | null {
  let highest: FacultyPortalRole | null = null;
  let highestRank = -1;
  for (const entry of assignments) {
    if (!isFacultyPortalRole(entry.role)) continue;
    const rank = ROLE_HIERARCHY_RANK[entry.role];
    if (rank > highestRank) {
      highestRank = rank;
      highest = entry.role;
    }
  }
  return highest;
}

/**
 * Purpose: Map a highest FacultyPortalRole to the corresponding adaptive UI persona and label.
 * Inputs: Highest FacultyPortalRole.
 * Outputs: Persona identifier and human-readable label.
 * Side Effects: None.
 */
export function resolvePersona(role: FacultyPortalRole): { persona: FacultyPersona; label: string } {
  switch (role) {
    case 'IT_CELL_ADMIN':
      return { persona: 'ADMIN_INSPECT', label: 'IT Cell Admin Inspection' };
    case 'PRINCIPAL':
      return { persona: 'EXEC_LEADERSHIP', label: 'Principal Workspace' };
    case 'DEAN':
      return { persona: 'EXEC_LEADERSHIP', label: 'Dean Workspace' };
    case 'HOD':
      return { persona: 'HOD', label: 'Head of Department' };
    case 'CLASS_MENTOR':
      return { persona: 'CLASS_MENTOR', label: 'Class Mentor' };
    case 'FACULTY':
      return { persona: 'FACULTY_MEMBER', label: 'Faculty Member' };
    case 'STAFF':
      return { persona: 'SUPPORT_STAFF', label: 'Academic Staff' };
  }
}

/**
 * Purpose: Merge a stored AdminSetting policy with DEFAULT_FACULTY_ACCESS_POLICY so missing keys fail safely to defaults.
 * Inputs: Unknown persisted policy object from MongoDB AdminSetting.
 * Outputs: Normalized FacultyAccessPolicy.
 * Side Effects: None.
 */
export function normalizeFacultyAccessPolicy(raw: unknown): FacultyAccessPolicy {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_FACULTY_ACCESS_POLICY);
  }
  const source = raw as Partial<FacultyAccessPolicy>;
  const roles = {} as Record<ConfigurableFacultyRole, RoleCapabilityMap>;
  for (const role of CONFIGURABLE_FACULTY_ROLES) {
    const defaultRoleMap = DEFAULT_FACULTY_ACCESS_POLICY.roles[role];
    const savedRoleMap = source.roles?.[role];
    roles[role] = Object.fromEntries(
      FACULTY_RESOURCES.map((resource) => {
        const defCap = defaultRoleMap[resource];
        const savedCap = savedRoleMap?.[resource];
        const cap: ResourceCapability = {
          read: typeof savedCap?.read === 'boolean' ? savedCap.read : defCap.read,
          write: typeof savedCap?.write === 'boolean' ? savedCap.write : defCap.write,
        };
        if (FACULTY_RESOURCE_LABELS[resource].supportsAssign) {
          cap.assign = typeof savedCap?.assign === 'boolean' ? savedCap.assign : Boolean(defCap.assign);
        }
        if (FACULTY_RESOURCE_LABELS[resource].supportsApprove) {
          cap.approve = typeof savedCap?.approve === 'boolean' ? savedCap.approve : Boolean(defCap.approve);
        }
        if (FACULTY_RESOURCE_LABELS[resource].supportsExport) {
          cap.export = typeof savedCap?.export === 'boolean' ? savedCap.export : Boolean(defCap.export);
        }
        return [resource, cap];
      }),
    ) as RoleCapabilityMap;
  }

  const userOverrides: NonNullable<FacultyAccessPolicy['userOverrides']> = {};
  if (source.userOverrides && typeof source.userOverrides === 'object') {
    for (const [userId, overrideMap] of Object.entries(source.userOverrides)) {
      if (!overrideMap || typeof overrideMap !== 'object') continue;
      const sanitized: Partial<Record<FacultyResource, Partial<ResourceCapability>>> = {};
      for (const resource of FACULTY_RESOURCES) {
        const patch = (overrideMap as Record<string, unknown>)[resource];
        if (!patch || typeof patch !== 'object') continue;
        const p = patch as Partial<ResourceCapability>;
        const entry: Partial<ResourceCapability> = {};
        if (typeof p.read === 'boolean') entry.read = p.read;
        if (typeof p.write === 'boolean') entry.write = p.write;
        if (typeof p.assign === 'boolean' && FACULTY_RESOURCE_LABELS[resource].supportsAssign) entry.assign = p.assign;
        if (typeof p.approve === 'boolean' && FACULTY_RESOURCE_LABELS[resource].supportsApprove) entry.approve = p.approve;
        if (typeof p.export === 'boolean' && FACULTY_RESOURCE_LABELS[resource].supportsExport) entry.export = p.export;
        if (Object.keys(entry).length > 0) sanitized[resource] = entry;
      }
      if (Object.keys(sanitized).length > 0) userOverrides[userId] = sanitized;
    }
  }

  return { roles, userOverrides };
}

/**
 * Purpose: Compute effective resource capabilities for an authenticated actor across all held roles plus optional per-user overrides.
 * Inputs: PolicyActor and normalized FacultyAccessPolicy.
 * Outputs: Effective RoleCapabilityMap.
 * Side Effects: None.
 */
export function resolveEffectiveCapabilities(
  actor: PolicyActor,
  policy: FacultyAccessPolicy,
): RoleCapabilityMap {
  if (actor.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN')) {
    return buildFullCapabilities();
  }

  const merged = buildEmptyCapabilities();
  for (const assignment of actor.assignments) {
    if (!(CONFIGURABLE_FACULTY_ROLES as readonly string[]).includes(assignment.role)) continue;
    const roleCap = policy.roles[assignment.role as ConfigurableFacultyRole];
    if (!roleCap) continue;
    for (const resource of FACULTY_RESOURCES) {
      const target = merged[resource];
      const next = roleCap[resource];
      target.read = target.read || next.read;
      target.write = target.write || next.write;
      if (FACULTY_RESOURCE_LABELS[resource].supportsAssign) {
        target.assign = Boolean(target.assign || next.assign);
      }
      if (FACULTY_RESOURCE_LABELS[resource].supportsApprove) {
        target.approve = Boolean(target.approve || next.approve);
      }
      if (FACULTY_RESOURCE_LABELS[resource].supportsExport) {
        target.export = Boolean(target.export || next.export);
      }
    }
  }

  const userOverride = policy.userOverrides?.[actor.id];
  if (userOverride) {
    for (const resource of FACULTY_RESOURCES) {
      const patch = userOverride[resource];
      if (!patch) continue;
      if (typeof patch.read === 'boolean') merged[resource].read = patch.read;
      if (typeof patch.write === 'boolean') merged[resource].write = patch.write;
      if (typeof patch.assign === 'boolean' && FACULTY_RESOURCE_LABELS[resource].supportsAssign) {
        merged[resource].assign = patch.assign;
      }
      if (typeof patch.approve === 'boolean' && FACULTY_RESOURCE_LABELS[resource].supportsApprove) {
        merged[resource].approve = patch.approve;
      }
      if (typeof patch.export === 'boolean' && FACULTY_RESOURCE_LABELS[resource].supportsExport) {
        merged[resource].export = patch.export;
      }
    }
  }

  // Enforce consistency: write/assign/approve/export imply read visibility is required on API actions.
  for (const resource of FACULTY_RESOURCES) {
    if (!merged[resource].read) {
      merged[resource].write = false;
      if (FACULTY_RESOURCE_LABELS[resource].supportsAssign) merged[resource].assign = false;
      if (FACULTY_RESOURCE_LABELS[resource].supportsApprove) merged[resource].approve = false;
      if (FACULTY_RESOURCE_LABELS[resource].supportsExport) merged[resource].export = false;
    }
  }

  return merged;
}

/**
 * Purpose: Extract unique department IDs scoped to an actor's Faculty Portal assignments.
 * Inputs: Array of PolicyAssignment objects.
 * Outputs: Array of departmentId strings.
 * Side Effects: None.
 */
export function extractDepartmentIds(assignments: PolicyAssignment[]): string[] {
  const set = new Set<string>();
  for (const entry of assignments) {
    if (isFacultyPortalRole(entry.role) && entry.departmentId) {
      set.add(String(entry.departmentId).trim());
    }
  }
  return Array.from(set);
}

/**
 * Purpose: Extract unique uppercase class IDs scoped to an actor's Faculty Portal assignments.
 * Inputs: Array of PolicyAssignment objects.
 * Outputs: Array of uppercase classId strings.
 * Side Effects: None.
 */
export function extractClassIds(assignments: PolicyAssignment[]): string[] {
  const set = new Set<string>();
  for (const entry of assignments) {
    if (isFacultyPortalRole(entry.role) && entry.classId) {
      set.add(entry.classId.trim().toUpperCase());
    }
  }
  return Array.from(set);
}

/**
 * Purpose: Verify whether an actor has college-wide authority (IT_CELL_ADMIN or PRINCIPAL).
 * Inputs: PolicyActor.
 * Outputs: Boolean true if college-wide.
 * Side Effects: None.
 */
export function isCollegeWideActor(actor: PolicyActor): boolean {
  return actor.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN' || entry.role === 'PRINCIPAL');
}

/**
 * Purpose: Enforce the strict hierarchy & scope rule for assigning work to another faculty/staff member.
 * Inputs: Assigner actor, assignee actor, and effective FacultyAccessPolicy.
 * Outputs: Object with allowed boolean and reason message on denial.
 * Side Effects: None.
 */
export function canAssignTaskTo(
  assigner: PolicyActor,
  assignee: PolicyActor,
  policy: FacultyAccessPolicy,
): { allowed: boolean; reason?: string } {
  if (assigner.id === assignee.id) {
    return { allowed: false, reason: 'You cannot assign a task to yourself.' };
  }

  const assignerRole = resolveHighestFacultyRole(assigner.assignments);
  const assigneeRole = resolveHighestFacultyRole(assignee.assignments);
  if (!assignerRole) {
    return { allowed: false, reason: 'Your account does not hold a Faculty Portal role.' };
  }
  if (!assigneeRole) {
    return { allowed: false, reason: 'The selected recipient does not hold a Faculty Portal role.' };
  }

  const capabilities = resolveEffectiveCapabilities(assigner, policy);
  if (!capabilities.tasks.assign && assignerRole !== 'IT_CELL_ADMIN') {
    return { allowed: false, reason: 'Your role is not permitted to assign tasks under the current Admin policy.' };
  }

  const assignerRank = ROLE_HIERARCHY_RANK[assignerRole];
  const assigneeRank = ROLE_HIERARCHY_RANK[assigneeRole];
  if (assignerRank <= assigneeRank) {
    return {
      allowed: false,
      reason: `Hierarchy violation: ${assignerRole} (rank ${assignerRank}) can only assign work to strictly lower-rank faculty/staff.`,
    };
  }

  if (isCollegeWideActor(assigner)) {
    return { allowed: true };
  }

  const assignerDepts = extractDepartmentIds(assigner.assignments);
  const assigneeDepts = extractDepartmentIds(assignee.assignments);
  const sharesDept = assignerDepts.length > 0 && assigneeDepts.some((dept) => assignerDepts.includes(dept));
  if (assignerRole === 'DEAN' || assignerRole === 'HOD') {
    if (!sharesDept) {
      return { allowed: false, reason: 'Department scope violation: you may only assign tasks within your assigned department(s).' };
    }
    return { allowed: true };
  }

  const assignerClasses = extractClassIds(assigner.assignments);
  const assigneeClasses = extractClassIds(assignee.assignments);
  const sharesClass = assignerClasses.length > 0 && assigneeClasses.some((cls) => assignerClasses.includes(cls));
  if (!sharesDept && !sharesClass) {
    return { allowed: false, reason: 'Scope violation: recipient is outside your assigned department or class.' };
  }

  return { allowed: true };
}

/**
 * Purpose: Build the backend-driven WorkspaceManifest that shapes the adaptive Faculty Portal UI for the authenticated user.
 * Inputs: PolicyActor and FacultyAccessPolicy.
 * Outputs: WorkspaceManifest or null when user has no Faculty Portal role.
 * Side Effects: None.
 */
export function buildWorkspaceManifest(
  actor: PolicyActor,
  policy: FacultyAccessPolicy,
): WorkspaceManifest | null {
  const highestRole = resolveHighestFacultyRole(actor.assignments);
  if (!highestRole) return null;

  const { persona, label } = resolvePersona(highestRole);
  const capabilities = resolveEffectiveCapabilities(actor, policy);
  const departmentIds = extractDepartmentIds(actor.assignments);
  const classIds = extractClassIds(actor.assignments);
  const isAdminInspection = highestRole === 'IT_CELL_ADMIN';

  const navigation: NavItemManifest[] = FACULTY_RESOURCES
    .filter((resource) => capabilities[resource].read)
    .map((resource) => ({
      id: resource,
      label: FACULTY_RESOURCE_LABELS[resource].label,
      group: FACULTY_RESOURCE_LABELS[resource].group,
    }));

  let scopeSummary = 'Personal assigned workspace';
  if (isCollegeWideActor(actor)) {
    scopeSummary = 'College-wide scope';
  } else if (departmentIds.length > 0 && classIds.length > 0) {
    scopeSummary = `${departmentIds.length} department(s), ${classIds.length} class(es)`;
  } else if (departmentIds.length > 0) {
    scopeSummary = `${departmentIds.length} assigned department(s)`;
  } else if (classIds.length > 0) {
    scopeSummary = `Class ${classIds.join(', ')}`;
  }

  return {
    persona,
    personaLabel: label,
    highestRole,
    hierarchyRank: ROLE_HIERARCHY_RANK[highestRole],
    departmentIds,
    classIds,
    navigation,
    capabilities,
    scopeSummary,
    isAdminInspection,
  };
}
