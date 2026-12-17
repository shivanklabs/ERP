import type { NextFunction, Request, Response } from 'express';
import { actorFrom } from '../../../../../shared/auth/backend/sessionAuth.js';
import { StudentProfile } from '../../../../dev-student/database/models/StudentProfile.js';
import { GuardianStudentLink, type GuardianRelationship } from '../../../database/models/GuardianStudentLink.js';
import { ParentProfile } from '../../../database/models/ParentProfile.js';
import {
  isGuardianVerificationManager,
  isParentActor,
  isReadOnlyParentAllowedMethod,
  isVerifiedActiveLink,
  parentRequestHasValidCsrf,
  resolveAuthorizedChildLink,
  type ParentScopeKey,
} from '../policy.js';
import { studentIdParamSchema } from '../validators.js';

export type HydratedParentProfile = {
  _id: string;
  parentProfileId: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  alternatePhone: string;
  occupation: string;
  address: string;
  preferredContactMethod: string;
  status: 'active' | 'inactive';
};

export type HydratedGuardianLink = {
  _id: string;
  parentProfileId: string;
  parentUserId: string;
  studentId: string;
  relationship: GuardianRelationship;
  isPrimaryGuardian: boolean;
  verificationStatus: 'pending' | 'verified' | 'rejected' | 'revoked';
  verificationMethod: string;
  verifiedAt: Date | null;
  verificationNote: string;
  accessMode: 'read_only';
  scopes: Record<ParentScopeKey, boolean>;
};

export type AuthorizedChildContext = {
  link: HydratedGuardianLink;
  student: {
    _id: string;
    studentId: string;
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
    status: 'active' | 'inactive' | 'graduated';
  };
};

/**
 * Purpose: Enforce CSRF token verification for all state-changing requests on the Parent Portal router.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: Calls next() on valid CSRF or safe HTTP methods; responds 403 otherwise.
 * Side Effects: Writes HTTP 403 response on invalid CSRF token.
 */
export function requireParentCsrf(req: Request, res: Response, next: NextFunction) {
  if (!parentRequestHasValidCsrf(req.method, req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
    return;
  }
  next();
}

/**
 * Purpose: Block any non-read HTTP method on parent-facing child data routes to enforce read-only parent access.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: Calls next() for GET/HEAD/OPTIONS; responds 403 for POST/PUT/PATCH/DELETE.
 * Side Effects: Writes HTTP 403 response when mutation is attempted.
 */
export function enforceReadOnlyParentAccess(req: Request, res: Response, next: NextFunction) {
  if (!isReadOnlyParentAllowedMethod(req.method)) {
    res.status(403).json({
      error: 'Parent access is read-only. Parents cannot edit marks, attendance, exam results, or fee records.',
    });
    return;
  }
  next();
}

/**
 * Purpose: Authenticate and load the active ParentProfile and all associated GuardianStudentLink records into res.locals.
 * Inputs: Express Request, Response, NextFunction (after requireAuthenticated).
 * Outputs: Populates res.locals.parentProfile and res.locals.guardianLinks, or responds 403/404.
 * Side Effects: Queries ParentProfile and GuardianStudentLink collections.
 */
export async function requireParentAccess(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    if (!isParentActor(actor)) {
      res.status(403).json({ error: 'Parent Portal access requires an active PARENT role.' });
      return;
    }

    const profileQuery = actor.parentProfileId
      ? { parentProfileId: actor.parentProfileId.trim().toUpperCase(), deletedAt: null }
      : { userId: actor.id, deletedAt: null };

    const profile = await ParentProfile.findOne(profileQuery).lean();
    if (!profile) {
      res.status(404).json({ error: 'Parent guardian profile has not been provisioned yet.' });
      return;
    }

    if (profile.status !== 'active') {
      res.status(403).json({ error: 'Your guardian profile is currently inactive. Contact the college administration.' });
      return;
    }

    const links = await GuardianStudentLink.find({
      parentProfileId: profile.parentProfileId,
      parentUserId: actor.id,
      deletedAt: null,
    })
      .sort({ isPrimaryGuardian: -1, createdAt: 1 })
      .lean();

    res.locals.parentProfile = {
      _id: String(profile._id),
      parentProfileId: profile.parentProfileId,
      userId: String(profile.userId ?? actor.id),
      fullName: profile.fullName,
      email: profile.email ?? '',
      phone: profile.phone,
      alternatePhone: profile.alternatePhone ?? '',
      occupation: profile.occupation ?? '',
      address: profile.address ?? '',
      preferredContactMethod: profile.preferredContactMethod ?? 'in_app',
      status: profile.status,
    } satisfies HydratedParentProfile;

    res.locals.guardianLinks = links.map((item) => ({
      _id: String(item._id),
      parentProfileId: item.parentProfileId,
      parentUserId: String(item.parentUserId),
      studentId: item.studentId,
      relationship: item.relationship,
      isPrimaryGuardian: Boolean(item.isPrimaryGuardian),
      verificationStatus: item.verificationStatus,
      verificationMethod: item.verificationMethod ?? 'admin_verified',
      verifiedAt: item.verifiedAt ?? null,
      verificationNote: item.verificationNote ?? '',
      accessMode: 'read_only',
      scopes: {
        academics: item.scopes?.academics ?? true,
        attendance: item.scopes?.attendance ?? true,
        results: item.scopes?.results ?? true,
        fees: item.scopes?.fees ?? true,
        notifications: item.scopes?.notifications ?? true,
        library: item.scopes?.library ?? true,
      },
    })) satisfies HydratedGuardianLink[];

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Purpose: Authorize a parent request for a specific studentId and scope, ensuring a verified active guardian link and active student record.
 * Inputs: Required ParentScopeKey for the target endpoint.
 * Outputs: Express middleware that populates res.locals.authorizedChild or returns 400/403/404.
 * Side Effects: Queries StudentProfile collection for canonical child details.
 */
export function requireAuthorizedChild(scope: ParentScopeKey) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsedStudentId = studentIdParamSchema.safeParse(req.params.studentId);
      if (!parsedStudentId.success) {
        res.status(400).json({ error: 'Invalid student identifier.' });
        return;
      }

      const links = guardianLinksFrom(res);
      const authResult = resolveAuthorizedChildLink(parsedStudentId.data, links, scope);
      if (!authResult.ok) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }

      const student = await StudentProfile.findOne({
        studentId: authResult.link.studentId,
        deletedAt: null,
      }).lean();

      if (!student) {
        res.status(404).json({ error: 'Linked student profile could not be found.' });
        return;
      }

      if (student.status === 'inactive') {
        res.status(403).json({ error: 'Linked student profile is currently inactive.' });
        return;
      }

      res.locals.authorizedChild = {
        link: authResult.link,
        student: {
          _id: String(student._id),
          studentId: student.studentId,
          rollNumber: student.rollNumber,
          fullName: student.fullName,
          departmentId: String(student.departmentId),
          departmentCode: student.departmentCode,
          departmentName: student.departmentName,
          classId: student.classId,
          semester: student.semester,
          academicYear: student.academicYear,
          admissionBatch: student.admissionBatch,
          program: student.program ?? 'B.Tech',
          avatarUrl: student.avatarUrl ?? '',
          mentorName: student.mentorName ?? 'Assigned Class Mentor',
          collegeEmail: student.collegeEmail ?? '',
          status: student.status,
        },
      } satisfies AuthorizedChildContext;

      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Purpose: Restrict guardian-link provisioning and verification endpoints to authorized college staff roles.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: Calls next() if authorized; responds 403 otherwise.
 * Side Effects: Writes HTTP 403 response on unauthorized access.
 */
export function requireGuardianManager(_req: Request, res: Response, next: NextFunction) {
  const actor = actorFrom(res);
  if (!isGuardianVerificationManager(actor)) {
    res.status(403).json({ error: 'Only authorized administrators or class mentors may manage guardian-student links.' });
    return;
  }
  next();
}

/**
 * Purpose: Retrieve the hydrated ParentProfile stored on res.locals by requireParentAccess.
 * Inputs: Express Response.
 * Outputs: HydratedParentProfile.
 * Side Effects: None.
 */
export function parentProfileFrom(res: Response): HydratedParentProfile {
  return res.locals.parentProfile as HydratedParentProfile;
}

/**
 * Purpose: Retrieve all GuardianStudentLink records stored on res.locals by requireParentAccess.
 * Inputs: Express Response.
 * Outputs: Array of HydratedGuardianLink.
 * Side Effects: None.
 */
export function guardianLinksFrom(res: Response): HydratedGuardianLink[] {
  return (res.locals.guardianLinks as HydratedGuardianLink[]) ?? [];
}

/**
 * Purpose: Filter guardian links down to verified, active, read-only links.
 * Inputs: Express Response.
 * Outputs: Array of verified HydratedGuardianLink records.
 * Side Effects: None.
 */
export function verifiedGuardianLinksFrom(res: Response): HydratedGuardianLink[] {
  return guardianLinksFrom(res).filter(isVerifiedActiveLink);
}

/**
 * Purpose: Retrieve the authorized child context stored on res.locals by requireAuthorizedChild.
 * Inputs: Express Response.
 * Outputs: AuthorizedChildContext.
 * Side Effects: None.
 */
export function authorizedChildFrom(res: Response): AuthorizedChildContext {
  return res.locals.authorizedChild as AuthorizedChildContext;
}
