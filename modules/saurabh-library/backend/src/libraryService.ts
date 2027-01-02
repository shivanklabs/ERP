import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { BookIssue, type FineStatus, type IssueStatus } from '../../database/models/BookIssue.js';
import { BookRequest } from '../../database/models/BookRequest.js';
import { DepartmentLibrarian } from '../../database/models/DepartmentLibrarian.js';
import { LibraryAlert } from '../../database/models/LibraryAlert.js';
import { LibraryBook } from '../../database/models/LibraryBook.js';
import { LibraryPolicy } from '../../database/models/LibraryPolicy.js';
import { getDepartmentPolicyConfig, resolveMaxIssuesForAssignments } from './advancedLibraryService.js';
import { computeOverdueWithPolicy } from './libraryHelpers.js';

export const FINE_RATE_PER_DAY = 5;
export const DEFAULT_LOAN_DAYS = 14;
export const MAX_ACTIVE_ISSUES_PER_BORROWER = 5;
export const MAX_RENEW_COUNT = 3;
const BORROWER_ELIGIBLE_ROLES = new Set([
  'IT_CELL_ADMIN',
  'PRINCIPAL',
  'DEAN',
  'HOD',
  'FACULTY',
  'CLASS_MENTOR',
  'STUDENT',
  'STAFF',
]);

export class LibraryError extends Error {
  readonly status: number;

  /**
   * Purpose: Construct a domain error carrying an HTTP status code for the controller/error middleware.
   * Inputs: status HTTP status code, message user-safe error message.
   * Outputs: LibraryError instance.
   * Side Effects: None.
   */
  constructor(status: number, message: string) {
    super(message);
    this.name = 'LibraryError';
    this.status = status;
  }
}

/**
 * Purpose: Escape regex metacharacters in user search strings before passing to MongoDB $regex.
 * Inputs: input raw search query string.
 * Outputs: Escaped safe regex literal string.
 * Side Effects: None.
 */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Purpose: Check whether the actor has any of the listed roles.
 * Inputs: actor authenticated user actor, roles allowed role names.
 * Outputs: Boolean indicating role membership.
 * Side Effects: None.
 */
export function hasRole(actor: Actor, ...roles: string[]): boolean {
  return actor.assignments.some((assignment) => roles.includes(assignment.role));
}

/**
 * Purpose: Verify whether the actor is permitted to borrow or browse the college library catalog.
 * Inputs: actor authenticated user actor.
 * Outputs: Boolean true if eligible college member (excludes unlinked PARENT accounts).
 * Side Effects: None.
 */
export function isEligibleBorrower(actor: Actor): boolean {
  return actor.assignments.some((assignment) => BORROWER_ELIGIBLE_ROLES.has(assignment.role));
}

/**
 * Purpose: Determine which departments an actor is allowed to appoint/remove a Faculty Librarian for.
 * Inputs: actor authenticated user actor, allDepartmentIds active department IDs.
 * Outputs: Array of department ID strings the actor may manage librarian appointments for.
 * Side Effects: None.
 */
function resolveAppointableDepartments(actor: Actor, allDepartmentIds: string[]): string[] {
  if (hasRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL')) {
    return allDepartmentIds;
  }
  const deanScopes = actor.assignments
    .filter((entry) => entry.role === 'DEAN' && entry.departmentId)
    .map((entry) => entry.departmentId as string);
  return allDepartmentIds.filter((id) => deanScopes.includes(id));
}

/**
 * Purpose: Compute overdue days and ₹5/day fine using UTC calendar-day boundaries.
 * Inputs: dueAt issue due date, referenceDate return date or current timestamp, ratePerDay daily fine rate.
 * Outputs: Object with overdueDays, fineAmount, and isOverdue flag.
 * Side Effects: None.
 */
export function computeOverdueMetrics(
  dueAt: Date,
  referenceDate: Date = new Date(),
  ratePerDay: number = FINE_RATE_PER_DAY,
  graceDays: number = 0,
  holidayDates: string[] = [],
): { overdueDays: number; fineAmount: number; isOverdue: boolean } {
  return computeOverdueWithPolicy(dueAt, referenceDate, { ratePerDay, graceDays, holidayDates });
}

/**
 * Purpose: Compute a due Date by adding loanDays to issuedAt at end-of-day UTC boundary.
 * Inputs: issuedAt issue timestamp, loanDays number of loan days.
 * Outputs: Date representing dueAt.
 * Side Effects: None.
 */
function calculateDueDate(issuedAt: Date, loanDays: number): Date {
  return new Date(Date.UTC(
    issuedAt.getUTCFullYear(),
    issuedAt.getUTCMonth(),
    issuedAt.getUTCDate() + loanDays,
    23,
    59,
    59,
    999,
  ));
}

/**
 * Purpose: Generate a unique uppercase reference code with the specified prefix.
 * Inputs: prefix short code prefix (e.g. ISS, REQ).
 * Outputs: Unique code string.
 * Side Effects: None.
 */
function generateCode(prefix: 'ISS' | 'REQ'): string {
  return `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

/**
 * Purpose: Record an administrative or circulation event into the central AuditLog collection.
 * Inputs: actor performing user, action event key, summary human description, optional targetId/targetLabel/metadata.
 * Outputs: Promise<void>.
 * Side Effects: Inserts a document into AuditLog.
 */
export async function writeAudit(
  actor: Actor,
  action: string,
  summary: string,
  targetId?: string,
  targetLabel?: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await AuditLog.create({
    action,
    actorId: actor.id,
    actorLabel: actor.loginId,
    targetId,
    targetLabel,
    summary,
    metadata,
  });
}

/**
 * Purpose: Verify that the actor is allowed to appoint/remove a Faculty Librarian for the specified department.
 * Inputs: actor authenticated user, departmentId target department ObjectId string.
 * Outputs: Promise<void> if authorized; throws LibraryError otherwise.
 * Side Effects: Queries Department collection.
 */
async function assertCanAppointLibrarian(actor: Actor, departmentId: string): Promise<void> {
  const isCollegeAdmin = hasRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');
  const isScopedDean = actor.assignments.some(
    (entry) => entry.role === 'DEAN' && entry.departmentId === departmentId,
  );
  if (!isCollegeAdmin && !isScopedDean) {
    throw new LibraryError(403, 'Only an IT Cell Admin, Principal, or the department Dean can appoint a department librarian.');
  }
  const activeDept = await Department.exists({ _id: departmentId, status: 'active', deletedAt: null });
  if (!activeDept) {
    throw new LibraryError(404, 'Active department not found.');
  }
}

/**
 * Purpose: Enforce that the actor is both an active FACULTY in departmentId and the active designated DepartmentLibrarian.
 * Inputs: actor authenticated user, departmentId target department ObjectId string.
 * Outputs: Promise<void> if authorized; throws LibraryError(403/404) otherwise.
 * Side Effects: Queries Department and DepartmentLibrarian collections.
 */
export async function assertDepartmentLibrarian(actor: Actor, departmentId: string): Promise<void> {
  const activeDept = await Department.exists({ _id: departmentId, status: 'active', deletedAt: null });
  if (!activeDept) {
    throw new LibraryError(404, 'Active department not found.');
  }
  if (hasRole(actor, 'IT_CELL_ADMIN')) {
    return;
  }
  const isDepartmentFaculty = actor.assignments.some(
    (entry) => entry.role === 'FACULTY' && entry.departmentId === departmentId,
  );
  if (!isDepartmentFaculty) {
    throw new LibraryError(403, 'Only the appointed Faculty Librarian of this department may manage its library.');
  }
  const assigned = await DepartmentLibrarian.exists({
    departmentId,
    userId: actor.id,
    status: 'active',
    deletedAt: null,
  });
  if (!assigned) {
    throw new LibraryError(403, 'You are not the appointed Librarian for this department.');
  }
}

/**
 * Purpose: Verify that the actor is an IT Cell Admin, appointed Faculty Librarian, or active FACULTY teacher in departmentId.
 * Inputs: actor authenticated user, departmentId target department ObjectId string.
 * Outputs: Access mode ('librarian' | 'faculty'); throws LibraryError(403/404) otherwise.
 * Side Effects: Queries Department and DepartmentLibrarian collections.
 */
export async function assertDepartmentResourcePublisher(
  actor: Actor,
  departmentId: string,
): Promise<'librarian' | 'faculty'> {
  const activeDept = await Department.exists({ _id: departmentId, status: 'active', deletedAt: null });
  if (!activeDept) {
    throw new LibraryError(404, 'Active department not found.');
  }
  if (hasRole(actor, 'IT_CELL_ADMIN')) {
    return 'librarian';
  }
  const isDepartmentFaculty = actor.assignments.some(
    (entry) => entry.role === 'FACULTY' && entry.departmentId === departmentId,
  );
  if (!isDepartmentFaculty) {
    throw new LibraryError(403, 'Only department faculty or the appointed department librarian may manage resources here.');
  }
  const isLibrarian = await DepartmentLibrarian.exists({
    departmentId,
    userId: actor.id,
    status: 'active',
    deletedAt: null,
  });
  return isLibrarian ? 'librarian' : 'faculty';
}

/**
 * Purpose: Build a batched department lookup map to prevent N+1 queries across responses.
 * Inputs: departmentIds array of ObjectIds or strings.
 * Outputs: Map from departmentId string to { _id, code, name }.
 * Side Effects: Queries Department collection.
 */
export async function loadDepartmentMap(
  departmentIds: Array<string | mongoose.Types.ObjectId | null | undefined>,
): Promise<Map<string, { _id: string; code: string; name: string }>> {
  const uniqueIds = [...new Set(departmentIds.filter(Boolean).map((id) => String(id)))];
  if (!uniqueIds.length) return new Map();
  const rows = await Department.find({ _id: { $in: uniqueIds }, deletedAt: null })
    .select('code name')
    .lean();
  return new Map(rows.map((row) => [String(row._id), { _id: String(row._id), code: row.code, name: row.name }]));
}

/**
 * Purpose: Build a batched minimal User lookup map (no passwordHash/sensitive fields) to prevent N+1 queries.
 * Inputs: userIds array of ObjectIds or strings.
 * Outputs: Map from userId string to safe user summary.
 * Side Effects: Queries User collection.
 */
async function loadUserMap(
  userIds: Array<string | mongoose.Types.ObjectId | null | undefined>,
): Promise<Map<string, { _id: string; loginId: string; displayName: string; studentId?: string }>> {
  const uniqueIds = [...new Set(userIds.filter(Boolean).map((id) => String(id)))];
  if (!uniqueIds.length) return new Map();
  const rows = await User.find({ _id: { $in: uniqueIds }, deletedAt: null })
    .select('loginId displayName studentId')
    .lean();
  return new Map(rows.map((row) => [
    String(row._id),
    {
      _id: String(row._id),
      loginId: row.loginId,
      displayName: row.displayName,
      studentId: row.studentId ?? undefined,
    },
  ]));
}

/**
 * Purpose: Build a batched LibraryBook lookup map to prevent N+1 queries on issue/request lists.
 * Inputs: bookIds array of ObjectIds or strings.
 * Outputs: Map from bookId string to book summary.
 * Side Effects: Queries LibraryBook collection.
 */
async function loadBookMap(
  bookIds: Array<string | mongoose.Types.ObjectId | null | undefined>,
): Promise<Map<string, { _id: string; accessionCode: string; title: string; author: string; category: string; shelfCode: string; availableCopies: number }>> {
  const uniqueIds = [...new Set(bookIds.filter(Boolean).map((id) => String(id)))];
  if (!uniqueIds.length) return new Map();
  const rows = await LibraryBook.find({ _id: { $in: uniqueIds } })
    .select('accessionCode title author category shelfCode availableCopies')
    .lean();
  return new Map(rows.map((row) => [
    String(row._id),
    {
      _id: String(row._id),
      accessionCode: row.accessionCode,
      title: row.title,
      author: row.author,
      category: row.category,
      shelfCode: row.shelfCode ?? '',
      availableCopies: row.availableCopies,
    },
  ]));
}

/**
 * Purpose: Fetch the current actor's library capabilities, active departments, and active librarian directory.
 * Inputs: actor authenticated user.
 * Outputs: Context object with capabilities, policy constants, departments, and librarians.
 * Side Effects: Queries Department, DepartmentLibrarian, and User collections.
 */
export async function getLibraryContext(actor: Actor) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Library access is unavailable for this account type.');
  }
  const facultyDepartmentIds = actor.assignments
    .filter((entry) => entry.role === 'FACULTY' && entry.departmentId)
    .map((entry) => entry.departmentId as string);

  const [departments, activeAssignments] = await Promise.all([
    Department.find({ status: 'active', deletedAt: null }).select('code name').sort({ name: 1 }).lean(),
    DepartmentLibrarian.find({ status: 'active', deletedAt: null }).select('departmentId userId updatedAt').lean(),
  ]);

  const isItCellAdmin = hasRole(actor, 'IT_CELL_ADMIN');
  const userMap = await loadUserMap(activeAssignments.map((entry) => entry.userId));
  const allDepartmentIds = departments.map((dept) => String(dept._id));
  const appointableDepartmentIds = resolveAppointableDepartments(actor, allDepartmentIds);

  const assignedManagedIds = activeAssignments
    .filter((entry) => String(entry.userId) === actor.id && facultyDepartmentIds.includes(String(entry.departmentId)))
    .map((entry) => String(entry.departmentId))
    .filter((id) => allDepartmentIds.includes(id));
  const managedDepartmentIds = isItCellAdmin ? allDepartmentIds : assignedManagedIds;

  const librarians = departments.map((dept) => {
    const deptId = String(dept._id);
    const assignment = activeAssignments.find((entry) => String(entry.departmentId) === deptId);
    const assignedUser = assignment ? userMap.get(String(assignment.userId)) : undefined;
    return {
      departmentId: deptId,
      departmentCode: dept.code,
      departmentName: dept.name,
      librarian: assignedUser
        ? {
            userId: assignedUser._id,
            loginId: assignedUser.loginId,
            displayName: assignedUser.displayName,
            assignedAt: assignment?.updatedAt?.toISOString() ?? null,
          }
        : null,
    };
  });

  const activeFacultyDepts = isItCellAdmin
    ? allDepartmentIds
    : [...new Set(facultyDepartmentIds)].filter((id) => allDepartmentIds.includes(id));

  return {
    policy: {
      fineRatePerDay: FINE_RATE_PER_DAY,
      defaultLoanDays: DEFAULT_LOAN_DAYS,
      maxActiveIssues: MAX_ACTIVE_ISSUES_PER_BORROWER,
      maxRenewCount: MAX_RENEW_COUNT,
    },
    capabilities: {
      canBorrow: true,
      isLibrarian: managedDepartmentIds.length > 0,
      managedDepartmentIds,
      isFacultyPublisher: activeFacultyDepts.length > 0,
      facultyDepartmentIds: activeFacultyDepts,
      canAppointLibrarian: appointableDepartmentIds.length > 0,
      appointableDepartmentIds,
    },
    departments: departments.map((dept) => ({ _id: String(dept._id), code: dept.code, name: dept.name })),
    librarians,
  };
}

/**
 * Purpose: List active FACULTY users belonging to a department so Dean/Admin can appoint a Librarian.
 * Inputs: actor authenticated user, departmentId target department ID.
 * Outputs: Array of eligible faculty candidates.
 * Side Effects: Queries Department and User collections.
 */
export async function listDepartmentFacultyCandidates(actor: Actor, departmentId: string) {
  await assertCanAppointLibrarian(actor, departmentId);
  const faculty = await User.find({
    status: 'active',
    deletedAt: null,
    assignments: { $elemMatch: { role: 'FACULTY', departmentId } },
  })
    .select('loginId displayName email')
    .sort({ displayName: 1 })
    .lean();

  return faculty.map((member) => ({
    _id: String(member._id),
    loginId: member.loginId,
    displayName: member.displayName,
    email: member.email ?? undefined,
  }));
}

/**
 * Purpose: Appoint an active department FACULTY user as the DepartmentLibrarian for that department.
 * Inputs: actor Dean/Principal/IT_CELL_ADMIN, departmentId target department ID, loginId faculty login ID.
 * Outputs: Updated librarian summary for the department.
 * Side Effects: Deactivates prior active DepartmentLibrarian, creates/activates new record, writes AuditLog.
 */
export async function assignDepartmentLibrarian(actor: Actor, departmentId: string, loginId: string) {
  await assertCanAppointLibrarian(actor, departmentId);
  const candidate = await User.findOne({
    loginId: loginId.toUpperCase(),
    status: 'active',
    deletedAt: null,
    assignments: { $elemMatch: { role: 'FACULTY', departmentId } },
  })
    .select('loginId displayName')
    .lean();

  if (!candidate) {
    throw new LibraryError(400, 'Select an active faculty member assigned to this department.');
  }

  const previous = await DepartmentLibrarian.findOne({
    departmentId,
    status: 'active',
    deletedAt: null,
  }).lean();

  if (previous && String(previous.userId) === String(candidate._id)) {
    return {
      departmentId,
      userId: String(candidate._id),
      loginId: candidate.loginId,
      displayName: candidate.displayName,
    };
  }

  if (previous) {
    await DepartmentLibrarian.updateOne(
      { _id: previous._id },
      {
        $set: {
          status: 'inactive',
          deletedAt: new Date(),
          deletedBy: actor.id,
          deletionReason: `Replaced by ${candidate.loginId}.`,
        },
      },
    );
  }

  let createdId: mongoose.Types.ObjectId | null = null;
  try {
    const created = await DepartmentLibrarian.create({
      departmentId,
      userId: candidate._id,
      assignedBy: actor.id,
      status: 'active',
    });
    createdId = created._id;
    await writeAudit(
      actor,
      'LIBRARY_LIBRARIAN_ASSIGNED',
      `Appointed ${candidate.loginId} as department librarian.`,
      departmentId,
      candidate.loginId,
      { departmentId, facultyUserId: String(candidate._id) },
    );
    return {
      departmentId,
      userId: String(candidate._id),
      loginId: candidate.loginId,
      displayName: candidate.displayName,
    };
  } catch (error) {
    if (createdId) {
      await DepartmentLibrarian.deleteOne({ _id: createdId });
    }
    if (previous) {
      await DepartmentLibrarian.updateOne(
        { _id: previous._id },
        { $set: { status: 'active', deletedAt: null, deletedBy: null, deletionReason: null } },
      );
    }
    throw error;
  }
}

/**
 * Purpose: Soft-remove the active Faculty Librarian assignment for a department.
 * Inputs: actor Dean/Principal/IT_CELL_ADMIN, departmentId target department ID, reason optional note.
 * Outputs: Confirmation object with departmentId.
 * Side Effects: Soft-deletes active DepartmentLibrarian record and writes AuditLog.
 */
export async function removeDepartmentLibrarian(actor: Actor, departmentId: string, reason?: string) {
  await assertCanAppointLibrarian(actor, departmentId);
  const existing = await DepartmentLibrarian.findOne({
    departmentId,
    status: 'active',
    deletedAt: null,
  });
  if (!existing) {
    throw new LibraryError(404, 'No active librarian is currently assigned to this department.');
  }
  const previousUser = await User.findById(existing.userId).select('loginId').lean();
  existing.status = 'inactive';
  existing.deletedAt = new Date();
  existing.deletedBy = new mongoose.Types.ObjectId(actor.id);
  existing.deletionReason = reason ?? 'Librarian assignment removed.';
  await existing.save();

  try {
    await writeAudit(
      actor,
      'LIBRARY_LIBRARIAN_REMOVED',
      'Removed department librarian assignment.',
      departmentId,
      previousUser?.loginId ?? String(existing.userId),
      { departmentId },
    );
  } catch (error) {
    existing.status = 'active';
    existing.deletedAt = null;
    existing.deletedBy = null;
    existing.deletionReason = null;
    await existing.save();
    throw error;
  }

  return { departmentId, removed: true };
}

/**
 * Purpose: Search and browse active library books across all active departments (cross-department catalog).
 * Inputs: actor authenticated user, query filter/pagination options.
 * Outputs: Paginated catalog items with department metadata and distinct categories.
 * Side Effects: Queries Department and LibraryBook collections.
 */
export async function browseCatalog(
  actor: Actor,
  query: { q?: string; departmentId?: string; category?: string; availableOnly?: 'true' | 'false'; page: number; limit: number },
) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Library catalog is unavailable for this account type.');
  }

  const activeDepartments = await Department.find({ status: 'active', deletedAt: null }).select('code name').lean();
  const activeDeptIds = activeDepartments.map((dept) => dept._id);

  if (query.departmentId && !activeDeptIds.some((id) => String(id) === query.departmentId)) {
    return { items: [], total: 0, page: query.page, pages: 1, categories: [] };
  }

  const filter: Record<string, unknown> = {
    status: 'active',
    deletedAt: null,
    departmentId: query.departmentId ? query.departmentId : { $in: activeDeptIds },
  };
  if (query.category) {
    filter.category = query.category;
  }
  if (query.availableOnly === 'true') {
    filter.availableCopies = { $gt: 0 };
  }
  if (query.q) {
    const safeQuery = escapeRegex(query.q);
    filter.$or = [
      { title: { $regex: safeQuery, $options: 'i' } },
      { author: { $regex: safeQuery, $options: 'i' } },
      { accessionCode: { $regex: safeQuery, $options: 'i' } },
      { isbn: { $regex: safeQuery, $options: 'i' } },
      { category: { $regex: safeQuery, $options: 'i' } },
    ];
  }

  const [books, total, categories] = await Promise.all([
    LibraryBook.find(filter)
      .sort({ title: 1, createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    LibraryBook.countDocuments(filter),
    LibraryBook.distinct('category', { status: 'active', deletedAt: null, departmentId: { $in: activeDeptIds } }),
  ]);

  const deptMap = new Map(activeDepartments.map((dept) => [String(dept._id), { _id: String(dept._id), code: dept.code, name: dept.name }]));

  return {
    items: books.map((book) => {
      const dept = deptMap.get(String(book.departmentId));
      return {
        _id: String(book._id),
        departmentId: String(book.departmentId),
        departmentCode: dept?.code ?? '—',
        departmentName: dept?.name ?? 'Department',
        accessionCode: book.accessionCode,
        isbn: book.isbn ?? '',
        title: book.title,
        author: book.author,
        category: book.category,
        publisher: book.publisher ?? '',
        edition: book.edition ?? '',
        shelfCode: book.shelfCode ?? '',
        totalCopies: book.totalCopies,
        availableCopies: book.availableCopies,
        status: book.status,
      };
    }),
    total,
    page: query.page,
    pages: Math.max(1, Math.ceil(total / query.limit)),
    categories: (categories as string[]).filter(Boolean).sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Purpose: Format BookIssue records with batched department/book/borrower info and live ₹5/day overdue calculations.
 * Inputs: rows raw lean BookIssue documents, includeBorrower whether to include borrower details.
 * Outputs: Normalized issue DTOs ready for API response.
 * Side Effects: Queries Department, LibraryBook, and optionally User collections in batches.
 */
async function formatIssueRows(
  rows: Array<{
    _id: unknown;
    issueCode: string;
    departmentId: unknown;
    bookId: unknown;
    borrowerUserId: unknown;
    borrowerLoginId: string;
    borrowerStudentId?: string | null;
    borrowerDepartmentId?: unknown;
    issuedAt: Date;
    dueAt: Date;
    returnedAt?: Date | null;
    renewCount: number;
    status: IssueStatus;
    fineRatePerDay: number;
    overdueDays: number;
    fineAmount: number;
    fineStatus: FineStatus;
    fineNote?: string;
    notes?: string;
  }>,
  includeBorrower: boolean,
) {
  const deptIds = rows.flatMap((row) => [row.departmentId, row.borrowerDepartmentId]) as Array<string | mongoose.Types.ObjectId | null | undefined>;
  const policyDeptIds = [...new Set(rows.map((row) => String(row.departmentId)))];
  const [deptMap, bookMap, userMap, policies] = await Promise.all([
    loadDepartmentMap(deptIds),
    loadBookMap(rows.map((row) => row.bookId as string | mongoose.Types.ObjectId)),
    includeBorrower
      ? loadUserMap(rows.map((row) => row.borrowerUserId as string | mongoose.Types.ObjectId))
      : Promise.resolve(new Map<string, { _id: string; loginId: string; displayName: string; studentId?: string }>()),
    policyDeptIds.length ? LibraryPolicy.find({ departmentId: { $in: policyDeptIds } }).lean() : Promise.resolve([]),
  ]);
  const policyMap = new Map(policies.map((item) => [String(item.departmentId), item]));

  const now = new Date();
  return rows.map((row) => {
    const dept = deptMap.get(String(row.departmentId));
    const borrowerDept = row.borrowerDepartmentId ? deptMap.get(String(row.borrowerDepartmentId)) : undefined;
    const book = bookMap.get(String(row.bookId));
    const borrower = includeBorrower ? userMap.get(String(row.borrowerUserId)) : undefined;
    const deptPolicy = policyMap.get(String(row.departmentId));
    const liveMetrics = row.status === 'issued'
      ? computeOverdueMetrics(
          row.dueAt,
          now,
          row.fineRatePerDay,
          deptPolicy?.graceDays ?? 0,
          deptPolicy?.holidayDates ?? [],
        )
      : { overdueDays: row.overdueDays, fineAmount: row.fineAmount, isOverdue: row.overdueDays > 0 };

    return {
      _id: String(row._id),
      issueCode: row.issueCode,
      departmentId: String(row.departmentId),
      departmentCode: dept?.code ?? '—',
      departmentName: dept?.name ?? 'Department',
      bookId: String(row.bookId),
      accessionCode: book?.accessionCode ?? '—',
      bookTitle: book?.title ?? 'Removed book',
      bookAuthor: book?.author ?? '—',
      shelfCode: book?.shelfCode ?? '',
      borrowerUserId: String(row.borrowerUserId),
      borrowerLoginId: row.borrowerLoginId,
      borrowerName: borrower?.displayName ?? row.borrowerLoginId,
      borrowerStudentId: row.borrowerStudentId ?? borrower?.studentId ?? null,
      borrowerDepartmentName: borrowerDept?.name ?? null,
      isCrossDepartment: Boolean(row.borrowerDepartmentId && String(row.borrowerDepartmentId) !== String(row.departmentId)),
      issuedAt: row.issuedAt.toISOString(),
      dueAt: row.dueAt.toISOString(),
      returnedAt: row.returnedAt ? row.returnedAt.toISOString() : null,
      renewCount: row.renewCount,
      status: row.status,
      fineRatePerDay: row.fineRatePerDay,
      overdueDays: liveMetrics.overdueDays,
      fineAmount: liveMetrics.fineAmount,
      isOverdue: liveMetrics.isOverdue,
      fineStatus: row.status === 'issued' && liveMetrics.fineAmount > 0 ? 'pending' : row.fineStatus,
      fineNote: row.fineNote ?? '',
      notes: row.notes ?? '',
    };
  });
}

/**
 * Purpose: Return the authenticated user's own issued, returned, and lost books across all departments.
 * Inputs: actor authenticated user.
 * Outputs: Summary counts, total live pending fine, and formatted issue rows.
 * Side Effects: Queries BookIssue, Department, and LibraryBook collections.
 */
export async function listMyIssues(actor: Actor) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Library access is unavailable for this account type.');
  }
  const rows = await BookIssue.find({ borrowerUserId: actor.id, deletedAt: null })
    .sort({ status: 1, dueAt: 1, issuedAt: -1 })
    .limit(100)
    .lean();

  const items = await formatIssueRows(rows, false);
  const activeCount = items.filter((item) => item.status === 'issued').length;
  const overdueCount = items.filter((item) => item.status === 'issued' && item.isOverdue).length;
  const pendingFineTotal = items
    .filter((item) => item.fineStatus === 'pending')
    .reduce((sum, item) => sum + item.fineAmount, 0);

  return {
    summary: {
      activeCount,
      overdueCount,
      pendingFineTotal,
      maxActiveIssues: MAX_ACTIVE_ISSUES_PER_BORROWER,
    },
    items,
  };
}

/**
 * Purpose: List the authenticated borrower's own cross-department borrow requests.
 * Inputs: actor authenticated user.
 * Outputs: Array of formatted borrow request items.
 * Side Effects: Queries BookRequest, Department, and LibraryBook collections.
 */
export async function listMyRequests(actor: Actor) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Library access is unavailable for this account type.');
  }
  const rows = await BookRequest.find({ borrowerUserId: actor.id, deletedAt: null })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  const [deptMap, bookMap] = await Promise.all([
    loadDepartmentMap(rows.map((row) => row.departmentId)),
    loadBookMap(rows.map((row) => row.bookId)),
  ]);

  return rows.map((row) => {
    const dept = deptMap.get(String(row.departmentId));
    const book = bookMap.get(String(row.bookId));
    return {
      _id: String(row._id),
      requestCode: row.requestCode,
      departmentId: String(row.departmentId),
      departmentCode: dept?.code ?? '—',
      departmentName: dept?.name ?? 'Department',
      bookId: String(row.bookId),
      accessionCode: book?.accessionCode ?? '—',
      bookTitle: book?.title ?? 'Unavailable book',
      bookAuthor: book?.author ?? '—',
      availableCopies: book?.availableCopies ?? 0,
      requestType: row.requestType ?? 'borrow',
      requestedDays: row.requestedDays,
      status: row.status,
      remarks: row.remarks ?? '',
      createdAt: row.createdAt.toISOString(),
      handledAt: row.handledAt ? row.handledAt.toISOString() : null,
      notifiedAt: row.notifiedAt ? row.notifiedAt.toISOString() : null,
    };
  });
}

/**
 * Purpose: Place a cross-department borrow request (if copies available) or join FIFO waitlist (if out of stock).
 * Inputs: actor eligible borrower, payload { bookId, requestedDays, remarks }.
 * Outputs: Created request summary including requestType ('borrow' | 'waitlist').
 * Side Effects: Inserts BookRequest document and writes AuditLog.
 */
export async function createBorrowRequest(
  actor: Actor,
  payload: { bookId: string; requestedDays: number; remarks: string },
) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Your account cannot request library books.');
  }
  const book = await LibraryBook.findOne({ _id: payload.bookId, status: 'active', deletedAt: null }).lean();
  if (!book) {
    throw new LibraryError(404, 'Book not found in the active catalog.');
  }
  const deptExists = await Department.exists({ _id: book.departmentId, status: 'active', deletedAt: null });
  if (!deptExists) {
    throw new LibraryError(404, 'This book department is currently inactive.');
  }
  const requestType = book.availableCopies < 1 ? 'waitlist' : 'borrow';

  const [alreadyIssued, pendingDuplicate, activeIssuesCount, pendingRequestsCount, userRecord, policy] = await Promise.all([
    BookIssue.exists({ bookId: book._id, borrowerUserId: actor.id, status: 'issued', deletedAt: null }),
    BookRequest.exists({ bookId: book._id, borrowerUserId: actor.id, status: 'pending', deletedAt: null }),
    BookIssue.countDocuments({ borrowerUserId: actor.id, status: 'issued', deletedAt: null }),
    BookRequest.countDocuments({ borrowerUserId: actor.id, status: 'pending', deletedAt: null }),
    User.findById(actor.id).select('studentId').lean(),
    getDepartmentPolicyConfig(String(book.departmentId)),
  ]);

  if (alreadyIssued) {
    throw new LibraryError(409, 'You already have an active issue for this book.');
  }
  if (pendingDuplicate) {
    throw new LibraryError(409, 'You already have a pending request or waitlist entry for this book.');
  }
  const maxAllowed = resolveMaxIssuesForAssignments(actor.assignments, policy);
  if (activeIssuesCount + pendingRequestsCount >= maxAllowed) {
    throw new LibraryError(400, `You have reached the maximum limit of ${maxAllowed} active issues and pending requests.`);
  }

  const created = await BookRequest.create({
    requestCode: generateCode('REQ'),
    departmentId: book.departmentId,
    bookId: book._id,
    borrowerUserId: actor.id,
    borrowerLoginId: actor.loginId,
    borrowerStudentId: userRecord?.studentId ?? null,
    requestType,
    requestedDays: payload.requestedDays,
    status: 'pending',
    remarks: payload.remarks,
  });

  await writeAudit(
    actor,
    requestType === 'waitlist' ? 'LIBRARY_WAITLIST_JOINED' : 'LIBRARY_REQUEST_CREATED',
    `${requestType === 'waitlist' ? 'Joined waitlist for' : 'Requested'} book ${book.accessionCode}.`,
    String(created._id),
    created.requestCode,
    { departmentId: String(book.departmentId), bookId: String(book._id), requestType },
  );

  return { _id: String(created._id), requestCode: created.requestCode, requestType, status: created.status };
}

/**
 * Purpose: Cancel a borrower's own pending borrow request.
 * Inputs: actor borrower, requestId target BookRequest ObjectId.
 * Outputs: Updated status object.
 * Side Effects: Updates BookRequest status to cancelled and logs audit event.
 */
export async function cancelBorrowRequest(actor: Actor, requestId: string) {
  const requestRecord = await BookRequest.findOne({ _id: requestId, deletedAt: null });
  if (!requestRecord || String(requestRecord.borrowerUserId) !== actor.id) {
    throw new LibraryError(404, 'Borrow request not found.');
  }
  if (requestRecord.status !== 'pending') {
    throw new LibraryError(409, 'Only pending requests can be cancelled.');
  }
  requestRecord.status = 'cancelled';
  requestRecord.handledAt = new Date();
  await requestRecord.save();
  await writeAudit(actor, 'LIBRARY_REQUEST_CANCELLED', `Cancelled borrow request ${requestRecord.requestCode}.`, String(requestRecord._id), requestRecord.requestCode);
  return { _id: String(requestRecord._id), status: requestRecord.status };
}

/**
 * Purpose: Return department-scoped library KPIs and recent circulation activity for the appointed Faculty Librarian.
 * Inputs: actor Faculty Librarian, departmentId scoped department ID.
 * Outputs: Metrics summary and recent issue activity.
 * Side Effects: Queries LibraryBook, BookIssue, BookRequest, Department, and User collections.
 */
export async function getDepartmentOverview(actor: Actor, departmentId: string) {
  await assertDepartmentLibrarian(actor, departmentId);
  const now = new Date();

  const [bookAgg, activeIssues, overdueIssues, pendingRequests, pendingFineIssues, recentIssues, policy] = await Promise.all([
    LibraryBook.aggregate<{ _id: null; titles: number; totalCopies: number; availableCopies: number }>([
      { $match: { departmentId: new mongoose.Types.ObjectId(departmentId), status: 'active', deletedAt: null } },
      { $group: { _id: null, titles: { $sum: 1 }, totalCopies: { $sum: '$totalCopies' }, availableCopies: { $sum: '$availableCopies' } } },
    ]),
    BookIssue.countDocuments({ departmentId, status: 'issued', deletedAt: null }),
    BookIssue.countDocuments({ departmentId, status: 'issued', dueAt: { $lt: now }, deletedAt: null }),
    BookRequest.countDocuments({ departmentId, status: 'pending', deletedAt: null }),
    BookIssue.find({ departmentId, deletedAt: null, $or: [{ status: 'issued', dueAt: { $lt: now } }, { fineStatus: 'pending' }] })
      .select('status dueAt fineRatePerDay fineAmount fineStatus')
      .lean(),
    BookIssue.find({ departmentId, deletedAt: null }).sort({ issuedAt: -1 }).limit(8).lean(),
    getDepartmentPolicyConfig(departmentId),
  ]);

  const stats = bookAgg[0] ?? { titles: 0, totalCopies: 0, availableCopies: 0 };
  const accruedPendingFines = pendingFineIssues.reduce((sum, item) => {
    if (item.status === 'issued') {
      return sum + computeOverdueMetrics(item.dueAt, now, item.fineRatePerDay, policy.graceDays, policy.holidayDates).fineAmount;
    }
    return item.fineStatus === 'pending' ? sum + item.fineAmount : sum;
  }, 0);

  return {
    metrics: {
      titles: stats.titles,
      totalCopies: stats.totalCopies,
      availableCopies: stats.availableCopies,
      activeIssues,
      overdueIssues,
      pendingRequests,
      accruedPendingFines,
    },
    recentIssues: await formatIssueRows(recentIssues, true),
  };
}

/**
 * Purpose: List books owned by the librarian's department with search, category, status, and pagination.
 * Inputs: actor Faculty Librarian, query parameters with departmentId.
 * Outputs: Paginated book list for management.
 * Side Effects: Queries LibraryBook collection.
 */
export async function listDepartmentBooks(
  actor: Actor,
  query: { departmentId: string; q?: string; status?: 'active' | 'archived'; category?: string; page: number; limit: number },
) {
  await assertDepartmentLibrarian(actor, query.departmentId);
  const filter: Record<string, unknown> = { departmentId: query.departmentId, deletedAt: null };
  if (query.status) filter.status = query.status;
  if (query.category) filter.category = query.category;
  if (query.q) {
    const safeQuery = escapeRegex(query.q);
    filter.$or = [
      { title: { $regex: safeQuery, $options: 'i' } },
      { author: { $regex: safeQuery, $options: 'i' } },
      { accessionCode: { $regex: safeQuery, $options: 'i' } },
      { isbn: { $regex: safeQuery, $options: 'i' } },
    ];
  }

  const [books, total] = await Promise.all([
    LibraryBook.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    LibraryBook.countDocuments(filter),
  ]);

  return {
    items: books.map((book) => ({
      _id: String(book._id),
      departmentId: String(book.departmentId),
      accessionCode: book.accessionCode,
      isbn: book.isbn ?? '',
      title: book.title,
      author: book.author,
      category: book.category,
      publisher: book.publisher ?? '',
      edition: book.edition ?? '',
      shelfCode: book.shelfCode ?? '',
      totalCopies: book.totalCopies,
      availableCopies: book.availableCopies,
      issuedCopies: Math.max(0, book.totalCopies - book.availableCopies),
      status: book.status,
      createdAt: book.createdAt.toISOString(),
    })),
    total,
    page: query.page,
    pages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

/**
 * Purpose: Create a new book record inside the librarian's own department.
 * Inputs: actor Faculty Librarian, payload validated book details.
 * Outputs: Created book summary.
 * Side Effects: Inserts LibraryBook document and records AuditLog.
 */
export async function createDepartmentBook(
  actor: Actor,
  payload: {
    departmentId: string;
    accessionCode: string;
    isbn: string;
    title: string;
    author: string;
    category: string;
    publisher: string;
    edition: string;
    shelfCode: string;
    totalCopies: number;
  },
) {
  await assertDepartmentLibrarian(actor, payload.departmentId);
  const book = await LibraryBook.create({
    ...payload,
    availableCopies: payload.totalCopies,
    status: 'active',
    createdBy: actor.id,
    updatedBy: actor.id,
  });

  try {
    await writeAudit(
      actor,
      'LIBRARY_BOOK_CREATED',
      `Added book ${book.accessionCode} (${book.title}).`,
      String(book._id),
      book.accessionCode,
      { departmentId: payload.departmentId, totalCopies: book.totalCopies },
    );
  } catch (error) {
    await LibraryBook.deleteOne({ _id: book._id });
    throw error;
  }

  return { _id: String(book._id), accessionCode: book.accessionCode, title: book.title };
}

/**
 * Purpose: Update book metadata, status, or copy counts while preserving issued-copy invariants.
 * Inputs: actor Faculty Librarian, bookId target book ObjectId, patch partial update payload.
 * Outputs: Updated book summary.
 * Side Effects: Updates LibraryBook document and writes AuditLog.
 */
export async function updateDepartmentBook(
  actor: Actor,
  bookId: string,
  patch: Partial<{
    accessionCode: string;
    isbn: string;
    title: string;
    author: string;
    category: string;
    publisher: string;
    edition: string;
    shelfCode: string;
    totalCopies: number;
    status: 'active' | 'archived';
  }>,
) {
  const book = await LibraryBook.findOne({ _id: bookId, deletedAt: null });
  if (!book) {
    throw new LibraryError(404, 'Book not found.');
  }
  await assertDepartmentLibrarian(actor, String(book.departmentId));

  const issuedCopies = Math.max(0, book.totalCopies - book.availableCopies);
  if (patch.totalCopies !== undefined && patch.totalCopies < issuedCopies) {
    throw new LibraryError(400, `Total copies cannot be lower than the ${issuedCopies} currently issued copies.`);
  }

  const nextTotalCopies = patch.totalCopies ?? book.totalCopies;
  const nextAvailableCopies = Math.max(0, nextTotalCopies - issuedCopies);

  Object.assign(book, patch, {
    totalCopies: nextTotalCopies,
    availableCopies: nextAvailableCopies,
    updatedBy: new mongoose.Types.ObjectId(actor.id),
  });
  await book.save();

  await writeAudit(
    actor,
    'LIBRARY_BOOK_UPDATED',
    `Updated book ${book.accessionCode}.`,
    String(book._id),
    book.accessionCode,
    { departmentId: String(book.departmentId) },
  );

  return {
    _id: String(book._id),
    accessionCode: book.accessionCode,
    totalCopies: book.totalCopies,
    availableCopies: book.availableCopies,
    status: book.status,
  };
}

/**
 * Purpose: Soft-delete a book in the librarian's department if no active issues remain.
 * Inputs: actor Faculty Librarian, bookId target book ObjectId, reason optional deletion note.
 * Outputs: Soft-deletion confirmation.
 * Side Effects: Sets deletedAt/deletedBy/deletionReason on LibraryBook and writes AuditLog.
 */
export async function softDeleteDepartmentBook(actor: Actor, bookId: string, reason?: string) {
  const book = await LibraryBook.findOne({ _id: bookId, deletedAt: null });
  if (!book) {
    throw new LibraryError(404, 'Book not found.');
  }
  await assertDepartmentLibrarian(actor, String(book.departmentId));

  const activeIssues = await BookIssue.exists({ bookId: book._id, status: 'issued', deletedAt: null });
  if (activeIssues) {
    throw new LibraryError(409, 'Return or settle all active issues before deleting this book.');
  }

  book.status = 'archived';
  book.deletedAt = new Date();
  book.deletedBy = new mongoose.Types.ObjectId(actor.id);
  book.deletionReason = reason ?? 'Removed by department librarian.';
  book.updatedBy = new mongoose.Types.ObjectId(actor.id);
  await book.save();

  await writeAudit(
    actor,
    'LIBRARY_BOOK_DELETED',
    `Soft-deleted book ${book.accessionCode}.`,
    String(book._id),
    book.accessionCode,
    { departmentId: String(book.departmentId), reason: book.deletionReason },
  );

  return { _id: String(book._id), deleted: true };
}

/**
 * Purpose: Restore a previously soft-deleted library book within the librarian's department (10s Undo support).
 * Inputs: actor Faculty Librarian, bookId target book ObjectId.
 * Outputs: Restore confirmation.
 * Side Effects: Clears deletedAt/deletedBy on LibraryBook, sets status 'available', and logs AuditLog.
 */
export async function restoreDepartmentBook(actor: Actor, bookId: string) {
  const book = await LibraryBook.findOne({ _id: bookId, deletedAt: { $ne: null } });
  if (!book) throw new LibraryError(404, 'Archived book not found.');
  await assertDepartmentLibrarian(actor, String(book.departmentId));
  book.status = 'active';
  book.deletedAt = null;
  book.deletedBy = null;
  book.deletionReason = '';
  book.updatedBy = new mongoose.Types.ObjectId(actor.id);
  await book.save();
  await writeAudit(actor, 'LIBRARY_BOOK_RESTORED', `Restored book ${book.accessionCode}.`, String(book._id), book.accessionCode, { departmentId: String(book.departmentId) });
  return { _id: String(book._id), restored: true };
}

/**
 * Purpose: Lookup active college borrowers across departments by loginId, studentId, or displayName for issue desk.
 * Inputs: actor Faculty Librarian (any active department librarian), q search string.
 * Outputs: Array of safe borrower summaries (excluding passwordHash and unlinked PARENT accounts).
 * Side Effects: Queries DepartmentLibrarian, User, and Department collections.
 */
export async function lookupEligibleBorrowers(actor: Actor, q: string) {
  const isItCellAdmin = hasRole(actor, 'IT_CELL_ADMIN');
  if (!isItCellAdmin) {
    const isAnyLibrarian = await DepartmentLibrarian.exists({ userId: actor.id, status: 'active', deletedAt: null });
    const hasFacultyRole = hasRole(actor, 'FACULTY');
    if (!isAnyLibrarian || !hasFacultyRole) {
      throw new LibraryError(403, 'Only an appointed Department Librarian can look up borrowers.');
    }
  }

  const safeQuery = escapeRegex(q);
  const users = await User.find({
    status: 'active',
    deletedAt: null,
    'assignments.role': { $in: [...BORROWER_ELIGIBLE_ROLES] },
    $or: [
      { loginId: { $regex: safeQuery, $options: 'i' } },
      { studentId: { $regex: safeQuery, $options: 'i' } },
      { displayName: { $regex: safeQuery, $options: 'i' } },
    ],
  })
    .select('loginId displayName studentId assignments')
    .limit(12)
    .lean();

  const deptIds = users.flatMap((user) => user.assignments.map((entry) => entry.departmentId));
  const deptMap = await loadDepartmentMap(deptIds);

  return users.map((user) => {
    const primaryAssignment = user.assignments[0];
    const dept = primaryAssignment?.departmentId ? deptMap.get(String(primaryAssignment.departmentId)) : undefined;
    return {
      _id: String(user._id),
      loginId: user.loginId,
      displayName: user.displayName,
      studentId: user.studentId ?? null,
      primaryRole: primaryAssignment?.role ?? 'MEMBER',
      departmentName: dept?.name ?? null,
    };
  });
}

/**
 * Purpose: Core atomic routine to issue a department book to an eligible cross-department borrower.
 * Inputs: actor Faculty Librarian, params { departmentId, bookId, borrowerUser, loanDays, notes, requestId }.
 * Outputs: Created issue summary including dueAt and issueCode.
 * Side Effects: Atomically decrements LibraryBook.availableCopies, creates BookIssue, logs AuditLog.
 */
async function executeBookIssue(
  actor: Actor,
  params: {
    departmentId: string;
    bookId: string;
    borrowerIdentifier: string;
    loanDays: number;
    notes: string;
  },
) {
  const normalizedIdentifier = params.borrowerIdentifier.trim();
  const borrower = await User.findOne({
    status: 'active',
    deletedAt: null,
    $or: [
      { loginId: normalizedIdentifier.toUpperCase() },
      { studentId: normalizedIdentifier },
      ...(mongoose.isValidObjectId(normalizedIdentifier) ? [{ _id: normalizedIdentifier }] : []),
    ],
  })
    .select('loginId displayName studentId assignments')
    .lean();

  if (!borrower) {
    throw new LibraryError(404, 'Active borrower account not found for that Login ID or Student ID.');
  }
  const eligible = borrower.assignments.some((entry) => BORROWER_ELIGIBLE_ROLES.has(entry.role));
  if (!eligible) {
    throw new LibraryError(403, 'This account role is not eligible to borrow library books.');
  }

  const [alreadyIssued, activeCount, policy] = await Promise.all([
    BookIssue.exists({ bookId: params.bookId, borrowerUserId: borrower._id, status: 'issued', deletedAt: null }),
    BookIssue.countDocuments({ borrowerUserId: borrower._id, status: 'issued', deletedAt: null }),
    getDepartmentPolicyConfig(params.departmentId),
  ]);
  if (alreadyIssued) {
    throw new LibraryError(409, 'This borrower already has an active issue of the selected book.');
  }
  const maxForRole = resolveMaxIssuesForAssignments(borrower.assignments, policy);
  if (activeCount >= maxForRole) {
    throw new LibraryError(400, `Borrower has reached the department policy limit of ${maxForRole} active issues.`);
  }

  const updatedBook = await LibraryBook.findOneAndUpdate(
    {
      _id: params.bookId,
      departmentId: params.departmentId,
      status: 'active',
      deletedAt: null,
      availableCopies: { $gt: 0 },
    },
    { $inc: { availableCopies: -1 }, $set: { updatedBy: actor.id } },
    { new: true, runValidators: true },
  ).lean();

  if (!updatedBook) {
    throw new LibraryError(409, 'Book is unavailable for issue in your department (no copies remaining or archived).');
  }

  const issuedAt = new Date();
  const dueAt = calculateDueDate(issuedAt, params.loanDays);
  const borrowerDepartmentId = borrower.assignments.find((entry) => entry.departmentId)?.departmentId ?? null;

  let issueId: mongoose.Types.ObjectId | null = null;
  try {
    const created = await BookIssue.create({
      issueCode: generateCode('ISS'),
      departmentId: params.departmentId,
      bookId: updatedBook._id,
      borrowerUserId: borrower._id,
      borrowerLoginId: borrower.loginId,
      borrowerStudentId: borrower.studentId ?? null,
      borrowerDepartmentId,
      issuedByUserId: actor.id,
      issuedAt,
      dueAt,
      status: 'issued',
      fineRatePerDay: policy.fineRatePerDay,
      overdueDays: 0,
      fineAmount: 0,
      fineStatus: 'none',
      notes: params.notes,
    });
    issueId = created._id;

    await writeAudit(
      actor,
      'LIBRARY_BOOK_ISSUED',
      `Issued ${updatedBook.accessionCode} to ${borrower.loginId}.`,
      String(created._id),
      created.issueCode,
      {
        departmentId: params.departmentId,
        bookId: String(updatedBook._id),
        borrowerLoginId: borrower.loginId,
        dueAt: dueAt.toISOString(),
      },
    );

    return {
      _id: String(created._id),
      issueCode: created.issueCode,
      dueAt: created.dueAt.toISOString(),
      borrowerLoginId: borrower.loginId,
      borrowerName: borrower.displayName,
    };
  } catch (error) {
    if (issueId) {
      await BookIssue.deleteOne({ _id: issueId });
    }
    await LibraryBook.updateOne(
      { _id: updatedBook._id },
      { $inc: { availableCopies: 1 } },
    );
    throw error;
  }
}

/**
 * Purpose: Issue a book directly from the department librarian desk (cross-department borrowing allowed).
 * Inputs: actor Faculty Librarian, payload { departmentId, bookId, borrowerIdentifier, loanDays, notes }.
 * Outputs: Created issue summary.
 * Side Effects: Atomically updates book availability, inserts BookIssue, writes AuditLog.
 */
export async function issueBookDirect(
  actor: Actor,
  payload: { departmentId: string; bookId: string; borrowerIdentifier: string; loanDays: number; notes: string },
) {
  await assertDepartmentLibrarian(actor, payload.departmentId);
  return executeBookIssue(actor, payload);
}

/**
 * Purpose: List circulation records (issued/returned/lost/overdue) for the librarian's department.
 * Inputs: actor Faculty Librarian, query parameters with departmentId and filters.
 * Outputs: Paginated formatted BookIssue list.
 * Side Effects: Queries BookIssue, Department, LibraryBook, and User collections.
 */
export async function listDepartmentIssues(
  actor: Actor,
  query: {
    departmentId: string;
    status?: IssueStatus;
    fineStatus?: FineStatus;
    overdueOnly?: 'true' | 'false';
    q?: string;
    page: number;
    limit: number;
  },
) {
  await assertDepartmentLibrarian(actor, query.departmentId);
  const filter: Record<string, unknown> = { departmentId: query.departmentId, deletedAt: null };
  if (query.status) filter.status = query.status;
  if (query.fineStatus) filter.fineStatus = query.fineStatus;
  if (query.overdueOnly === 'true') {
    filter.status = 'issued';
    filter.dueAt = { $lt: new Date() };
  }
  if (query.q) {
    const safeQuery = escapeRegex(query.q);
    const matchingBooks = await LibraryBook.find({
      departmentId: query.departmentId,
      $or: [{ title: { $regex: safeQuery, $options: 'i' } }, { accessionCode: { $regex: safeQuery, $options: 'i' } }],
    }).select('_id').lean();
    filter.$or = [
      { issueCode: { $regex: safeQuery, $options: 'i' } },
      { borrowerLoginId: { $regex: safeQuery, $options: 'i' } },
      { borrowerStudentId: { $regex: safeQuery, $options: 'i' } },
      ...(matchingBooks.length ? [{ bookId: { $in: matchingBooks.map((item) => item._id) } }] : []),
    ];
  }

  const [rows, total] = await Promise.all([
    BookIssue.find(filter)
      .sort({ status: 1, dueAt: 1, issuedAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    BookIssue.countDocuments(filter),
  ]);

  return {
    items: await formatIssueRows(rows, true),
    total,
    page: query.page,
    pages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

/**
 * Purpose: Return an issued book, finalize ₹5/day overdue fine, and restore available copy count.
 * Inputs: actor Faculty Librarian, issueId BookIssue ID, optional return notes.
 * Outputs: Finalized issue return details including overdueDays and fineAmount.
 * Side Effects: Updates BookIssue, increments LibraryBook.availableCopies, writes AuditLog.
 */
export async function returnIssuedBook(actor: Actor, issueId: string, notes?: string) {
  const issue = await BookIssue.findOne({ _id: issueId, deletedAt: null });
  if (!issue) {
    throw new LibraryError(404, 'Issue record not found.');
  }
  await assertDepartmentLibrarian(actor, String(issue.departmentId));
  if (issue.status !== 'issued') {
    throw new LibraryError(409, 'Only active issued books can be returned.');
  }

  const returnedAt = new Date();
  const policy = await getDepartmentPolicyConfig(String(issue.departmentId));
  const { overdueDays, fineAmount } = computeOverdueMetrics(
    issue.dueAt,
    returnedAt,
    issue.fineRatePerDay,
    policy.graceDays,
    policy.holidayDates,
  );

  const updatedIssue = await BookIssue.findOneAndUpdate(
    { _id: issue._id, status: 'issued', deletedAt: null },
    {
      $set: {
        status: 'returned',
        returnedAt,
        returnedToUserId: new mongoose.Types.ObjectId(actor.id),
        overdueDays,
        fineAmount,
        fineStatus: fineAmount > 0 ? 'pending' : 'none',
        ...(notes ? { notes } : {}),
      },
    },
    { new: true, runValidators: true },
  );
  if (!updatedIssue) {
    throw new LibraryError(409, 'This book was already returned.');
  }

  const returnedBook = await LibraryBook.findOneAndUpdate(
    {
      _id: issue.bookId,
      deletedAt: null,
      $expr: { $lt: ['$availableCopies', '$totalCopies'] },
    },
    { $inc: { availableCopies: 1 }, $set: { updatedBy: actor.id } },
    { new: true, runValidators: true },
  ).lean();

  // Notify the oldest pending waitlist entry for this book via In-App alert.
  const nextWaitlisted = await BookRequest.findOne({
    bookId: issue.bookId,
    requestType: 'waitlist',
    status: 'pending',
    notifiedAt: null,
    deletedAt: null,
  }).sort({ createdAt: 1 });
  let waitlistedLoginId: string | null = null;
  if (nextWaitlisted) {
    nextWaitlisted.notifiedAt = returnedAt;
    await nextWaitlisted.save();
    waitlistedLoginId = nextWaitlisted.borrowerLoginId;
    await LibraryAlert.create({
      recipientUserId: nextWaitlisted.borrowerUserId,
      departmentId: issue.departmentId,
      relatedRequestId: nextWaitlisted._id,
      alertType: 'waitlist_available',
      channel: 'in_app',
      deliveryStatus: 'delivered',
      title: `Waitlisted Book Available: ${returnedBook?.title ?? 'Library Book'}`,
      message: `A copy of ${returnedBook?.title ?? 'your waitlisted book'} (${returnedBook?.accessionCode ?? ''}) is now available in the department library.`,
      createdBy: actor.id,
    });
  }

  await writeAudit(
    actor,
    'LIBRARY_BOOK_RETURNED',
    `Returned issue ${issue.issueCode} (${overdueDays} overdue days, ₹${fineAmount} fine).`,
    String(issue._id),
    issue.issueCode,
    { departmentId: String(issue.departmentId), overdueDays, fineAmount, waitlistedLoginId },
  );

  return {
    _id: String(updatedIssue._id),
    issueCode: updatedIssue.issueCode,
    status: updatedIssue.status,
    overdueDays,
    fineAmount,
    fineStatus: updatedIssue.fineStatus,
    waitlistedLoginId,
  };
}

/**
 * Purpose: Extend the due date of an active non-overdue book issue within renewal policy limits.
 * Inputs: actor Faculty Librarian, issueId BookIssue ID, extraDays number of days to extend.
 * Outputs: Updated dueAt and renewCount.
 * Side Effects: Updates BookIssue document and writes AuditLog.
 */
export async function renewIssuedBook(actor: Actor, issueId: string, extraDays: number) {
  const issue = await BookIssue.findOne({ _id: issueId, deletedAt: null });
  if (!issue) {
    throw new LibraryError(404, 'Issue record not found.');
  }
  await assertDepartmentLibrarian(actor, String(issue.departmentId));
  if (issue.status !== 'issued') {
    throw new LibraryError(409, 'Only active issued books can be renewed.');
  }
  const policy = await getDepartmentPolicyConfig(String(issue.departmentId));
  const currentOverdue = computeOverdueMetrics(
    issue.dueAt,
    new Date(),
    issue.fineRatePerDay,
    policy.graceDays,
    policy.holidayDates,
  );
  if (currentOverdue.isOverdue) {
    throw new LibraryError(400, 'Overdue books cannot be renewed. Return the book and settle the ₹5/day fine first.');
  }
  if (issue.renewCount >= MAX_RENEW_COUNT) {
    throw new LibraryError(400, `Maximum ${MAX_RENEW_COUNT} renewals reached for this issue.`);
  }

  const nextDueAt = calculateDueDate(issue.dueAt, extraDays);
  issue.dueAt = nextDueAt;
  issue.renewCount += 1;
  await issue.save();

  await writeAudit(
    actor,
    'LIBRARY_BOOK_RENEWED',
    `Renewed ${issue.issueCode} until ${nextDueAt.toISOString().slice(0, 10)}.`,
    String(issue._id),
    issue.issueCode,
    { departmentId: String(issue.departmentId), extraDays, renewCount: issue.renewCount },
  );

  return { _id: String(issue._id), dueAt: issue.dueAt.toISOString(), renewCount: issue.renewCount };
}

/**
 * Purpose: Mark an active issued book as lost and update inventory/fine ledger safely.
 * Inputs: actor Faculty Librarian, issueId BookIssue ID, optional notes.
 * Outputs: Updated issue status and finalized fine metrics.
 * Side Effects: Updates BookIssue, decrements LibraryBook.totalCopies if > 1 (or archives), logs AuditLog.
 */
export async function markIssueLost(actor: Actor, issueId: string, notes?: string) {
  const issue = await BookIssue.findOne({ _id: issueId, deletedAt: null });
  if (!issue) {
    throw new LibraryError(404, 'Issue record not found.');
  }
  await assertDepartmentLibrarian(actor, String(issue.departmentId));
  if (issue.status !== 'issued') {
    throw new LibraryError(409, 'Only active issued books can be marked lost.');
  }

  const now = new Date();
  const policy = await getDepartmentPolicyConfig(String(issue.departmentId));
  const { overdueDays, fineAmount } = computeOverdueMetrics(
    issue.dueAt,
    now,
    issue.fineRatePerDay,
    policy.graceDays,
    policy.holidayDates,
  );

  issue.status = 'lost';
  issue.returnedAt = now;
  issue.returnedToUserId = new mongoose.Types.ObjectId(actor.id);
  issue.overdueDays = overdueDays;
  issue.fineAmount = fineAmount;
  issue.fineStatus = fineAmount > 0 ? 'pending' : 'none';
  if (notes) issue.notes = notes;
  await issue.save();

  const book = await LibraryBook.findById(issue.bookId);
  if (book) {
    if (book.totalCopies > 1) {
      book.totalCopies -= 1;
      book.availableCopies = Math.min(book.availableCopies, book.totalCopies);
    } else {
      book.status = 'archived';
      book.availableCopies = 0;
    }
    book.updatedBy = new mongoose.Types.ObjectId(actor.id);
    await book.save();
  }

  await writeAudit(
    actor,
    'LIBRARY_BOOK_LOST',
    `Marked issue ${issue.issueCode} as lost.`,
    String(issue._id),
    issue.issueCode,
    { departmentId: String(issue.departmentId), fineAmount },
  );

  return { _id: String(issue._id), status: issue.status, fineAmount, fineStatus: issue.fineStatus };
}

/**
 * Purpose: Update offline fine settlement status (paid_offline or waived) for a finalized issue without a payment gateway.
 * Inputs: actor Faculty Librarian, issueId BookIssue ID, payload { fineStatus, fineNote }.
 * Outputs: Updated fine status summary.
 * Side Effects: Updates BookIssue fineStatus/fineNote and writes AuditLog.
 */
export async function updateIssueFineStatus(
  actor: Actor,
  issueId: string,
  payload: { fineStatus: 'paid_offline' | 'waived'; fineNote: string },
) {
  const issue = await BookIssue.findOne({ _id: issueId, deletedAt: null });
  if (!issue) {
    throw new LibraryError(404, 'Issue record not found.');
  }
  await assertDepartmentLibrarian(actor, String(issue.departmentId));
  if (issue.fineAmount <= 0 || issue.fineStatus !== 'pending') {
    throw new LibraryError(409, 'Only pending accrued fines can be settled or waived.');
  }

  issue.fineStatus = payload.fineStatus;
  issue.fineNote = payload.fineNote;
  await issue.save();

  await writeAudit(
    actor,
    'LIBRARY_FINE_UPDATED',
    `Marked fine on ${issue.issueCode} (₹${issue.fineAmount}) as ${payload.fineStatus}.`,
    String(issue._id),
    issue.issueCode,
    { departmentId: String(issue.departmentId), fineAmount: issue.fineAmount, fineStatus: payload.fineStatus },
  );

  return { _id: String(issue._id), fineStatus: issue.fineStatus, fineAmount: issue.fineAmount };
}

/**
 * Purpose: List borrow requests targeting the librarian's department.
 * Inputs: actor Faculty Librarian, query parameters including departmentId and status.
 * Outputs: Paginated request list with borrower and book metadata.
 * Side Effects: Queries BookRequest, LibraryBook, User, and Department collections.
 */
export async function listDepartmentRequests(
  actor: Actor,
  query: { departmentId: string; status?: 'pending' | 'fulfilled' | 'rejected' | 'cancelled'; page: number; limit: number },
) {
  await assertDepartmentLibrarian(actor, query.departmentId);
  const filter: Record<string, unknown> = { departmentId: query.departmentId, deletedAt: null };
  if (query.status) filter.status = query.status;

  const [rows, total] = await Promise.all([
    BookRequest.find(filter)
      .sort({ status: 1, createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    BookRequest.countDocuments(filter),
  ]);

  const [bookMap, userMap] = await Promise.all([
    loadBookMap(rows.map((row) => row.bookId)),
    loadUserMap(rows.map((row) => row.borrowerUserId)),
  ]);

  return {
    items: rows.map((row) => {
      const book = bookMap.get(String(row.bookId));
      const borrower = userMap.get(String(row.borrowerUserId));
      return {
        _id: String(row._id),
        requestCode: row.requestCode,
        bookId: String(row.bookId),
        accessionCode: book?.accessionCode ?? '—',
        bookTitle: book?.title ?? 'Unavailable book',
        availableCopies: book?.availableCopies ?? 0,
        borrowerLoginId: row.borrowerLoginId,
        borrowerName: borrower?.displayName ?? row.borrowerLoginId,
        borrowerStudentId: row.borrowerStudentId ?? borrower?.studentId ?? null,
        requestType: row.requestType ?? 'borrow',
        requestedDays: row.requestedDays,
        status: row.status,
        remarks: row.remarks ?? '',
        createdAt: row.createdAt.toISOString(),
        handledAt: row.handledAt ? row.handledAt.toISOString() : null,
        notifiedAt: row.notifiedAt ? row.notifiedAt.toISOString() : null,
      };
    }),
    total,
    page: query.page,
    pages: Math.max(1, Math.ceil(total / query.limit)),
  };
}

/**
 * Purpose: Approve a pending borrow request and atomically issue the requested book.
 * Inputs: actor Faculty Librarian, requestId BookRequest ID, payload { loanDays, notes }.
 * Outputs: Created issue summary and fulfilled request status.
 * Side Effects: Issues BookIssue, updates BookRequest to fulfilled, writes AuditLog.
 */
export async function fulfillBorrowRequest(
  actor: Actor,
  requestId: string,
  payload: { loanDays?: number; notes: string },
) {
  const requestRecord = await BookRequest.findOne({ _id: requestId, deletedAt: null });
  if (!requestRecord) {
    throw new LibraryError(404, 'Borrow request not found.');
  }
  await assertDepartmentLibrarian(actor, String(requestRecord.departmentId));
  if (requestRecord.status !== 'pending') {
    throw new LibraryError(409, 'Only pending borrow requests can be fulfilled.');
  }

  const issued = await executeBookIssue(actor, {
    departmentId: String(requestRecord.departmentId),
    bookId: String(requestRecord.bookId),
    borrowerIdentifier: String(requestRecord.borrowerUserId),
    loanDays: payload.loanDays ?? requestRecord.requestedDays,
    notes: payload.notes || requestRecord.remarks || '',
  });

  requestRecord.status = 'fulfilled';
  requestRecord.handledByUserId = new mongoose.Types.ObjectId(actor.id);
  requestRecord.handledAt = new Date();
  requestRecord.issueId = new mongoose.Types.ObjectId(issued._id);
  await requestRecord.save();

  await writeAudit(
    actor,
    'LIBRARY_REQUEST_FULFILLED',
    `Fulfilled borrow request ${requestRecord.requestCode} as ${issued.issueCode}.`,
    String(requestRecord._id),
    requestRecord.requestCode,
    { departmentId: String(requestRecord.departmentId), issueId: issued._id },
  );

  return { requestId: String(requestRecord._id), status: requestRecord.status, issue: issued };
}

/**
 * Purpose: Reject a pending borrow request for the librarian's department with remarks.
 * Inputs: actor Faculty Librarian, requestId BookRequest ID, remarks rejection reason.
 * Outputs: Updated rejected request status.
 * Side Effects: Updates BookRequest and writes AuditLog.
 */
export async function rejectBorrowRequest(actor: Actor, requestId: string, remarks: string) {
  const requestRecord = await BookRequest.findOne({ _id: requestId, deletedAt: null });
  if (!requestRecord) {
    throw new LibraryError(404, 'Borrow request not found.');
  }
  await assertDepartmentLibrarian(actor, String(requestRecord.departmentId));
  if (requestRecord.status !== 'pending') {
    throw new LibraryError(409, 'Only pending borrow requests can be rejected.');
  }

  requestRecord.status = 'rejected';
  requestRecord.handledByUserId = new mongoose.Types.ObjectId(actor.id);
  requestRecord.handledAt = new Date();
  requestRecord.remarks = remarks;
  await requestRecord.save();

  await writeAudit(
    actor,
    'LIBRARY_REQUEST_REJECTED',
    `Rejected borrow request ${requestRecord.requestCode}.`,
    String(requestRecord._id),
    requestRecord.requestCode,
    { departmentId: String(requestRecord.departmentId) },
  );

  return { _id: String(requestRecord._id), status: requestRecord.status };
}
