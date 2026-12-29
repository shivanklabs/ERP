import type { SystemErrorModule } from '../../database/models/SystemErrorEvent.js';

export type PortalToggleKey = 'faculty' | 'attendance' | 'student' | 'library' | 'parent' | 'exam' | 'finance' | 'comm';

export type PortalControlsPolicy = {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  modules: Record<PortalToggleKey, boolean>;
};

/**
 * Purpose: Remove query strings and truncate an incoming URL path before logging it into SystemErrorEvent.
 * Inputs: rawPath string (typically req.originalUrl or req.path).
 * Outputs: Sanitized pathname capped at 200 characters.
 * Side Effects: None.
 */
export function sanitizeRequestPath(rawPath: string): string {
  const withoutQuery = rawPath.split('?')[0] ?? '/';
  const collapsed = withoutQuery.trim().replace(/\/{2,}/g, '/');
  return (collapsed || '/').slice(0, 200);
}

/**
 * Purpose: Map a sanitized API path to its owning ERP portal module identifier.
 * Inputs: path string starting with /api/... or relative pathname.
 * Outputs: SystemErrorModule label.
 * Side Effects: None.
 */
export function detectModuleFromPath(path: string): SystemErrorModule {
  const normalized = sanitizeRequestPath(path).toLowerCase();
  if (normalized.startsWith('/api/admin') || normalized.startsWith('/admin')) return 'admin';
  if (normalized.startsWith('/api/faculty') || normalized.startsWith('/faculty')) return 'faculty';
  if (normalized.startsWith('/api/attendance')) return 'faculty';
  if (normalized.startsWith('/api/student') || normalized.startsWith('/student')) return 'student';
  if (normalized.startsWith('/api/library') || normalized.startsWith('/library')) return 'library';
  if (normalized.startsWith('/api/parent') || normalized.startsWith('/parent')) return 'parent';
  if (normalized.startsWith('/api/exam') || normalized.startsWith('/exam')) return 'exam';
  if (normalized.startsWith('/api/finance') || normalized.startsWith('/finance')) return 'finance';
  if (normalized.startsWith('/api/comm') || normalized.startsWith('/comm')) return 'comm';
  if (normalized.startsWith('/api/auth') || normalized.startsWith('/auth')) return 'auth';
  return 'other';
}

/**
 * Purpose: Decide whether global maintenance mode or a module toggle should block a portal request with HTTP 503.
 * Inputs: Persisted PortalControlsPolicy, target module key, and boolean indicating whether the actor is IT_CELL_ADMIN.
 * Outputs: Object specifying blocked flag and safe user-facing reason message.
 * Side Effects: None.
 */
export function shouldBlockPortalRequest(
  controls: PortalControlsPolicy,
  moduleKey: PortalToggleKey,
  isItCellAdmin: boolean,
): { blocked: boolean; message: string } {
  if (isItCellAdmin) return { blocked: false, message: '' };
  if (controls.maintenanceMode) {
    return {
      blocked: true,
      message: controls.maintenanceMessage.trim() || 'The ERP is temporarily undergoing maintenance. Please try again shortly.',
    };
  }
  if (controls.modules[moduleKey] === false) {
    return {
      blocked: true,
      message: `The ${moduleKey} portal is temporarily disabled by the system administrator.`,
    };
  }
  return { blocked: false, message: '' };
}

/**
 * Purpose: Compute elapsed age in hours (rounded to 1 decimal place) for a pending escalation record.
 * Inputs: createdAt Date or ISO string, and optional reference now Date.
 * Outputs: Non-negative age in hours.
 * Side Effects: None.
 */
export function computeAgeHours(createdAt: Date | string, now: Date = new Date()): number {
  const createdMs = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
  if (Number.isNaN(createdMs)) return 0;
  const diffMs = Math.max(0, now.getTime() - createdMs);
  return Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10;
}
