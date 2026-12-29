import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import type { NextFunction, Request, Response } from 'express';
import { User } from '../../../modules/shivank-admin/database/models/User.js';
import { buildSessionInvalidationPlan, recordUserSession, removeUserSessionIndex, UserSessionIndex } from './userSessionIndex.js';
export { createCsrfToken, csrfMatches } from './csrf.js';
export { buildSessionInvalidationPlan, recordUserSession, removeUserSessionIndex, UserSessionIndex };

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    csrfToken?: string;
    loginAt?: string;
    stepUpUntil?: number;
  }
}

export const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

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

/**
 * Purpose: Invalidate all persisted sessions for a user using the indexed UserSessionIndex collection (O(log n)).
 * Inputs: userId string and optional exceptSessionId to preserve the caller's active session.
 * Outputs: Promise<void>.
 * Side Effects: Deletes matching documents from `sessions` and `usersessionindices` without scanning the sessions collection.
 */
export async function deleteUserSessions(userId: string, exceptSessionId?: string) {
  if (!mongoose.isValidObjectId(userId)) return;
  const indexedRows = await UserSessionIndex.find({ userId: new mongoose.Types.ObjectId(userId) })
    .select('sessionId')
    .lean();

  if (indexedRows.length === 0) return;
  const targetIds = buildSessionInvalidationPlan(
    indexedRows.map((row) => row.sessionId),
    exceptSessionId,
  );
  if (targetIds.length === 0) return;
  await Promise.all([
    User.db.collection('sessions').deleteMany({ _id: { $in: targetIds as unknown as mongoose.Types.ObjectId[] } }),
    UserSessionIndex.deleteMany({ sessionId: { $in: targetIds } }),
  ]);
}

export function requireAnyRole(...roles: string[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const actor = res.locals.actor as Actor | undefined;
    if (!actor || !actor.assignments.some((assignment) => roles.includes(assignment.role))) { res.status(403).json({ error: 'You do not have permission to perform this action.' }); return; }
    next();
  };
}

/**
 * Purpose: Enforce short-lived (5-minute) step-up password confirmation on high-blast-radius admin actions
 * (e.g., finance ledger reversals, budget overrides, or sensitive security changes).
 * Inputs: Express Request with active session (either valid req.session.stepUpUntil or X-Step-Up-Password header).
 * Outputs: Calls next() on verified step-up or returns 403 { error, stepUpRequired: true }.
 * Side Effects: Updates req.session.stepUpUntil on successful inline password verification.
 */
export async function requireStepUpAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const now = Date.now();
    if (typeof req.session.stepUpUntil === 'number' && req.session.stepUpUntil > now) {
      next();
      return;
    }
    const headerPassword = req.header('X-Step-Up-Password');
    if (headerPassword && req.session.userId && mongoose.isValidObjectId(req.session.userId)) {
      const account = await User.findOne({ _id: req.session.userId, status: 'active', deletedAt: null })
        .select('+passwordHash')
        .lean();
      if (account && (await bcrypt.compare(headerPassword, account.passwordHash))) {
        req.session.stepUpUntil = now + STEP_UP_WINDOW_MS;
        next();
        return;
      }
      res.status(403).json({ error: 'Current password confirmation is incorrect.', stepUpRequired: true });
      return;
    }
    res.status(403).json({
      error: 'Confirm your current password to authorize this sensitive action.',
      stepUpRequired: true,
    });
  } catch (error) {
    next(error);
  }
}

export function actorFrom(res: Response): Actor { return res.locals.actor as Actor; }
