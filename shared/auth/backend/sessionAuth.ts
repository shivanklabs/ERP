import mongoose from 'mongoose';
import type { NextFunction, Request, Response } from 'express';
import { User } from '../../../modules/shivank-admin/database/models/User.js';
export { createCsrfToken, csrfMatches } from './csrf.js';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    csrfToken?: string;
    loginAt?: string;
  }
}

export type Actor = {
  id: string;
  loginId: string;
  displayName: string;
  studentId?: string;
  parentProfileId?: string;
  assignments: Array<{ role: string; departmentId?: string; classId?: string; permissions: string[] }>;
  status: string;
  mustChangePassword: boolean;
  preferredNotificationChannel?: 'email' | 'whatsapp' | 'sms' | 'in_app';
};

/**
 * Purpose: Authenticate incoming Express requests from MongoDB session and hydrate res.locals.actor.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: Calls next() on active authenticated user or responds 401/403.
 * Side Effects: Destroys invalid sessions and attaches Actor metadata to res.locals.actor.
 */
export async function requireAuthenticated(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.session.userId) { res.status(401).json({ error: 'Authentication required.' }); return; }
    const account = await User.findOne({ _id: req.session.userId, status: 'active', deletedAt: null })
      .select('_id loginId displayName studentId parentProfileId assignments status mustChangePassword preferredNotificationChannel')
      .lean();
    if (!account) { req.session.destroy(() => undefined); res.status(401).json({ error: 'Authentication required.' }); return; }
    res.locals.actor = {
      id: String(account._id), loginId: account.loginId, displayName: account.displayName,
      studentId: account.studentId ?? undefined,
      parentProfileId: account.parentProfileId ?? undefined,
      assignments: account.assignments.map((entry) => ({ role: entry.role, departmentId: entry.departmentId ? String(entry.departmentId) : undefined, classId: entry.classId ?? undefined, permissions: entry.permissions ?? [] })),
      status: account.status,
      mustChangePassword: account.mustChangePassword,
      preferredNotificationChannel: (account.preferredNotificationChannel as Actor['preferredNotificationChannel']) ?? 'email',
    } satisfies Actor;
    const authPath = `${req.baseUrl}${req.path}`.replace(/^\/api(?=\/)/, '');
    const passwordChangeAllowlist = ['/auth/change-password', '/auth/me', '/auth/logout'];
    if (account.mustChangePassword && !passwordChangeAllowlist.includes(authPath)) {
      res.status(403).json({ error: 'Change your temporary password before using the portal.' }); return;
    }
    next();
  } catch (error) { next(error); }
}

export async function deleteUserSessions(userId: string, exceptSessionId?: string) {
  if (!mongoose.isValidObjectId(userId)) return;
  const escapedId = userId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filter: Record<string, unknown> = { session: { $regex: `"userId"\\s*:\\s*"${escapedId}"` } };
  if (exceptSessionId) filter._id = { $ne: exceptSessionId };
  await User.db.collection('sessions').deleteMany(filter);
}

export function requireAnyRole(...roles: string[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const actor = res.locals.actor as Actor | undefined;
    if (!actor || !actor.assignments.some((assignment) => roles.includes(assignment.role))) { res.status(403).json({ error: 'You do not have permission to perform this action.' }); return; }
    next();
  };
}

export function actorFrom(res: Response): Actor { return res.locals.actor as Actor; }
