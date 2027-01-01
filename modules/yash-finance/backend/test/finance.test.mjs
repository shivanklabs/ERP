import { today, fiscalStart, trial } from '../../accounts.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { studentRouter } from '../../../dev-student/backend/src/routes.ts';
import { StudentProfile } from '../../../../shared/academics-core/index.ts';
import { parentRouter } from '../../../shivank-parent/backend/src/routes.ts';
import { ParentProfile } from '../../../shivank-parent/database/models/ParentProfile.ts';
import { GuardianStudentLink } from '../../../shivank-parent/database/models/GuardianStudentLink.ts';
import { createCommunicationRouter } from '../../../communication/backend/src/routes.ts';
import { authRouter } from '../../../../apps/api/src/routes/auth.ts';
import { User } from '../../../shivank-admin/database/models/User.ts';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.ts';
import { BookIssue } from '../../../saurabh-library/database/models/BookIssue.ts';
import { fetchStudentFeeContract } from '../../../dev-student/backend/src/contracts/crossModuleContracts.ts';
import { financeRouter } from '../routes.ts';
import { initFinance } from '../contracts.ts';
import { Invoice } from '../../database/models.ts';
import { statement, line } from '../ledger.ts';
import { matchPendingInvoiceFilter } from '../feeNoticeStudio.ts';

const bill = { grossPaise: 15001, scholarshipPaise: 5000, title: 'Tuition', receipts: [] };
test('scholarships reduce the bill without increasing collections', () => {
  assert.equal(line(bill).amount, 100.01);
  assert.equal(line({ ...bill, scholarshipPaise: 15001 }).status, 'PAID');
  assert.equal(statement([bill]).totalPaid, 0);
});
test('partial receipts, exact totals and void exclusions', () => {
  const partial = { ...bill, receipts: [{ amountPaise: 5001 }] };
  const result = statement([partial, bill, { ...bill, voidedAt: new Date() }]);
  assert.equal(result.totalDue, 150.01);
  assert.equal(result.totalBilled, 200.02);
  assert.equal(result.invoices[0].status, 'PARTIAL');
  assert.equal(result.receipts.length, 1);
});
test('reject inconsistent balances', () => {
  assert.throws(() => line({ ...bill, receipts: [{ amountPaise: 10002 }] }));
});
test('matchPendingInvoiceFilter handles OVERDUE, DUE_WITHIN_DAYS, ALL_PENDING, and zero balance', () => {
  const now = new Date('2027-01-10T10:00:00Z');
  assert.equal(matchPendingInvoiceFilter('2027-01-05', 100, { filterMode: 'OVERDUE' }, now), true);
  assert.equal(matchPendingInvoiceFilter('2027-01-15', 100, { filterMode: 'OVERDUE' }, now), false);
  assert.equal(matchPendingInvoiceFilter('2027-01-15', 100, { filterMode: 'DUE_WITHIN_DAYS', dueWithinDays: 7 }, now), true);
  assert.equal(matchPendingInvoiceFilter('2027-01-25', 100, { filterMode: 'DUE_WITHIN_DAYS', dueWithinDays: 7 }, now), false);
  assert.equal(matchPendingInvoiceFilter('2027-01-25', 100, { filterMode: 'ALL_PENDING' }, now), true);
  assert.equal(matchPendingInvoiceFilter('2027-01-05', 0, { filterMode: 'OVERDUE' }, now), false);
});
test('feeNoticeStudio dispatches overdue notices strictly via NotificationOutbox with verified guardians and AuditLog', () => {
  const src = readFileSync(new URL('../feeNoticeStudio.ts', import.meta.url), 'utf8');
  assert.match(src, /verificationStatus: 'verified'/);
  assert.match(src, /enqueueNotificationOutbox\(/);
  assert.doesNotMatch(src, /dispatchAccountNotification\(/);
  assert.match(src, /FEE_NOTICE_SENT/);
  assert.doesNotMatch(src, /audienceScope:/);
});

const port = process.env.FINANCE_TEST_MONGO_PORT;
test('Finance HTTP, persistence and cross-module contracts', { skip: !port }, async t => {
  assert.match(port, /^\d{1,5}$/);
  const name = 'finance_test_' + randomUUID().replaceAll('-', '');
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/' + name, { serverSelectionTimeoutMS: 4000 });
  t.after(async () => {
    if (mongoose.connection.name === name) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  initFinance();
  const app = express();
  app.use(express.json(), session({ secret: randomUUID(), resave: false, saveUninitialized: false }));
  app.use('/auth', authRouter);
  app.use('/finance', financeRouter);
  app.use('/student', studentRouter);
  app.use('/parent', parentRouter);
  app.use('/comm', createCommunicationRouter());
  app.use((err, _req, res, _next) => res.status(err.code === 11000 ? 409 : err.name === 'ZodError' ? 400 : 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const password = randomUUID();
  const passwordHash = await bcrypt.hash(password, 4);
  const studentId = 'STU-TEST';
  const users = await Promise.all(['IT_CELL_ADMIN', 'STAFF', 'STUDENT', 'PARENT'].map(role =>
    User.create({ loginId: role, displayName: 'Synthetic', passwordHash, mustChangePassword: false,
      assignments: [{ role }], ...(role === 'STUDENT' && { studentId }) })));

  await StudentProfile.create({ studentId, userId: users[2]._id, rollNumber: 'TEST-1', fullName: 'Test student',
    departmentId: new mongoose.Types.ObjectId(), departmentCode: 'TEST', departmentName: 'Test department',
    classId: 'TEST-A', semester: 1, academicYear: '2026-27', admissionBatch: '2026' });
  const parentProfileId = 'PARENT-TEST';
  await ParentProfile.create({ parentProfileId, userId: users[3]._id, fullName: 'Test guardian', phone: '0000000000' });
  const link = await GuardianStudentLink.create({ parentProfileId, parentUserId: users[3]._id, studentId,
    relationship: 'other', verificationStatus: 'verified' });

  async function client(loginId) {
    let cookie = '', token = '';
    async function call(path, body, expected = 200, csrf = token) {
      const res = await fetch('http://127.0.0.1:' + server.address().port + '/' + path, {
        method: body ? 'POST' : 'GET', body: JSON.stringify(body),
        headers: { cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      });
      cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      const json = await res.json();
      assert.equal(res.status, expected, path + ' ' + JSON.stringify(json));
      return json.data;
    }
    if (loginId) {
      token = (await call('auth/csrf')).token;
      await call('auth/login', { loginId, password });
      token = (await call('auth/csrf')).token;
    }
    return call;
  }
  const admin = await client('IT_CELL_ADMIN'), staff = await client('STAFF');
  const grant = { loginId: 'STAFF', enabled: true };
  await t.test('deny anonymous, student, parent and unassigned staff, check CSRF and grant authority', async () => {
    await (await client())('finance/workspace', undefined, 401);
    for (const role of ['STUDENT', 'PARENT']) await (await client(role))('finance/ledger', undefined, 403);
    await staff('finance/workspace', undefined, 403);
    await admin('finance/access', grant, 403, 'invalid');
    await admin('finance/access', grant);
    await staff('finance/access', grant, 403);
    await staff('finance/workspace');
    assert.equal((await staff('comm/meta')).actor.isFinanceStaff, true);
  });
  const input = { code: 'LAB-01', studentId, scholarship: 'Merit', scholarshipPaise: 5000 };
  let invoiceNo;
  await t.test('validate bill, prevent duplicate issuance and preserve the live contract after void', async () => {
    const fee = { code: input.code, title: 'Lab', semester: 1, grossPaise: 15001, dueDate: '2027-01-15' };
    await staff('finance/structures', { ...fee, grossPaise: 1.5 }, 400);
    await staff('finance/structures', fee, 201);
    await staff('finance/invoices', { ...input, scholarshipPaise: 18000 }, 400);
    await staff('finance/invoices', { ...input, studentId: 'MISSING' }, 404);
    await staff('finance/invoices', { ...input, receipts: [] }, 400);
    const first = await staff('finance/invoices', input, 201);
    await staff('finance/invoices', input, 409);
    assert.equal((await staff('finance/ledger?status=due')).summary.billed, 10001);
    await staff('finance/void', { invoiceNo: first.invoiceNo, reason: 'Correction' });
    assert.equal((await fetchStudentFeeContract(studentId)).invoices.length, 0);
    invoiceNo = (await staff('finance/invoices', input, 201)).invoiceNo;
  });
  await t.test('receipt lookup, scholarship totals, no double counting or voiding receipted bills', async () => {
    await Invoice.updateOne({ invoiceNo }, { $push: { receipts: { receiptNo: 'DEMO-1', issuedAt: new Date().toISOString(), mode: 'Synthetic', amountPaise: 101 } } });
    const report = await staff('finance/ledger?q=DEMO-1&status=partial');
    assert.equal(report.summary.paid, 101);
    assert.equal(report.summary.awards, 5000);
    assert.equal(report.rows[0].balanceAmount, 99);
    assert.equal((await fetchStudentFeeContract(studentId)).totalDue, 99);
    await staff('finance/void', { invoiceNo, reason: 'Invalid' }, 409);
  });
  await t.test('recheck live fine amounts without settling library records', async () => {
    const issueCode = 'TEST-ISSUE';
    const issue = await BookIssue.create({ issueCode, borrowerStudentId: studentId, borrowerUserId: users[2]._id,
      borrowerLoginId: 'STUDENT', issuedByUserId: users[0]._id, dueAt: new Date(), status: 'returned',
      departmentId: new mongoose.Types.ObjectId(), bookId: new mongoose.Types.ObjectId(), fineStatus: 'pending', fineAmount: 15 });
    const review = { studentId, issueCode, amountPaise: 1500, decision: 'matched' };
    await staff('finance/reviews', review);
    const path = 'finance/fines?studentId=' + studentId;
    assert.equal((await staff(path))[0].review, 'matched');
    await BookIssue.updateOne({ _id: issue._id }, { fineAmount: 20 });
    await staff('finance/reviews', review, 409);
    assert.equal((await staff(path))[0].review, undefined);
    assert.equal((await BookIssue.findById(issue._id)).fineStatus, 'pending');
  });
  const date = today();
  const report = 'finance/books?from=' + date + '&to=' + date + '&year=' + fiscalStart(date);
  await t.test('concurrent payments, idempotent references and admin correction', async () => {
    const payload = { invoiceNo, mode: 'Bank', amount: 6000, remarks: 'Test', ref: 'BANK-1' };
    const attempts = await Promise.allSettled([staff('finance/receipts', payload, 201),
      staff('finance/receipts', { ...payload, ref: 'BANK-2' }, 201)]);
    assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 1);
    const receiptNo = attempts.find(a => a.status === 'fulfilled').value;
    assert.equal((await fetchStudentFeeContract(studentId)).totalDue, 39);
    await staff('finance/receipts', { ...payload, amount: 100, ref: receiptNo.slice(3) }, 409);
    await staff('finance/receipts', { ...payload, amount: 0 }, 400);
    const reversal = { receiptNo, reason: 'Duplicate bank record' };
    await staff('finance/reversals', reversal, 403);
    await admin('finance/reversals', reversal);
    await admin('finance/reversals', reversal, 409);
    assert.equal((await fetchStudentFeeContract(studentId)).totalDue, 99);
    assert.equal((await staff('finance/ledger?status=partial')).summary.paid, 101);
    const student = await client('STUDENT'), parent = await client('PARENT');
    const fees = await student('student/fees');
    assert.equal(fees.totalPaid, 1.01);
    assert.equal(fees.receipts.length, 1);
    assert.equal(fees.receipts[0].receiptNo, 'DEMO-1');
    await student('student/fees?studentId=OTHER', undefined, 403);
    const childPath = 'parent/children/' + studentId + '/fees';
    assert.equal((await parent(childPath)).totalDue, fees.totalDue);
    await GuardianStudentLink.updateOne({ _id: link._id }, { $set: { 'scopes.fees': false } });
    await parent(childPath, undefined, 403);
    await staff('finance/receipts', { ...payload, amount: 9900, ref: 'CASH-1', mode: 'Cash' }, 201);
    assert.equal((await staff('finance/ledger?status=paid')).summary.count, 1);
    assert.equal((await staff(report)).arrears.length, 0);
  });
  await t.test('bill approval, expense recognition, budget and settlement controls', async () => {
    const cost = { department: 'Library', category: 'Supplies' };
    const budget = { ...cost, year: fiscalStart(date), limit: 6000 };
    await staff('finance/budgets', budget, 403);
    await admin('finance/budgets', budget);
    const bill = { ...cost, ref: 'B-01', date, due: date, note: 'Printing', amount: 5500, party: 'Sample vendor' };
    await staff('finance/vouchers', bill, 201);
    await staff('finance/vouchers', bill, 409);
    const decision = { ref: bill.ref, status: 'Approved', reason: 'Checked source bill' };
    const settle = { ref: bill.ref, payment: 'PAY-01', date, amount: bill.amount, mode: 'Bank' };
    await staff('finance/decisions', decision, 409);
    await admin('finance/settlements', settle, 409);
    assert.equal((await admin(report)).budgets[0].pending, 5500);
    await admin('finance/decisions', decision);
    await admin('finance/decisions', decision, 409);
    await staff('finance/settlements', settle);
    await staff('finance/settlements', settle, 409);
    const books = await staff(report);
    assert.equal(books.budgets[0].spent, 5500);
    assert.equal(books.budgets[0].pending, 0);
    assert.equal(books.vouchers[0].status, 'Paid');
  });
  await t.test('bank matching validates direction, amount and unique references', async () => {
    await staff('finance/movements', { ref: 'DEP-1', detail: 'Cash deposit', amount: 5500, date, mode: 'Cash', category: 'Cash deposit' }, 201);
    const match = { ref: 'MV-DEP-1', posted: date, statement: 'ST-01', date, amount: 5500, direction: 'In' };
    await staff('finance/matches', { ...match, amount: 5400 }, 409);
    await staff('finance/matches', { ...match, direction: 'Out' }, 409);
    await staff('finance/matches', match, 201);
    await staff('finance/matches', match, 409);
    const { entries } = await staff(report);
    assert.equal(entries.find(e => e.ref === match.ref).match, 'ST-01 / ' + date);
    const totals = trial(entries);
    assert.equal(totals.reduce((sum, row) => sum + row.debit - row.credit, 0), 0);
    assert.equal(totals.find(row => row.account === 'Cash').credit, 5500);
  });
  await t.test('count cash against the current balance and preserve differences', async () => {
    const count = { date, expected: 4400, counted: 4300, note: 'Recount needed' };
    await staff('finance/counts', { ...count, expected: 9900 }, 409);
    await staff('finance/counts', { ...count, note: '' }, 400);
    await staff('finance/counts', count, 201);
    const { counts } = await staff(report);
    assert.equal(counts[0].counted - counts[0].expected, -100);
  });
  await t.test('preview without issuing, skip invalid IDs and prevent batch duplicates', async () => {
    await admin('finance/structures', { code: 'GROUP', title: 'Workshop', grossPaise: 1000, semester: 1, dueDate: date }, 201);
    const data = { code: 'GROUP', students: [studentId, studentId, 'NO-ACCOUNT'], issue: false };
    assert.deepEqual((await staff('finance/batch', data)).map(r => r.status), ['Ready','Unknown or inactive']);
    assert.equal(await Invoice.countDocuments({ code: 'GROUP' }), 0);
    data.issue = true;
    assert.equal((await staff('finance/batch', data))[0].status, 'Issued');
    assert.equal((await staff('finance/batch', data))[0].status, 'Already billed');
    assert.equal(await Invoice.countDocuments({ code: 'GROUP' }), 1);
  });
  await t.test('revoke in the current session and preserve the audit trail', async () => {
    await User.updateOne({ _id: users[1]._id }, { loginId: 'STAFF-RENAMED' });
    const [current] = await admin('finance/access');
    assert.equal(current.loginId, 'STAFF-RENAMED');
    await admin('finance/access', { ...current, enabled: false });
    assert.equal((await staff('comm/meta')).actor.isFinanceStaff, false);
    await staff('finance/ledger', undefined, 403);
    assert.ok(await AuditLog.exists({ action: 'FINANCE_REVOKE_ACCESS' }));
  });
});
