import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import {
  FACULTY_TASK_CATEGORIES,
  FACULTY_TASK_PRIORITIES,
  FACULTY_TASK_STATUSES,
} from '../../shared/contracts.js';
import {
  addFacultyTaskUpdate,
  archiveFacultyTask,
  createFacultyAnnouncement,
  createFacultyAssignment,
  createFacultyTask,
  decideFacultyGatepass,
  FacultyServiceError,
  getFacultyBootstrap,
  getFacultyDashboard,
  getFacultyReportSummary,
  listAssignableTargets,
  listFacultyAnnouncements,
  listFacultyAssignments,
  listFacultyAttendance,
  listFacultyCourses,
  listFacultyDirectory,
  listFacultyGatepasses,
  listFacultyStudents,
  listFacultyTasks,
  listFacultyTimetable,
  markFacultyAttendance,
  requireFacultyContext,
  updateFacultyTaskStatus,
} from './facultyService.js';

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier.');

const taskCreateSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(1500).optional().default(''),
  priority: z.enum(FACULTY_TASK_PRIORITIES).default('medium'),
  category: z.enum(FACULTY_TASK_CATEGORIES).default('general'),
  assignedToUserId: objectIdSchema,
  departmentId: objectIdSchema.optional(),
  classId: z.string().trim().max(80).optional(),
  dueDate: z.string().datetime().optional().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
}).strict();

const taskStatusSchema = z.object({
  status: z.enum(FACULTY_TASK_STATUSES),
  note: z.string().trim().max(1000).optional().default(''),
}).strict();

const taskUpdateSchema = z.object({
  message: z.string().trim().min(2).max(800),
}).strict();

const attendanceMarkSchema = z.object({
  courseOfferingId: objectIdSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
  entries: z.array(z.object({
    studentId: z.string().trim().min(1).max(80),
    status: z.enum(['present', 'absent', 'late']),
  }).strict()).min(1).max(200),
}).strict();

const assignmentCreateSchema = z.object({
  courseOfferingId: objectIdSchema,
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().max(1000).optional().default(''),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'Provide a valid due date.'),
  maxMarks: z.coerce.number().int().min(1).max(500).default(20),
}).strict();

const announcementCreateSchema = z.object({
  title: z.string().trim().min(4).max(160),
  message: z.string().trim().min(8).max(800),
  category: z.enum(['academic', 'exam', 'campus', 'general']).default('general'),
  tone: z.enum(['info', 'warning']).default('info'),
  audienceScope: z.enum(['all', 'department', 'class']).default('department'),
  departmentId: objectIdSchema.optional(),
  classId: z.string().trim().max(80).optional(),
}).strict();

const gatepassDecisionSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  remarks: z.string().trim().max(300).optional().default(''),
}).strict();

/**
 * Purpose: Forward FacultyServiceError status codes cleanly without leaking stack traces.
 * Inputs: Unknown error, Express Response, and NextFunction.
 * Outputs: Sends JSON error response for known FacultyServiceError or delegates to next(error).
 * Side Effects: Writes HTTP response when handled.
 */
function handleServiceError(error: unknown, res: Response, next: NextFunction): void {
  if (error instanceof FacultyServiceError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  next(error);
}

/**
 * Purpose: Handle GET /api/faculty/bootstrap returning user identity, adaptive manifest, and badge counts.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: JSON envelope `{ data }`.
 * Side Effects: Reads AdminSetting and badge counts.
 */
export async function bootstrapHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const data = await getFacultyBootstrap(actorFrom(res));
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function dashboardHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const data = await getFacultyDashboard(actor, manifest);
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function listTasksHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const scope = z.enum(['assigned_to_me', 'assigned_by_me', 'department']).default('assigned_to_me').parse(req.query.scope);
    const status = req.query.status ? z.enum(FACULTY_TASK_STATUSES).parse(req.query.status) : undefined;
    const items = await listFacultyTasks(actor, manifest, scope, status);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function assignableTargetsHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { policy, manifest } = await requireFacultyContext(actor);
    const items = await listAssignableTargets(actor, policy, manifest);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function createTaskHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { policy, manifest } = await requireFacultyContext(actor);
    const input = taskCreateSchema.parse(req.body ?? {});
    const data = await createFacultyTask(actor, policy, manifest, input);
    res.status(201).json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function updateTaskStatusHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const taskId = objectIdSchema.parse(req.params.id);
    const input = taskStatusSchema.parse(req.body ?? {});
    const data = await updateFacultyTaskStatus(actor, manifest, taskId, input.status, input.note);
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function addTaskUpdateHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const taskId = objectIdSchema.parse(req.params.id);
    const input = taskUpdateSchema.parse(req.body ?? {});
    const data = await addFacultyTaskUpdate(actor, manifest, taskId, input.message);
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function archiveTaskHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const taskId = objectIdSchema.parse(req.params.id);
    const data = await archiveFacultyTask(actor, manifest, taskId);
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function directoryHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const items = await listFacultyDirectory(actor, manifest, q);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function coursesHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const items = await listFacultyCourses(actor, manifest);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function timetableHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const dayOfWeek = typeof req.query.dayOfWeek === 'string' ? req.query.dayOfWeek : undefined;
    const classId = typeof req.query.classId === 'string' ? req.query.classId : undefined;
    const items = await listFacultyTimetable(actor, manifest, { dayOfWeek, classId });
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function studentsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const classId = typeof req.query.classId === 'string' ? req.query.classId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const items = await listFacultyStudents(actor, manifest, { classId, q });
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function attendanceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const courseOfferingId = typeof req.query.courseOfferingId === 'string' && objectIdSchema.safeParse(req.query.courseOfferingId).success
      ? req.query.courseOfferingId
      : undefined;
    const items = await listFacultyAttendance(actor, manifest, courseOfferingId);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function markAttendanceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const input = attendanceMarkSchema.parse(req.body ?? {});
    const data = await markFacultyAttendance(actor, manifest, input);
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function listAssignmentsHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const items = await listFacultyAssignments(actor, manifest);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function createAssignmentHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const input = assignmentCreateSchema.parse(req.body ?? {});
    const data = await createFacultyAssignment(actor, manifest, input);
    res.status(201).json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function listAnnouncementsHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const items = await listFacultyAnnouncements(actor, manifest);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function createAnnouncementHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const input = announcementCreateSchema.parse(req.body ?? {});
    const data = await createFacultyAnnouncement(actor, manifest, input);
    res.status(201).json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function listGatepassesHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const items = await listFacultyGatepasses(actor, manifest);
    res.json({ data: { items } });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function decideGatepassHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const gatepassId = objectIdSchema.parse(req.params.id);
    const input = gatepassDecisionSchema.parse(req.body ?? {});
    const data = await decideFacultyGatepass(actor, manifest, gatepassId, input.status, input.remarks);
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}

export async function reportsSummaryHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const data = await getFacultyReportSummary(actor, manifest);
    res.json({ data });
  } catch (error) {
    handleServiceError(error, res, next);
  }
}
