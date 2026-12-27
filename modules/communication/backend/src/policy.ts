import type { CommCategory, CommStatus, CommTargetCell, CommThreadType } from '../../database/models/CommThread.js';

export type PolicyAssignment = {
  role: string;
  departmentId?: string;
  classId?: string;
  permissions?: string[];
};

export type CommActorContext = {
  id: string;
  loginId: string;
  displayName: string;
  assignments: PolicyAssignment[];
  isFinanceStaff: boolean;
  isLibrarian: boolean;
  librarianDepartmentIds: string[];
};

export type ActorScope = {
  roles: Set<string>;
  isAdmin: boolean;
  isPrincipal: boolean;
  isDean: boolean;
  isInstitutionalDean: boolean;
  deanDepartmentIds: string[];
  isHod: boolean;
  hodDepartmentIds: string[];
  isFaculty: boolean;
  facultyDepartmentIds: string[];
  isStudent: boolean;
  studentDepartmentIds: string[];
  isExamAdmin: boolean;
  isFinanceStaff: boolean;
  isLibrarian: boolean;
  librarianDepartmentIds: string[];
  allDepartmentIds: string[];
  primaryRole: string;
};

export type ThreadAccessSubject = {
  type: CommThreadType;
  category: CommCategory;
  status: CommStatus;
  originDepartmentId: string | null;
  targetDepartmentId: string | null;
  targetCell: CommTargetCell;
  createdById: string;
  participantIds: string[];
};

export type CreateThreadRuleInput = {
  type: CommThreadType;
  category: CommCategory;
  targetCell: CommTargetCell;
  originDepartmentId: string | null;
  targetDepartmentId: string | null;
  recipientRoles: string[];
  recipientDepartmentIds: Array<string | null>;
  recipientIsFinance: boolean;
  recipientIsLibrarian: boolean;
};

export type PolicyDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * Purpose: Deduplicate non-empty string identifiers while preserving order.
 * Inputs: Array of optional string IDs.
 * Outputs: Unique array of non-empty strings.
 * Side Effects: None.
 */
function uniqueIds(values: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

/**
 * Purpose: Pick the highest-precedence institutional role label for message/thread snapshots.
 * Inputs: Set of roles and cell capability flags.
 * Outputs: Canonical role string.
 * Side Effects: None.
 */
function resolvePrimaryRole(roles: Set<string>, isFinanceStaff: boolean, isLibrarian: boolean): string {
  const precedence = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'EXAM_ADMIN', 'FACULTY', 'CLASS_MENTOR', 'STUDENT', 'STAFF'];
  for (const role of precedence) {
    if (roles.has(role)) {
      if (role === 'STAFF' && isFinanceStaff) return 'FINANCE_CELL';
      if ((role === 'FACULTY' || role === 'STAFF') && isLibrarian && !roles.has('HOD')) return 'LIBRARIAN';
      return role;
    }
  }
  if (isFinanceStaff) return 'FINANCE_CELL';
  if (isLibrarian) return 'LIBRARIAN';
  return 'USER';
}

/**
 * Purpose: Derive normalized department and cell authorization scopes for an authenticated ERP actor.
 * Inputs: CommActorContext hydrated from User, FinanceAccess, and DepartmentLibrarian records.
 * Outputs: ActorScope including multi-department Dean and HOD department ID arrays.
 * Side Effects: None.
 */
export function deriveActorScope(actor: CommActorContext): ActorScope {
  const roles = new Set(actor.assignments.map((entry) => entry.role));
  const deanAssignments = actor.assignments.filter((entry) => entry.role === 'DEAN');
  const hodAssignments = actor.assignments.filter((entry) => entry.role === 'HOD');
  const facultyAssignments = actor.assignments.filter((entry) => entry.role === 'FACULTY' || entry.role === 'CLASS_MENTOR');
  const studentAssignments = actor.assignments.filter((entry) => entry.role === 'STUDENT');

  const isInstitutionalDean = deanAssignments.some((entry) => !entry.departmentId);
  const deanDepartmentIds = uniqueIds(deanAssignments.map((entry) => entry.departmentId));
  const hodDepartmentIds = uniqueIds(hodAssignments.map((entry) => entry.departmentId));
  const facultyDepartmentIds = uniqueIds(facultyAssignments.map((entry) => entry.departmentId));
  const studentDepartmentIds = uniqueIds(studentAssignments.map((entry) => entry.departmentId));
  const librarianDepartmentIds = uniqueIds(actor.librarianDepartmentIds);

  return {
    roles,
    isAdmin: roles.has('IT_CELL_ADMIN'),
    isPrincipal: roles.has('PRINCIPAL'),
    isDean: deanAssignments.length > 0,
    isInstitutionalDean,
    deanDepartmentIds,
    isHod: hodAssignments.length > 0,
    hodDepartmentIds,
    isFaculty: facultyAssignments.length > 0,
    facultyDepartmentIds,
    isStudent: studentAssignments.length > 0,
    studentDepartmentIds,
    isExamAdmin: roles.has('EXAM_ADMIN'),
    isFinanceStaff: actor.isFinanceStaff,
    isLibrarian: actor.isLibrarian,
    librarianDepartmentIds,
    allDepartmentIds: uniqueIds([
      ...deanDepartmentIds,
      ...hodDepartmentIds,
      ...facultyDepartmentIds,
      ...studentDepartmentIds,
      ...librarianDepartmentIds,
    ]),
    primaryRole: resolvePrimaryRole(roles, actor.isFinanceStaff, actor.isLibrarian),
  };
}

/**
 * Purpose: Check whether a Dean actor covers a given department (supports multi-department Deans and institutional Deans).
 * Inputs: ActorScope and optional department ID.
 * Outputs: Boolean true if Dean covers the department.
 * Side Effects: None.
 */
export function deanCoversDepartment(scope: ActorScope, departmentId: string | null | undefined): boolean {
  if (!scope.isDean) return false;
  if (scope.isInstitutionalDean) return true;
  if (!departmentId) return false;
  return scope.deanDepartmentIds.includes(departmentId);
}

/**
 * Purpose: Determine whether an actor can read and participate in an existing communication thread.
 * Inputs: CommActorContext and ThreadAccessSubject metadata.
 * Outputs: PolicyDecision indicating allow/deny with reason.
 * Side Effects: None.
 */
export function canAccessThread(actor: CommActorContext, thread: ThreadAccessSubject): PolicyDecision {
  const scope = deriveActorScope(actor);

  // Direct cross-portal admin access (audited at service layer per AGENTS.md).
  if (scope.isAdmin) return { allowed: true };

  // Principal has institutional visibility over official threads.
  if (scope.isPrincipal) return { allowed: true };

  // Explicit participants always have access to their thread.
  if (thread.createdById === actor.id || thread.participantIds.includes(actor.id)) {
    return { allowed: true };
  }

  // HOD strictly oversees student and faculty threads within their assigned department(s).
  if (scope.isHod) {
    if (
      (thread.originDepartmentId && scope.hodDepartmentIds.includes(thread.originDepartmentId)) ||
      (thread.targetDepartmentId && scope.hodDepartmentIds.includes(thread.targetDepartmentId))
    ) {
      return { allowed: true };
    }
  }

  // Multi-department Dean can inspect/respond to threads in any of their assigned departments
  // as well as threads directed to DEAN or central cells (Exam, Finance, Library).
  if (scope.isDean) {
    if (
      deanCoversDepartment(scope, thread.originDepartmentId) ||
      deanCoversDepartment(scope, thread.targetDepartmentId) ||
      (thread.targetCell === 'DEAN' && (!thread.targetDepartmentId || deanCoversDepartment(scope, thread.targetDepartmentId)))
    ) {
      return { allowed: true };
    }
    if (scope.isInstitutionalDean && ['EXAM_CELL', 'FINANCE_CELL', 'LIBRARY'].includes(thread.targetCell)) {
      return { allowed: true };
    }
  }

  // Central institutional cells can access threads specifically targeted at their cell.
  if (scope.isExamAdmin && thread.targetCell === 'EXAM_CELL') return { allowed: true };
  if (scope.isFinanceStaff && thread.targetCell === 'FINANCE_CELL') return { allowed: true };
  if (scope.isLibrarian && thread.targetCell === 'LIBRARY') {
    if (
      !thread.targetDepartmentId ||
      scope.librarianDepartmentIds.includes(thread.targetDepartmentId) ||
      (thread.originDepartmentId && scope.librarianDepartmentIds.includes(thread.originDepartmentId))
    ) {
      return { allowed: true };
    }
  }

  return { allowed: false, reason: 'You do not have access to this department-isolated thread.' };
}

/**
 * Purpose: Enforce the department-isolated communication creation matrix across all ERP roles.
 * Inputs: CommActorContext and CreateThreadRuleInput describing the intended thread and recipients.
 * Outputs: PolicyDecision allowing or rejecting thread creation with a clear reason.
 * Side Effects: None.
 */
export function canCreateThread(actor: CommActorContext, input: CreateThreadRuleInput): PolicyDecision {
  const scope = deriveActorScope(actor);
  const { type, targetCell, originDepartmentId, targetDepartmentId, recipientRoles, recipientDepartmentIds, recipientIsFinance, recipientIsLibrarian } = input;

  // IT Cell Admin and Principal can open official threads with any department or cell.
  if (scope.isAdmin || scope.isPrincipal) {
    return { allowed: true };
  }

  // Multi-department Dean can communicate directly with HODs of multiple departments,
  // Exam Cell, Finance Cell, Librarian, Principal, and IT Cell.
  if (scope.isDean) {
    if (['EXAM_CELL', 'FINANCE_CELL', 'LIBRARY', 'PRINCIPAL', 'IT_CELL', 'DEAN', 'HOD'].includes(targetCell)) {
      return { allowed: true };
    }
    const touchesAllowedRecipient = recipientRoles.some((role) =>
      ['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN', 'EXAM_ADMIN', 'FACULTY', 'CLASS_MENTOR'].includes(role),
    );
    if (touchesAllowedRecipient || recipientIsFinance || recipientIsLibrarian) {
      if (
        scope.isInstitutionalDean ||
        recipientRoles.includes('HOD') ||
        recipientRoles.includes('EXAM_ADMIN') ||
        recipientRoles.includes('PRINCIPAL') ||
        recipientRoles.includes('IT_CELL_ADMIN') ||
        recipientIsFinance ||
        recipientIsLibrarian
      ) {
        return { allowed: true };
      }
      if (deanCoversDepartment(scope, targetDepartmentId)) {
        return { allowed: true };
      }
    }
    return { allowed: false, reason: 'Dean threads must target an HOD, Dean, Principal, IT Cell, Exam Cell, Finance Cell, or Librarian.' };
  }

  // HOD can communicate with everyone under their department(s), plus Dean, Principal, and IT Cell.
  if (scope.isHod) {
    if (['PRINCIPAL', 'IT_CELL', 'DEAN'].includes(targetCell)) {
      return { allowed: true };
    }
    if (
      (targetDepartmentId && scope.hodDepartmentIds.includes(targetDepartmentId)) ||
      (originDepartmentId && scope.hodDepartmentIds.includes(originDepartmentId) && targetCell === 'HOD')
    ) {
      return { allowed: true };
    }
    const allRecipientsInOwnDept =
      recipientDepartmentIds.length > 0 &&
      recipientDepartmentIds.every((deptId) => deptId !== null && scope.hodDepartmentIds.includes(deptId));
    if (allRecipientsInOwnDept && targetCell === 'NONE') {
      return { allowed: true };
    }
    const targetsLeadership = recipientRoles.some((role) => ['DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(role));
    if (targetsLeadership) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'HOD can only communicate with members inside their assigned department(s), or escalate to Dean, Principal, or IT Cell.' };
  }

  // Central Cells (Exam, Finance, Librarian) can coordinate with Dean, Principal, IT Cell, or HODs.
  if (scope.isExamAdmin || scope.isFinanceStaff || scope.isLibrarian) {
    if (['DEAN', 'PRINCIPAL', 'IT_CELL', 'HOD'].includes(targetCell)) {
      return { allowed: true };
    }
    const targetsAllowed = recipientRoles.some((role) => ['DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN', 'HOD'].includes(role));
    if (targetsAllowed) return { allowed: true };
    if (scope.isLibrarian && originDepartmentId && scope.librarianDepartmentIds.includes(originDepartmentId)) {
      const sameDept = recipientDepartmentIds.every((deptId) => deptId === null || scope.librarianDepartmentIds.includes(deptId));
      if (sameDept) return { allowed: true };
    }
    if (!scope.isFaculty && !scope.isStudent) {
      return { allowed: false, reason: 'Central cells may communicate officially with Dean, Principal, IT Cell, or HODs.' };
    }
  }

  // Faculty / Class Mentor:
  // - Strict department isolation for internal academic/issue threads with HOD & students.
  // - Formal REQUEST-only channel to Principal, IT Cell, or another department's Dean for official work.
  if (scope.isFaculty) {
    const isCrossDeptWorkTarget = ['PRINCIPAL', 'IT_CELL', 'DEAN'].includes(targetCell);
    if (isCrossDeptWorkTarget) {
      if (type !== 'REQUEST') {
        return {
          allowed: false,
          reason: 'Faculty can only contact Principal, IT Cell, or another department Dean using a formal REQUEST.',
        };
      }
      return { allowed: true };
    }
    if (targetCell === 'HOD') {
      if (targetDepartmentId && scope.facultyDepartmentIds.includes(targetDepartmentId)) {
        return { allowed: true };
      }
      return { allowed: false, reason: 'Faculty can only send department requests/issues to their own department HOD.' };
    }
    const sameDeptTarget =
      targetDepartmentId !== null && scope.facultyDepartmentIds.includes(targetDepartmentId);
    const allRecipientsSameDept =
      recipientDepartmentIds.length > 0 &&
      recipientDepartmentIds.every((deptId) => deptId !== null && scope.facultyDepartmentIds.includes(deptId));
    if (sameDeptTarget && (recipientDepartmentIds.length === 0 || allRecipientsSameDept)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Faculty communication is isolated to their own department, except formal work REQUESTs to Principal, IT Cell, or a Dean.',
    };
  }

  // Student: strictly isolated to own department (HOD / Faculty / Class Mentor),
  // plus formal REQUEST-only channel directly to the Principal.
  if (scope.isStudent) {
    if (targetCell === 'PRINCIPAL') {
      if (type !== 'REQUEST') {
        return {
          allowed: false,
          reason: 'Students can only contact the Principal using a formal REQUEST.',
        };
      }
      return { allowed: true };
    }
    if (targetCell === 'HOD' && targetDepartmentId && scope.studentDepartmentIds.includes(targetDepartmentId)) {
      return { allowed: true };
    }
    if (targetCell === 'NONE' && targetDepartmentId && scope.studentDepartmentIds.includes(targetDepartmentId)) {
      const validRecipients = recipientDepartmentIds.every((deptId) => deptId !== null && scope.studentDepartmentIds.includes(deptId));
      const allowedTargetRoles = recipientRoles.every((role) => ['HOD', 'FACULTY', 'CLASS_MENTOR'].includes(role));
      if (validRecipients && allowedTargetRoles) {
        return { allowed: true };
      }
    }
    return {
      allowed: false,
      reason: 'Students can only raise issues or requests with their own department HOD, Faculty, Class Mentor, or send a formal REQUEST to the Principal.',
    };
  }

  return { allowed: false, reason: 'Your role is not authorized to start this communication thread.' };
}

/**
 * Purpose: Determine whether an actor can transition thread status (approve, reject, resolve, close, reopen).
 * Inputs: CommActorContext, ThreadAccessSubject, and requested next status.
 * Outputs: PolicyDecision allowing or denying status transition.
 * Side Effects: None.
 */
export function canUpdateThreadStatus(
  actor: CommActorContext,
  thread: ThreadAccessSubject,
  nextStatus: CommStatus,
): PolicyDecision {
  const scope = deriveActorScope(actor);
  if (scope.isAdmin || scope.isPrincipal) return { allowed: true };

  // HOD can process any issue/request inside their department(s).
  if (
    scope.isHod &&
    ((thread.originDepartmentId && scope.hodDepartmentIds.includes(thread.originDepartmentId)) ||
      (thread.targetDepartmentId && scope.hodDepartmentIds.includes(thread.targetDepartmentId)))
  ) {
    return { allowed: true };
  }

  // Multi-department Dean can process threads for their departments or directed to Dean.
  if (
    scope.isDean &&
    (deanCoversDepartment(scope, thread.originDepartmentId) ||
      deanCoversDepartment(scope, thread.targetDepartmentId) ||
      thread.targetCell === 'DEAN')
  ) {
    return { allowed: true };
  }

  // Central cell leads can process threads targeted at their cell.
  if (scope.isExamAdmin && thread.targetCell === 'EXAM_CELL') return { allowed: true };
  if (scope.isFinanceStaff && thread.targetCell === 'FINANCE_CELL') return { allowed: true };
  if (scope.isLibrarian && thread.targetCell === 'LIBRARY') return { allowed: true };

  // Thread creator can close their own resolved/open issue.
  if (thread.createdById === actor.id && nextStatus === 'CLOSED') {
    return { allowed: true };
  }

  return { allowed: false, reason: 'Only the responsible HOD, Dean, Cell lead, Principal, or IT Cell Admin can process this request status.' };
}
