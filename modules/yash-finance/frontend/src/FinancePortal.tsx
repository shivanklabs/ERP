import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  DialogModal, EmptyState, FilterToolbar, InlineNotice, KeepAliveTab, PageHeader, PaginationBar,
  PortalShell, SectionBlock, StatStrip, StatusBadge, SwissAuthCard,
  clearErpNavState, usePersistedPortalNav,
  type NavGroupSpec, type PortalSwitchOption,
} from '../../../../shared/components/src';
import { api, money, download, type Fine, type Ledger, type Row, type Workspace } from './api';
import './finance.css';
import { AccountBooks, bookTitles } from './AccountBooks';
import { Batch } from './Batch';
import { Receipts } from './Receipts';
import { FeeNoticeStudio } from './FeeNoticeStudio';
import { EmbeddedCommDesk } from '../../../communication/frontend/src/EmbeddedCommDesk';

function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return <div className="table-wrap"><table className="data-table"><thead><tr>
    {headings.map(h => <th key={h} className={h.includes('INR') ? 'amount' : ''}>{h}</th>)}
  </tr></thead><tbody>{children}</tbody></table></div>;
}

function Field({ label, name, type = 'text', ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="field">{label}<input className="input" type={type} name={name} required {...props} /></label>;
}

const sections = { ...bookTitles, ledger: 'Fee ledger', structures: 'Fee structures', fines: 'Library fines', notices: 'Fee notices', access: 'Staff access', communication: 'Communication' };
const ALL_FINANCE_SECTIONS = Object.keys(sections) as Array<keyof typeof sections>;
const ALL_BOOK_TITLES = Object.keys(bookTitles) as Array<keyof typeof bookTitles>;
const amountProps = { type: 'number', step: '0.01', min: '0.01', max: '9999999.99' };
const paise = (v: string) => Math.round(Number(v || 0) * 100);

export default function FinancePortal({ portalSwitcher }: { portalSwitcher?: PortalSwitchOption[] }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [signIn, setSignIn] = useState(false);
  const [change, setChange] = useState(false);
  const {
    activeTab: section,
    setActiveTab: setSection,
    isVisited: isSectionVisited,
    resetNav: resetFinanceNav,
  } = usePersistedPortalNav<keyof typeof sections>('finance', 'ledger', ALL_FINANCE_SECTIONS, 6);
  const [ledger, setLedger] = useState<Ledger>();
  const [fines, setFines] = useState<Fine[]>();
  const [staff, setStaff] = useState<{ userId: string; loginId: string }[]>([]);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [code, setCode] = useState('');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [batch, setBatch] = useState(false);
  const [modal, setModal] = useState<'structures' | 'invoices' | 'access' | Row>();
  const [fee, setFee] = useState('');
  const [award, setAward] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    api<{ mustChangePassword: boolean }>('auth/me').then(async user => {
      if (!current) return;
      if (user.mustChangePassword) { setChange(true); return; }
      const data = await api<Workspace>('finance/workspace');
      if (current) setWorkspace(data);
    }).catch(e => {
      if (!current) return;
      if (e.status === 401) {
        setWorkspace(undefined);
        setSignIn(true);
      } else setError(e.message);
    });
    return () => { current = false; };
  }, [version]);

  useEffect(() => {
    const timer = setTimeout(() => { setQ(search.trim()); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!workspace) return;
    let current = true;
    const params = new URLSearchParams({ page: String(page), q, status });
    if (code) params.set('code', code);
    setError('');
    async function load() {
      if (section === 'ledger') {
        const result = await api<Ledger>('finance/ledger?' + params);
        if (current) setLedger(result);
      } else if (section === 'fines' && q) {
        const result = await api<Fine[]>('finance/fines?studentId=' + encodeURIComponent(q));
        if (current) setFines(result);
      } else if (section === 'access') {
        const result = await api<{ userId: string; loginId: string }[]>('finance/access');
        if (current) setStaff(result);
      }
    }
    load().catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [section, workspace, q, status, page, code]);

  function navigate(id: string) {
    setSection(id as keyof typeof sections);
    setSearch(''); setQ(''); setPage(1); setStatus('all'); setCode('');
    setNotice(''); setError('');
  }

  async function save(path: string, data: object, message: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api('finance/' + path, data);
      setModal(undefined);
      if (path === 'invoices' || path === 'void') navigate('ledger');
      setNotice(message);
      setVersion(v => v + 1);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    if (change || signIn) {
      if (busy) return;
      setBusy(true);
      setError('');
      api(signIn ? 'auth/login' : 'auth/change-password', values).then(() => location.reload())
        .catch(e => { setError(e.message); setBusy(false); });
    } else if (modal === 'structures') {
      const { title, code, semester, dueDate, amount } = values;
      void save(modal, { title, code, semester: Number(semester), dueDate, grossPaise: paise(amount) }, 'Fee structure created.');
    } else if (modal === 'invoices') {
      void save(modal, { studentId: values.studentId, code: fee, scholarshipPaise: paise(award),
        scholarship: values.scholarship || undefined }, 'Invoice issued.');
    } else if (modal === 'access') {
      void save(modal, { loginId: values.loginId, enabled: true }, 'Finance access granted.');
    } else if (modal) {
      void save('void', { invoiceNo: modal.invoiceNo, reason: values.reason }, 'Invoice voided.');
    }
  }

  async function logout() {
    try {
      await api('auth/logout', {});
    } catch (cause) {
      setError((cause as Error).message);
      return;
    }
    try {
      window.sessionStorage.removeItem('campusos:admin-user-hint');
      window.sessionStorage.removeItem('campusos:last-portal-hint');
    } catch {
      // Ignore storage errors.
    }
    resetFinanceNav();
    clearErpNavState();
    window.location.replace('/erp');
  }

  const warning = error && <InlineNotice tone="error">{error}</InlineNotice>;
  if (!workspace) return <SwissAuthCard portalLabel="Finance">
    {warning}
    {signIn ? <form className="login-form" onSubmit={submit}>
      <h1>Sign in to Finance</h1>
      <p>Use your college ERP account.</p>
      <Field label="Login ID" name="loginId" autoComplete="username" />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <button disabled={busy} className="btn btn-primary">{busy ? 'Signing in...' : 'Sign in'}</button>
      <a href="/erp">ERP sign-in and account recovery</a>
    </form> : change ? <form className="login-form" onSubmit={submit}>
      <h1>Change temporary password</h1>
      <Field label="Current password" name="currentPassword" type="password" />
      <Field label="New password · 6+ characters" name="newPassword" type="password" minLength={6} />
      <button disabled={busy} className="btn btn-primary">Update password</button>
    </form> : !error && <p>Loading Finance…</p>}
    {!signIn && (change || error) && <><a href="/erp">Return to ERP</a> <button className="btn" onClick={logout}>Sign out</button></>}
  </SwissAuthCard>;

  const nav: NavGroupSpec[] = [{ label: 'Accounts', items: [
    { id: 'ledger', label: sections.ledger, icon: 'finance' },
    { id: 'dues', label: sections.dues, icon: 'clock' },
    { id: 'structures', label: sections.structures, icon: 'academics' },
    { id: 'fines', label: sections.fines, icon: 'report' },
    { id: 'notices', label: sections.notices, icon: 'bell' },
    { id: 'communication', label: sections.communication, icon: 'bell' },
  ] }];
  nav.push({ label: 'Accounting', items: [
    { id: 'bills', label: sections.bills, icon: 'users' },
    { id: 'cash', label: sections.cash, icon: 'finance' },
    { id: 'budgets', label: sections.budgets, icon: 'department' },
    { id: 'journal', label: sections.journal, icon: 'audit' },
  ] });
  if (workspace.admin) nav.push({ label: 'System', items: [{ id: 'access', label: sections.access, icon: 'users' }] });
  const selected = workspace.structures.find(s => s.code === fee);
  const summary = ledger?.summary;
  const subtitle = { ...bookTitles,
    ledger: 'Review invoices, awards and recorded collections. Search by exact student, invoice or receipt ID.',
    structures: 'Create one code per fee and term. Issued invoices retain their original amounts.',
    fines: 'Enter a student ID to compare pending fines with library records. Reviews do not settle fines.',
    notices: 'Filter overdue or upcoming pending invoices and send formal reminders to students and verified guardians.',
    access: 'Grant college-wide Finance access to individual staff accounts.',
    communication: 'Cell-scoped official email and staff group chat for Finance Cell.',
  };
  const create = section === 'ledger' ? 'invoices' : section === 'access' || section === 'structures' ? section : undefined;
  const structures = workspace.structures.filter(s => (s.code + ' ' + s.title).toLowerCase().includes(q.toLowerCase()));
  const accounts = staff.filter(s => s.loginId.includes(q.toUpperCase()));
  return <PortalShell portalLabel="Finance" breadcrumbRoot="Finance" breadcrumbCurrent={sections[section]}
    navGroups={nav} activeNavId={section} onSelectNav={navigate} footerCaption="Accounts office · INR"
    userName={workspace.name} userRole={workspace.admin ? 'IT Cell Admin' : 'Finance staff'}
    portalSwitcher={portalSwitcher} searchQuery={search} onSearchChange={setSearch} onSignOut={logout}
    searchPlaceholder={section === 'ledger' ? 'Student, invoice or receipt ID' : section === 'fines' ? 'Student ID' : 'Search this page'}>
    <div className="finance-desk">
      {!(section in bookTitles) && <PageHeader eyebrow="ACCOUNTS OFFICE" title={sections[section]} subtitle={subtitle[section]} actions={<>
        {section === 'ledger' && workspace.structures.length > 0 && <button className="btn" onClick={() => setBatch(true)}>Group billing</button>}
        {create &&
        <button className="btn btn-primary" onClick={() => {
          setError(''); setAward(''); setFee(code || workspace.structures[0]?.code || '');
          setModal(create === 'invoices' && !workspace.structures.length ? 'structures' : create);
        }}>{create === 'access' ? 'Grant access' : create === 'structures' || !workspace.structures.length ? 'New structure' : 'Issue invoice'}</button>}</>} />}
      {batch && <Batch fees={workspace.structures} close={changed => {
        setBatch(false);
        if (changed) { navigate('ledger'); setVersion(v => v + 1); }
      }} />}
      {!modal && warning}
      {notice && <InlineNotice>{notice}</InlineNotice>}
      {ALL_BOOK_TITLES.map((book) => (
        <KeepAliveTab key={book} active={section === book} visited={isSectionVisited(book)}>
          <AccountBooks view={book} admin={workspace.admin}
            search={search} open={ref => { navigate('ledger'); setSearch(ref); setQ(ref); }} />
        </KeepAliveTab>
      ))}
      <KeepAliveTab active={section === 'notices'} visited={isSectionVisited('notices')}>
        <FeeNoticeStudio />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'communication'} visited={isSectionVisited('communication')}>
        <EmbeddedCommDesk mode="cell" cellTarget="FINANCE_CELL" title="Finance Communication Desk" />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'ledger'} visited={isSectionVisited('ledger')}>
        {summary && status !== 'void' && <StatStrip items={[
          { label: 'Net billed', value: money(summary.billed / 100), note: summary.count + ' matching invoices' },
          { label: 'Collected', value: money(summary.paid / 100), note: 'Recorded receipts' },
          { label: 'Outstanding', value: money((summary.billed - summary.paid) / 100), note: 'Excludes library fines' },
          { label: 'Scholarships', value: money(summary.awards / 100), note: 'Deducted before billing' },
        ]} />}
        <SectionBlock title="Collection report" caption="Totals cover every matching page. Select an invoice for receipts." flushBody>
          <FilterToolbar left={<>
            <select aria-label="Fee structure" className="input" value={code} onChange={e => { setCode(e.target.value); setPage(1); }}>
              <option value="">All structures</option>{workspace.structures.map(s => <option key={s.code}>{s.code}</option>)}
            </select>
            <select aria-label="Invoice status" className="input" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
              {['all','due','partial','paid','scholarship','void'].map(v => <option key={v} value={v}>{v === 'all' ? 'All active' : v.toUpperCase()}</option>)}
            </select></>} right={<button className="btn btn-sm" disabled={!ledger?.rows.length} onClick={() => ledger && download(ledger.rows)}>Export page CSV</button>} />
          {!ledger ? !error && <p role="status">Loading invoices…</p> : !ledger.rows.length ? <EmptyState message="No matching invoices" detail="Check your filters or issue an invoice from a fee structure." /> :
            <Table headings={['Student','Invoice','Due date','Net INR','Collected INR','Balance INR','Status']}>
              {ledger.rows.map(r => <tr key={r.invoiceNo}><td>{r.studentId}</td><td>
                <button className="btn btn-sm" title={r.invoiceNo} onClick={() => { setError(''); setModal(r); }}>{r.code}{r.invoiceNo === 'FIN-' + r.code ? '' : ' · ' + r.invoiceNo.slice(4,12)}</button>
              </td><td>{r.dueDate}</td>{[r.amount,r.paidAmount,r.balanceAmount].map((n,i) => <td className="amount" key={i}>{money(n)}</td>)}
                <td><StatusBadge status={r.voidReason ? 'VOID' : r.status} tone={r.voidReason ? 'neutral' : r.balanceAmount ? 'warning' : 'success'} /></td></tr>)}
            </Table>}
          {summary && <PaginationBar page={page} pages={Math.max(1, Math.ceil(summary.count / 20))} summary={summary.count + ' invoices'} onPageChange={setPage} />}
        </SectionBlock>
      </KeepAliveTab>
      <KeepAliveTab active={section === 'structures'} visited={isSectionVisited('structures')}>
        <SectionBlock title="Fee schedule" flushBody>
          {!structures.length ? <EmptyState message="No matching fee structures" /> : <Table headings={['Code','Fee','Semester','Due date','Gross INR']}>
            {structures.map(s => <tr key={s.code}><td>{s.code}</td><td>{s.title}</td><td>{s.semester}</td><td>{s.dueDate}</td><td className="amount">{money(s.grossPaise / 100)}</td></tr>)}
          </Table>}
        </SectionBlock>
      </KeepAliveTab>
      <KeepAliveTab active={section === 'access'} visited={isSectionVisited('access')}>
        <SectionBlock title="Authorized staff" flushBody>
          {!accounts.length ? <EmptyState message="No matching staff grants" /> : <Table headings={['Login ID','Access']}>
            {accounts.map(a => <tr key={a.userId}><td>{a.loginId}</td><td><button className="btn btn-sm" disabled={busy}
              onClick={() => void save('access', { userId: a.userId, loginId: a.loginId, enabled: false }, 'Access revoked.')}>Revoke</button></td></tr>)}
          </Table>}
        </SectionBlock>
      </KeepAliveTab>
      <KeepAliveTab active={section === 'fines'} visited={isSectionVisited('fines')}>
        <SectionBlock title="Pending library fines">
          <Field label="Student ID" value={search} onChange={e => setSearch(e.target.value)} maxLength={80} />
          {fines && (fines.length ? <Table headings={['Issue','Book','Fine INR','Review','Decision']}>
            {fines.map(f => <tr key={f.issueCode}><td>{f.issueCode}</td><td>{f.bookTitle}</td><td className="amount">{money(f.fineAmountInr)}</td>
              <td><StatusBadge status={f.review ?? 'pending'} /></td><td>{['matched','disputed'].map(decision =>
                <button className="btn btn-sm" disabled={busy || q !== search.trim() || f.review === decision} key={decision}
                  onClick={() => void save('reviews', { studentId: q, issueCode: f.issueCode, amountPaise: Math.round(f.fineAmountInr * 100), decision }, 'Review recorded.')}>
                  {decision === 'matched' ? 'Match' : 'Dispute'}</button>)}</td></tr>)}
          </Table> : <EmptyState message="No pending fines" />)}
        </SectionBlock>
      </KeepAliveTab>
      {modal && <DialogModal title={typeof modal === 'object' ? 'Invoice & receipts' : modal === 'structures' ? 'New fee structure' : modal === 'access' ? 'Grant Finance access' : 'Issue invoice'}
        onClose={() => { if (!busy) { setModal(undefined); setError(''); } }}>
        {warning}
        {typeof modal === 'object' ? <>
          <p>{modal.studentId} · {modal.invoiceNo}</p><h3>{modal.title}</h3>
          <p>Due {modal.dueDate} {modal.scholarship && ' · ' + modal.scholarship}</p>
          <div className="finance-total"><span>Net {money(modal.amount)}</span><strong>{modal.voidReason ? 'VOID' : 'Balance ' + money(modal.balanceAmount)}</strong></div>
          <Receipts row={modal} busy={busy} admin={workspace.admin} save={save} />
          {modal.voidReason ? <p>Voided · {modal.voidReason}</p> : <p><button className="btn" onClick={() => window.print()}>Print statement</button></p>}
          {!modal.voidReason && !modal.receipts.length && <details><summary>Void invoice</summary><form className="finance-form" onSubmit={submit}>
            <Field label="Reason for voiding" name="reason" minLength={2} maxLength={100} /><button disabled={busy} className="btn">Confirm void</button>
          </form></details>}
        </> : <form className="finance-form" onSubmit={submit}>
          {modal === 'structures' ? <>
            <Field label="Code · letters, digits and hyphens" name="code" pattern="[A-Za-z0-9][A-Za-z0-9\\-]{1,29}" />
            <Field label="Fee title" name="title" minLength={2} maxLength={100} />
            <div className="form-grid"><Field label="Semester" name="semester" type="number" min={1} max={20} />
            <Field label="Due date" name="dueDate" type="date" /></div>
            <Field label="Fee (₹)" name="amount" {...amountProps} />
          </> : modal === 'access' ? <Field label="Staff login ID" name="loginId" maxLength={40} /> : <>
            <Field label="Student ID" name="studentId" maxLength={80} />
            <label className="field">Fee structure<select className="input" value={fee} onChange={e => setFee(e.target.value)}>
              {workspace.structures.map(s => <option key={s.code} value={s.code}>{s.code} · {s.title} · {money(s.grossPaise / 100)}</option>)}</select></label>
            <Field label="Scholarship (₹, optional)" {...amountProps} min="0" required={false} value={award} max={(selected?.grossPaise ?? 0) / 100} onChange={e => setAward(e.target.value)} />
            {paise(award) > 0 && <Field label="Scholarship name" name="scholarship" minLength={2} maxLength={100} />}
            {selected && <div className="finance-total">Due {selected.dueDate}<strong>{money((selected.grossPaise - paise(award)) / 100)}</strong></div>}
          </>}
          <button className="btn btn-primary" disabled={busy}>{modal === 'structures' ? 'Create structure' : modal === 'access' ? 'Grant access' : 'Issue invoice'}</button>
        </form>}
      </DialogModal>}
    </div>
  </PortalShell>;
}
