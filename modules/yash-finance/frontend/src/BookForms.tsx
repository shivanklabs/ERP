import { useState, type FormEvent } from 'react';
import { DialogModal, InlineNotice } from '../../../../shared/components/src';
import { costs, income, modes, today, type Entry, type VoucherRow } from '../../accounts';
import { api, money } from './api';

export type Action = { kind: 'vouchers' | 'movements' | 'budgets' }
  | { kind: 'decisions' | 'settlements'; bill: VoucherRow }
  | { kind: 'counts'; date: string; expected: number }
  | { kind: 'matches'; entry: Entry };

const titles = {
  counts: 'Record cash count', vouchers: 'Submit vendor bill', movements: 'Record income or transfer', budgets: 'Set annual budget',
  decisions: 'Review vendor bill', settlements: 'Record full settlement', matches: 'Match bank statement',
};
function Input({ name, label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="field">{label}<input className="input" name={name} maxLength={100} required minLength={2} {...props} /></label>;
}
function Select({ name, label, items }: { name: string; label: string; items: readonly string[] }) {
  return <label className="field">{label}<select name={name} className="input">{items.map(s => <option key={s}>{s}</option>)}</select></label>;
}

export function BookForm({ action, year, close, done }: { action: Action; year: number; close: () => void; done: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [transfer, setTransfer] = useState(false);
  const { kind } = action;
  const bill = 'bill' in action && action.bill;
  const entry = 'entry' in action && action.entry;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const values: Record<string, unknown> = Object.fromEntries(new FormData(e.currentTarget));
    if (action.kind === 'counts') {
      values.date = action.date;
      values.expected = action.expected;
      values.counted = Math.round(Number(values.counted) * 100);
    }
    if (bill) values.ref = bill.ref;
    if (entry) { values.ref = entry.ref; values.posted = entry.date; }
    if (values.amount) values.amount = Math.round(Number(values.amount) * 100);
    if (kind === 'budgets') { values.year = year; values.limit = values.amount; delete values.amount; }
    if (kind === 'movements' && transfer) values.mode = 'Cash';
    setBusy(true);
    try {
      const ref = await api<string>('finance/' + kind, values);
      done('Saved ' + ref + '.');
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return <DialogModal title={titles[kind]} onClose={() => { if (!busy) close(); }}>
    <form className="finance-form" onSubmit={submit}>
      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {bill && <InlineNotice>{bill.ref} · {bill.party} · {money(bill.amount / 100)}<br/>{bill.department} / {bill.category} · {bill.note}<br/>Submitted by {bill.by} · Due {bill.due}</InlineNotice>}
      {entry && <InlineNotice>{entry.ref} · {entry.detail} · {money(entry.amount / 100)}<br/>Enter the amount and direction independently from the bank statement.</InlineNotice>}
      {kind === 'budgets' && <InlineNotice>April {year} to March {year + 1}. Saving replaces the limit for this department and category.</InlineNotice>}
      {kind === 'decisions' && <>
        <Select name="status" label="Decision" items={['Approved','Rejected']} />
        <Input name="reason" label="Review note" />
      </>}
      {kind === 'settlements' && <InlineNotice>Only record an already completed payment. Confirm the exact bill amount below.</InlineNotice>}
      {(kind === 'vouchers' || kind === 'movements') && <Input name="ref" label="Unique voucher reference" minLength={3} maxLength={50} />}
      {kind === 'settlements' && <Input name="payment" label="Payment reference" minLength={3} maxLength={50} />}
      {kind === 'vouchers' && <Input name="party" label="Vendor or payee" />}
      {(kind === 'vouchers' || kind === 'budgets') && <div className="form-grid">
        <Input name="department" label="Department" maxLength={60} />
        <Select name="category" label="Spending category" items={costs} />
      </div>}
      {kind === 'movements' && <>
        <label className="field">Type<select className="input" name="category" onChange={e => setTransfer(e.target.value.startsWith('Cash '))}>
          {[...income, 'Cash deposit', 'Cash withdrawal'].map(s => <option key={s}>{s}</option>)}
        </select></label>
        <Input name="detail" label="Source and purpose" />
      </>}
      {kind === 'matches' && <>
        <Input name="statement" label="Unique bank statement line reference" minLength={3} maxLength={50} />
        <Select name="direction" label="Money in or out" items={['In', 'Out']} />
      </>}
      {action.kind === 'counts' && <>
        <InlineNotice>{action.date} · Book balance {money(action.expected / 100)}. This saves a count without changing the balance.</InlineNotice>
        <Input name="counted" label="Cash on hand (₹)" type="number" min="0" step="0.01" max="99999999.99" />
        <Input name="note" label="Count note or reason for difference" />
      </>}
      {kind !== 'counts' && kind !== 'decisions' && <div className="form-grid">
        <Input name="amount" label="Amount (₹)" type="number" min="0.01" max="9999999.99" step="0.01" />
        {kind !== 'budgets' && <Input name="date" label={entry ? 'Statement date' : 'Date'} type="date" min={bill ? bill.date : '2000-01-01'} max={today()} defaultValue={today()} />}
        {kind === 'vouchers' && <Input name="due" label="Due date" type="date" defaultValue={today()} />}
        {(kind === 'settlements' || kind === 'movements') && !transfer && <Select name="mode" label="Mode" items={modes} />}
      </div>}
      {kind === 'vouchers' && <Input name="note" label="Purpose and supplier invoice number" />}
      <button disabled={busy} className="btn btn-primary">{busy ? 'Saving…' : kind === 'decisions' ? 'Confirm decision' : titles[kind]}</button>
    </form>
  </DialogModal>;
}
