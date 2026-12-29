/**
 * Purpose: Pure authorization, scope-isolation, and attendance-summary helpers for dev-student.
 * Reused by studentAuth middleware, student services, and unit tests.
 */

export type StudentAccessActor = {
  studentId?: string;
  assignments: Array<{ role: string }>;
};

/**
 * Purpose: Decide whether an actor may access the Student Portal for a target studentId and HTTP method.
 * Students are strictly self-only; IT_CELL_ADMIN without STUDENT role is strictly read-only inspection.
 * Inputs: Actor, HTTP method, optional requestedStudentId.
 * Outputs: { allowed: boolean; mode: 'SELF' | 'ADMIN_INSPECT'; targetStudentId?: string; statusCode?: 403; error?: string }.
 * Side Effects: None.
 */
export function evaluateStudentAccessPolicy(
  actor: StudentAccessActor,
  method: string,
  requestedStudentId?: string,
): {
  allowed: boolean;
  mode: 'SELF' | 'ADMIN_INSPECT' | 'DENY';
  statusCode?: 403;
  error?: string;
} {
  const hasStudent = actor.assignments.some((a) => a.role === 'STUDENT');
  const isItCellAdmin = actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN');

  if (!hasStudent && !isItCellAdmin) {
    return {
      allowed: false,
      mode: 'DENY',
      statusCode: 403,
      error: 'Student Portal access requires an active STUDENT role.',
    };
  }

  if (isItCellAdmin && !hasStudent) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) {
      return {
        allowed: false,
        mode: 'DENY',
        statusCode: 403,
        error: 'Admin inspection view is read-only. Manage student records from the Admin Portal (/admin).',
      };
    }
    return { allowed: true, mode: 'ADMIN_INSPECT' };
  }

  const actorStudentId = actor.studentId?.trim().toUpperCase();
  if (!actorStudentId) {
    return {
      allowed: false,
      mode: 'DENY',
      statusCode: 403,
      error: 'Your account is not linked to a canonical student ID.',
    };
  }

  if (requestedStudentId && requestedStudentId.trim().toUpperCase() !== actorStudentId) {
    return {
      allowed: false,
      mode: 'DENY',
      statusCode: 403,
      error: 'Access denied: students may only view or update their own records.',
    };
  }

  return { allowed: true, mode: 'SELF' };
}

/**
 * Purpose: Compute rounded attendance percentage (1 decimal) safely handling zero-class edge cases.
 * Inputs: attendedClasses and totalClasses numbers.
 * Outputs: Rounded percentage or null when totalClasses <= 0.
 * Side Effects: None.
 */
export function roundAttendancePercent(attended: number, total: number): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  const clampedAttended = Math.max(0, Math.min(total, Number.isFinite(attended) ? attended : 0));
  return Math.round((clampedAttended / total) * 1000) / 10;
}

/**
 * Purpose: Validate whether an avatar URL or base64 data URI is safe to store.
 * Inputs: Raw avatarUrl string.
 * Outputs: True if empty, http(s) URL, or PNG/JPEG/WEBP data URI.
 * Side Effects: None.
 */
export function isSafeStudentAvatarUrl(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed === '' ||
    /^https?:\/\/\S+$/i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
  );
}
