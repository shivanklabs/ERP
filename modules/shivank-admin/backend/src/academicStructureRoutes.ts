import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { ProfileChangeRequest } from '../../../dev-student/database/models/ProfileChangeRequest.js';
import { actorFrom, requireAnyRole } from '../../../../shared/auth/backend/sessionAuth.js';
import { withTransaction, sessionOpt } from '../../../../shared/auth/backend/transaction.js';
import { AcademicTerm } from '../../database/models/AcademicTerm.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { Program } from '../../database/models/Program.js';
import { canAccessStudentScope } from './securityPolicy.js';

export const academicStructureRouter = Router();

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid resource ID.');

const programCreateSchema = z.object({
  code: z.string().trim().min(2).max(24),
  name: z.string().trim().min(2).max(140),
  degreeType: z.enum(['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE']).default('UG'),
  departmentId: objectIdSchema,
  durationSemesters: z.coerce.number().int().min(1).max(16).default(8),
  description: z.string().trim().max(1000).optional().default(''),
  highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional().default([]),
  eligibility: z.string().trim().max(300).optional().default(''),
  totalSeats: z.coerce.number().int().min(0).max(10000).optional().default(0),
  isActive: z.boolean().default(true),
}).strict();

const programUpdateSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  degreeType: z.enum(['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE']).optional(),
  durationSemesters: z.coerce.number().int().min(1).max(16).optional(),
  description: z.string().trim().max(1000).optional(),
  highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
  eligibility: z.string().trim().max(300).optional(),
  totalSeats: z.coerce.number().int().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
}).strict();

const termCreateSchema = z.object({
  academicYear: z.string().trim().min(4).max(20),
  termCode: z.string().trim().min(2).max(32),
  semesterType: z.enum(['ODD', 'EVEN', 'SUMMER']).default('ODD'),
  startDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid startDate.'),
  endDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid endDate.'),
  isCurrent: z.boolean().default(false),
}).strict();

const termUpdateSchema = z.object({
  academicYear: z.string().trim().min(4).max(20).optional(),
  semesterType: z.enum(['ODD', 'EVEN', 'SUMMER']).optional(),
  startDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid startDate.').optional(),
  endDate: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid endDate.').optional(),
  isCurrent: z.boolean().optional(),
}).strict();

// Programs CRUD
academicStructureRouter.get('/programs', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { deletedAt: null };
    if (typeof req.query.departmentId === 'string' && mongoose.isValidObjectId(req.query.departmentId)) {
      filter.departmentId = req.query.departmentId;
    }
    const items = await Program.find(filter).sort({ code: 1 }).lean();
    res.setHeader('Cache-Control', 'private, max-age=30');
    res.json({ data: { items } });
  } catch (error) { next(error); }
});

academicStructureRouter.post('/programs', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = programCreateSchema.parse(req.body ?? {});
    const deptExists = await Department.exists({ _id: input.departmentId, deletedAt: null });
    if (!deptExists) { res.status(404).json({ error: 'Department not found.' }); return; }
    const created = await Program.create({
      code: input.code.toUpperCase(),
      name: input.name,
      degreeType: input.degreeType,
      departmentId: input.departmentId,
      durationSemesters: input.durationSemesters,
      description: input.description,
      highlights: input.highlights,
      eligibility: input.eligibility,
      totalSeats: input.totalSeats,
      isActive: input.isActive,
    });
    await AuditLog.create({
      action: 'PROGRAM_CREATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(created._id),
      targetLabel: created.code,
      summary: `Created program ${created.code} (${created.name}).`,
    });
    res.status(201).json({ data: created });
  } catch (error) { next(error); }
});

academicStructureRouter.patch('/programs/:id', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const id = objectIdSchema.parse(req.params.id);
    const input = programUpdateSchema.parse(req.body ?? {});
    const updated = await Program.findOneAndUpdate(
      { _id: id, deletedAt: null },
      { $set: input },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) { res.status(404).json({ error: 'Program not found.' }); return; }
    await AuditLog.create({
      action: 'PROGRAM_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(updated._id),
      targetLabel: updated.code,
      summary: `Updated program ${updated.code}.`,
    });
    res.json({ data: updated });
  } catch (error) { next(error); }
});

academicStructureRouter.delete('/programs/:id', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const id = objectIdSchema.parse(req.params.id);
    const archived = await Program.findOneAndUpdate(
      { _id: id, deletedAt: null },
      { $set: { deletedAt: new Date(), isActive: false } },
      { new: true },
    ).lean();
    if (!archived) { res.status(404).json({ error: 'Program not found.' }); return; }
    await AuditLog.create({
      action: 'PROGRAM_ARCHIVED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(archived._id),
      targetLabel: archived.code,
      summary: `Archived program ${archived.code}.`,
    });
    res.json({ data: { deleted: true, id: String(archived._id) } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Restore a previously archived Program (10s Undo support).
 * Inputs: Program ObjectId param.
 * Outputs: JSON { data: { restored: true, id, code } }.
 * Side Effects: Clears deletedAt, reactivates isActive on Program, and writes PROGRAM_RESTORED to AuditLog.
 */
academicStructureRouter.post('/programs/:id/restore', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const id = objectIdSchema.parse(req.params.id);
    const restored = await Program.findOneAndUpdate(
      { _id: id, deletedAt: { $ne: null } },
      { $set: { deletedAt: null, isActive: true } },
      { new: true },
    ).lean();
    if (!restored) { res.status(404).json({ error: 'Archived program not found.' }); return; }
    await AuditLog.create({
      action: 'PROGRAM_RESTORED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(restored._id),
      targetLabel: restored.code,
      summary: `Restored program ${restored.code}.`,
    });
    res.json({ data: { restored: true, id: String(restored._id), code: restored.code } });
  } catch (error) { next(error); }
});

// AcademicTerms CRUD
academicStructureRouter.get('/academic-terms', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'), async (_req, res, next) => {
  try {
    const items = await AcademicTerm.find({ deletedAt: null }).sort({ startDate: -1 }).lean();
    res.setHeader('Cache-Control', 'private, max-age=30');
    res.json({ data: { items } });
  } catch (error) { next(error); }
});

academicStructureRouter.post('/academic-terms', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = termCreateSchema.parse(req.body ?? {});
    const startDate = new Date(input.startDate);
    const endDate = new Date(input.endDate);
    if (endDate <= startDate) { res.status(400).json({ error: 'endDate must be after startDate.' }); return; }

    const created = await withTransaction(async (session) => {
      if (input.isCurrent) {
        await AcademicTerm.updateMany({ deletedAt: null, isCurrent: true }, { $set: { isCurrent: false } }, sessionOpt(session));
      }
      const [doc] = await AcademicTerm.create(
        [{
          academicYear: input.academicYear,
          termCode: input.termCode.toUpperCase(),
          semesterType: input.semesterType,
          startDate,
          endDate,
          isCurrent: input.isCurrent,
        }],
        sessionOpt(session),
      );
      await AuditLog.create(
        [{
          action: 'ACADEMIC_TERM_CREATED',
          actorId: actor.id,
          actorLabel: actor.loginId,
          targetId: String(doc._id),
          targetLabel: doc.termCode,
          summary: `Created academic term ${doc.termCode} (${doc.academicYear}).`,
        }],
        sessionOpt(session),
      );
      return doc;
    });

    res.status(201).json({ data: created });
  } catch (error) { next(error); }
});

academicStructureRouter.patch('/academic-terms/:id', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const id = objectIdSchema.parse(req.params.id);
    const input = termUpdateSchema.parse(req.body ?? {});
    const patch: Record<string, unknown> = { ...input };
    if (input.startDate) patch.startDate = new Date(input.startDate);
    if (input.endDate) patch.endDate = new Date(input.endDate);

    const updated = await withTransaction(async (session) => {
      if (input.isCurrent === true) {
        await AcademicTerm.updateMany({ _id: { $ne: id }, deletedAt: null, isCurrent: true }, { $set: { isCurrent: false } }, sessionOpt(session));
      }
      const doc = await AcademicTerm.findOneAndUpdate(
        { _id: id, deletedAt: null },
        { $set: patch },
        { new: true, runValidators: true, ...sessionOpt(session) },
      ).lean();
      if (!doc) return null;
      await AuditLog.create(
        [{
          action: 'ACADEMIC_TERM_UPDATED',
          actorId: actor.id,
          actorLabel: actor.loginId,
          targetId: String(doc._id),
          targetLabel: doc.termCode,
          summary: `Updated academic term ${doc.termCode}.`,
        }],
        sessionOpt(session),
      );
      return doc;
    });

    if (!updated) { res.status(404).json({ error: 'Academic term not found.' }); return; }
    res.json({ data: updated });
  } catch (error) { next(error); }
});

// ---------------------------------------------------------------------------
// Student ProfileChangeRequest Review & Approval (Department/Admin Scoped)
// ---------------------------------------------------------------------------

const profileChangeReviewSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  reviewNote: z.string().trim().max(300).optional().default(''),
}).strict();

/**
 * Purpose: List student ProfileChangeRequest items inside the acting admin/HOD/mentor's authorized scope.
 * Inputs: Optional status query param ('pending' | 'approved' | 'rejected').
 * Outputs: JSON { data: { items } }.
 * Side Effects: Read-only queries on ProfileChangeRequest and StudentProfile.
 */
academicStructureRouter.get(
  '/profile-change-requests',
  requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'),
  async (req, res, next) => {
    try {
      const actor = actorFrom(res);
      const filter: Record<string, unknown> = { deletedAt: null };
      if (req.query.status === 'pending' || req.query.status === 'approved' || req.query.status === 'rejected') {
        filter.status = req.query.status;
      }
      const rows = await ProfileChangeRequest.find(filter).sort({ createdAt: -1 }).limit(100).lean();
      const studentIds = Array.from(new Set(rows.map((r) => r.studentId)));
      const profiles = studentIds.length
        ? await StudentProfile.find({ studentId: { $in: studentIds }, deletedAt: null })
            .select('studentId fullName departmentId classId')
            .lean()
        : [];
      const profileMap = new Map(profiles.map((p) => [p.studentId, p]));

      const items = rows
        .map((r) => {
          const p = profileMap.get(r.studentId);
          if (!p || !canAccessStudentScope(actor, String(p.departmentId), p.classId)) return null;
          return {
            id: String(r._id),
            studentId: r.studentId,
            studentName: p.fullName,
            classId: p.classId,
            requestedPhone: r.requestedPhone,
            requestedAlternateEmail: r.requestedAlternateEmail,
            requestedGuardianContactName: r.requestedGuardianContactName ?? '',
            requestedGuardianPhone: r.requestedGuardianPhone ?? '',
            requestedCurrentAddress: r.requestedCurrentAddress ?? '',
            reason: r.reason,
            status: r.status,
            reviewNote: r.reviewNote,
            createdAt: r.createdAt,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      res.json({ data: { items } });
    } catch (error) { next(error); }
  },
);

/**
 * Purpose: Approve or reject a student ProfileChangeRequest inside a transaction, applying whitelisted official
 * contact/guardian/address fields directly onto canonical shared/academics-core StudentProfile with AuditLog.
 * Inputs: Request ID param and validated { status, reviewNote } body.
 * Outputs: Updated request summary JSON.
 * Side Effects: Atomically updates ProfileChangeRequest, StudentProfile (on approve), and inserts AuditLog.
 */
academicStructureRouter.patch(
  '/profile-change-requests/:id',
  requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'),
  async (req, res, next) => {
    try {
      const id = objectIdSchema.parse(req.params.id);
      const actor = actorFrom(res);
      const input = profileChangeReviewSchema.parse(req.body ?? {});

      const existing = await ProfileChangeRequest.findOne({ _id: id, deletedAt: null }).lean();
      if (!existing) { res.status(404).json({ error: 'Profile change request not found.' }); return; }
      if (existing.status !== 'pending') {
        res.status(409).json({ error: `Request is already ${existing.status}.` });
        return;
      }

      const profile = await StudentProfile.findOne({ studentId: existing.studentId, deletedAt: null })
        .select('studentId departmentId classId')
        .lean();
      if (!profile || !canAccessStudentScope(actor, String(profile.departmentId), profile.classId)) {
        res.status(403).json({ error: 'You do not have permission to review this student request.' });
        return;
      }

      const appliedFields: Record<string, string> = {};
      if (input.status === 'approved') {
        if (existing.requestedPhone) appliedFields.phone = existing.requestedPhone;
        if (existing.requestedAlternateEmail) appliedFields.alternateEmail = existing.requestedAlternateEmail;
        if (existing.requestedGuardianContactName) appliedFields.guardianContactName = existing.requestedGuardianContactName;
        if (existing.requestedGuardianPhone) appliedFields.guardianPhone = existing.requestedGuardianPhone;
        if (existing.requestedCurrentAddress) appliedFields.currentAddress = existing.requestedCurrentAddress;
      }

      const updated = await withTransaction(async (txSession) => {
        const sOpt = sessionOpt(txSession);
        const claimed = await ProfileChangeRequest.findOneAndUpdate(
          { _id: id, status: 'pending', deletedAt: null },
          {
            $set: {
              status: input.status,
              reviewNote: input.reviewNote,
              reviewedBy: actor.id,
              reviewedAt: new Date(),
            },
          },
          { new: true, runValidators: true, ...sOpt },
        ).lean();
        if (!claimed) return null;

        if (input.status === 'approved' && Object.keys(appliedFields).length > 0) {
          await StudentProfile.updateOne(
            { studentId: existing.studentId, deletedAt: null },
            { $set: appliedFields },
            sOpt,
          );
        }

        await AuditLog.create(
          [{
            action: input.status === 'approved' ? 'PROFILE_CHANGE_REQUEST_APPROVED' : 'PROFILE_CHANGE_REQUEST_REJECTED',
            actorId: actor.id,
            actorLabel: actor.loginId,
            targetId: String(claimed._id),
            targetLabel: existing.studentId,
            summary: `${input.status === 'approved' ? 'Approved' : 'Rejected'} profile change request for ${existing.studentId}.`,
            metadata: { fields: Object.keys(appliedFields), reviewNote: input.reviewNote },
          }],
          sOpt,
        );
        return claimed;
      });

      if (!updated) { res.status(409).json({ error: 'Request was already processed.' }); return; }
      res.json({
        data: {
          id: String(updated._id),
          studentId: updated.studentId,
          status: updated.status,
          reviewNote: updated.reviewNote,
          appliedFields: Object.keys(appliedFields),
        },
      });
    } catch (error) { next(error); }
  },
);
