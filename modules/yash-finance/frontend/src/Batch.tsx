import { useState } from 'react';
import { DialogModal, InlineNotice } from '../../../../shared/components/src';
import { api, money, type Structure } from './api';

type Result = { id: string; name: string; status: string };
export function Batch({ fees, close }: { fees: Structure[]; close: (changed: boolean) => void }) {
  const [code, setCode] = useState(fees[0].code);
  const [ids, setIds] = useState('');
  const [rows, setRows] = useState<Result[]>([]);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = rows.filter(r => r.status === 'Ready').map(r => r.id);
  const fee = fees.find(s => s.code === code)!;
  async function run() {
    const issue = rows.length > 0;
    const students = issue ? ready : [...new Set(ids.trim().split(/[\s,]+/).filter(Boolean))];
    if (!students.length || students.length > 100) { setError('Enter 1 to 100 unique IDs.'); return; }
    setError(''); setBusy(true);
    try {
      const result = await api<Result[]>('finance/batch', { code, students, issue });
      const outcomes = new Map(result.map(r => [r.id, r]));
      setRows(issue ? rows.map(r => outcomes.get(r.id) ?? r) : result);
      setDone(issue);
    } catch (e) {
      setError((e as Error).message + (issue ? ' Preview again to check which invoices were saved.' : ''));
      if (issue) setRows([]);
    } finally { setBusy(false); }
  }
  return <DialogModal title="Group billing" onClose={() => { if (!busy) close(done); }}>
    <div className="finance-form">
      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      <label className="field">Structure<select className="input" disabled={busy || !!rows.length} value={code} onChange={e => setCode(e.target.value)}>
        {fees.map(s => <option key={s.code} value={s.code}>{s.code} / {s.title}</option>)}
      </select></label>
      <span>{money(fee.grossPaise / 100)} per student · Due {fee.dueDate}. Use individual billing for scholarship awards.</span>
      {!rows.length ? <label className="field">Student IDs separated by commas or new lines
        <textarea rows={5} disabled={busy} value={ids} onChange={e => setIds(e.target.value)} />
      </label> : <>
        <InlineNotice>{done ? rows.filter(r => r.status === 'Issued').length + ' invoices issued.' :
          ready.length + ' ready for ' + money(ready.length * fee.grossPaise / 100) + ' total. Only ready rows will be billed.'}</InlineNotice>
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Student</th><th>Name</th><th>Status</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.id}><td>{r.id}</td><td>{r.name}</td><td>{r.status}</td></tr>)}</tbody></table></div>
      </>}
      {done ? <button className="btn btn-primary" onClick={() => close(true)}>Return to ledger</button> :
        <div className="heading-actions">
          {!!rows.length && <button className="btn" disabled={busy} onClick={() => setRows([])}>Edit list</button>}
          <button className="btn btn-primary" disabled={busy || (!!rows.length && !ready.length)} onClick={run}>
            {busy ? 'Working…' : rows.length ? 'Issue ' + ready.length + ' invoices' : 'Preview list'}
          </button>
        </div>}
    </div>
  </DialogModal>;
}
