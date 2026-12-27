import { useState, type FormEvent } from 'react';
import { modes } from '../../accounts';
import { money, type Row } from './api';

export function Receipts({ row, admin, busy, save }: {
  row: Row; admin: boolean; busy: boolean;
  save: (path: string, data: object, message: string) => Promise<void>;
}) {
  const [print, setPrint] = useState('');
  function collect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const ref = String(data.ref).trim().toUpperCase();
    void save('receipts', { ...data, ref, invoiceNo: row.invoiceNo, amount: Math.round(Number(data.amount) * 100) },
      'Recorded RC-' + ref + '. Open the invoice to print the receipt.');
  }
  return <>
    <div className="finance-print-heading">CampusOS / Accounts office</div>
    {row.receipts.map(r => <div key={r.receiptNo} className={'receipt' + (print && print !== r.receiptNo ? ' skip-print' : '')}>
      <strong>{r.receiptNo} · {money(r.amountPaise / 100)}</strong>
      <p>{new Date(r.issuedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST · {r.mode}</p>
      <p>{r.remarks}</p>
      {r.reversedAt ? <p>Reversed on {new Date(r.reversedAt).toLocaleDateString('en-IN')} · {r.reversalReason}</p> :
        <button className="btn btn-sm" onClick={() => {
          setPrint(r.receiptNo);
          requestAnimationFrame(() => { window.print(); setPrint(''); });
        }}>Print receipt</button>}
      {admin && r.recordedBy && !r.reversedAt && <details><summary>Reverse incorrect entry</summary>
        <form className="finance-form" onSubmit={e => {
          e.preventDefault();
          void save('reversals', { receiptNo: r.receiptNo, reason: new FormData(e.currentTarget).get('reason') }, 'Receipt reversed. The amount is due again.');
        }}>
          <p>This restores the balance and retains the original receipt. No refund is sent.</p>
          <label className="field">Reason<input required className="input" name="reason" minLength={2} maxLength={100} /></label>
          <button className="btn" disabled={busy}>Confirm reversal</button>
        </form>
      </details>}
    </div>)}
    {!row.voidReason && row.balanceAmount > 0 && <details className="finance-collect"><summary>Record offline receipt</summary>
      <form className="finance-form" onSubmit={collect}>
        <p>Record money already received. Verify the deposit or cheque clearance before saving.</p>
        <div className="form-grid">
          <label className="field">Amount (₹)<input required className="input" name="amount" type="number" step="0.01" min="0.01" max={row.balanceAmount} /></label>
          <label className="field">Mode<select className="input" name="mode">{modes.map(m => <option key={m}>{m}</option>)}</select></label>
        </div>
        <label className="field">Unique counter slip or bank reference<input required name="ref" className="input" minLength={3} maxLength={50} /></label>
        <label className="field">Remarks visible on receipt<input className="input" name="remarks" maxLength={100} /></label>
        <button className="btn btn-primary" disabled={busy}>Confirm money received</button>
      </form>
    </details>}
  </>;
}
