import type { NextFunction, Request, Response } from 'express';
import { actorFrom, csrfMatches } from '../../../../../shared/auth/backend/sessionAuth.js';
import { StudentProfile } from '../../../database/models/StudentProfile.js';

export type HydratedStudentProfile = {
  _id: string;
  studentId: string;
  loginId: string;
  rollNumber: string;
  fullName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  classId: string;
  semester: number;
  academicYear: string;
  admissionBatch: string;
  program: string;
  avatarUrl: string;
  mentorName: string;
  collegeEmail: string;
  phone: string;
  alternateEmail: string;
  guardianContactName: string;
  guardianPhone: string;
  currentAddress: string;
  status: 'active' | 'inactive' | 'graduated';
};

export function requireStudentCsrf(req: Request, res: Response, next: NextFunction) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
    return;
  }
  next();
}

/**
 * Purpose: Enforce Student Portal authorization for STUDENT actors (self-only) and read-only cross-portal inspection for IT_CELL_ADMIN.
 * Inputs: Express request (optional ?studentId query when IT_CELL_ADMIN) and authenticated session actor.
 * Outputs: Populates res.locals.studentProfile or returns 403/404 JSON error.
 * Side Effects: Queries StudentProfile in MongoDB.
 */
export async function requireStudentAccess(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const hasStudentRole = actor.assignments.some((assignment) => assignment.role === 'STUDENT');
    const isItCellAdmin = actor.assignments.some((assignment) => assignment.role === 'IT_CELL_ADMIN');

    if (!hasStudentRole && !isItCellAdmin) {
      res.status(403).json({ error: 'Student Portal access requires an active STUDENT role.' });
      return;
    }

    const requestedStudentId = [
      typeof req.params?.studentId === 'string' ? req.params.studentId : undefined,
      typeof req.query?.studentId === 'string' ? req.query.studentId : undefined,
      typeof (req.body as { studentId?: unknown } | undefined)?.studentId === 'string'
        ? ((req.body as { studentId?: string }).studentId)
        : undefined,
    ].find((value) => typeof value === 'string' && value.trim().length > 0);

    let profile = null;

    if (isItCellAdmin && !hasStudentRole) {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
        res.status(403).json({ error: 'Admin inspection view is read-only. Manage student records from the Admin Portal (/admin).' });
        return;
      }

      if (requestedStudentId) {
        profile = await StudentProfile.findOne({ studentId: requestedStudentId.trim().toUpperCase(), deletedAt: null }).lean();
      } else {
        profile = await StudentProfile.findOne({ status: 'active', deletedAt: null }).sort({ studentId: 1 }).lean();
      }

      if (!profile) {
        res.status(404).json({ error: 'Student profile has not been provisioned yet.' });
        return;
      }
    } else {
      const actorStudentId = actor.studentId?.trim().toUpperCase();
      if (!actorStudentId) {
        res.status(403).json({ error: 'Your account is not linked to a canonical student ID.' });
        return;
      }

      if (requestedStudentId && requestedStudentId.trim().toUpperCase() !== actorStudentId) {
        res.status(403).json({ error: 'Access denied: students may only view or update their own records.' });
        return;
      }

      profile = await StudentProfile.findOne({ studentId: actorStudentId, deletedAt: null }).lean();
      if (!profile) {
        res.status(404).json({ error: 'Student profile has not been provisioned yet.' });
        return;
      }

      if (profile.status !== 'active') {
        res.status(403).json({ error: 'Your student profile is not currently active.' });
        return;
      }
    }

    res.locals.studentProfile = {
      _id: String(profile._id),
      studentId: profile.studentId,
      loginId: profile.studentId,
      rollNumber: profile.rollNumber,
      fullName: profile.fullName,
      departmentId: String(profile.departmentId),
      departmentCode: profile.departmentCode,
      departmentName: profile.departmentName,
      classId: profile.classId,
      semester: profile.semester,
      academicYear: profile.academicYear,
      admissionBatch: profile.admissionBatch,
      program: profile.program ?? 'B.Tech',
      avatarUrl: profile.avatarUrl ?? '',
      mentorName: profile.mentorName ?? 'Assigned Class Mentor',
      collegeEmail: profile.collegeEmail ?? '',
      phone: profile.phone ?? '',
      alternateEmail: profile.alternateEmail ?? '',
      guardianContactName: profile.guardianContactName ?? '',
      guardianPhone: profile.guardianPhone ?? '',
      currentAddress: profile.currentAddress ?? '',
      status: profile.status,
    } satisfies HydratedStudentProfile;

    next();
  } catch (error) {
    next(error);
  }
}

export function studentProfileFrom(res: Response): HydratedStudentProfile {
  return res.locals.studentProfile as HydratedStudentProfile;
}
