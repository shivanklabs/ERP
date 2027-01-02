import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { formatShortDate, LibraryField, LibraryHeading, LibraryPill } from './LibrarianDeskViews';
import {
  libraryRequest,
  type ClearanceReport,
  type DepartmentAlertLogItem,
  type LibraryAlertItem,
  type LibraryPolicyData,
} from './libraryApi';

/**
 * Purpose: Trigger a client-side CSV file download for exported library reports.
 * Inputs: filename target file name, csvContent CSV text payload.
 * Outputs: None.
 * Side Effects: Creates a temporary Blob object URL and triggers browser download.
 */
export function downloadCsvFile(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/**
 * Purpose: Render the signed-in user's due-soon, overdue, and waitlist-available library alerts.
 * Inputs: csrf CSRF token, refresh counter, onUnreadChange callback to sync sidebar unread badge.
 * Outputs: Alerts view JSX.
 * Side Effects: Fetches GET /library/my/alerts and calls PATCH /library/my/alerts/:id/read.
 */
export function MyAlertsView({
  csrf,
  refresh,
  onUnreadChange,
}: {
  csrf: string;
  refresh: number;
  onUnreadChange: (count: number) => void;
}) {
  const [items, setItems] = useState<LibraryAlertItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await libraryRequest<{ unreadCount: number; items: LibraryAlertItem[] }>('/library/my/alerts', csrf);
      setItems(result.items);
      setUnreadCount(result.unreadCount);
      onUnreadChange(result.unreadCount);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load library alerts.');
    } finally {
      setLoading(false);
    }
  }, [csrf, onUnreadChange]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Mark an unread alert as read.
   * Inputs: alertId target alert ID.
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /library/my/alerts/:id/read and reloads alerts.
   */
  async function markRead(alertId: string) {
    try {
      await libraryRequest(`/library/my/alerts/${alertId}/read`, csrf, { method: 'PATCH', body: '{}' });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to mark alert read.');
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="REMINDERS & NOTIFICATIONS"
        title={`Library Alerts (${unreadCount} unread)`}
        subtitle="Automatic due-soon, ₹5/day overdue, and waitlisted-book availability notifications."
      />
      {error && <div className="notice-banner warn">{error}</div>}
      <div className="notice-banner">
        <strong>Channel Status:</strong> In-App alerts are delivered live. External <strong>SMS & WhatsApp</strong> delivery remains disabled until an approved provider is configured in Admin communications.
      </div>
      <section className="panel table-panel">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Alert</th>
                <th>Department</th>
                <th>Channel / Delivery</th>
                <th>Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((alert) => (
                <tr key={alert._id} style={!alert.isRead ? { background: '#f7fcfa' } : undefined}>
                  <td>
                    <div className="primary-text">{alert.title}</div>
                    <div className="secondary-text" style={{ whiteSpace: 'normal', maxWidth: 460 }}>
                      {alert.message}
                    </div>
                  </td>
                  <td>{alert.departmentName}</td>
                  <td>
                    <LibraryPill
                      status={`${alert.channel} · ${alert.deliveryStatus}`}
                      tone={alert.deliveryStatus === 'delivered' ? 'active' : 'pending'}
                    />
                  </td>
                  <td>{formatShortDate(alert.createdAt)}</td>
                  <td>
                    {!alert.isRead ? (
                      <button className="btn" onClick={() => void markRead(alert._id)}>
                        Mark read
                      </button>
                    ) : (
                      <span className="secondary-text">Read</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <div className="empty-state">Checking due dates and waitlist alerts…</div>}
          {!loading && !items.length && <div className="empty-state">No library alerts right now.</div>}
        </div>
      </section>
    </>
  );
}

/**
 * Purpose: Render a standardized Clearance Certificate card for either borrower self-service or librarian lookup.
 * Inputs: report ClearanceReport object, title card heading.
 * Outputs: Clearance report JSX.
 * Side Effects: None.
 */
function ClearanceReportCard({ report, title }: { report: ClearanceReport; title: string }) {
  return (
    <section className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-heading">
        <div>
          <div className="panel-title">{title}</div>
          <div className="panel-caption">
            {report.borrower.displayName} · {report.borrower.loginId}
            {report.borrower.studentId ? ` · Student ID ${report.borrower.studentId}` : ''} · Checked {formatShortDate(report.checkedAt)}
          </div>
        </div>
        <LibraryPill status={report.cleared ? 'NO DUES CLEARED' : 'PENDING DUES'} tone={report.cleared ? 'active' : 'pending'} />
      </div>
      <div className="metric-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', marginBottom: 14 }}>
        <article className="metric-card">
          <div className="metric-label">Clearance status</div>
          <div className="metric-number" style={{ fontSize: 19 }}>{report.cleared ? 'Cleared' : 'Blocked'}</div>
        </article>
        <article className="metric-card">
          <div className="metric-label">Active unreturned books</div>
          <div className="metric-number" style={{ fontSize: 19 }}>{report.activeIssuesCount}</div>
        </article>
        <article className="metric-card">
          <div className="metric-label">Pending overdue fine</div>
          <div className="metric-number" style={{ fontSize: 19 }}>₹{report.pendingFinesTotal}</div>
        </article>
      </div>
      {report.blockingItems.length > 0 && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Issue</th>
                <th>Department</th>
                <th>Book</th>
                <th>Due Date</th>
                <th>Fine</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {report.blockingItems.map((item) => (
                <tr key={item.issueCode}>
                  <td>{item.issueCode}</td>
                  <td>{item.departmentName}</td>
                  <td>{item.bookTitle} ({item.accessionCode})</td>
                  <td>{formatShortDate(item.dueAt)}</td>
                  <td>₹{item.fineAmount}</td>
                  <td><LibraryPill status={item.status} tone="pending" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * Purpose: Display the authenticated borrower's college-wide Library No-Dues Clearance certificate.
 * Inputs: csrf CSRF token, refresh counter.
 * Outputs: Clearance JSX view.
 * Side Effects: Calls GET /library/clearance and window.print() when Print is clicked.
 */
export function MyClearanceView({ csrf, refresh }: { csrf: string; refresh: number }) {
  const [report, setReport] = useState<ClearanceReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    libraryRequest<ClearanceReport>('/library/clearance', csrf)
      .then((result) => {
        setReport(result);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to check clearance status.'));
  }, [csrf, refresh]);

  return (
    <>
      <LibraryHeading
        eyebrow="NO-DUES CERTIFICATE"
        title="My Library Clearance"
        subtitle="Verify zero unreturned books and zero pending fines across all department libraries."
        actions={
          <button className="btn" onClick={() => window.print()}>
            Print Clearance
          </button>
        }
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {!report ? (
        <div className="panel empty-state">Checking library clearance…</div>
      ) : (
        <ClearanceReportCard report={report} title="College-Wide Library No-Dues Status" />
      )}
    </>
  );
}

/**
 * Purpose: Provide Faculty Librarians with Department Policy configuration, Student No-Dues lookup, and Alert Outbox logs.
 * Inputs: csrf CSRF token, departmentId scoped department, departmentName label, refresh counter, onChanged toast callback.
 * Outputs: Policy, Clearance & Alert Outbox view JSX.
 * Side Effects: Calls /library/manage/policy, /library/manage/clearance, and /library/manage/alerts.
 */
export function LibrarianPolicyClearanceView({
  csrf,
  departmentId,
  departmentName,
  refresh,
  onChanged,
}: {
  csrf: string;
  departmentId: string;
  departmentName: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [policy, setPolicy] = useState<LibraryPolicyData | null>(null);
  const [studentMax, setStudentMax] = useState('5');
  const [facultyMax, setFacultyMax] = useState('8');
  const [staffMax, setStaffMax] = useState('5');
  const [defaultLoanDays, setDefaultLoanDays] = useState('14');
  const [fineRate, setFineRate] = useState('5');
  const [graceDays, setGraceDays] = useState('0');
  const [holidaysInput, setHolidaysInput] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [lookupId, setLookupId] = useState('');
  const [checkingClearance, setCheckingClearance] = useState(false);
  const [lookupResult, setLookupResult] = useState<{
    departmentClearance: ClearanceReport;
    collegeWideClearance: ClearanceReport;
  } | null>(null);
  const [alertLogs, setAlertLogs] = useState<DepartmentAlertLogItem[]>([]);
  const [providerFlags, setProviderFlags] = useState<{ sms: boolean; whatsapp: boolean }>({ sms: false, whatsapp: false });
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [pol, logs] = await Promise.all([
        libraryRequest<LibraryPolicyData>(`/library/manage/policy?departmentId=${departmentId}`, csrf),
        libraryRequest<{ externalProvidersConfigured?: { sms: boolean; whatsapp: boolean }; items: DepartmentAlertLogItem[] }>(
          `/library/manage/alerts?departmentId=${departmentId}`,
          csrf,
        ),
      ]);
      setPolicy(pol);
      setStudentMax(String(pol.studentMaxIssues));
      setFacultyMax(String(pol.facultyMaxIssues));
      setStaffMax(String(pol.staffMaxIssues));
      setDefaultLoanDays(String(pol.defaultLoanDays));
      setFineRate(String(pol.fineRatePerDay));
      setGraceDays(String(pol.graceDays));
      setHolidaysInput(pol.holidayDates.join(', '));
      setAlertLogs(logs.items);
      if (logs.externalProvidersConfigured) setProviderFlags(logs.externalProvidersConfigured);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load policy and alert logs.');
    }
  }, [csrf, departmentId]);

  /**
   * Purpose: Retry sending a previously failed or unconfigured SMS/WhatsApp alert via webhook.
   * Inputs: alertId target LibraryAlert ID.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/manage/alerts/:id/retry and reloads alert outbox.
   */
  async function retryAlert(alertId: string) {
    try {
      const result = await libraryRequest<{ note: string }>(`/library/manage/alerts/${alertId}/retry`, csrf, {
        method: 'POST',
        body: '{}',
      });
      await load();
      onChanged(result.note);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to retry alert.');
    }
  }

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Save updated role limits, grace days, and holiday exclusions for the department library.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls PUT /library/manage/policy and reloads data.
   */
  async function savePolicy(event: FormEvent) {
    event.preventDefault();
    setSavingPolicy(true);
    try {
      const holidayDates = holidaysInput
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      await libraryRequest('/library/manage/policy', csrf, {
        method: 'PUT',
        body: JSON.stringify({
          departmentId,
          studentMaxIssues: Number(studentMax),
          facultyMaxIssues: Number(facultyMax),
          staffMaxIssues: Number(staffMax),
          defaultLoanDays: Number(defaultLoanDays),
          fineRatePerDay: Number(fineRate),
          graceDays: Number(graceDays),
          holidayDates,
        }),
      });
      await load();
      onChanged('Department library policy updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save library policy.');
    } finally {
      setSavingPolicy(false);
    }
  }

  /**
   * Purpose: Verify a student's or borrower's No-Dues Clearance by Login ID or Student ID.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /library/manage/clearance.
   */
  async function checkClearance(event: FormEvent) {
    event.preventDefault();
    if (!lookupId.trim() || checkingClearance) return;
    setCheckingClearance(true);
    try {
      const result = await libraryRequest<{
        departmentClearance: ClearanceReport;
        collegeWideClearance: ClearanceReport;
      }>(`/library/manage/clearance?departmentId=${departmentId}&identifier=${encodeURIComponent(lookupId.trim())}`, csrf);
      setLookupResult(result);
      setError('');
    } catch (cause) {
      setLookupResult(null);
      setError(cause instanceof Error ? cause.message : 'Unable to verify borrower clearance.');
    } finally {
      setCheckingClearance(false);
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="POLICY · NO-DUES · ALERTS"
        title={`Governance · ${departmentName}`}
        subtitle="Configure role borrow limits & holiday grace days, verify student No-Dues clearance, and inspect alert logs."
      />
      {error && <div className="notice-banner warn">{error}</div>}

      <div className="dashboard-grid" style={{ marginTop: 0, marginBottom: 16 }}>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Department Borrowing & Fine Policy</div>
              <div className="panel-caption">Holidays & grace days are automatically excluded from ₹/day overdue fines</div>
            </div>
          </div>
          {!policy ? (
            <div className="empty-state">Loading policy…</div>
          ) : (
            <form onSubmit={savePolicy}>
              <div className="form-grid">
                <LibraryField label="Student max active books">
                  <input className="input" type="number" min={1} max={15} value={studentMax} onChange={(e) => setStudentMax(e.target.value)} required />
                </LibraryField>
                <LibraryField label="Faculty max active books">
                  <input className="input" type="number" min={1} max={25} value={facultyMax} onChange={(e) => setFacultyMax(e.target.value)} required />
                </LibraryField>
                <LibraryField label="Staff max active books">
                  <input className="input" type="number" min={1} max={15} value={staffMax} onChange={(e) => setStaffMax(e.target.value)} required />
                </LibraryField>
                <LibraryField label="Default loan days (1-30)">
                  <input className="input" type="number" min={1} max={30} value={defaultLoanDays} onChange={(e) => setDefaultLoanDays(e.target.value)} required />
                </LibraryField>
                <LibraryField label="Fine per overdue day (₹)">
                  <input className="input" type="number" min={0} max={100} value={fineRate} onChange={(e) => setFineRate(e.target.value)} required />
                </LibraryField>
                <LibraryField label="Grace days after due date">
                  <input className="input" type="number" min={0} max={7} value={graceDays} onChange={(e) => setGraceDays(e.target.value)} required />
                </LibraryField>
                <LibraryField label="Holiday dates (YYYY-MM-DD, comma separated)" fullWidth>
                  <input
                    className="input"
                    value={holidaysInput}
                    onChange={(e) => setHolidaysInput(e.target.value)}
                    placeholder="2026-12-25, 2027-01-26"
                  />
                </LibraryField>
              </div>
              <div className="modal-actions">
                <button className="btn btn-primary" disabled={savingPolicy}>
                  {savingPolicy ? 'Saving…' : 'Save policy'}
                </button>
              </div>
            </form>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Student / Borrower No-Dues Check</div>
              <div className="panel-caption">Verify clearance before exams or degree sign-off</div>
            </div>
            {lookupResult && (
              <button className="btn" onClick={() => window.print()}>
                Print
              </button>
            )}
          </div>
          <form onSubmit={checkClearance} style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              placeholder="Enter Login ID (e.g. SAURABH101) or Student ID"
              required
            />
            <button className="btn btn-primary" type="submit" disabled={checkingClearance}>
              {checkingClearance ? 'Checking…' : 'Check'}
            </button>
          </form>
          {lookupResult && (
            <>
              <ClearanceReportCard report={lookupResult.departmentClearance} title={`${departmentName} Clearance`} />
              <ClearanceReportCard report={lookupResult.collegeWideClearance} title="College-Wide Clearance" />
            </>
          )}
        </section>
      </div>

      <section className="panel table-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Recent Reminders &amp; Alerts</div>
            <div className="panel-caption">
              SMS Webhook: {providerFlags.sms ? 'Configured' : 'Not configured'} · WhatsApp Webhook: {providerFlags.whatsapp ? 'Configured' : 'Not configured'}
            </div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Recipient</th>
                <th>Type</th>
                <th>Channel</th>
                <th>Delivery Status</th>
                <th>Message</th>
                <th>Date / Action</th>
              </tr>
            </thead>
            <tbody>
              {alertLogs.map((log) => (
                <tr key={log._id}>
                  <td>
                    <div className="primary-text">{log.recipientName}</div>
                    <div className="secondary-text">{log.recipientLoginId}</div>
                  </td>
                  <td>{log.alertType.replaceAll('_', ' ')}</td>
                  <td>{log.channel.toUpperCase()}</td>
                  <td>
                    <LibraryPill
                      status={log.deliveryStatus}
                      tone={log.deliveryStatus === 'delivered' ? 'active' : 'pending'}
                    />
                    {log.errorDetail && <div className="secondary-text">{log.errorDetail}</div>}
                  </td>
                  <td style={{ whiteSpace: 'normal', maxWidth: 360 }}>{log.message}</td>
                  <td>
                    <div>{formatShortDate(log.createdAt)}</div>
                    {log.channel !== 'in_app' && log.deliveryStatus !== 'delivered' && (
                      <button className="btn" style={{ marginTop: 4 }} onClick={() => void retryAlert(log._id)}>
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!alertLogs.length && <div className="empty-state">No alerts sent from this department yet.</div>}
        </div>
      </section>
    </>
  );
}
