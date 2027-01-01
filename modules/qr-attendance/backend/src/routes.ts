import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { actorFrom, csrfMatches, requireAnyRole, requireAuthenticated } from '../../../../shared/auth/backend/sessionAuth.js';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import { FACULTY_PORTAL_ROLES } from '../../../shivank-faculty/shared/contracts.js';
import {
  createCampusBuilding,
  deleteCampusBuilding,
  restoreCampusBuilding,
  getActiveSessionForTeacher,
  getActiveSessionsForStudent,
  getSessionDetailForTeacher,
  getSessionReports,
  getStudentQrHistory,
  getTeacherTodaySchedule,
  getTopDownDrilldown,
  listCampusBuildings,
  lockQrSession,
  manualAddUnscannedStudent,
  markStudentAttendance,
  overrideAttendanceRecord,
  QrAttendanceError,
  startQrSession,
  submitQrSession,
  updateCampusBuilding,
  updateSessionControls,
} from './attendanceService.js';

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid resource ID.');
const gpsSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(50_000),
}).strict();

const buildingCreateSchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(2).max(120),
  departmentId: objectIdSchema.nullable().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  defaultRadiusMeters: z.coerce.number().int().min(10).max(500).optional(),
  roomPrefixes: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
}).strict();

const buildingUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  departmentId: objectIdSchema.nullable().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  defaultRadiusMeters: z.coerce.number().int().min(10).max(500).optional(),
  roomPrefixes: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
  status: z.enum(['active', 'inactive']).optional(),
}).strict();

const startSessionSchema = z.object({
  courseOfferingId: objectIdSchema,
  classId: z.string().trim().min(1).max(80),
  section: z.string().trim().min(1).max(16).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  topic: z.string().trim().max(160).optional(),
  scanMode: z.enum(['SINGLE_SCAN', 'DUAL_SCAN']).optional(),
  strictTwoFrame: z.boolean().optional(),
  pinEnabled: z.boolean().optional(),
  buildingId: objectIdSchema.optional(),
  radiusMeters: z.coerce.number().int().min(10).max(500).optional(),
  gps: gpsSchema.nullable().optional(),
}).strict();

const controlsSchema = z.object({
  strictTwoFrame: z.boolean().optional(),
  pinEnabled: z.boolean().optional(),
  phase: z.enum(['CHECK_IN', 'CHECK_OUT']).optional(),
}).strict();

const markSchema = z.object({
  sessionId: objectIdSchema.optional(),
  token: z.string().trim().min(10).max(120).optional(),
  pin: z.string().trim().regex(/^\d{6}$/).optional(),
  twoFrameVerified: z.boolean().optional(),
  deviceHash: z.string().trim().min(16).max(128),
  gps: gpsSchema.nullable().optional(),
}).strict().refine((v) => Boolean(v.token || (v.sessionId && v.pin)), {
  message: 'Provide either a QR token or a sessionId with 6-digit PIN.',
});

const overrideSchema = z.object({
  action: z.enum(['VERIFY_SPOT_CHECK', 'FLAG_PROXY', 'MARK_PRESENT', 'MARK_ABSENT']),
  reason: z.string().trim().min(2).max(300),
}).strict();

const manualAddSchema = z.object({
  studentId: z.string().trim().min(2).max(80),
  reason: z.string().trim().min(2).max(300),
}).strict();

function handleRouteError(error: unknown, res: Response, next: NextFunction): void {
  if (error instanceof QrAttendanceError) {
    res.status(error.statusCode).json({ error: error.message });
    return;
  }
  next(error);
}

/**
 * Purpose: Enforce CSRF validation on all state-changing QR attendance requests.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: Calls next() or responds 403.
 * Side Effects: None.
 */
function requireQrCsrf(req: Request, res: Response, next: NextFunction): void {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' });
    return;
  }
  next();
}

/**
 * Purpose: Attach exact server epoch ms header on every /api/attendance/* response for zero-overhead teacher clock-skew compensation.
 * Inputs: Express Request, Response, NextFunction.
 * Outputs: None.
 * Side Effects: Sets X-Server-Time-Ms response header.
 */
function attachServerTimeHeader(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Server-Time-Ms', String(Date.now()));
  next();
}

/**
 * Purpose: Create the /api/attendance Express router with an injected rate limiter for POST /mark.
 * Inputs: markRateLimiter Express RequestHandler from apps/api.
 * Outputs: Configured Express Router.
 * Side Effects: Registers routes enforcing session auth, CSRF validation, and role checks.
 */
export function createQrAttendanceRouter(markRateLimiter: RequestHandler): Router {
  const qrAttendanceRouter = Router();
  qrAttendanceRouter.use(attachServerTimeHeader, requireAuthenticated, requireQrCsrf);

// Campus Buildings (GPS fallback)
qrAttendanceRouter.get('/buildings', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const includeInactive = req.query.includeInactive === 'true';
    const items = await listCampusBuildings(includeInactive);
    res.setHeader('Cache-Control', 'private, max-age=30');
    res.json({ data: { items } });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.post('/buildings', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    const input = buildingCreateSchema.parse(req.body ?? {});
    const data = await createCampusBuilding(actorFrom(res), input);
    res.status(201).json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.patch('/buildings/:id', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = buildingUpdateSchema.parse(req.body ?? {});
    const data = await updateCampusBuilding(actorFrom(res), id, input);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.delete('/buildings/:id', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    await deleteCampusBuilding(actorFrom(res), id);
    res.json({ data: { deleted: true, id } });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.post('/buildings/:id/restore', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const data = await restoreCampusBuilding(actorFrom(res), id);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

// Teacher live timetable (auto-synced with TimetableSlot)
qrAttendanceRouter.get('/teacher/schedule', requireAnyRole(...FACULTY_PORTAL_ROLES), async (_req, res, next) => {
  try {
    const data = await getTeacherTodaySchedule(actorFrom(res));
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

// Teacher / Admin QR Sessions
qrAttendanceRouter.post('/sessions/start', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const input = startSessionSchema.parse(req.body ?? {});
    const data = await startQrSession(actorFrom(res), input);
    res.status(201).json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.get('/sessions/active', requireAnyRole(...FACULTY_PORTAL_ROLES), async (_req, res, next) => {
  try {
    const data = await getActiveSessionForTeacher(actorFrom(res));
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.get('/sessions/:id', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const data = await getSessionDetailForTeacher(actorFrom(res), id);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.patch('/sessions/:id/controls', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = controlsSchema.parse(req.body ?? {});
    const data = await updateSessionControls(actorFrom(res), id, input);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.post('/sessions/:id/lock', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const data = await lockQrSession(actorFrom(res), id);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.patch('/records/:id/override', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = overrideSchema.parse(req.body ?? {});
    const data = await overrideAttendanceRecord(actorFrom(res), id, input);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.post('/sessions/:id/manual-override', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const input = manualAddSchema.parse(req.body ?? {});
    const data = await manualAddUnscannedStudent(actorFrom(res), id, input);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.post('/sessions/:id/submit', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const id = objectIdSchema.parse(req.params.id);
    const data = await submitQrSession(actorFrom(res), id);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.get('/reports/sessions', requireAnyRole(...FACULTY_PORTAL_ROLES), async (req, res, next) => {
  try {
    const limitRaw = req.query.limit ? Number(req.query.limit) : 30;
    const data = await getSessionReports(actorFrom(res), Number.isFinite(limitRaw) ? limitRaw : 30);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.get('/reports/drilldown', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'), async (req, res, next) => {
  try {
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId.trim() ? req.query.departmentId.trim() : undefined;
    const courseOfferingId = typeof req.query.courseOfferingId === 'string' && req.query.courseOfferingId.trim() ? req.query.courseOfferingId.trim() : undefined;
    const sessionId = typeof req.query.sessionId === 'string' && req.query.sessionId.trim() ? req.query.sessionId.trim() : undefined;
    const data = await getTopDownDrilldown(actorFrom(res), { departmentId, courseOfferingId, sessionId });
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

// Student Endpoints
async function resolveStudentForMark(res: Response) {
  const actor = actorFrom(res);
  const studentId = actor.studentId?.trim().toUpperCase();
  if (!studentId) {
    throw new QrAttendanceError(403, 'Your account is not linked to a student profile.');
  }
  const profile = await StudentProfile.findOne({ studentId, status: 'active', deletedAt: null })
    .select('studentId rollNumber fullName classId')
    .lean();
  if (!profile) throw new QrAttendanceError(404, 'Active student profile not found.');
  return { actor, profile };
}

qrAttendanceRouter.get('/student/active', requireAnyRole('STUDENT', 'IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const requestedStudentId = typeof req.query.studentId === 'string' ? req.query.studentId.trim().toUpperCase() : '';
    const isAdminOnly = actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN') && !actor.assignments.some((a) => a.role === 'STUDENT');
    const targetId = isAdminOnly ? requestedStudentId : actor.studentId?.trim().toUpperCase();
    if (!targetId) {
      res.json({ data: { items: [] } });
      return;
    }
    const profile = await StudentProfile.findOne({ studentId: targetId, deletedAt: null })
      .select('studentId classId')
      .lean();
    if (!profile) {
      res.json({ data: { items: [] } });
      return;
    }
    const items = await getActiveSessionsForStudent(profile);
    res.json({ data: { items } });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.post('/mark', requireAnyRole('STUDENT'), markRateLimiter, async (req, res, next) => {
  try {
    const input = markSchema.parse(req.body ?? {});
    const { actor, profile } = await resolveStudentForMark(res);
    const data = await markStudentAttendance(actor, profile, input);
    res.json({ data });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

qrAttendanceRouter.get('/student/history', requireAnyRole('STUDENT', 'IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const requestedStudentId = typeof req.query.studentId === 'string' ? req.query.studentId.trim().toUpperCase() : '';
    const isAdminOnly = actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN') && !actor.assignments.some((a) => a.role === 'STUDENT');
    const targetId = isAdminOnly ? requestedStudentId : actor.studentId?.trim().toUpperCase();
    if (!targetId) {
      res.json({ data: { items: [] } });
      return;
    }
    const items = await getStudentQrHistory(targetId);
    res.json({ data: { items } });
  } catch (error) {
    handleRouteError(error, res, next);
  }
});

  return qrAttendanceRouter;
}
