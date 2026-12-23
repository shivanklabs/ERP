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
facultyRouter.get('/courses', coursesHandler);
facultyRouter.get('/timetable', timetableHandler);
facultyRouter.get('/students', studentsHandler);
facultyRouter.get('/attendance', attendanceHandler);
facultyRouter.post('/attendance/mark', markAttendanceHandler);
facultyRouter.get('/assignments', listAssignmentsHandler);
facultyRouter.post('/assignments', createAssignmentHandler);
facultyRouter.get('/announcements', listAnnouncementsHandler);
facultyRouter.post('/announcements', createAnnouncementHandler);
facultyRouter.get('/gatepasses', listGatepassesHandler);
facultyRouter.patch('/gatepasses/:id', decideGatepassHandler);
facultyRouter.get('/reports/summary', reportsSummaryHandler);
