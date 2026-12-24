import { csrfMatches } from '../../../../shared/auth/backend/csrf.js';

type Assignment = { role: string; departmentId?: string | null; classId?: string | null };
type Actor = { assignments: Assignment[] };

export function adminRequestHasValidCsrf(method: string, expected: string | undefined, supplied: string | undefined): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return true;
  return csrfMatches(expected, supplied);
}

export function studentIdAllowedForRole(role: string, studentId?: string): boolean {
  return studentId === undefined || role === 'STUDENT';
}

/**
 * Purpose: Ensure student profile payload details are only attached when provisioning a STUDENT account.
 * Inputs: Target account role string and optional studentDetails payload.
 * Outputs: Boolean true when studentDetails is absent or role is STUDENT.
 * Side Effects: None.
 */
export function studentDetailsAllowedForRole(role: string, studentDetails?: unknown): boolean {
  return studentDetails === undefined || role === 'STUDENT';
}

/**
 * Purpose: Compute sensible default academic year and four-year admission batch labels from a reference date.
 * Inputs: Optional reference Date (defaults to current date).
 * Outputs: Object with academicYear (YYYY-YY) and admissionBatch (YYYY-YYYY).
 * Side Effects: None.
 */
export function buildDefaultAcademicWindow(referenceDate: Date = new Date()): { academicYear: string; admissionBatch: string } {
  const year = referenceDate.getMonth() >= 5 ? referenceDate.getFullYear() : referenceDate.getFullYear() - 1;
  const nextYearShort = String((year + 1) % 100).padStart(2, '0');
  return {
    academicYear: `${year}-${nextYearShort}`,
    admissionBatch: `${year}-${year + 4}`,
  };
}

export function canManageTarget(actor: Actor, targets: Assignment[], rules: Record<string, string[]>): boolean {
  if (!targets.length) return false;
  const delegated = targets.every((target) => actor.assignments.some((assignment) => rules[assignment.role]?.includes(target.role)));
  if (!delegated) return false;

  if (actor.assignments.some((assignment) => assignment.role === 'IT_CELL_ADMIN')) {
    return targets.every((entry) => entry.role !== 'IT_CELL_ADMIN');
  }
  if (actor.assignments.some((assignment) => assignment.role === 'PRINCIPAL')) {
    return targets.every((entry) => !['IT_CELL_ADMIN', 'PRINCIPAL'].includes(entry.role));
  }

  const scopes = actor.assignments.filter((entry) => ['DEAN', 'HOD'].includes(entry.role) && entry.departmentId).map((entry) => entry.departmentId!);
  if (scopes.length) {
    return targets.every((entry) => scopes.includes(String(entry.departmentId ?? '')) && !['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'].includes(entry.role));
  }

  const classes = actor.assignments.filter((entry) => entry.role === 'CLASS_MENTOR' && entry.classId).map((entry) => entry.classId);
  return targets.every((entry) => entry.role === 'STUDENT' && !!entry.classId && classes.includes(entry.classId));
}

/**
 * Purpose: Verify whether an administrative actor's department or class scope covers a target student record.
 * Inputs: Actor assignment summary, student departmentId string, and student classId string.
 * Outputs: Boolean true when actor can monitor or act on the student's operational requests.
 * Side Effects: None.
 */
export function canAccessStudentScope(actor: Actor, studentDepartmentId: string, studentClassId: string): boolean {
  if (actor.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN' || entry.role === 'PRINCIPAL')) {
    return true;
  }

  const normalizedDept = studentDepartmentId.trim();
  const normalizedClass = studentClassId.trim().toUpperCase();

  for (const assignment of actor.assignments) {
    if ((assignment.role === 'DEAN' || assignment.role === 'HOD') && assignment.departmentId) {
      if (String(assignment.departmentId).trim() === normalizedDept) return true;
    }
    if (assignment.role === 'CLASS_MENTOR' && assignment.classId) {
      if (assignment.classId.trim().toUpperCase() === normalizedClass) return true;
    }
  }

  return false;
}

/**
 * Purpose: Enforce role and scope boundaries when publishing college, department, or class announcements.
 * Inputs: Actor assignment summary, audienceScope ('all' | 'department' | 'class'), optional departmentId, and optional classId.
 * Outputs: Boolean true when actor is authorized to publish for that audience scope.
 * Side Effects: None.
 */
export function canPublishAnnouncementScope(
  actor: Actor,
  audienceScope: 'all' | 'department' | 'class',
  departmentId?: string,
  classId?: string,
): boolean {
  if (actor.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN' || entry.role === 'PRINCIPAL')) {
    return true;
  }

  if (audienceScope === 'all') return false;

  if (audienceScope === 'department') {
    if (!departmentId) return false;
    return actor.assignments.some(
      (entry) => (entry.role === 'DEAN' || entry.role === 'HOD') && String(entry.departmentId ?? '') === departmentId,
    );
  }

  if (!classId) return false;
  const normalizedClass = classId.trim().toUpperCase();
  return actor.assignments.some(
    (entry) =>
      ((entry.role === 'DEAN' || entry.role === 'HOD') && (!departmentId || String(entry.departmentId ?? '') === departmentId)) ||
      (entry.role === 'CLASS_MENTOR' && entry.classId?.trim().toUpperCase() === normalizedClass),
  );
}

const NAME_BASED_LOGIN_ROLES = new Set([
  'IT_CELL_ADMIN',
  'PRINCIPAL',
  'DEAN',
  'HOD',
  'EXAM_ADMIN',
  'FACULTY',
  'CLASS_MENTOR',
  'STAFF',
]);

const HONORIFIC_PREFIXES = new Set(['DR', 'PROF', 'MR', 'MRS', 'MS', 'ER', 'SHRI', 'SMT', 'KM']);

/**
 * Purpose: Convert a faculty/staff display name into a clean uppercase hyphenated login ID slug without honorifics.
 * Inputs: Raw displayName string and optional maxLength (default 26).
 * Outputs: Normalized uppercase slug (e.g. "RAJESH-KUMAR") or empty string if no alphanumeric tokens remain.
 * Side Effects: None.
 */
export function buildNameLoginIdSlug(displayName: string | undefined, maxLength = 26): string {
  if (!displayName) return '';
  const tokens = displayName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (tokens.length > 1 && HONORIFIC_PREFIXES.has(tokens[0])) {
    tokens.shift();
  }
  const joined = tokens.join('-');
  if (!joined) return '';
  return joined.slice(0, maxLength).replace(/-+$/, '');
}

/**
 * Purpose: Determine whether a role should use name-based readable login IDs instead of random hex suffixes.
 * Inputs: User role string.
 * Outputs: Boolean true for faculty, academic leadership, and staff roles.
 * Side Effects: None.
 */
export function shouldUseNameBasedLoginId(role: string): boolean {
  return NAME_BASED_LOGIN_ROLES.has(role);
}

