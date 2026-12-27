export type Structure = { code: string; title: string; semester: number; grossPaise: number; dueDate: string };
export type Workspace = { name: string; admin: boolean; structures: Structure[] };
export type Fine = { issueCode: string; bookTitle: string; fineAmountInr: number; review?: string };
export type Row = {
  invoiceNo: string; code: string; studentId: string; title: string; dueDate: string;
  amount: number; paidAmount: number; balanceAmount: number; status: string;
  scholarship?: string; scholarshipPaise: number; voidReason?: string;
  receipts: { receiptNo: string; amountPaise: number; issuedAt: string; mode: string; remarks?: string; recordedBy?: string; reversedAt?: string; reversalReason?: string }[];
};
export type Ledger = { rows: Row[]; summary: { billed: number; paid: number; count: number; awards: number } };

export async function api<T>(path: string, body?: object): Promise<T> {
  const options: RequestInit = { credentials: 'include' };
  if (body) {
    const { token } = await api<{ token: string }>('auth/csrf');
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': token };
    options.body = JSON.stringify(body);
  }
  const response = await fetch('/api/' + path, options);
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !('data' in result)) {
    const ref = result.requestId || response.headers.get('X-Request-Id');
    throw Object.assign(new Error((result.error || 'Unable to load Finance.') + ' (HTTP ' + response.status + ')' + (ref ? ' [Ref: ' + ref + ']' : '')), { status: response.status });
  }
  return result.data;
}

export const money = (value: number) => value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

export function download(rows: Row[]) {
  const cells = [['Student', 'Invoice', 'Code', 'Due date', 'Award INR', 'Net INR', 'Collected INR', 'Balance INR', 'Status'],
    ...rows.map(r => [r.studentId, r.invoiceNo, r.code, r.dueDate, r.scholarshipPaise / 100, r.amount,
      r.paidAmount, r.balanceAmount, r.voidReason ? 'VOID' : r.status])];
  exportCsv('finance-ledger', cells);
}
export function exportCsv(name: string, cells: (string | number)[][]) {
  const csv = cells.map(row => row.map(v => {
    const text = String(v).replaceAll('"', '""');
    return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text + '"';
  }).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = name + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
