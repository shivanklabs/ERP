import { model, Schema } from 'mongoose';
const text = { type: String, required: true } as const;
const amount = { type: Number, min: 1, required: true, validate: Number.isSafeInteger } as const;

const voucher = new Schema({
  ref: { ...text, unique: true }, date: text, party: text, department: text, category: text,
  amount, note: text, due: text, by: text, createdBy: text,
  status: { ...text, enum: ['Pending', 'Approved', 'Rejected', 'Paid'] },
  reason: String, reviewedBy: String, reviewedAt: Date, payment: String, paidBy: String,
  paidOn: String, mode: String,
}, { timestamps: true });
voucher.index({ payment: 1 }, { unique: true, sparse: true });
export const Voucher = model('FinanceVoucher', voucher);

export const Movement = model('FinanceMovement', new Schema({
  ref: { ...text, unique: true }, date: text, debit: text, credit: text,
  amount, detail: text, createdBy: text,
}, { timestamps: true }));

const budget = new Schema({
  year: { type: Number, required: true }, department: text, category: text, limit: amount, updatedBy: text,
}, { timestamps: true });
budget.index({ year: 1, department: 1, category: 1 }, { unique: true });
export const Budget = model('FinanceBudget', budget);

export const BankMatch = model('FinanceBankMatch', new Schema({
  ref: { ...text, unique: true }, statement: { ...text, unique: true }, date: text,
  amount, direction: text, createdBy: text,
}, { timestamps: true }));

export const CashCount = model('FinanceCashCount', new Schema({
  date: { ...text, index: true }, counted: { type: Number, min: 0, required: true },
  expected: { type: Number, required: true }, note: String, by: text, createdBy: text,
}, { timestamps: true }));
