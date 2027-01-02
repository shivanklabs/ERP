import bcrypt from 'bcryptjs';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { actorFrom, deleteUserSessions, requireAnyRole, requireAuthenticated, requireStepUpAuth, type Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { sessionOpt, withTransaction } from '../../../../shared/auth/backend/transaction.js';
import { AdminSetting } from '../../database/models/AdminSetting.js';
import { academicAdminRouter } from './academicAdminRoutes.js';
import { academicStructureRouter } from './academicStructureRoutes.js';
import { adminSystemRouter } from './adminSystemRoutes.js';
import { examAdminRouter } from './examAdminRoutes.js';
import { facultyReplacementRouter } from './facultyReplacementRoutes.js';
import { facultyAccountRequestAdminRouter } from './facultyAccountRequestRoutes.js';
import { websiteAdminRouter } from './websiteAdminRoutes.js';
import { AuditLog } from '../../database/models/AuditLog.js';
import { Department } from '../../database/models/Department.js';
import { USER_ROLES, User, type UserRole } from '../../database/models/User.js';
import { disconnectUserSockets } from '../../../communication/backend/src/wsHub.js';
import {
  AttendanceRecord,
  CourseOffering,
  Program,
  StudentEnrollment,
  StudentProfile,
  TimetableSlot,
  formatUsernameLoginId,
  generateTempPassword,
  getDepartmentCatalogCounts,
  getDepartmentCatalogDetail,
} from '../../../../shared/academics-core/index.js';
import { GatepassRequest } from '../../../dev-student/database/models/GatepassRequest.js';
import { StudentAnnouncement } from '../../../dev-student/database/models/StudentAnnouncement.js';
import { CourseTeachingBinding } from '../../../shivank-faculty/database/models/CourseTeachingBinding.js';
import { Examination } from '../../../nishta-exam/database/models/Examination.js';
import { Invoice as FinanceInvoice } from '../../../yash-finance/database/models.js';
import { loadFacultyAccessPolicy, saveFacultyAccessPolicy } from '../../../shivank-faculty/backend/src/facultyService.js';
import { ROLE_HIERARCHY_RANK } from '../../../shivank-faculty/shared/contracts.js';
import { GuardianStudentLink } from '../../../shivank-parent/database/models/GuardianStudentLink.js';
import { ParentNotification } from '../../../shivank-parent/database/models/ParentNotification.js';
import { resolveErpPublicUrl } from '../../../../shared/utils/dispatchNotification.js';
import { enqueueNotificationOutbox } from '../../../../shared/utils/notificationOutbox.js';
import { invalidateHierarchyGraph } from '../../../../shared/auth/backend/hierarchyGraph.js';
import { superAdminDataRouter } from './superAdminDataRoutes.js';
import { controlPlaneRouter } from './controlPlaneRoutes.js';
import {
  adminRequestHasValidCsrf,
  buildDefaultAcademicWindow,
  canAccessStudentScope,
  canManageTarget as canManageAssignments,
  canPublishAnnouncementScope,
  evaluateTestPurgeGuard,
  isDeliverableEmailDomain,
  studentDetailsAllowedForRole,
  studentIdAllowedForRole,
} from './securityPolicy.js';

export const adminRouter = Router();

/**
 * Purpose: Generate a consistent 10-character unambiguous temporary password via shared helper.
 * Inputs: None.
 * Outputs: 10-character password string.
 * Side Effects: None.
 */
function generateSixCharPassword(): string {
  return generateTempPassword();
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
  programId: idSchema.optional().or(z.literal('')),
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
  programId: idSchema.optional().or(z.literal('')),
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

adminRouter.use(requireAuthenticated);
adminRouter.use((req, res, next) => {
  if (!adminRequestHasValidCsrf(req.method, req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Security token expired. Refresh and try again.' }); return;
  }
  next();
});
adminRouter.use('/website', websiteAdminRouter);
adminRouter.use(academicAdminRouter);
adminRouter.use(academicStructureRouter);
adminRouter.use(adminSystemRouter);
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
 * Purpose: Allocate a readable, unique username-style loginId (e.g. SAURABH101, RAJESH101) for students, faculty, and staff.
 * Inputs: Target UserRole, optional displayName, and optional context (unused legacy signature preserved).
 * Outputs: Unique uppercase username loginId string (case-insensitive at login, so Saurabh101 / saurabh101 both work).
 * Side Effects: Queries User collection to find the next available numeric suffix starting at 101.
 */
async function uniqueLoginId(
  role: UserRole,
  displayName?: string,
  _context?: { departmentId?: string; programCode?: string; admissionYear?: number },
): Promise<string> {
  const fallbackByRole: Record<UserRole, string> = {
    IT_CELL_ADMIN: 'ADMIN',
    PRINCIPAL: 'PRINCIPAL',
    DEAN: 'DEAN',
    HOD: 'HOD',
    EXAM_ADMIN: 'EXAM',
    FACULTY: 'FACULTY',
    CLASS_MENTOR: 'MENTOR',
    STUDENT: 'STUDENT',
    PARENT: 'PARENT',
    STAFF: 'STAFF',
  };
  const fallback = fallbackByRole[role] ?? 'USER';
  const seed = formatUsernameLoginId(displayName, [], fallback);
  const stem = seed.replace(/\d+$/, '');
  const existing = await User.find({ loginId: { $regex: `^${stem}\\d+$` } }).select('loginId').lean();
  const existingIds = existing.map((u) => u.loginId);
  const candidate = formatUsernameLoginId(displayName, existingIds, fallback);
  if (!(await User.exists({ loginId: candidate }))) return candidate;

  for (let suffix = 101; suffix <= 9999; suffix += 1) {
    const next = `${stem}${suffix}`;
    if (!(await User.exists({ loginId: next }))) return next;
  }
  throw new Error('Could not allocate a unique username login ID.');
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
    }

    const [students, faculty, departments, coursesCount, activeExamsCount, recentActivity, scopedStudentIds] = await Promise.all([
      User.countDocuments(studentFilter),
      User.countDocuments(facultyFilter),
      Department.countDocuments(departmentFilter),
      CourseOffering.countDocuments(courseFilter).catch(() => 0),
      Examination.countDocuments(examFilter).catch(() => 0),
      AuditLog.find(collegeWide ? {} : { actorId: actor.id }).sort({ createdAt: -1 }).limit(8).lean(),
      collegeWide
        ? Promise.resolve<string[] | null>(null)
        : StudentProfile.distinct('studentId', { departmentId: { $in: scopes }, deletedAt: null }),
    ]);

    if (scopedStudentIds) {
      attendanceFilter.studentId = { $in: scopedStudentIds };
      invoiceFilter.studentId = { $in: scopedStudentIds };
    }

    const [attendanceAgg, financeAgg] = await Promise.all([
      AttendanceRecord.aggregate<{ totalClasses: number; attendedClasses: number }>([
        { $match: attendanceFilter },
        { $group: { _id: null, totalClasses: { $sum: '$totalClasses' }, attendedClasses: { $sum: '$attendedClasses' } } },
      ]).catch(() => [] as Array<{ totalClasses: number; attendedClasses: number }>),
      FinanceInvoice.aggregate<{ invoiceCount: number; totalCollectedPaise: number; totalPendingPaise: number }>([
        { $match: invoiceFilter },
        {
          $project: {
            billedPaise: { $max: [0, { $subtract: [{ $ifNull: ['$grossPaise', 0] }, { $ifNull: ['$scholarshipPaise', 0] }] }] },
            paidPaise: { $sum: { $ifNull: ['$receipts.amountPaise', []] } },
          },
        },
        {
          $group: {
            _id: null,
            invoiceCount: { $sum: 1 },
            totalCollectedPaise: { $sum: '$paidPaise' },
            totalPendingPaise: { $sum: { $max: [0, { $subtract: ['$billedPaise', '$paidPaise'] }] } },
          },
        },
      ]).catch(() => [] as Array<{ invoiceCount: number; totalCollectedPaise: number; totalPendingPaise: number }>),
    ]);

    const attTotals = attendanceAgg[0];
    const attendancePct =
      attTotals && attTotals.totalClasses > 0
        ? Math.round((attTotals.attendedClasses / attTotals.totalClasses) * 1000) / 10
        : null;

    const finTotals = financeAgg[0];
    const invoiceCount = finTotals?.invoiceCount ?? 0;
    const feeCollectionRupees = Math.round((finTotals?.totalCollectedPaise ?? 0) / 100);
    const pendingFeesRupees = Math.round((finTotals?.totalPendingPaise ?? 0) / 100);

    res.json({ data: {
      students: { value: students, note: 'Active student accounts across authorized scope.' },
      faculty: { value: faculty, note: 'Active faculty accounts' },
      departments: { value: departments, note: 'Active departments' },
      courses: { value: coursesCount, note: 'Active course offerings' },
      feeCollection: { value: feeCollectionRupees, note: `Collected across ${invoiceCount} active invoice(s) (Pending: ₹${pendingFeesRupees.toLocaleString('en-IN')}).` },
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
    res.setHeader('Cache-Control', 'private, max-age=30');
    const ids = records.map((record) => record._id);
    const hodIds = records.map((record) => record.hodUserId).filter(Boolean);
    const hoods = hodIds.length ? await User.find({ _id: { $in: hodIds }, status: 'active', deletedAt: null }).select('displayName').lean() : [];
    const [facultyCounts, catalogCounts, deanUsers] = await Promise.all([
      ids.length
        ? User.aggregate([{ $match: { status: 'active', deletedAt: null } }, { $unwind: '$assignments' }, { $match: { 'assignments.role': 'FACULTY', 'assignments.departmentId': { $in: ids } } }, { $group: { _id: '$assignments.departmentId', count: { $sum: 1 } } }])
        : Promise.resolve([]),
      getDepartmentCatalogCounts(ids),
      ids.length
        ? User.find({
            status: 'active',
            deletedAt: null,
            assignments: { $elemMatch: { role: 'DEAN', departmentId: { $in: ids } } },
          })
            .select('displayName assignments')
            .lean()
        : Promise.resolve([]),
    ]);
    res.json({
      data: {
        items: records.map((record) => {
          const rid = String(record._id);
          const counts = catalogCounts.get(rid);
          const deanNames = deanUsers
            .filter((u) => (u.assignments ?? []).some((a) => a.role === 'DEAN' && String(a.departmentId ?? '') === rid))
            .map((u) => u.displayName);
          return {
            ...record,
            _id: rid,
            hodName: hoods.find((hod) => String(hod._id) === String(record.hodUserId))?.displayName,
            deanNames,
            facultyCount: facultyCounts.find((item) => String(item._id) === rid)?.count ?? 0,
            programCount: counts?.programCount ?? 0,
            classCount: counts?.classCount ?? 0,
            studentCount: counts?.studentCount ?? 0,
            courseCount: counts?.courseCount ?? 0,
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

/**
 * Purpose: Soft-delete (archive) a Department without destroying linked courses, faculty, or student history.
 * Inputs: Department ObjectId param.
 * Outputs: JSON { data: { archived: true, id, code } }.
 * Side Effects: Sets deletedAt & status='inactive', invalidates hierarchy cache, and writes DEPARTMENT_ARCHIVED AuditLog.
 */
adminRouter.delete('/departments/:id', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const actor = actorFrom(res);
    const archived = await Department.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null },
      { $set: { deletedAt: new Date(), status: 'inactive' } },
      { new: true },
    ).lean();
    if (!archived) { res.status(404).json({ error: 'Department not found.' }); return; }
    invalidateHierarchyGraph();
    await audit(actor, 'DEPARTMENT_ARCHIVED', `Archived department ${archived.code}.`, String(archived._id), archived.code);
    res.json({ data: { archived: true, id: String(archived._id), code: archived.code } });
  } catch (error) { next(error); }
});

/**
 * Purpose: Restore a previously archived Department (10s Undo support).
 * Inputs: Department ObjectId param.
 * Outputs: JSON { data: { restored: true, id, code } }.
 * Side Effects: Clears deletedAt & sets status='active', invalidates hierarchy cache, and writes DEPARTMENT_RESTORED AuditLog.
 */
adminRouter.post('/departments/:id/restore', requireAnyRole('IT_CELL_ADMIN', 'PRINCIPAL'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) { res.status(400).json({ error: 'Invalid department ID.' }); return; }
    const actor = actorFrom(res);
    const restored = await Department.findOneAndUpdate(
      { _id: req.params.id, deletedAt: { $ne: null } },
      { $set: { deletedAt: null, status: 'active' } },
      { new: true },
    ).lean();
    if (!restored) { res.status(404).json({ error: 'Archived department not found.' }); return; }
    invalidateHierarchyGraph();
    await audit(actor, 'DEPARTMENT_RESTORED', `Restored department ${restored.code}.`, String(restored._id), restored.code);
    res.json({ data: { restored: true, id: String(restored._id), code: restored.code } });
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
    const [staffUsers, bindingRows] = await Promise.all([
      User.find({
        status: 'active',
        deletedAt: null,
        assignments: { $elemMatch: { role: { $in: ['DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'] }, departmentId: deptId } },
      })
        .select('_id loginId displayName email avatarUrl status assignments staffDetails')
        .sort({ displayName: 1 })
        .limit(250)
        .lean(),
      CourseTeachingBinding.find({ departmentId: deptId, status: 'active', deletedAt: null })
        .select('courseOfferingId classId section currentFacultyUserId')
        .lean(),
    ]);

    const missingBindingUserIds = Array.from(
      new Set(
        bindingRows
          .map((b) => String(b.currentFacultyUserId))
          .filter((uid) => !staffUsers.some((u) => String(u._id) === uid)),
      ),
    );
    const extraUsers = missingBindingUserIds.length
      ? await User.find({ _id: { $in: missingBindingUserIds }, deletedAt: null })
          .select('_id loginId displayName email')
          .lean()
      : [];
    const userById = new Map<string, { displayName: string; loginId: string; email: string }>();
    for (const u of [...staffUsers, ...extraUsers]) {
      userById.set(String(u._id), { displayName: u.displayName, loginId: u.loginId, email: u.email ?? '' });
    }

    const catalog = await getDepartmentCatalogDetail(String(department._id), {
      facultyUsers: staffUsers.map((u) => {
        const deptAssignments = (u.assignments ?? []).filter(
          (a) => ['DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'].includes(a.role) && String(a.departmentId ?? '') === String(deptId),
        );
        return {
          _id: String(u._id),
          loginId: u.loginId,
          displayName: u.displayName,
          email: u.email ?? '',
          avatarUrl: u.avatarUrl ?? '',
          status: u.status,
          roles: Array.from(new Set(deptAssignments.map((a) => a.role))),
          classIds: deptAssignments
            .filter((a) => a.role === 'CLASS_MENTOR' && typeof a.classId === 'string' && a.classId.trim())
            .map((a) => a.classId!.trim().toUpperCase()),
          staffDetails: u.staffDetails ?? {},
        };
      }),
      bindings: bindingRows.map((b) => {
        const u = userById.get(String(b.currentFacultyUserId));
        return {
          courseOfferingId: String(b.courseOfferingId),
          classId: b.classId,
          section: b.section ?? 'A',
          currentFacultyUserId: String(b.currentFacultyUserId),
          facultyName: u?.displayName ?? 'Assigned Faculty',
          facultyLoginId: u?.loginId ?? '',
          facultyEmail: u?.email ?? '',
        };
      }),
    });

    if (!catalog) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    res.json({ data: catalog });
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
 * Purpose: Resolve a student's canonical Program ref strictly within their department from explicit programId or program text.
 * Inputs: department ObjectId, optional explicit programId string, optional legacy program label string, optional txSession.
 * Outputs: Object containing matched programId (or null) and canonical program label string.
 * Side Effects: Read-only query on Program collection.
 */
async function resolveDepartmentProgram(params: {
  departmentId: mongoose.Types.ObjectId;
  programId?: string;
  programLabel?: string;
}): Promise<{ programId: mongoose.Types.ObjectId | null; programName: string }> {
  const explicitId = params.programId?.trim();
  if (explicitId && mongoose.Types.ObjectId.isValid(explicitId)) {
    const matched = await Program.findOne({
      _id: new mongoose.Types.ObjectId(explicitId),
      departmentId: params.departmentId,
      deletedAt: null,
    })
      .select('_id code name')
      .lean();
    if (matched) {
      return { programId: new mongoose.Types.ObjectId(String(matched._id)), programName: matched.name };
    }
  }
  const label = params.programLabel?.trim();
  if (label) {
    const safeLabel = escapeRegex(label);
    const byText = await Program.findOne({
      departmentId: params.departmentId,
      deletedAt: null,
      $or: [
        { code: new RegExp(`^${safeLabel}$`, 'i') },
        { name: new RegExp(`^${safeLabel}$`, 'i') },
      ],
    })
      .select('_id code name')
      .lean();
    if (byText) {
      return { programId: new mongoose.Types.ObjectId(String(byText._id)), programName: byText.name };
    }
    return { programId: null, programName: label };
  }
  return { programId: null, programName: 'B.Tech' };
}

/**
 * Purpose: Idempotently auto-enroll a student into all active CourseOffering rows matching their classId and semester.
 * Inputs: studentId, departmentId, optional programId, normalized classId, semester, optional Mongoose ClientSession.
 * Outputs: Count of active matched CourseOffering rows synced into StudentEnrollment.
 * Side Effects: Performs bulkWrite $setOnInsert upserts on StudentEnrollment collection.
 */
async function autoEnrollStudentInClassCourses(params: {
  studentId: string;
  departmentId: mongoose.Types.ObjectId;
  programId: mongoose.Types.ObjectId | null;
  classId: string;
  semester: number;
  txSession?: mongoose.ClientSession | null;
}): Promise<number> {
  const offerings = await CourseOffering.find({
    classId: params.classId,
    semester: params.semester,
    deletedAt: null,
    $or: [{ departmentId: params.departmentId }, { departmentId: null }],
  })
    .select('_id courseCode semester')
    .session(params.txSession ?? null)
    .lean();
  if (!offerings.length) return 0;

  await StudentEnrollment.bulkWrite(
    offerings.map((offering) => ({
      updateOne: {
        filter: { studentId: params.studentId, courseOfferingId: offering._id },
        update: {
          $setOnInsert: {
            studentId: params.studentId,
            departmentId: params.departmentId,
            programId: params.programId,
            courseOfferingId: offering._id,
            courseCode: offering.courseCode,
            semester: offering.semester,
            status: 'enrolled',
            deletedAt: null,
          },
        },
        upsert: true,
      },
    })),
    params.txSession ? { session: params.txSession } : undefined,
  );
  return offerings.length;
}

/**
 * Purpose: Provision a user account (and canonical StudentProfile when creating a STUDENT with a department).
 * Inputs: HTTP request containing userSchema fields and optional studentDetails.
 * Outputs: HTTP 201 JSON with generated loginId and one-time temporary password.
 * Side Effects: Creates User, optionally creates/links StudentProfile, auto-enrolls matching courses, and writes ACCOUNT_CREATED audit log.
 */
adminRouter.post('/users', requireAnyRole(...adminRoles, 'CLASS_MENTOR'), async (req, res, next) => {
  try {
    const input = userSchema.parse(req.body); const actor = actorFrom(res);
    if (!studentIdAllowedForRole(input.role, input.studentId)) { res.status(400).json({ error: 'Student ID may only be set on a student account.' }); return; }
    if (!studentDetailsAllowedForRole(input.role, input.studentDetails)) { res.status(400).json({ error: 'Student profile details may only be set on a student account.' }); return; }
    if (input.role === 'STUDENT' && !input.classId) { res.status(400).json({ error: 'Assigned class is required for a student account.' }); return; }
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

    const loginId = await uniqueLoginId(input.role, input.displayName, {
      departmentId: input.departmentId,
      programCode: input.studentDetails?.program,
    });
    const isStudent = input.role === 'STUDENT';
    // Unify Student ID & Login ID when no explicit legacy studentId is supplied.
    const normalizedStudentId = isStudent
      ? (input.studentId ? input.studentId.trim().toUpperCase() : loginId)
      : undefined;
    const normalizedClassId = input.classId ? input.classId.trim().toUpperCase() : undefined;
    const existingStudentProfile = isStudent && normalizedStudentId
      ? await StudentProfile.findOne({ studentId: normalizedStudentId, deletedAt: null }).lean()
      : null;
    const requestedRoll = input.studentDetails?.rollNumber?.trim().toUpperCase();
    const effectiveRoll = requestedRoll ?? existingStudentProfile?.rollNumber ?? normalizedStudentId;

    if (isStudent && department && normalizedStudentId && effectiveRoll) {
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

    const temporaryPassword = generateSixCharPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    let account!: InstanceType<typeof User>;
    let createdProfileId: mongoose.Types.ObjectId | null = null;

    await withTransaction(async (txSession) => {
      const [createdAccount] = await User.create(
        [{
          loginId,
          displayName: input.displayName,
          email: input.email,
          avatarUrl: input.avatarUrl || input.studentDetails?.avatarUrl || '',
          staffDetails: !isStudent && input.staffDetails ? input.staffDetails : undefined,
          studentId: normalizedStudentId,
          passwordHash,
          status: 'active',
          mustChangePassword: true,
          assignments: [{
            role: input.role,
            departmentId: department ? new mongoose.Types.ObjectId(String(department._id)) : undefined,
            classId: input.classId,
            permissions: [],
          }],
        }],
        sessionOpt(txSession),
      );
      account = createdAccount;

      if (input.role === 'HOD' && department) {
        await Department.updateOne(
          { _id: department._id, deletedAt: null },
          { $set: { hodUserId: account._id } },
          sessionOpt(txSession),
        );
      }

      if (input.role === 'STUDENT' && department && normalizedStudentId && normalizedClassId && effectiveRoll) {
        const academicWindow = buildDefaultAcademicWindow();
        const details = input.studentDetails;
        const deptObjId = new mongoose.Types.ObjectId(String(department._id));
        const resolvedProgram = await resolveDepartmentProgram({
          departmentId: deptObjId,
          programId: details?.programId || undefined,
          programLabel: details?.program || existingStudentProfile?.program || undefined,
        });
        const effectiveSemester = details?.semester ?? existingStudentProfile?.semester ?? 1;
        try {
          if (!existingStudentProfile) {
            const [createdProfile] = await StudentProfile.create(
              [{
                studentId: normalizedStudentId,
                userId: account._id,
                rollNumber: effectiveRoll,
                fullName: input.displayName,
                departmentId: deptObjId,
                programId: resolvedProgram.programId,
                departmentCode: department.code,
                departmentName: department.name,
                classId: normalizedClassId,
                semester: effectiveSemester,
                academicYear: details?.academicYear || academicWindow.academicYear,
                admissionBatch: details?.admissionBatch || academicWindow.admissionBatch,
                program: resolvedProgram.programName,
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
              }],
              sessionOpt(txSession),
            );
            createdProfileId = createdProfile._id;
          } else {
            const profileUpdates: Record<string, unknown> = {
              userId: account._id,
              fullName: input.displayName,
              departmentId: deptObjId,
              departmentCode: department.code,
              departmentName: department.name,
              classId: normalizedClassId,
            };
            if (resolvedProgram.programId) profileUpdates.programId = resolvedProgram.programId;
            if (details?.program || resolvedProgram.programId) profileUpdates.program = resolvedProgram.programName;
            if (input.email) profileUpdates.collegeEmail = input.email;
            if (details?.rollNumber) profileUpdates.rollNumber = details.rollNumber.trim().toUpperCase();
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
            await StudentProfile.updateOne(
              { _id: existingStudentProfile._id },
              { $set: profileUpdates },
              { runValidators: true, ...sessionOpt(txSession) },
            );
          }
          if ((details?.status ?? existingStudentProfile?.status ?? 'active') === 'active') {
            await autoEnrollStudentInClassCourses({
              studentId: normalizedStudentId,
              departmentId: deptObjId,
              programId: resolvedProgram.programId,
              classId: normalizedClassId,
              semester: effectiveSemester,
              txSession,
            });
          }
        } catch (error) {
          if (!txSession) await User.deleteOne({ _id: account._id });
          throw error;
        }
      }

      if (input.role === 'HOD' && department) invalidateHierarchyGraph();

      try {
        await AuditLog.create(
          [{
            action: 'ACCOUNT_CREATED',
            actorId: actor.id,
            actorLabel: actor.loginId,
            targetId: String(account._id),
            targetLabel: account.loginId,
            summary: `Created ${input.role.replaceAll('_', ' ')} account.`,
            metadata: {
              role: input.role,
              departmentId: department ? String(department._id) : undefined,
              studentProfileProvisioned: Boolean(input.role === 'STUDENT' && department && normalizedStudentId),
            },
          }],
          sessionOpt(txSession),
        );
      } catch (error) {
        if (!txSession) {
          if (createdProfileId) await StudentProfile.deleteOne({ _id: createdProfileId });
          await User.updateOne({ _id: account._id }, { $set: { status: 'inactive', deletedAt: new Date(), deletedBy: actor.id, deletionReason: 'Audit record could not be written.' } });
        }
        throw error;
      }
    });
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
      ? await enqueueNotificationOutbox({
          recipientName: input.displayName,
          email: recipientEmail,
          phone: recipientPhone,
          subject: 'Your CampusOS ERP Account Credentials',
          message: welcomeMessage,
          preferredChannel: 'email',
        }).then((queued) => [{ channel: 'email' as const, status: 'SENT' as const, detail: `Queued via NotificationOutbox (${queued.id})` }])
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
          programId: profile.programId ? String(profile.programId) : '',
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
        programId: '',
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

    const deptObjId = new mongoose.Types.ObjectId(String(department._id));
    const resolvedProgram = await resolveDepartmentProgram({
      departmentId: deptObjId,
      programId: input.programId || undefined,
      programLabel: input.program,
    });

    const saved = await StudentProfile.findOneAndUpdate(
      { studentId, deletedAt: null },
      {
        $set: {
          studentId,
          userId: existingProfile?.userId ?? studentUser?._id,
          rollNumber: normalizedRoll,
          fullName: input.fullName,
          departmentId: deptObjId,
          programId: resolvedProgram.programId,
          departmentCode: department.code,
          departmentName: department.name,
          classId: normalizedClassId,
          program: resolvedProgram.programName,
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

    const enrolledCourseCount = input.status === 'active'
      ? await autoEnrollStudentInClassCourses({
          studentId,
          departmentId: deptObjId,
          programId: resolvedProgram.programId,
          classId: normalizedClassId,
          semester: input.semester,
        })
      : 0;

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
        programId: saved?.programId ? String(saved.programId) : (resolvedProgram.programId ? String(resolvedProgram.programId) : ''),
        program: saved?.program ?? resolvedProgram.programName,
        enrolledCourseCount,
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

/**
 * Purpose: Allow IT_CELL_ADMIN to rename any non-ADMIN01 account's loginId to a readable unique username ID.
 * Inputs: Path param :id (User ObjectId) and JSON body { newLoginId }.
 * Outputs: JSON { data: { _id, oldLoginId, loginId } }.
 * Side Effects: Updates User.loginId (preserving userId session & FK links) and writes LOGIN_ID_RENAMED_BY_ADMIN AuditLog.
 */
adminRouter.patch('/users/:id/login-id', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    if (!idSchema.safeParse(req.params.id).success) {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }
    const parsed = z.object({
      newLoginId: z
        .string()
        .trim()
        .min(3, 'Login ID must be at least 3 characters.')
        .max(40, 'Login ID must be at most 40 characters.')
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/, 'Use only letters, numbers, dot (.), underscore (_), or hyphen (-).'),
    }).safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid Login ID.' });
      return;
    }
    const target = await User.findOne({ _id: req.params.id, deletedAt: null });
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (target.loginId.trim().toUpperCase() === 'ADMIN01') {
      res.status(403).json({ error: 'The protected ADMIN01 login ID cannot be changed.' });
      return;
    }
    const nextLoginId = parsed.data.newLoginId.toUpperCase();
    if (nextLoginId === target.loginId) {
      res.json({ data: { _id: String(target._id), oldLoginId: target.loginId, loginId: target.loginId } });
      return;
    }
    const conflict = await User.exists({ loginId: nextLoginId, _id: { $ne: target._id } });
    if (conflict) {
      res.status(409).json({ error: `Login ID ${nextLoginId} is already in use.` });
      return;
    }
    const oldLoginId = target.loginId;
    target.loginId = nextLoginId;
    await target.save();
    await audit(
      actorFrom(res),
      'LOGIN_ID_RENAMED_BY_ADMIN',
      `Renamed login ID from ${oldLoginId} to ${nextLoginId} for ${target.displayName}.`,
      String(target._id),
      nextLoginId,
      { oldLoginId, newLoginId: nextLoginId },
    );
    invalidateHierarchyGraph();
    res.json({ data: { _id: String(target._id), oldLoginId, loginId: nextLoginId } });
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
    if (status === 'inactive') {
      disconnectUserSockets(String(account._id), 'Account deactivated');
    }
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
    // Force every reset account (including students) to replace the temporary password on next sign-in.
    account.mustChangePassword = true;
    await account.save();
    await deleteUserSessions(String(account._id));
    disconnectUserSockets(String(account._id), 'Password reset');
    try {
      await audit(
        actor,
        'PASSWORD_RESET',
        'Generated a 10-character temporary password. Active sessions invalidated; must change password on next sign-in.',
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
      `Please sign in and update your temporary password. It remains valid until you change it.`,
    ].join('\n');

    const queued = await enqueueNotificationOutbox({
      recipientName: account.displayName,
      email: contactEmail,
      phone: contactPhone,
      subject: 'CampusOS ERP Password Reset — New Credentials',
      message,
      preferredChannel,
    });
    const dispatch = [{ channel: preferredChannel, status: 'SENT' as const, detail: `Queued via NotificationOutbox (${queued.id})` }];

    const primaryDispatch = dispatch[0];
    const dispatchSummary = primaryDispatch
      ? ` Alert (${primaryDispatch.channel.toUpperCase()}): ${primaryDispatch.status}${primaryDispatch.detail ? ` (${primaryDispatch.detail})` : ''}.`
      : '';

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      data: {
        loginId: account.loginId,
        initialPassword: temporaryPassword,
        sessionPreserved: false,
        dispatch,
        message: 'Password reset. Active sessions have been signed out; the user must change this temporary password on next sign-in.' + dispatchSummary,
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

adminRouter.put('/settings/delegation', requireAnyRole('IT_CELL_ADMIN'), requireStepUpAuth, async (req, res, next) => {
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
                enqueueNotificationOutbox({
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

// System diagnostics, sessions, portal controls, error triage, escalations, and restore routes
// are modularized in ./adminSystemRoutes.ts and mounted on adminRouter above.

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

// /system/sessions, /system/settings, /system/errors, /system/escalations, /system/deleted, and /system/restore
// live in ./adminSystemRoutes.ts.

/**
 * Purpose: Validate and save the IT_CELL_ADMIN Faculty Portal role access policy matrix.
 * Inputs: Request body conforming to FacultyAccessPolicy object.
 * Outputs: JSON response containing normalized saved policy.
 * Side Effects: Upserts AdminSetting document and records FACULTY_POLICY_UPDATED audit log.
 */
adminRouter.put('/settings/faculty-policy', requireAnyRole('IT_CELL_ADMIN'), requireStepUpAuth, async (req, res, next) => {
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

/**
 * Purpose: Permanently delete a single testing user and all direct linked operational records inside a transaction.
 * Strictly gated behind ALLOW_TEST_HARD_DELETE === 'true', IT_CELL_ADMIN, CSRF, and rate limit (15/15m per user).
 * Inputs: userId route param (valid ObjectId).
 * Outputs: JSON { data: { deleted: true, loginId, displayName, deletedCounts } }.
 * Side Effects: Revokes sessions/WS, cascades deletion across linked collections, unsets Department.hodUserId (never deletes Department), deletes User, writes TEST_USER_HARD_DELETED AuditLog, and invalidates hierarchy cache.
 */
adminRouter.delete('/users/:userId/test-purge', requireAnyRole('IT_CELL_ADMIN'), async (req, res, next) => {
  try {
    const actor = actorFrom(res);
    const flagEnabled = process.env.ALLOW_TEST_HARD_DELETE !== 'false';
    if (!flagEnabled) {
      res.status(403).json({ error: 'Account hard delete is disabled in this environment.' });
      return;
    }
    if (!idSchema.safeParse(req.params.userId).success) {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }
    const target = await User.findById(req.params.userId)
      .select('_id loginId displayName studentId parentProfileId assignments status')
      .lean();
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const targetRoles = target.assignments.map((entry) => entry.role);
    const activeItAdminCount = targetRoles.includes('IT_CELL_ADMIN')
      ? await User.countDocuments({ 'assignments.role': 'IT_CELL_ADMIN', status: 'active', deletedAt: null })
      : 0;
    const guard = evaluateTestPurgeGuard({
      flagEnabled,
      actorRoles: actor.assignments.map((entry) => entry.role),
      actorId: String(actor.id),
      targetId: String(target._id),
      targetLoginId: target.loginId,
      targetStudentId: target.studentId ?? null,
      targetRoles,
      activeItAdminCount,
    });
    if (!guard.ok) {
      res.status(guard.status).json({ error: guard.error });
      return;
    }

    const targetUserIdStr = String(target._id);
    const targetOid = new mongoose.Types.ObjectId(targetUserIdStr);
    const studentIdUpper = target.studentId ? target.studentId.trim().toUpperCase() : null;
    const parentProfileIdUpper = target.parentProfileId ? target.parentProfileId.trim().toUpperCase() : null;

    await deleteUserSessions(targetUserIdStr);
    disconnectUserSockets(targetUserIdStr, 'Account removed');

    const deletedCounts: Record<string, number> = {};
    await withTransaction(async (session) => {
      const opts = sessionOpt(session);
      const deleteFromModel = async (modelName: string, filter: Record<string, unknown>) => {
        const model = mongoose.models[modelName];
        if (!model) return;
        const result = await model.deleteMany(filter, opts);
        if (result.deletedCount > 0) deletedCounts[modelName] = result.deletedCount;
      };

      const studentProfileClauses: Record<string, unknown>[] = [{ userId: targetOid }];
      if (studentIdUpper) studentProfileClauses.push({ studentId: studentIdUpper });
      await deleteFromModel('StudentProfile', { $or: studentProfileClauses });

      if (studentIdUpper) {
        const studentScopedModels = [
          'StudentEnrollment',
          'AttendanceRecord',
          'QrAttendanceRecord',
          'ProfileChangeRequest',
          'AssignmentSubmission',
          'GatepassRequest',
          'ExamServiceRequest',
          'PlacementApplication',
          'StudentComplaint',
          'ExamRegistration',
          'AdmitCard',
        ];
        for (const modelName of studentScopedModels) {
          await deleteFromModel(modelName, { studentId: studentIdUpper });
        }
      }

      const parentProfileClauses: Record<string, unknown>[] = [{ userId: targetOid }];
      if (parentProfileIdUpper) parentProfileClauses.push({ parentProfileId: parentProfileIdUpper });
      await deleteFromModel('ParentProfile', { $or: parentProfileClauses });

      const guardianClauses: Record<string, unknown>[] = [{ parentUserId: targetOid }];
      if (parentProfileIdUpper) guardianClauses.push({ parentProfileId: parentProfileIdUpper });
      if (studentIdUpper) guardianClauses.push({ studentId: studentIdUpper });
      await deleteFromModel('GuardianStudentLink', { $or: guardianClauses });

      const parentNotifClauses: Record<string, unknown>[] = [];
      if (parentProfileIdUpper) parentNotifClauses.push({ parentProfileId: parentProfileIdUpper });
      if (studentIdUpper) parentNotifClauses.push({ studentId: studentIdUpper });
      if (parentNotifClauses.length > 0) {
        await deleteFromModel('ParentNotification', { $or: parentNotifClauses });
      }

      await deleteFromModel('CourseTeachingBinding', { currentFacultyUserId: targetOid });
      await deleteFromModel('FacultyAppointment', { facultyUserId: targetOid });
      await deleteFromModel('FacultyTask', { $or: [{ assignedToUserId: targetOid }, { assignedByUserId: targetOid }] });

      const noteClauses: Record<string, unknown>[] = [{ authorUserId: targetOid }];
      if (studentIdUpper) noteClauses.push({ studentId: studentIdUpper });
      await deleteFromModel('StudentAcademicNote', { $or: noteClauses });

      const libraryClauses: Record<string, unknown>[] = [{ borrowerUserId: targetOid }];
      if (studentIdUpper) libraryClauses.push({ borrowerStudentId: studentIdUpper });
      await deleteFromModel('BookIssue', { $or: libraryClauses });
      await deleteFromModel('BookRequest', { $or: libraryClauses });
      await deleteFromModel('LibraryAlert', { recipientUserId: targetOid });
      await deleteFromModel('UserSessionIndex', { userId: targetOid });

      const deptUpdate = await Department.updateMany({ hodUserId: targetOid }, { $set: { hodUserId: null } }, opts);
      if (deptUpdate.modifiedCount > 0) deletedCounts.departmentHodUnset = deptUpdate.modifiedCount;

      const userDelete = await User.deleteOne({ _id: targetOid }, opts);
      deletedCounts.User = userDelete.deletedCount;

      await AuditLog.create(
        [
          {
            action: 'TEST_USER_HARD_DELETED',
            actorId: actor.id,
            actorLabel: actor.loginId,
            targetId: targetUserIdStr,
            targetLabel: target.loginId,
            summary: `Purged testing account ${target.displayName} (${target.loginId}) and linked records.`,
            metadata: {
              loginId: target.loginId,
              displayName: target.displayName,
              roles: targetRoles,
              deletedCounts,
            },
          },
        ],
        opts,
      );
    });

    invalidateHierarchyGraph();
    res.json({
      data: {
        deleted: true,
        loginId: target.loginId,
        displayName: target.displayName,
        deletedCounts,
      },
    });
  } catch (error) { next(error); }
});

adminRouter.use('/examinations', examAdminRouter);
adminRouter.use('/faculty-replacements', facultyReplacementRouter);
adminRouter.use('/faculty-account-requests', facultyAccountRequestAdminRouter);

export const ADMIN_MODULE_ROLES = adminRoles;
