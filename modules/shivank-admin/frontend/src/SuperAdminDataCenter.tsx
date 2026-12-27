import { useState, type FormEvent } from 'react';
import {
  EmptyState,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';

type Tab = 'student' | 'faculty' | 'exams' | 'finance' | 'library' | 'groups' | 'policies' | 'requests';

interface PolicyFieldSpec {
  key: string;
  label: string;
  type: 'number' | 'boolean' | 'string';
  defaultValue: number | boolean | string;
  description?: string;
  min?: number;
  max?: number;
  maxLength?: number;
}

interface RegisteredModule {
  moduleId: string;
  label: string;
  description: string;
  policies: PolicyFieldSpec[];
  values: Record<string, number | boolean | string>;
  updatedAt: string | null;
  overrides: Array<{ key: string; label: string; description: string; danger: boolean }>;
}

interface OverrideRequestRow {
  id: string;
  moduleId: string;
  actionKey: string;
  targetId: string;
  reason: string;
  status: 'pending' | 'executed' | 'rejected';
  requestedByName: string;
  requestedByLoginId: string;
  executedByLoginId: string;
  executedAt: string | null;
  createdAt: string;
}

/**
 * Purpose: Execute an authenticated CSRF-protected request against /api/admin/*.
 * Inputs: full suffix under /api/admin, CSRF token, optional RequestInit.
 * Outputs: Resolved response data payload of type T.
 * Side Effects: Performs network request with session cookies.
 */
async function adminFetch<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const res = await fetch(`/api/admin${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string; requestId?: string };
  if (!res.ok) {
    const msg = body.error || `Request failed (HTTP ${res.status})`;
    const suffix = res.status === 409 ? ' — Reload this tab and retry.' : '';
    throw new Error((body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg) + suffix);
  }
  return body.data as T;
}

interface ExamResultRow {
  id: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  classId: string;
  semester: number;
  academicYear: string;
  totalObtained: number;
  totalMax: number;
  percentage: number;
  sgpa: number;
  resultStatus: string;
  isPublished: boolean;
}

interface LibraryIssueRow {
  id: string;
  issueCode: string;
  borrowerLoginId: string;
  borrowerStudentId: string;
  status: string;
  fineAmount: number;
  fineStatus: string;
  overdueDays: number;
  dueAt: string;
  returnedAt: string | null;
}

interface StudentSnapshot {
  profile: {
    studentId: string;
    rollNumber: string;
    fullName: string;
    departmentCode: string;
    classId: string;
    semester: number;
    program: string;
    status: string;
    collegeEmail: string;
    phone: string;
  };
  attendance: Array<{
    _id: string;
    courseCode: string;
    courseTitle: string;
    semester: number;
    attendedClasses: number;
    totalClasses: number;
    percent: number;
  }>;
  invoices: Array<{
    invoiceNo: string;
    title: string;
    semester: number;
    dueDate: string;
    billedRupees: number;
    paidRupees: number;
    pendingRupees: number;
    voidedAt: string | null;
    voidReason: string;
  }>;
  gatepasses: Array<{
    _id: string;
    passType: string;
    destination: string;
    reason: string;
    status: string;
    outDate: string;
    returnDate: string;
  }>;
}

interface FacultyRow {
  _id: string;
  loginId: string;
  displayName: string;
  email: string;
  roles: string[];
  departments: string[];
  appointments: Array<{ title: string; classId: string; appointmentType: string }>;
}

interface InvoiceRow {
  invoiceNo: string;
  studentId: string;
  title: string;
  semester: number;
  dueDate: string;
  billedRupees: number;
  paidRupees: number;
  pendingRupees: number;
  voidedAt: string | null;
  voidReason: string;
}

interface CommGroupRow {
  _id: string;
  groupCode: string;
  groupType: string;
  name: string;
  classLabel: string;
  departmentCode: string;
  memberCount: number;
  members: Array<{ _id: string; loginId: string; displayName: string; role: string }>;
}

/**
 * Purpose: Execute an authenticated CSRF-protected request against /api/admin/data/*.
 * Inputs: path suffix, CSRF token, optional RequestInit.
 * Outputs: Resolved response data payload of type T.
 * Side Effects: Performs network request with session cookies.
 */
async function dataFetch<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const res = await fetch(`/api/admin/data${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string; requestId?: string };
  if (!res.ok) {
    const msg = body.error || `Request failed (HTTP ${res.status})`;
    throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
  }
  return body.data as T;
}

/**
 * Purpose: Unified Super Admin Data Control Center enabling IT_CELL_ADMIN to search, inspect, and override
 * data across Students, Faculty, Finance, and Communication Groups without switching portals.
 * Inputs: CSRF token and onChanged toast callback.
 * Outputs: Swiss Academic tabbed control center JSX element.
 * Side Effects: Calls /api/admin/data/* endpoints; every mutation is audited server-side.
 */
export default function SuperAdminDataCenter({
  csrf,
  onChanged,
}: {
  csrf: string;
  onChanged: (message: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('student');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [studentData, setStudentData] = useState<StudentSnapshot | null>(null);
  const [facultyRows, setFacultyRows] = useState<FacultyRow[]>([]);
  const [invoiceRows, setInvoiceRows] = useState<InvoiceRow[]>([]);
  const [groupRows, setGroupRows] = useState<CommGroupRow[]>([]);
  const [examRows, setExamRows] = useState<ExamResultRow[]>([]);
  const [libraryRows, setLibraryRows] = useState<LibraryIssueRow[]>([]);
  const [modules, setModules] = useState<RegisteredModule[]>([]);
  const [policyDrafts, setPolicyDrafts] = useState<Record<string, Record<string, number | boolean | string>>>({});
  const [overrideRows, setOverrideRows] = useState<OverrideRequestRow[]>([]);
  const [addMemberLogin, setAddMemberLogin] = useState<Record<string, string>>({});

  async function runSearch(event?: FormEvent, overrideTab?: Tab) {
    if (event) event.preventDefault();
    const active = overrideTab ?? tab;
    setBusy(true);
    setError('');
    try {
      const qs = `?q=${encodeURIComponent(query.trim())}`;
      if (active === 'student') {
        const res = await dataFetch<{ selected: StudentSnapshot | null }>(`/student${qs}`, csrf);
        setStudentData(res?.selected ?? null);
      } else if (active === 'faculty') {
        const res = await dataFetch<{ items?: FacultyRow[] }>(`/faculty${qs}`, csrf);
        setFacultyRows(Array.isArray(res?.items) ? res.items : []);
      } else if (active === 'exams') {
        const res = await dataFetch<{ items?: ExamResultRow[] }>(`/exams${qs}`, csrf);
        setExamRows(Array.isArray(res?.items) ? res.items : []);
      } else if (active === 'finance') {
        const res = await dataFetch<{ items?: InvoiceRow[] }>(`/finance/invoices${qs}`, csrf);
        setInvoiceRows(Array.isArray(res?.items) ? res.items : []);
      } else if (active === 'library') {
        const res = await dataFetch<{ items?: LibraryIssueRow[] }>(`/library${qs}`, csrf);
        setLibraryRows(Array.isArray(res?.items) ? res.items : []);
      } else if (active === 'policies') {
        if (!event && modules.length > 0 && overrideTab === 'policies') return;
        const res = await adminFetch<{ modules?: RegisteredModule[] }>('/control-plane/registry', csrf);
        const list = Array.isArray(res?.modules) ? res.modules : [];
        setModules(list);
        const drafts: Record<string, Record<string, number | boolean | string>> = {};
        for (const m of list) drafts[m.moduleId] = { ...m.values };
        setPolicyDrafts(drafts);
      } else if (active === 'requests') {
        const res = await adminFetch<{ items?: OverrideRequestRow[] }>('/override-requests', csrf);
        setOverrideRows(Array.isArray(res?.items) ? res.items : []);
      } else {
        const res = await dataFetch<{ items?: CommGroupRow[] }>(`/comm/groups${qs}`, csrf);
        setGroupRows(Array.isArray(res?.items) ? res.items : []);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to fetch records.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveModulePolicy(mod: RegisteredModule) {
    const reason = window.prompt(`Reason for updating ${mod.label} policies (required for audit log):`);
    if (!reason?.trim()) return;
    setBusy(true);
    setError('');
    try {
      await adminFetch(`/control-plane/policies/${encodeURIComponent(mod.moduleId)}`, csrf, {
        method: 'PUT',
        body: JSON.stringify({
          values: policyDrafts[mod.moduleId] ?? mod.values,
          reason: reason.trim(),
          expectedUpdatedAt: mod.updatedAt,
        }),
      });
      onChanged(`${mod.label} policies saved & audited.`);
      setModules([]);
      await runSearch(undefined, 'policies');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to save module policies.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExecuteOverride(row: OverrideRequestRow, decision: 'execute' | 'reject') {
    const confirmWord = decision === 'execute' ? window.prompt(`Type "${row.actionKey}" to confirm execution on ${row.targetId}:`) : row.actionKey;
    if (confirmWord !== row.actionKey) return;
    const reason = window.prompt(`Reason to ${decision} request ${row.moduleId}.${row.actionKey} (required for audit log):`);
    if (!reason?.trim()) return;
    setBusy(true);
    setError('');
    try {
      await adminFetch(`/override-requests/${row.id}/execute`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ decision, reason: reason.trim() }),
      });
      onChanged(`Override request ${decision === 'execute' ? 'executed' : 'rejected'} & audited.`);
      await runSearch(undefined, 'requests');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to process override request.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExamTogglePublish(row: ExamResultRow) {
    const reason = window.prompt(`Reason to ${row.isPublished ? 'unpublish' : 'publish'} result for ${row.studentId}:`);
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await dataFetch(`/exams/results/${row.id}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ isPublished: !row.isPublished, reason: reason.trim() }),
      });
      onChanged(`Exam result ${row.isPublished ? 'unpublished' : 'published'} & audited.`);
      await runSearch(undefined, 'exams');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to update exam result.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLibraryAction(issueId: string, action: 'waive' | 'return', code: string) {
    const reason = window.prompt(`Reason for ${action === 'waive' ? 'waiving fine on' : 'force-returning'} ${code}:`);
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await dataFetch(`/library/issues/${issueId}/${action}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      onChanged(`Library issue ${code} updated & audited.`);
      await runSearch(undefined, 'library');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to update library issue.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOverrideAttendance(recordId: string, curAttended: number, curTotal: number) {
    const attendedRaw = window.prompt('New Attended Classes:', String(curAttended));
    if (attendedRaw === null) return;
    const totalRaw = window.prompt('New Total Classes:', String(curTotal));
    if (totalRaw === null) return;
    const reason = window.prompt('Reason for override (required for audit log):');
    if (!reason?.trim()) return;
    setBusy(true);
    setError('');
    try {
      await dataFetch(`/attendance/${recordId}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({
          attendedClasses: Number(attendedRaw),
          totalClasses: Number(totalRaw),
          reason: reason.trim(),
        }),
      });
      onChanged('Attendance overridden & audited.');
      await runSearch(undefined, 'student');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to override attendance.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVoidInvoice(invoiceNo: string) {
    const reason = window.prompt(`Reason for voiding invoice ${invoiceNo} (required for audit log):`);
    if (!reason?.trim()) return;
    setBusy(true);
    setError('');
    try {
      await dataFetch(`/finance/invoices/${encodeURIComponent(invoiceNo)}/void`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      onChanged(`Invoice ${invoiceNo} voided & audited.`);
      await runSearch(undefined, tab);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to void invoice.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGroupMember(groupId: string, action: 'add' | 'remove', loginId: string) {
    if (!loginId.trim()) return;
    setBusy(true);
    setError('');
    try {
      await dataFetch(`/comm/groups/${groupId}/members`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ action, loginId: loginId.trim() }),
      });
      onChanged(`${action === 'add' ? 'Added' : 'Removed'} ${loginId.toUpperCase()}.`);
      setAddMemberLogin((prev) => ({ ...prev, [groupId]: '' }));
      await runSearch(undefined, 'groups');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to update group member.');
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'student', label: 'Student 360°' },
    { id: 'faculty', label: 'Faculty & Duties' },
    { id: 'exams', label: 'Exams' },
    { id: 'finance', label: 'Finance Invoices' },
    { id: 'library', label: 'Library' },
    { id: 'groups', label: 'Comm Groups' },
    { id: 'policies', label: 'Module Policies' },
    { id: 'requests', label: 'Emergency Requests' },
  ];

  return (
    <>
      <PageHeader
        eyebrow="SUPER ADMIN CONTROL"
        title="Data Control Center"
        subtitle="Directly search, inspect, and override records across modules without switching portals. Every change is audited."
      />
      {error && <InlineNotice tone="error">{error}</InlineNotice>}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`btn btn-sm ${tab === t.id ? 'btn-primary' : ''}`}
            onClick={() => {
              setTab(t.id);
              setError('');
              void runSearch(undefined, t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <SectionBlock
        title={tabs.find((t) => t.id === tab)?.label ?? 'Search'}
        caption="IT_CELL_ADMIN only · Zero portal reload · Soft-override & full AuditLog"
      >
        <form onSubmit={(e) => { void runSearch(e); }} style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 240 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              tab === 'student'
                ? 'Student ID, Roll No, or Name (e.g., 150499 or Dev)…'
                : tab === 'faculty'
                  ? 'Faculty Name, Login ID, or Email…'
                  : tab === 'exams'
                    ? 'Student ID, Roll No, or Name for Exam Results…'
                    : tab === 'finance'
                      ? 'Invoice No or Student ID…'
                      : tab === 'library'
                        ? 'Issue Code or Borrower Login ID…'
                        : 'Group Code or Name (e.g., BCA01)…'
            }
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Loading…' : 'Search'}
          </button>
        </form>

        {tab === 'student' && (
          !studentData ? (
            <EmptyState message="Search a student to inspect Profile, Attendance, Fee Invoices, and Gatepasses in one place." />
          ) : (
            <div style={{ display: 'grid', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, padding: 12, border: '1px solid var(--border-grid)', background: 'var(--bg-paper)', fontSize: 13 }}>
                <div><strong>{studentData.profile.fullName}</strong><div className="muted">{studentData.profile.studentId} · Roll {studentData.profile.rollNumber}</div></div>
                <div><strong>Dept / Class</strong><div className="muted">{studentData.profile.departmentCode} · {studentData.profile.classId} (Sem {studentData.profile.semester})</div></div>
                <div><strong>Program</strong><div className="muted">{studentData.profile.program} · {studentData.profile.status}</div></div>
                <div><strong>Contact</strong><div className="muted">{studentData.profile.collegeEmail || '—'}</div></div>
              </div>

              <div>
                <strong style={{ fontSize: 12, textTransform: 'uppercase' }}>Attendance ({studentData.attendance.length})</strong>
                {studentData.attendance.length === 0 ? (
                  <p className="muted" style={{ fontSize: 12 }}>No attendance records yet.</p>
                ) : (
                  <div className="table-wrap" style={{ marginTop: 6 }}>
                    <table className="data-table">
                      <thead><tr><th>Course</th><th>Sem</th><th>Attended / Total</th><th>%</th><th>Override</th></tr></thead>
                      <tbody>
                        {studentData.attendance.map((a) => (
                          <tr key={a._id}>
                            <td><strong>{a.courseCode}</strong> — {a.courseTitle}</td>
                            <td>{a.semester}</td>
                            <td className="tabular-nums">{a.attendedClasses} / {a.totalClasses}</td>
                            <td className="tabular-nums">{a.percent}%</td>
                            <td>
                              <button type="button" className="table-action" onClick={() => void handleOverrideAttendance(a._id, a.attendedClasses, a.totalClasses)}>
                                Edit
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <strong style={{ fontSize: 12, textTransform: 'uppercase' }}>Fee Invoices ({studentData.invoices.length})</strong>
                {studentData.invoices.length === 0 ? (
                  <p className="muted" style={{ fontSize: 12 }}>No invoices issued yet.</p>
                ) : (
                  <div className="table-wrap" style={{ marginTop: 6 }}>
                    <table className="data-table">
                      <thead><tr><th>Invoice</th><th>Title</th><th>Billed</th><th>Paid</th><th>Pending</th><th>Status</th></tr></thead>
                      <tbody>
                        {studentData.invoices.map((inv) => (
                          <tr key={inv.invoiceNo}>
                            <td className="tabular-nums">{inv.invoiceNo}</td>
                            <td>{inv.title}</td>
                            <td className="tabular-nums">₹{inv.billedRupees}</td>
                            <td className="tabular-nums">₹{inv.paidRupees}</td>
                            <td className="tabular-nums">₹{inv.pendingRupees}</td>
                            <td>
                              {inv.voidedAt ? (
                                <StatusBadge tone="bad">VOID</StatusBadge>
                              ) : (
                                <button type="button" className="table-action" style={{ color: '#B83232' }} onClick={() => void handleVoidInvoice(inv.invoiceNo)}>
                                  Void
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )
        )}

        {tab === 'faculty' && (
          facultyRows.length === 0 ? (
            <EmptyState message="Click Search to load faculty accounts & appointed duties." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Faculty</th><th>Login ID</th><th>Role(s)</th><th>Dept</th><th>Appointed Duties</th></tr></thead>
                <tbody>
                  {facultyRows.map((f) => (
                    <tr key={f._id}>
                      <td><strong>{f.displayName}</strong><div className="muted" style={{ fontSize: 11 }}>{f.email}</div></td>
                      <td className="tabular-nums">{f.loginId}</td>
                      <td>{f.roles.join(', ')}</td>
                      <td>{f.departments.join(', ') || 'Unassigned'}</td>
                      <td style={{ fontSize: 12 }}>
                        {f.appointments.length === 0
                          ? <span className="muted">None</span>
                          : f.appointments.map((a) => `${a.title}${a.classId ? ` (${a.classId})` : ''}`).join(' · ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'exams' && (
          examRows.length === 0 ? (
            <EmptyState message="Click Search to inspect Exam Results across the college." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Student</th><th>Class</th><th>Marks</th><th>SGPA</th><th>Status</th><th>Published</th><th>Action</th></tr></thead>
                <tbody>
                  {examRows.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.studentName}</strong><div className="muted tabular-nums" style={{ fontSize: 11 }}>{r.studentId} · {r.rollNumber}</div></td>
                      <td>{r.classId} (S{r.semester})</td>
                      <td className="tabular-nums">{r.totalObtained}/{r.totalMax} ({r.percentage}%)</td>
                      <td className="tabular-nums">{r.sgpa}</td>
                      <td><StatusBadge tone={r.resultStatus === 'PASS' ? 'ok' : r.resultStatus === 'FAIL' ? 'bad' : 'warn'}>{r.resultStatus}</StatusBadge></td>
                      <td>{r.isPublished ? <StatusBadge tone="ok">Published</StatusBadge> : <StatusBadge tone="neutral">Draft</StatusBadge>}</td>
                      <td>
                        <button type="button" className="table-action" disabled={busy} onClick={() => void handleExamTogglePublish(r)}>
                          {r.isPublished ? 'Unpublish' : 'Publish'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'library' && (
          libraryRows.length === 0 ? (
            <EmptyState message="Click Search to inspect Library Book Issues & Fines." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Issue Code</th><th>Borrower</th><th>Status</th><th>Fine</th><th>Fine Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {libraryRows.map((r) => (
                    <tr key={r.id}>
                      <td className="tabular-nums"><strong>{r.issueCode}</strong></td>
                      <td className="tabular-nums">{r.borrowerLoginId}</td>
                      <td><StatusBadge status={r.status} /></td>
                      <td className="tabular-nums">₹{r.fineAmount}</td>
                      <td><StatusBadge tone={r.fineStatus === 'pending' ? 'bad' : 'neutral'}>{r.fineStatus}</StatusBadge></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {r.status === 'issued' && (
                          <button type="button" className="table-action" disabled={busy} onClick={() => void handleLibraryAction(r.id, 'return', r.issueCode)}>
                            Force Return
                          </button>
                        )}
                        {r.fineStatus === 'pending' && (
                          <>
                            {' '}
                            <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleLibraryAction(r.id, 'waive', r.issueCode)}>
                              Waive Fine
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'finance' && (
          invoiceRows.length === 0 ? (
            <EmptyState message="No matching invoices found." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Invoice</th><th>Student</th><th>Title</th><th>Billed</th><th>Pending</th><th>Action</th></tr></thead>
                <tbody>
                  {invoiceRows.map((inv) => (
                    <tr key={inv.invoiceNo}>
                      <td className="tabular-nums">{inv.invoiceNo}</td>
                      <td className="tabular-nums">{inv.studentId}</td>
                      <td>{inv.title}</td>
                      <td className="tabular-nums">₹{inv.billedRupees}</td>
                      <td className="tabular-nums">₹{inv.pendingRupees}</td>
                      <td>
                        {inv.voidedAt ? (
                          <StatusBadge tone="bad">VOID</StatusBadge>
                        ) : (
                          <button type="button" className="table-action" style={{ color: '#B83232' }} onClick={() => void handleVoidInvoice(inv.invoiceNo)}>
                            Void
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'policies' && (
          modules.length === 0 ? (
            <EmptyState message="Click Search to load registered Control Plane module policies." />
          ) : (
            <div style={{ display: 'grid', gap: 14 }}>
              {modules.map((mod) => (
                <div key={mod.moduleId} style={{ border: '1px solid var(--border-grid)', padding: 12, display: 'grid', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <strong>{mod.label}</strong> <span className="muted">({mod.moduleId})</span>
                      {mod.description && <div className="muted" style={{ fontSize: 12 }}>{mod.description}</div>}
                    </div>
                    <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void handleSaveModulePolicy(mod)}>
                      Save Policies
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                    {mod.policies.map((f) => {
                      const val = policyDrafts[mod.moduleId]?.[f.key] ?? f.defaultValue;
                      return (
                        <label key={f.key} style={{ display: 'grid', gap: 4, fontSize: 12 }}>
                          <strong>{f.label}</strong>
                          {f.type === 'boolean' ? (
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) =>
                                setPolicyDrafts((prev) => ({
                                  ...prev,
                                  [mod.moduleId]: { ...(prev[mod.moduleId] ?? mod.values), [f.key]: e.target.checked },
                                }))
                              }
                            />
                          ) : (
                            <input
                              className="input"
                              type={f.type === 'number' ? 'number' : 'text'}
                              min={f.min}
                              max={f.max}
                              maxLength={f.maxLength}
                              value={String(val)}
                              onChange={(e) =>
                                setPolicyDrafts((prev) => ({
                                  ...prev,
                                  [mod.moduleId]: {
                                    ...(prev[mod.moduleId] ?? mod.values),
                                    [f.key]: f.type === 'number' ? Number(e.target.value) : e.target.value,
                                  },
                                }))
                              }
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'requests' && (
          overrideRows.length === 0 ? (
            <EmptyState message="No emergency override requests found." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Module / Action</th><th>Target</th><th>Reason</th><th>Requested By</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {overrideRows.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.moduleId}.{r.actionKey}</strong></td>
                      <td className="tabular-nums">{r.targetId}</td>
                      <td>{r.reason}</td>
                      <td>{r.requestedByName} ({r.requestedByLoginId})</td>
                      <td><StatusBadge tone={r.status === 'executed' ? 'ok' : r.status === 'rejected' ? 'bad' : 'warn'}>{r.status}</StatusBadge></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {r.status === 'pending' && (
                          <>
                            <button type="button" className="table-action" disabled={busy} onClick={() => void handleExecuteOverride(r, 'execute')}>
                              Execute
                            </button>
                            {' '}
                            <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleExecuteOverride(r, 'reject')}>
                              Reject
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'groups' && (
          groupRows.length === 0 ? (
            <EmptyState message="Click Search to inspect all Communication groups (e.g., BCA01)." />
          ) : (
            <div style={{ display: 'grid', gap: 14 }}>
              {groupRows.map((g) => (
                <div key={g._id} style={{ border: '1px solid var(--border-grid)', padding: 12, display: 'grid', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <strong>{g.name}</strong> <span className="muted tabular-nums">({g.groupCode} · {g.departmentCode} · {g.groupType})</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="input"
                        style={{ width: 170 }}
                        placeholder="Login ID to add"
                        value={addMemberLogin[g._id] ?? ''}
                        onChange={(e) => setAddMemberLogin((prev) => ({ ...prev, [g._id]: e.target.value }))}
                      />
                      <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void handleGroupMember(g._id, 'add', addMemberLogin[g._id] ?? '')}>
                        Add
                      </button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {g.members.map((m) => (
                      <span
                        key={m._id}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 8px', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)', fontSize: 12 }}
                      >
                        <strong>{m.displayName}</strong> <span className="muted">({m.loginId})</span>
                        <button
                          type="button"
                          style={{ border: 0, background: 'transparent', color: '#B83232', cursor: 'pointer', fontWeight: 700 }}
                          title={`Remove ${m.displayName}`}
                          onClick={() => void handleGroupMember(g._id, 'remove', m.loginId)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </SectionBlock>
    </>
  );
}
