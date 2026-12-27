export const costs = ['Supplies', 'Utilities', 'Maintenance', 'Equipment', 'Payroll', 'Travel', 'Other expense'] as const;
export const income = ['Grant', 'Donation', 'Rent', 'Other income'] as const;
export const modes = ['Cash', 'Bank', 'Cleared cheque'] as const;
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
export const fiscalStart = (day: string) => Number(day.slice(0, 4)) - (day.slice(5, 7) < '04' ? 1 : 0);
export type Entry = {
  date: string; ref: string; detail: string; debit: string; credit: string; amount: number;
  match?: string;
};
export type VoucherRow = {
  ref: string; date: string; party: string; department: string; category: string; note: string;
  amount: number; status: string; due: string; reason?: string; by: string; canReview: boolean;
  payment?: string;
};
export type BudgetRow = { department: string; category: string; limit: number; spent: number; pending: number };
export type Arrear = { invoiceNo: string; studentId: string; title: string; due: string; amount: number; days: number };
export type CashCount = { date: string; counted: number; expected: number; note: string; by: string };
export type Books = {
  counts: CashCount[];
  entries: Entry[]; vouchers: VoucherRow[]; budgets: BudgetRow[]; arrears: Arrear[];
  opening: { Cash: number; Bank: number };
};
export function cashBalance(data: Books) {
  return data.entries.reduce((total, e) => total + (e.debit === 'Cash' ? e.amount : 0)
    - (e.credit === 'Cash' ? e.amount : 0), data.opening.Cash);
}

export function trial(entries: Entry[]) {
  const totals = new Map<string, { debit: number; credit: number }>();
  for (const e of entries) {
    for (const side of ['debit', 'credit'] as const) {
      const row = totals.get(e[side]) ?? { debit: 0, credit: 0 };
      row[side] += e.amount;
      totals.set(e[side], row);
    }
  }
  return [...totals].map(([account, values]) => ({ account, ...values })).sort((a, b) => a.account.localeCompare(b.account));
}
