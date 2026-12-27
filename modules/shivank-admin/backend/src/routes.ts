import { randomBytes, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, deleteUserSessions, requireAnyRole, requireAuthenticated, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AdminSetting } from '../../database/models/AdminSetting.js';
import { academicAdminRouter } from './academicAdminRoutes.js';
import { examAdminRouter } from './examAdminRoutes.js';
import { facultyReplacementRouter } from './facultyReplacementRoutes.js';
import { facultyAccountRequestAdminRouter } from './facultyAccountRequestRoutes.js';
import { websiteAdminRouter } from './websiteAdminRoutes.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { SYSTEM_ERROR_MODULES, SystemErrorEvent } from '../../database/models/SystemErrorEvent.js';
import { USER_ROLES, User, type UserRole } from '../../database/models/User.js';
import { AttendanceRecord } from '../../../dev-student/database/models/AttendanceRecord.js';
import { CourseOffering } from '../../../dev-student/database/models/CourseOffering.js';
import { GatepassRequest } from '../../../dev-student/database/models/GatepassRequest.js';
import { StudentAnnouncement } from '../../../dev-student/database/models/StudentAnnouncement.js';
import { StudentProfile } from '../../../dev-student/database/models/StudentProfile.js';
import { TimetableSlot } from '../../../dev-student/database/models/TimetableSlot.js';
import { Examination } from '../../../nishta-exam/database/models/Examination.js';
import { Invoice as FinanceInvoice } from '../../../yash-finance/database/models.js';
import { BookRequest } from '../../../saurabh-library/database/models/BookRequest.js';
import { GuardianInquiry } from '../../../shivank-parent/database/models/GuardianInquiry.js';
import { loadFacultyAccessPolicy, saveFacultyAccessPolicy } from '../../../shivank-faculty/backend/src/facultyService.js';
import { ROLE_HIERARCHY_RANK } from '../../../shivank-faculty/shared/contracts.js';
import { GuardianStudentLink } from '../../../shivank-parent/database/models/GuardianStudentLink.js';
import { ParentNotification } from '../../../shivank-parent/database/models/ParentNotification.js';
import { computeAgeHours } from './incidentHelpers.js';
import { dispatchAccountNotification, resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { invalidateHierarchyGraph } from '../../../../shared/auth/backend/hierarchyGraph.js';
import { superAdminDataRouter } from './superAdminDataRoutes.js';
import { controlPlaneRouter } from './controlPlaneRoutes.js';
import {
  adminRequestHasValidCsrf,
  buildDefaultAcademicWindow,
  buildNameLoginIdSlug,
  canAccessStudentScope,
  canManageTarget as canManageAssignments,
  canPublishAnnouncementScope,
  isDeliverableEmailDomain,
  shouldUseNameBasedLoginId,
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
const safeAvatarSchema = z
  .string()
  .trim()
  .max(280000)
  .refine(
    (val) =>
      val === '' ||
      /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val) ||
      /^https:\/\/.+/.test(val),
    'Photo must be a valid JPEG, PNG, or WebP image.',
  );
const staffDetailsSchema = z.object({
  employeeCode: z.string().trim().toUpperCase().max(40).optional().default(''),
  designation: z.string().trim().max(100).optional().default(''),
  qualification: z.string().trim().max(160).optional().default(''),
  specialization: z.string().trim().max(160).optional().default(''),
  experienceYears: z.coerce.number().min(0).max(60).optional().default(0),
  joiningDate: z.string().trim().max(20).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  alternateEmail: z.string().trim().email().max(254).optional().or(z.literal('')).default(''),
  currentAddress: z.string().trim().max(300).optional().default(''),
});
const studentProfileDetailsSchema = z.object({
  rollNumber: z.string().trim().min(1).max(60).optional(),
  program: z.string().trim().min(1).max(80).optional(),
  semester: z.coerce.number().int().min(1).max(12).optional(),
  academicYear: z.string().trim().min(4).max(32).optional(),
  admissionBatch: z.string().trim().min(2).max(32).optional(),
  avatarUrl: safeAvatarSchema.optional(),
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
  avatarUrl: safeAvatarSchema.optional().default(''),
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
  email: z
    .string()
    .trim()
    .email('Enter a valid email address.')
    .max(254)
    .refine(isDeliverableEmailDomain, 'Use a real email domain (fake/disposable domains like example.com or mailinator.com are not allowed).')
    .optional(),
  role: z.enum(USER_ROLES),
  departmentId: idSchema.optional(),
  classId: z.string().trim().min(1).max(80).optional(),
  studentId: z.string().trim().min(1).max(80).optional(),
  avatarUrl: safeAvatarSchema.optional().default(''),
  staffDetails: staffDetailsSchema.optional(),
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
const portalControlsSchema = z.object({
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().trim().max(300).default(''),
  modules: z.object({
    faculty: z.boolean(),
    student: z.boolean(),
    library: z.boolean(),
    parent: z.boolean(),
    exam: z.boolean(),
    finance: z.boolean(),
    comm: z.boolean(),
  }).strict(),
}).strict();
type PortalControls = z.infer<typeof portalControlsSchema>;
const DEFAULT_PORTAL_CONTROLS: PortalControls = {
  maintenanceMode: false,
  maintenanceMessage: '',
  modules: {
    faculty: true,
    student: true,
    library: true,
    parent: true,
    exam: true,
    finance: true,
    comm: true,
  },
};

adminRouter.use(requireAuthenticated);
adminRouter.use((req, res, next) => {
  if (!adminRequestHasValidCsrf(req.method, req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' }); return;
  }
  next();
});
adminRouter.use('/website', websiteAdminRouter);
adminRouter.use(academicAdminRouter);
adminRouter.use('/data', superAdminDataRouter);
adminRouter.use(controlPlaneRouter);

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
  const grantors = actor.assignments.filter((assignment) => rules[assignment.role]?.includes(role));
  if (!grantors.length) return false;
  if (grantors.some((g) => g.role === 'IT_CELL_ADMIN' || g.role === 'PRINCIPAL')) {
    if (role === 'CLASS_MENTOR' && !classId) return false;
    if (['DEAN', 'HOD', 'FACULTY'].includes(role) && !departmentId) return false;
    return true;
  }
  if (grantors.some((g) => g.role === 'CLASS_MENTOR' && role === 'STUDENT' && !!g.classId && g.classId === classId)) {
    return true;
  }
  return grantors.some((g) => ['DEAN', 'HOD'].includes(g.role) && !!departmentId && g.departmentId === departmentId);
}
async function audit(actor: Actor, action: string, summary: string, targetId?: string, targetLabel?: string, metadata: Record<string, unknown> = {}) {
  await AuditLog.create({ action, actorId: actor.id, actorLabel: actor.loginId, targetId, targetLabel, summary, metadata });
}
/**
 * Purpose: Allocate a unique institutional loginId using the person's name for faculty/staff roles (e.g. FAC-RAJESH-KUMAR) with collision numbering and random hex fallback.
 * Inputs: Target UserRole and optional displayName.
 * Outputs: Unique uppercase loginId string.
 * Side Effects: Queries User collection to guarantee uniqueness.
 */
async function uniqueLoginId(role: UserRole, displayName?: string) {
  const prefix: Record<UserRole, string> = { IT_CELL_ADMIN: 'IT', PRINCIPAL: 'PRI', DEAN: 'DEA', HOD: 'HOD', EXAM_ADMIN: 'EXA', FACULTY: 'FAC', CLASS_MENTOR: 'MEN', STUDENT: 'STU', PARENT: 'PAR', STAFF: 'STF' };
  const rolePrefix = prefix[role];
  if (shouldUseNameBasedLoginId(role)) {
    const slug = buildNameLoginIdSlug(displayName);
    if (slug) {
      const base = `${rolePrefix}-${slug}`;
      if (!(await User.exists({ loginId: base }))) return base;
      for (let suffix = 2; suffix <= 999; suffix += 1) {
        const candidate = `${base}-${suffix}`;
        if (!(await User.exists({ loginId: candidate }))) return candidate;
      }
    }
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = `${rolePrefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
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
    const courseFilter: Record<string, unknown> = { deletedAt: null };
    const attendanceFilter: Record<string, unknown> = { deletedAt: null };
    const examFilter: Record<string, unknown> = { status: { $in: ['SCHEDULED', 'ONGOING'] }, deletedAt: null };
    const invoiceFilter: Record<string, unknown> = { voidedAt: null };
    if (!collegeWide) {
      courseFilter.departmentId = { $in: scopes };
      examFilter.$or = [{ departmentId: { $in: scopes } }, { departmentId: null }];
      const scopedStudentIds = await StudentProfile.distinct('studentId', {
        departmentId: { $in: scopes },
        deletedAt: null,
      });
      attendanceFilter.studentId = { $in: scopedStudentIds };
      invoiceFilter.studentId = { $in: scopedStudentIds };
    }

    const [students, faculty, departments, coursesCount, attendanceAgg, activeExamsCount, financeInvoices, recentActivity] = await Promise.all([
      User.countDocuments(studentFilter),
      User.countDocuments(facultyFilter),
      Department.countDocuments(departmentFilter),
      CourseOffering.countDocuments(courseFilter).catch(() => 0),
      AttendanceRecord.aggregate<{ totalClasses: number; attendedClasses: number }>([
        { $match: attendanceFilter },
        { $group: { _id: null, totalClasses: { $sum: '$totalClasses' }, attendedClasses: { $sum: '$attendedClasses' } } },
      ]).catch(() => [] as Array<{ totalClasses: number; attendedClasses: number }>),
      Examination.countDocuments(examFilter).catch(() => 0),
      FinanceInvoice.find(invoiceFilter).select('grossPaise scholarshipPaise receipts.amountPaise').lean().catch(() => []),
      AuditLog.find(collegeWide ? {} : { actorId: actor.id }).sort({ createdAt: -1 }).limit(8).lean(),
    ]);

    const attTotals = attendanceAgg[0];
    const attendancePct =
      attTotals && attTotals.totalClasses > 0
        ? Math.round((attTotals.attendedClasses / attTotals.totalClasses) * 1000) / 10
        : null;

    let totalCollectedPaise = 0;
    let totalPendingPaise = 0;
    for (const inv of financeInvoices) {
      const billedPaise = Math.max(0, (inv.grossPaise ?? 0) - (inv.scholarshipPaise ?? 0));
      const paidPaise = (inv.receipts ?? []).reduce((sum, r) => sum + (r.amountPaise ?? 0), 0);
      totalCollectedPaise += paidPaise;
      totalPendingPaise += Math.max(0, billedPaise - paidPaise);
    }
    const feeCollectionRupees = Math.round(totalCollectedPaise / 100);
    const pendingFeesRupees = Math.round(totalPendingPaise / 100);

    res.json({ data: {
      students: { value: students, note: 'Active student accounts across authorized scope.' },
      faculty: { value: faculty, note: 'Active faculty accounts' },
      departments: { value: departments, note: 'Active departments' },
      courses: { value: coursesCount, note: 'Active course offerings' },
      feeCollection: { value: feeCollectionRupees, note: `Collected across ${financeInvoices.length} active invoice(s) (Pending: ₹${pendingFeesRupees.toLocaleString('en-IN')}).` },
      pendingFees: { value: pendingFeesRupees, note: 'Outstanding balance across active invoices.' },
      attendance: { value: attendancePct, note: attendancePct === null ? 'No attendance records logged yet.' : 'Average attendance across recorded classes.' },
      examinations: { value: activeExamsCount, note: 'Scheduled and ongoing examinations.' },
      recentActivity: recentActivity.map((entry) => ({ _id: String(entry._id), action: entry.action, actorLabel: entry.actorLabel, targetLabel: entry.targetLabel, createdAt: entry.createdAt.toISOString(), summary: entry.summary })),
      notifications: [{ title: 'Live institutional feeds active', message: 'Finance, Courses, Attendance, and Examination metrics are connected live from their owning portals.', tone: 'info' }],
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
    const [studentCounts, courseCounts] = ids.length
      ? await Promise.all([
          StudentProfile.aggregate([{ $match: { departmentId: { $in: ids }, deletedAt: null } }, { $group: { _id: '$departmentId', count: { $sum: 1 } } }]),
          CourseOffering.aggregate([{ $match: { departmentId: { $in: ids }, deletedAt: null } }, { $group: { _id: '$departmentId', count: { $sum: 1 } } }]),
        ])
      : [[], []];
    const deanUsers = ids.length
      ? await User.find({
          status: 'active',
          deletedAt: null,
          assignments: { $elemMatch: { role: 'DEAN', departmentId: { $in: ids } } },
        })
          .select('displayName assignments')
          .lean()
      : [];
    res.json({
      data: {
        items: records.map((record) => {
          const rid = String(record._id);
          const deanNames = deanUsers
            .filter((u) => (u.assignments ?? []).some((a) => a.role === 'DEAN' && String(a.departmentId ?? '') === rid))
            .map((u) => u.displayName);
          return {
            ...record,
            _id: rid,
            hodName: hoods.find((hod) => String(hod._id) === String(record.hodUserId))?.displayName,
            deanNames,
            facultyCount: facultyCounts.find((item) => String(item._id) === rid)?.count ?? 0,
            studentCount: studentCounts.find((item) => String(item._id) === rid)?.count ?? 0,
            courseCount: courseCounts.find((item) => String(item._id) === rid)?.count ?? 0,
          };
        }),
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: List active DEAN users and their currently assigned department IDs for multi-department management.
 * Inputs: Authenticated IT_CELL_ADMIN or PRINCIPAL session.
 * Outputs: JSON { data: { items: Array<{ id, loginId, displayName, email, departmentIds }> } }.
 * Side Effects: Read-only MongoDB query on User.
 */
adminRouter.get('/deans', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (_req, res, next) => {
  try {
    const deans = await User.find({
      status: 'active',
      deletedAt: null,
      'assignments.role': 'DEAN',
    })
      .select('_id loginId displayName email assignments')
      .sort({ displayName: 1 })
      .lean();
    res.json({
      data: {
        items: deans.map((u) => ({
          id: String(u._id),
          loginId: u.loginId,
          displayName: u.displayName,
          email: u.email ?? '',
          departmentIds: (u.assignments ?? [])
            .filter((a) => a.role === 'DEAN' && a.departmentId)
            .map((a) => String(a.departmentId)),
        })),
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Assign or update the list of departments overseen by a DEAN user atomically.
 * Inputs: Path param userId and JSON body { departmentIds: string[] }.
 * Outputs: JSON { data: { userId, departmentIds } }.
 * Side Effects: Replaces only DEAN role entries on User.assignments, invalidates hierarchyGraph, writes AuditLog.
 */
adminRouter.patch('/deans/:userId/departments', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.userId).success) {
      res.status(400).json({ error: 'Invalid Dean user ID.' });
      return;
    }
    const actor = actorFrom(res);
    const input = z.object({
      departmentIds: z.array(idSchema).max(50),
    }).strict().parse(req.body ?? {});

    const uniqueDeptIds = Array.from(new Set(input.departmentIds));
    if (uniqueDeptIds.length > 0) {
      const validCount = await Department.countDocuments({
        _id: { $in: uniqueDeptIds.map((id) => new mongoose.Types.ObjectId(id)) },
        status: 'active',
        deletedAt: null,
      });
      if (validCount !== uniqueDeptIds.length) {
        res.status(400).json({ error: 'One or more selected departments are invalid or inactive.' });
        return;
      }
    }

    const user = await User.findOne({ _id: req.params.userId, status: 'active', deletedAt: null })
      .select('_id loginId displayName assignments')
      .lean();
    if (!user) { res.status(404).json({ error: 'Active Dean account not found.' }); return; }

    const nonDeanAssignments = (user.assignments ?? []).filter((a) => a.role !== 'DEAN');
    const deanAssignments = uniqueDeptIds.length > 0
      ? uniqueDeptIds.map((deptId) => ({
          role: 'DEAN' as const,
          departmentId: new mongoose.Types.ObjectId(deptId),
          permissions: [],
        }))
      : [{ role: 'DEAN' as const, permissions: [] }];

    await User.updateOne(
      { _id: user._id },
      { $set: { assignments: [...nonDeanAssignments, ...deanAssignments] } },
    );
    invalidateHierarchyGraph();
    await audit(
      actor,
      'DEAN_DEPARTMENTS_UPDATED',
      `Updated Dean ${user.loginId} to oversee ${uniqueDeptIds.length > 0 ? `${uniqueDeptIds.length} department(s)` : 'all departments (Institutional Dean)'}.`,
      String(user._id),
      user.loginId,
      { departmentIds: uniqueDeptIds },
    );

    res.json({ data: { userId: String(user._id), departmentIds: uniqueDeptIds } });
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
    invalidateHierarchyGraph();
    if (patch.status) await audit(actor, patch.status === 'inactive' ? 'DEPARTMENT_DEACTIVATED' : 'DEPARTMENT_ACTIVATED', `${patch.status === 'active' ? 'Activated' : 'Deactivated'} department ${record.code}.`, String(record._id), record.code, { status: patch.status });
    else await audit(actor, 'DEPARTMENT_UPDATED', `Updated department ${record.code}.`, String(record._id), record.code);
    res.json({ data: record });
  } catch (error) { next(error); }
});

adminRouter.patch('/departments/:id/hod', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const actor = actorFrom(res);
    const departmentId = req.params.id;
    if (!await Department.exists(scopedDepartmentFilter(actor, departmentId, { status: 'active' }))) {
      res.status(404).json({ error: 'Department not found in your authorized scope.' });
      return;
    }

    const body = (req.body ?? {}) as { loginId?: string | null; action?: string };
    const isRemove = body.action === 'remove' || body.loginId === null || (typeof body.loginId === 'string' && !body.loginId.trim());
    const previous = await Department.findOne({ _id: departmentId, status: 'active', deletedAt: null }).select('hodUserId code').lean();
    if (!previous) { res.status(404).json({ error: 'Department not found.' }); return; }

    if (isRemove) {
      await Department.updateOne({ _id: departmentId }, { $set: { hodUserId: null } });
      if (previous.hodUserId) {
        try {
          const prevUser = await User.findById(previous.hodUserId).select('assignments').lean();
          const remaining = (prevUser?.assignments ?? []).filter(
            (a) => !(a.role === 'HOD' && String(a.departmentId ?? '') === departmentId),
          );
          // Never leave a user with an empty assignments[] array — keep them as FACULTY in that department.
          const nextAssignments =
            remaining.length > 0
              ? remaining
              : [{ role: 'FACULTY', departmentId: new mongoose.Types.ObjectId(departmentId), permissions: [] }];
          await User.updateOne({ _id: previous.hodUserId }, { $set: { assignments: nextAssignments } });
        } catch (err) {
          await Department.updateOne({ _id: departmentId }, { $set: { hodUserId: previous.hodUserId } });
          throw err;
        }
      }
      await audit(actor, 'DEPARTMENT_HOD_REMOVED', `Removed HOD from department ${previous.code}.`, departmentId, previous.code, { departmentId });
      invalidateHierarchyGraph();
      res.json({ data: { departmentId, hodName: null, loginId: null } });
      return;
    }

    const loginId = z.string().trim().min(1).max(40).parse(body.loginId);
    const isCollegeWide = inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    const candidate = await User.findOne({
      loginId: loginId.toUpperCase(),
      status: 'active',
      deletedAt: null,
      $or: [
        { assignments: { $size: 0 } },
        {
          'assignments.role': {
            $in: isCollegeWide
              ? ['HOD', 'FACULTY', 'CLASS_MENTOR', 'DEAN', 'PRINCIPAL']
              : ['HOD', 'FACULTY', 'CLASS_MENTOR'],
          },
        },
      ],
    })
      .select('displayName loginId assignments')
      .lean();
    if (!candidate) {
      res.status(400).json({ error: 'No active HOD or Faculty account found with that Login ID.' });
      return;
    }
    if (!isCollegeWide && (candidate.assignments ?? []).some((a) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'].includes(a.role))) {
      res.status(403).json({ error: 'Only IT Cell Admin or Principal can assign executive accounts as HOD.' });
      return;
    }

    const hasHodForDept = (candidate.assignments ?? []).some(
      (a) => a.role === 'HOD' && String(a.departmentId ?? '') === departmentId,
    );
    if (!hasHodForDept) {
      await User.updateOne(
        { _id: candidate._id },
        {
          $addToSet: {
            assignments: {
              role: 'HOD',
              departmentId: new mongoose.Types.ObjectId(departmentId),
              permissions: [],
            },
          },
        },
      );
    }

    const department = await Department.findOneAndUpdate(
      { _id: departmentId, status: 'active', deletedAt: null },
      { $set: { hodUserId: candidate._id } },
      { new: true },
    ).lean();
    if (!department) { res.status(404).json({ error: 'Department not found.' }); return; }
    try {
      await audit(actor, 'DEPARTMENT_HOD_ASSIGNED', `Assigned ${candidate.loginId} as HOD of ${previous.code}.`, departmentId, candidate.loginId, { departmentId });
      invalidateHierarchyGraph();
    } catch (error) {
      await Department.updateOne({ _id: departmentId }, { $set: { hodUserId: previous.hodUserId ?? null } });
      throw error;
    }
    res.json({ data: { departmentId, hodName: candidate.displayName, loginId: candidate.loginId } });
  } catch (error) { next(error); }
});

/**
 * Purpose: List active faculty currently assigned to a department plus available active faculty candidates to add.
 * Inputs: Path parameter id (departmentId) and authenticated admin/principal/dean/hod actor.
 * Outputs: JSON { data: { members, candidates } }.
 * Side Effects: Read-only MongoDB queries on Department and User.
 */
/**
 * Purpose: Return a single department's complete scoped overview (faculty, students, courses, and timetable slots) for Admin drill-down.
 * Inputs: Authenticated admin session and department ObjectId param (:id).
 * Outputs: JSON { data: { department, faculty, students, courses, timetable } }.
 * Side Effects: Read-only MongoDB queries with strict field projections and scopedDepartmentFilter.
 */
adminRouter.get('/departments/:id/overview', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid department ID.' });
      return;
    }
    const department = await Department.findOne(scopedDepartmentFilter(actorFrom(res), req.params.id))
      .select('_id code name description status')
      .lean();
    if (!department) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    const deptId = new mongoose.Types.ObjectId(String(department._id));
    const [facultyUsers, students, courses, timetable] = await Promise.all([
      User.find({
        status: 'active',
        deletedAt: null,
        assignments: { $elemMatch: { role: { $in: ['DEAN', 'HOD', 'FACULTY'] }, departmentId: deptId } },
      })
        .select('_id loginId displayName email status assignments')
        .sort({ displayName: 1 })
        .limit(200)
        .lean(),
      StudentProfile.find({ departmentId: deptId, deletedAt: null })
        .select('studentId rollNumber fullName classId semester status')
        .sort({ classId: 1, rollNumber: 1 })
        .limit(300)
        .lean(),
      CourseOffering.find({ departmentId: deptId, deletedAt: null })
        .select('courseCode title classId semester credits facultyName')
        .sort({ semester: 1, courseCode: 1 })
        .limit(200)
        .lean(),
      TimetableSlot.find({ departmentId: deptId, deletedAt: null })
        .select('dayOfWeek startTime endTime courseCode courseTitle classId room facultyName')
        .sort({ dayOfWeek: 1, startTime: 1 })
        .limit(200)
        .lean(),
    ]);

    res.json({
      data: {
        department: { _id: String(department._id), code: department.code, name: department.name, status: department.status },
        faculty: facultyUsers.map((u) => {
          const deptRoles = (u.assignments ?? [])
            .filter((a) => ['DEAN', 'HOD', 'FACULTY'].includes(a.role) && String(a.departmentId ?? '') === String(deptId))
            .map((a) => a.role);
          return { _id: String(u._id), loginId: u.loginId, displayName: u.displayName, email: u.email, status: u.status, roles: deptRoles };
        }),
        students: students.map((s) => ({
          studentId: s.studentId,
          rollNumber: s.rollNumber,
          fullName: s.fullName,
          classId: s.classId,
          semester: s.semester,
          status: s.status,
        })),
        courses: courses.map((c) => ({
          _id: String(c._id),
          courseCode: c.courseCode,
          title: c.title,
          classId: c.classId,
          semester: c.semester,
          credits: c.credits,
          facultyName: c.facultyName,
        })),
        timetable: timetable.map((t) => ({
          _id: String(t._id),
          dayOfWeek: t.dayOfWeek,
          startTime: t.startTime,
          endTime: t.endTime,
          courseCode: t.courseCode,
          courseTitle: t.courseTitle,
          classId: t.classId,
          room: t.room,
          facultyName: t.facultyName,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/departments/:id/faculty', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const actor = actorFrom(res);
    const departmentId = req.params.id;
    const dept = await Department.findOne(scopedDepartmentFilter(actor, departmentId)).select('_id code name').lean();
    if (!dept) { res.status(404).json({ error: 'Department not found in your authorized scope.' }); return; }

    const deptOid = new mongoose.Types.ObjectId(departmentId);
    const [members, allFaculty] = await Promise.all([
      User.find({
        deletedAt: null,
        assignments: { $elemMatch: { departmentId: deptOid, role: { $in: ['FACULTY', 'CLASS_MENTOR'] } } },
      })
        .select('loginId displayName email status assignments')
        .sort({ displayName: 1 })
        .lean(),
      User.find({
        status: 'active',
        deletedAt: null,
        'assignments.role': { $in: ['FACULTY', 'CLASS_MENTOR'] },
      })
        .select('loginId displayName email assignments')
        .sort({ displayName: 1 })
        .limit(300)
        .lean(),
    ]);

    const memberIds = new Set(members.map((m) => String(m._id)));
    const allDepts = await Department.find({ deletedAt: null }).select('_id code name').lean();
    const deptById = new Map(allDepts.map((d) => [String(d._id), d]));

    res.json({
      data: {
        department: { _id: String(dept._id), code: dept.code, name: dept.name },
        members: members.map((m) => ({
          _id: String(m._id),
          loginId: m.loginId,
          displayName: m.displayName,
          email: m.email ?? '',
          status: m.status,
        })),
        candidates: allFaculty
          .filter((u) => !memberIds.has(String(u._id)))
          .map((u) => {
            const existingFac = (u.assignments ?? []).find(
              (a) => (a.role === 'FACULTY' || a.role === 'CLASS_MENTOR') && a.departmentId,
            );
            const curDept = existingFac?.departmentId ? deptById.get(String(existingFac.departmentId)) : undefined;
            return {
              _id: String(u._id),
              loginId: u.loginId,
              displayName: u.displayName,
              email: u.email ?? '',
              currentDepartmentCode: curDept?.code ?? null,
              currentDepartmentName: curDept?.name ?? null,
            };
          }),
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Add or remove an existing faculty member from a department (supports multi-department faculty) and refresh the Hierarchy Graph.
 * Inputs: Path param id (departmentId) and body { action: 'add' | 'remove', loginId }.
 * Outputs: JSON { data: { departmentId, loginId, action } }.
 * Side Effects: Updates User.assignments, writes AuditLog, and calls invalidateHierarchyGraph().
 */
adminRouter.patch('/departments/:id/faculty', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const payload = z.object({
      action: z.enum(['add', 'remove']),
      loginId: z.string().trim().min(1).max(40),
    }).parse(req.body ?? {});

    const actor = actorFrom(res);
    const departmentId = req.params.id;
    const dept = await Department.findOne(scopedDepartmentFilter(actor, departmentId, { status: 'active' })).select('_id code name').lean();
    if (!dept) { res.status(404).json({ error: 'Department not found in your authorized scope.' }); return; }

    const deptOid = new mongoose.Types.ObjectId(departmentId);
    const target = await User.findOne({ loginId: payload.loginId.toUpperCase(), deletedAt: null })
      .select('loginId displayName status assignments')
      .lean();
    if (!target) { res.status(404).json({ error: 'No account found with that Login ID.' }); return; }

    const isCollegeWide = inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
    const targetHasProtectedRole = (target.assignments ?? []).some((a) =>
      ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'].includes(a.role),
    );
    if (targetHasProtectedRole && !isCollegeWide) {
      res.status(403).json({ error: 'Only IT Cell Admin or Principal can reassign executive accounts.' });
      return;
    }

    if (payload.action === 'add') {
      if (target.status !== 'active') { res.status(400).json({ error: 'Only active accounts can be added to a department.' }); return; }
      const previousFacultyDept = (target.assignments ?? []).find(
        (a) => (a.role === 'FACULTY' || a.role === 'CLASS_MENTOR') && a.departmentId && String(a.departmentId) !== departmentId,
      );
      if (previousFacultyDept && !isCollegeWide) {
        const actorDepts = departmentScopes(actor);
        if (!actorDepts.includes(String(previousFacultyDept.departmentId))) {
          res.status(403).json({ error: 'You cannot move a faculty member out of another department outside your scope.' });
          return;
        }
      }
      // Enforce strictly ONE department per faculty: replace all previous FACULTY/CLASS_MENTOR entries with the new department.
      const nonFacultyAssignments = (target.assignments ?? []).filter(
        (a) => a.role !== 'FACULTY' && a.role !== 'CLASS_MENTOR',
      );
      const nextAssignments = [...nonFacultyAssignments, { role: 'FACULTY', departmentId: deptOid, permissions: [] }];
      await User.updateOne({ _id: target._id }, { $set: { assignments: nextAssignments } });
      await audit(
        actor,
        previousFacultyDept ? 'DEPARTMENT_FACULTY_SWITCHED' : 'DEPARTMENT_FACULTY_ADDED',
        previousFacultyDept
          ? `Switched ${target.loginId} to department ${dept.code}.`
          : `Added ${target.loginId} to department ${dept.code}.`,
        departmentId,
        target.loginId,
        { departmentId, previousDepartmentId: previousFacultyDept?.departmentId ? String(previousFacultyDept.departmentId) : null },
      );
    } else {
      const remaining = (target.assignments ?? []).filter(
        (a) => !((a.role === 'FACULTY' || a.role === 'CLASS_MENTOR') && String(a.departmentId ?? '') === departmentId),
      );
      // Never leave a user role-less — keep them as unassigned FACULTY so Admin can immediately add them to any other department.
      const nextAssignments =
        remaining.length > 0
          ? remaining
          : [{ role: 'FACULTY', permissions: [] }];
      await User.updateOne({ _id: target._id }, { $set: { assignments: nextAssignments } });
      await audit(actor, 'DEPARTMENT_FACULTY_REMOVED', `Removed ${target.loginId} from department ${dept.code}.`, departmentId, target.loginId, { departmentId });
    }

    invalidateHierarchyGraph();
    res.json({ data: { departmentId, loginId: target.loginId, action: payload.action } });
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
    const [users, total, activeSessions] = await Promise.all([
      User.find(filter).select('-passwordHash').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(filter),
      User.db.collection('sessions').find({ expires: { $gt: new Date() } }).project({ session: 1 }).toArray(),
    ]);
    const onlineUserIds = new Set<string>();
    for (const doc of activeSessions) {
      try {
        const parsed = typeof doc.session === 'string' ? (JSON.parse(doc.session) as { userId?: string }) : (doc.session as { userId?: string } | undefined);
        if (parsed?.userId) onlineUserIds.add(String(parsed.userId));
      } catch {
        // Ignore malformed session entry.
      }
    }
    const scopes = departmentScopes(actor); const classes = actor.assignments.filter((entry) => entry.role === 'CLASS_MENTOR' && entry.classId).map((entry) => entry.classId);
    const items = users.map((record) => {
      const assignments = inRole(actor, 'IT_CELL_ADMIN') ? record.assignments : inRole(actor, 'PRINCIPAL') ? record.assignments.filter((entry) => entry.role !== 'IT_CELL_ADMIN') : scopes.length ? record.assignments.filter((entry) => scopes.includes(String(entry.departmentId ?? ''))) : record.assignments.filter((entry) => entry.role === 'STUDENT' && !!entry.classId && classes.includes(entry.classId));
      const idStr = String(record._id);
      return { ...record, _id: idStr, isOnline: onlineUserIds.has(idStr), assignments: assignments.map((assignment) => ({ ...assignment, departmentId: assignment.departmentId ? String(assignment.departmentId) : undefined })) };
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

    const loginId = await uniqueLoginId(input.role, input.displayName);
    const temporaryPassword = generateSixCharPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    const isStudent = input.role === 'STUDENT';
    const account = await User.create({
      loginId,
      displayName: input.displayName,
      email: input.email,
      avatarUrl: input.avatarUrl || input.studentDetails?.avatarUrl || '',
      staffDetails: !isStudent && input.staffDetails ? input.staffDetails : undefined,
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

    if (input.role === 'HOD' && department) {
      await Department.updateOne(
        { _id: department._id, deletedAt: null },
        { $set: { hodUserId: account._id } },
      );
      invalidateHierarchyGraph();
    }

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
            avatarUrl: details?.avatarUrl || input.avatarUrl || '',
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
          if (details?.avatarUrl !== undefined || input.avatarUrl) profileUpdates.avatarUrl = details?.avatarUrl || input.avatarUrl;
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
    const recipientEmail =
      input.email?.trim() ||
      (isStudent ? input.studentDetails?.alternateEmail?.trim() : input.staffDetails?.alternateEmail?.trim()) ||
      undefined;
    const recipientPhone =
      (isStudent ? input.studentDetails?.phone?.trim() : input.staffDetails?.phone?.trim()) || undefined;
    const loginUrl = `${resolveErpPublicUrl()}/erp`;
    const welcomeMessage = [
      `Hello ${input.displayName},`,
      `Your CampusOS ERP (${input.role.replaceAll('_', ' ')}) account has been created.`,
      `Login URL: ${loginUrl}`,
      `Login ID: ${account.loginId}`,
      `Temporary Password: ${temporaryPassword}`,
      isStudent
        ? 'You can sign in directly with these credentials.'
        : 'You will be prompted to set a new password on your first sign-in.',
    ].join('\n');

    const dispatch = recipientEmail
      ? await dispatchAccountNotification({
          recipientName: input.displayName,
          email: recipientEmail,
          phone: recipientPhone,
          subject: 'Your CampusOS ERP Account Credentials',
          message: welcomeMessage,
          preferredChannel: 'email',
        })
      : [];

    invalidateHierarchyGraph();
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ data: { loginId: account.loginId, initialPassword: temporaryPassword, dispatch } });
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
          avatarUrl: input.avatarUrl ?? '',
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
      if (input.avatarUrl !== undefined) studentUser.avatarUrl = input.avatarUrl;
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
        avatarUrl: saved?.avatarUrl ?? input.avatarUrl ?? '',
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
    try {
      await audit(
        actor,
        'PASSWORD_RESET',
        isStudent
          ? 'Generated a 6-character permanent password for student. Active session preserved.'
          : 'Generated a 6-character temporary password (no time expiry until login and change). Active session preserved.',
        String(account._id),
        account.loginId,
      );
    } catch (error) {
      account.passwordHash = oldHash;
      account.mustChangePassword = oldMustChangePassword;
      await account.save();
      throw error;
    }
    const loginUrl = `${resolveErpPublicUrl()}/${isStudent ? 'student' : 'erp'}`;
    const contactEmail = account.email || account.staffDetails?.alternateEmail || undefined;
    let contactPhone = account.staffDetails?.phone || undefined;
    if (!contactPhone && isStudent && account.studentId) {
      const stuProfile = await StudentProfile.findOne({ studentId: account.studentId, deletedAt: null }).select('phone').lean();
      contactPhone = stuProfile?.phone || undefined;
    }
    const preferredChannel = (account.preferredNotificationChannel as 'email' | 'whatsapp' | 'sms' | 'in_app' | undefined) ?? 'email';
    const message = [
      `Hello ${account.displayName},`,
      `Your CampusOS ERP password has been reset by the administrator.`,
      `Login URL: ${loginUrl}`,
      `Login ID: ${account.loginId}`,
      `Temporary Password: ${temporaryPassword}`,
      isStudent
        ? `Please keep your credentials secure.`
        : `Please sign in and update your temporary password. It remains valid until you change it.`,
    ].join('\n');

    const dispatch = await dispatchAccountNotification({
      recipientName: account.displayName,
      email: contactEmail,
      phone: contactPhone,
      subject: 'CampusOS ERP Password Reset — New Credentials',
      message,
      preferredChannel,
    });

    const primaryDispatch = dispatch[0];
    const dispatchSummary = primaryDispatch
      ? ` Alert (${primaryDispatch.channel.toUpperCase()}): ${primaryDispatch.status}${primaryDispatch.detail ? ` (${primaryDispatch.detail})` : ''}.`
      : '';

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        loginId: account.loginId,
        initialPassword: temporaryPassword,
        sessionPreserved: true,
        dispatch,
        message: (isStudent
          ? 'Password reset. Active login session has been preserved.'
          : 'Password reset. Active login session has been preserved, and the temporary password remains valid until the user signs in and updates it.') + dispatchSummary,
      },
    });
  } catch (error) { next(error); }
});

adminRouter.get('/audit-logs', requireAnyRole(...adminRoles), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const { limit, page } = paginationSchema.parse(req.query);
    const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    const filter: Record<string, unknown> = inRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL') ? {} : { actorId: actor.id };
    if (category === 'auth') {
      filter.action = { $in: ['USER_LOGIN', 'USER_LOGOUT'] };
    }
    const items = await AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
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

    // Email notice automatically to active scoped students & faculty when an email provider is configured (non-blocking, capped safely).
    if (
      (input.targetChannel === 'students' || input.targetChannel === 'both') &&
      (process.env.BREVO_API_KEY?.trim() || process.env.EMAIL_WEBHOOK_URL?.trim())
    ) {
      const userQuery: Record<string, unknown> = { status: 'active', deletedAt: null, email: { $ne: '' } };
      if (input.audienceScope === 'department' && input.departmentId) {
        userQuery['assignments.departmentId'] = new mongoose.Types.ObjectId(input.departmentId);
        userQuery['assignments.role'] = { $in: ['STUDENT', 'FACULTY', 'CLASS_MENTOR', 'HOD'] };
      } else if (input.audienceScope === 'class' && input.classId) {
        userQuery['assignments.classId'] = input.classId;
        userQuery['assignments.role'] = { $in: ['STUDENT', 'CLASS_MENTOR', 'FACULTY'] };
      } else {
        userQuery['assignments.role'] = { $in: ['STUDENT', 'FACULTY', 'CLASS_MENTOR', 'HOD'] };
      }
      const portalUrl = `${resolveErpPublicUrl()}/erp`;
      void User.find(userQuery)
        .select('displayName email')
        .limit(250)
        .lean()
        .then((recipients) =>
          Promise.allSettled(
            recipients
              .filter((r) => typeof r.email === 'string' && r.email.includes('@'))
              .map((r) =>
                dispatchAccountNotification({
                  recipientName: r.displayName || 'CampusOS User',
                  email: r.email as string,
                  subject: `[${input.category.toUpperCase()}] ${input.title}`,
                  message: [
                    `Hello ${r.displayName || 'User'},`,
                    input.message,
                    `Open ${portalUrl} for full details.`,
                  ].join('\n\n'),
                  preferredChannel: 'email',
                }),
              ),
          ),
        )
        .catch(() => undefined);
    }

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
          { module: 'Finance Portal (yash-finance)', status: 'connected', note: 'Fee structures, ledgers, receipts, and finance contracts connected.' },
          { module: 'Examination Portal (nishta-exam)', status: 'connected', note: 'Exams, timetables, admit cards, marks, results, and revaluation connected.' },
        ],
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Read persisted global portal controls and module feature toggles from AdminSetting, falling back to safe defaults.
 * Inputs: None.
 * Outputs: Validated PortalControls configuration object.
 * Side Effects: Reads the 'portal-controls' document from MongoDB.
 */
async function readPortalControls(): Promise<PortalControls> {
  const saved = await AdminSetting.findOne({ key: 'portal-controls' }).lean();
  if (!saved || !saved.value || typeof saved.value !== 'object') return DEFAULT_PORTAL_CONTROLS;
  const parsed = portalControlsSchema.safeParse(saved.value);
  return parsed.success ? parsed.data : DEFAULT_PORTAL_CONTROLS;
}

/**
 * Purpose: Report live system health, database ping latency, active session count, role totals, and portal module status for IT Cell Admin.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with database, runtime, counts, and module connection diagnostics.
 * Side Effects: Runs a lightweight MongoDB ping and read-only aggregate counts.
 */
adminRouter.get('/system/health', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const startedAt = Date.now();
    let dbPingMs: number | null = null;
    if (mongoose.connection.db) {
      await mongoose.connection.db.admin().ping();
      dbPingMs = Date.now() - startedAt;
    }

    const dbStateLabels: Record<number, string> = {
      0: 'disconnected',
      1: 'connected',
      2: 'connecting',
      3: 'disconnecting',
    };
    const now = new Date();
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [
      activeSessions,
      activeDepartments,
      totalDepartments,
      activeUsers,
      inactiveUsers,
      roleGroups,
      audit24h,
      audit30d,
      controls,
    ] = await Promise.all([
      User.db.collection('sessions').countDocuments({ expires: { $gt: now } }),
      Department.countDocuments({ status: 'active', deletedAt: null }),
      Department.countDocuments({ deletedAt: null }),
      User.countDocuments({ status: 'active', deletedAt: null }),
      User.countDocuments({ status: 'inactive', deletedAt: null }),
      User.aggregate<{ _id: string; count: number }>([
        { $match: { status: 'active', deletedAt: null } },
        { $unwind: '$assignments' },
        { $group: { _id: '$assignments.role', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      AuditLog.countDocuments({ createdAt: { $gte: dayAgo } }),
      AuditLog.countDocuments({ createdAt: { $gte: monthAgo } }),
      readPortalControls(),
    ]);

    const memory = process.memoryUsage();
    res.json({
      data: {
        checkedAt: now.toISOString(),
        database: {
          state: dbStateLabels[mongoose.connection.readyState] ?? 'unknown',
          pingMs: dbPingMs,
        },
        runtime: {
          uptimeSeconds: Math.floor(process.uptime()),
          memoryRssMb: Math.round((memory.rss / (1024 * 1024)) * 10) / 10,
          heapUsedMb: Math.round((memory.heapUsed / (1024 * 1024)) * 10) / 10,
          nodeVersion: process.version,
        },
        counts: {
          activeSessions,
          activeDepartments,
          totalDepartments,
          activeUsers,
          inactiveUsers,
          auditEvents24h: audit24h,
          auditEvents30d: audit30d,
        },
        roleBreakdown: roleGroups.map((entry) => ({ role: entry._id, count: entry.count })),
        maintenanceMode: controls.maintenanceMode,
        modules: [
          { id: 'admin', name: 'Administration (shivank-admin)', status: 'connected', enabled: true, note: 'Accounts, departments, delegation, audit logs, website CMS, and system controls live.' },
          { id: 'faculty', name: 'Faculty Portal (shivank-faculty)', status: 'connected', enabled: controls.modules.faculty, note: 'Role-adaptive faculty workspace, attendance windows, bindings, and marks connected.' },
          { id: 'student', name: 'Student Portal (dev-student)', status: 'connected', enabled: controls.modules.student, note: 'Student profiles, attendance, courses, and gate passes connected.' },
          { id: 'library', name: 'Library Portal (saurabh-library)', status: 'connected', enabled: controls.modules.library, note: 'Catalog, circulation, fines, and resources connected.' },
          { id: 'parent', name: 'Parent Portal (shivank-parent)', status: 'connected', enabled: controls.modules.parent, note: 'Verified guardian links and read-only parent views connected.' },
          { id: 'exam', name: 'Examination Portal (nishta-exam)', status: 'connected', enabled: controls.modules.exam, note: 'Exams, timetables, admit cards, marks, results, and revaluation connected.' },
          { id: 'finance', name: 'Finance Portal (yash-finance)', status: 'connected', enabled: controls.modules.finance, note: 'Fee structures, ledgers, receipts, and finance contracts connected.' },
          { id: 'comm', name: 'Communication Desk (communication)', status: 'connected', enabled: controls.modules.comm, note: 'Live department-isolated messaging, class groups, and official broadcasts connected.' },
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
 * Purpose: List active authenticated sessions grouped by user account without exposing raw session IDs or cookies.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON array of active user session summaries sorted by latest expiry.
 * Side Effects: Reads active session documents from MongoDB 'sessions' collection.
 */
adminRouter.get('/system/sessions', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const actor = actorFrom(res);
    const now = new Date();
    const rawSessions = await User.db.collection('sessions')
      .find({ expires: { $gt: now } })
      .project({ session: 1, expires: 1 })
      .toArray();

    const grouped = new Map<string, { sessionCount: number; earliestExpiry: Date; latestExpiry: Date }>();
    for (const doc of rawSessions) {
      if (typeof doc.session !== 'string') continue;
      let userId: string | undefined;
      try {
        const parsed = JSON.parse(doc.session) as { userId?: unknown };
        if (typeof parsed.userId === 'string' && idSchema.safeParse(parsed.userId).success) {
          userId = parsed.userId;
        }
      } catch {
        continue;
      }
      if (!userId) continue;
      const expiry = doc.expires instanceof Date ? doc.expires : new Date(String(doc.expires ?? now.toISOString()));
      const current = grouped.get(userId);
      if (!current) {
        grouped.set(userId, { sessionCount: 1, earliestExpiry: expiry, latestExpiry: expiry });
      } else {
        current.sessionCount += 1;
        if (expiry < current.earliestExpiry) current.earliestExpiry = expiry;
        if (expiry > current.latestExpiry) current.latestExpiry = expiry;
      }
    }

    const userIds = Array.from(grouped.keys());
    const users = userIds.length
      ? await User.find({ _id: { $in: userIds } })
        .select('loginId displayName status assignments.role')
        .lean()
      : [];
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    const items = userIds.map((userId) => {
      const info = grouped.get(userId)!;
      const account = userMap.get(userId);
      return {
        userId,
        loginId: account?.loginId ?? 'UNKNOWN',
        displayName: account?.displayName ?? 'Removed account',
        status: account?.status ?? 'inactive',
        roles: account?.assignments.map((entry) => entry.role) ?? [],
        sessionCount: info.sessionCount,
        earliestExpiry: info.earliestExpiry.toISOString(),
        latestExpiry: info.latestExpiry.toISOString(),
        isCurrentUser: userId === actor.id,
      };
    }).sort((a, b) => b.latestExpiry.localeCompare(a.latestExpiry));

    res.json({ data: { items, totalSessions: rawSessions.length } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Force-logout a target user by revoking all of their active sessions in MongoDB.
 * Inputs: Target userId route param from an authenticated IT_CELL_ADMIN request.
 * Outputs: JSON confirmation containing revoked user metadata.
 * Side Effects: Deletes matching documents from MongoDB 'sessions' collection and writes an AuditLog entry.
 */
adminRouter.post('/system/sessions/:userId/revoke', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.userId).success) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const actor = actorFrom(res);
    const targetUserId = req.params.userId;
    if (targetUserId === actor.id) {
      res.status(400).json({ error: 'Cannot force-logout your own active session here. Use Sign out instead.' });
      return;
    }
    const account = await User.findById(targetUserId).select('loginId displayName').lean();
    await deleteUserSessions(targetUserId);
    await audit(
      actor,
      'USER_SESSIONS_REVOKED',
      `Revoked all active sessions for ${account?.loginId ?? targetUserId}.`,
      targetUserId,
      account?.loginId ?? targetUserId,
    );
    res.json({ data: { userId: targetUserId, revoked: true } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Retrieve persisted global portal controls and maintenance settings for IT Cell Admin.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with PortalControls configuration.
 * Side Effects: Reads from AdminSetting collection.
 */
adminRouter.get('/system/settings', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const controls = await readPortalControls();
    res.json({ data: controls });
  } catch (error) { next(error); }
});

/**
 * Purpose: Persist updated global portal controls, module enable/disable toggles, and maintenance mode settings.
 * Inputs: Authenticated IT_CELL_ADMIN Express request with PortalControls JSON body.
 * Outputs: JSON payload echoing the persisted PortalControls configuration.
 * Side Effects: Upserts 'portal-controls' in AdminSetting and writes an AuditLog record.
 */
adminRouter.put('/system/settings', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const controls = portalControlsSchema.parse(req.body);
    await AdminSetting.findOneAndUpdate(
      { key: 'portal-controls' },
      { $set: { value: controls, updatedBy: actor.id } },
      { upsert: true, new: true, runValidators: true },
    );
    await audit(
      actor,
      'PORTAL_CONTROLS_UPDATED',
      `Updated global portal controls (maintenanceMode: ${controls.maintenanceMode ? 'on' : 'off'}).`,
      undefined,
      'portal-controls',
      { maintenanceMode: controls.maintenanceMode, modules: controls.modules },
    );
    res.json({ data: controls });
  } catch (error) { next(error); }
});

const errorResolveSchema = z.object({
  resolved: z.boolean(),
  resolutionNote: z.string().trim().max(300).optional().default(''),
}).strict();
const restoreRecordSchema = z.object({
  entityType: z.enum(['user', 'department']),
  id: idSchema,
  reason: z.string().trim().min(4).max(300),
}).strict();

/**
 * Purpose: Query sanitized API error events with optional module, statusCode, and resolved filters for IT Cell Admin.
 * Inputs: Authenticated IT_CELL_ADMIN Express request with optional query filters.
 * Outputs: JSON payload containing matching incidents and 24-hour unresolved counts by module.
 * Side Effects: Read-only query on SystemErrorEvent collection.
 */
adminRouter.get('/system/errors', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const { limit, page } = paginationSchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.module === 'string' && SYSTEM_ERROR_MODULES.includes(req.query.module as (typeof SYSTEM_ERROR_MODULES)[number])) {
      filter.module = req.query.module;
    }
    if (req.query.resolved === 'true') filter.resolved = true;
    if (req.query.resolved === 'false') filter.resolved = false;
    if (typeof req.query.statusCode === 'string' && /^\d{3}$/.test(req.query.statusCode)) {
      filter.statusCode = Number(req.query.statusCode);
    }

    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [items, total, moduleSummary] = await Promise.all([
      SystemErrorEvent.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      SystemErrorEvent.countDocuments(filter),
      SystemErrorEvent.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: dayAgo }, resolved: false } },
        { $group: { _id: '$module', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
    ]);

    res.json({
      data: {
        items: items.map((entry) => ({
          id: String(entry._id),
          requestId: entry.requestId,
          module: entry.module,
          method: entry.method,
          path: entry.path,
          statusCode: entry.statusCode,
          errorType: entry.errorType,
          messageSummary: entry.messageSummary,
          actorLoginId: entry.actorLoginId ?? null,
          resolved: entry.resolved,
          resolvedAt: entry.resolvedAt ? entry.resolvedAt.toISOString() : null,
          resolutionNote: entry.resolutionNote ?? '',
          createdAt: entry.createdAt.toISOString(),
        })),
        total,
        page,
        pages: Math.max(1, Math.ceil(total / limit)),
        unresolvedLast24hByModule: moduleSummary.map((row) => ({ module: row._id, count: row.count })),
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Mark a persisted SystemErrorEvent incident as resolved or reopened with an optional note.
 * Inputs: Incident ID route param and validated errorResolveSchema JSON body from IT_CELL_ADMIN.
 * Outputs: JSON confirmation of updated incident resolution state.
 * Side Effects: Updates SystemErrorEvent document and records an AuditLog entry.
 */
adminRouter.patch('/system/errors/:id/resolve', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid error event ID.' });
      return;
    }
    const actor = actorFrom(res);
    const input = errorResolveSchema.parse(req.body);
    const updated = await SystemErrorEvent.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          resolved: input.resolved,
          resolvedBy: input.resolved ? actor.id : null,
          resolvedAt: input.resolved ? new Date() : null,
          resolutionNote: input.resolved ? input.resolutionNote : '',
        },
      },
      { new: true },
    ).lean();
    if (!updated) {
      res.status(404).json({ error: 'Error event not found.' });
      return;
    }
    await audit(
      actor,
      input.resolved ? 'INCIDENT_RESOLVED' : 'INCIDENT_REOPENED',
      `${input.resolved ? 'Resolved' : 'Reopened'} error event ${updated.requestId} (${updated.module}).`,
      String(updated._id),
      updated.requestId,
      { module: updated.module, statusCode: updated.statusCode },
    );
    res.json({
      data: {
        id: String(updated._id),
        resolved: updated.resolved,
        resolvedAt: updated.resolvedAt ? updated.resolvedAt.toISOString() : null,
        resolutionNote: updated.resolutionNote ?? '',
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Aggregate pending or stuck operational requests across Student, Library, and Parent portals sorted oldest-first.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with unified escalation queue and per-portal counts.
 * Side Effects: Read-only queries against GatepassRequest, BookRequest, GuardianStudentLink, and GuardianInquiry.
 */
adminRouter.get('/system/escalations', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const now = new Date();
    const [gatepasses, bookRequests, guardianLinks, inquiries] = await Promise.all([
      GatepassRequest.find({ status: 'pending', deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
      BookRequest.find({ status: 'pending', deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
      GuardianStudentLink.find({ verificationStatus: 'pending', deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
      GuardianInquiry.find({ status: { $in: ['open', 'in_review'] }, deletedAt: null }).sort({ createdAt: 1 }).limit(40).lean(),
    ]);

    const items = [
      ...gatepasses.map((g) => ({
        id: String(g._id),
        portal: 'student' as const,
        type: 'Gate pass request',
        reference: g.studentId,
        summary: `${g.passType.replaceAll('_', ' ')} to ${g.destination}`,
        status: g.status,
        createdAt: g.createdAt.toISOString(),
        ageHours: computeAgeHours(g.createdAt, now),
      })),
      ...bookRequests.map((b) => ({
        id: String(b._id),
        portal: 'library' as const,
        type: 'Library book request',
        reference: b.requestCode,
        summary: `${b.requestType} request by ${b.borrowerLoginId}`,
        status: b.status,
        createdAt: b.createdAt.toISOString(),
        ageHours: computeAgeHours(b.createdAt, now),
      })),
      ...guardianLinks.map((l) => ({
        id: String(l._id),
        portal: 'parent' as const,
        type: 'Guardian verification',
        reference: l.studentId,
        summary: `${l.relationship.replaceAll('_', ' ')} link (${l.parentProfileId})`,
        status: l.verificationStatus,
        createdAt: l.createdAt.toISOString(),
        ageHours: computeAgeHours(l.createdAt, now),
      })),
      ...inquiries.map((q) => ({
        id: String(q._id),
        portal: 'parent' as const,
        type: 'Guardian inquiry',
        reference: q.studentId,
        summary: q.subject,
        status: q.status,
        createdAt: q.createdAt.toISOString(),
        ageHours: computeAgeHours(q.createdAt, now),
      })),
    ].sort((a, b) => b.ageHours - a.ageHours);

    res.json({
      data: {
        items,
        counts: {
          student: gatepasses.length,
          library: bookRequests.length,
          parent: guardianLinks.length + inquiries.length,
          staleOver24h: items.filter((item) => item.ageHours >= 24).length,
          total: items.length,
        },
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: List soft-deleted User and Department records eligible for administrative recovery.
 * Inputs: Authenticated IT_CELL_ADMIN Express request.
 * Outputs: JSON payload with soft-deleted user and department arrays.
 * Side Effects: Read-only queries on User and Department collections.
 */
adminRouter.get('/system/deleted', requireAnyRole('IT_CELL_ADMIN'), async (_req, res, next) => {
  try {
    const [users, departments] = await Promise.all([
      User.find({ deletedAt: { $ne: null } })
        .select('loginId displayName status deletedAt deletionReason assignments.role')
        .sort({ deletedAt: -1 })
        .limit(50)
        .lean(),
      Department.find({ deletedAt: { $ne: null } })
        .select('code name status deletedAt')
        .sort({ deletedAt: -1 })
        .limit(50)
        .lean(),
    ]);

    res.json({
      data: {
        users: users.map((u) => ({
          id: String(u._id),
          entityType: 'user' as const,
          label: u.loginId,
          name: u.displayName,
          roles: u.assignments.map((entry) => entry.role),
          deletedAt: u.deletedAt ? u.deletedAt.toISOString() : null,
          reason: u.deletionReason ?? '',
        })),
        departments: departments.map((d) => ({
          id: String(d._id),
          entityType: 'department' as const,
          label: d.code,
          name: d.name,
          roles: [] as string[],
          deletedAt: d.deletedAt ? d.deletedAt.toISOString() : null,
          reason: '',
        })),
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Restore a soft-deleted User or Department record with a mandatory audit reason.
 * Inputs: Authenticated IT_CELL_ADMIN request containing { entityType, id, reason }.
 * Outputs: JSON confirmation of restored record.
 * Side Effects: Clears deletedAt/deletedBy/deletionReason on the target document and writes an AuditLog entry.
 */
adminRouter.post('/system/restore', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const input = restoreRecordSchema.parse(req.body);
    if (input.entityType === 'user') {
      const updated = await User.findOneAndUpdate(
        { _id: input.id, deletedAt: { $ne: null } },
        { $set: { deletedAt: null, deletedBy: null, deletionReason: null, status: 'active' } },
        { new: true, runValidators: true },
      ).select('loginId displayName').lean();
      if (!updated) {
        res.status(404).json({ error: 'Deleted user account not found.' });
        return;
      }
      invalidateHierarchyGraph();
      await audit(
        actor,
        'RECORD_RESTORED',
        `Restored user account ${updated.loginId}. Reason: ${input.reason}`,
        String(updated._id),
        updated.loginId,
        { entityType: 'user', reason: input.reason },
      );
      res.json({ data: { entityType: 'user', id: String(updated._id), label: updated.loginId, restored: true } });
      return;
    }

    const updated = await Department.findOneAndUpdate(
      { _id: input.id, deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedBy: null, status: 'active' } },
      { new: true, runValidators: true },
    ).select('code name').lean();
    if (!updated) {
      res.status(404).json({ error: 'Deleted department not found.' });
      return;
    }
    invalidateHierarchyGraph();
    await audit(
      actor,
      'RECORD_RESTORED',
      `Restored department ${updated.code}. Reason: ${input.reason}`,
      String(updated._id),
      updated.code,
      { entityType: 'department', reason: input.reason },
    );
    res.json({ data: { entityType: 'department', id: String(updated._id), label: updated.code, restored: true } });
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

/**
 * Purpose: Fetch full profile details and photo for any non-student or student user within actor scope.
 * Inputs: User ObjectId param.
 * Outputs: JSON with displayName, email, avatarUrl, staffDetails, and assignments.
 * Side Effects: Queries User collection.
 */
adminRouter.get('/users/:id/details', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid account ID.' }); return; }
    const actor = actorFrom(res);
    const account = await User.findOne({ _id: req.params.id, deletedAt: null }).select('-passwordHash').lean();
    if (!account || !await canManageTarget(actor, account.assignments.map((entry) => ({ role: entry.role, departmentId: entry.departmentId, classId: entry.classId })))) {
      res.status(404).json({ error: 'Account not found in your authorized scope.' });
      return;
    }
    res.json({
      data: {
        _id: String(account._id),
        loginId: account.loginId,
        displayName: account.displayName,
        email: account.email ?? '',
        avatarUrl: account.avatarUrl ?? '',
        staffDetails: account.staffDetails ?? {},
        status: account.status,
      },
    });
  } catch (error) { next(error); }
});

/**
 * Purpose: Update profile photo and full staff/role details for a user within actor scope.
 * Inputs: User ObjectId param and { displayName, email, avatarUrl, staffDetails }.
 * Outputs: Updated user summary JSON.
 * Side Effects: Updates User document and writes ACCOUNT_DETAILS_UPDATED to AuditLog.
 */
adminRouter.put('/users/:id/details', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid account ID.' }); return; }
    const actor = actorFrom(res);
    const account = await User.findOne({ _id: req.params.id, deletedAt: null });
    if (!account || !await canManageTarget(actor, account.assignments.map((entry) => ({ role: entry.role, departmentId: entry.departmentId, classId: entry.classId })))) {
      res.status(404).json({ error: 'Account not found in your authorized scope.' });
      return;
    }
    const patchSchema = z.object({
      displayName: z.string().trim().min(2).max(120),
      email: z.string().trim().email().max(254).optional().or(z.literal('')).default(''),
      avatarUrl: safeAvatarSchema.optional().default(''),
      staffDetails: staffDetailsSchema.optional(),
    }).strict();
    const input = patchSchema.parse(req.body ?? {});
    account.displayName = input.displayName;
    account.email = input.email || undefined;
    account.avatarUrl = input.avatarUrl;
    if (input.staffDetails) {
      account.staffDetails = input.staffDetails;
    }
    await account.save();
    await audit(actor, 'ACCOUNT_DETAILS_UPDATED', 'Updated account details and photo.', String(account._id), account.loginId);
    res.json({
      data: {
        _id: String(account._id),
        loginId: account.loginId,
        displayName: account.displayName,
        email: account.email ?? '',
        avatarUrl: account.avatarUrl ?? '',
        staffDetails: account.staffDetails ?? {},
      },
    });
  } catch (error) { next(error); }
});

adminRouter.use('/examinations', examAdminRouter);
adminRouter.use('/faculty-replacements', facultyReplacementRouter);
adminRouter.use('/faculty-account-requests', facultyAccountRequestAdminRouter);

export const ADMIN_MODULE_ROLES = adminRoles;
