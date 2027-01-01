import { randomBytes, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, deleteUserSessions, requireAnyRole, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { buildNameLoginIdSlug } from './securityPolicy.js';
import { Department } from '../../database/models/Department.js';
import { FacultyReplacementRequest } from '../../database/models/FacultyReplacementRequest.js';
import { User, type UserRole } from '../../database/models/User.js';

export const facultyReplacementRouter = Router();

const idSchema = z.string().regex(/^[a-f\d]{24}$/i);

const safeAvatarSchema = z
  .string()
  .trim()
  .max(280000)
  .refine(
    (val) =>
      val === '' ||
      /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val) ||
      /^https:\/\/.+/.test(val),
    'Photo must be a valid JPEG, PNG, or WebP image.',
  );

const replacementPayloadSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254).optional().or(z.literal('')).default(''),
    role: z.enum(['FACULTY', 'CLASS_MENTOR']).default('FACULTY'),
    classId: z.string().trim().toUpperCase().max(80).optional().default(''),
    avatarUrl: safeAvatarSchema.optional().default(''),
    employeeCode: z.string().trim().toUpperCase().max(40).optional().default(''),
    designation: z.string().trim().max(100).optional().default(''),
    qualification: z.string().trim().max(160).optional().default(''),
    specialization: z.string().trim().max(160).optional().default(''),
    experienceYears: z.coerce.number().min(0).max(60).optional().default(0),
    joiningDate: z.string().trim().max(20).optional().default(''),
    phone: z.string().trim().max(30).optional().default(''),
    alternateEmail: z.string().trim().email().max(254).optional().or(z.literal('')).default(''),
    currentAddress: z.string().trim().max(300).optional().default(''),
  })
  .strict();

const createReplacementSchema = z
  .object({
    outgoingUserId: idSchema,
    reason: z.string().trim().min(5).max(500),
    effectiveDate: z.string().trim().max(20).optional().default(''),
    deactivateOutgoing: z.boolean().optional().default(true),
    replacement: replacementPayloadSchema,
  })
  .strict();

const decisionSchema = z
  .object({
    status: z.enum(['approved', 'rejected']),
    reviewRemarks: z.string().trim().max(300).optional().default(''),
  })
  .strict();

/**
 * Purpose: Check whether an actor holds any of the provided role names.
 * Inputs: Authenticated Actor and variadic role strings.
 * Outputs: Boolean true when actor has at least one matching role.
 * Side Effects: None.
 */
function hasRole(actor: Actor, ...roles: string[]): boolean {
  return actor.assignments.some((entry) => roles.includes(entry.role));
}

/**
 * Purpose: Extract unique department ObjectId strings from an actor's assignments.
 * Inputs: Authenticated Actor.
 * Outputs: Array of department ID strings.
 * Side Effects: None.
 */
function actorDepartmentIds(actor: Actor): string[] {
  return [...new Set(actor.assignments.map((entry) => entry.departmentId).filter((v): v is string => Boolean(v)))];
}

/**
 * Purpose: Generate a random 6-character alphanumeric password for newly provisioned replacement faculty.
 * Inputs: None.
 * Outputs: 6-character password string.
 * Side Effects: None.
 */
function generateSixCharPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < 10; i += 1) {
    result += alphabet[randomInt(alphabet.length)];
  }
  return result;
}

/**
 * Purpose: Allocate a unique institutional loginId using the replacement faculty member's name (e.g. FAC-ANITA-SHARMA) with collision suffix and random fallback.
 * Inputs: Target UserRole ('FACULTY' | 'CLASS_MENTOR') and optional displayName.
 * Outputs: Unique uppercase loginId string.
 * Side Effects: Queries User collection to guarantee uniqueness.
 */
async function allocateLoginId(role: UserRole, displayName?: string): Promise<string> {
  const prefix = role === 'CLASS_MENTOR' ? 'MEN' : 'FAC';
  const slug = buildNameLoginIdSlug(displayName);
  if (slug) {
    const base = `${prefix}-${slug}`;
    if (!(await User.exists({ loginId: base }))) return base;
    for (let suffix = 2; suffix <= 999; suffix += 1) {
      const candidate = `${base}-${suffix}`;
      if (!(await User.exists({ loginId: candidate }))) return candidate;
    }
  }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
    if (!(await User.exists({ loginId: candidate }))) return candidate;
  }
  throw new Error('Could not allocate a unique login ID.');
}

/**
 * Purpose: List faculty replacement requests visible to the signed-in supervisor or administrator.
 * Inputs: Authenticated GET request (optional status filter).
 * Outputs: JSON list of FacultyReplacementRequest records scoped by role.
 * Side Effects: Queries FacultyReplacementRequest collection.
 */
facultyReplacementRouter.get('/', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const collegeWide = hasRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    const scopes = actorDepartmentIds(actor).map((id) => new mongoose.Types.ObjectId(id));
    const statusParam = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';

    const filter: Record<string, unknown> = collegeWide
      ? {}
      : scopes.length
        ? { departmentId: { $in: scopes } }
        : { _id: null };
    if (['pending', 'approved', 'rejected'].includes(statusParam)) {
      filter.status = statusParam;
    }

    const items = await FacultyReplacementRequest.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json({
      data: {
        items: items.map((item) => ({
          ...item,
          _id: String(item._id),
          departmentId: String(item.departmentId),
          outgoingUserId: String(item.outgoingUserId),
          requestedBy: String(item.requestedBy),
          reviewedBy: item.reviewedBy ? String(item.reviewedBy) : null,
          createdUserId: item.createdUserId ? String(item.createdUserId) : null,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Allow HOD, Dean, Principal, or IT Cell Admin to submit a faculty replacement request to Admin with full replacement details.
 * Inputs: Outgoing faculty user ID, reason, effectiveDate, deactivateOutgoing flag, and full replacement faculty profile + photo.
 * Outputs: HTTP 201 JSON with created FacultyReplacementRequest record.
 * Side Effects: Inserts FacultyReplacementRequest and logs FACULTY_REPLACEMENT_REQUESTED in AuditLog.
 */
facultyReplacementRouter.post('/', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = createReplacementSchema.parse(req.body ?? {});

    if (input.replacement.role === 'CLASS_MENTOR' && !input.replacement.classId) {
      res.status(400).json({ error: 'Assigned class ID is required when replacement role is CLASS_MENTOR.' });
      return;
    }

    const outgoing = await User.findOne({ _id: input.outgoingUserId, deletedAt: null }).lean();
    if (!outgoing) {
      res.status(404).json({ error: 'Outgoing faculty account not found.' });
      return;
    }

    const facultyAssignment = outgoing.assignments.find((entry) => ['FACULTY', 'CLASS_MENTOR'].includes(entry.role));
    if (!facultyAssignment || !facultyAssignment.departmentId) {
      res.status(400).json({ error: 'Selected user is not a department-assigned faculty or class mentor.' });
      return;
    }

    const deptIdStr = String(facultyAssignment.departmentId);
    const collegeWide = hasRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    if (!collegeWide && !actorDepartmentIds(actor).includes(deptIdStr)) {
      res.status(403).json({ error: 'You can only request replacements for faculty in your own department.' });
      return;
    }

    const department = await Department.findOne({ _id: facultyAssignment.departmentId, status: 'active', deletedAt: null })
      .select('_id code name')
      .lean();
    if (!department) {
      res.status(404).json({ error: 'Department for the selected faculty member is not active.' });
      return;
    }

    const requestedByRole = hasRole(actor, 'IT_CELL_ADMIN')
      ? 'IT_CELL_ADMIN'
      : hasRole(actor, 'PRINCIPAL')
        ? 'PRINCIPAL'
        : hasRole(actor, 'DEAN')
          ? 'DEAN'
          : 'HOD';

    const created = await FacultyReplacementRequest.create({
      requestedBy: new mongoose.Types.ObjectId(actor.id),
      requestedByLoginId: actor.loginId,
      requestedByName: actor.displayName,
      requestedByRole,
      departmentId: department._id,
      departmentCode: department.code,
      departmentName: department.name,
      outgoingUserId: outgoing._id,
      outgoingLoginId: outgoing.loginId,
      outgoingName: outgoing.displayName,
      outgoingRole: facultyAssignment.role,
      reason: input.reason,
      effectiveDate: input.effectiveDate,
      deactivateOutgoing: input.deactivateOutgoing,
      replacement: input.replacement,
      status: 'pending',
    });

    await AuditLog.create({
      action: 'FACULTY_REPLACEMENT_REQUESTED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(created._id),
      targetLabel: outgoing.loginId,
      summary: `Requested replacement for ${outgoing.displayName} (${outgoing.loginId}) with ${input.replacement.displayName}.`,
      metadata: { departmentCode: department.code, replacementRole: input.replacement.role },
    });

    res.status(201).json({
      data: {
        ...created.toObject(),
        _id: String(created._id),
        departmentId: String(created.departmentId),
        outgoingUserId: String(created.outgoingUserId),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Purpose: Allow IT_CELL_ADMIN or PRINCIPAL to approve (and auto-provision) or reject a pending faculty replacement request.
 * Inputs: Request ID param and { status: 'approved' | 'rejected', reviewRemarks }.
 * Outputs: JSON with updated request and newly created account credentials when approved.
 * Side Effects: On approval, creates replacement User with photo & staffDetails, optionally deactivates outgoing teacher, and records AuditLog.
 */
facultyReplacementRouter.patch('/:id/decision', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid replacement request ID.' });
      return;
    }
    const actor = actorFrom(res);
    const input = decisionSchema.parse(req.body ?? {});

    const requestDoc = await FacultyReplacementRequest.findOne({ _id: req.params.id, status: 'pending' });
    if (!requestDoc) {
      res.status(404).json({ error: 'Pending faculty replacement request not found.' });
      return;
    }

    if (input.status === 'rejected') {
      requestDoc.status = 'rejected';
      requestDoc.reviewedBy = new mongoose.Types.ObjectId(actor.id);
      requestDoc.reviewedByLoginId = actor.loginId;
      requestDoc.reviewedAt = new Date();
      requestDoc.reviewRemarks = input.reviewRemarks;
      await requestDoc.save();

      await AuditLog.create({
        action: 'FACULTY_REPLACEMENT_REJECTED',
        actorId: actor.id,
        actorLabel: actor.loginId,
        targetId: String(requestDoc._id),
        targetLabel: requestDoc.outgoingLoginId,
        summary: `Rejected faculty replacement request for ${requestDoc.outgoingName}.`,
        metadata: { reviewRemarks: input.reviewRemarks },
      });

      res.json({ data: { request: { ...requestDoc.toObject(), _id: String(requestDoc._id) }, createdAccount: null } });
      return;
    }

    const rep = requestDoc.replacement;
    const loginId = await allocateLoginId(rep.role as UserRole, rep.displayName);
    const initialPassword = generateSixCharPassword();
    const passwordHash = await bcrypt.hash(initialPassword, 12);

    const newAccount = await User.create({
      loginId,
      displayName: rep.displayName,
      email: rep.email || undefined,
      avatarUrl: rep.avatarUrl ?? '',
      staffDetails: {
        employeeCode: rep.employeeCode ?? '',
        designation: rep.designation ?? '',
        qualification: rep.qualification ?? '',
        specialization: rep.specialization ?? '',
        experienceYears: rep.experienceYears ?? 0,
        joiningDate: rep.joiningDate ?? '',
        phone: rep.phone ?? '',
        alternateEmail: rep.alternateEmail ?? '',
        currentAddress: rep.currentAddress ?? '',
      },
      passwordHash,
      status: 'active',
      mustChangePassword: true,
      assignments: [
        {
          role: rep.role,
          departmentId: requestDoc.departmentId,
          classId: rep.classId || undefined,
          permissions: [],
        },
      ],
    });

    if (requestDoc.deactivateOutgoing) {
      await User.updateOne({ _id: requestDoc.outgoingUserId, deletedAt: null }, { $set: { status: 'inactive' } });
      await deleteUserSessions(String(requestDoc.outgoingUserId));
    }

    requestDoc.status = 'approved';
    requestDoc.reviewedBy = new mongoose.Types.ObjectId(actor.id);
    requestDoc.reviewedByLoginId = actor.loginId;
    requestDoc.reviewedAt = new Date();
    requestDoc.reviewRemarks = input.reviewRemarks;
    requestDoc.createdUserId = newAccount._id;
    requestDoc.createdLoginId = loginId;
    await requestDoc.save();

    await AuditLog.create({
      action: 'FACULTY_REPLACEMENT_APPROVED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(newAccount._id),
      targetLabel: loginId,
      summary: `Approved replacement of ${requestDoc.outgoingLoginId} with ${rep.displayName} (${loginId}).`,
      metadata: {
        requestId: String(requestDoc._id),
        outgoingLoginId: requestDoc.outgoingLoginId,
        deactivatedOutgoing: requestDoc.deactivateOutgoing,
      },
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        request: { ...requestDoc.toObject(), _id: String(requestDoc._id) },
        createdAccount: { loginId, initialPassword, displayName: rep.displayName, role: rep.role },
      },
    });
  } catch (error) {
    next(error);
  }
});
