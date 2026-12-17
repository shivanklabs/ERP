import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import session from 'express-session';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { authRouter } from '../../../../apps/api/src/routes/auth.ts';
import { User } from '../../../shivank-admin/database/models/User.ts';
import { AuditLog } from '../../../shivank-admin/database/models/AuditLog.ts';
import { BookIssue } from '../../../saurabh-library/database/models/BookIssue.ts';
import { fetchStudentFeeContract } from '../../../dev-student/backend/src/contracts/crossModuleContracts.ts';
import { financeRouter } from '../routes.ts';
import { initFinance } from '../contracts.ts';
import { Invoice } from '../../database/models.ts';
import { statement, line } from '../ledger.ts';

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
  await t.test('revoke in the current session and preserve the audit trail', async () => {
    await admin('finance/access', { ...grant, enabled: false });
    await staff('finance/ledger', undefined, 403);
    assert.ok(await AuditLog.exists({ action: 'FINANCE_REVOKE_ACCESS' }));
  });
});
