import mongoose from 'mongoose';
import { StudentProfile } from '../../../../shared/academics-core/index.js';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import {
  registerLibraryContractProvider,
  type LibraryBookIssue,
  type StudentLibraryContractPayload,
} from '../../../dev-student/backend/src/contracts/crossModuleContracts.js';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { BookIssue } from '../../database/models/BookIssue.js';
import { DepartmentLibrarian } from '../../database/models/DepartmentLibrarian.js';
import { LibraryBook } from '../../database/models/LibraryBook.js';
import { LibraryPolicy } from '../../database/models/LibraryPolicy.js';
import { buildClearanceReport, getDepartmentPolicyConfig } from './advancedLibraryService.js';
import { computeOverdueWithPolicy } from './libraryHelpers.js';
import { FINE_RATE_PER_DAY, hasRole, LibraryError, MAX_RENEW_COUNT } from './libraryService.js';

export type FinancePendingFineItem = {
  issueCode: string;
  departmentId: string;
  bookTitle: string;
  accessionCode: string;
  dueAt: string;
  overdueDays: number;
  fineAmountInr: number;
  fineStatus: string;
};

export type LibraryFinanceContractPayload = {
  available: boolean;
  financeModuleConnected: boolean;
  note: string;
  studentId: string;
  currency: 'INR';
  totalPendingFineInr: number;
  items: FinancePendingFineItem[];
};

export interface FinanceLedgerSyncProvider {
  isFinanceReady(): boolean;
  syncLibraryFine?(payload: { studentId: string; issueCode: string; amountInr: number }): Promise<{ synced: boolean; invoiceRef?: string }>;
}

export interface GuardianLinkVerifier {
  isVerifiedGuardian(parentUserId: string, studentId: string): Promise<boolean>;
}

export type ParentChildLibraryPayload = {
  available: boolean;
  guardianVerified: boolean;
  note: string;
  studentId: string;
  readOnly: true;
  clearance: Awaited<ReturnType<typeof buildClearanceReport>> | null;
  librarySummary: StudentLibraryContractPayload | null;
};

let financeSyncProvider: FinanceLedgerSyncProvider | null = null;
let guardianVerifier: GuardianLinkVerifier | null = null;

/**
 * Purpose: Register an external Finance Portal (yash-finance) sync provider when that module is implemented.
 * Inputs: provider FinanceLedgerSyncProvider implementation.
 * Outputs: None.
 * Side Effects: Stores module-level finance provider reference.
 */
export function registerFinanceSyncProvider(provider: FinanceLedgerSyncProvider): void {
  financeSyncProvider = provider;
}

/**
 * Purpose: Register a verified Guardian-Student verifier from shivank-parent when guardian links are implemented.
 * Inputs: verifier GuardianLinkVerifier implementation.
 * Outputs: None.
 * Side Effects: Stores module-level guardian verifier reference.
 */
export function registerGuardianLinkVerifier(verifier: GuardianLinkVerifier): void {
  guardianVerifier = verifier;
}

/**
 * Purpose: Compute a UTC end-of-day Date by adding loanDays to a base Date.
 * Inputs: baseDate starting Date, loanDays number of days.
 * Outputs: Extended due Date.
 * Side Effects: None.
 */
function extendDueDate(baseDate: Date, loanDays: number): Date {
  return new Date(Date.UTC(
    baseDate.getUTCFullYear(),
    baseDate.getUTCMonth(),
    baseDate.getUTCDate() + loanDays,
    23,
    59,
    59,
    999,
  ));
}

/**
 * Purpose: Resolve a User account matching a canonical studentId string.
 * Inputs: studentId canonical student identifier.
 * Outputs: Lean User document or null.
 * Side Effects: Queries User collection.
 */
async function findStudentUserByStudentId(studentId: string) {
  const trimmed = studentId.trim();
  return User.findOne({
    deletedAt: null,
    $or: [{ studentId: trimmed }, { studentId: trimmed.toUpperCase() }],
  })
    .select('_id loginId displayName studentId')
    .lean();
}

/**
 * Purpose: Build Dev's StudentLibraryContractPayload live from saurabh-library BookIssue and LibraryPolicy records.
 * Inputs: studentId canonical student identifier.
 * Outputs: StudentLibraryContractPayload with source 'saurabh-library-live'.
 * Side Effects: Queries User, BookIssue, LibraryBook, and LibraryPolicy collections.
 */
export async function getLiveStudentLibrarySummary(studentId: string): Promise<StudentLibraryContractPayload> {
  const normalizedStudentId = studentId.trim();
  const user = await findStudentUserByStudentId(normalizedStudentId);

  const issueFilter: Record<string, unknown> = user
    ? { deletedAt: null, $or: [{ borrowerUserId: user._id }, { borrowerStudentId: normalizedStudentId }, { borrowerStudentId: normalizedStudentId.toUpperCase() }] }
    : { deletedAt: null, $or: [{ borrowerStudentId: normalizedStudentId }, { borrowerStudentId: normalizedStudentId.toUpperCase() }] };

  const issues = await BookIssue.find(issueFilter)
    .sort({ status: 1, dueAt: 1, issuedAt: -1 })
    .limit(50)
    .lean();

  const deptIds = [...new Set(issues.map((item) => String(item.departmentId)))];
  const [books, policies] = await Promise.all([
    issues.length
      ? LibraryBook.find({ _id: { $in: issues.map((item) => item.bookId) } })
          .select('accessionCode isbn title author')
          .lean()
      : Promise.resolve([]),
    deptIds.length ? LibraryPolicy.find({ departmentId: { $in: deptIds } }).lean() : Promise.resolve([]),
  ]);

  const bookMap = new Map(books.map((book) => [String(book._id), book]));
  const policyMap = new Map(policies.map((policy) => [String(policy.departmentId), policy]));
  const now = new Date();

  const contractBooks: LibraryBookIssue[] = issues.map((issue) => {
    const book = bookMap.get(String(issue.bookId));
    const policy = policyMap.get(String(issue.departmentId));
    const live = issue.status === 'issued'
      ? computeOverdueWithPolicy(issue.dueAt, now, {
          ratePerDay: issue.fineRatePerDay,
          graceDays: policy?.graceDays ?? 0,
          holidayDates: policy?.holidayDates ?? [],
        })
      : { overdueDays: issue.overdueDays, fineAmount: issue.fineAmount, isOverdue: issue.overdueDays > 0 };

    const contractStatus: LibraryBookIssue['status'] = issue.status !== 'issued'
      ? 'RETURNED'
      : live.isOverdue
        ? 'OVERDUE'
        : 'ISSUED';

    return {
      issueId: issue.issueCode,
      isbn: book?.isbn || book?.accessionCode || '—',
      bookTitle: book?.title ?? 'Library Book',
      author: book?.author ?? '—',
      issuedAt: issue.issuedAt.toISOString(),
      dueDate: issue.dueAt.toISOString(),
      reissueCount: issue.renewCount,
      maxReissues: MAX_RENEW_COUNT,
      overdueDays: live.overdueDays,
      fineAmount: issue.status !== 'issued' && issue.fineStatus !== 'pending' ? 0 : live.fineAmount,
      status: contractStatus,
      canReissueOnline: contractStatus === 'ISSUED' && issue.renewCount < MAX_RENEW_COUNT,
    };
  });

  const totalFineInr = contractBooks.reduce((sum, item) => sum + item.fineAmount, 0);

  return {
    available: true,
    source: 'saurabh-library-live',
    note: 'Live book circulation, reissue status, and ₹5/day overdue fines synced directly from saurabh-library.',
    finePerDayInr: FINE_RATE_PER_DAY,
    totalFineInr,
    books: contractBooks,
  };
}

/**
 * Purpose: Renew/reissue an active non-overdue BookIssue directly through the Student Portal contract.
 * Inputs: studentId canonical student identifier, issueCodeOrId BookIssue issueCode or _id.
 * Outputs: Updated LibraryBookIssue DTO; throws LibraryError on policy violations.
 * Side Effects: Updates BookIssue dueAt/renewCount and writes AuditLog.
 */
export async function reissueStudentBookViaContract(
  studentId: string,
  issueCodeOrId: string,
): Promise<LibraryBookIssue> {
  const normalizedStudentId = studentId.trim();
  const user = await findStudentUserByStudentId(normalizedStudentId);
  const identifier = issueCodeOrId.trim();

  const issue = await BookIssue.findOne({
    deletedAt: null,
    $and: [
      {
        $or: [
          { issueCode: identifier.toUpperCase() },
          ...(mongoose.isValidObjectId(identifier) ? [{ _id: identifier }] : []),
        ],
      },
      user
        ? { $or: [{ borrowerUserId: user._id }, { borrowerStudentId: normalizedStudentId }, { borrowerStudentId: normalizedStudentId.toUpperCase() }] }
        : { $or: [{ borrowerStudentId: normalizedStudentId }, { borrowerStudentId: normalizedStudentId.toUpperCase() }] },
    ],
  });

  if (!issue) {
    throw new LibraryError(404, 'Issued book record not found for your student ID.');
  }
  if (issue.status !== 'issued') {
    throw new LibraryError(409, 'Returned or closed books cannot be reissued.');
  }

  const policy = await getDepartmentPolicyConfig(String(issue.departmentId));
  const overdue = computeOverdueWithPolicy(issue.dueAt, new Date(), {
    ratePerDay: issue.fineRatePerDay,
    graceDays: policy.graceDays,
    holidayDates: policy.holidayDates,
  });

  if (overdue.isOverdue) {
    throw new LibraryError(
      409,
      `Book is overdue by ${overdue.overdueDays} day(s) with ₹${overdue.fineAmount} fine. Return or clear fine at the Library Desk.`,
    );
  }
  if (issue.renewCount >= MAX_RENEW_COUNT) {
    throw new LibraryError(409, `Maximum online reissue limit (${MAX_RENEW_COUNT}) reached for this book.`);
  }

  const nextDue = extendDueDate(issue.dueAt, policy.defaultLoanDays);
  issue.dueAt = nextDue;
  issue.renewCount += 1;
  await issue.save();

  await AuditLog.create({
    action: 'LIBRARY_BOOK_RENEWED',
    actorId: user?._id ?? issue.borrowerUserId,
    actorLabel: user?.loginId ?? issue.borrowerLoginId,
    targetId: String(issue._id),
    targetLabel: issue.issueCode,
    summary: `Student self-reissued ${issue.issueCode} until ${nextDue.toISOString().slice(0, 10)}.`,
    metadata: { departmentId: String(issue.departmentId), renewCount: issue.renewCount, source: 'student_contract' },
  });

  const book = await LibraryBook.findById(issue.bookId).select('accessionCode isbn title author').lean();
  return {
    issueId: issue.issueCode,
    isbn: book?.isbn || book?.accessionCode || '—',
    bookTitle: book?.title ?? 'Library Book',
    author: book?.author ?? '—',
    issuedAt: issue.issuedAt.toISOString(),
    dueDate: issue.dueAt.toISOString(),
    reissueCount: issue.renewCount,
    maxReissues: MAX_RENEW_COUNT,
    overdueDays: 0,
    fineAmount: 0,
    status: 'ISSUED',
    canReissueOnline: issue.renewCount < MAX_RENEW_COUNT,
  };
}

/**
 * Purpose: Register saurabh-library's live contract provider into dev-student at API startup.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Registers liveLibraryProvider inside dev-student's crossModuleContracts module.
 */
export function registerSaurabhLibraryContracts(): void {
  registerLibraryContractProvider({
    getStudentLibrarySummary: getLiveStudentLibrarySummary,
    reissueBook: reissueStudentBookViaContract,
  });
}

/**
 * Purpose: Pure authorization guard for student library fine ledger access.
 * Allows only the student themselves, IT_CELL_ADMIN, PRINCIPAL, verified FinanceAccess staff,
 * or department-scoped HOD/DEAN/active Librarian covering the student's department.
 * Inputs: actor role/scope flags and target student departmentId.
 * Outputs: boolean true if permitted, false otherwise (caller throws 403).
 * Side Effects: None.
 */
export function canReadStudentLibraryFineLedger(input: {
  isSelfStudent: boolean;
  isAdminOrPrincipal: boolean;
  isVerifiedFinanceStaff: boolean;
  scopedDepartmentIds: string[];
  targetDepartmentId: string | null;
}): boolean {
  if (input.isSelfStudent || input.isAdminOrPrincipal || input.isVerifiedFinanceStaff) return true;
  if (!input.targetDepartmentId) return false;
  return input.scopedDepartmentIds.includes(input.targetDepartmentId);
}

/**
 * Purpose: Return pending library fines for a student in a Finance-ready contract format (yash-finance hook).
 * Inputs: actor authenticated user, studentId canonical student identifier.
 * Outputs: LibraryFinanceContractPayload with live pending fines and financeModuleConnected flag.
 * Side Effects: Queries User, StudentProfile, FinanceAccess (if registered), DepartmentLibrarian, BookIssue, LibraryBook, and LibraryPolicy collections.
 */
export async function getFinanceContractForStudent(
  actor: Actor,
  studentId: string,
): Promise<LibraryFinanceContractPayload> {
  const normalized = studentId.trim();
  const isSelfStudent =
    actor.assignments.some((a) => a.role === 'STUDENT') &&
    actor.studentId?.toUpperCase() === normalized.toUpperCase();
  const isAdminOrPrincipal = hasRole(actor, 'IT_CELL_ADMIN', 'PRINCIPAL');

  let isVerifiedFinanceStaff = false;
  if (!isSelfStudent && !isAdminOrPrincipal && mongoose.models.FinanceAccess) {
    isVerifiedFinanceStaff = Boolean(
      await mongoose.models.FinanceAccess.exists({ userId: actor.id, enabled: true }),
    );
  }

  let targetDepartmentId: string | null = null;
  let scopedDepartmentIds: string[] = [];
  if (!isSelfStudent && !isAdminOrPrincipal && !isVerifiedFinanceStaff) {
    const [profile, libAssignments] = await Promise.all([
      StudentProfile.findOne({ studentId: normalized.toUpperCase(), deletedAt: null })
        .select('departmentId')
        .lean(),
      DepartmentLibrarian.find({ userId: actor.id, status: 'active', deletedAt: null })
        .select('departmentId')
        .lean(),
    ]);
    targetDepartmentId = profile?.departmentId ? String(profile.departmentId) : null;
    scopedDepartmentIds = Array.from(
      new Set([
        ...actor.assignments
          .filter((a) => ['HOD', 'DEAN'].includes(a.role) && a.departmentId)
          .map((a) => String(a.departmentId)),
        ...libAssignments.map((l) => String(l.departmentId)),
      ]),
    );
  }

  if (
    !canReadStudentLibraryFineLedger({
      isSelfStudent,
      isAdminOrPrincipal,
      isVerifiedFinanceStaff,
      scopedDepartmentIds,
      targetDepartmentId,
    })
  ) {
    throw new LibraryError(403, 'You are not authorized to inspect this student fine ledger.');
  }

  const user = await findStudentUserByStudentId(normalized);
  if (!user) {
    throw new LibraryError(404, 'Student account not found.');
  }

  const issues = await BookIssue.find({
    deletedAt: null,
    $or: [{ borrowerUserId: user._id }, { borrowerStudentId: normalized }, { borrowerStudentId: normalized.toUpperCase() }],
  }).lean();

  const deptIds = [...new Set(issues.map((i) => String(i.departmentId)))];
  const [books, policies] = await Promise.all([
    issues.length ? LibraryBook.find({ _id: { $in: issues.map((i) => i.bookId) } }).select('accessionCode title').lean() : Promise.resolve([]),
    deptIds.length ? LibraryPolicy.find({ departmentId: { $in: deptIds } }).lean() : Promise.resolve([]),
  ]);
  const bookMap = new Map(books.map((b) => [String(b._id), b]));
  const policyMap = new Map(policies.map((p) => [String(p.departmentId), p]));
  const now = new Date();

  const items: FinancePendingFineItem[] = [];
  for (const issue of issues) {
    const policy = policyMap.get(String(issue.departmentId));
    const live = issue.status === 'issued'
      ? computeOverdueWithPolicy(issue.dueAt, now, {
          ratePerDay: issue.fineRatePerDay,
          graceDays: policy?.graceDays ?? 0,
          holidayDates: policy?.holidayDates ?? [],
        })
      : { overdueDays: issue.overdueDays, fineAmount: issue.fineAmount };

    const isPending = (issue.status === 'issued' && live.fineAmount > 0) || (issue.status !== 'issued' && issue.fineStatus === 'pending' && issue.fineAmount > 0);
    if (!isPending) continue;

    const book = bookMap.get(String(issue.bookId));
    items.push({
      issueCode: issue.issueCode,
      departmentId: String(issue.departmentId),
      bookTitle: book?.title ?? 'Library Book',
      accessionCode: book?.accessionCode ?? '—',
      dueAt: issue.dueAt.toISOString(),
      overdueDays: live.overdueDays,
      fineAmountInr: live.fineAmount,
      fineStatus: 'pending',
    });
  }

  const financeConnected = financeSyncProvider?.isFinanceReady() ?? false;
  return {
    available: true,
    financeModuleConnected: financeConnected,
    note: financeConnected
      ? 'Library fines synced with Finance Portal (yash-finance).'
      : 'Finance Portal (yash-finance) is not connected yet; fines remain tracked for offline library settlement.',
    studentId: user.studentId ?? normalized,
    currency: 'INR',
    totalPendingFineInr: items.reduce((sum, item) => sum + item.fineAmountInr, 0),
    items,
  };
}

/**
 * Purpose: Settle a returned/lost BookIssue fine when called by an authorized Finance module integration.
 * Inputs: actorId settling user ID, issueCode BookIssue code, receiptNo verified finance receipt reference.
 * Outputs: Updated fine status summary.
 * Side Effects: Updates BookIssue.fineStatus to 'paid_offline' with finance receipt note and writes AuditLog.
 */
export async function reconcileLibraryFineFromFinance(payload: {
  actorId: string;
  actorLabel: string;
  issueCode: string;
  receiptNo: string;
}) {
  const issue = await BookIssue.findOne({ issueCode: payload.issueCode.toUpperCase(), deletedAt: null });
  if (!issue) {
    throw new LibraryError(404, 'Library issue not found.');
  }
  if (issue.status === 'issued') {
    throw new LibraryError(409, 'Book must be returned before settling its final overdue fine.');
  }
  if (issue.fineStatus !== 'pending' || issue.fineAmount <= 0) {
    throw new LibraryError(409, 'This library issue does not have a pending fine.');
  }

  issue.fineStatus = 'paid_offline';
  issue.fineNote = `Finance receipt ${payload.receiptNo}`;
  await issue.save();

  await AuditLog.create({
    action: 'LIBRARY_FINE_UPDATED',
    actorId: payload.actorId,
    actorLabel: payload.actorLabel,
    targetId: String(issue._id),
    targetLabel: issue.issueCode,
    summary: `Reconciled ₹${issue.fineAmount} fine on ${issue.issueCode} via Finance receipt ${payload.receiptNo}.`,
    metadata: { departmentId: String(issue.departmentId), receiptNo: payload.receiptNo },
  });

  return { issueCode: issue.issueCode, fineAmount: issue.fineAmount, fineStatus: issue.fineStatus };
}

/**
 * Purpose: Provide read-only child library & clearance summary to a verified Parent account (fail-closed until shivank-parent links exist).
 * Inputs: actor authenticated PARENT user, studentId target child's studentId.
 * Outputs: ParentChildLibraryPayload (fail-closed 503/403 if unverified).
 * Side Effects: Calls registered guardianVerifier and queries library records only when verified.
 */
export async function getParentChildLibraryContract(
  actor: Actor,
  studentId: string,
): Promise<ParentChildLibraryPayload> {
  if (!hasRole(actor, 'PARENT')) {
    throw new LibraryError(403, 'Only Parent Portal accounts may access child library summaries.');
  }
  if (!guardianVerifier) {
    throw new LibraryError(503, 'Parent Portal (shivank-parent) guardian-student verification is not connected yet.');
  }
  const verified = await guardianVerifier.isVerifiedGuardian(actor.id, studentId.trim());
  if (!verified) {
    throw new LibraryError(403, 'You are not a verified guardian for this student ID.');
  }

  const user = await findStudentUserByStudentId(studentId);
  if (!user) {
    throw new LibraryError(404, 'Linked student account not found.');
  }

  const [clearance, librarySummary] = await Promise.all([
    buildClearanceReport(String(user._id)),
    getLiveStudentLibrarySummary(studentId),
  ]);

  return {
    available: true,
    guardianVerified: true,
    note: 'Read-only child library circulation and No-Dues clearance loaded via verified guardian link.',
    studentId: user.studentId ?? studentId,
    readOnly: true,
    clearance,
    librarySummary,
  };
}
