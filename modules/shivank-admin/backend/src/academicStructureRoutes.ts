import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, requireAnyRole } from '../../../../shared/auth/backend/sessionAuth.js';
import { withTransaction, sessionOpt } from '../../../../shared/auth/backend/transaction.js';
import { AcademicTerm } from '../../database/models/AcademicTerm.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { Program } from '../../database/models/Program.js';

export const academicStructureRouter = Router();

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid resource ID.');

const programCreateSchema = z.object({
  code: z.string().trim().min(2).max(24),
  name: z.string().trim().min(2).max(140),
  degreeType: z.enum(['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE']).default('UG'),
  departmentId: objectIdSchema,
  durationSemesters: z.coerce.number().int().min(1).max(16).default(8),
  isActive: z.boolean().default(true),
}).strict();

const programUpdateSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  degreeType: z.enum(['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE']).optional(),
  durationSemesters: z.coerce.number().int().min(1).max(16).optional(),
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
academicStructureRouter.get('/programs', async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = { deletedAt: null };
    if (typeof req.query.departmentId === 'string' && mongoose.isValidObjectId(req.query.departmentId)) {
      filter.departmentId = req.query.departmentId;
    }
    const items = await Program.find(filter).sort({ code: 1 }).lean();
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
    res.json({ data: { deleted: true } });
  } catch (error) { next(error); }
});

// AcademicTerms CRUD
academicStructureRouter.get('/academic-terms', async (_req, res, next) => {
  try {
    const items = await AcademicTerm.find({ deletedAt: null }).sort({ startDate: -1 }).lean();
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
