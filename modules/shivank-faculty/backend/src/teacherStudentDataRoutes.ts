import { Router } from 'express';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { StudentAssignment } from '../../../dev-student/database/models/StudentAssignment.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import {
  ACADEMIC_NOTE_CATEGORIES,
  StudentAcademicNote,
} from '../../database/models/StudentAcademicNote.js';
import { isCollegeWideActor } from './facultyPolicy.js';
import {
  FacultyServiceError,
  requireFacultyContext,
  resolveStrictStudentScopeFilter,
} from './facultyService.js';

export const teacherStudentDataRouter = Router();

const createNoteSchema = z.object({
  category: z.enum(ACADEMIC_NOTE_CATEGORIES).default('academic'),
  title: z.string().trim().min(2, 'Enter a short title.').max(120),
  body: z.string().trim().min(2, 'Enter note details.').max(1000),
  courseCode: z.string().trim().max(40).optional().default(''),
  visibleToStudent: z.boolean().optional().default(false),
  visibleToParent: z.boolean().optional().default(false),
}).strict();

const updateNoteSchema = z.object({
  category: z.enum(ACADEMIC_NOTE_CATEGORIES).optional(),
  title: z.string().trim().min(2).max(120).optional(),
  body: z.string().trim().min(2).max(1000).optional(),
  visibleToStudent: z.boolean().optional(),
  visibleToParent: z.boolean().optional(),
}).strict();

/**
 * Purpose: Verify the target student exists within the teacher's strict class/course/department scope.
 * Inputs: Actor, WorkspaceManifest, and studentId string.
 * Outputs: Lean StudentProfile summary (no sensitive address or govt data).
 * Side Effects: Throws FacultyServiceError(404) when student is outside teacher's assigned scope.
 */
async function requireScopedStudent(
  actor: ReturnType<typeof actorFrom>,
  manifest: Parameters<typeof resolveStrictStudentScopeFilter>[1],
  studentId: string,
) {
  const scopeFilter = await resolveStrictStudentScopeFilter(actor, manifest);
  const student = await StudentProfile.findOne({
    ...scopeFilter,
    studentId: studentId.trim().toUpperCase(),
  })
    .select('studentId fullName departmentId classId')
    .lean();
  if (!student) {
    throw new FacultyServiceError(404, 'Student not found in your assigned class/course scope.');
  }
  return student;
}

/**
 * Purpose: Hard-block teachers from modifying Admin-registered personal, identity, contact, or government fields.
 * Inputs: Path param studentId.
 * Outputs: Always returns HTTP 403 for non-HOD/Dean/Admin callers.
 * Side Effects: None.
 */
teacherStudentDataRouter.patch('/students/:studentId/profile', async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!isCollegeWideActor(actor) && !['HOD', 'DEAN'].includes(manifest.highestRole)) {
      res.status(403).json({
        error: 'Admin-registered personal, identity, contact, and government data cannot be edited by Teachers. Use Academic Notes, Marks, or Attendance instead.',
      });
      return;
    }
    res.status(400).json({ error: 'Use /api/faculty/hod/students/:studentId for roster updates or /api/admin/data for Admin overrides.' });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: List non-deleted academic notes for an assigned student.
 * Inputs: Path param studentId.
 * Outputs: JSON { data: { items } } array of academic notes.
 * Side Effects: Read-only MongoDB query on StudentAcademicNote.
 */
teacherStudentDataRouter.get('/students/:studentId/notes', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const student = await requireScopedStudent(actor, manifest, req.params.studentId);

    const rows = await StudentAcademicNote.find({ studentId: student.studentId, deletedAt: null })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    res.json({
      data: {
        items: rows.map((r) => ({
          id: String(r._id),
          studentId: r.studentId,
          courseCode: r.courseCode ?? '',
          category: r.category,
          title: r.title,
          body: r.body,
          visibleToStudent: Boolean(r.visibleToStudent),
          visibleToParent: Boolean(r.visibleToParent),
          authorUserId: String(r.authorUserId),
          authorName: r.authorName,
          authorLoginId: r.authorLoginId,
          authorRole: r.authorRole,
          canEdit:
            String(r.authorUserId) === actor.id ||
            isCollegeWideActor(actor) ||
            ['HOD', 'DEAN'].includes(manifest.highestRole),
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
 * Purpose: Add a new academic/mentoring note for an assigned student (Zod .strict() blocks any personal/govt field injection).
 * Inputs: Path param studentId and createNoteSchema JSON body.
 * Outputs: 201 JSON with created note ID.
 * Side Effects: Inserts StudentAcademicNote and writes AuditLog.
 */
teacherStudentDataRouter.post('/students/:studentId/notes', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const student = await requireScopedStudent(actor, manifest, req.params.studentId);
    const input = createNoteSchema.parse(req.body ?? {});

    const created = await StudentAcademicNote.create({
      studentId: student.studentId,
      departmentId: student.departmentId,
      classId: student.classId,
      courseCode: input.courseCode.toUpperCase(),
      category: input.category,
      title: input.title,
      body: input.body,
      visibleToStudent: input.visibleToStudent,
      visibleToParent: input.visibleToParent,
      authorUserId: new Types.ObjectId(actor.id),
      authorName: actor.displayName,
      authorLoginId: actor.loginId,
      authorRole: manifest.highestRole,
    });

    await AuditLog.create({
      action: 'TEACHER_STUDENT_NOTE_CREATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(created._id),
      targetLabel: student.studentId,
      summary: `Added ${created.category} note "${created.title}" for ${student.studentId}.`,
    });

    res.status(201).json({ data: { id: String(created._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Edit an existing academic note (author teacher, HOD/Dean of dept, Principal, or IT Cell Admin).
 * Inputs: Path param noteId and updateNoteSchema JSON body.
 * Outputs: JSON { data: { id } }.
 * Side Effects: Updates StudentAcademicNote and writes AuditLog.
 */
teacherStudentDataRouter.patch('/notes/:noteId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!mongoose.isValidObjectId(req.params.noteId)) {
      res.status(400).json({ error: 'Invalid note ID.' });
      return;
    }
    const input = updateNoteSchema.parse(req.body ?? {});
    const note = await StudentAcademicNote.findOne({ _id: req.params.noteId, deletedAt: null });
    if (!note) { res.status(404).json({ error: 'Note not found.' }); return; }

    const isOwner = String(note.authorUserId) === actor.id;
    const isSupervisor =
      isCollegeWideActor(actor) ||
      (['HOD', 'DEAN'].includes(manifest.highestRole) && manifest.departmentIds.includes(String(note.departmentId)));
    if (!isOwner && !isSupervisor) {
      res.status(403).json({ error: 'Only the note author or department HOD/Dean can edit this note.' });
      return;
    }

    if (input.category !== undefined) note.category = input.category;
    if (input.title !== undefined) note.title = input.title;
    if (input.body !== undefined) note.body = input.body;
    if (input.visibleToStudent !== undefined) note.visibleToStudent = input.visibleToStudent;
    if (input.visibleToParent !== undefined) note.visibleToParent = input.visibleToParent;
    await note.save();

    await AuditLog.create({
      action: 'TEACHER_STUDENT_NOTE_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(note._id),
      targetLabel: note.studentId,
      summary: `Updated note "${note.title}" for ${note.studentId}.`,
    });

    res.json({ data: { id: String(note._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Soft-delete an academic note.
 * Inputs: Path param noteId.
 * Outputs: JSON { data: { deleted: true } }.
 * Side Effects: Sets deletedAt on StudentAcademicNote and writes AuditLog.
 */
teacherStudentDataRouter.delete('/notes/:noteId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!mongoose.isValidObjectId(req.params.noteId)) {
      res.status(400).json({ error: 'Invalid note ID.' });
      return;
    }
    const note = await StudentAcademicNote.findOne({ _id: req.params.noteId, deletedAt: null });
    if (!note) { res.status(404).json({ error: 'Note not found.' }); return; }
    const isOwner = String(note.authorUserId) === actor.id;
    const isSupervisor =
      isCollegeWideActor(actor) ||
      (['HOD', 'DEAN'].includes(manifest.highestRole) && manifest.departmentIds.includes(String(note.departmentId)));
    if (!isOwner && !isSupervisor) {
      res.status(403).json({ error: 'Only the note author or department HOD/Dean can delete this note.' });
      return;
    }
    note.deletedAt = new Date();
    await note.save();

    await AuditLog.create({
      action: 'TEACHER_STUDENT_NOTE_DELETED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(note._id),
      targetLabel: note.studentId,
      summary: `Deleted note "${note.title}" for ${note.studentId}.`,
    });

    res.json({ data: { deleted: true, id: String(note._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Restore a previously soft-deleted academic note (10s Undo support).
 * Inputs: Path param noteId.
 * Outputs: JSON { data: { restored: true, id } }.
 * Side Effects: Clears deletedAt on StudentAcademicNote and writes AuditLog.
 */
teacherStudentDataRouter.post('/notes/:noteId/restore', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!mongoose.isValidObjectId(req.params.noteId)) { res.status(400).json({ error: 'Invalid note ID.' }); return; }
    const note = await StudentAcademicNote.findOne({ _id: req.params.noteId, deletedAt: { $ne: null } });
    if (!note) { res.status(404).json({ error: 'Deleted note not found.' }); return; }
    const isOwner = String(note.authorUserId) === actor.id;
    const isSupervisor =
      isCollegeWideActor(actor) ||
      (['HOD', 'DEAN'].includes(manifest.highestRole) && manifest.departmentIds.includes(String(note.departmentId)));
    if (!isOwner && !isSupervisor) {
      res.status(403).json({ error: 'Only the note author or department HOD/Dean can restore this note.' }); return;
    }
    note.deletedAt = null;
    await note.save();
    await AuditLog.create({
      action: 'TEACHER_STUDENT_NOTE_RESTORED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(note._id),
      targetLabel: note.studentId,
      summary: `Restored note "${note.title}" for ${note.studentId}.`,
    });
    res.json({ data: { restored: true, id: String(note._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Allow teacher/HOD to edit a student assignment's title, instructions, or due date.
 * Inputs: Path param assignmentId and JSON patch body.
 * Outputs: JSON { data: { id } }.
 * Side Effects: Updates StudentAssignment and writes AuditLog.
 */
teacherStudentDataRouter.patch('/assignments/:assignmentId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!manifest.capabilities.assignments.write && !isCollegeWideActor(actor)) {
      throw new FacultyServiceError(403, 'Assignment editing is disabled for your role.');
    }
    if (!mongoose.isValidObjectId(req.params.assignmentId)) {
      res.status(400).json({ error: 'Invalid assignment ID.' });
      return;
    }
    const input = z.object({
      title: z.string().trim().min(2).max(160).optional(),
      instructions: z.string().trim().max(2000).optional(),
      dueDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).strict().parse(req.body ?? {});

    const assignment = await StudentAssignment.findOne({ _id: req.params.assignmentId, deletedAt: null });
    if (!assignment) { res.status(404).json({ error: 'Assignment not found.' }); return; }
    if (input.title !== undefined) assignment.title = input.title;
    if (input.instructions !== undefined) assignment.description = input.instructions;
    if (input.dueDate !== undefined) assignment.dueDate = new Date(input.dueDate);
    await assignment.save();

    await AuditLog.create({
      action: 'TEACHER_ASSIGNMENT_UPDATED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(assignment._id),
      targetLabel: assignment.courseCode,
      summary: `Updated assignment "${assignment.title}".`,
    });

    res.json({ data: { id: String(assignment._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Soft-delete a student assignment owned by the faculty member or department HOD/Dean.
 * Inputs: Path param assignmentId.
 * Outputs: JSON { data: { deleted: true, id } }.
 * Side Effects: Sets deletedAt on StudentAssignment and writes AuditLog.
 */
teacherStudentDataRouter.delete('/assignments/:assignmentId', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!mongoose.isValidObjectId(req.params.assignmentId)) { res.status(400).json({ error: 'Invalid assignment ID.' }); return; }
    const assignment = await StudentAssignment.findOne({ _id: req.params.assignmentId, deletedAt: null });
    if (!assignment) { res.status(404).json({ error: 'Assignment not found.' }); return; }
    // Verify assignment's class/course belongs to the actor's department for non-college-wide roles.
    let inDeptScope = isCollegeWideActor(actor);
    if (!inDeptScope && ['HOD', 'DEAN'].includes(manifest.highestRole)) {
      const { CourseOffering } = await import('../../../../shared/academics-core/index.js');
      const matched = await CourseOffering.findOne({
        classId: assignment.classId,
        courseCode: assignment.courseCode,
        deletedAt: null,
      }).select('departmentId').lean();
      inDeptScope = Boolean(matched?.departmentId && manifest.departmentIds.includes(String(matched.departmentId)));
    }
    if (!inDeptScope && !manifest.capabilities.assignments.write) {
      res.status(403).json({ error: 'Only authorized department faculty or HOD/Dean can remove this assignment.' }); return;
    }
    if (!inDeptScope && ['HOD', 'DEAN'].includes(manifest.highestRole)) {
      res.status(403).json({ error: 'You cannot remove an assignment from another department.' }); return;
    }
    assignment.deletedAt = new Date();
    await assignment.save();
    await AuditLog.create({
      action: 'TEACHER_ASSIGNMENT_DELETED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(assignment._id),
      targetLabel: assignment.courseCode,
      summary: `Archived assignment "${assignment.title}".`,
    });
    res.json({ data: { deleted: true, id: String(assignment._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Restore a previously archived student assignment (10s Undo support).
 * Inputs: Path param assignmentId.
 * Outputs: JSON { data: { restored: true, id } }.
 * Side Effects: Clears deletedAt on StudentAssignment and writes AuditLog.
 */
teacherStudentDataRouter.post('/assignments/:assignmentId/restore', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!mongoose.isValidObjectId(req.params.assignmentId)) { res.status(400).json({ error: 'Invalid assignment ID.' }); return; }
    const assignment = await StudentAssignment.findOne({ _id: req.params.assignmentId, deletedAt: { $ne: null } });
    if (!assignment) { res.status(404).json({ error: 'Archived assignment not found.' }); return; }
    // Verify assignment's class/course belongs to the actor's department for non-college-wide roles.
    let inDeptScope = isCollegeWideActor(actor);
    if (!inDeptScope && ['HOD', 'DEAN'].includes(manifest.highestRole)) {
      const { CourseOffering } = await import('../../../../shared/academics-core/index.js');
      const matched = await CourseOffering.findOne({
        classId: assignment.classId,
        courseCode: assignment.courseCode,
        deletedAt: null,
      }).select('departmentId').lean();
      inDeptScope = Boolean(matched?.departmentId && manifest.departmentIds.includes(String(matched.departmentId)));
    }
    if (!inDeptScope && !manifest.capabilities.assignments.write) {
      res.status(403).json({ error: 'Only authorized department faculty or HOD/Dean can restore this assignment.' }); return;
    }
    if (!inDeptScope && ['HOD', 'DEAN'].includes(manifest.highestRole)) {
      res.status(403).json({ error: 'You cannot restore an assignment from another department.' }); return;
    }
    assignment.deletedAt = null;
    await assignment.save();
    await AuditLog.create({
      action: 'TEACHER_ASSIGNMENT_RESTORED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(assignment._id),
      targetLabel: assignment.courseCode,
      summary: `Restored assignment "${assignment.title}".`,
    });
    res.json({ data: { restored: true, id: String(assignment._id) } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});
