import { Router } from 'express';
import { requireAnyRole, requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import { FACULTY_PORTAL_ROLES } from '../../shared/contracts.js';
import {
  addTaskUpdateHandler,
  archiveTaskHandler,
  assignableTargetsHandler,
  attendanceHandler,
  bootstrapHandler,
  coursesHandler,
  createAnnouncementHandler,
  createAssignmentHandler,
  createTaskHandler,
  dashboardHandler,
  decideGatepassHandler,
  directoryHandler,
  listAnnouncementsHandler,
  listAssignmentsHandler,
  listGatepassesHandler,
  listTasksHandler,
  markAttendanceHandler,
  reportsSummaryHandler,
  studentsHandler,
  timetableHandler,
  updateTaskStatusHandler,
} from './facultyController.js';
import {
  getAttendanceSession,
  getAttendanceWindowStatus,
  getCourseMarksSheet,
  getDepartmentAttendanceMonitor,
  getFacultyMemberDetail,
  getMultiDepartmentSummary,
  handoverCourseBinding,
  listCourseBindings,
  saveAttendanceSession,
  saveCourseMarksConfig,
  saveStudentMarksEntries,
} from './facultyAcademicService.js';
import { getFacultyStudentCard, requireFacultyContext, FacultyServiceError } from './facultyService.js';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import { z } from 'zod';
import { facultyRequestHasValidCsrf } from './facultyPolicy.js';

export const facultyRouter = Router();

facultyRouter.use(requireAuthenticated);
facultyRouter.use((req, res, next) => {
  if (!facultyRequestHasValidCsrf(req.method, req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
    return;
  }
  next();
});
facultyRouter.use(requireAnyRole(...FACULTY_PORTAL_ROLES));

facultyRouter.get('/bootstrap', bootstrapHandler);
facultyRouter.get('/dashboard', dashboardHandler);

facultyRouter.get('/tasks', listTasksHandler);
facultyRouter.get('/tasks/assignable-targets', assignableTargetsHandler);
facultyRouter.post('/tasks', createTaskHandler);
facultyRouter.patch('/tasks/:id/status', updateTaskStatusHandler);
facultyRouter.post('/tasks/:id/updates', addTaskUpdateHandler);
facultyRouter.delete('/tasks/:id', archiveTaskHandler);

facultyRouter.get('/directory', directoryHandler);

// Dean / Principal / Admin: Side-by-side multi-department comparison
facultyRouter.get('/departments/summary', async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const items = await getMultiDepartmentSummary(actor, manifest);
    res.json({ data: { items } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

// HOD / Supervisor: Click-through faculty inspection (courses, students, tasks, attendance logs)
facultyRouter.get('/directory/:userId/detail', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const userId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid user ID.').parse(req.params.userId);
    const data = await getFacultyMemberDetail(actor, manifest, userId);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

// HOD / Supervisor: Department daily attendance compliance monitor (who took attendance, when, which class)
facultyRouter.get('/attendance/monitor', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.')
      .default(() => new Date().toISOString().slice(0, 10))
      .parse(req.query.date);
    const data = await getDepartmentAttendanceMonitor(actor, manifest, date);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});
facultyRouter.get('/courses', coursesHandler);
facultyRouter.get('/timetable', timetableHandler);
facultyRouter.get('/students', studentsHandler);
facultyRouter.get('/students/:studentId/card', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const studentId = z.string().trim().min(1).max(80).parse(req.params.studentId);
    const data = await getFacultyStudentCard(actor, manifest, studentId);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});
facultyRouter.get('/attendance', attendanceHandler);
facultyRouter.post('/attendance/mark', markAttendanceHandler);
facultyRouter.get('/assignments', listAssignmentsHandler);
facultyRouter.post('/assignments', createAssignmentHandler);
facultyRouter.get('/announcements', listAnnouncementsHandler);
facultyRouter.post('/announcements', createAnnouncementHandler);
facultyRouter.get('/gatepasses', listGatepassesHandler);
facultyRouter.patch('/gatepasses/:id', decideGatepassHandler);
facultyRouter.get('/reports/summary', reportsSummaryHandler);

// Persistent course/class bindings (data stays constant across teacher reassignments)
facultyRouter.get('/bindings', async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const items = await listCourseBindings(actor, manifest);
    res.json({ data: { items } });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

facultyRouter.post('/bindings/handover', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const input = z.object({
      courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i),
      classId: z.string().trim().min(1).max(80),
      section: z.string().trim().min(1).max(16).default('A'),
      semester: z.coerce.number().int().min(1).max(12),
      academicYear: z.string().trim().min(4).max(32).default('2026-27'),
      newFacultyUserId: z.string().regex(/^[a-f\d]{24}$/i),
      reason: z.string().trim().max(300).optional(),
    }).strict().parse(req.body ?? {});
    const data = await handoverCourseBinding(actor, manifest, input);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

// Live daily attendance window & idempotent sessions
facultyRouter.get('/attendance/window', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const q = z.object({
      courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i),
      classId: z.string().trim().min(1).max(80),
      section: z.string().trim().max(16).default('A'),
    }).parse(req.query);
    const data = await getAttendanceWindowStatus(actor, manifest, q.courseOfferingId, q.classId, q.section);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

facultyRouter.get('/attendance/session', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const q = z.object({
      courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i),
      classId: z.string().trim().min(1).max(80),
      section: z.string().trim().max(16).default('A'),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).parse(req.query);
    const data = await getAttendanceSession(actor, manifest, q.courseOfferingId, q.classId, q.section, q.date);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

facultyRouter.post('/attendance/session', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const input = z.object({
      courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i),
      classId: z.string().trim().min(1).max(80),
      section: z.string().trim().max(16).default('A'),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      topic: z.string().trim().max(160).optional(),
      entries: z.array(z.object({
        studentId: z.string().trim().min(1).max(80),
        status: z.enum(['present', 'absent', 'late']),
      }).strict()).min(1).max(250),
    }).strict().parse(req.body ?? {});
    const data = await saveAttendanceSession(actor, manifest, input);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

// Internal Marks & Automatic Attendance Marks
facultyRouter.get('/marks', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const q = z.object({
      courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i),
      classId: z.string().trim().min(1).max(80),
      section: z.string().trim().max(16).default('A'),
    }).parse(req.query);
    const data = await getCourseMarksSheet(actor, manifest, q.courseOfferingId, q.classId, q.section);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

facultyRouter.put('/marks/config', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const input = z.object({
      courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i),
      classId: z.string().trim().min(1).max(80),
      section: z.string().trim().max(16).default('A'),
      assignmentMax: z.coerce.number().min(0).max(200),
      sessional1Max: z.coerce.number().min(0).max(200),
      sessional2Max: z.coerce.number().min(0).max(200),
      pptMax: z.coerce.number().min(0).max(200),
      attendanceMax: z.coerce.number().min(0).max(100),
    }).strict().parse(req.body ?? {});
    const data = await saveCourseMarksConfig(actor, manifest, input);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

facultyRouter.put('/marks/entries', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    const input = z.object({
      courseOfferingId: z.string().regex(/^[a-f\d]{24}$/i),
      classId: z.string().trim().min(1).max(80),
      section: z.string().trim().max(16).default('A'),
      entries: z.array(z.object({
        studentId: z.string().trim().min(1).max(80),
        assignmentMarks: z.coerce.number().min(0).max(200),
        sessional1Marks: z.coerce.number().min(0).max(200),
        sessional2Marks: z.coerce.number().min(0).max(200),
        pptMarks: z.coerce.number().min(0).max(200),
      }).strict()).min(1).max(250),
    }).strict().parse(req.body ?? {});
    const data = await saveStudentMarksEntries(actor, manifest, input);
    res.json({ data });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});
