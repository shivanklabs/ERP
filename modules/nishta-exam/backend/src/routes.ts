import { Router, type NextFunction, type Request, type Response } from 'express';
import { actorFrom, csrfMatches, requireAuthenticated, requireStepUpAuth } from '../../../../shared/auth/backend/sessionAuth.js';
import * as coreService from './examCoreService.js';
import { ExamError } from './examHelpers.js';
import { z } from 'zod';
import {
  announceExpectedResultDate,
  buildDatesheetDraft,
  deleteDraftSeatingPlan,
  generateSeatingPlanDraft,
  publishDatesheetCircular,
  publishSeatingPlan,
  restoreSeatingPlan,
} from './examNoticeGenerators.js';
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

examRouter.post('/semesters', async (req, res, next) => {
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

examRouter.post('/subjects', async (req, res, next) => {
  try {
    const input = subjectCreateSchema.parse(req.body);
    res.status(201).json({ data: await coreService.createSubject(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

// Faculty Examiners
examRouter.get('/faculty', async (req, res, next) => {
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

examRouter.post('/faculty-assignments', async (req, res, next) => {
  try {
    const input = facultyAssignmentSchema.parse(req.body);
    res.status(201).json({ data: await coreService.assignFacultySubject(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.delete('/faculty-assignments/:id', async (req, res, next) => {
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

examRouter.post('/examinations', async (req, res, next) => {
  try {
    const input = examCreateSchema.parse(req.body);
    res.status(201).json({ data: await coreService.createExamination(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.patch('/examinations/:id', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = examUpdateSchema.parse(req.body);
    res.json({ data: await coreService.updateExamination(actorFrom(res), id, input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/examinations/:id/cancel', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = examCancelSchema.parse(req.body);
    res.json({ data: await coreService.cancelExamination(actorFrom(res), id, input.cancelReason) });
  } catch (error) {
    next(error);
  }
});

examRouter.delete('/examinations/:id', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await coreService.deleteDraftExamination(actorFrom(res), id) });
  } catch (error) { next(error); }
});

examRouter.post('/examinations/:id/restore', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await coreService.restoreDraftExamination(actorFrom(res), id) });
  } catch (error) { next(error); }
});

// Student Exam Registrations & Eligibility
examRouter.get('/students/candidates', async (req, res, next) => {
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

examRouter.post('/registrations', async (req, res, next) => {
  try {
    const input = registerStudentsSchema.parse(req.body);
    res.status(201).json({ data: await coreService.registerStudentsForExam(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.patch('/registrations/:id', async (req, res, next) => {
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

examRouter.post('/timetables', async (req, res, next) => {
  try {
    const input = timetableUpsertSchema.parse(req.body);
    res.status(201).json({ data: await coreService.upsertTimetableSlot(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.delete('/timetables/:id', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await coreService.deleteTimetableSlot(actorFrom(res), id) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/timetables/:id/restore', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await coreService.restoreTimetableSlot(actorFrom(res), id) });
  } catch (error) { next(error); }
});

examRouter.post('/timetables/:examinationId/publish', async (req, res, next) => {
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

examRouter.post('/admit-cards/generate', async (req, res, next) => {
  try {
    const input = generateAdmitCardsSchema.parse(req.body);
    res.status(201).json({ data: await coreService.generateAdmitCards(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/admit-cards/:id/revoke', async (req, res, next) => {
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

examRouter.post('/marks/batch', async (req, res, next) => {
  try {
    const input = marksBatchSchema.parse(req.body);
    res.json({ data: await marksResultService.upsertMarksBatch(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/marks/hod-review', async (req, res, next) => {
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

examRouter.post('/results/compute', async (req, res, next) => {
  try {
    const input = computeResultsSchema.parse(req.body);
    res.json({ data: await marksResultService.computeResultsForExam(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/results/:examinationId/publish', requireStepUpAuth, async (req, res, next) => {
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

examRouter.post('/revaluations', async (req, res, next) => {
  try {
    const input = revaluationCreateSchema.parse(req.body);
    res.status(201).json({ data: await marksResultService.submitRevaluationRequest(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.patch('/revaluations/:id', async (req, res, next) => {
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

examRouter.post('/notifications', async (req, res, next) => {
  try {
    const input = notificationCreateSchema.parse(req.body);
    res.status(201).json({ data: await marksResultService.createNotification(actorFrom(res), input) });
  } catch (error) {
    next(error);
  }
});

examRouter.delete('/notifications/:id', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await marksResultService.deleteNotification(actorFrom(res), id) });
  } catch (error) {
    next(error);
  }
});

examRouter.post('/notifications/:id/restore', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await marksResultService.restoreNotification(actorFrom(res), id) });
  } catch (error) { next(error); }
});

// Analytics & Exports
examRouter.get('/analytics', async (req, res, next) => {
  try {
    const examinationId = typeof req.query.examinationId === 'string' && req.query.examinationId ? objectIdSchema.parse(req.query.examinationId) : undefined;
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId ? objectIdSchema.parse(req.query.departmentId) : undefined;
    const semester = req.query.semester ? Number(req.query.semester) : undefined;
    res.json({ data: await marksResultService.getExamAnalytics(actorFrom(res), { examinationId, departmentId, semester }) });
  } catch (error) {
    next(error);
  }
});

examRouter.get('/reports/export', async (req, res, next) => {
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

// Phase 2 Exam Cell Generators: Expected Result Date, 1-Click Datesheet & Bench-Wise Seating Plans
const seatingRoomInputSchema = z.object({
  roomNumber: z.string().trim().min(1).max(40),
  rows: z.coerce.number().int().min(1).max(40),
  cols: z.coerce.number().int().min(1).max(30),
  seatsPerBench: z.coerce.number().int().min(1).max(4).default(2),
}).strict();

examRouter.post('/examinations/:examinationId/announce-result-date', async (req, res, next) => {
  try {
    const examinationId = objectIdSchema.parse(req.params.examinationId);
    const body = z.object({
      expectedResultDate: z.string().min(4).max(40),
      note: z.string().trim().max(400).optional(),
      publishNotice: z.boolean().optional().default(true),
    }).strict().parse(req.body ?? {});
    res.json({ data: await announceExpectedResultDate(actorFrom(res), examinationId, body) });
  } catch (error) { next(error); }
});

examRouter.get('/examinations/:examinationId/datesheet-draft', async (req, res, next) => {
  try {
    const examinationId = objectIdSchema.parse(req.params.examinationId);
    res.json({ data: await buildDatesheetDraft(actorFrom(res), examinationId) });
  } catch (error) { next(error); }
});

examRouter.post('/examinations/:examinationId/publish-datesheet', async (req, res, next) => {
  try {
    const examinationId = objectIdSchema.parse(req.params.examinationId);
    const body = z.object({ editedBody: z.string().trim().max(4000).optional() }).strict().parse(req.body ?? {});
    res.status(201).json({ data: await publishDatesheetCircular(actorFrom(res), examinationId, body.editedBody) });
  } catch (error) { next(error); }
});

examRouter.post('/seating-plans/generate', async (req, res, next) => {
  try {
    const body = z.object({
      examinationId: objectIdSchema,
      timetableSlotId: objectIdSchema.optional(),
      examDate: z.string().min(4).max(40),
      shift: z.enum(['MORNING', 'AFTERNOON', 'EVENING']).optional().default('MORNING'),
      interleaveBySubject: z.boolean().optional().default(true),
      rooms: z.array(seatingRoomInputSchema).min(1).max(50),
    }).strict().parse(req.body ?? {});
    res.status(201).json({ data: await generateSeatingPlanDraft(actorFrom(res), body) });
  } catch (error) { next(error); }
});

examRouter.post('/seating-plans/:id/publish', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await publishSeatingPlan(actorFrom(res), id) });
  } catch (error) { next(error); }
});

examRouter.delete('/seating-plans/:id', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await deleteDraftSeatingPlan(actorFrom(res), id) });
  } catch (error) { next(error); }
});

examRouter.post('/seating-plans/:id/restore', async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    res.json({ data: await restoreSeatingPlan(actorFrom(res), id) });
  } catch (error) { next(error); }
});

examRouter.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof ExamError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  next(error);
});
