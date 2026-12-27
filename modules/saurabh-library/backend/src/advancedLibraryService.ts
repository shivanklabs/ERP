import mongoose from 'mongoose';
import type { Actor } from '../../../../shared/auth/backend/sessionAuth.js';
import { Department } from '../../../shivank-admin/database/models/Department.js';
import { User } from '../../../shivank-admin/database/models/User.js';
import { BookIssue } from '../../database/models/BookIssue.js';
import { BookRequest } from '../../database/models/BookRequest.js';
import { ClassCourseMapping } from '../../database/models/ClassCourseMapping.js';
import { LibraryAlert, type AlertChannel } from '../../database/models/LibraryAlert.js';
import { LibraryBook } from '../../database/models/LibraryBook.js';
import { getModulePolicyValue } from '../../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { LibraryPolicy } from '../../database/models/LibraryPolicy.js';
import { OnlineResource } from '../../database/models/OnlineResource.js';
import { ResourceBookmark } from '../../database/models/ResourceBookmark.js';
import { buildCsvDocument, computeOverdueWithPolicy, parseCsvRecords } from './libraryHelpers.js';
import { dispatchExternalNotification, getExternalProviderStatus } from './notificationProvider.js';
import {
  assertDepartmentLibrarian,
  DEFAULT_LOAN_DAYS,
  FINE_RATE_PER_DAY,
  isEligibleBorrower,
  LibraryError,
  loadDepartmentMap,
  MAX_ACTIVE_ISSUES_PER_BORROWER,
  writeAudit,
} from './libraryService.js';

export type ResolvedDepartmentPolicy = {
  departmentId: string;
  studentMaxIssues: number;
  facultyMaxIssues: number;
  staffMaxIssues: number;
  defaultLoanDays: number;
  fineRatePerDay: number;
  graceDays: number;
  holidayDates: string[];
};

/**
 * Purpose: Load a department's configured LibraryPolicy or fallback defaults.
 * Inputs: departmentId target department ObjectId string.
 * Outputs: ResolvedDepartmentPolicy object.
 * Side Effects: Queries LibraryPolicy collection.
 */
export async function getDepartmentPolicyConfig(departmentId: string): Promise<ResolvedDepartmentPolicy> {
  const [saved, cpFineRate, cpGraceDays, cpLoanDays, cpMaxIssues] = await Promise.all([
    LibraryPolicy.findOne({ departmentId }).lean(),
    getModulePolicyValue('library', 'fineRatePerDay', FINE_RATE_PER_DAY),
    getModulePolicyValue('library', 'graceDays', 0),
    getModulePolicyValue('library', 'defaultLoanDays', DEFAULT_LOAN_DAYS),
    getModulePolicyValue('library', 'studentMaxIssues', MAX_ACTIVE_ISSUES_PER_BORROWER),
  ]);
  return {
    departmentId,
    studentMaxIssues: saved?.studentMaxIssues ?? cpMaxIssues,
    facultyMaxIssues: saved?.facultyMaxIssues ?? 8,
    staffMaxIssues: saved?.staffMaxIssues ?? MAX_ACTIVE_ISSUES_PER_BORROWER,
    defaultLoanDays: saved?.defaultLoanDays ?? cpLoanDays,
    fineRatePerDay: saved?.fineRatePerDay ?? cpFineRate,
    graceDays: saved?.graceDays ?? cpGraceDays,
    holidayDates: saved?.holidayDates ?? [],
  };
}

/**
 * Purpose: Resolve the active-issue borrow cap for a borrower inside a department based on role policy.
 * Inputs: assignments borrower User assignments, policy ResolvedDepartmentPolicy.
 * Outputs: Maximum active issue limit integer.
 * Side Effects: None.
 */
export function resolveMaxIssuesForAssignments(
  assignments: Array<{ role: string }>,
  policy: ResolvedDepartmentPolicy,
): number {
  if (assignments.some((entry) => ['FACULTY', 'HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(entry.role))) {
    return policy.facultyMaxIssues;
  }
  if (assignments.some((entry) => ['STAFF', 'CLASS_MENTOR'].includes(entry.role))) {
    return policy.staffMaxIssues;
  }
  return policy.studentMaxIssues;
}

/**
 * Purpose: Retrieve editable LibraryPolicy settings for a department's Faculty Librarian.
 * Inputs: actor Faculty Librarian, departmentId scoped department ID.
 * Outputs: ResolvedDepartmentPolicy.
 * Side Effects: Verifies librarian role and queries LibraryPolicy.
 */
export async function getManagedDepartmentPolicy(actor: Actor, departmentId: string) {
  await assertDepartmentLibrarian(actor, departmentId);
  return getDepartmentPolicyConfig(departmentId);
}

/**
 * Purpose: Update role-wise limits, default loan days, grace days, and holidays for a department library.
 * Inputs: actor Faculty Librarian, payload validated policy fields.
 * Outputs: Updated ResolvedDepartmentPolicy.
 * Side Effects: Upserts LibraryPolicy document and writes AuditLog.
 */
export async function updateManagedDepartmentPolicy(
  actor: Actor,
  payload: {
    departmentId: string;
    studentMaxIssues: number;
    facultyMaxIssues: number;
    staffMaxIssues: number;
    defaultLoanDays: number;
    fineRatePerDay: number;
    graceDays: number;
    holidayDates: string[];
  },
) {
  await assertDepartmentLibrarian(actor, payload.departmentId);
  const holidayDates = [...new Set(payload.holidayDates.map((d) => d.trim()))].sort();

  const updated = await LibraryPolicy.findOneAndUpdate(
    { departmentId: payload.departmentId },
    {
      $set: {
        studentMaxIssues: payload.studentMaxIssues,
        facultyMaxIssues: payload.facultyMaxIssues,
        staffMaxIssues: payload.staffMaxIssues,
        defaultLoanDays: payload.defaultLoanDays,
        fineRatePerDay: payload.fineRatePerDay,
        graceDays: payload.graceDays,
        holidayDates,
        updatedBy: actor.id,
      },
    },
    { upsert: true, new: true, runValidators: true },
  ).lean();

  await writeAudit(
    actor,
    'LIBRARY_POLICY_UPDATED',
    `Updated department library policy (grace ${payload.graceDays}d, default ${payload.defaultLoanDays}d, ₹${payload.fineRatePerDay}/day).`,
    payload.departmentId,
    payload.departmentId,
    { departmentId: payload.departmentId },
  );

  return {
    departmentId: payload.departmentId,
    studentMaxIssues: updated.studentMaxIssues,
    facultyMaxIssues: updated.facultyMaxIssues,
    staffMaxIssues: updated.staffMaxIssues,
    defaultLoanDays: updated.defaultLoanDays,
    fineRatePerDay: updated.fineRatePerDay,
    graceDays: updated.graceDays,
    holidayDates: updated.holidayDates,
  };
}

/**
 * Purpose: Compute a borrower's Library No-Dues Clearance status across all departments (and per-department).
 * Inputs: targetUserId User ObjectId string, optional scopeDepartmentId filter.
 * Outputs: Clearance report object indicating cleared boolean, blocking active issues, and pending fines.
 * Side Effects: Queries User, BookIssue, LibraryPolicy, and Department collections.
 */
export async function buildClearanceReport(targetUserId: string, scopeDepartmentId?: string) {
  const user = await User.findOne({ _id: targetUserId, deletedAt: null })
    .select('loginId displayName studentId status assignments')
    .lean();
  if (!user) {
    throw new LibraryError(404, 'Account not found.');
  }

  const issueFilter: Record<string, unknown> = { borrowerUserId: targetUserId, deletedAt: null };
  if (scopeDepartmentId) issueFilter.departmentId = scopeDepartmentId;

  const issues = await BookIssue.find(issueFilter)
    .select('issueCode departmentId bookId dueAt status fineRatePerDay fineAmount fineStatus')
    .lean();

  const deptIds = [...new Set(issues.map((item) => String(item.departmentId)))];
  const [deptMap, policies, books] = await Promise.all([
    loadDepartmentMap(deptIds),
    LibraryPolicy.find({ departmentId: { $in: deptIds } }).lean(),
    LibraryBook.find({ _id: { $in: issues.map((item) => item.bookId) } }).select('accessionCode title').lean(),
  ]);

  const policyMap = new Map(policies.map((p) => [String(p.departmentId), p]));
  const bookMap = new Map(books.map((b) => [String(b._id), { accessionCode: b.accessionCode, title: b.title }]));
  const now = new Date();

  let activeIssuesCount = 0;
  let pendingFinesTotal = 0;
  const blockingItems: Array<{
    issueCode: string;
    departmentName: string;
    bookTitle: string;
    accessionCode: string;
    status: string;
    dueAt: string;
    fineAmount: number;
    fineStatus: string;
  }> = [];

  for (const issue of issues) {
    const deptId = String(issue.departmentId);
    const policy = policyMap.get(deptId);
    const live = issue.status === 'issued'
      ? computeOverdueWithPolicy(issue.dueAt, now, {
          ratePerDay: issue.fineRatePerDay,
          graceDays: policy?.graceDays ?? 0,
          holidayDates: policy?.holidayDates ?? [],
        })
      : { fineAmount: issue.fineAmount };

    const isBlockingActive = issue.status === 'issued';
    const isBlockingFine =
      (issue.status === 'issued' && live.fineAmount > 0) ||
      (issue.status !== 'issued' && issue.fineStatus === 'pending' && issue.fineAmount > 0);

    if (isBlockingActive) activeIssuesCount += 1;
    if (isBlockingFine) pendingFinesTotal += live.fineAmount;

    if (isBlockingActive || isBlockingFine) {
      const dept = deptMap.get(deptId);
      const book = bookMap.get(String(issue.bookId));
      blockingItems.push({
        issueCode: issue.issueCode,
        departmentName: dept?.name ?? 'Department',
        bookTitle: book?.title ?? 'Book',
        accessionCode: book?.accessionCode ?? '—',
        status: issue.status,
        dueAt: issue.dueAt.toISOString(),
        fineAmount: live.fineAmount,
        fineStatus: issue.status === 'issued' && live.fineAmount > 0 ? 'pending' : issue.fineStatus,
      });
    }
  }

  return {
    checkedAt: now.toISOString(),
    scope: scopeDepartmentId ? 'department' : 'college_wide',
    borrower: {
      userId: String(user._id),
      loginId: user.loginId,
      displayName: user.displayName,
      studentId: user.studentId ?? null,
      status: user.status,
    },
    cleared: activeIssuesCount === 0 && pendingFinesTotal === 0,
    activeIssuesCount,
    pendingFinesTotal,
    blockingItems,
  };
}

/**
 * Purpose: Return the signed-in borrower's college-wide Library No-Dues Clearance status.
 * Inputs: actor authenticated eligible user.
 * Outputs: Clearance report object.
 * Side Effects: Queries User, BookIssue, LibraryPolicy, Department, LibraryBook.
 */
export async function getMyLibraryClearance(actor: Actor) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Library clearance is unavailable for this account type.');
  }
  return buildClearanceReport(actor.id);
}

/**
 * Purpose: Let a department Faculty Librarian verify No-Dues Clearance for any student/borrower by Login ID or Student ID.
 * Inputs: actor Faculty Librarian, departmentId scoped department ID, identifier loginId or studentId.
 * Outputs: Both department-scoped and college-wide clearance summaries.
 * Side Effects: Verifies librarian role and queries collections.
 */
export async function checkBorrowerClearanceAsLibrarian(
  actor: Actor,
  departmentId: string,
  identifier: string,
) {
  await assertDepartmentLibrarian(actor, departmentId);
  const normalized = identifier.trim();
  const user = await User.findOne({
    deletedAt: null,
    $or: [{ loginId: normalized.toUpperCase() }, { studentId: normalized }],
  })
    .select('_id')
    .lean();
  if (!user) {
    throw new LibraryError(404, 'No user found for that Login ID or Student ID.');
  }

  const [departmentClearance, collegeWideClearance] = await Promise.all([
    buildClearanceReport(String(user._id), departmentId),
    buildClearanceReport(String(user._id)),
  ]);
  return { departmentClearance, collegeWideClearance };
}

/**
 * Purpose: Bulk import books into a department library from validated CSV rows (max 200 rows per batch).
 * Inputs: actor Faculty Librarian, departmentId scoped department ID, csvText raw CSV string.
 * Outputs: Summary { createdCount, skippedCount, errors }.
 * Side Effects: Inserts LibraryBook records and writes AuditLog.
 */
export async function bulkImportBooksCsv(actor: Actor, departmentId: string, csvText: string) {
  await assertDepartmentLibrarian(actor, departmentId);
  const rows = parseCsvRecords(csvText, 200);
  if (!rows.length) {
    throw new LibraryError(400, 'CSV must include a header row and at least one data row (max 200 rows).');
  }

  let createdCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const rowNum = idx + 2;
    const accessionCode = (row.accessioncode || row.accession_code || '').toUpperCase();
    const title = row.title || '';
    const author = row.author || '';
    const category = row.category || 'General';
    const totalCopies = Number(row.totalcopies || row.total_copies || '1');

    if (!/^[A-Z0-9-]{2,40}$/.test(accessionCode) || title.length < 2 || author.length < 2 || !Number.isInteger(totalCopies) || totalCopies < 1 || totalCopies > 5000) {
      skippedCount += 1;
      errors.push(`Row ${rowNum}: invalid accession_code, title, author, or total_copies.`);
      continue;
    }

    const exists = await LibraryBook.exists({ departmentId, accessionCode, deletedAt: null });
    if (exists) {
      skippedCount += 1;
      errors.push(`Row ${rowNum}: ${accessionCode} already exists in this department.`);
      continue;
    }

    await LibraryBook.create({
      departmentId,
      accessionCode,
      isbn: (row.isbn || '').toUpperCase().slice(0, 32),
      title: title.slice(0, 180),
      author: author.slice(0, 140),
      category: category.slice(0, 80),
      publisher: (row.publisher || '').slice(0, 120),
      edition: (row.edition || '').slice(0, 40),
      shelfCode: (row.shelfcode || row.shelf_code || '').toUpperCase().slice(0, 40),
      totalCopies,
      availableCopies: totalCopies,
      status: 'active',
      createdBy: actor.id,
      updatedBy: actor.id,
    });
    createdCount += 1;
  }

  if (createdCount > 0) {
    await writeAudit(
      actor,
      'LIBRARY_BOOKS_BULK_IMPORTED',
      `Bulk imported ${createdCount} books (${skippedCount} skipped).`,
      departmentId,
      departmentId,
      { departmentId, createdCount, skippedCount },
    );
  }

  return { createdCount, skippedCount, errors: errors.slice(0, 20) };
}

/**
 * Purpose: Bulk import Department Class → Course mappings from validated CSV rows (max 200 rows).
 * Inputs: actor Faculty Librarian, departmentId scoped department ID, csvText raw CSV string.
 * Outputs: Summary { createdCount, skippedCount, errors }.
 * Side Effects: Inserts ClassCourseMapping records and writes AuditLog.
 */
export async function bulkImportMappingsCsv(actor: Actor, departmentId: string, csvText: string) {
  await assertDepartmentLibrarian(actor, departmentId);
  const rows = parseCsvRecords(csvText, 200);
  if (!rows.length) {
    throw new LibraryError(400, 'CSV must include a header row (class_id,course_code,course_name,semester) and at least one row.');
  }

  let createdCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const rowNum = idx + 2;
    const classId = (row.classid || row.class_id || '').toUpperCase();
    const courseCode = (row.coursecode || row.course_code || '').toUpperCase();
    const courseName = row.coursename || row.course_name || '';
    const semester = row.semester || '';

    if (classId.length < 2 || !/^[A-Z0-9-]{2,40}$/.test(courseCode) || courseName.length < 2) {
      skippedCount += 1;
      errors.push(`Row ${rowNum}: invalid class_id, course_code, or course_name.`);
      continue;
    }

    const exists = await ClassCourseMapping.exists({ departmentId, classId, courseCode, deletedAt: null });
    if (exists) {
      skippedCount += 1;
      errors.push(`Row ${rowNum}: ${classId} → ${courseCode} already exists.`);
      continue;
    }

    await ClassCourseMapping.create({
      departmentId,
      classId: classId.slice(0, 80),
      courseCode,
      courseName: courseName.slice(0, 140),
      semester: semester.slice(0, 40),
      status: 'active',
      createdBy: actor.id,
      updatedBy: actor.id,
    });
    createdCount += 1;
  }

  if (createdCount > 0) {
    await writeAudit(
      actor,
      'LIBRARY_MAPPINGS_BULK_IMPORTED',
      `Bulk imported ${createdCount} class-course mappings (${skippedCount} skipped).`,
      departmentId,
      departmentId,
      { departmentId, createdCount, skippedCount },
    );
  }

  return { createdCount, skippedCount, errors: errors.slice(0, 20) };
}

/**
 * Purpose: Export a department's overdue issues and pending fines as a formula-safe CSV string.
 * Inputs: actor Faculty Librarian, departmentId scoped department ID.
 * Outputs: Object { filename, csv }.
 * Side Effects: Queries BookIssue, LibraryBook, LibraryPolicy, Department, User collections.
 */
export async function exportDepartmentDefaultersCsv(actor: Actor, departmentId: string) {
  await assertDepartmentLibrarian(actor, departmentId);
  const [policy, dept, issues] = await Promise.all([
    getDepartmentPolicyConfig(departmentId),
    Department.findById(departmentId).select('code').lean(),
    BookIssue.find({
      departmentId,
      deletedAt: null,
      $or: [{ status: 'issued', dueAt: { $lt: new Date() } }, { fineStatus: 'pending', fineAmount: { $gt: 0 } }],
    })
      .sort({ dueAt: 1 })
      .limit(500)
      .lean(),
  ]);

  const [books, users] = await Promise.all([
    LibraryBook.find({ _id: { $in: issues.map((i) => i.bookId) } }).select('accessionCode title').lean(),
    User.find({ _id: { $in: issues.map((i) => i.borrowerUserId) } }).select('displayName').lean(),
  ]);
  const bookMap = new Map(books.map((b) => [String(b._id), b]));
  const userMap = new Map(users.map((u) => [String(u._id), u.displayName]));
  const now = new Date();

  const rows = issues.map((issue) => {
    const book = bookMap.get(String(issue.bookId));
    const metrics = issue.status === 'issued'
      ? computeOverdueWithPolicy(issue.dueAt, now, {
          ratePerDay: issue.fineRatePerDay,
          graceDays: policy.graceDays,
          holidayDates: policy.holidayDates,
        })
      : { overdueDays: issue.overdueDays, fineAmount: issue.fineAmount };
    return [
      issue.issueCode,
      issue.borrowerLoginId,
      userMap.get(String(issue.borrowerUserId)) ?? issue.borrowerLoginId,
      issue.borrowerStudentId ?? '',
      book?.accessionCode ?? '',
      book?.title ?? '',
      issue.dueAt.toISOString().slice(0, 10),
      issue.status,
      metrics.overdueDays,
      metrics.fineAmount,
      issue.status === 'issued' && metrics.fineAmount > 0 ? 'pending' : issue.fineStatus,
    ];
  });

  const csv = buildCsvDocument(
    ['Issue Code', 'Login ID', 'Borrower Name', 'Student ID', 'Accession Code', 'Book Title', 'Due Date', 'Status', 'Overdue Days', 'Fine (INR)', 'Fine Status'],
    rows,
  );
  const code = dept?.code ?? 'DEPT';
  return { filename: `library-defaulters-${code}-${now.toISOString().slice(0, 10)}.csv`, csv };
}

/**
 * Purpose: Toggle a bookmark on an online resource for the authenticated user.
 * Inputs: actor eligible user, resourceId OnlineResource ObjectId, note optional study note.
 * Outputs: { resourceId, bookmarked }.
 * Side Effects: Inserts or deletes ResourceBookmark document.
 */
export async function toggleResourceBookmark(actor: Actor, resourceId: string, note: string = '') {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Bookmarks are unavailable for this account type.');
  }
  const resourceExists = await OnlineResource.exists({ _id: resourceId, status: 'active', deletedAt: null });
  if (!resourceExists) {
    throw new LibraryError(404, 'Online resource not found.');
  }

  const existing = await ResourceBookmark.findOne({ userId: actor.id, resourceId });
  if (existing) {
    await ResourceBookmark.deleteOne({ _id: existing._id });
    return { resourceId, bookmarked: false };
  }
  await ResourceBookmark.create({ userId: actor.id, resourceId, note });
  return { resourceId, bookmarked: true };
}

/**
 * Purpose: Record a view/open event when an eligible user opens an online resource link.
 * Inputs: actor eligible user, resourceId OnlineResource ObjectId.
 * Outputs: { resourceId, viewCount }.
 * Side Effects: Increments OnlineResource.viewCount and updates lastViewedAt.
 */
export async function trackResourceOpen(actor: Actor, resourceId: string) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Online resources are unavailable for this account type.');
  }
  const updated = await OnlineResource.findOneAndUpdate(
    { _id: resourceId, status: 'active', deletedAt: null },
    { $inc: { viewCount: 1 }, $set: { lastViewedAt: new Date() } },
    { new: true },
  )
    .select('viewCount')
    .lean();
  if (!updated) {
    throw new LibraryError(404, 'Online resource not found.');
  }
  return { resourceId, viewCount: updated.viewCount };
}

/**
 * Purpose: Synchronize automatic due-soon (<=2 days) and overdue In-App alerts for the signed-in borrower, then return alerts.
 * Inputs: actor eligible borrower.
 * Outputs: { unreadCount, items, externalProvidersConfigured }.
 * Side Effects: Inserts missing due_soon/overdue in_app LibraryAlert notifications.
 */
export async function listMyAlertsAndSyncReminders(actor: Actor) {
  if (!isEligibleBorrower(actor)) {
    throw new LibraryError(403, 'Library alerts are unavailable for this account type.');
  }
  const now = new Date();
  const twoDaysLater = new Date(now.getTime() + 2 * 86_400_000);

  const activeIssues = await BookIssue.find({
    borrowerUserId: actor.id,
    status: 'issued',
    dueAt: { $lte: twoDaysLater },
    deletedAt: null,
  })
    .select('issueCode departmentId bookId dueAt fineRatePerDay')
    .lean();

  if (activeIssues.length) {
    const [existingAlerts, books, policies] = await Promise.all([
      LibraryAlert.find({
        recipientUserId: actor.id,
        relatedIssueId: { $in: activeIssues.map((i) => i._id) },
        alertType: { $in: ['due_soon', 'overdue'] },
      })
        .select('relatedIssueId alertType')
        .lean(),
      LibraryBook.find({ _id: { $in: activeIssues.map((i) => i.bookId) } }).select('title').lean(),
      LibraryPolicy.find({ departmentId: { $in: activeIssues.map((i) => i.departmentId) } }).lean(),
    ]);

    const bookMap = new Map(books.map((b) => [String(b._id), b.title]));
    const policyMap = new Map(policies.map((p) => [String(p.departmentId), p]));
    const existingSet = new Set(existingAlerts.map((a) => `${String(a.relatedIssueId)}:${a.alertType}`));

    for (const issue of activeIssues) {
      const policy = policyMap.get(String(issue.departmentId));
      const metrics = computeOverdueWithPolicy(issue.dueAt, now, {
        ratePerDay: issue.fineRatePerDay,
        graceDays: policy?.graceDays ?? 0,
        holidayDates: policy?.holidayDates ?? [],
      });
      const alertType = metrics.isOverdue ? 'overdue' : 'due_soon';
      const key = `${String(issue._id)}:${alertType}`;
      if (existingSet.has(key)) continue;

      const bookTitle = bookMap.get(String(issue.bookId)) ?? issue.issueCode;
      await LibraryAlert.create({
        recipientUserId: actor.id,
        departmentId: issue.departmentId,
        relatedIssueId: issue._id,
        alertType,
        channel: 'in_app',
        deliveryStatus: 'delivered',
        title: metrics.isOverdue ? `Overdue Book: ${bookTitle}` : `Due Soon: ${bookTitle}`,
        message: metrics.isOverdue
          ? `Issue ${issue.issueCode} is overdue (${metrics.overdueDays}d, ₹${metrics.fineAmount} fine @ ₹${issue.fineRatePerDay}/day). Please return it.`
          : `Issue ${issue.issueCode} is due on ${issue.dueAt.toISOString().slice(0, 10)}. Return or renew on time to avoid ₹${issue.fineRatePerDay}/day fine.`,
        createdBy: actor.id,
      });
      existingSet.add(key);
    }
  }

  const [items, unreadCount] = await Promise.all([
    LibraryAlert.find({ recipientUserId: actor.id }).sort({ createdAt: -1 }).limit(60).lean(),
    LibraryAlert.countDocuments({ recipientUserId: actor.id, isRead: false }),
  ]);

  const deptMap = await loadDepartmentMap(items.map((item) => item.departmentId));

  return {
    unreadCount,
    externalProvidersConfigured: getExternalProviderStatus(),
    items: items.map((item) => ({
      _id: String(item._id),
      departmentName: deptMap.get(String(item.departmentId))?.name ?? 'Library',
      alertType: item.alertType,
      channel: item.channel,
      deliveryStatus: item.deliveryStatus,
      providerMessageId: item.providerMessageId ?? null,
      errorDetail: item.errorDetail ?? null,
      title: item.title,
      message: item.message,
      isRead: item.isRead,
      createdAt: item.createdAt.toISOString(),
    })),
  };
}

/**
 * Purpose: Mark an in-app library alert as read by its recipient.
 * Inputs: actor alert recipient, alertId LibraryAlert ObjectId.
 * Outputs: { _id, isRead }.
 * Side Effects: Updates LibraryAlert.isRead and readAt.
 */
export async function markMyAlertRead(actor: Actor, alertId: string) {
  const alert = await LibraryAlert.findOneAndUpdate(
    { _id: alertId, recipientUserId: actor.id },
    { $set: { isRead: true, readAt: new Date() } },
    { new: true },
  ).lean();
  if (!alert) {
    throw new LibraryError(404, 'Alert not found.');
  }
  return { _id: String(alert._id), isRead: alert.isRead };
}

/**
 * Purpose: Send a borrower reminder alert from the Faculty Librarian desk (In-App live; SMS/WhatsApp marked provider_not_configured per project rules).
 * Inputs: actor Faculty Librarian, issueId BookIssue ObjectId, channel 'in_app' | 'sms' | 'whatsapp', customMessage optional note.
 * Outputs: Created alert record and honest deliveryStatus.
 * Side Effects: Inserts LibraryAlert and writes AuditLog.
 */
export async function sendIssueReminderAlert(
  actor: Actor,
  issueId: string,
  channel: AlertChannel,
  customMessage?: string,
) {
  const issue = await BookIssue.findOne({ _id: issueId, deletedAt: null }).lean();
  if (!issue) {
    throw new LibraryError(404, 'Issue record not found.');
  }
  await assertDepartmentLibrarian(actor, String(issue.departmentId));

  const [book, policy, borrowerUser] = await Promise.all([
    LibraryBook.findById(issue.bookId).select('title').lean(),
    getDepartmentPolicyConfig(String(issue.departmentId)),
    User.findById(issue.borrowerUserId).select('loginId displayName email').lean(),
  ]);
  const metrics = issue.status === 'issued'
    ? computeOverdueWithPolicy(issue.dueAt, new Date(), {
        ratePerDay: issue.fineRatePerDay,
        graceDays: policy.graceDays,
        holidayDates: policy.holidayDates,
      })
    : { overdueDays: issue.overdueDays, fineAmount: issue.fineAmount, isOverdue: issue.overdueDays > 0 };

  const bookTitle = book?.title ?? issue.issueCode;
  const title = `Library Reminder: ${bookTitle}`;
  const message =
    customMessage?.trim() ||
    (metrics.isOverdue
      ? `Reminder: "${bookTitle}" (${issue.issueCode}) is overdue by ${metrics.overdueDays} day(s). Current fine: ₹${metrics.fineAmount}. Please return it to the department library.`
      : `Reminder: "${bookTitle}" (${issue.issueCode}) is due on ${issue.dueAt.toISOString().slice(0, 10)}.`);

  const externalResult = channel === 'in_app'
    ? { deliveryStatus: 'delivered' as const, providerMessageId: null, errorDetail: null, note: 'In-app reminder delivered.' }
    : await dispatchExternalNotification({
        channel,
        recipientLoginId: borrowerUser?.loginId ?? issue.borrowerLoginId,
        recipientName: borrowerUser?.displayName ?? issue.borrowerLoginId,
        recipientEmail: borrowerUser?.email ?? null,
        departmentId: String(issue.departmentId),
        issueCode: issue.issueCode,
        title,
        message,
      });

  const created = await LibraryAlert.create({
    recipientUserId: issue.borrowerUserId,
    departmentId: issue.departmentId,
    relatedIssueId: issue._id,
    alertType: 'manual_reminder',
    channel,
    deliveryStatus: externalResult.deliveryStatus,
    providerMessageId: externalResult.providerMessageId,
    errorDetail: externalResult.errorDetail,
    title,
    message,
    createdBy: actor.id,
  });

  // Always ensure an in-app copy when an external channel is attempted or unconfigured/failed.
  if (channel !== 'in_app') {
    await LibraryAlert.create({
      recipientUserId: issue.borrowerUserId,
      departmentId: issue.departmentId,
      relatedIssueId: issue._id,
      alertType: 'manual_reminder',
      channel: 'in_app',
      deliveryStatus: 'delivered',
      title,
      message,
      createdBy: actor.id,
    });
  }

  await writeAudit(
    actor,
    'LIBRARY_ALERT_DISPATCHED',
    `Created ${channel} reminder (${externalResult.deliveryStatus}) for ${issue.issueCode}.`,
    String(created._id),
    issue.issueCode,
    { departmentId: String(issue.departmentId), channel, deliveryStatus: externalResult.deliveryStatus },
  );

  return {
    _id: String(created._id),
    channel,
    deliveryStatus: externalResult.deliveryStatus,
    providerMessageId: externalResult.providerMessageId,
    note: externalResult.note,
  };
}

/**
 * Purpose: Retry dispatching a previously failed or unconfigured SMS/WhatsApp LibraryAlert via configured webhook.
 * Inputs: actor Faculty Librarian, alertId LibraryAlert ObjectId.
 * Outputs: Updated alert delivery status and note.
 * Side Effects: Calls external webhook if configured, updates LibraryAlert, writes AuditLog.
 */
export async function retryDepartmentAlert(actor: Actor, alertId: string) {
  const alert = await LibraryAlert.findById(alertId);
  if (!alert) {
    throw new LibraryError(404, 'Alert not found.');
  }
  await assertDepartmentLibrarian(actor, String(alert.departmentId));
  if (alert.channel === 'in_app') {
    throw new LibraryError(400, 'In-app alerts do not require external retry.');
  }
  if (alert.deliveryStatus === 'delivered') {
    return { _id: String(alert._id), deliveryStatus: alert.deliveryStatus, note: 'Alert is already delivered.' };
  }

  const [user, issue] = await Promise.all([
    User.findById(alert.recipientUserId).select('loginId displayName email').lean(),
    alert.relatedIssueId ? BookIssue.findById(alert.relatedIssueId).select('issueCode').lean() : Promise.resolve(null),
  ]);

  const result = await dispatchExternalNotification({
    channel: alert.channel,
    recipientLoginId: user?.loginId ?? 'MEMBER',
    recipientName: user?.displayName ?? 'Member',
    recipientEmail: user?.email ?? null,
    departmentId: String(alert.departmentId),
    issueCode: issue?.issueCode ?? 'LIBRARY',
    title: alert.title,
    message: alert.message,
  });

  alert.deliveryStatus = result.deliveryStatus;
  alert.providerMessageId = result.providerMessageId;
  alert.errorDetail = result.errorDetail;
  await alert.save();

  await writeAudit(
    actor,
    'LIBRARY_ALERT_RETRIED',
    `Retried ${alert.channel} alert (${result.deliveryStatus}).`,
    String(alert._id),
    issue?.issueCode,
    { departmentId: String(alert.departmentId), deliveryStatus: result.deliveryStatus },
  );

  return { _id: String(alert._id), deliveryStatus: result.deliveryStatus, note: result.note };
}

/**
 * Purpose: List recent alert logs / outbox history for the librarian's department.
 * Inputs: actor Faculty Librarian, departmentId scoped department ID.
 * Outputs: Array of recent LibraryAlert entries and webhook provider flags.
 * Side Effects: Queries LibraryAlert and User collections.
 */
export async function listDepartmentAlertLog(actor: Actor, departmentId: string) {
  await assertDepartmentLibrarian(actor, departmentId);
  const rows = await LibraryAlert.find({ departmentId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  const users = await User.find({ _id: { $in: rows.map((r) => r.recipientUserId) } })
    .select('loginId displayName')
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  return {
    externalProvidersConfigured: getExternalProviderStatus(),
    items: rows.map((row) => {
      const recipient = userMap.get(String(row.recipientUserId));
      return {
        _id: String(row._id),
        recipientLoginId: recipient?.loginId ?? '—',
        recipientName: recipient?.displayName ?? 'Member',
        alertType: row.alertType,
        channel: row.channel,
        deliveryStatus: row.deliveryStatus,
        providerMessageId: row.providerMessageId ?? null,
        errorDetail: row.errorDetail ?? null,
        title: row.title,
        message: row.message,
        isRead: row.isRead,
        createdAt: row.createdAt.toISOString(),
      };
    }),
  };
}
