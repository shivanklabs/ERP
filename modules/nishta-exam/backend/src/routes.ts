import { Router, type NextFunction, type Request, type Response } from 'express';
import { actorFrom, csrfMatches, requireAnyRole, requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import * as coreService from './examCoreService.js';
import { ExamError } from './examHelpers.js';
import * as marksResultService from './examMarksResultService.js';
import {
  computeResultsSchema,
  examCancelSchema,
  examCreateSchema,
  examUpdateSchema,
  facultyAssignmentSchema,
  generateAdmitCardsSchema,
  hodReviewMarksSchema,
  marksBatchSchema,
  notificationCreateSchema,
  objectIdSchema,
  registerStudentsSchema,
  registrationUpdateSchema,
  revaluationCreateSchema,
  revaluationReviewSchema,
  revokeAdmitCardSchema,
  semesterCreateSchema,
  subjectCreateSchema,
  timetableUpsertSchema,
} from './validators.js';

export const examRouter = Router();

const EXAM_ADMIN_ROLES = ['EXAM_ADMIN', 'IT_CELL_ADMIN', 'PRINCIPAL'] as const;
const ADMIN_OR_HOD_ROLES = ['EXAM_ADMIN', 'IT_CELL_ADMIN', 'PRINCIPAL', 'HOD'] as const;
const MARKS_WRITER_ROLES = ['EXAM_ADMIN', 'IT_CELL_ADMIN', 'PRINCIPAL', 'FACULTY', 'CLASS_MENTOR'] as const;

function requirePasswordChanged(_req: Request, res: Response, next: NextFunction) {
  const actor = actorFrom(res);
  if (actor.mustChangePassword) {
    res.status(403).json({ error: 'Change your temporary password before using the Examination Cell Portal.' });
    return;
  }
  next();
}

function requireCsrfOnMutation(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
    next();
    return;
  }
  if (!csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
    return;
  }
  next();
}

examRouter.use(requireAuthenticated);
examRouter.use(requirePasswordChanged);
examRouter.use(requireCsrfOnMutation);

// Context & Dashboard
examRouter.get('/context', async (_req, res, next) => {
  try {
    res.json({ data: await coreService.getExamContext(actorFrom(res)) });
  } catch (error) {
    next(error);
  }
});

examRouter.get('/dashboard', async (_req, res, next) => {
  try {
    res.json({ data: await coreService.getExamDashboard(actorFrom(res)) });
  } catch (error) {
    next(error);
  }
});

// Semesters & Subjects
examRouter.get('/semesters', async (_req, res, next) => {
  try {
    res.json({ data: await coreService.listSemesters() });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/semesters', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const input = semesterCreateSchema.parse(req.body);
    res.status(201).json({ data: await coreService.createSemester(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.get('/subjects', async (req, res, next) => {
  try {
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? objectIdSchema.parse(req.query.departmentId) : undefined;
    const semester = req.query.semester ? Number(req.query.semester) : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ data: await coreService.listSubjects(actorFrom(res), { departmentId, semester, q }) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/subjects', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const input = subjectCreateSchema.parse(req.body);
    res.status(201).json({ data: await coreService.createSubject(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

// Faculty Examiners
examRouter.get('/faculty', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? objectIdSchema.parse(req.query.departmentId) : undefined;
    res.json({ data: await coreService.listFacultyDirectory(actorFrom(res), departmentId) });
  } catch (error) {
    next(error);
  }
});

examRouter.get('/faculty-assignments', async (req, res, next) => {
  try {
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? objectIdSchema.parse(req.query.departmentId) : undefined;
    res.json({ data: await coreService.listFacultyAssignments(actorFrom(res), departmentId) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/faculty-assignments', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const input = facultyAssignmentSchema.parse(req.body);
    res.status(201).json({ data: await coreService.assignFacultySubject(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.delete('/faculty-assignments/:id', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await coreService.removeFacultyAssignment(actorFrom(res), id) });
  } catch (error) {
    next(error);
  }
});

// Examinations
examRouter.get('/examinations', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const examType = typeof req.query.examType === 'string' && req.query.examType ? req.query.examType : undefined;
    const semester = req.query.semester ? Number(req.query.semester) : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ data: await coreService.listExaminations(actorFrom(res), { status, examType, semester, q }) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/examinations', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const input = examCreateSchema.parse(req.body);
    res.status(201).json({ data: await coreService.createExamination(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.patch('/examinations/:id', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = examUpdateSchema.parse(req.body);
    res.json({ data: await coreService.updateExamination(actorFrom(res), id, input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/examinations/:id/cancel', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = examCancelSchema.parse(req.body);
    res.json({ data: await coreService.cancelExamination(actorFrom(res), id, input.cancelReason) });
  } catch (error) {
    next(error);
  }
});

// Student Exam Registrations & Eligibility
examRouter.get('/students/candidates', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? objectIdSchema.parse(req.query.departmentId) : undefined;
    const semester = req.query.semester ? Number(req.query.semester) : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ data: await coreService.listCandidateStudents(actorFrom(res), { departmentId, semester, q }) });
  } catch (error) {
    next(error);
  }
});

examRouter.get('/registrations', async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    const eligibilityStatus = typeof req.query.eligibilityStatus === 'string' && req.query.eligibilityStatus ? req.query.eligibilityStatus : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ data: await coreService.listExamRegistrations(actorFrom(res), { examinationId, eligibilityStatus, q }) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/registrations', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const input = registerStudentsSchema.parse(req.body);
    res.status(201).json({ data: await coreService.registerStudentsForExam(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.patch('/registrations/:id', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = registrationUpdateSchema.parse(req.body);
    res.json({ data: await coreService.updateRegistration(actorFrom(res), id, input) });
  } catch (error) {
    next(error);
  }
});

// Timetables
examRouter.get('/timetables', async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    res.json({ data: await coreService.listTimetables(actorFrom(res), examinationId) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/timetables', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const input = timetableUpsertSchema.parse(req.body);
    res.status(201).json({ data: await coreService.upsertTimetableSlot(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.delete('/timetables/:id', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await coreService.deleteTimetableSlot(actorFrom(res), id) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/timetables/:examinationId/publish', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const examinationId = objectIdSchema.parse(req.params.examinationId);
    res.json({ data: await coreService.publishTimetable(actorFrom(res), examinationId) });
  } catch (error) {
    next(error);
  }
});

// Admit Cards
examRouter.get('/admit-cards', async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    res.json({ data: await coreService.listAdmitCards(actorFrom(res), examinationId) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/admit-cards/generate', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const input = generateAdmitCardsSchema.parse(req.body);
    res.status(201).json({ data: await coreService.generateAdmitCards(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/admit-cards/:id/revoke', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = revokeAdmitCardSchema.parse(req.body);
    res.json({ data: await coreService.revokeAdmitCard(actorFrom(res), id, input.revokeReason) });
  } catch (error) {
    next(error);
  }
});

// Marks & HOD Approval
examRouter.get('/marks', async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    const subjectId = typeof req.query.subjectId === 'string' && req.query.subjectId ? objectIdSchema.parse(req.query.subjectId) : undefined;
    const approvalStatus = typeof req.query.approvalStatus === 'string' && req.query.approvalStatus ? req.query.approvalStatus : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ data: await marksResultService.listMarks(actorFrom(res), { examinationId, subjectId, approvalStatus, q }) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/marks/batch', requireAnyRole(...MARKS_WRITER_ROLES), async (req, res, next) => {
  try {
    const input = marksBatchSchema.parse(req.body);
    res.json({ data: await marksResultService.upsertMarksBatch(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/marks/hod-review', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const input = hodReviewMarksSchema.parse(req.body);
    res.json({ data: await marksResultService.hodReviewMarks(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

// Results
examRouter.get('/results', async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    const semester = req.query.semester ? Number(req.query.semester) : undefined;
    const studentId = typeof req.query.studentId === 'string' && req.query.studentId ? req.query.studentId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ data: await marksResultService.listResults(actorFrom(res), { examinationId, semester, studentId, q }) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/results/compute', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const input = computeResultsSchema.parse(req.body);
    res.json({ data: await marksResultService.computeResultsForExam(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/results/:examinationId/publish', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const examinationId = objectIdSchema.parse(req.params.examinationId);
    res.json({ data: await marksResultService.publishResults(actorFrom(res), examinationId) });
  } catch (error) {
    next(error);
  }
});

// Revaluation & Rechecking
examRouter.get('/revaluations', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    res.json({ data: await marksResultService.listRevaluationRequests(actorFrom(res), { status, examinationId }) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/revaluations', requireAnyRole('STUDENT'), async (req, res, next) => {
  try {
    const input = revaluationCreateSchema.parse(req.body);
    res.status(201).json({ data: await marksResultService.submitRevaluationRequest(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.patch('/revaluations/:id', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = revaluationReviewSchema.parse(req.body);
    res.json({ data: await marksResultService.reviewRevaluationRequest(actorFrom(res), id, input) });
  } catch (error) {
    next(error);
  }
});

// Notifications
examRouter.get('/notifications', async (_req, res, next) => {
  try {
    res.json({ data: await marksResultService.listNotifications(actorFrom(res)) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/notifications', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const input = notificationCreateSchema.parse(req.body);
    res.status(201).json({ data: await marksResultService.createNotification(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.delete('/notifications/:id', requireAnyRole(...EXAM_ADMIN_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await marksResultService.deleteNotification(actorFrom(res), id) });
  } catch (error) {
    next(error);
  }
});

// Analytics & Exports
examRouter.get('/analytics', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? objectIdSchema.parse(req.query.departmentId) : undefined;
    const semester = req.query.semester ? Number(req.query.semester) : undefined;
    res.json({ data: await marksResultService.getExamAnalytics(actorFrom(res), { examinationId, departmentId, semester }) });
  } catch (error) {
    next(error);
  }
});

examRouter.get('/reports/export', requireAnyRole(...ADMIN_OR_HOD_ROLES), async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? objectIdSchema.parse(req.query.departmentId) : undefined;
    const semester = req.query.semester ? Number(req.query.semester) : undefined;
    const format = req.query.format === 'csv' ? 'csv' : 'xls';
    const file = await marksResultService.exportResultsSpreadsheet(actorFrom(res), { examinationId, departmentId, semester, format });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  } catch (error) {
    next(error);
  }
});

examRouter.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof ExamError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  next(error);
});
