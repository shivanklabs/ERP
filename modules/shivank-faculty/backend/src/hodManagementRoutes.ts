import { Router } from 'express';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { getHierarchySnapshot, invalidateHierarchyGraph } from '../../../../shared/auth/backend/hierarchyGraph.js';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import {
  AttendanceRecord,
  CourseOffering,
  Program,
  StudentProfile,
  TimetableSlot,
  WEEK_DAYS,
  getDepartmentCatalogCounts,
  getDepartmentCatalogDetail,
} from '../../../../shared/academics-core/index.js';
import { CourseTeachingBinding } from '../../database/models/CourseTeachingBinding.js';
import { isCollegeWideActor } from './facultyPolicy.js';
import { csvEscapeCell } from './dynamicWorkspaceRoutes.js';
import { FacultyServiceError, requireFacultyContext } from './facultyService.js';

export const hodManagementRouter = Router();

/**
 * Purpose: Convert HH:MM clock string into minutes since midnight for reliable overlap checks.
 * Inputs: Time string (e.g. '09:30').
 * Outputs: Integer minutes or NaN if invalid.
 * Side Effects: None.
 */
function toMinutes(time: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return NaN;
  return h * 60 + min;
}

/**
 * Purpose: Detect whether two timetable time ranges overlap on the same day.
 * Inputs: start/end HH:MM strings for slot A and slot B.
 * Outputs: Boolean true when intervals strictly overlap.
 * Side Effects: None.
 */
export function slotsOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const as = toMinutes(aStart);
  const ae = toMinutes(aEnd);
  const bs = toMinutes(bStart);
  const be = toMinutes(bEnd);
  if ([as, ae, bs, be].some((n) => Number.isNaN(n))) return false;
  return as < be && bs < ae;
}

/**
 * Purpose: Assert the actor holds HOD, DEAN, PRINCIPAL, or IT_CELL_ADMIN authority.
 * Inputs: Authenticated Actor and WorkspaceManifest.
 * Outputs: Throws FacultyServiceError(403) when unauthorized.
 * Side Effects: None.
 */
function assertHodAuthority(actor: ReturnType<typeof actorFrom>, manifest: { highestRole: string }): void {
  if (!isCollegeWideActor(actor) && !['HOD', 'DEAN'].includes(manifest.highestRole)) {
    throw new FacultyServiceError(403, 'Department management controls require HOD, Dean, Principal, or IT Cell Admin access.');
  }
}

/**
 * Purpose: Resolve department ObjectIds strictly within the actor's scope.
 * Inputs: Actor and WorkspaceManifest.
 * Outputs: Array of authorized ObjectIds (empty array means all for college-wide actors).
 * Side Effects: None.
 */
function deptObjectIds(manifest: { departmentIds: string[] }): Types.ObjectId[] {
  return manifest.departmentIds
    .filter((id) => mongoose.isValidObjectId(id))
    .map((id) => new Types.ObjectId(id));
}

/**
 * Purpose: List departments authorized for the current HOD/Dean/Principal/Admin with O(1) hierarchy graph counts.
 * Inputs: Authenticated session.
 * Outputs: JSON { data: { items: Array<{ id, code, name, hodName, hodLoginId, facultyCount, studentCount }> } }.
 * Side Effects: Read-only MongoDB query + cached hierarchyGraph read.
 */
hodManagementRouter.get('/departments', async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const snapshot = await getHierarchySnapshot();
    const filter: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const ids = deptObjectIds(manifest);
      if (!ids.length) { res.json({ data: { items: [] } }); return; }
      filter._id = { $in: ids };
    }
    const depts = await Department.find(filter).select('_id code name hodUserId').sort({ name: 1 }).lean();
    const deptIds = depts.map((d) => new Types.ObjectId(String(d._id)));
    const hodIds = depts.map((d) => d.hodUserId).filter(Boolean);
    const [hodUsers, catalogCounts] = await Promise.all([
      hodIds.length ? User.find({ _id: { $in: hodIds } }).select('_id displayName loginId').lean() : Promise.resolve([]),
      getDepartmentCatalogCounts(deptIds),
    ]);
    const hodMap = new Map(hodUsers.map((u) => [String(u._id), u]));

    res.json({
      data: {
        items: depts.map((d) => {
          const did = String(d._id);
          const hod = d.hodUserId ? hodMap.get(String(d.hodUserId)) : undefined;
          const counts = catalogCounts.get(did);
          return {
            id: did,
            code: d.code,
            name: d.name,
            hodName: hod?.displayName ?? null,
            hodLoginId: hod?.loginId ?? null,
            facultyCount: snapshot.deptToFaculty.get(did)?.size ?? 0,
            programCount: counts?.programCount ?? 0,
            courseCount: counts?.courseCount ?? 0,
            classCount: counts?.classCount ?? 0,
            studentCount: counts?.studentCount ?? snapshot.deptToStudents.get(did)?.size ?? 0,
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
 * Purpose: Return the scoped Department -> Program -> Course -> Class/Section catalog for Dean, HOD, Principal, or IT Cell Admin.
 * Inputs: Path param departmentId.
 * Outputs: JSON { data: DepartmentCatalogDetail }.
 * Side Effects: Read-only MongoDB queries strictly scoped to manifest.departmentIds.
 */
hodManagementRouter.get('/departments/:departmentId/catalog', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const departmentId = req.params.departmentId;
    if (!mongoose.isValidObjectId(departmentId)) {
      res.status(400).json({ error: 'Invalid department ID.' });
      return;
    }
    if (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(departmentId)) {
      res.status(403).json({ error: 'Department is outside your assigned scope.' });
      return;
    }

    const deptOid = new Types.ObjectId(departmentId);
    const [staffUsers, bindingRows] = await Promise.all([
      User.find({
        status: 'active',
        deletedAt: null,
        assignments: { $elemMatch: { role: { $in: ['DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'] }, departmentId: deptOid } },
      })
        .select('_id loginId displayName email avatarUrl status assignments staffDetails')
        .sort({ displayName: 1 })
        .limit(250)
        .lean(),
      CourseTeachingBinding.find({ departmentId: deptOid, status: 'active', deletedAt: null })
        .select('courseOfferingId classId section currentFacultyUserId')
        .lean(),
    ]);

    const missingIds = Array.from(
      new Set(
        bindingRows
          .map((b) => String(b.currentFacultyUserId))
          .filter((uid) => !staffUsers.some((u) => String(u._id) === uid)),
      ),
    );
    const extraUsers = missingIds.length
      ? await User.find({ _id: { $in: missingIds }, deletedAt: null }).select('_id loginId displayName email').lean()
      : [];
    const userById = new Map<string, { displayName: string; loginId: string; email: string }>();
    for (const u of [...staffUsers, ...extraUsers]) {
      userById.set(String(u._id), { displayName: u.displayName, loginId: u.loginId, email: u.email ?? '' });
    }

    const catalog = await getDepartmentCatalogDetail(departmentId, {
      facultyUsers: staffUsers.map((u) => {
        const deptAssignments = (u.assignments ?? []).filter(
          (a) => ['DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'].includes(a.role) && String(a.departmentId ?? '') === departmentId,
        );
        return {
          _id: String(u._id),
          loginId: u.loginId,
          displayName: u.displayName,
          email: u.email ?? '',
          avatarUrl: u.avatarUrl ?? '',
          status: u.status,
          roles: Array.from(new Set(deptAssignments.map((a) => a.role))),
          classIds: deptAssignments
            .filter((a) => a.role === 'CLASS_MENTOR' && typeof a.classId === 'string' && a.classId.trim())
            .map((a) => a.classId!.trim().toUpperCase()),
          staffDetails: u.staffDetails ?? {},
        };
      }),
      bindings: bindingRows.map((b) => {
        const u = userById.get(String(b.currentFacultyUserId));
        return {
          courseOfferingId: String(b.courseOfferingId),
          classId: b.classId,
          section: b.section ?? 'A',
          currentFacultyUserId: String(b.currentFacultyUserId),
          facultyName: u?.displayName ?? 'Assigned Faculty',
          facultyLoginId: u?.loginId ?? '',
          facultyEmail: u?.email ?? '',
        };
      }),
    });

    if (!catalog) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    res.json({ data: catalog });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Create a new Program/Degree inside the Dean/Principal/Admin's authorized department.
 * Inputs: JSON body with code, name, degreeType, durationSemesters, optional description/highlights/eligibility/totalSeats/departmentId.
 * Outputs: 201 JSON with created Program document.
 * Side Effects: Inserts Program document and logs AuditLog.
 */
hodManagementRouter.post('/programs', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isCollegeWideActor(actor) && manifest.highestRole !== 'DEAN') {
      res.status(403).json({ error: 'Only Dean, Principal, or IT Cell Admin can create programs.' });
      return;
    }
    const input = z.object({
      code: z.string().trim().min(2).max(24),
      name: z.string().trim().min(2).max(140),
      degreeType: z.enum(['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE']).default('UG'),
      departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      durationSemesters: z.coerce.number().int().min(1).max(16).default(8),
      description: z.string().trim().max(1000).optional().default(''),
      highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional().default([]),
      eligibility: z.string().trim().max(300).optional().default(''),
      totalSeats: z.coerce.number().int().min(0).max(10000).optional().default(0),
    }).strict().parse(req.body ?? {});

    const targetDeptId = input.departmentId ?? manifest.departmentIds[0];
    if (!targetDeptId || (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(targetDeptId))) {
      res.status(403).json({ error: 'You can only create programs in your assigned department(s).' });
      return;
    }
    const created = await Program.create({
      code: input.code.toUpperCase(),
      name: input.name,
      degreeType: input.degreeType,
      departmentId: new Types.ObjectId(targetDeptId),
      durationSemesters: input.durationSemesters,
      description: input.description,
      highlights: input.highlights,
      eligibility: input.eligibility,
      totalSeats: input.totalSeats,
      isActive: true,
    });
    await AuditLog.create({
      action: 'DEAN_PROGRAM_CREATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(created._id),
      targetLabel: created.code,
      summary: `Created program ${created.code} (${created.name}).`,
    });
    res.status(201).json({ data: created });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Update a Program's details (description, highlights, eligibility, seats, status) inside authorized department scope.
 * Inputs: Path param programId and patch body.
 * Outputs: JSON { data: updated Program }.
 * Side Effects: Updates Program document and logs AuditLog.
 */
hodManagementRouter.patch('/programs/:programId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isCollegeWideActor(actor) && manifest.highestRole !== 'DEAN') {
      res.status(403).json({ error: 'Only Dean, Principal, or IT Cell Admin can edit programs.' });
      return;
    }
    if (!mongoose.isValidObjectId(req.params.programId)) {
      res.status(400).json({ error: 'Invalid program ID.' });
      return;
    }
    const patch = z.object({
      name: z.string().trim().min(2).max(140).optional(),
      degreeType: z.enum(['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE']).optional(),
      durationSemesters: z.coerce.number().int().min(1).max(16).optional(),
      description: z.string().trim().max(1000).optional(),
      highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
      eligibility: z.string().trim().max(300).optional(),
      totalSeats: z.coerce.number().int().min(0).max(10000).optional(),
      isActive: z.boolean().optional(),
    }).strict().parse(req.body ?? {});

    const filter: Record<string, unknown> = { _id: req.params.programId, deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      filter.departmentId = { $in: deptObjectIds(manifest) };
    }
    const updated = await Program.findOneAndUpdate(filter, { $set: patch }, { new: true, runValidators: true }).lean();
    if (!updated) {
      res.status(404).json({ error: 'Program not found in your authorized scope.' });
      return;
    }
    await AuditLog.create({
      action: 'DEAN_PROGRAM_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(updated._id),
      targetLabel: updated.code,
      summary: `Updated program ${updated.code}.`,
    });
    res.json({ data: updated });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Soft-delete (archive) a Program inside the Dean/Principal/Admin's authorized department scope.
 * Inputs: programId route param.
 * Outputs: JSON { data: { deleted: true, id, code } }.
 * Side Effects: Sets deletedAt & isActive=false on Program, writes DEAN_PROGRAM_ARCHIVED AuditLog.
 */
function assertProgramAuthority(actor: ReturnType<typeof actorFrom>, manifest: { highestRole: string }): void {
  if (!isCollegeWideActor(actor) && manifest.highestRole !== 'DEAN') {
    throw new FacultyServiceError(403, 'Only Dean, Principal, or IT Cell Admin can manage programs.');
  }
}

hodManagementRouter.delete('/programs/:programId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertProgramAuthority(actor, manifest);
    if (!mongoose.isValidObjectId(req.params.programId)) { res.status(400).json({ error: 'Invalid program ID.' }); return; }
    const filter: Record<string, unknown> = { _id: req.params.programId, deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      filter.departmentId = { $in: deptIds };
    }
    const archived = await Program.findOneAndUpdate(filter, { $set: { deletedAt: new Date(), isActive: false } }, { new: true }).lean();
    if (!archived) { res.status(404).json({ error: 'Program not found in your authorized scope.' }); return; }
    await AuditLog.create({
      action: 'DEAN_PROGRAM_ARCHIVED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(archived._id),
      targetLabel: archived.code,
      summary: `Archived program ${archived.code}.`,
    });
    res.json({ data: { deleted: true, id: String(archived._id), code: archived.code } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Restore a previously archived Program inside the Dean/Principal/Admin's authorized scope (10s Undo support).
 * Inputs: programId route param.
 * Outputs: JSON { data: { restored: true, id, code } }.
 * Side Effects: Clears deletedAt & sets isActive=true on Program, writes DEAN_PROGRAM_RESTORED AuditLog.
 */
hodManagementRouter.post('/programs/:programId/restore', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertProgramAuthority(actor, manifest);
    if (!mongoose.isValidObjectId(req.params.programId)) { res.status(400).json({ error: 'Invalid program ID.' }); return; }
    const filter: Record<string, unknown> = { _id: req.params.programId, deletedAt: { $ne: null } };
    if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      filter.departmentId = { $in: deptIds };
    }
    const restored = await Program.findOneAndUpdate(filter, { $set: { deletedAt: null, isActive: true } }, { new: true }).lean();
    if (!restored) { res.status(404).json({ error: 'Archived program not found in your authorized scope.' }); return; }
    await AuditLog.create({
      action: 'DEAN_PROGRAM_RESTORED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(restored._id),
      targetLabel: restored.code,
      summary: `Restored program ${restored.code}.`,
    });
    res.json({ data: { restored: true, id: String(restored._id), code: restored.code } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Create a new CourseOffering inside the HOD's or Dean's assigned department.
 * Inputs: JSON body { courseCode, title, credits, classId, semester, facultyName, departmentId?, syllabusUrl? }.
 * Outputs: 201 JSON with created course summary.
 * Side Effects: Inserts CourseOffering, invalidates hierarchyGraph, logs AuditLog.
 */
hodManagementRouter.post('/courses', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const input = z.object({
      courseCode: z.string().trim().min(2).max(24),
      title: z.string().trim().min(2).max(160),
      credits: z.coerce.number().int().min(1).max(10).default(4),
      classId: z.string().trim().min(2).max(80),
      section: z.string().trim().min(1).max(16).optional().default('A'),
      semester: z.coerce.number().int().min(1).max(12),
      facultyName: z.string().trim().min(2).max(120),
      departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      programId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
      description: z.string().trim().max(1000).optional().default(''),
      highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional().default([]),
      syllabusUrl: z.string().trim().max(500).optional().default(''),
    }).strict().parse(req.body ?? {});

    const targetDeptId = input.departmentId ?? manifest.departmentIds[0];
    if (!targetDeptId || (!isCollegeWideActor(actor) && !manifest.departmentIds.includes(targetDeptId))) {
      res.status(403).json({ error: 'You can only create courses in your assigned department(s).' });
      return;
    }

    if (input.programId) {
      const validProg = await Program.exists({ _id: input.programId, departmentId: targetDeptId, deletedAt: null });
      if (!validProg) {
        res.status(400).json({ error: 'Selected program does not belong to this department.' });
        return;
      }
    }

    const created = await CourseOffering.create({
      courseCode: input.courseCode.toUpperCase(),
      title: input.title,
      credits: input.credits,
      departmentId: new Types.ObjectId(targetDeptId),
      programId: input.programId ? new Types.ObjectId(input.programId) : null,
      classId: input.classId.toUpperCase(),
      section: (input.section || 'A').toUpperCase(),
      semester: input.semester,
      facultyName: input.facultyName,
      description: input.description,
      highlights: input.highlights,
      syllabusUrl: input.syllabusUrl,
    });

    invalidateHierarchyGraph();
    await AuditLog.create({
      action: 'HOD_COURSE_CREATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(created._id),
      targetLabel: created.courseCode,
      summary: `Created course ${created.courseCode} — ${created.title} (${created.classId}, Sem ${created.semester}).`,
    });

    res.status(201).json({ data: { id: String(created._id), courseCode: created.courseCode, title: created.title } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Update an existing CourseOffering inside the HOD's or Dean's assigned department.
 * Inputs: Path param courseId and patch body.
 * Outputs: JSON { data: { id, courseCode, title } }.
 * Side Effects: Updates CourseOffering, invalidates hierarchyGraph, writes AuditLog.
 */
hodManagementRouter.patch('/courses/:courseId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    if (!mongoose.isValidObjectId(req.params.courseId)) {
      res.status(400).json({ error: 'Invalid course ID.' });
      return;
    }
    const input = z.object({
      title: z.string().trim().min(2).max(160).optional(),
      credits: z.coerce.number().int().min(1).max(10).optional(),
      classId: z.string().trim().min(2).max(80).optional(),
      section: z.string().trim().min(1).max(16).optional(),
      semester: z.coerce.number().int().min(1).max(12).optional(),
      facultyName: z.string().trim().min(2).max(120).optional(),
      programId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
      description: z.string().trim().max(1000).optional(),
      highlights: z.array(z.string().trim().min(1).max(120)).max(10).optional(),
      syllabusUrl: z.string().trim().max(500).optional(),
    }).strict().parse(req.body ?? {});

    const query: Record<string, unknown> = { _id: req.params.courseId, deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      query.departmentId = { $in: deptIds };
    }
    const course = await CourseOffering.findOne(query);
    if (!course) { res.status(404).json({ error: 'Course not found in your department.' }); return; }

    if (input.programId) {
      const validProg = await Program.exists({ _id: input.programId, departmentId: course.departmentId, deletedAt: null });
      if (!validProg) { res.status(400).json({ error: 'Selected program does not belong to this department.' }); return; }
    }
    if (input.title !== undefined) course.title = input.title;
    if (input.credits !== undefined) course.credits = input.credits;
    if (input.classId !== undefined) course.classId = input.classId.toUpperCase();
    if (input.section !== undefined) course.section = (input.section || 'A').toUpperCase();
    if (input.semester !== undefined) course.semester = input.semester;
    if (input.facultyName !== undefined) course.facultyName = input.facultyName;
    if (input.programId !== undefined) {
      course.programId = input.programId ? new Types.ObjectId(input.programId) : null;
    }
    if (input.description !== undefined) course.description = input.description;
    if (input.highlights !== undefined) course.highlights = input.highlights;
    if (input.syllabusUrl !== undefined) course.syllabusUrl = input.syllabusUrl;
    await course.save();

    invalidateHierarchyGraph();
    await AuditLog.create({
      action: 'HOD_COURSE_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(course._id),
      targetLabel: course.courseCode,
      summary: `Updated course ${course.courseCode} — ${course.title} (${course.classId}, Sem ${course.semester}).`,
    });
    res.json({ data: { id: String(course._id), courseCode: course.courseCode, title: course.title } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Soft-archive a CourseOffering inside the HOD's or Dean's assigned department.
 * Inputs: Path param courseId.
 * Outputs: JSON { data: { archived: true } }.
 * Side Effects: Sets deletedAt on CourseOffering, invalidates hierarchyGraph, writes AuditLog.
 */
hodManagementRouter.delete('/courses/:courseId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    if (!mongoose.isValidObjectId(req.params.courseId)) {
      res.status(400).json({ error: 'Invalid course ID.' });
      return;
    }
    const query: Record<string, unknown> = { _id: req.params.courseId, deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      query.departmentId = { $in: deptIds };
    }
    const updated = await CourseOffering.findOneAndUpdate(
      query,
      { $set: { deletedAt: new Date() } },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) { res.status(404).json({ error: 'Course not found in your department.' }); return; }

    invalidateHierarchyGraph();
    await AuditLog.create({
      action: 'HOD_COURSE_ARCHIVED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(updated._id),
      targetLabel: updated.courseCode,
      summary: `Archived course ${updated.courseCode} — ${updated.title}.`,
    });
    res.json({ data: { archived: true, id: String(updated._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Restore a previously archived CourseOffering within the HOD's department (10s Undo support).
 * Inputs: courseId route param.
 * Outputs: JSON { data: { restored: true, id, courseCode } }.
 * Side Effects: Clears deletedAt on CourseOffering, invalidates hierarchy cache, writes AuditLog.
 */
hodManagementRouter.post('/courses/:courseId/restore', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);
    if (!mongoose.isValidObjectId(req.params.courseId)) { res.status(400).json({ error: 'Invalid course ID.' }); return; }
    const query: Record<string, unknown> = { _id: req.params.courseId, deletedAt: { $ne: null } };
    if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      query.departmentId = { $in: deptIds };
    }
    const restored = await CourseOffering.findOneAndUpdate(query, { $set: { deletedAt: null } }, { new: true }).lean();
    if (!restored) { res.status(404).json({ error: 'Archived course not found in your department.' }); return; }
    invalidateHierarchyGraph();
    await AuditLog.create({
      action: 'HOD_COURSE_RESTORED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(restored._id),
      targetLabel: restored.courseCode,
      summary: `Restored course ${restored.courseCode} — ${restored.title}.`,
    });
    res.json({ data: { restored: true, id: String(restored._id), courseCode: restored.courseCode } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Create a timetable lecture slot inside the HOD's department.
 * Inputs: JSON body { classId, semester, dayOfWeek, startTime, endTime, courseCode, courseTitle, facultyName, room, slotType }.
 * Outputs: 201 JSON with created slot ID.
 * Side Effects: Inserts TimetableSlot and writes AuditLog.
 */
hodManagementRouter.post('/timetable', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const input = z.object({
      classId: z.string().trim().min(2).max(80),
      semester: z.coerce.number().int().min(1).max(12),
      dayOfWeek: z.enum(WEEK_DAYS),
      startTime: z.string().trim().min(3).max(10),
      endTime: z.string().trim().min(3).max(10),
      courseCode: z.string().trim().min(2).max(24),
      courseTitle: z.string().trim().min(2).max(160),
      facultyName: z.string().trim().min(2).max(120),
      room: z.string().trim().min(1).max(40),
      departmentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      slotType: z.enum(['lecture', 'lab', 'tutorial']).optional().default('lecture'),
    }).strict().parse(req.body ?? {});

    // Verify department scope via explicit departmentId or matching CourseOffering.
    const matchedCourse = await CourseOffering.findOne({
      courseCode: input.courseCode.toUpperCase(),
      deletedAt: null,
    }).select('departmentId').lean();
    const resolvedDeptId = input.departmentId ?? (matchedCourse?.departmentId ? String(matchedCourse.departmentId) : manifest.departmentIds[0]);
    if (!isCollegeWideActor(actor) && (!resolvedDeptId || !manifest.departmentIds.includes(resolvedDeptId))) {
      res.status(403).json({ error: 'You can only add timetable slots for your assigned department(s).' });
      return;
    }

    const startMin = toMinutes(input.startTime);
    const endMin = toMinutes(input.endTime);
    if (Number.isNaN(startMin) || Number.isNaN(endMin) || startMin >= endMin) {
      res.status(400).json({ error: 'Use valid 24-hour HH:MM times where startTime is before endTime.' });
      return;
    }

    // Timetable clash detection: block overlapping room, class, or faculty on the same day.
    const sameDaySlots = await TimetableSlot.find({
      dayOfWeek: input.dayOfWeek,
      deletedAt: null,
      $or: [
        { classId: input.classId.toUpperCase() },
        { room: input.room },
        { facultyName: input.facultyName },
      ],
    }).select('classId room facultyName startTime endTime courseCode').lean();
    const clash = sameDaySlots.find((s) => slotsOverlap(input.startTime, input.endTime, s.startTime, s.endTime));
    if (clash) {
      const reason = clash.classId === input.classId.toUpperCase()
        ? `Class ${clash.classId} already has ${clash.courseCode}`
        : clash.room === input.room
          ? `Room ${clash.room} is already booked (${clash.courseCode})`
          : `Faculty ${clash.facultyName} is already teaching ${clash.courseCode}`;
      res.status(409).json({
        error: `Timetable clash on ${input.dayOfWeek} (${clash.startTime}-${clash.endTime}): ${reason}.`,
      });
      return;
    }

    const slot = await TimetableSlot.create({
      classId: input.classId.toUpperCase(),
      semester: input.semester,
      dayOfWeek: input.dayOfWeek,
      startTime: input.startTime,
      endTime: input.endTime,
      courseCode: input.courseCode.toUpperCase(),
      courseTitle: input.courseTitle,
      facultyName: input.facultyName,
      room: input.room,
      slotType: input.slotType,
    });

    await AuditLog.create({
      action: 'HOD_TIMETABLE_CREATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(slot._id),
      targetLabel: `${slot.classId} ${slot.dayOfWeek}`,
      summary: `Added ${slot.dayOfWeek} ${slot.startTime}-${slot.endTime} ${slot.courseCode} (${slot.classId}).`,
    });

    res.status(201).json({ data: { id: String(slot._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Soft-delete a timetable slot in the HOD's portal.
 * Inputs: Path param id.
 * Outputs: JSON { data: { deleted: true } }.
 * Side Effects: Sets deletedAt on TimetableSlot and writes AuditLog.
 */
hodManagementRouter.delete('/timetable/:id', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    if (!mongoose.isValidObjectId(req.params.id)) {
      res.status(400).json({ error: 'Invalid timetable slot ID.' });
      return;
    }
    const existingSlot = await TimetableSlot.findOne({ _id: req.params.id, deletedAt: null }).lean();
    if (!existingSlot) { res.status(404).json({ error: 'Timetable slot not found.' }); return; }
    if (!isCollegeWideActor(actor)) {
      const matchedCourse = await CourseOffering.findOne({
        courseCode: existingSlot.courseCode,
        deletedAt: null,
      }).select('departmentId').lean();
      if (matchedCourse?.departmentId && !manifest.departmentIds.includes(String(matchedCourse.departmentId))) {
        res.status(403).json({ error: 'You cannot remove a timetable slot from another department.' });
        return;
      }
    }
    const updated = await TimetableSlot.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null },
      { $set: { deletedAt: new Date() } },
      { new: true },
    ).lean();
    if (!updated) { res.status(404).json({ error: 'Timetable slot not found.' }); return; }

    await AuditLog.create({
      action: 'HOD_TIMETABLE_REMOVED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(updated._id),
      targetLabel: `${updated.classId} ${updated.dayOfWeek}`,
      summary: `Removed ${updated.dayOfWeek} ${updated.startTime} ${updated.courseCode} (${updated.classId}).`,
    });

    res.json({ data: { deleted: true, id: String(updated._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Restore a previously removed TimetableSlot within the HOD's department (10s Undo support).
 * Inputs: id route param.
 * Outputs: JSON { data: { restored: true, id } }.
 * Side Effects: Clears deletedAt on TimetableSlot and writes AuditLog.
 */
hodManagementRouter.post('/timetable/:id/restore', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);
    if (!mongoose.isValidObjectId(req.params.id)) { res.status(400).json({ error: 'Invalid timetable slot ID.' }); return; }
    const existingSlot = await TimetableSlot.findOne({ _id: req.params.id, deletedAt: { $ne: null } }).lean();
    if (!existingSlot) { res.status(404).json({ error: 'Removed timetable slot not found.' }); return; }
    if (!isCollegeWideActor(actor)) {
      const matchedCourse = await CourseOffering.findOne({ courseCode: existingSlot.courseCode, deletedAt: null }).select('departmentId').lean();
      if (matchedCourse?.departmentId && !manifest.departmentIds.includes(String(matchedCourse.departmentId))) {
        res.status(403).json({ error: 'You cannot restore a timetable slot from another department.' }); return;
      }
    }
    const restored = await TimetableSlot.findOneAndUpdate({ _id: req.params.id, deletedAt: { $ne: null } }, { $set: { deletedAt: null } }, { new: true }).lean();
    if (!restored) { res.status(404).json({ error: 'Removed timetable slot not found.' }); return; }
    await AuditLog.create({
      action: 'HOD_TIMETABLE_RESTORED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(restored._id),
      targetLabel: `${restored.classId} ${restored.dayOfWeek}`,
      summary: `Restored ${restored.dayOfWeek} ${restored.startTime} ${restored.courseCode} (${restored.classId}).`,
    });
    res.json({ data: { restored: true, id: String(restored._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Allow HOD/Dean/Principal/Admin to edit a student's roster fields (class, semester, roll No, mentor, status) within own department.
 * Inputs: Path param studentId and patch body.
 * Outputs: Updated student summary JSON.
 * Side Effects: Updates StudentProfile, invalidates hierarchyGraph, writes AuditLog.
 */
hodManagementRouter.patch('/students/:studentId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const input = z.object({
      classId: z.string().trim().min(1).max(80).optional(),
      semester: z.coerce.number().int().min(1).max(12).optional(),
      rollNumber: z.string().trim().min(1).max(40).optional(),
      mentorName: z.string().trim().max(120).optional(),
      status: z.enum(['active', 'inactive', 'graduated']).optional(),
      reason: z.string().trim().max(240).optional().default(''),
    }).strict().parse(req.body ?? {});

    const query: Record<string, unknown> = { studentId: req.params.studentId.trim(), deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      query.departmentId = { $in: deptIds };
    }

    const student = await StudentProfile.findOne(query);
    if (!student) { res.status(404).json({ error: 'Student not found in your department.' }); return; }

    if (input.classId) student.classId = input.classId.toUpperCase();
    if (input.semester !== undefined) student.semester = input.semester;
    if (input.rollNumber) student.rollNumber = input.rollNumber.toUpperCase();
    if (input.mentorName !== undefined) student.mentorName = input.mentorName;
    if (input.status) student.status = input.status;
    await student.save();

    invalidateHierarchyGraph();
    await AuditLog.create({
      action: 'HOD_ROSTER_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(student._id),
      targetLabel: student.studentId,
      summary: `Updated roster for ${student.fullName} (${student.studentId}).`,
      metadata: { reason: input.reason || null, classId: student.classId, semester: student.semester, status: student.status },
    });

    res.json({
      data: {
        studentId: student.studentId,
        classId: student.classId,
        semester: student.semester,
        rollNumber: student.rollNumber,
        mentorName: student.mentorName,
        status: student.status,
      },
    });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: List own-department students whose attendance percentage is below the threshold (default 75%).
 * Inputs: Optional query param threshold (10..100).
 * Outputs: Array of defaulter summary objects.
 * Side Effects: Read-only MongoDB queries on StudentProfile and AttendanceRecord.
 */
hodManagementRouter.get('/attendance/defaulters', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const threshold = Math.min(100, Math.max(10, Number(req.query.threshold ?? 75) || 75));
    const filterDeptId = typeof req.query.departmentId === 'string' && mongoose.isValidObjectId(req.query.departmentId)
      ? req.query.departmentId
      : null;
    if (filterDeptId && !isCollegeWideActor(actor) && !manifest.departmentIds.includes(filterDeptId)) {
      res.status(403).json({ error: 'Department is outside your assigned scope.' });
      return;
    }
    const studentQuery: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (filterDeptId) {
      studentQuery.departmentId = new Types.ObjectId(filterDeptId);
    } else if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.json({ data: { items: [], threshold } }); return; }
      studentQuery.departmentId = { $in: deptIds };
    }

    const students = await StudentProfile.find(studentQuery)
      .select('studentId rollNumber fullName classId semester collegeEmail')
      .lean();
    if (!students.length) { res.json({ data: { items: [], threshold } }); return; }

    const records = await AttendanceRecord.find({
      studentId: { $in: students.map((s) => s.studentId) },
      deletedAt: null,
    })
      .select('studentId attendedClasses totalClasses')
      .lean();

    const totals = new Map<string, { attended: number; total: number }>();
    for (const r of records) {
      const cur = totals.get(r.studentId) ?? { attended: 0, total: 0 };
      cur.attended += r.attendedClasses;
      cur.total += r.totalClasses;
      totals.set(r.studentId, cur);
    }

    const items = students
      .map((s) => {
        const t = totals.get(s.studentId) ?? { attended: 0, total: 0 };
        const percent = t.total > 0 ? Math.round((t.attended / t.total) * 1000) / 10 : null;
        return {
          studentId: s.studentId,
          rollNumber: s.rollNumber,
          fullName: s.fullName,
          classId: s.classId,
          semester: s.semester,
          email: s.collegeEmail ?? '',
          attendedClasses: t.attended,
          totalClasses: t.total,
          percent,
        };
      })
      .filter((row) => row.percent !== null && row.percent < threshold)
      .sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0));

    res.json({ data: { items, threshold } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Send a 1-click low-attendance warning email via Brevo to selected or all own-department defaulters.
 * Inputs: Body { studentIds: string[], threshold?: number }.
 * Outputs: Summary count of emails dispatched.
 * Side Effects: Dispatches Brevo emails and writes AuditLog.
 */
hodManagementRouter.post('/attendance/defaulters/warn', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const input = z.object({
      studentIds: z.array(z.string().trim().min(1).max(80)).min(1).max(100),
      threshold: z.coerce.number().min(10).max(100).optional().default(75),
    }).strict().parse(req.body ?? {});

    const studentQuery: Record<string, unknown> = { studentId: { $in: input.studentIds }, deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const deptIds = deptObjectIds(manifest);
      if (!deptIds.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      studentQuery.departmentId = { $in: deptIds };
    }

    const users = await User.find({ studentId: { $in: input.studentIds }, status: 'active', deletedAt: null })
      .select('studentId displayName email')
      .lean();
    const portalUrl = `${resolveErpPublicUrl()}/student`;
    const results = await Promise.allSettled(
      users
        .filter((u) => typeof u.email === 'string' && u.email.includes('@'))
        .map((u) =>
          enqueueNotificationOutbox({
            recipientName: u.displayName,
            email: u.email as string,
            subject: `CampusOS Attendance Warning (Below ${input.threshold}%)`,
            message: [
              `Hello ${u.displayName},`,
              `Your attendance in your department is currently below the required ${input.threshold}%.`,
              `Please attend upcoming classes regularly and contact your HOD / Faculty for assistance.`,
              `Check your live attendance at ${portalUrl}.`,
            ].join('\n\n'),
            preferredChannel: 'email',
          }),
        ),
    );
    const sent = results.filter((r) => r.status === 'fulfilled' && r.value.status === 'PENDING').length;

    await AuditLog.create({
      action: 'HOD_LOW_ATTENDANCE_WARNING_SENT',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: manifest.departmentIds[0] ?? actor.id,
      targetLabel: `${sent} emailed`,
      summary: `Sent low-attendance (<${input.threshold}%) warning email to ${sent}/${users.length} student(s).`,
    });

    res.json({ data: { targeted: users.length, sent } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Export scoped department student roster as a formula-injection-safe CSV register.
 * Inputs: Optional query param departmentId.
 * Outputs: text/csv attachment stream.
 * Side Effects: Read-only query on StudentProfile.
 */
hodManagementRouter.get('/export/roster.csv', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const filterDeptId = typeof req.query.departmentId === 'string' && mongoose.isValidObjectId(req.query.departmentId)
      ? req.query.departmentId
      : null;
    if (filterDeptId && !isCollegeWideActor(actor) && !manifest.departmentIds.includes(filterDeptId)) {
      res.status(403).json({ error: 'Department is outside your assigned scope.' });
      return;
    }
    const query: Record<string, unknown> = { deletedAt: null };
    if (filterDeptId) query.departmentId = new Types.ObjectId(filterDeptId);
    else if (!isCollegeWideActor(actor)) query.departmentId = { $in: deptObjectIds(manifest) };

    const students = await StudentProfile.find(query)
      .select('studentId rollNumber fullName departmentCode classId semester program academicYear status')
      .sort({ classId: 1, rollNumber: 1 })
      .limit(2000)
      .lean();
    const headers = ['Student ID', 'Roll Number', 'Full Name', 'Department', 'Class', 'Semester', 'Program', 'Academic Year', 'Status'];
    const lines = [headers.map(csvEscapeCell).join(',')];
    for (const s of students) {
      lines.push([s.studentId, s.rollNumber, s.fullName, s.departmentCode, s.classId, s.semester, s.program, s.academicYear, s.status].map(csvEscapeCell).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="department-roster.csv"');
    res.send(lines.join('\n'));
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Export low-attendance defaulters register as a printable/formula-safe CSV for HOD/Principal sign-off.
 * Inputs: Optional query params threshold (10..100, default 75) and departmentId.
 * Outputs: text/csv attachment stream.
 * Side Effects: Read-only queries on StudentProfile and AttendanceRecord.
 */
hodManagementRouter.get('/export/defaulters.csv', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const threshold = Math.min(100, Math.max(10, Number(req.query.threshold ?? 75) || 75));
    const filterDeptId = typeof req.query.departmentId === 'string' && mongoose.isValidObjectId(req.query.departmentId)
      ? req.query.departmentId
      : null;
    if (filterDeptId && !isCollegeWideActor(actor) && !manifest.departmentIds.includes(filterDeptId)) {
      res.status(403).json({ error: 'Department is outside your assigned scope.' });
      return;
    }
    const studentQuery: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (filterDeptId) studentQuery.departmentId = new Types.ObjectId(filterDeptId);
    else if (!isCollegeWideActor(actor)) studentQuery.departmentId = { $in: deptObjectIds(manifest) };

    const students = await StudentProfile.find(studentQuery)
      .select('studentId rollNumber fullName classId semester collegeEmail')
      .lean();
    const records = students.length
      ? await AttendanceRecord.find({ studentId: { $in: students.map((s) => s.studentId) }, deletedAt: null })
          .select('studentId attendedClasses totalClasses')
          .lean()
      : [];
    const totals = new Map<string, { attended: number; total: number }>();
    for (const r of records) {
      const cur = totals.get(r.studentId) ?? { attended: 0, total: 0 };
      cur.attended += r.attendedClasses;
      cur.total += r.totalClasses;
      totals.set(r.studentId, cur);
    }
    const headers = ['Roll Number', 'Student ID', 'Full Name', 'Class', 'Semester', 'Attended', 'Total', 'Attendance %', 'Email'];
    const lines = [headers.map(csvEscapeCell).join(',')];
    for (const s of students) {
      const t = totals.get(s.studentId) ?? { attended: 0, total: 0 };
      if (t.total === 0) continue;
      const pct = Math.round((t.attended / t.total) * 1000) / 10;
      if (pct < threshold) {
        lines.push([s.rollNumber, s.studentId, s.fullName, s.classId, s.semester, t.attended, t.total, `${pct}%`, s.collegeEmail ?? ''].map(csvEscapeCell).join(','));
      }
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="defaulters-below-${threshold}.csv"`);
    res.send(lines.join('\n'));
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Bulk-update up to 200 students' class, semester, roll number, or status within the HOD/Dean's scope.
 * Inputs: JSON body { rows: Array<{ studentId, classId?, semester?, rollNumber?, status? }> }.
 * Outputs: JSON { data: { updated, skipped } }.
 * Side Effects: Bulk-updates StudentProfile documents, invalidates hierarchyGraph, writes AuditLog.
 */
hodManagementRouter.post('/students/bulk-update', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    assertHodAuthority(actor, manifest);

    const input = z.object({
      rows: z.array(z.object({
        studentId: z.string().trim().min(1).max(80),
        classId: z.string().trim().min(1).max(80).optional(),
        semester: z.coerce.number().int().min(1).max(12).optional(),
        rollNumber: z.string().trim().min(1).max(40).optional(),
        status: z.enum(['active', 'inactive', 'graduated']).optional(),
      }).strict()).min(1).max(200),
    }).strict().parse(req.body ?? {});

    const baseScope: Record<string, unknown> = { deletedAt: null };
    if (!isCollegeWideActor(actor)) {
      const ids = deptObjectIds(manifest);
      if (!ids.length) { res.status(403).json({ error: 'No department scope assigned.' }); return; }
      baseScope.departmentId = { $in: ids };
    }

    let updated = 0;
    let skipped = 0;
    const ops = input.rows
      .map((row) => {
        const setFields: Record<string, unknown> = {};
        if (row.classId) setFields.classId = row.classId.toUpperCase();
        if (row.semester !== undefined) setFields.semester = row.semester;
        if (row.rollNumber) setFields.rollNumber = row.rollNumber.toUpperCase();
        if (row.status) setFields.status = row.status;
        if (Object.keys(setFields).length === 0) { skipped += 1; return null; }
        return {
          updateOne: {
            filter: { ...baseScope, studentId: row.studentId.toUpperCase() },
            update: { $set: setFields },
          },
        };
      })
      .filter((op): op is NonNullable<typeof op> => op !== null);

    if (ops.length > 0) {
      const bulkRes = await StudentProfile.bulkWrite(ops, { ordered: false });
      updated = bulkRes.modifiedCount;
      skipped += ops.length - bulkRes.matchedCount;
    }

    invalidateHierarchyGraph();
    await AuditLog.create({
      action: 'HOD_ROSTER_BULK_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: manifest.departmentIds[0] ?? actor.id,
      targetLabel: `${updated} updated`,
      summary: `Bulk-updated ${updated} student roster row(s) (${skipped} skipped).`,
    });

    res.json({ data: { updated, skipped } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});
