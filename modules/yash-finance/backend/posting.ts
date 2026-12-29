import { paidExpression } from './ledger.js';
import { z } from 'zod';
import type { Router, Response } from 'express';
import { actorFrom, requireStepUpAuth } from '../../../shared/auth/backend/sessionAuth.js';
import { Invoice } from '../database/models.js';
import { Voucher, Budget, Movement } from '../database/books.js';
import { costs, income, modes, today } from '../accounts.js';

export const ref = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9./_-]{2,49}$/);
export const amount = z.number().int().positive().max(999999999);
export const date = z.iso.date().refine(d => d >= '2000-01-01' && d <= today());
const text = z.string().trim().min(2).max(100);
const department = z.string().trim().min(2).max(60).toUpperCase();
const mode = z.enum(modes);
const bank = (method: string) => method === 'Cash' ? 'Cash' : 'Bank';
export type Audit = (res: Response, action: string, target: string) => Promise<void>;

export function registerPosting(router: Router, audit: Audit) {
  router.post('/receipts', async (req, res) => {
    const input = z.object({ invoiceNo: text, ref, mode, amount, remarks: z.string().trim().max(100) }).strict().parse(req.body);
    const idempotencyKey = (req.header('Idempotency-Key') ?? '').trim().slice(0, 120);
    const receiptNo = 'RC-' + input.ref;
    if (idempotencyKey) {
      const existing = await Invoice.findOne({ invoiceNo: input.invoiceNo, 'receipts.receiptNo': receiptNo })
        .select('receipts')
        .lean();
      if (existing) {
        res.status(200).json({ data: receiptNo, idempotentReplay: true });
        return;
      }
    }
    const receipt = { receiptNo, issuedAt: new Date().toISOString(), amountPaise: input.amount,
      mode: input.mode, remarks: input.remarks, recordedBy: actorFrom(res).id };
    // Check the balance and reference in the write itself. A unique multikey index
    // also protects the same reference across different invoices.
    const saved = await Invoice.findOneAndUpdate({
      invoiceNo: input.invoiceNo, voidedAt: null, 'receipts.receiptNo': { $ne: receiptNo },
      $expr: { $gte: [
        { $subtract: ['$grossPaise', '$scholarshipPaise'] },
        { $add: [input.amount, paidExpression] },
      ] },
    }, { $push: { receipts: receipt } }, { new: true });
    if (!saved) {
      res.status(409).json({ error: 'Duplicate reference, inactive invoice or amount over balance. Refresh the ledger.' }); return;
    }
    await audit(res, 'RECEIPT', receiptNo);
    res.status(201).json({ data: receiptNo });
  });

  router.post('/reversals', requireStepUpAuth, async (req, res) => {
    if (!res.locals.admin) { res.status(403).json({ error: 'IT Cell approval required.' }); return; }
    const { receiptNo, reason } = z.object({ receiptNo: text, reason: text }).strict().parse(req.body);
    const saved = await Invoice.findOneAndUpdate({
      voidedAt: null, receipts: { $elemMatch: { receiptNo, reversedAt: null, recordedBy: { $exists: true } } },
    }, { $set: { 'receipts.$.reversedAt': new Date(), 'receipts.$.reversedBy': actorFrom(res).id,
      'receipts.$.reversalReason': reason } });
    if (!saved) { res.status(409).json({ error: 'Receipt is already reversed or was imported.' }); return; }
    await audit(res, 'REVERSE_RECEIPT', receiptNo);
    res.json({ data: receiptNo });
  });

  router.post('/vouchers', async (req, res) => {
    const input = z.object({ ref, date, party: text, department, category: z.enum(costs), amount, note: text,
      due: z.iso.date() }).strict().refine(v => v.due >= v.date).parse(req.body);
    const actor = actorFrom(res);
    await Voucher.create({ ...input, createdBy: actor.id, by: actor.loginId, status: 'Pending' });
    await audit(res, 'SUBMIT_BILL', input.ref);
    res.status(201).json({ data: input.ref });
  });

  router.post('/decisions', async (req, res) => {
    const input = z.object({ ref, status: z.enum(['Approved', 'Rejected']), reason: text }).strict().parse(req.body);
    const actor = actorFrom(res);
    const result = await Voucher.findOneAndUpdate({ ref: input.ref, status: 'Pending', createdBy: { $ne: actor.id } },
      { $set: { status: input.status, reason: input.reason, reviewedBy: actor.id, reviewedAt: new Date() } });
    if (!result) { res.status(409).json({ error: 'Only a different authorized user can review a pending bill.' }); return; }
    await audit(res, 'BILL_' + input.status.toUpperCase(), input.ref);
    res.json({ data: input.ref });
  });

  router.post('/settlements', async (req, res) => {
    const input = z.object({ ref, payment: ref, mode, date, amount }).strict().parse(req.body);
    const result = await Voucher.findOneAndUpdate({ ref: input.ref, status: 'Approved', amount: input.amount,
      date: { $lte: input.date } }, { $set: { status: 'Paid', paidOn: input.date,
        paidBy: actorFrom(res).id, mode: input.mode, payment: input.payment } });
    if (!result) { res.status(409).json({ error: 'Check approval, bill date and exact settlement amount.' }); return; }
    await audit(res, 'RECORD_SETTLEMENT', input.ref);
    res.json({ data: input.ref });
  });

  router.post('/movements', async (req, res) => {
    const input = z.object({ ref, date, category: z.enum([...income, 'Cash deposit', 'Cash withdrawal']),
      amount, detail: text, mode }).strict().parse(req.body);
    const deposit = input.category === 'Cash deposit';
    const withdrawal = input.category === 'Cash withdrawal';
    await Movement.create({ ...input, debit: deposit ? 'Bank' : withdrawal ? 'Cash' : bank(input.mode),
      credit: deposit ? 'Cash' : withdrawal ? 'Bank' : input.category, createdBy: actorFrom(res).id });
    await audit(res, 'RECORD_MOVEMENT', input.ref);
    res.status(201).json({ data: input.ref });
  });

  router.post('/budgets', requireStepUpAuth, async (req, res) => {
    if (!res.locals.admin) { res.status(403).json({ error: 'Only IT Cell can set budget limits.' }); return; }
    const { limit, ...key } = z.object({ year: z.number().int().min(2000).max(2100),
      department, category: z.enum(costs), limit: amount }).strict().parse(req.body);
    const row = await Budget.findOneAndUpdate(key, { $set: { limit, updatedBy: actorFrom(res).id } }, { upsert: true, new: true });
    await audit(res, 'SET_BUDGET', String(row._id));
    res.json({ data: key.department });
  });
}
