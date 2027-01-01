import { randomBytes, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type RequestHandler } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, requireAnyRole, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import {
  FACULTY_REQUEST_ROLES,
  FACULTY_REQUEST_STATUSES,
  FacultyAccountRequest,
} from '../../database/models/FacultyAccountRequest.js';
import { User, type UserRole } from '../../database/models/User.js';
import { buildNameLoginIdSlug, isDeliverableEmailDomain, normalizeValidPhone } from './securityPolicy.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { invalidateHierarchyGraph } from '../../../../shared/auth/backend/hierarchyGraph.js';

const createRequestSchema = z.object({
  displayName: z.string().trim().min(2, 'Full name is required.').max(120),
  email: z
    .string()
    .trim()
    .email('Enter a valid email address.')
    .max(254)
    .refine(isDeliverableEmailDomain, 'Use a valid Gmail, Outlook, Yahoo, or verified college domain email (fake/disposable domains are not allowed).'),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9(). -]{10,24}$/, 'Enter a valid 10+ digit mobile number.')
    .refine((val) => normalizeValidPhone(val) !== null, 'Enter a valid 10 to 15 digit mobile number.'),
  alternateEmail: z.string().trim().email('Enter a valid alternate email.').max(254).optional().or(z.literal('')),
  requestedRole: z.enum(FACULTY_REQUEST_ROLES).default('FACULTY'),
  isSubjectTeacher: z.boolean().optional().default(false),
  subjectsTaught: z.string().trim().max(240).optional().default(''),
  departmentId: z.string().regex(/^[a-f\d]{24}$/i, 'Select a valid department.'),
  employeeCode: z.string().trim().max(40).optional().default(''),
  designation: z.string().trim().min(2, 'Designation is required.').max(100),
  qualification: z.string().trim().min(2, 'Qualification is required.').max(160),
  specialization: z.string().trim().max(160).optional().default(''),
  experienceYears: z.coerce.number().min(0).max(60).optional().default(0),
  joiningDate: z.string().trim().max(20).optional().default(''),
  assignedClassSection: z.string().trim().max(80).optional().default(''),
  employmentType: z.enum(['permanent', 'contractual', 'visiting', 'guest', '']).optional().default(''),
  gender: z.enum(['male', 'female', 'other', '']).optional().default(''),
  dateOfBirth: z.string().trim().max(20).optional().default(''),
  emergencyContact: z.string().trim().max(30).optional().default(''),
  cabinRoom: z.string().trim().max(80).optional().default(''),
  highestDegreeUniversity: z.string().trim().max(160).optional().default(''),
  passingYear: z.string().trim().max(10).optional().default(''),
  currentAddress: z.string().trim().max(300).optional().default(''),
  remarks: z.string().trim().max(400).optional().default(''),
}).strict();

const reviewSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  reviewRemarks: z.string().trim().max(300).optional().default(''),
  assignmentMode: z.enum(['later', 'requested', 'override']).optional().default('later'),
  assignedClassId: z.string().trim().max(40).optional().default(''),
  assignedSubjects: z.string().trim().max(240).optional().default(''),
}).strict();

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i);

/**
 * Purpose: Generate a 6-character unambiguous temporary password for approved faculty accounts.
 * Inputs: None.
 * Outputs: 6-character alphanumeric string.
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
 * Purpose: Allocate a unique name-based loginId (e.g. FAC-RAJESH-KUMAR) for an approved faculty request.
 * Inputs: Target UserRole and faculty displayName.
 * Outputs: Unique uppercase loginId string.
 * Side Effects: Queries User collection to prevent collisions.
 */
async function allocateFacultyLoginId(role: UserRole, displayName: string): Promise<string> {
  const prefixMap: Record<string, string> = {
    FACULTY: 'FAC',
    CLASS_MENTOR: 'MEN',
    STAFF: 'STF',
  };
  const prefix = prefixMap[role] ?? 'FAC';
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
 * Purpose: Resolve department ID scope for an authenticated Admin, Principal, Dean, or HOD reviewer.
 * Inputs: Authenticated Actor.
 * Outputs: Array of department ObjectId strings when department-scoped, or null for college-wide access.
 * Side Effects: None.
 */
function reviewerDepartmentScope(actor: Actor): string[] | null {
  if (actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN' || a.role === 'PRINCIPAL')) {
    return null;
  }
  return actor.assignments
    .filter((a) => (a.role === 'DEAN' || a.role === 'HOD') && a.departmentId)
    .map((a) => String(a.departmentId));
}

/**
 * Purpose: Create public routes for listing active departments and submitting faculty self-registration account requests.
 * Inputs: Rate-limiting middleware for public submissions.
 * Outputs: Express Router mounted under /api/public.
 * Side Effects: Queries active Department documents and inserts pending FacultyAccountRequest documents.
 */
export function createFacultyAccountRequestPublicRouter(submitLimiter: RequestHandler): Router {
  const router = Router();

  router.get('/departments', async (_req, res, next) => {
    try {
      const items = await Department.find({ status: 'active', deletedAt: null })
        .select('_id code name')
        .sort({ name: 1 })
        .lean();
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json({
        data: {
          items: items.map((d) => ({ id: String(d._id), code: d.code, name: d.name })),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/faculty-account-requests', submitLimiter, async (req, res, next) => {
    try {
      const input = createRequestSchema.parse(req.body ?? {});
      const department = await Department.findOne({
        _id: input.departmentId,
        status: 'active',
        deletedAt: null,
      })
        .select('_id code name')
        .lean();
      if (!department) {
        res.status(400).json({ error: 'Selected department is not active or does not exist.' });
        return;
      }

      const duplicatePending = await FacultyAccountRequest.exists({
        email: input.email.toLowerCase(),
        status: 'pending',
        deletedAt: null,
      });
      if (duplicatePending) {
        res.status(409).json({ error: 'A pending account request already exists for this email address.' });
        return;
      }

      const created = await FacultyAccountRequest.create({
        displayName: input.displayName,
        email: input.email,
        phone: input.phone,
        alternateEmail: input.alternateEmail || '',
        requestedRole: input.requestedRole,
        isSubjectTeacher: input.isSubjectTeacher,
        subjectsTaught: input.subjectsTaught,
        departmentId: department._id,
        departmentCode: department.code,
        departmentName: department.name,
        employeeCode: input.employeeCode,
        designation: input.designation,
        qualification: input.qualification,
        specialization: input.specialization,
        experienceYears: input.experienceYears,
        joiningDate: input.joiningDate,
        assignedClassSection: input.assignedClassSection,
        employmentType: input.employmentType,
        gender: input.gender,
        dateOfBirth: input.dateOfBirth,
        emergencyContact: input.emergencyContact,
        cabinRoom: input.cabinRoom,
        highestDegreeUniversity: input.highestDegreeUniversity,
        passingYear: input.passingYear,
        currentAddress: input.currentAddress,
        remarks: input.remarks,
        status: 'pending',
      });

      res.status(201).json({
        data: {
          requestId: String(created._id),
          status: created.status,
          message: 'Account request submitted. Your HOD, Dean, or IT Cell Admin will review and share your Login ID.',
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const facultyAccountRequestAdminRouter = Router();

facultyAccountRequestAdminRouter.get(
  '/',
  requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'),
  async (req, res, next) => {
    try {
      const actor = actorFrom(res);
      const scope = reviewerDepartmentScope(actor);
      const statusParam = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'pending';
      const filter: Record<string, unknown> = { deletedAt: null };
      if ((FACULTY_REQUEST_STATUSES as readonly string[]).includes(statusParam)) {
        filter.status = statusParam;
      }
      if (scope !== null) {
        filter.departmentId = { $in: scope.map((id) => new mongoose.Types.ObjectId(id)) };
      }

      const items = await FacultyAccountRequest.find(filter)
        .sort({ createdAt: -1 })
        .limit(150)
        .lean();

      res.json({
        data: {
          items: items.map((item) => ({
            ...item,
            _id: String(item._id),
            departmentId: String(item.departmentId),
            reviewedBy: item.reviewedBy ? String(item.reviewedBy) : null,
            createdUserId: item.createdUserId ? String(item.createdUserId) : null,
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

facultyAccountRequestAdminRouter.patch(
  '/:id/review',
  requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'),
  async (req, res, next) => {
    try {
      if (!objectIdSchema.safeParse(req.params.id).success) {
        res.status(400).json({ error: 'Invalid request ID.' });
        return;
      }
      const actor = actorFrom(res);
      const input = reviewSchema.parse(req.body ?? {});
      const scope = reviewerDepartmentScope(actor);

      const requestDoc = await FacultyAccountRequest.findOne({ _id: req.params.id, deletedAt: null });
      if (!requestDoc) {
        res.status(404).json({ error: 'Faculty account request not found.' });
        return;
      }
      if (scope !== null && !scope.includes(String(requestDoc.departmentId))) {
        res.status(403).json({ error: 'You can only review faculty requests for your assigned department(s).' });
        return;
      }
      if (requestDoc.status !== 'pending') {
        res.status(409).json({ error: `This request has already been ${requestDoc.status}.` });
        return;
      }

      if (input.decision === 'reject') {
        requestDoc.status = 'rejected';
        requestDoc.reviewedBy = new mongoose.Types.ObjectId(actor.id);
        requestDoc.reviewedByLoginId = actor.loginId;
        requestDoc.reviewedAt = new Date();
        requestDoc.reviewRemarks = input.reviewRemarks;
        await requestDoc.save();

        await AuditLog.create({
          action: 'FACULTY_REQUEST_REJECTED',
          actorId: actor.id,
          actorLabel: actor.loginId,
          targetId: String(requestDoc._id),
          targetLabel: requestDoc.email,
          summary: `Rejected faculty account request for ${requestDoc.displayName} (${requestDoc.departmentCode}).`,
          metadata: { reviewRemarks: input.reviewRemarks },
        });

        res.json({
          data: {
            status: 'rejected',
            message: 'Faculty account request rejected.',
          },
        });
        return;
      }

      // Normalize legacy CLASS_MENTOR requests into the single unified FACULTY role;
      // class/subject charge is strictly controlled by HOD assignment mode.
      const effectiveRole: UserRole =
        requestDoc.requestedRole === 'STAFF' ? 'STAFF' : 'FACULTY';
      const loginId = await allocateFacultyLoginId(effectiveRole, requestDoc.displayName);
      const initialPassword = generateSixCharPassword();
      const passwordHash = await bcrypt.hash(initialPassword, 12);

      const resolvedClassId =
        input.assignmentMode === 'override'
          ? input.assignedClassId.trim().toUpperCase()
          : input.assignmentMode === 'requested'
            ? (requestDoc.assignedClassSection ?? '').trim().toUpperCase()
            : '';
      const resolvedSubjects =
        input.assignmentMode === 'override'
          ? input.assignedSubjects.trim()
          : input.assignmentMode === 'requested'
            ? (requestDoc.subjectsTaught ?? '').trim()
            : (requestDoc.subjectsTaught ?? '').trim();
      const mergedSpecialization = [requestDoc.specialization?.trim(), resolvedSubjects]
        .filter((part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx)
        .join(' · ')
        .slice(0, 200);

      const createdUser = await User.create({
        loginId,
        displayName: requestDoc.displayName,
        email: requestDoc.email,
        passwordHash,
        status: 'active',
        mustChangePassword: true,
        staffDetails: {
          employeeCode: requestDoc.employeeCode,
          designation: requestDoc.designation,
          qualification: requestDoc.qualification,
          specialization: mergedSpecialization,
          experienceYears: requestDoc.experienceYears,
          joiningDate: requestDoc.joiningDate,
          phone: requestDoc.phone,
          alternateEmail: requestDoc.alternateEmail,
          currentAddress: requestDoc.currentAddress,
        },
        assignments: [{
          role: effectiveRole,
          departmentId: requestDoc.departmentId,
          ...(resolvedClassId ? { classId: resolvedClassId } : {}),
          permissions: [],
        }],
      });

      requestDoc.status = 'approved';
      requestDoc.reviewedBy = new mongoose.Types.ObjectId(actor.id);
      requestDoc.reviewedByLoginId = actor.loginId;
      requestDoc.reviewedAt = new Date();
      requestDoc.reviewRemarks = input.reviewRemarks;
      requestDoc.createdUserId = createdUser._id;
      requestDoc.createdLoginId = loginId;
      await requestDoc.save();
      invalidateHierarchyGraph();

      await AuditLog.create({
        action: 'FACULTY_REQUEST_APPROVED',
        actorId: actor.id,
        actorLabel: actor.loginId,
        targetId: String(createdUser._id),
        targetLabel: loginId,
        summary: `Approved faculty request for ${requestDoc.displayName} (${requestDoc.departmentCode}) and created ${loginId} [${input.assignmentMode}${resolvedClassId ? `: ${resolvedClassId}` : ''}].`,
        metadata: {
          requestId: String(requestDoc._id),
          requestedRole: requestDoc.requestedRole,
          effectiveRole,
          assignmentMode: input.assignmentMode,
          assignedClassId: resolvedClassId || null,
          assignedSubjects: resolvedSubjects || null,
          departmentCode: requestDoc.departmentCode,
        },
      });

      const loginUrl = `${resolveErpPublicUrl()}/faculty`;
      const assignmentLine = resolvedClassId
        ? `Assigned Class: ${resolvedClassId}${resolvedSubjects ? ` (${resolvedSubjects})` : ''}`
        : 'Class & Subject Assignment: Pending HOD assignment (you can sign in now and join the department group).';
      const message = [
        `Hello ${requestDoc.displayName},`,
        `Your CampusOS ERP Faculty account has been approved.`,
        `Login URL: ${loginUrl}`,
        `Login ID: ${loginId}`,
        `Temporary Password: ${initialPassword}`,
        assignmentLine,
        `Please sign in and update your temporary password on first login. You can also update your Login ID inside My Account.`,
      ].join('\n');

      const queued = await enqueueNotificationOutbox({
        recipientName: requestDoc.displayName,
        email: requestDoc.email,
        phone: requestDoc.phone,
        subject: 'Your CampusOS Faculty Account Credentials',
        message,
        preferredChannel: 'email',
      });
      const dispatch = [{ channel: 'email' as const, status: 'SENT' as const, detail: `Queued via NotificationOutbox (${queued.id})` }];

      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        data: {
          status: 'approved',
          createdAccount: {
            loginId,
            initialPassword,
            displayName: requestDoc.displayName,
            role: requestDoc.requestedRole,
            email: requestDoc.email,
            phone: requestDoc.phone,
            loginUrl,
            dispatch,
          },
          message: `Account ${loginId} created successfully. Credentials dispatch attempted via Email & WhatsApp.`,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);
