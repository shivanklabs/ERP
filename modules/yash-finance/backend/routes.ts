import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { actorFrom, csrfMatches, requireAnyRole, requireAuthenticated } from '../../../shared/auth/backend/sessionAuth.js';
import { getModulePolicyValue } from '../../shivank-admin/backend/src/controlPlaneRegistry.js';
import { AuditLog } from '../../shivank-admin/database/models/AuditLog.js';
import { User } from '../../shivank-admin/database/models/User.js';
import { getFinanceContractForStudent } from '../../saurabh-library/backend/src/contracts.js';
import { Invoice, Structure, FineReview, FinanceAccess } from '../database/models.js';
import { registerPosting } from './posting.js';
import { registerBooks } from './books.js';
import { registerFeeNoticeStudio } from './feeNoticeStudio.js';
import { line, paidExpression } from './ledger.js';

export const financeRouter = Router();
financeRouter.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
financeRouter.use(requireAuthenticated, requireAnyRole('IT_CELL_ADMIN', 'STAFF'));
financeRouter.use(async (_req, res, next) => {
  const actor = actorFrom(res);
  res.locals.admin = actor.assignments.some(a => a.role === 'IT_CELL_ADMIN');
  if (!res.locals.admin && !await FinanceAccess.exists({ userId: actor.id, enabled: true })) {
    res.status(403).json({ error: 'Ask IT Cell for Finance access.' }); return;
  }
  next();
});
financeRouter.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && !csrfMatches(req.session.csrfToken, req.header('X-CSRF-Token'))) {
    res.status(403).json({ error: 'Refresh your session and try again.' });
    return;
  }
  next();
});

const studentId = z.string().trim().min(1).max(80);
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{1,29}$/);
const label = z.string().trim().min(2).max(100);
const paise = z.number().int().min(0).max(999999999);
const studentFilter = { status: 'active', deletedAt: null, 'assignments.role': 'STUDENT' };
async function audit(res: Response, action: string, targetId: string) {
  const actor = actorFrom(res);
  await AuditLog.create({ actorId: actor.id, actorLabel: actor.loginId,
    action: 'FINANCE_' + action, targetId, summary: 'Finance • ' + action.replaceAll('_', ' ') });
}

financeRouter.use(async (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase()) || req.path === '/access') {
    next();
    return;
  }
  const readOnly = await getModulePolicyValue('finance', 'readOnlyMode', false);
  if (readOnly && !res.locals.admin) {
    res.status(503).json({ error: 'Finance portal is temporarily in read-only mode by IT Cell Admin policy.' });
    return;
  }
  next();
});

registerPosting(financeRouter, audit);
registerBooks(financeRouter, audit);
registerFeeNoticeStudio(financeRouter, audit);

financeRouter.get('/workspace', async (_req, res) => {
  const actor = actorFrom(res);
  const structures = await Structure.find().sort({ dueDate: -1 }).select('code title semester grossPaise dueDate');
  res.json({ data: { name: actor.displayName, structures, admin: res.locals.admin } });
});

financeRouter.post('/structures', async (req, res) => {
  const input = z.object({ code, title: label, semester: z.number().int().min(1).max(20),
    grossPaise: paise.min(1), dueDate: z.iso.date() }).strict().parse(req.body);
  const row = await Structure.create({ ...input, createdBy: actorFrom(res).id });
  await audit(res, 'CREATE_STRUCTURE', row.code);
  res.status(201).json({ data: row.code });
});

financeRouter.post('/invoices', async (req, res) => {
  const input = z.object({ studentId, code, scholarshipPaise: paise, scholarship: label.optional() }).strict().parse(req.body);
  const fee = await Structure.findOne({ code: input.code });
  if (!fee || !await User.exists({ ...studentFilter, studentId: input.studentId })) {
    res.status(404).json({ error: 'Check the structure code and active student ID.' }); return;
  }
  if (input.scholarshipPaise > fee.grossPaise || Boolean(input.scholarshipPaise) !== Boolean(input.scholarship)) {
    res.status(400).json({ error: 'Provide a scholarship name with the award and keep it within the fee.' }); return;
  }
  const row = await Invoice.create({ ...input, invoiceNo: 'FIN-' + randomUUID().toUpperCase(),
    title: fee.title, semester: fee.semester, grossPaise: fee.grossPaise,
    dueDate: fee.dueDate, createdBy: actorFrom(res).id });
  await audit(res, 'ISSUE_INVOICE', row.invoiceNo);
  res.status(201).json({ data: line(row) });
});

financeRouter.post('/batch', async (req, res) => {
  const input = z.object({ code, students: z.array(studentId).min(1).max(100), issue: z.boolean() }).strict().parse(req.body);
  const ids = [...new Set(input.students)];
  const fee = await Structure.findOne({ code: input.code });
  if (!fee) { res.status(404).json({ error: 'Unknown fee structure.' }); return; }
  const students = await User.find({ ...studentFilter, studentId: { $in: ids } }).select('studentId displayName').lean();
  const names = new Map(students.map(u => [u.studentId, u.displayName]));
  const billed = new Set(await Invoice.distinct('studentId', { studentId: { $in: ids }, code: fee.code, voidedAt: null }));
  const rows = ids.map(id => ({ id, name: names.get(id) ?? '',
    status: !names.has(id) ? 'Unknown or inactive' : billed.has(id) ? 'Already billed' : 'Ready' }));
  await audit(res, input.issue ? 'ISSUE_BATCH' : 'PREVIEW_BATCH', fee.code);
  if (input.issue) for (const row of rows) {
    if (row.status !== 'Ready') continue;
    const invoiceNo = 'FIN-' + randomUUID().toUpperCase();
    try {
      await Invoice.create({ invoiceNo, studentId: row.id, code: fee.code, title: fee.title,
        grossPaise: fee.grossPaise, semester: fee.semester, dueDate: fee.dueDate, scholarshipPaise: 0,
        createdBy: actorFrom(res).id });
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      row.status = 'Already billed';
      continue;
    }
    await audit(res, 'ISSUE_INVOICE', invoiceNo);
    row.status = 'Issued';
  }
  res.json({ data: rows });
});

financeRouter.post('/void', async (req, res) => {
  const { invoiceNo, reason } = z.object({ invoiceNo: label, reason: label }).strict().parse(req.body);
  const row = await Invoice.findOneAndUpdate({ invoiceNo, voidedAt: null, receipts: { $size: 0 } },
    { $set: { voidedAt: new Date(), voidedBy: actorFrom(res).id, voidReason: reason } });
  if (!row) { res.status(409).json({ error: 'Only active invoices without receipts may be voided.' }); return; }
  await audit(res, 'VOID_INVOICE', invoiceNo);
  res.json({ data: invoiceNo });
});

financeRouter.post('/void/:invoiceNo/restore', async (req, res) => {
  const invoiceNo = label.parse(req.params.invoiceNo);
  const row = await Invoice.findOneAndUpdate(
    { invoiceNo, voidedAt: { $ne: null }, receipts: { $size: 0 } },
    { $set: { voidedAt: null, voidedBy: null, voidReason: '' } },
    { new: true },
  );
  if (!row) { res.status(409).json({ error: 'Only voided unpaid invoices can be restored.' }); return; }
  await audit(res, 'RESTORE_INVOICE', invoiceNo);
  res.json({ data: invoiceNo });
});

financeRouter.get('/ledger', async (req, res) => {
  const { page, q, code: selected, status } = z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    q: z.string().trim().max(80).default(''), code: code.optional(),
    status: z.enum(['all', 'due', 'paid', 'partial', 'scholarship', 'void']).default('all'),
  }).parse(req.query);
  const filter = {
    ...(selected && { code: selected }),
    ...(q && { $or: [{ studentId: q }, { invoiceNo: q }, { 'receipts.receiptNo': q }] }),
    voidedAt: status === 'void' ? { $ne: null } : null,
    ...(status === 'scholarship' && { scholarshipPaise: { $gt: 0 } }),
  };
  const paid = paidExpression;
  const billed = { $subtract: ['$grossPaise', '$scholarshipPaise'] };
  const condition = {
    due: { $and: [{ $eq: [paid, 0] }, { $gt: [billed, 0] }] },
    partial: { $and: [{ $gt: [paid, 0] }, { $lt: [paid, billed] }] },
    paid: { $eq: [paid, billed] }, void: true as const, scholarship: true as const, all: true as const,
  }[status];
  const [result] = await Invoice.aggregate([
    { $match: { ...filter, ...(condition === true ? {} : { $expr: condition }) } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $facet: {
      rows: [{ $skip: (page - 1) * 20 }, { $limit: 20 }],
      summary: [{ $group: { _id: null, count: { $sum: 1 }, billed: { $sum: billed },
        paid: { $sum: paid }, awards: { $sum: '$scholarshipPaise' } } }],
    } },
  ]);
  await audit(res, 'VIEW_LEDGER', selected ?? 'ledger');
  const rows = result.rows.map((b: import('../database/models.js').Bill) => ({
    ...line(b), studentId: b.studentId, code: b.code, scholarship: b.scholarship,
    scholarshipPaise: b.scholarshipPaise, receipts: b.receipts, voidReason: b.voidReason,
  }));
  res.json({ data: { rows, summary: result.summary[0] ?? { count: 0, billed: 0, paid: 0, awards: 0 } } });
});

financeRouter.get('/fines', async (req, res) => {
  const id = studentId.parse(req.query.studentId);
  if (!await User.exists({ ...studentFilter, studentId: id })) {
    res.status(404).json({ error: 'Active student ID not found.' }); return;
  }
  const fines = await getFinanceContractForStudent(actorFrom(res), id);
  const reviews = await FineReview.find({ studentId: id });
  await audit(res, 'VIEW_LIBRARY_FINES', id);
  res.json({ data: fines.items.map(item => ({
    ...item, review: reviews.find(r => r.issueCode === item.issueCode && r.amountPaise === Math.round(item.fineAmountInr * 100))?.decision,
  })) });
});

financeRouter.post('/reviews', async (req, res) => {
  const input = z.object({ studentId, issueCode: label, amountPaise: paise.min(1),
    decision: z.enum(['matched', 'disputed']) }).strict().parse(req.body);
  if (!await User.exists({ ...studentFilter, studentId: input.studentId })) {
    res.status(404).json({ error: 'Active student ID not found.' }); return;
  }
  const fines = await getFinanceContractForStudent(actorFrom(res), input.studentId);
  if (!fines.items.some(i => i.issueCode === input.issueCode && Math.round(i.fineAmountInr * 100) === input.amountPaise)) {
    res.status(409).json({ error: 'Fine changed. Reload the library statement.' }); return;
  }
  await FineReview.findOneAndUpdate({ studentId: input.studentId, issueCode: input.issueCode },
    { $set: { ...input, reviewedBy: actorFrom(res).id } }, { upsert: true, runValidators: true });
  await audit(res, 'FINE_' + input.decision.toUpperCase(), input.issueCode);
  res.json({ data: input.decision });
});

financeRouter.get('/access', requireAnyRole('IT_CELL_ADMIN'), async (_req, res) => {
  const grants = await FinanceAccess.find({ enabled: true }).select('userId loginId').lean();
  const users = await User.find({ _id: { $in: grants.map(g => g.userId) } }).select('loginId').lean();
  const current = new Map(users.map(u => [String(u._id), u.loginId]));
  res.json({ data: grants.map(g => ({ userId: g.userId, loginId: current.get(g.userId) ?? g.loginId })) });
});

financeRouter.post('/access', requireAnyRole('IT_CELL_ADMIN'), async (req, res) => {
  const { loginId, enabled, userId } = z.object({
    userId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
    loginId: z.string().trim().toUpperCase().min(1).max(40), enabled: z.boolean(),
  }).strict().parse(req.body);
  const updatedBy = actorFrom(res).id;
  if (enabled) {
    const user = await User.findOne({ ...studentFilter, 'assignments.role': 'STAFF', loginId });
    if (!user) { res.status(404).json({ error: 'Active staff account required.' }); return; }
    await FinanceAccess.updateOne({ userId: String(user._id) }, { $set: { enabled, updatedBy, loginId } }, { upsert: true, runValidators: true });
  } else {
    const id = userId ?? (await User.findOne({ loginId }).select('_id').lean())?._id;
    const revoked = id && await FinanceAccess.updateOne({ userId: String(id), enabled: true },
      { $set: { enabled: false, updatedBy } }, { runValidators: true });
    if (!revoked || !revoked.modifiedCount) { res.status(404).json({ error: 'Active grant not found.' }); return; }
  }
  await audit(res, enabled ? 'GRANT_ACCESS' : 'REVOKE_ACCESS', loginId);
  res.json({ data: loginId });
});
