import { randomBytes, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, deleteUserSessions, requireAnyRole, requireAuthenticated, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AdminSetting } from '../../database/models/AdminSetting.js';
import { academicAdminRouter } from './academicAdminRoutes.js';
import { websiteAdminRouter } from './websiteAdminRoutes.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { USER_ROLES, User, type UserRole } from '../../database/models/User.js';
import { AttendanceRecord } from '../../../dev-student/database/models/AttendanceRecord.js';
import { CourseOffering } from '../../../dev-student/database/models/CourseOffering.js';
import { GatepassRequest } from '../../../dev-student/database/models/GatepassRequest.js';
import { StudentAnnouncement } from '../../../dev-student/database/models/StudentAnnouncement.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import { loadFacultyAccessPolicy, saveFacultyAccessPolicy } from '../../../shivank-faculty/backend/src/facultyService.js';
import { ROLE_HIERARCHY_RANK } from '../../../shivank-faculty/shared/contracts.js';
import { GuardianStudentLink } from '../../../shivank-parent/database/models/GuardianStudentLink.js';
import { ParentNotification } from '../../../shivank-parent/database/models/ParentNotification.js';
import {
  adminRequestHasValidCsrf,
  buildDefaultAcademicWindow,
  canAccessStudentScope,
  canManageTarget as canManageAssignments,
  canPublishAnnouncementScope,
  studentDetailsAllowedForRole,
  studentIdAllowedForRole,
} from './securityPolicy.js';

export const adminRouter = Router();

/**
 * Purpose: Generate a 6-character alphanumeric password for newly created or reset user accounts.
 * Inputs: None.
 * Outputs: 6-character password string.
 * Side Effects: None.
 */
function generateSixCharPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let result = '';
  for (let i = 0; i < 6; i += 1) {
    result += alphabet[randomInt(alphabet.length)];
  }
  return result;
}
const adminRoles = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'];
const defaults: Record<string, string[]> = {
  IT_CELL_ADMIN: ['PRINCIPAL', 'DEAN', 'HOD', 'EXAM_ADMIN', 'FACULTY', 'CLASS_MENTOR', 'STUDENT', 'PARENT', 'STAFF'],
  PRINCIPAL: ['DEAN', 'HOD', 'EXAM_ADMIN', 'FACULTY', 'CLASS_MENTOR', 'STAFF'],
  DEAN: ['HOD', 'FACULTY', 'CLASS_MENTOR', 'STAFF'],
  HOD: ['FACULTY', 'CLASS_MENTOR', 'STAFF'],
  CLASS_MENTOR: ['STUDENT'],
};
const idSchema = z.string().regex(/^[a-f\d]{24}$/i);
const studentProfileDetailsSchema = z.object({
  rollNumber: z.string().trim().min(1).max(60).optional(),
  program: z.string().trim().min(1).max(80).optional(),
  semester: z.coerce.number().int().min(1).max(12).optional(),
  academicYear: z.string().trim().min(4).max(32).optional(),
  admissionBatch: z.string().trim().min(2).max(32).optional(),
  mentorName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  alternateEmail: z.string().trim().email().max(254).optional(),
  guardianContactName: z.string().trim().max(120).optional(),
  guardianPhone: z.string().trim().max(30).optional(),
  currentAddress: z.string().trim().max(300).optional(),
  status: z.enum(['active', 'inactive', 'graduated']).optional(),
});
const studentProfileUpsertSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  rollNumber: z.string().trim().min(1).max(60),
  departmentId: idSchema,
  classId: z.string().trim().min(1).max(80),
  program: z.string().trim().min(1).max(80).default('B.Tech'),
  semester: z.coerce.number().int().min(1).max(12),
  academicYear: z.string().trim().min(4).max(32),
  admissionBatch: z.string().trim().min(2).max(32),
  mentorName: z.string().trim().max(120).optional().default(''),
  collegeEmail: z.string().trim().email().max(254).optional().or(z.literal('')).default(''),
  phone: z.string().trim().max(30).optional().default(''),
  alternateEmail: z.string().trim().email().max(254).optional().or(z.literal('')).default(''),
  guardianContactName: z.string().trim().max(120).optional().default(''),
  guardianPhone: z.string().trim().max(30).optional().default(''),
  currentAddress: z.string().trim().max(300).optional().default(''),
  status: z.enum(['active', 'inactive', 'graduated']).default('active'),
});
const studentIdParamSchema = z.string().trim().min(1).max(80);
const userSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).optional(),
  role: z.enum(USER_ROLES),
  departmentId: idSchema.optional(),
  classId: z.string().trim().min(1).max(80).optional(),
  studentId: z.string().trim().min(1).max(80).optional(),
  studentDetails: studentProfileDetailsSchema.optional(),
});
const paginationSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), page: z.coerce.number().int().min(1).max(10000).default(1) });
const departmentSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/), name: z.string().trim().min(2).max(100), description: z.string().trim().max(400).optional() });
const departmentPatchSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/).optional(), name: z.string().trim().min(2).max(100).optional(), description: z.string().trim().max(400).optional(), status: z.enum(['active', 'inactive']).optional() }).refine((body) => Object.keys(body).length > 0);
const roleRuleSchema = z.object({ actorRole: z.enum(USER_ROLES), assignableRoles: z.array(z.enum(USER_ROLES)).max(USER_ROLES.length) });
const delegationSchema = z.object({ delegationRules: z.array(roleRuleSchema) });
const gatepassDecisionSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  remarks: z.string().trim().max(300).optional().default(''),
}).strict();
const adminNoticePublishSchema = z.object({
  targetChannel: z.enum(['students', 'parents', 'both']).default('both'),
  audienceScope: z.enum(['all', 'department', 'class']).default('all'),
  departmentId: idSchema.optional(),
  classId: z.string().trim().toUpperCase().max(80).optional(),
  category: z.enum(['academic', 'exam', 'campus', 'general']).default('general'),
  tone: z.enum(['info', 'warning']).default('info'),
  title: z.string().trim().min(4).max(160),
  message: z.string().trim().min(8).max(800),
}).strict();

adminRouter.use(requireAuthenticated);
adminRouter.use((req, res, next) => {
  if (!adminRequestHasValidCsrf(req.method, req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' }); return;
  }
  next();
});
adminRouter.use('/website', websiteAdminRouter);
adminRouter.use(academicAdminRouter);

function inRole(actor: Actor, ...roles: string[]) { return actor.assignments.some((entry) => roles.includes(entry.role)); }
function departmentScopes(actor: Actor) { return actor.assignments.filter((entry) => ['DEAN', 'HOD'].includes(entry.role) && entry.departmentId).map((entry) => entry.departmentId!); }
function escapeRegex(input: string) { return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function visibleUserQuery(actor: Actor): Record<string, unknown> {
  if (inRole(actor, 'IT_CELL_ADMIN')) return {};
  if (inRole(actor, 'PRINCIPAL')) return { $nor: [{ 'assignments.role': 'IT_CELL_ADMIN' }] };
  const scopes = departmentScopes(actor);
  if (scopes.length) return { assignments: { $elemMatch: { departmentId: { $in: scopes } } } };
  const classes = actor.assignments.filter((entry) => entry.role === 'CLASS_MENTOR' && entry.classId);
  if (classes.length) return { assignments: { $elemMatch: { role: 'STUDENT', classId: { $in: classes.map((entry) => entry.classId) } } } };
  return { _id: null };
}
async function canManageTarget(actor: Actor, targetAssignments: Array<{ role: string; departmentId?: unknown; classId?: string | null }>) {
  const rules = await delegationRules();
  return canManageAssignments(actor, targetAssignments.map((entry) => ({ ...entry, departmentId: entry.departmentId ? String(entry.departmentId) : undefined })), rules);
}
async function delegationRules(): Promise<Record<string, string[]>> {
  const saved = await AdminSetting.findOne({ key: 'role-delegation' }).lean();
  if (!saved || !Array.isArray((saved.value as { delegationRules?: unknown[] }).delegationRules)) return defaults;
  const rules = (saved.value as { delegationRules: Array<{ actorRole: string; assignableRoles: string[] }> }).delegationRules;
  return Object.fromEntries(Object.entries(defaults).map(([actorRole, maximum]) => {
    const configured = rules.find((rule) => rule.actorRole === actorRole)?.assignableRoles;
    return [actorRole, configured ? configured.filter((role) => maximum.includes(role)) : maximum];
  }));
}
async function mayAssign(actor: Actor, role: UserRole, departmentId?: string, classId?: string) {
  const rules = await delegationRules();
  const grantor = actor.assignments.find((assignment) => rules[assignment.role]?.includes(role));
  if (!grantor) return false;
  if (grantor.role === 'CLASS_MENTOR') return role === 'STUDENT' && !!grantor.classId && grantor.classId === classId;
  if (['DEAN', 'HOD'].includes(grantor.role)) return !!departmentId && grantor.departmentId === departmentId;
  if (role === 'CLASS_MENTOR' && !classId) return false;
  if (['DEAN', 'HOD', 'FACULTY'].includes(role) && !departmentId) return false;
  return true;
}
async function audit(actor: Actor, action: string, summary: string, targetId?: string, targetLabel?: string, metadata: Record<string, unknown> = {}) {
  await AuditLog.create({ action, actorId: actor.id, actorLabel: actor.loginId, targetId, targetLabel, summary, metadata });
}
async function uniqueLoginId(role: UserRole) {
  const prefix: Record<UserRole, string> = { IT_CELL_ADMIN: 'IT', PRINCIPAL: 'PRI', DEAN: 'DEA', HOD: 'HOD', EXAM_ADMIN: 'EXA', FACULTY: 'FAC', CLASS_MENTOR: 'MEN', STUDENT: 'STU', PARENT: 'PAR', STAFF: 'STF' };
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = `${prefix[role]}-${randomBytes(4).toString('hex').toUpperCase()}`;
    if (!(await User.exists({ loginId: candidate }))) return candidate;
  }
  throw new Error('Could not allocate a unique login ID.');
}
/**
 * Purpose: Build a MongoDB filter that preserves department scope constraints when querying a specific department ID.
 * Inputs: Authenticated actor, target department ID string, and optional additional filter fields.
 * Outputs: MongoDB query filter object combining scope and target ID with $and.
 * Side Effects: None.
 */
function scopedDepartmentFilter(actor: Actor, id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { $and: [scopedDepartments(actor), { _id: id, ...extra }] };
}
function scopedDepartments(actor: Actor): Record<string, unknown> {
  if (inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')) return { deletedAt: null };
  const scopes = departmentScopes(actor);
  return scopes.length ? { _id: { $in: scopes }, deletedAt: null } : { _id: null };
}

adminRouter.get('/dashboard', requireAnyRole(...adminRoles), async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const collegeWide = inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    const scopes = departmentScopes(actor);
    const facultyFilter: Record<string, unknown> = { 'assignments.role': 'FACULTY', status: 'active', deletedAt: null };
    const studentFilter: Record<string, unknown> = { 'assignments.role': 'STUDENT', status: 'active', deletedAt: null };
    const departmentFilter: Record<string, unknown> = { status: 'active', deletedAt: null };
    if (!collegeWide) {
      facultyFilter.assignments = { $elemMatch: { role: 'FACULTY', departmentId: { $in: scopes } } };
      studentFilter.assignments = { $elemMatch: { role: 'STUDENT', departmentId: { $in: scopes } } };
      departmentFilter._id = { $in: scopes };
    }
    const [students, faculty, departments, recentActivity] = await Promise.all([
      User.countDocuments(studentFilter),
      User.countDocuments(facultyFilter),
      Department.countDocuments(departmentFilter),
      AuditLog.find(collegeWide ? {} : { actorId: actor.id }).sort({ createdAt: -1 }).limit(8).lean(),
    ]);
    const unavailable = 'The owning portal has not connected its data API yet.';
    res.json({ data: {
      students: { value: students, note: 'Active student accounts; this is not the official enrollment total.' },
      faculty: { value: faculty, note: 'Active faculty accounts' },
      departments: { value: departments, note: 'Active departments' },
      courses: { value: null, note: 'Academic course catalog is not connected.' },
      feeCollection: { value: null, note: 'Finance portal data is not connected.' },
      pendingFees: { value: null, note: unavailable },
      attendance: { value: null, note: 'Attendance data is not connected.' },
      examinations: { value: null, note: 'Examination portal data is not connected.' },
      recentActivity: recentActivity.map((entry) => ({ _id: String(entry._id), action: entry.action, actorLabel: entry.actorLabel, targetLabel: entry.targetLabel, createdAt: entry.createdAt.toISOString(), summary: entry.summary })),
      notifications: [{ title: 'Module integrations pending', message: 'Finance, student, attendance, and examination metrics appear when their owners connect their APIs.', tone: 'info' }],
    } });
  } catch (error) { next(error); }
});

adminRouter.get('/departments', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    const query = escapeRegex(String(req.query.q ?? '').trim()); const { limit, page } = paginationSchema.parse(req.query);
    const filter = scopedDepartments(actorFrom(res));
    if (query) Object.assign(filter, { $or: [{ name: { $regex: query, $options: 'i' } }, { code: { $regex: query, $options: 'i' } }] });
    const records = await Department.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean();
    const ids = records.map((record) => record._id);
    const hodIds = records.map((record) => record.hodUserId).filter(Boolean);
    const hoods = hodIds.length ? await User.find({ _id: { $in: hodIds }, status: 'active', deletedAt: null }).select('displayName').lean() : [];
    const facultyCounts = ids.length ? await User.aggregate([{ $match: { status: 'active', deletedAt: null } }, { $unwind: '$assignments' }, { $match: { 'assignments.role': 'FACULTY', 'assignments.departmentId': { $in: ids } } }, { $group: { _id: '$assignments.departmentId', count: { $sum: 1 } } }]) : [];
    res.json({ data: { items: records.map((record) => ({ ...record, _id: String(record._id), hodName: hoods.find((hod) => String(hod._id) === String(record.hodUserId))?.displayName, facultyCount: facultyCounts.find((item) => String(item._id) === String(record._id))?.count ?? 0 })) } });
  } catch (error) { next(error); }
});

adminRouter.post('/departments', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    const input = departmentSchema.parse(req.body); const actor = actorFrom(res);
    const department = await Department.create(input);
    try { await audit(actor, 'DEPARTMENT_CREATED', `Created department ${department.code}.`, String(department._id), department.code); }
    catch (error) { await Department.updateOne({ _id: department._id }, { $set: { status: 'inactive', deletedAt: new Date(), deletedBy: actor.id } }); throw error; }
    res.status(201).json({ data: department });
  } catch (error) { next(error); }
});

adminRouter.patch('/departments/:id', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const actor = actorFrom(res); const id = req.params.id;
    if (!await Department.exists(scopedDepartmentFilter(actor, id))) { res.status(404).json({ error: 'Department not found in your authorized scope.' }); return; }
    const patch = departmentPatchSchema.parse(req.body);
    if (patch.status && !inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')) { res.status(403).json({ error: 'Only college-level administrators can change department status.' }); return; }
    const record = await Department.findOneAndUpdate({ _id: id, deletedAt: null }, { $set: patch }, { new: true, runValidators: true }).lean();
    if (!record) { res.status(404).json({ error: 'Department not found.' }); return; }
    if (patch.status) await audit(actor, patch.status === 'inactive' ? 'DEPARTMENT_DEACTIVATED' : 'DEPARTMENT_ACTIVATED', `${patch.status === 'active' ? 'Activated' : 'Deactivated'} department ${record.code}.`, String(record._id), record.code, { status: patch.status });
    else await audit(actor, 'DEPARTMENT_UPDATED', `Updated department ${record.code}.`, String(record._id), record.code);
    res.json({ data: record });
  } catch (error) { next(error); }
});

adminRouter.patch('/departments/:id/hod', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const loginId = z.string().trim().min(1).max(40).parse((req.body ?? {}).loginId);
    const actor = actorFrom(res); const departmentId = req.params.id;
    if (!await Department.exists(scopedDepartmentFilter(actor, departmentId, { status: 'active' }))) { res.status(404).json({ error: 'Department not found in your authorized scope.' }); return; }
    const candidate = await User.findOne({ loginId: loginId.toUpperCase(), status: 'active', deletedAt: null, assignments: { $elemMatch: { role: 'HOD', departmentId } } }).select('displayName loginId').lean();
    if (!candidate) { res.status(400).json({ error: 'Select an active HOD already assigned to this department.' }); return; }
    const previous = await Department.findOne({ _id: departmentId, status: 'active', deletedAt: null }).select('hodUserId').lean();
    if (!previous) { res.status(404).json({ error: 'Department not found.' }); return; }
    const department = await Department.findOneAndUpdate({ _id: departmentId, status: 'active', deletedAt: null }, { $set: { hodUserId: candidate._id } }, { new: true }).lean();
    if (!department) { res.status(404).json({ error: 'Department not found.' }); return; }
    try { await audit(actor, 'DEPARTMENT_HOD_ASSIGNED', 'Assigned the department HOD.', departmentId, candidate.loginId, { departmentId }); }
    catch (error) { await Department.updateOne({ _id: departmentId }, { $set: { hodUserId: previous.hodUserId ?? null } }); throw error; }
    res.json({ data: { departmentId, hodName: candidate.displayName, loginId: candidate.loginId } });
  } catch (error) { next(error); }
});

adminRouter.get('/users', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res); const { limit, page } = paginationSchema.parse(req.query);
    const filter: Record<string, unknown> = { ...visibleUserQuery(actor), deletedAt: null };
    if (req.query.status === 'active' || req.query.status === 'inactive') filter.status = req.query.status;
    if (req.query.role && USER_ROLES.includes(String(req.query.role) as UserRole)) {
      const role = String(req.query.role);
      if (filter.assignments && typeof filter.assignments === 'object' && '$elemMatch' in filter.assignments) {
        const elemMatch = (filter.assignments as { $elemMatch: Record<string, unknown> }).$elemMatch;
        if ('role' in elemMatch && elemMatch.role !== role) filter._id = null;
        else elemMatch.role = role;
      } else {
        filter['assignments.role'] = role;
      }
    }
    const query = escapeRegex(String(req.query.q ?? '').trim());
    if (query) filter.$or = [{ loginId: { $regex: query, $options: 'i' } }, { displayName: { $regex: query, $options: 'i' } }, { email: { $regex: query, $options: 'i' } }, { studentId: { $regex: query, $options: 'i' } }];
    const [users, total] = await Promise.all([User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), User.countDocuments(filter)]);
    const scopes = departmentScopes(actor); const classes = actor.assignments.filter((entry) => entry.role === 'CLASS_MENTOR' && entry.classId).map((entry) => entry.classId);
    const items = users.map((record) => {
      const assignments = inRole(actor, 'IT_CELL_ADMIN') ? record.assignments : inRole(actor, 'PRINCIPAL') ? record.assignments.filter((entry) => entry.role !== 'IT_CELL_ADMIN') : scopes.length ? record.assignments.filter((entry) => scopes.includes(String(entry.departmentId ?? ''))) : record.assignments.filter((entry) => entry.role === 'STUDENT' && !!entry.classId && classes.includes(entry.classId));
      return { ...record, _id: String(record._id), assignments: assignments.map((assignment) => ({ ...assignment, departmentId: assignment.departmentId ? String(assignment.departmentId) : undefined })) };
    });
    res.json({ data: { items, total, page, pages: Math.max(1, Math.ceil(total / limit)) } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Provision a user account (and canonical StudentProfile when creating a STUDENT with a department).
 * Inputs: HTTP request containing userSchema fields and optional studentDetails.
 * Outputs: HTTP 201 JSON with generated loginId and one-time temporary password.
 * Side Effects: Creates User, optionally creates/links StudentProfile, and writes ACCOUNT_CREATED audit log.
 */
adminRouter.post('/users', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const input = userSchema.parse(req.body); const actor = actorFrom(res);
    if (!studentIdAllowedForRole(input.role, input.studentId)) { res.status(400).json({ error: 'Student ID may only be set on a student account.' }); return; }
    if (!studentDetailsAllowedForRole(input.role, input.studentDetails)) { res.status(400).json({ error: 'Student profile details may only be set on a student account.' }); return; }
    if (input.role === 'STUDENT' && (!input.studentId || !input.classId)) { res.status(400).json({ error: 'Student ID and assigned class are required.' }); return; }
    if (input.role === 'CLASS_MENTOR' && !input.classId) { res.status(400).json({ error: 'An assigned class is required for a Class Mentor account.' }); return; }
    if (input.role === 'PARENT') { res.status(400).json({ error: 'Parent accounts must be provisioned with a verified guardian-student link via the Guardian Links desk (/parent).' }); return; }
    if (input.role === 'IT_CELL_ADMIN') { res.status(403).json({ error: 'IT Cell administrator role assignment must use a separately approved system provisioning process.' }); return; }
    if (!await mayAssign(actor, input.role, input.departmentId, input.classId)) { res.status(403).json({ error: 'You cannot assign this role or scope.' }); return; }

    const fallbackMentorDeptId = input.role === 'STUDENT' && !input.departmentId
      ? actor.assignments.find((entry) => entry.role === 'CLASS_MENTOR' && entry.departmentId)?.departmentId
      : undefined;
    const effectiveDeptId = input.departmentId ?? fallbackMentorDeptId;
    const department = effectiveDeptId
      ? await Department.findOne({ _id: effectiveDeptId, status: 'active', deletedAt: null }).select('_id code name').lean()
      : null;
    if (input.departmentId && !department) { res.status(400).json({ error: 'Select an active department.' }); return; }
    if (input.role === 'STUDENT' && input.studentDetails && !department) {
      res.status(400).json({ error: 'Select an active department to save student profile details.' });
      return;
    }

    const normalizedStudentId = input.studentId ? input.studentId.trim().toUpperCase() : undefined;
    const normalizedClassId = input.classId ? input.classId.trim().toUpperCase() : undefined;
    const existingStudentProfile = input.role === 'STUDENT' && normalizedStudentId
      ? await StudentProfile.findOne({ studentId: normalizedStudentId, deletedAt: null }).lean()
      : null;
    const requestedRoll = input.studentDetails?.rollNumber?.trim().toUpperCase();
    const effectiveRoll = requestedRoll ?? existingStudentProfile?.rollNumber ?? normalizedStudentId;

    if (input.role === 'STUDENT' && department && normalizedStudentId && effectiveRoll) {
      const rollConflict = await StudentProfile.exists({
        rollNumber: effectiveRoll,
        studentId: { $ne: normalizedStudentId },
        deletedAt: null,
      });
      if (rollConflict) {
        res.status(409).json({ error: 'This roll number is already assigned to another student.' });
        return;
      }
    }

    const loginId = await uniqueLoginId(input.role);
    const temporaryPassword = generateSixCharPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    const isStudent = input.role === 'STUDENT';
    const account = await User.create({
      loginId,
      displayName: input.displayName,
      email: input.email,
      studentId: normalizedStudentId,
      passwordHash,
      status: 'active',
      mustChangePassword: !isStudent,
      assignments: [{
        role: input.role,
        departmentId: department ? new mongoose.Types.ObjectId(String(department._id)) : undefined,
        classId: input.classId,
        permissions: [],
      }],
    });

    let createdProfileId: mongoose.Types.ObjectId | null = null;
    if (input.role === 'STUDENT' && department && normalizedStudentId && normalizedClassId && effectiveRoll) {
      const academicWindow = buildDefaultAcademicWindow();
      const details = input.studentDetails;
      try {
        if (!existingStudentProfile) {
          const createdProfile = await StudentProfile.create({
            studentId: normalizedStudentId,
            userId: account._id,
            rollNumber: effectiveRoll,
            fullName: input.displayName,
            departmentId: new mongoose.Types.ObjectId(String(department._id)),
            departmentCode: department.code,
            departmentName: department.name,
            classId: normalizedClassId,
            semester: details?.semester ?? 1,
            academicYear: details?.academicYear || academicWindow.academicYear,
            admissionBatch: details?.admissionBatch || academicWindow.admissionBatch,
            program: details?.program || 'B.Tech',
            mentorName: details?.mentorName ?? '',
            collegeEmail: input.email ?? '',
            phone: details?.phone ?? '',
            alternateEmail: details?.alternateEmail ?? '',
            guardianContactName: details?.guardianContactName ?? '',
            guardianPhone: details?.guardianPhone ?? '',
            currentAddress: details?.currentAddress ?? '',
            status: details?.status ?? 'active',
            deletedAt: null,
          });
          createdProfileId = createdProfile._id;
        } else {
          const profileUpdates: Record<string, unknown> = {
            userId: account._id,
            fullName: input.displayName,
            departmentId: new mongoose.Types.ObjectId(String(department._id)),
            departmentCode: department.code,
            departmentName: department.name,
            classId: normalizedClassId,
          };
          if (input.email) profileUpdates.collegeEmail = input.email;
          if (details?.rollNumber) profileUpdates.rollNumber = details.rollNumber.trim().toUpperCase();
          if (details?.program) profileUpdates.program = details.program;
          if (details?.semester !== undefined) profileUpdates.semester = details.semester;
          if (details?.academicYear) profileUpdates.academicYear = details.academicYear;
          if (details?.admissionBatch) profileUpdates.admissionBatch = details.admissionBatch;
          if (details?.mentorName !== undefined) profileUpdates.mentorName = details.mentorName;
          if (details?.phone !== undefined) profileUpdates.phone = details.phone;
          if (details?.alternateEmail !== undefined) profileUpdates.alternateEmail = details.alternateEmail;
          if (details?.guardianContactName !== undefined) profileUpdates.guardianContactName = details.guardianContactName;
          if (details?.guardianPhone !== undefined) profileUpdates.guardianPhone = details.guardianPhone;
          if (details?.currentAddress !== undefined) profileUpdates.currentAddress = details.currentAddress;
          if (details?.status) profileUpdates.status = details.status;
          await StudentProfile.updateOne({ _id: existingStudentProfile._id }, { $set: profileUpdates }, { runValidators: true });
        }
      } catch (error) {
        await User.deleteOne({ _id: account._id });
        throw error;
      }
    }

    try {
      await audit(actor, 'ACCOUNT_CREATED', `Created ${input.role.replaceAll('_', ' ')} account.`, String(account._id), account.loginId, {
        role: input.role,
        departmentId: department ? String(department._id) : undefined,
        studentProfileProvisioned: Boolean(input.role === 'STUDENT' && department && normalizedStudentId),
      });
    } catch (error) {
      if (createdProfileId) await StudentProfile.deleteOne({ _id: createdProfileId });
      await User.updateOne({ _id: account._id }, { $set: { status: 'inactive', deletedAt: new Date(), deletedBy: actor.id, deletionReason: 'Audit record could not be written.' } });
      throw error;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ data: { loginId: account.loginId, initialPassword: temporaryPassword } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Read a student's canonical StudentProfile (or account defaults if profile is not yet provisioned) within actor scope.
 * Inputs: Path parameter studentId and authenticated admin or class mentor actor.
 * Outputs: JSON response containing student profile fields and existence flag.
 * Side Effects: None.
 */
adminRouter.get('/students/:studentId/profile', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const parsedStudentId = studentIdParamSchema.safeParse(req.params.studentId);
    if (!parsedStudentId.success) { res.status(400).json({ error: 'Invalid Student ID.' }); return; }

    const studentId = parsedStudentId.data.toUpperCase();
    const actor = actorFrom(res);
    const [profile, studentUser] = await Promise.all([
      StudentProfile.findOne({ studentId, deletedAt: null }).lean(),
      User.findOne({ studentId: new RegExp(`^${escapeRegex(studentId)}$`, 'i'), deletedAt: null })
        .select('_id loginId displayName email studentId assignments')
        .lean(),
    ]);

    if (!profile && !studentUser) {
      res.status(404).json({ error: 'Student account or profile not found.' });
      return;
    }

    if (profile) {
      if (!canAccessStudentScope(actor, String(profile.departmentId), profile.classId)) {
        res.status(403).json({ error: 'You do not have scope to view this student profile.' });
        return;
      }
      res.json({
        data: {
          exists: true,
          studentId: profile.studentId,
          loginId: studentUser?.loginId ?? '',
          fullName: profile.fullName,
          rollNumber: profile.rollNumber,
          departmentId: String(profile.departmentId),
          departmentCode: profile.departmentCode,
          departmentName: profile.departmentName,
          classId: profile.classId,
          program: profile.program,
          semester: profile.semester,
          academicYear: profile.academicYear,
          admissionBatch: profile.admissionBatch,
          mentorName: profile.mentorName ?? '',
          collegeEmail: profile.collegeEmail ?? studentUser?.email ?? '',
          phone: profile.phone ?? '',
          alternateEmail: profile.alternateEmail ?? '',
          guardianContactName: profile.guardianContactName ?? '',
          guardianPhone: profile.guardianPhone ?? '',
          currentAddress: profile.currentAddress ?? '',
          status: profile.status,
        },
      });
      return;
    }

    const userAssignments = (studentUser?.assignments ?? []).map((entry) => ({
      role: entry.role,
      departmentId: entry.departmentId,
      classId: entry.classId,
    }));
    if (!await canManageTarget(actor, userAssignments)) {
      res.status(403).json({ error: 'You do not have scope to view this student profile.' });
      return;
    }

    const primaryAssignment = studentUser?.assignments.find((entry) => entry.role === 'STUDENT') ?? studentUser?.assignments[0];
    const academicWindow = buildDefaultAcademicWindow();
    const department = primaryAssignment?.departmentId
      ? await Department.findOne({ _id: primaryAssignment.departmentId, deletedAt: null }).select('_id code name').lean()
      : null;

    res.json({
      data: {
        exists: false,
        studentId,
        loginId: studentUser?.loginId ?? '',
        fullName: studentUser?.displayName ?? '',
        rollNumber: studentId,
        departmentId: department ? String(department._id) : '',
        departmentCode: department?.code ?? '',
        departmentName: department?.name ?? '',
        classId: (primaryAssignment?.classId ?? '').toUpperCase(),
        program: 'B.Tech',
        semester: 1,
        academicYear: academicWindow.academicYear,
        admissionBatch: academicWindow.admissionBatch,
        mentorName: '',
        collegeEmail: studentUser?.email ?? '',
        phone: '',
        alternateEmail: '',
        guardianContactName: '',
        guardianPhone: '',
        currentAddress: '',
        status: 'active' as const,
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Create or update a student's canonical StudentProfile and keep the linked User directory entry synchronized.
 * Inputs: Path parameter studentId and studentProfileUpsertSchema JSON payload.
 * Outputs: JSON response containing the saved student profile fields.
 * Side Effects: Upserts StudentProfile, updates linked User displayName/email/departmentId/classId if present, and writes STUDENT_PROFILE_UPDATED audit log.
 */
adminRouter.put('/students/:studentId/profile', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const parsedStudentId = studentIdParamSchema.safeParse(req.params.studentId);
    if (!parsedStudentId.success) { res.status(400).json({ error: 'Invalid Student ID.' }); return; }

    const studentId = parsedStudentId.data.toUpperCase();
    const input = studentProfileUpsertSchema.parse(req.body);
    const actor = actorFrom(res);
    const normalizedClassId = input.classId.trim().toUpperCase();
    const normalizedRoll = input.rollNumber.trim().toUpperCase();

    const [existingProfile, studentUser, department] = await Promise.all([
      StudentProfile.findOne({ studentId, deletedAt: null }),
      User.findOne({ studentId: new RegExp(`^${escapeRegex(studentId)}$`, 'i'), deletedAt: null }),
      Department.findOne({ _id: input.departmentId, status: 'active', deletedAt: null }).select('_id code name').lean(),
    ]);

    if (!existingProfile && !studentUser) {
      res.status(404).json({ error: 'Student account or profile not found.' });
      return;
    }

    if (existingProfile) {
      if (!canAccessStudentScope(actor, String(existingProfile.departmentId), existingProfile.classId)) {
        res.status(403).json({ error: 'You do not have scope to edit this student profile.' });
        return;
      }
    } else if (studentUser) {
      const userAssignments = studentUser.assignments.map((entry) => ({
        role: entry.role,
        departmentId: entry.departmentId,
        classId: entry.classId,
      }));
      if (!await canManageTarget(actor, userAssignments)) {
        res.status(403).json({ error: 'You do not have scope to edit this student profile.' });
        return;
      }
    }

    if (!canAccessStudentScope(actor, input.departmentId, normalizedClassId)) {
      res.status(403).json({ error: 'You cannot assign a student outside your authorized department or class scope.' });
      return;
    }
    if (!department) {
      res.status(400).json({ error: 'Select an active department.' });
      return;
    }

    const rollConflict = await StudentProfile.exists({
      rollNumber: normalizedRoll,
      studentId: { $ne: studentId },
      deletedAt: null,
    });
    if (rollConflict) {
      res.status(409).json({ error: 'This roll number is already assigned to another student.' });
      return;
    }
    if (studentUser && input.collegeEmail) {
      const emailConflict = await User.exists({
        email: input.collegeEmail,
        _id: { $ne: studentUser._id },
        deletedAt: null,
      });
      if (emailConflict) {
        res.status(409).json({ error: 'This college email is already used by another account.' });
        return;
      }
    }

    const saved = await StudentProfile.findOneAndUpdate(
      { studentId, deletedAt: null },
      {
        $set: {
          studentId,
          userId: existingProfile?.userId ?? studentUser?._id,
          rollNumber: normalizedRoll,
          fullName: input.fullName,
          departmentId: new mongoose.Types.ObjectId(String(department._id)),
          departmentCode: department.code,
          departmentName: department.name,
          classId: normalizedClassId,
          program: input.program,
          semester: input.semester,
          academicYear: input.academicYear,
          admissionBatch: input.admissionBatch,
          mentorName: input.mentorName,
          collegeEmail: input.collegeEmail,
          phone: input.phone,
          alternateEmail: input.alternateEmail,
          guardianContactName: input.guardianContactName,
          guardianPhone: input.guardianPhone,
          currentAddress: input.currentAddress,
          status: input.status,
          deletedAt: null,
        },
      },
      { upsert: true, new: true, runValidators: true },
    ).lean();

    if (studentUser) {
      studentUser.displayName = input.fullName;
      if (input.collegeEmail) studentUser.email = input.collegeEmail;
      if (!studentUser.studentId) studentUser.studentId = studentId;
      for (const assignment of studentUser.assignments) {
        if (assignment.role === 'STUDENT') {
          assignment.departmentId = new mongoose.Types.ObjectId(String(department._id));
          assignment.classId = normalizedClassId;
        }
      }
      await studentUser.save();
    }

    await audit(
      actor,
      'STUDENT_PROFILE_UPDATED',
      `Updated student profile details for ${studentId}.`,
      saved ? String(saved._id) : undefined,
      studentId,
      {
        studentId,
        rollNumber: normalizedRoll,
        departmentId: String(department._id),
        classId: normalizedClassId,
        program: input.program,
        semester: input.semester,
      },
    );

    res.json({
      data: {
        exists: true,
        studentId: saved?.studentId ?? studentId,
        loginId: studentUser?.loginId ?? '',
        fullName: saved?.fullName ?? input.fullName,
        rollNumber: saved?.rollNumber ?? normalizedRoll,
        departmentId: String(saved?.departmentId ?? department._id),
        departmentCode: saved?.departmentCode ?? department.code,
        departmentName: saved?.departmentName ?? department.name,
        classId: saved?.classId ?? normalizedClassId,
        program: saved?.program ?? input.program,
        semester: saved?.semester ?? input.semester,
        academicYear: saved?.academicYear ?? input.academicYear,
        admissionBatch: saved?.admissionBatch ?? input.admissionBatch,
        mentorName: saved?.mentorName ?? input.mentorName,
        collegeEmail: saved?.collegeEmail ?? input.collegeEmail,
        phone: saved?.phone ?? input.phone,
        alternateEmail: saved?.alternateEmail ?? input.alternateEmail,
        guardianContactName: saved?.guardianContactName ?? input.guardianContactName,
        guardianPhone: saved?.guardianPhone ?? input.guardianPhone,
        currentAddress: saved?.currentAddress ?? input.currentAddress,
        status: saved?.status ?? input.status,
      },
    });
  } catch (error) { next(error); }
});

adminRouter.patch('/users/:id/status', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid account ID.' }); return; }
    const status = z.enum(['active', 'inactive']).parse((req.body ?? {}).status); const actor = actorFrom(res);
    if (actor.id === req.params.id) { res.status(403).json({ error: 'You cannot deactivate your own account.' }); return; }
    const account = await User.findOne({ _id: req.params.id, deletedAt: null });
    if (!account || !await canManageTarget(actor, account.assignments.map((entry) => ({ role: entry.role, departmentId: entry.departmentId, classId: entry.classId })))) { res.status(404).json({ error: 'Account not found in your authorized scope.' }); return; }
    const previous = account.status; account.status = status; await account.save();
    try { await audit(actor, status === 'active' ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED', `${status === 'active' ? 'Activated' : 'Deactivated'} account.`, String(account._id), account.loginId, { previousStatus: previous, status }); }
    catch (error) { account.status = previous; await account.save(); throw error; }
    res.json({ data: { id: String(account._id), status: account.status } });
  } catch (error) { next(error); }
});

adminRouter.post('/users/:id/reset-password', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid account ID.' }); return; }
    const actor = actorFrom(res);
    if (actor.id === req.params.id) { res.status(403).json({ error: 'Use the password change screen to update your own password.' }); return; }
    const account = await User.findOne({ _id: req.params.id, deletedAt: null }).select('+passwordHash');
    if (!account || !await canManageTarget(actor, account.assignments.map((entry) => ({ role: entry.role, departmentId: entry.departmentId, classId: entry.classId })))) { res.status(404).json({ error: 'Account not found in your authorized scope.' }); return; }
    const oldHash = account.passwordHash;
    const oldMustChangePassword = account.mustChangePassword;
    const temporaryPassword = generateSixCharPassword();
    const isStudent = account.assignments.some((entry) => entry.role === 'STUDENT');
    account.passwordHash = await bcrypt.hash(temporaryPassword, 12);
    account.mustChangePassword = !isStudent;
    await account.save();
    try { await audit(actor, 'PASSWORD_RESET', isStudent ? 'Generated a 6-character permanent password for student.' : 'Generated a 6-character one-time temporary password.', String(account._id), account.loginId); }
    catch (error) { account.passwordHash = oldHash; account.mustChangePassword = oldMustChangePassword; await account.save(); throw error; }
    await deleteUserSessions(String(account._id));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: { loginId: account.loginId, initialPassword: temporaryPassword } });
  } catch (error) { next(error); }
});

adminRouter.get('/audit-logs', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { limit, page } = paginationSchema.parse(req.query);
    const items = await AuditLog.find(inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL') ? {} : { actorId: actor.id }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    res.json({ data: { items: items.map((item) => ({ ...item, _id: String(item._id), actorId: String(item.actorId), createdAt: item.createdAt.toISOString() })) } });
  } catch (error) { next(error); }
});

adminRouter.get('/settings/delegation', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try { const rules = await delegationRules(); res.json({ data: { delegationRules: Object.entries(rules).map(([actorRole, assignableRoles]) => ({ actorRole, assignableRoles })) } }); }
  catch (error) { next(error); }
});

adminRouter.put('/settings/delegation', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res); const input = delegationSchema.parse(req.body);
    if (input.delegationRules.some((rule) => !defaults[rule.actorRole] || rule.assignableRoles.some((role) => !defaults[rule.actorRole].includes(role)))) { res.status(400).json({ error: 'Delegation may only narrow the documented maximum role grants.' }); return; }
    const value = { delegationRules: input.delegationRules.map((rule) => ({ actorRole: rule.actorRole, assignableRoles: [...new Set(rule.assignableRoles)] })) };
    await AdminSetting.findOneAndUpdate({ key: 'role-delegation' }, { $set: { value, updatedBy: actor.id } }, { upsert: true, new: true, runValidators: true });
    await audit(actor, 'ROLE_DELEGATION_UPDATED', 'Updated role delegation policy.', undefined, undefined, { roleCount: value.delegationRules.length });
    res.json({ data: value });
  } catch (error) { next(error); }
});

adminRouter.get('/departments/:id', requireAnyRole(...adminRoles, 'FACULTY'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const record = await Department.findOne(scopedDepartmentFilter(actorFrom(res), req.params.id)).lean();
    if (!record) { res.status(404).json({ error: 'Department not found.' }); return; }
    res.json({ data: record });
  } catch (error) { next(error); }
});

/**
 * Purpose: Build a MongoDB filter restricting StudentProfile queries to the acting admin or mentor's authorized scope.
 * Inputs: Authenticated Actor.
 * Outputs: Mongoose filter object for StudentProfile.
 * Side Effects: None.
 */
function scopedStudentFilter(actor: Actor): Record<string, unknown> {
  if (inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')) return { deletedAt: null };
  const scopes = departmentScopes(actor).map((id) => new mongoose.Types.ObjectId(id));
  const classes = actor.assignments
    .filter((entry) => entry.role === 'CLASS_MENTOR' && entry.classId)
    .map((entry) => entry.classId!.trim().toUpperCase());

  const clauses: Array<Record<string, unknown>> = [];
  if (scopes.length) clauses.push({ departmentId: { $in: scopes } });
  if (classes.length) clauses.push({ classId: { $in: classes } });
  return clauses.length ? { deletedAt: null, $or: clauses } : { _id: null };
}

adminRouter.get('/gatepasses', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const statusParam = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
    const students = await StudentProfile.find(scopedStudentFilter(actor))
      .select('studentId rollNumber fullName classId departmentCode')
      .lean();
    const studentMap = new Map(students.map((s) => [s.studentId, s]));
    const studentIds = students.map((s) => s.studentId);
    if (!studentIds.length) {
      res.json({ data: { items: [] } });
      return;
    }

    const query: Record<string, unknown> = { studentId: { $in: studentIds }, deletedAt: null };
    if (['pending', 'approved', 'rejected'].includes(statusParam)) query.status = statusParam;

    const passes = await GatepassRequest.find(query).sort({ createdAt: -1 }).limit(80).lean();
    res.json({
      data: {
        items: passes.map((item) => {
          const student = studentMap.get(item.studentId);
          return {
            id: String(item._id),
            studentId: item.studentId,
            studentName: student?.fullName ?? item.studentId,
            studentRollNumber: student?.rollNumber ?? '',
            studentClassId: student?.classId ?? '',
            studentDepartmentCode: student?.departmentCode ?? '',
            passType: item.passType,
            destination: item.destination,
            reason: item.reason,
            outDate: item.outDate,
            returnDate: item.returnDate,
            status: item.status,
            remarks: item.remarks ?? '',
            createdAt: item.createdAt,
          };
        }),
      },
    });
  } catch (error) { next(error); }
});

adminRouter.patch('/gatepasses/:id/decision', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid gate-pass ID.' }); return; }
    const actor = actorFrom(res);
    const input = gatepassDecisionSchema.parse(req.body);
    const pass = await GatepassRequest.findOne({ _id: req.params.id, deletedAt: null });
    if (!pass) { res.status(404).json({ error: 'Gate-pass request not found.' }); return; }

    const student = await StudentProfile.findOne({ studentId: pass.studentId, deletedAt: null }).lean();
    if (!student || !canAccessStudentScope(actor, String(student.departmentId), student.classId)) {
      res.status(403).json({ error: 'You do not have scope to decide this gate-pass request.' });
      return;
    }

    const prevStatus = pass.status;
    const prevRemarks = pass.remarks;
    pass.status = input.status;
    pass.remarks = input.remarks;
    await pass.save();

    try {
      await audit(
        actor,
        input.status === 'approved' ? 'GATEPASS_APPROVED' : 'GATEPASS_REJECTED',
        `${input.status === 'approved' ? 'Approved' : 'Rejected'} ${pass.passType} gate pass for ${pass.studentId}.`,
        String(pass._id),
        pass.studentId,
        { passType: pass.passType, status: input.status },
      );
    } catch (error) {
      pass.status = prevStatus;
      pass.remarks = prevRemarks;
      await pass.save();
      throw error;
    }

    res.json({ data: { id: String(pass._id), status: pass.status, remarks: pass.remarks } });
  } catch (error) { next(error); }
});

adminRouter.get('/notifications', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const collegeWide = inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    const scopes = departmentScopes(actor).map((id) => new mongoose.Types.ObjectId(id));
    const classes = actor.assignments
      .filter((entry) => entry.role === 'CLASS_MENTOR' && entry.classId)
      .map((entry) => entry.classId!.trim().toUpperCase());

    const announcementOr: Array<Record<string, unknown>> = [{ audienceScope: 'all' }];
    if (scopes.length) announcementOr.push({ audienceScope: 'department', departmentId: { $in: scopes } });
    if (classes.length) announcementOr.push({ audienceScope: 'class', classId: { $in: classes } });

    const [announcements, parentNotices] = await Promise.all([
      StudentAnnouncement.find(collegeWide ? { deletedAt: null } : { deletedAt: null, $or: announcementOr })
        .sort({ publishedAt: -1 })
        .limit(40)
        .lean(),
      ParentNotification.find(collegeWide ? { deletedAt: null } : { deletedAt: null, parentProfileId: null, studentId: null })
        .sort({ publishedAt: -1 })
        .limit(20)
        .lean(),
    ]);

    res.json({
      data: {
        announcements: announcements.map((a) => ({
          id: String(a._id),
          title: a.title,
          message: a.message,
          category: a.category,
          tone: a.tone,
          audienceScope: a.audienceScope,
          classId: a.classId ?? null,
          publishedAt: a.publishedAt,
        })),
        parentNotices: parentNotices.map((p) => ({
          id: String(p._id),
          title: p.title,
          message: p.message,
          category: p.category,
          tone: p.tone,
          studentId: p.studentId ?? null,
          publishedAt: p.publishedAt,
        })),
      },
    });
  } catch (error) { next(error); }
});

adminRouter.post('/notifications', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = adminNoticePublishSchema.parse(req.body);
    if (!canPublishAnnouncementScope(actor, input.audienceScope, input.departmentId, input.classId)) {
      res.status(403).json({ error: 'You do not have permission to publish announcements for this audience scope.' });
      return;
    }

    if (input.audienceScope === 'department' && !input.departmentId) {
      res.status(400).json({ error: 'Select a department for department-scoped notices.' });
      return;
    }
    if (input.audienceScope === 'class' && !input.classId) {
      res.status(400).json({ error: 'Enter a class ID for class-scoped notices.' });
      return;
    }

    let createdAnnouncementId: string | null = null;
    let createdParentNoticeId: string | null = null;

    if (input.targetChannel === 'students' || input.targetChannel === 'both') {
      const announcement = await StudentAnnouncement.create({
        title: input.title,
        message: input.message,
        category: input.category,
        tone: input.tone,
        audienceScope: input.audienceScope,
        departmentId: input.departmentId ? new mongoose.Types.ObjectId(input.departmentId) : null,
        classId: input.classId ?? null,
        publishedAt: new Date(),
      });
      createdAnnouncementId = String(announcement._id);
    }

    if (input.targetChannel === 'parents' || input.targetChannel === 'both') {
      if (input.audienceScope === 'all') {
        const notice = await ParentNotification.create({
          studentId: null,
          parentProfileId: null,
          category: input.category === 'campus' ? 'general' : input.category,
          tone: input.tone,
          title: input.title,
          message: input.message,
          publishedAt: new Date(),
        });
        createdParentNoticeId = String(notice._id);
      } else {
        const studentFilter = input.audienceScope === 'department'
          ? { departmentId: new mongoose.Types.ObjectId(input.departmentId!), deletedAt: null }
          : { classId: input.classId!, deletedAt: null };
        const students = await StudentProfile.find(studentFilter).select('studentId').lean();
        if (students.length > 0) {
          const inserted = await ParentNotification.insertMany(
            students.map((s) => ({
              studentId: s.studentId,
              parentProfileId: null,
              category: input.category === 'campus' ? 'general' : input.category,
              tone: input.tone,
              title: input.title,
              message: input.message,
              publishedAt: new Date(),
            })),
          );
          createdParentNoticeId = inserted[0] ? String(inserted[0]._id) : null;
        }
      }
    }

    await audit(
      actor,
      'ANNOUNCEMENT_PUBLISHED',
      `Published ${input.audienceScope} notice "${input.title}" to ${input.targetChannel}.`,
      createdAnnouncementId ?? createdParentNoticeId ?? undefined,
      input.audienceScope,
      { targetChannel: input.targetChannel, category: input.category },
    );

    res.status(201).json({
      data: {
        announcementId: createdAnnouncementId,
        parentNotificationId: createdParentNoticeId,
      },
    });
  } catch (error) { next(error); }
});

adminRouter.get('/reports', requireAnyRole(...adminRoles), async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const collegeWide = inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    const scopes = departmentScopes(actor).map((id) => new mongoose.Types.ObjectId(id));
    const deptFilter = collegeWide ? { deletedAt: null } : { _id: { $in: scopes }, deletedAt: null };
    const studentFilter = scopedStudentFilter(actor);

    const students = await StudentProfile.find(studentFilter).select('studentId').lean();
    const studentIds = students.map((s) => s.studentId);

    const [
      activeDepartments,
      activeAccounts,
      parentAccounts,
      courseOfferings,
      attendanceRecords,
      pendingGatepasses,
      approvedGatepasses,
      verifiedGuardianLinks,
      pendingGuardianLinks,
      auditEventsLast30d,
    ] = await Promise.all([
      Department.countDocuments({ ...deptFilter, status: 'active' }),
      User.countDocuments({ ...visibleUserQuery(actor), status: 'active', deletedAt: null }),
      collegeWide ? User.countDocuments({ 'assignments.role': 'PARENT', status: 'active', deletedAt: null }) : Promise.resolve(null),
      CourseOffering.countDocuments(collegeWide ? { deletedAt: null } : { departmentId: { $in: scopes }, deletedAt: null }),
      studentIds.length
        ? AttendanceRecord.find({ studentId: { $in: studentIds }, deletedAt: null }).select('attendedClasses totalClasses').lean()
        : Promise.resolve([]),
      studentIds.length ? GatepassRequest.countDocuments({ studentId: { $in: studentIds }, status: 'pending', deletedAt: null }) : Promise.resolve(0),
      studentIds.length ? GatepassRequest.countDocuments({ studentId: { $in: studentIds }, status: 'approved', deletedAt: null }) : Promise.resolve(0),
      studentIds.length ? GuardianStudentLink.countDocuments({ studentId: { $in: studentIds }, verificationStatus: 'verified', deletedAt: null }) : Promise.resolve(0),
      studentIds.length ? GuardianStudentLink.countDocuments({ studentId: { $in: studentIds }, verificationStatus: 'pending', deletedAt: null }) : Promise.resolve(0),
      AuditLog.countDocuments({
        ...(collegeWide ? {} : { actorId: actor.id }),
        createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
      }),
    ]);

    const totalClasses = attendanceRecords.reduce((sum, r) => sum + r.totalClasses, 0);
    const attendedClasses = attendanceRecords.reduce((sum, r) => sum + r.attendedClasses, 0);
    const attendanceRatePercent = totalClasses > 0 ? Math.round((attendedClasses / totalClasses) * 1000) / 10 : null;

    res.json({
      data: {
        scope: collegeWide ? 'college_wide' : 'department_scoped',
        metrics: {
          activeDepartments,
          activeAccounts,
          enrolledStudentProfiles: studentIds.length,
          activeParentAccounts: parentAccounts,
          courseOfferings,
          attendanceRatePercent,
          pendingGatepasses,
          approvedGatepasses,
          verifiedGuardianLinks,
          pendingGuardianLinks,
          auditEventsLast30d,
        },
        moduleConnections: [
          { module: 'Admin & Identity (shivank-admin)', status: 'connected', note: 'Accounts, departments, HODs, delegation, and audit logs live.' },
          { module: 'Parent Portal (shivank-parent)', status: 'connected', note: 'Verified guardian-student links and parent notifications live.' },
          { module: 'Student Operations (dev-student)', status: 'connected', note: 'Scoped StudentProfile, CourseOffering, AttendanceRecord, and GatepassRequest summaries connected.' },
          { module: 'Finance Portal (yash-finance)', status: 'unavailable', note: 'College-wide fee collection and reconciliation APIs pending Finance module integration.' },
          { module: 'Examination Portal (nishta-exam)', status: 'unavailable', note: 'College-wide exam schedules and result analytics pending Examination module integration.' },
        ],
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Return the current Admin-controlled Faculty Portal role access policy and hierarchy ranks.
 * Inputs: Authenticated IT_CELL_ADMIN request.
 * Outputs: JSON payload with policy and roleRanks.
 * Side Effects: Reads AdminSetting collection.
 */
adminRouter.get('/settings/faculty-policy', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const policy = await loadFacultyAccessPolicy();
    res.json({ data: { policy, roleRanks: ROLE_HIERARCHY_RANK } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Validate and save the IT_CELL_ADMIN Faculty Portal role access policy matrix.
 * Inputs: Request body conforming to FacultyAccessPolicy object.
 * Outputs: JSON response containing normalized saved policy.
 * Side Effects: Upserts AdminSetting document and records FACULTY_POLICY_UPDATED audit log.
 */
adminRouter.put('/settings/faculty-policy', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const capabilitySchema = z.object({
      read: z.boolean(),
      write: z.boolean(),
      assign: z.boolean().optional(),
      approve: z.boolean().optional(),
      export: z.boolean().optional(),
    }).strict();
    const roleMapSchema = z.record(z.string(), capabilitySchema);
    const policySchema = z.object({
      roles: z.record(z.string(), roleMapSchema),
      userOverrides: z.record(z.string(), z.record(z.string(), capabilitySchema.partial())).optional(),
    }).strict();
    const parsed = policySchema.parse(req.body ?? {});
    const saved = await saveFacultyAccessPolicy(actorFrom(res), parsed as Parameters<typeof saveFacultyAccessPolicy>[1]);
    res.json({ data: { policy: saved } });
  } catch (error) { next(error); }
});

export const ADMIN_MODULE_ROLES = adminRoles;
