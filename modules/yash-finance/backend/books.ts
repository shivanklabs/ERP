import type { Router } from 'express';
import { z } from 'zod';
import { actorFrom } from '../../../shared/auth/backend/sessionAuth.js';
import { CashCount, BankMatch, Budget, Movement, Voucher } from '../database/books.js';
import { Invoice } from '../database/models.js';
import { cashBalance, today, type Books, type BudgetRow, type Entry } from '../accounts.js';
import { amount, date, ref, type Audit } from './posting.js';

function day(value: Date | string) {
  return new Date(new Date(value).getTime() + 330 * 60000).toISOString().slice(0, 10);
}
function account(mode: string) {
  return mode === 'Cash' ? 'Cash' : mode === 'Synthetic' ? 'Demo clearing' : 'Bank';
}

// Build both sides from each source document, so a separate journal write cannot
// get out of sync with an invoice or voucher on standalone MongoDB.
async function books(from: string, to: string, year: number, actor: string) {
  const result: Books = { counts: [], entries: [], vouchers: [], budgets: [], arrears: [], opening: { Cash: 0, Bank: 0 } };
  result.counts = await CashCount.find({ date: { $gte: from, $lte: to } }).sort({ createdAt: -1 })
    .select('date counted expected note by -_id').lean().then(rows => rows.map(r => ({ ...r, note: r.note ?? '' })));
  const current = today();
  const post = (entry: Entry) => {
    if (!entry.amount || entry.date > to) return;
    if (entry.date >= from) result.entries.push(entry);
    else for (const key of ['Cash', 'Bank'] as const) {
      if (entry.debit === key) result.opening[key] += entry.amount;
      if (entry.credit === key) result.opening[key] -= entry.amount;
    }
  };
  for await (const b of Invoice.find().lean().cursor()) {
    const detail = b.studentId + ' / ' + b.code;
    const net = b.grossPaise - b.scholarshipPaise;
    const base = { ref: b.invoiceNo, detail, amount: net };
    post({ ...base, date: day(b.createdAt), debit: 'Student dues', credit: 'Fee income' });
    if (b.voidedAt) {
      post({ ...base, date: day(b.voidedAt), ref: 'VOID-' + b.invoiceNo, debit: 'Fee income', credit: 'Student dues' });
      continue;
    }
    let balance = net;
    for (const r of b.receipts) {
      const received = { ref: r.receiptNo, detail: detail + ' / ' + r.mode, amount: r.amountPaise };
      post({ ...received, date: day(r.issuedAt), debit: account(r.mode), credit: 'Student dues' });
      if (r.reversedAt) {
        post({ ...received, date: day(r.reversedAt), ref: 'REV-' + r.receiptNo,
          debit: 'Student dues', credit: account(r.mode), detail: detail + ' / ' + r.reversalReason });
      } else balance -= r.amountPaise;
    }
    if (balance > 0) result.arrears.push({ invoiceNo: b.invoiceNo, studentId: b.studentId, title: b.title,
      due: b.dueDate, amount: balance, days: Math.floor((Date.parse(current) - Date.parse(b.dueDate)) / 86400000) });
  }
  const budgets = new Map<string, BudgetRow>();
  for (const b of await Budget.find({ year }).lean()) {
    budgets.set(b.department + '/' + b.category, { department: b.department, category: b.category, limit: b.limit, spent: 0, pending: 0 });
  }
  for await (const v of Voucher.find().sort({ date: -1 }).lean().cursor()) {
    const { ref, date, party, department, category, amount, status, due, reason, payment, note, by } = v;
    result.vouchers.push({ ref, date, party, department, category, amount, status, due, reason: reason ?? undefined, payment: payment ?? undefined, note, by,
      canReview: status === 'Pending' && v.createdBy !== actor });
    if (status === 'Rejected') continue;
    if (date >= year + '-04-01' && date < (year + 1) + '-04-01') {
      const key = department + '/' + category;
      const row = budgets.get(key) ?? { department, category, limit: 0, spent: 0, pending: 0 };
      if (status === 'Pending') row.pending += amount;
      else row.spent += amount;
      budgets.set(key, row);
    }
    if (status === 'Pending') continue;
    const detail = party + ' / ' + department;
    post({ ref: 'BILL-' + ref, date, detail, debit: category, credit: 'Payables', amount });
    if (status === 'Paid' && v.paidOn && payment && v.mode) post({
      ref: 'OUT-' + payment, date: v.paidOn, detail, debit: 'Payables', credit: account(v.mode), amount });
  }
  for await (const m of Movement.find({ date: { $lte: to } }).lean().cursor()) {
    post({ date: m.date, detail: m.detail, ref: 'MV-' + m.ref, debit: m.debit, credit: m.credit, amount: m.amount });
  }
  const matches = new Map((await BankMatch.find({ ref: { $in: result.entries.map(e => e.ref) } }).lean())
    .map(m => [m.ref, m.statement + ' / ' + m.date]));
  for (const e of result.entries) e.match = matches.get(e.ref);
  result.budgets = [...budgets.values()];
  result.entries.sort((a, b) => b.date.localeCompare(a.date) || a.ref.localeCompare(b.ref));
  result.arrears.sort((a, b) => b.days - a.days);
  return result;
}

export function registerBooks(router: Router, audit: Audit) {
  router.get('/books', async (req, res) => {
    const { from, to, year } = z.object({ from: date, to: date, year: z.coerce.number().int().min(2000).max(2100) })
      .refine(q => q.from <= q.to).parse(req.query);
    const data = await books(from, to, year, actorFrom(res).id);
    await audit(res, 'VIEW_BOOKS', from + '/' + to);
    res.json({ data });
  });

  router.post('/counts', async (req, res) => {
    const input = z.object({ date, counted: z.number().int().nonnegative().max(9999999999),
      expected: z.number().int(), note: z.string().trim().max(100) }).strict()
      .refine(v => v.expected === v.counted || v.note.length >= 2).parse(req.body);
    const actor = actorFrom(res);
    const data = await books(input.date, input.date, Number(input.date.slice(0, 4)), actor.id);
    if (cashBalance(data) !== input.expected) {
      res.status(409).json({ error: 'Book balance changed. Refresh and count again.' }); return;
    }
    const saved = await CashCount.create({ ...input, by: actor.loginId, createdBy: actor.id });
    await audit(res, 'CASH_COUNT', String(saved._id));
    res.status(201).json({ data: input.date });
  });

  router.post('/matches', async (req, res) => {
    const input = z.object({ ref: z.string().max(80), statement: ref, date, posted: date, amount,
      direction: z.enum(['In', 'Out']) }).strict().parse(req.body);
    const actor = actorFrom(res);
    const { entries } = await books(input.posted, input.posted, Number(input.posted.slice(0,4)), actor.id);
    const row = entries.find(e => e.ref === input.ref && e.amount === input.amount &&
      (input.direction === 'In' ? e.debit : e.credit) === 'Bank');
    if (!row || row.match) { res.status(409).json({ error: 'Check bank direction, amount and unmatched reference.' }); return; }
    await BankMatch.create({ ...input, createdBy: actor.id });
    await audit(res, 'MATCH_BANK', row.ref);
    res.status(201).json({ data: input.statement });
  });
}
