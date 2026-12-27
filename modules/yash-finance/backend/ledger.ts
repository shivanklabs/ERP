import type { StudentFeeContractPayload, FeeLineItem } from '../../dev-student/backend/src/contracts/crossModuleContracts.js';
import type { Bill } from '../database/models.js';

export const paidExpression = { $sum: { $map: {
  input: '$receipts', as: 'r', in: { $cond: ['$$r.reversedAt', 0, '$$r.amountPaise'] },
} } };

export function line(bill: Bill): FeeLineItem {
  const net = bill.grossPaise - bill.scholarshipPaise;
  const paid = bill.receipts.filter(r => !r.reversedAt).reduce((sum, r) => sum + r.amountPaise, 0);
  if (paid > net || paid < 0) throw new Error('Invalid invoice balance');
  return {
    invoiceNo: bill.invoiceNo, semester: bill.semester, dueDate: bill.dueDate,
    title: bill.scholarshipPaise ? `${bill.title} (scholarship ₹${(bill.scholarshipPaise / 100).toFixed(2)})` : bill.title,
    amount: net / 100, paidAmount: paid / 100, balanceAmount: (net - paid) / 100,
    status: paid === net ? 'PAID' : paid ? 'PARTIAL' : 'DUE',
  };
}

export function statement(bills: Bill[]): StudentFeeContractPayload {
  const active = bills.filter(b => !b.voidedAt);
  const invoices = active.map(line);
  const total = (key: 'amount' | 'paidAmount' | 'balanceAmount') =>
    invoices.reduce((sum, row) => sum + Math.round(row[key] * 100), 0) / 100;
  return {
    available: true, source: 'yash-finance-live', currency: 'INR',
    note: 'Invoices show net fees after scholarships. Library fines are separate.',
    readOnlyOnlyNotice: 'Online payments are disabled. Contact Accounts for assistance.',
    totalBilled: total('amount'), totalPaid: total('paidAmount'), totalDue: total('balanceAmount'),
    invoices,
    receipts: active.flatMap(b => b.receipts.filter(r => !r.reversedAt).map(r => ({
      invoiceNo: b.invoiceNo, receiptNo: r.receiptNo, issuedAt: r.issuedAt,
      amount: r.amountPaise / 100, mode: r.mode, remarks: r.remarks ?? '',
    }))),
  };
}
