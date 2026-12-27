import { model, Schema, type InferSchemaType } from 'mongoose';

const amount = { type: Number, required: true, min: 0, validate: Number.isSafeInteger } as const;
const text = { type: String, required: true, trim: true } as const;

const structure = new Schema({
  code: { ...text, unique: true }, title: text, semester: { type: Number, required: true },
  grossPaise: amount, dueDate: text, createdBy: text,
}, { timestamps: true });

const receipt = new Schema({
  receiptNo: text, issuedAt: text, amountPaise: amount, mode: text, remarks: String, recordedBy: String,
  reversedAt: Date, reversedBy: String, reversalReason: String,
}, { _id: false });

// Keep each invoice self-contained. Changes to fee schedules cannot rewrite past bills.
const invoice = new Schema({
  invoiceNo: { ...text, unique: true }, studentId: text, code: text, title: text,
  semester: { type: Number, required: true }, dueDate: text, grossPaise: amount,
  scholarshipPaise: amount, scholarship: String, createdBy: text,
  receipts: { type: [receipt], default: [] },
  voidedAt: { type: Date, default: null }, voidReason: String, voidedBy: String,
}, { timestamps: true });
invoice.index({ studentId: 1, code: 1 }, { unique: true, partialFilterExpression: { voidedAt: null } });
invoice.index({ 'receipts.receiptNo': 1 }, { unique: true, sparse: true });

export const Structure = model('FinanceStructure', structure);
export const Invoice = model('FinanceInvoice', invoice);
export type Bill = InferSchemaType<typeof invoice>;

const review = new Schema({
  studentId: text, issueCode: text, amountPaise: amount, decision: text, reviewedBy: text,
}, { timestamps: true });
review.index({ studentId: 1, issueCode: 1 }, { unique: true });
export const FineReview = model('FinanceFineReview', review);

export const FinanceAccess = model('FinanceAccess', new Schema({
  userId: { ...text, unique: true }, loginId: text, enabled: Boolean, updatedBy: text,
}, { timestamps: true }));
