import { Router } from 'express';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import {
  CUSTOM_FIELD_TYPES,
  CUSTOM_MODULE_STATUSES,
  CUSTOM_MODULE_VISIBILITIES,
  CustomModuleDefinition,
  type CustomFieldType,
} from '../../database/models/CustomModuleDefinition.js';
import { CustomModuleRecord } from '../../database/models/CustomModuleRecord.js';
import { isCollegeWideActor } from './facultyPolicy.js';
import { FacultyServiceError, requireFacultyContext } from './facultyService.js';

export const dynamicWorkspaceRouter = Router();

export interface FieldSchemaSpec {
  key: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  showInTable: boolean;
  options: string[];
  maxLength: number;
}

const fieldSpecSchema = z.object({
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Field key must be lowercase letters/numbers/underscore (e.g. lab_name).'),
  label: z.string().trim().min(1).max(80),
  type: z.enum(CUSTOM_FIELD_TYPES),
  required: z.boolean().optional().default(false),
  showInTable: z.boolean().optional().default(true),
  options: z.array(z.string().trim().min(1).max(80)).max(30).optional().default([]),
  maxLength: z.coerce.number().int().min(1).max(2000).optional().default(300),
}).strict();

const permissionsSchema = z.object({
  canCreate: z.boolean().optional().default(true),
  canEdit: z.boolean().optional().default(true),
  canDelete: z.boolean().optional().default(false),
  canExportCsv: z.boolean().optional().default(true),
  requireHodApproval: z.boolean().optional().default(false),
}).strict();

const createModuleSchema = z.object({
  moduleKey: z.string().trim().regex(/^[A-Z0-9_]{2,48}$/i, 'Module key must be 2-48 letters/numbers/underscore.'),
  title: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().default(''),
  departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  fields: z.array(fieldSpecSchema).min(1, 'Add at least 1 field.').max(15, 'Maximum 15 fields per module.'),
  permissions: permissionsSchema.optional().default({
    canCreate: true,
    canEdit: true,
    canDelete: false,
    canExportCsv: true,
    requireHodApproval: false,
  }),
  visibility: z.enum(CUSTOM_MODULE_VISIBILITIES).optional().default('assigned_users_shared'),
  assignedUserIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(200).optional().default([]),
  expiresAt: z.string().trim().optional().nullable(),
}).strict();

const updateModuleSchema = z.object({
  title: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  fields: z.array(fieldSpecSchema).min(1).max(15).optional(),
  permissions: permissionsSchema.optional(),
  visibility: z.enum(CUSTOM_MODULE_VISIBILITIES).optional(),
  assignedUserIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(200).optional(),
  expiresAt: z.string().trim().optional().nullable(),
  status: z.enum(CUSTOM_MODULE_STATUSES).optional(),
}).strict();

/**
 * Purpose: Determine whether an actor can build/manage custom modules in the Faculty Portal.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Boolean true for HOD, DEAN, PRINCIPAL, or IT_CELL_ADMIN.
 * Side Effects: None.
 */
function isBuilderAuthority(actor: ReturnType<typeof actorFrom>, manifest: { highestRole: string }): boolean {
  return isCollegeWideActor(actor) || ['HOD', 'DEAN'].includes(manifest.highestRole);
}

/**
 * Purpose: Validate whether a custom module is still active and not past its optional expiry date.
 * Inputs: Module status and optional expiresAt Date.
 * Outputs: Boolean true when expired or non-active.
 * Side Effects: None.
 */
function isModuleExpired(expiresAt: Date | null | undefined): boolean {
  return Boolean(expiresAt && expiresAt instanceof Date && expiresAt.getTime() < Date.now());
}

/**
 * Purpose: Neutralize spreadsheet formula injection when exporting dynamic text cells to CSV.
 * Inputs: Arbitrary cell value.
 * Outputs: Safely quoted CSV string value.
 * Side Effects: None.
 */
export function csvEscapeCell(raw: unknown): string {
  let str = raw === null || raw === undefined ? '' : typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : String(raw);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Purpose: Compile and run a strict runtime Zod validator against a custom module's declarative field schema.
 * Inputs: Array of FieldSchemaSpec and raw dynamic payload object.
 * Outputs: Validated sanitized record data object plus extracted linkedStudentId (if any).
 * Side Effects: Throws ZodError when any field is invalid, missing, or contains disallowed extra keys.
 */
export function validateRecordDataAgainstFields(
  fields: FieldSchemaSpec[],
  rawData: unknown,
): { sanitized: Record<string, string | number | boolean>; linkedStudentId: string } {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const field of fields) {
    let validator: z.ZodTypeAny;
    switch (field.type) {
      case 'number':
        validator = field.required
          ? z.coerce.number().finite()
          : z.union([z.coerce.number().finite(), z.literal('')]).optional().default('');
        break;
      case 'checkbox':
        validator = z.boolean().optional().default(false);
        break;
      case 'date':
        validator = field.required
          ? z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, `${field.label} must be YYYY-MM-DD.`)
          : z.union([z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal('')]).optional().default('');
        break;
      case 'select': {
        const opts = field.options.filter(Boolean);
        if (opts.length > 0) {
          const enumTuple = opts as [string, ...string[]];
          validator = field.required
            ? z.enum(enumTuple)
            : z.union([z.enum(enumTuple), z.literal('')]).optional().default('');
        } else {
          validator = field.required
            ? z.string().trim().min(1).max(field.maxLength)
            : z.string().trim().max(field.maxLength).optional().default('');
        }
        break;
      }
      case 'url':
        validator = field.required
          ? z.string().trim().url(`${field.label} must be a valid URL.`).refine((v) => v.startsWith('https://'), `${field.label} must use https://.`)
          : z.union([z.string().trim().url().refine((v) => v.startsWith('https://')), z.literal('')]).optional().default('');
        break;
      case 'student_ref':
        validator = field.required
          ? z.string().trim().min(1).max(80)
          : z.string().trim().max(80).optional().default('');
        break;
      case 'textarea':
      case 'text':
      default:
        validator = field.required
          ? z.string().trim().min(1, `${field.label} is required.`).max(field.maxLength)
          : z.string().trim().max(field.maxLength).optional().default('');
        break;
    }
    shape[field.key] = validator;
  }

  const parsed = z.object(shape).strict().parse(rawData ?? {}) as Record<string, string | number | boolean>;
  let linkedStudentId = '';
  for (const field of fields) {
    if (field.type === 'student_ref' && typeof parsed[field.key] === 'string' && String(parsed[field.key]).trim()) {
      linkedStudentId = String(parsed[field.key]).trim().toUpperCase();
      parsed[field.key] = linkedStudentId;
      break;
    }
  }
  return { sanitized: parsed, linkedStudentId };
}

/**
 * Purpose: Assert unique field keys inside a custom module definition.
 * Inputs: Array of FieldSchemaSpec.
 * Outputs: Throws FacultyServiceError(400) if duplicate keys exist.
 * Side Effects: None.
 */
function assertUniqueFieldKeys(fields: Array<{ key: string }>): void {
  const seen = new Set<string>();
  for (const f of fields) {
    if (seen.has(f.key)) {
      throw new FacultyServiceError(400, `Duplicate field key "${f.key}". Each field key must be unique.`);
    }
    seen.add(f.key);
  }
}

/**
 * Purpose: List active, non-expired custom modules assigned to the authenticated user for dynamic sidebar rendering.
 * Inputs: Authenticated session.
 * Outputs: JSON array of assigned custom module summaries including pending approval counts (for HOD/Dean/Admin).
 * Side Effects: Read-only MongoDB queries on CustomModuleDefinition and CustomModuleRecord.
 */
dynamicWorkspaceRouter.get('/assigned', async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const now = new Date();
    const isManager = isBuilderAuthority(actor, manifest);

    const query: Record<string, unknown> = {
      deletedAt: null,
      status: 'active',
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    };

    if (isCollegeWideActor(actor)) {
      // College-wide actors can inspect all active custom modules.
    } else if (isManager) {
      const deptOids = manifest.departmentIds
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new Types.ObjectId(id));
      query.$and = [{
        $or: [
          { assignedUserIds: new Types.ObjectId(actor.id) },
          ...(deptOids.length ? [{ departmentId: { $in: deptOids } }] : []),
        ],
      }];
    } else {
      query.assignedUserIds = new Types.ObjectId(actor.id);
    }

    const modules = await CustomModuleDefinition.find(query)
      .sort({ title: 1 })
      .limit(40)
      .lean();

    const items = modules.map((m) => ({
      id: String(m._id),
      moduleKey: m.moduleKey,
      title: m.title,
      description: m.description ?? '',
      departmentId: String(m.departmentId),
      fields: (m.fields ?? []).map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type as CustomFieldType,
        required: Boolean(f.required),
        showInTable: f.showInTable !== false,
        options: Array.isArray(f.options) ? f.options : [],
        maxLength: typeof f.maxLength === 'number' ? f.maxLength : 300,
      })),
      permissions: {
        canCreate: m.permissions?.canCreate !== false,
        canEdit: m.permissions?.canEdit !== false,
        canDelete: Boolean(m.permissions?.canDelete),
        canExportCsv: m.permissions?.canExportCsv !== false,
        requireHodApproval: Boolean(m.permissions?.requireHodApproval),
      },
      visibility: m.visibility,
      expiresAt: m.expiresAt ? new Date(m.expiresAt).toISOString() : null,
      isManager,
    }));

    res.json({ data: { items } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: List active department faculty/staff candidates for assigning custom modules in the HOD Builder UI.
 * Inputs: Authenticated HOD/Dean/Principal/Admin.
 * Outputs: JSON array of { id, displayName, loginId, role }.
 * Side Effects: Read-only query on User collection.
 */
dynamicWorkspaceRouter.get('/assignable-users', async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isBuilderAuthority(actor, manifest)) {
      throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can list assignable staff.');
    }
    const query: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptOids = manifest.departmentIds
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new Types.ObjectId(id));
      if (!deptOids.length) { res.json({ data: { items: [] } }); return; }
      query.assignments = { $elemMatch: { departmentId: { $in: deptOids }, role: { $in: ['FACULTY', 'CLASS_MENTOR', 'STAFF', 'HOD'] } } };
    } else {
      query['assignments.role'] = { $in: ['FACULTY', 'CLASS_MENTOR', 'STAFF', 'HOD', 'DEAN'] };
    }

    const users = await User.find(query)
      .select('_id displayName loginId assignments')
      .sort({ displayName: 1 })
      .limit(200)
      .lean();

    res.json({
      data: {
        items: users.map((u) => ({
          id: String(u._id),
          displayName: u.displayName,
          loginId: u.loginId,
          role: String(u.assignments?.[0]?.role ?? 'FACULTY'),
        })),
      },
    });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: List non-sensitive students in the actor's department for the custom module student_ref field picker.
 * Inputs: Optional query param q.
 * Outputs: Up to 30 student summaries { studentId, rollNumber, fullName, classId }.
 * Side Effects: Read-only query on StudentProfile.
 */
dynamicWorkspaceRouter.get('/student-options', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const q = String(req.query.q ?? '').trim();
    const filter: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptOids = manifest.departmentIds
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new Types.ObjectId(id));
      if (!deptOids.length) { res.json({ data: { items: [] } }); return; }
      filter.departmentId = { $in: deptOids };
    }
    if (q) {
      const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { fullName: { $regex: safe, $options: 'i' } },
        { studentId: { $regex: safe, $options: 'i' } },
        { rollNumber: { $regex: safe, $options: 'i' } },
      ];
    }
    const rows = await StudentProfile.find(filter)
      .select('studentId rollNumber fullName classId')
      .sort({ fullName: 1 })
      .limit(30)
      .lean();
    res.json({ data: { items: rows } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: List all custom modules managed by the HOD/Dean/Principal/Admin with live record counts.
 * Inputs: Authenticated builder authority.
 * Outputs: JSON array of module definitions with recordCount and pendingCount.
 * Side Effects: Read-only MongoDB aggregation.
 */
dynamicWorkspaceRouter.get('/modules', async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isBuilderAuthority(actor, manifest)) {
      throw new FacultyServiceError(403, 'Workspace Builder requires HOD, Dean, Principal, or IT Cell Admin access.');
    }
    const query: Record<string, unknown> = { deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptOids = manifest.departmentIds
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new Types.ObjectId(id));
      if (!deptOids.length) { res.json({ data: { items: [] } }); return; }
      query.departmentId = { $in: deptOids };
    }
    const modules = await CustomModuleDefinition.find(query).sort({ createdAt: -1 }).limit(100).lean();
    const moduleIds = modules.map((m) => m._id);
    const counts = moduleIds.length
      ? await CustomModuleRecord.aggregate<{ _id: Types.ObjectId; total: number; pending: number }>([
          { $match: { moduleId: { $in: moduleIds }, deletedAt: null } },
          {
            $group: {
              _id: '$moduleId',
              total: { $sum: 1 },
              pending: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'pending'] }, 1, 0] } },
            },
          },
        ])
      : [];
    const countMap = new Map(counts.map((c) => [String(c._id), c]));

    res.json({
      data: {
        items: modules.map((m) => {
          const c = countMap.get(String(m._id));
          return {
            id: String(m._id),
            departmentId: String(m.departmentId),
            moduleKey: m.moduleKey,
            title: m.title,
            description: m.description ?? '',
            fields: m.fields ?? [],
            permissions: m.permissions,
            visibility: m.visibility,
            assignedUserIds: (m.assignedUserIds ?? []).map((id) => String(id)),
            expiresAt: m.expiresAt ? new Date(m.expiresAt).toISOString() : null,
            status: m.status,
            recordCount: c?.total ?? 0,
            pendingCount: c?.pending ?? 0,
          };
        }),
      },
    });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Create a new HOD-designed custom module schema and assign it to selected staff/coordinators.
 * Inputs: Validated createModuleSchema JSON body.
 * Outputs: 201 JSON with created module ID and metadata.
 * Side Effects: Inserts CustomModuleDefinition and writes AuditLog.
 */
dynamicWorkspaceRouter.post('/modules', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isBuilderAuthority(actor, manifest)) {
      throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can design custom modules.');
    }
    const input = createModuleSchema.parse(req.body ?? {});
    assertUniqueFieldKeys(input.fields);

    const targetDeptId = input.departmentId ?? manifest.departmentIds[0];
    if (!targetDeptId || (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(targetDeptId))) {
      res.status(403).json({ error: 'You can only create custom modules inside your assigned department(s).' });
      return;
    }

    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      res.status(400).json({ error: 'Invalid expiry date.' });
      return;
    }

    const created = await CustomModuleDefinition.create({
      departmentId: new Types.ObjectId(targetDeptId),
      moduleKey: input.moduleKey.toUpperCase(),
      title: input.title,
      description: input.description,
      fields: input.fields,
      permissions: input.permissions,
      visibility: input.visibility,
      assignedUserIds: input.assignedUserIds.map((id) => new Types.ObjectId(id)),
      expiresAt,
      status: 'active',
      createdByUserId: new Types.ObjectId(actor.id),
      createdByLoginId: actor.loginId,
    });

    await AuditLog.create({
      action: 'CUSTOM_MODULE_CREATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(created._id),
      targetLabel: created.moduleKey,
      summary: `Created custom module "${created.title}" (${created.fields.length} fields, ${created.assignedUserIds.length} assigned).`,
    });

    res.status(201).json({ data: { id: String(created._id), moduleKey: created.moduleKey, title: created.title } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Update an existing custom module's fields, permissions, assigned users, status, or expiry.
 * Inputs: Path param moduleId and updateModuleSchema body.
 * Outputs: JSON { data: { id, status } }.
 * Side Effects: Updates CustomModuleDefinition and writes AuditLog.
 */
dynamicWorkspaceRouter.patch('/modules/:moduleId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isBuilderAuthority(actor, manifest)) {
      throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can edit custom modules.');
    }
    if (!mongoose.isValidObjectId(req.params.moduleId)) {
      res.status(400).json({ error: 'Invalid module ID.' });
      return;
    }
    const input = updateModuleSchema.parse(req.body ?? {});
    if (input.fields) assertUniqueFieldKeys(input.fields);

    const existing = await CustomModuleDefinition.findOne({ _id: req.params.moduleId, deletedAt: null });
    if (!existing) { res.status(404).json({ error: 'Custom module not found.' }); return; }
    if (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(String(existing.departmentId))) {
      res.status(403).json({ error: 'You cannot modify a custom module from another department.' });
      return;
    }

    if (input.title !== undefined) existing.title = input.title;
    if (input.description !== undefined) existing.description = input.description;
    if (input.fields !== undefined) existing.set('fields', input.fields);
    if (input.permissions !== undefined) existing.set('permissions', input.permissions);
    if (input.visibility !== undefined) existing.visibility = input.visibility;
    if (input.assignedUserIds !== undefined) {
      existing.set('assignedUserIds', input.assignedUserIds.map((id) => new Types.ObjectId(id)));
    }
    if (input.expiresAt !== undefined) {
      existing.expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    }
    if (input.status !== undefined) existing.status = input.status;
    await existing.save();

    await AuditLog.create({
      action: 'CUSTOM_MODULE_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(existing._id),
      targetLabel: existing.moduleKey,
      summary: `Updated custom module "${existing.title}" (status: ${existing.status}).`,
    });

    res.json({ data: { id: String(existing._id), status: existing.status } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Soft-archive a custom module so it disappears from assigned staff sidebars while preserving audit records.
 * Inputs: Path param moduleId.
 * Outputs: JSON { data: { archived: true } }.
 * Side Effects: Sets deletedAt & status='archived' on CustomModuleDefinition and writes AuditLog.
 */
dynamicWorkspaceRouter.delete('/modules/:moduleId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isBuilderAuthority(actor, manifest)) {
      throw new FacultyServiceError(403, 'Only HOD, Dean, Principal, or IT Cell Admin can archive custom modules.');
    }
    if (!mongoose.isValidObjectId(req.params.moduleId)) {
      res.status(400).json({ error: 'Invalid module ID.' });
      return;
    }
    const existing = await CustomModuleDefinition.findOne({ _id: req.params.moduleId, deletedAt: null });
    if (!existing) { res.status(404).json({ error: 'Custom module not found.' }); return; }
    if (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(String(existing.departmentId))) {
      res.status(403).json({ error: 'You cannot archive a custom module from another department.' });
      return;
    }
    existing.status = 'archived';
    existing.deletedAt = new Date();
    await existing.save();

    await AuditLog.create({
      action: 'CUSTOM_MODULE_ARCHIVED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(existing._id),
      targetLabel: existing.moduleKey,
      summary: `Archived custom module "${existing.title}".`,
    });

    res.json({ data: { archived: true } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Load a custom module definition and verify the authenticated actor is authorized to access it.
 * Inputs: moduleId string, actor, manifest.
 * Outputs: Object with module lean doc and isManager flag.
 * Side Effects: Throws FacultyServiceError(400/403/404) when invalid, expired, paused, or unauthorized.
 */
async function loadAuthorizedModule(
  moduleId: string,
  actor: ReturnType<typeof actorFrom>,
  manifest: { highestRole: string; departmentIds: string[] },
) {
  if (!mongoose.isValidObjectId(moduleId)) {
    throw new FacultyServiceError(400, 'Invalid module ID.');
  }
  const mod = await CustomModuleDefinition.findOne({ _id: moduleId, deletedAt: null }).lean();
  if (!mod) throw new FacultyServiceError(404, 'Custom module not found.');

  const isManager =
    isCollegeWideActor(actor) ||
    (['HOD', 'DEAN'].includes(manifest.highestRole) && manifest.departmentIds.includes(String(mod.departmentId)));
  const isAssigned = (mod.assignedUserIds ?? []).some((id) => String(id) === actor.id);

  if (!isManager && !isAssigned) {
    throw new FacultyServiceError(403, 'You are not assigned to this custom module.');
  }
  if (!isManager && (mod.status !== 'active' || isModuleExpired(mod.expiresAt))) {
    throw new FacultyServiceError(403, 'This custom module is paused or expired.');
  }
  return { mod, isManager };
}

/**
 * Purpose: List records inside a custom module respecting visibility rules (own_records_only vs shared vs manager).
 * Inputs: Path param moduleId and optional query param q.
 * Outputs: JSON array of module record items.
 * Side Effects: Read-only query on CustomModuleRecord.
 */
dynamicWorkspaceRouter.get('/modules/:moduleId/records', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const { mod, isManager } = await loadAuthorizedModule(req.params.moduleId, actor, manifest);

    const filter: Record<string, unknown> = { moduleId: mod._id, deletedAt: null };
    if (!isManager && mod.visibility === 'own_records_only') {
      filter.createdByUserId = new Types.ObjectId(actor.id);
    }

    const records = await CustomModuleRecord.find(filter)
      .sort({ createdAt: -1 })
      .limit(300)
      .lean();

    const q = String(req.query.q ?? '').trim().toLowerCase();
    const filtered = q
      ? records.filter((r) => JSON.stringify(r.data ?? {}).toLowerCase().includes(q) || r.createdByName.toLowerCase().includes(q))
      : records;

    res.json({
      data: {
        items: filtered.map((r) => ({
          id: String(r._id),
          data: r.data ?? {},
          linkedStudentId: r.linkedStudentId ?? '',
          approvalStatus: r.approvalStatus,
          approvalRemarks: r.approvalRemarks ?? '',
          reviewedByLoginId: r.reviewedByLoginId ?? '',
          createdByUserId: String(r.createdByUserId),
          createdByName: r.createdByName,
          createdByLoginId: r.createdByLoginId,
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
        })),
      },
    });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Create a validated record inside an assigned custom module.
 * Inputs: Path param moduleId and JSON body { data: { ... } }.
 * Outputs: 201 JSON with created record ID and approvalStatus.
 * Side Effects: Validates dynamic payload with runtime Zod, inserts CustomModuleRecord, writes AuditLog.
 */
dynamicWorkspaceRouter.post('/modules/:moduleId/records', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const { mod, isManager } = await loadAuthorizedModule(req.params.moduleId, actor, manifest);

    if (!isManager && mod.permissions?.canCreate === false) {
      res.status(403).json({ error: 'Creating new entries is disabled for this module.' });
      return;
    }

    const fields = (mod.fields ?? []) as FieldSchemaSpec[];
    const { sanitized, linkedStudentId } = validateRecordDataAgainstFields(
      fields,
      (req.body as { data?: unknown })?.data,
    );

    const approvalStatus = mod.permissions?.requireHodApproval && !isManager ? 'pending' : 'not_required';
    const created = await CustomModuleRecord.create({
      moduleId: mod._id,
      departmentId: mod.departmentId,
      data: sanitized,
      linkedStudentId,
      approvalStatus,
      createdByUserId: new Types.ObjectId(actor.id),
      createdByName: actor.displayName,
      createdByLoginId: actor.loginId,
    });

    await AuditLog.create({
      action: 'CUSTOM_RECORD_CREATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(created._id),
      targetLabel: mod.moduleKey,
      summary: `Added entry in custom module "${mod.title}" (${approvalStatus}).`,
    });

    res.status(201).json({ data: { id: String(created._id), approvalStatus } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Edit an existing custom module record (blocked once approved for non-managers).
 * Inputs: Path params moduleId, recordId and JSON body { data }.
 * Outputs: JSON { data: { id, approvalStatus } }.
 * Side Effects: Validates payload via runtime Zod, updates CustomModuleRecord, writes AuditLog.
 */
dynamicWorkspaceRouter.patch('/modules/:moduleId/records/:recordId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const { mod, isManager } = await loadAuthorizedModule(req.params.moduleId, actor, manifest);

    if (!isManager && mod.permissions?.canEdit === false) {
      res.status(403).json({ error: 'Editing entries is disabled for this module.' });
      return;
    }
    if (!mongoose.isValidObjectId(req.params.recordId)) {
      res.status(400).json({ error: 'Invalid record ID.' });
      return;
    }
    const record = await CustomModuleRecord.findOne({ _id: req.params.recordId, moduleId: mod._id, deletedAt: null });
    if (!record) { res.status(404).json({ error: 'Record not found.' }); return; }
    if (!isManager && String(record.createdByUserId) !== actor.id && mod.visibility === 'own_records_only') {
      res.status(403).json({ error: 'You can only edit your own entries.' });
      return;
    }
    if (!isManager && record.approvalStatus === 'approved') {
      res.status(403).json({ error: 'Approved entries are locked and can only be modified by HOD/Dean.' });
      return;
    }

    const fields = (mod.fields ?? []) as FieldSchemaSpec[];
    const { sanitized, linkedStudentId } = validateRecordDataAgainstFields(
      fields,
      (req.body as { data?: unknown })?.data,
    );

    record.data = sanitized;
    record.linkedStudentId = linkedStudentId;
    if (mod.permissions?.requireHodApproval && !isManager) {
      record.approvalStatus = 'pending';
    }
    await record.save();

    await AuditLog.create({
      action: 'CUSTOM_RECORD_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(record._id),
      targetLabel: mod.moduleKey,
      summary: `Updated entry in custom module "${mod.title}".`,
    });

    res.json({ data: { id: String(record._id), approvalStatus: record.approvalStatus } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Soft-delete a custom module record.
 * Inputs: Path params moduleId, recordId.
 * Outputs: JSON { data: { deleted: true } }.
 * Side Effects: Sets deletedAt on CustomModuleRecord and writes AuditLog.
 */
dynamicWorkspaceRouter.delete('/modules/:moduleId/records/:recordId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const { mod, isManager } = await loadAuthorizedModule(req.params.moduleId, actor, manifest);

    if (!isManager && !mod.permissions?.canDelete) {
      res.status(403).json({ error: 'Deleting entries is disabled for this module.' });
      return;
    }
    if (!mongoose.isValidObjectId(req.params.recordId)) {
      res.status(400).json({ error: 'Invalid record ID.' });
      return;
    }
    const record = await CustomModuleRecord.findOne({ _id: req.params.recordId, moduleId: mod._id, deletedAt: null });
    if (!record) { res.status(404).json({ error: 'Record not found.' }); return; }
    if (!isManager && String(record.createdByUserId) !== actor.id) {
      res.status(403).json({ error: 'You can only delete your own entries.' });
      return;
    }
    record.deletedAt = new Date();
    await record.save();

    await AuditLog.create({
      action: 'CUSTOM_RECORD_DELETED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(record._id),
      targetLabel: mod.moduleKey,
      summary: `Deleted entry from custom module "${mod.title}".`,
    });

    res.json({ data: { deleted: true } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Approve or reject a pending custom module record (HOD/Dean/Principal/Admin only).
 * Inputs: Path params moduleId, recordId and JSON body { decision: 'approved' | 'rejected', remarks? }.
 * Outputs: JSON { data: { id, approvalStatus } }.
 * Side Effects: Updates approval metadata on CustomModuleRecord and writes AuditLog.
 */
dynamicWorkspaceRouter.patch('/modules/:moduleId/records/:recordId/review', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const { mod, isManager } = await loadAuthorizedModule(req.params.moduleId, actor, manifest);
    if (!isManager) {
      res.status(403).json({ error: 'Only HOD, Dean, Principal, or IT Cell Admin can approve custom module entries.' });
      return;
    }
    const input = z.object({
      decision: z.enum(['approved', 'rejected']),
      remarks: z.string().trim().max(300).optional().default(''),
    }).strict().parse(req.body ?? {});

    const record = await CustomModuleRecord.findOne({ _id: req.params.recordId, moduleId: mod._id, deletedAt: null });
    if (!record) { res.status(404).json({ error: 'Record not found.' }); return; }
    record.approvalStatus = input.decision;
    record.approvalRemarks = input.remarks;
    record.reviewedByLoginId = actor.loginId;
    record.reviewedAt = new Date();
    await record.save();

    await AuditLog.create({
      action: `CUSTOM_RECORD_${input.decision.toUpperCase()}`,
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(record._id),
      targetLabel: mod.moduleKey,
      summary: `${input.decision} entry in "${mod.title}".`,
    });

    res.json({ data: { id: String(record._id), approvalStatus: record.approvalStatus } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Export a custom module's authorized records as a formula-injection-safe CSV download.
 * Inputs: Path param moduleId.
 * Outputs: text/csv attachment stream.
 * Side Effects: Read-only MongoDB query.
 */
dynamicWorkspaceRouter.get('/modules/:moduleId/export', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const { mod, isManager } = await loadAuthorizedModule(req.params.moduleId, actor, manifest);
    if (!isManager && mod.permissions?.canExportCsv === false) {
      res.status(403).json({ error: 'CSV export is disabled for this module.' });
      return;
    }
    const filter: Record<string, unknown> = { moduleId: mod._id, deletedAt: null };
    if (!isManager && mod.visibility === 'own_records_only') {
      filter.createdByUserId = new Types.ObjectId(actor.id);
    }
    const records = await CustomModuleRecord.find(filter).sort({ createdAt: -1 }).limit(1000).lean();
    const fields = (mod.fields ?? []) as FieldSchemaSpec[];
    const headers = [...fields.map((f) => f.label), 'Submitted By', 'Status', 'Created At'];
    const lines = [headers.map(csvEscapeCell).join(',')];
    for (const r of records) {
      const data = (r.data ?? {}) as Record<string, unknown>;
      const row = [
        ...fields.map((f) => data[f.key]),
        r.createdByName,
        r.approvalStatus,
        r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      ];
      lines.push(row.map(csvEscapeCell).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${mod.moduleKey.toLowerCase()}.csv"`);
    res.send(lines.join('\n'));
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});
