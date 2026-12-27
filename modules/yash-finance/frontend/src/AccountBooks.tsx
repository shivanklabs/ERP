import { useEffect, useState, type ReactNode } from 'react';
import { EmptyState, FilterToolbar, InlineNotice, PageHeader, PaginationBar, SectionBlock, StatStrip, StatusBadge } from '../../../../shared/components/src';
import { costs, income, fiscalStart, today, trial, type Books, type Entry } from '../../accounts';
import { api, exportCsv, money } from './api';
import { BookForm, type Action } from './BookForms';

export const bookTitles = {
  dues: 'Outstanding fees', bills: 'Bills & approvals', cash: 'Cash & bank', budgets: 'Budgets', journal: 'Journal & trial balance',
};
type View = keyof typeof bookTitles;
type Cell = string | number;
type Line = { cells: Cell[]; action?: ReactNode };
const subtitles = {
  dues: 'Track unpaid invoices by due date. Open a student bill to record a receipt.',
  bills: 'A second Finance user must review each bill. Record settlement after the vendor has been paid.',
  cash: 'Review daily cash and bank activity. Match deposits and withdrawals against a statement.',
  budgets: 'Compare annual department limits with approved bills. Pending requests are shown separately.',
  journal: 'Inspect the debit and credit for each entry. Fee income is net of scholarships.',
};
const rupees = (amount: number) => money(amount / 100);
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

function Report({ title, headings, rows, search }: { title: string; headings: string[]; rows: Line[]; search: string }) {
  const [page, setPage] = useState(1);
  const visible = rows.filter(row => row.cells.join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  const pages = Math.max(1, Math.ceil(visible.length / 20));
  const current = Math.min(pages, page);
  const actions = visible.some(r => r.action);
  return <SectionBlock title={title} caption={visible.length + ' matching records'} flushBody action={
    <button className="btn btn-sm" disabled={!visible.length} onClick={() => exportCsv('finance-' + title,
      [headings, ...visible.map(r => r.cells.map(v => typeof v === 'number' ? v / 100 : v))])}>Export all matches</button>}>
    {!visible.length ? <EmptyState message="No matching records" detail="Check the search and selected filters." /> : <>
      <div className="table-wrap"><table className="data-table"><thead><tr>
        {headings.map(h => <th key={h} className={h.includes('INR') ? 'amount' : ''}>{h}</th>)}
        {actions && <th>Action</th>}
      </tr></thead><tbody>
        {visible.slice((current - 1) * 20, current * 20).map(({ cells, action }, index) =>
          <tr key={index}>{cells.map((v, i) => <td key={i} className={typeof v === 'number' ? 'amount' : ''}>
            {typeof v === 'number' ? rupees(v) : headings[i] === 'Status' ? <StatusBadge status={v} /> : v}
          </td>)}{actions && <td>{action}</td>}</tr>)}
      </tbody></table></div>
      {pages > 1 && <PaginationBar page={current} pages={pages} summary={visible.length + ' records'} onPageChange={setPage} />}
    </>}
  </SectionBlock>;
}

export function AccountBooks({ view, admin, search, open }: { view: View; admin: boolean; search: string; open: (ref: string) => void }) {
  const [from, setFrom] = useState(fiscalStart(today()) + '-04-01');
  const [to, setTo] = useState(today());
  const [year, setYear] = useState(fiscalStart(today()));
  const [filter, setFilter] = useState('All');
  const [book, setBook] = useState<'Cash' | 'Bank' | 'Receipt register' | 'Journal' | 'Trial balance' | 'Income & expense'>(view === 'cash' ? 'Cash' : 'Journal');
  const [data, setData] = useState<Books>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState<Action>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setError(''); setData(undefined);
    if (!from || !to || from > to || to > today()) { setError('Select a valid range ending on or before today.'); return; }
    api<Books>('finance/books?' + new URLSearchParams({ from, to, year: String(year) }))
      .then(result => { if (active) setData(result); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [from, to, year, version]);

  const create = view === 'bills' ? 'vouchers' : view === 'cash' ? 'movements' : view === 'budgets' && admin ? 'budgets' : null;
  const button = (label: string, action: Action) => <button className="btn btn-sm" onClick={() => setForm(action)}>{label}</button>;
  const pick = (options: string[]) => <select aria-label="Filter records" className="input" value={filter} onChange={e => setFilter(e.target.value)}>
    {options.map(v => <option key={v}>{v}</option>)}</select>;
  const stats = (items: [string, number, string][]) => <StatStrip items={items.map(([label, value, note]) => ({ label, value: rupees(value), note }))} />;
  const report = (title: string, headings: string[], rows: Line[]) => <Report key={title + search + filter} title={title} headings={headings} rows={rows} search={search} />;

  function display({ entries, vouchers, budgets, arrears, opening, counts }: Books) {
    if (view === 'dues') {
      const buckets = ['Upcoming', 'Due today', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days'];
      const band = (d: number) => buckets[d < 0 ? 0 : d === 0 ? 1 : d <= 30 ? 2 : d <= 60 ? 3 : d <= 90 ? 4 : 5];
      return <>
        {stats([['Outstanding', sum(arrears.map(a => a.amount)), arrears.length + ' open invoices'],
          ['Overdue', sum(arrears.filter(a => a.days > 0).map(a => a.amount)), 'Past due date'],
          ['Due today', sum(arrears.filter(a => !a.days).map(a => a.amount)), today()],
          ['Next 7 days', sum(arrears.filter(a => a.days < 0 && a.days >= -7).map(a => a.amount)), 'Excludes today']])}
        <FilterToolbar left={pick(['All', 'All overdue', ...buckets])} />
        {report('Fee ageing', ['Student','Fee','Due date','Age','Balance INR','Invoice'], arrears.filter(a =>
          filter === 'All' || band(a.days) === filter || (filter === 'All overdue' && a.days > 0)).map(a => ({
          cells: [a.studentId, a.title, a.due, band(a.days), a.amount, a.invoiceNo],
          action: <button className="btn btn-sm" onClick={() => open(a.invoiceNo)}>View bill</button>,
        })))}
      </>;
    }
    if (view === 'bills') {
      const amount = (status: string) => sum(vouchers.filter(v => v.status === status).map(v => v.amount));
      return <>
        {stats([['Pending', amount('Pending'), 'Awaiting review'], ['Payable', amount('Approved'), 'Approved and unpaid'],
          ['Overdue', sum(vouchers.filter(v => v.status === 'Approved' && v.due < today()).map(v => v.amount)), 'Past due date'],
          ['Paid', amount('Paid'), 'Recorded settlements']])}
        <FilterToolbar left={pick(['All','Pending','Approved','Paid','Rejected','My review queue'])} />
        {report('Vendor bills', ['Reference','Payee','Amount INR','Status','Due','Department','Category','Bill date','Purpose','Submitted by','Review','Payment'],
          vouchers.filter(v => filter === 'All' || v.status === filter || (filter === 'My review queue' && v.canReview)).map(v => ({
            cells: [v.ref,v.party,v.amount,v.status,v.due,v.department,v.category,v.date,v.note,v.by,v.reason ?? '',v.payment ?? ''],
            action: v.canReview ? button('Review', { kind: 'decisions', bill: v }) : v.status === 'Approved' ?
              button('Record settlement', { kind: 'settlements', bill: v }) : v.status === 'Pending' ? 'Needs second reviewer' : null,
          })))}
      </>;
    }
    if (view === 'budgets') {
      return <>
        <FilterToolbar left={<select className="input" aria-label="Financial year" value={year} onChange={e => setYear(Number(e.target.value))}>
          {Array.from({ length: 8 }, (_,i) => fiscalStart(today()) + 1 - i).map(y => <option value={y} key={y}>Apr {y} – Mar {y+1}</option>)}
        </select>} />
        {stats([['Allocated',sum(budgets.map(b => b.limit)), 'Annual limits'],
          ['Recognized',sum(budgets.map(b => b.spent)), 'Approved and paid bills'],
          ['Pending',sum(budgets.map(b => b.pending)), 'Awaiting review'],
          ['Available',sum(budgets.map(b => b.limit - b.spent)), 'Excludes pending requests']])}
        {report('Budget variance',['Department','Category','Limit INR','Spent INR','Pending INR','Remaining INR','Status'],
          budgets.map(b => ({ cells: [b.department,b.category,b.limit,b.spent,b.pending,b.limit-b.spent,
            !b.limit ? 'No budget' : b.spent > b.limit ? 'Over limit' : b.spent + b.pending > b.limit ? 'At risk' : 'Within limit'] })))}
      </>;
    }
    if (book === 'Income & expense') {
      const totals = trial(entries);
      const revenue = totals.filter(t => ['Fee income', ...income].includes(t.account));
      const expenses = totals.filter(t => costs.some(c => c === t.account && c !== 'Equipment'));
      const earned = sum(revenue.map(t => t.credit - t.debit));
      const spent = sum(expenses.map(t => t.debit - t.credit));
      return <>
        {stats([['Income',earned,'Including net fees'],['Expenses',spent,'Recognized bills'],
          ['Operating result',earned-spent,'Income less expenses']])}
        <InlineNotice>Based on invoice and approved bill dates. Equipment purchases are tracked separately. This report excludes depreciation and tax adjustments.</InlineNotice>
        {report('Income and expense',['Type','Account','Amount INR'],[
          ...revenue.map(t => ({ cells: ['Income',t.account,t.credit-t.debit] })),
          ...expenses.map(t => ({ cells: ['Expense',t.account,t.debit-t.credit] })),
        ])}
      </>;
    }
    if (book === 'Trial balance') {
      const totals = trial(entries);
      const debit = sum(totals.map(t => t.debit)), credit = sum(totals.map(t => t.credit));
      return <>
        {stats([['Debits',debit,'Period activity'],['Credits',credit,'Period activity'],['Difference',debit-credit,'Debit less credit']])}
        {report('Period trial balance',['Account','Debit INR','Credit INR','Net debit INR','Net credit INR'],
          totals.map(t => ({ cells: [t.account,t.debit,t.credit,Math.max(0,t.debit-t.credit),Math.max(0,t.credit-t.debit)] })))}
      </>;
    }
    if (book === 'Receipt register') {
      const receipts = entries.filter(e => e.credit === 'Student dues' && e.debit !== 'Fee income');
      const reversed = entries.filter(e => e.ref.startsWith('REV-'));
      const gross = sum(receipts.map(e => e.amount)), corrections = sum(reversed.map(e => e.amount));
      return <>
        {stats([['Receipts', gross, receipts.length + ' recorded'], ['Reversals', corrections, reversed.length + ' corrections'],
          ['Net collections', gross - corrections, 'Includes synthetic demo records']])}
        {report('Receipt register', ['Date','Reference','Account','Collected INR','Reversed INR','Details'],
          [...receipts, ...reversed].sort((a,b) => b.date.localeCompare(a.date)).map(e => ({
            cells: e.ref.startsWith('REV-') ? [e.date,e.ref,e.credit,0,e.amount,e.detail] : [e.date,e.ref,e.debit,e.amount,0,e.detail],
          })))}
      </>;
    }
    if (book === 'Journal') return report('General journal',['Date','Reference','Debit','Credit','Amount INR','Details'],
      entries.map(e => ({ cells: [e.date,e.ref,e.debit,e.credit,e.amount,e.detail] })));
    const rows = entries.filter(e => e.debit === book || e.credit === book);
    const total = (key: 'debit' | 'credit') => sum(rows.filter(e => e[key] === book).map(e => e.amount));
    const closing = opening[book] + total('debit') - total('credit');
    return <>
      {stats([['Opening',opening[book],'From recorded history'],['Money in',total('debit'),'During period'],
        ['Money out',total('credit'),'During period'],['Closing',closing,'Book balance']])}
      {book === 'Cash' && <FilterToolbar left={<span>Count physical cash for {to}. Counts keep a snapshot and do not lock the day.</span>}
        right={button('Record count', { kind: 'counts', date: to, expected: closing })} />}
      {book === 'Bank' && <FilterToolbar left={pick(['All','Unmatched','Matched'])} right={<span>{rows.filter(e => !e.match).length} unmatched entries</span>} />}
      {report(book + ' book', ['Date','Reference','In INR','Out INR','Details',...(book === 'Bank' ? ['Statement'] : [])],
        rows.filter(e => book === 'Cash' || filter === 'All' || Boolean(e.match) === (filter === 'Matched')).map((e: Entry) => ({
          cells: [e.date,e.ref,e.debit === book ? e.amount : 0,e.credit === book ? e.amount : 0,e.detail,...(book === 'Bank' ? [e.match ?? 'Unmatched'] : [])],
          action: book === 'Bank' && !e.match ? button('Match', { kind: 'matches', entry: e }) : null,
        })))}
      {book === 'Cash' && report('Cash counts', ['Date','Counted by','Expected INR','Counted INR','Difference INR','Note'],
        counts.map(c => ({ cells: [c.date,c.by,c.expected,c.counted,c.counted-c.expected,c.note] })))}
    </>;
  }

  return <>
    <PageHeader eyebrow="ACCOUNTS OFFICE" title={bookTitles[view]} subtitle={subtitles[view]} actions={<>
      <button className="btn" onClick={() => setVersion(v => v + 1)}>Refresh</button>
      {create && <button className="btn btn-primary" onClick={() => setForm({ kind: create })}>
        {create === 'vouchers' ? 'New bill' : create === 'movements' ? 'Record entry' : 'Set budget'}</button>}
    </>} />
    {(view === 'cash' || view === 'journal') && <div className="finance-range">
      <div>{(view === 'cash' ? ['Cash','Bank','Receipt register'] as const : ['Journal','Trial balance','Income & expense'] as const).map(name =>
        <button key={name} aria-pressed={book === name} className={'btn ' + (book === name ? 'btn-primary' : '')} onClick={() => { setBook(name); setFilter('All'); }}>{name}</button>)}</div>
      <label>From <input type="date" className="input" value={from} max={today()} onChange={e => setFrom(e.target.value)} /></label>
      <label>To <input type="date" className="input" value={to} max={today()} onChange={e => setTo(e.target.value)} /></label>
      <button className="btn" onClick={() => { setFrom(today()); setTo(today()); }}>Today</button>
    </div>}
    {notice && <InlineNotice>{notice}</InlineNotice>}
    {error && <InlineNotice tone="error">{error}</InlineNotice>}
    {search && <InlineNotice>Search narrows table rows only. Summary amounts cover the full selection.</InlineNotice>}
    {data ? display(data) : !error && <p role="status">Loading records…</p>}
    {form && <BookForm action={form} year={year} close={() => setForm(undefined)} done={message => {
      setForm(undefined); setNotice(message); setVersion(v => v + 1);
    }} />}
  </>;
}
