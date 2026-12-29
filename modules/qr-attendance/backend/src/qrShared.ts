import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';

export class QrAttendanceError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const ADMIN_WIDE_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL']);
export const BUILDING_ADMIN_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN']);
export const SUPERVISOR_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD']);

export function hasRole(actor: Actor, allowed: Set<string>): boolean {
  return actor.assignments.some((a) => allowed.has(a.role));
}

export function actorDepartmentIds(actor: Actor): string[] {
  return actor.assignments
    .map((a) => a.departmentId)
    .filter((id): id is string => Boolean(id && mongoose.isValidObjectId(id)));
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function assertObjectId(id: string, label: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new QrAttendanceError(400, `Invalid ${label}.`);
  }
}

/**
 * Purpose: Write an institutional AuditLog entry for QR attendance lifecycle, building CRUD, or overrides.
 * Inputs: Actor, action code, summary, optional targetId/targetLabel/metadata.
 * Outputs: Promise<void>.
 * Side Effects: Inserts AuditLog document.
 */
export async function writeSystemAudit(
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
    summary: summary.slice(0, 240),
    metadata,
  });
}

export function readDuplicateKeyMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 11000) return null;
  const msg = error instanceof Error ? error.message : '';
  if (msg.includes('deviceHash')) {
    return 'This device has already marked attendance for another student in this session.';
  }
  return 'Attendance is already marked for this student in this session.';
}
