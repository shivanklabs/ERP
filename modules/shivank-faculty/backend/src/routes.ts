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
import { requireFacultyContext, FacultyServiceError } from './facultyService.js';
import { actorFrom } from '../../../../shared/auth/backend/sessionAuth.js';
import mongoose from 'mongoose';
import { AdmissionInquiry } from '../../../shivank-admin/database/models/AdmissionInquiry.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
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

/**
 * Purpose: List public admission inquiries and counts for the Faculty Portal Counselling Department desk.
 * Inputs: Authenticated Faculty Portal GET request with optional status and search query.
 * Outputs: JSON envelope with summary counts and applicant inquiry items.
 * Side Effects: Reads AdmissionInquiry collection.
 */
facultyRouter.get('/counselling/inquiries', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!manifest.capabilities.counselling?.read) {
      res.status(403).json({ error: 'You do not have permission to view Counselling inquiries.' });
      return;
    }
    const q = z
      .object({
        status: z.enum(['all', 'new', 'contacted', 'resolved']).default('all'),
        q: z.string().trim().max(80).default(''),
      })
      .parse(req.query);

    const filter: Record<string, unknown> = { deletedAt: null };
    if (q.status !== 'all') filter.status = q.status;
    if (q.q) {
      const regex = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: regex }, { phone: regex }, { referenceCode: regex }, { programme: regex }, { cityState: regex }];
    }

    const [items, totalCount, newCount, contactedCount, resolvedCount] = await Promise.all([
      AdmissionInquiry.find(filter).sort({ createdAt: -1 }).limit(100).lean(),
      AdmissionInquiry.countDocuments({ deletedAt: null }),
      AdmissionInquiry.countDocuments({ deletedAt: null, status: 'new' }),
      AdmissionInquiry.countDocuments({ deletedAt: null, status: 'contacted' }),
      AdmissionInquiry.countDocuments({ deletedAt: null, status: 'resolved' }),
    ]);

    res.json({
      data: {
        summary: { total: totalCount, newCount, contactedCount, resolvedCount },
        items: items.map((item) => ({
          id: String(item._id),
          referenceCode: item.referenceCode ?? '',
          name: item.name,
          phone: item.phone,
          email: item.email ?? '',
          programme: item.programme,
          fatherOrGuardianName: item.fatherOrGuardianName ?? '',
          dateOfBirth: item.dateOfBirth ?? '',
          gender: item.gender ?? '',
          category: item.category ?? '',
          lastQualification: item.lastQualification ?? '',
          boardOrUniversity: item.boardOrUniversity ?? '',
          percentageOrCgpa: item.percentageOrCgpa ?? '',
          passingYear: item.passingYear ?? '',
          cityState: item.cityState ?? '',
          preferredMode: item.preferredMode ?? 'Phone Call',
          applicantQuery: item.applicantQuery ?? '',
          status: item.status,
          counsellorName: item.counsellorName ?? '',
          counsellorResponse: item.counsellorResponse ?? '',
          followUpDate: item.followUpDate ?? '',
          respondedAt: item.respondedAt ? item.respondedAt.toISOString() : null,
          createdAt: item.createdAt.toISOString(),
        })),
      },
    });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});

/**
 * Purpose: Save Counselling Department status, follow-up date, and response from the Faculty Portal.
 * Inputs: Inquiry ObjectId param and { status, counsellorName, counsellorResponse, followUpDate }.
 * Outputs: JSON envelope with updated inquiry response fields.
 * Side Effects: Updates AdmissionInquiry and writes COUNSELLING_INQUIRY_RESPONDED to AuditLog.
 */
facultyRouter.patch('/counselling/inquiries/:id', async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { manifest } = await requireFacultyContext(actor);
    if (!manifest.capabilities.counselling?.write) {
      res.status(403).json({ error: 'You do not have permission to respond to Counselling inquiries.' });
      return;
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      res.status(400).json({ error: 'Invalid inquiry ID.' });
      return;
    }
    const input = z
      .object({
        status: z.enum(['new', 'contacted', 'resolved']),
        counsellorName: z.string().trim().max(120).optional().default(''),
        counsellorResponse: z.string().trim().max(800).optional().default(''),
        followUpDate: z.string().trim().max(20).optional().default(''),
      })
      .strict()
      .parse(req.body ?? {});

    const record = await AdmissionInquiry.findOne({ _id: req.params.id, deletedAt: null });
    if (!record) {
      res.status(404).json({ error: 'Admission inquiry not found.' });
      return;
    }
    record.status = input.status;
    record.counsellorName = input.counsellorName || actor.displayName;
    record.counsellorResponse = input.counsellorResponse;
    record.followUpDate = input.followUpDate;
    if (input.counsellorResponse) record.respondedAt = new Date();
    record.statusUpdatedBy = new mongoose.Types.ObjectId(actor.id);
    record.statusUpdatedAt = new Date();
    await record.save();

    await AuditLog.create({
      action: 'COUNSELLING_INQUIRY_RESPONDED',
      actorId: actor.id,
      actorLabel: actor.loginId,
      targetId: String(record._id),
      targetLabel: record.referenceCode || record.name,
      summary: `Counselling response updated for ${record.name} (${record.status}).`,
      metadata: { status: record.status },
    });

    res.json({
      data: {
        id: String(record._id),
        status: record.status,
        counsellorName: record.counsellorName,
        counsellorResponse: record.counsellorResponse,
        followUpDate: record.followUpDate,
      },
    });
  } catch (error) {
    if (error instanceof FacultyServiceError) { res.status(error.statusCode).json({ error: error.message }); return; }
    next(error);
  }
});
