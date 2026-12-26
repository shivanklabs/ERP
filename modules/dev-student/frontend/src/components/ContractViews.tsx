import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  formatCurrencyInr,
  formatDateTime,
  formatShortDate,
  studentRequest,
  type FeesResponse,
  type LibraryBookItem,
  type LibraryResponse,
  type PlacementDriveItem,
  type PlacementResponse,
  type ResultsResponse,
} from '../api';
import { FeeDonutChart } from './Charts';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function downloadHtmlFile(filename: string, html: string) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ResultViewMode = 'all' | 'complete' | 'internal' | 'forms';

function readInitialResultView(): ResultViewMode {
  const raw = new URLSearchParams(window.location.search).get('view');
  if (raw === 'complete' || raw === 'internal' || raw === 'forms' || raw === 'all') return raw;
  return 'all';
}

function readInitialResultSemester(): string {
  const raw = new URLSearchParams(window.location.search).get('semester')?.trim();
  if (raw && raw !== 'all' && /^\d+$/.test(raw)) return raw;
  return 'all';
}

export function ResultsView({
  csrf,
  query,
  onSuccess,
  onAuthError,
}: {
  csrf: string;
  query: string;
  onSuccess: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [viewMode, setViewMode] = useState<ResultViewMode>(() => readInitialResultView());
  const [semesterFilter, setSemesterFilter] = useState<string>(() => readInitialResultSemester());
  const [data, setData] = useState<ResultsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [formKind, setFormKind] = useState<'revaluation' | 'rechecking' | 'exam_form'>('revaluation');
  const [reqSemester, setReqSemester] = useState('4');
  const [courseCode, setCourseCode] = useState('');
  const [subjectsText, setSubjectsText] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const syncResultsQuery = useCallback((nextView: ResultViewMode, nextSemester: string) => {
    const params = new URLSearchParams(window.location.search);
    if (nextView === 'all') params.delete('view');
    else params.set('view', nextView);
    if (nextSemester === 'all') params.delete('semester');
    else params.set('semester', nextSemester);
    const qs = params.toString();
    const target = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState({}, '', target);
    }
  }, []);

  const handleViewModeChange = useCallback((nextView: ResultViewMode) => {
    setViewMode(nextView);
    syncResultsQuery(nextView, semesterFilter);
  }, [semesterFilter, syncResultsQuery]);

  const handleSemesterChange = useCallback((nextSemester: string) => {
    setSemesterFilter(nextSemester);
    syncResultsQuery(viewMode, nextSemester);
  }, [syncResultsQuery, viewMode]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const payload = await studentRequest<ResultsResponse>(`/student/results?semester=${encodeURIComponent(semesterFilter)}`, csrf);
      setData(payload);
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Unable to load exam results.');
    } finally {
      setLoading(false);
    }
  }, [csrf, semesterFilter, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitExamRequest(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const subjects = subjectsText
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      await studentRequest('/student/results/requests', csrf, {
        method: 'POST',
        body: JSON.stringify({
          requestType: formKind,
          semester: Number(reqSemester),
          courseCode: formKind === 'exam_form' ? '' : courseCode.trim().toUpperCase(),
          subjects: formKind === 'exam_form' ? subjects : undefined,
          reason,
        }),
      });
      setCourseCode('');
      setSubjectsText('');
      setReason('');
      onSuccess(`${formKind.replace('_', ' ').toUpperCase()} request submitted.`);
      await load();
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Failed to submit examination request.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="panel">Loading examination records, internal marks, and forms…</div>;
  if (error && !data) return <div className="notice-banner warn">{error}</div>;

  const q = query.trim().toLowerCase();
  const filteredResults = (data?.publishedResults ?? []).map((sem) => ({
    ...sem,
    subjects: sem.subjects.filter(
      (s) => !q || s.courseCode.toLowerCase().includes(q) || s.courseTitle.toLowerCase().includes(q) || s.grade.toLowerCase().includes(q),
    ),
  })).filter((sem) => !q || sem.subjects.length > 0);

  const filteredInternal = (data?.internalMarks ?? []).filter(
    (m) => !q || m.courseCode.toLowerCase().includes(q) || m.courseTitle.toLowerCase().includes(q) || `sem ${m.semester}`.includes(q),
  );

  const internalBySemester = Array.from(
    filteredInternal.reduce((map, item) => {
      const list = map.get(item.semester) ?? [];
      list.push(item);
      map.set(item.semester, list);
      return map;
    }, new Map<number, typeof filteredInternal>()),
  ).sort((a, b) => b[0] - a[0]);

  const resultSemSet = new Set(data?.resultSemesters ?? (data?.publishedResults ?? []).map((r) => r.semester));
  const internalSemSet = new Set(data?.internalSemesters ?? (data?.internalMarks ?? []).map((m) => m.semester));
  const formSemesters = Array.from(
    new Set([1, 2, 3, 4, 5, 6, 7, 8, ...(data?.semestersAvailable ?? []), data?.studentMeta.currentSemester ?? 1]),
  ).sort((a, b) => a - b);

  const filteredRequests = (data?.examRequests ?? []).filter(
    (r) =>
      !q ||
      r.requestType.toLowerCase().includes(q) ||
      r.courseCode.toLowerCase().includes(q) ||
      r.subjects.join(',').toLowerCase().includes(q),
  );

  const showCompleteResult = viewMode === 'all' || viewMode === 'complete';
  const showInternalMarks = viewMode === 'all' || viewMode === 'internal';
  const showExamForms = viewMode === 'all' || viewMode === 'forms';

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">OFFICE OF EXAMINATIONS</div>
          <h1 className="page-title">Exam Results &amp; Services</h1>
          <p className="page-subtitle">View published marksheets, semester-wise internal assessments, and examination service requests.</p>
        </div>

        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="result-view-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="result-view-filter"
            className="select-input input"
            value={viewMode}
            onChange={(e) => handleViewModeChange(e.target.value as ResultViewMode)}
          >
            <option value="all">All Examination Records</option>
            <option value="complete">Semester Marksheets</option>
            <option value="internal">Internal Assessment</option>
            <option value="forms">Exam Service Requests</option>
          </select>

          <label htmlFor="sem-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>Semester:</label>
          <select
            id="sem-filter"
            className="select-input input"
            value={semesterFilter}
            onChange={(e) => handleSemesterChange(e.target.value)}
          >
            <option value="all">All Semesters</option>
            {(data?.semestersAvailable ?? []).map((sem) => {
              const hasResult = resultSemSet.has(sem);
              const hasInternal = internalSemSet.has(sem);
              const tag = hasResult && hasInternal
                ? 'Marksheet + Internal'
                : hasResult
                  ? 'Marksheet Published'
                  : hasInternal
                    ? 'Internal Only'
                    : '';
              return (
                <option key={sem} value={String(sem)}>
                  Semester {sem}{tag ? ` (${tag})` : ''}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      {error && <div className="notice-banner warn">{error}</div>}

      {data && (
        <section className="college-banner">
          <div>
            <div className="college-banner-title">{data.collegeLabel}</div>
            <div className="college-banner-sub">
              Official Provisional Statement of Marks · {data.studentMeta.fullName} · Roll No: <strong>{data.studentMeta.rollNumber}</strong> · {data.studentMeta.program}
            </div>
          </div>
          <span className="course-code-badge">Student ID / Login ID: {data.studentMeta.loginId || data.studentMeta.studentId}</span>
        </section>
      )}

      {(showCompleteResult || showInternalMarks) && !data?.available && (
        <div className="notice-banner warn">No examination records have been published for your Student ID / Login ID yet.</div>
      )}

      {data?.available && showCompleteResult && (
        <div className="view-grid">
          {filteredResults.length === 0 ? (
            <section className="panel table-panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Semester Marksheets</div>
                  <div className="panel-caption">
                    {semesterFilter === 'all' ? 'Published end-semester grade reports' : `Semester ${semesterFilter} marksheet status`}
                  </div>
                </div>
                {semesterFilter !== 'all' && (
                  <button className="btn btn-sm" type="button" onClick={() => handleSemesterChange('all')}>Show All Semesters</button>
                )}
              </div>
              <div className="empty-state">
                {semesterFilter === 'all'
                  ? 'No published marksheets match your search.'
                  : `Semester ${semesterFilter} marksheet is not published yet. Switch View to "Internal Assessment" to check internal marks.`}
              </div>
            </section>
          ) : (
            filteredResults.map((sem) => (
              <section key={sem.semester} className="panel table-panel">
                <div className="panel-heading">
                  <div>
                    <div className="panel-title">Semester {sem.semester} Marksheet ({sem.academicYear})</div>
                    <div className="panel-caption">{data.collegeLabel} · Published {formatShortDate(sem.publishedAt)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="course-code-badge">SGPA: {sem.sgpa}</span>
                    <span className="course-code-badge">CGPA: {sem.cgpa}</span>
                    <span className="status-pill">{sem.resultStatus}</span>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Code</th>
                        <th>Subject</th>
                        <th>Credits</th>
                        <th>Internal</th>
                        <th>External</th>
                        <th>Total</th>
                        <th>Grade</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sem.subjects.map((subj) => (
                        <tr key={subj.courseCode}>
                          <td className="primary-text">{subj.courseCode}</td>
                          <td>{subj.courseTitle}</td>
                          <td>{subj.credits}</td>
                          <td>{subj.internalMarks}</td>
                          <td>{subj.externalMarks}</td>
                          <td><strong>{subj.totalMarks}</strong> / {subj.maxMarks}</td>
                          <td><strong>{subj.grade}</strong> ({subj.gradePoints})</td>
                          <td><span className="status-pill">{subj.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))
          )}
        </div>
      )}

      {data?.available && showInternalMarks && (
        <div className="view-grid">
          {internalBySemester.length === 0 ? (
            <section className="panel table-panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Internal Assessment</div>
                  <div className="panel-caption">Breakdown of unit tests, assignments, and attendance marks</div>
                </div>
                {semesterFilter !== 'all' && (
                  <button className="btn btn-sm" type="button" onClick={() => handleSemesterChange('all')}>Show All Semesters</button>
                )}
              </div>
              <div className="empty-state">
                {semesterFilter === 'all'
                  ? 'No internal marks match your filter.'
                  : `No internal assessment marks found for Semester ${semesterFilter}.`}
              </div>
            </section>
          ) : (
            internalBySemester.map(([semNum, items]) => {
              const totalObtained = items.reduce((sum, item) => sum + item.totalInternal, 0);
              const totalMax = items.reduce((sum, item) => sum + item.maxInternal, 0);
              return (
                <section key={`internal-sem-${semNum}`} className="panel table-panel">
                  <div className="panel-heading">
                    <div>
                      <div className="panel-title">Semester {semNum} Internal Assessment</div>
                      <div className="panel-caption">Breakdown of unit tests, assignments, and attendance marks</div>
                    </div>
                    <span className="course-code-badge">
                      Total Internal: {totalObtained} / {totalMax}
                    </span>
                  </div>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Course</th>
                          <th>Test 1</th>
                          <th>Test 2</th>
                          <th>Assignment</th>
                          <th>Attendance</th>
                          <th>Total Internal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((m) => (
                          <tr key={`${semNum}-${m.courseCode}`}>
                            <td><div className="primary-text">{m.courseCode} — {m.courseTitle}</div></td>
                            <td>{m.test1Marks}</td>
                            <td>{m.test2Marks}</td>
                            <td>{m.assignmentMarks}</td>
                            <td>{m.attendanceMarks}</td>
                            <td><strong>{m.totalInternal} / {m.maxInternal}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {showExamForms && (
      <div className="student-split">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Exam Service Requests</div>
              <div className="panel-caption">Apply for paper revaluation, marks rechecking, or exam registration</div>
            </div>
          </div>

          <div className="tab-strip" style={{ marginBottom: 14 }}>
            <button type="button" className={`tab-btn ${formKind === 'revaluation' ? 'active' : ''}`} onClick={() => setFormKind('revaluation')}>Revaluation</button>
            <button type="button" className={`tab-btn ${formKind === 'rechecking' ? 'active' : ''}`} onClick={() => setFormKind('rechecking')}>Rechecking</button>
            <button type="button" className={`tab-btn ${formKind === 'exam_form' ? 'active' : ''}`} onClick={() => setFormKind('exam_form')}>Exam Registration</button>
          </div>

          <form className="view-grid" onSubmit={submitExamRequest}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="ex-sem">Semester</label>
                <select id="ex-sem" className="input select-input" value={reqSemester} onChange={(e) => setReqSemester(e.target.value)} required>
                  {formSemesters.map((sem) => (
                    <option key={sem} value={String(sem)}>Semester {sem}</option>
                  ))}
                </select>
              </div>
              {formKind !== 'exam_form' ? (
                <div className="field">
                  <label htmlFor="ex-code">Subject Code</label>
                  <input id="ex-code" className="input" value={courseCode} onChange={(e) => setCourseCode(e.target.value)} placeholder="e.g. CS402" required />
                </div>
              ) : (
                <div className="field">
                  <label htmlFor="ex-subjs">Exam Subjects (comma-separated)</label>
                  <input id="ex-subjs" className="input" value={subjectsText} onChange={(e) => setSubjectsText(e.target.value)} placeholder="CS501, CS502, CS503, CS504" required />
                </div>
              )}
            </div>
            <div className="field">
              <label htmlFor="ex-reason">
                {formKind === 'exam_form' ? 'Declaration / Exam Center Preference' : 'Reason / Specific Question Paper Notes'}
              </label>
              <textarea
                id="ex-reason"
                className="textarea"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                minLength={5}
                placeholder={formKind === 'exam_form' ? 'Confirm all regular/backlog subjects for semester examination…' : 'Specify reason for revaluation or marks totaling recheck…'}
              />
            </div>
            <div>
              <button className="btn btn-primary" type="submit" disabled={submitting}>
                {submitting ? 'Submitting…' : `Submit ${formKind.replace('_', ' ')}`}
              </button>
            </div>
          </form>
        </section>

        <section className="panel table-panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Request Status &amp; History</div>
              <div className="panel-caption">Track revaluation, rechecking, and exam registration requests</div>
            </div>
          </div>
          {filteredRequests.length === 0 ? (
            <div className="empty-state">No examination forms match your filter.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Sem / Subject</th>
                    <th>Date</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRequests.map((reqItem) => (
                    <tr key={reqItem.id}>
                      <td className="primary-text">{reqItem.requestType.replace('_', ' ').toUpperCase()}</td>
                      <td>Sem {reqItem.semester} · {reqItem.courseCode || reqItem.subjects.join(', ') || 'All'}</td>
                      <td>{formatShortDate(reqItem.createdAt)}</td>
                      <td><span className="status-pill pending">{reqItem.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      )}
    </div>
  );
}

export function FeesView({
  csrf,
  query,
  studentName,
  studentId,
  onSuccess,
  onAuthError,
}: {
  csrf: string;
  query: string;
  studentName: string;
  studentId: string;
  onSuccess: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [data, setData] = useState<FeesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feeViewMode, setFeeViewMode] = useState<'all' | 'invoices' | 'receipts'>('all');
  const [feeSemester, setFeeSemester] = useState<string>('all');

  useEffect(() => {
    let active = true;
    setLoading(true);
    studentRequest<FeesResponse>('/student/fees', csrf)
      .then((payload) => {
        if (active) setData(payload);
      })
      .catch((cause) => {
        if (!active) return;
        onAuthError(cause);
        setError(cause instanceof Error ? cause.message : 'Unable to load fee status.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [csrf, onAuthError]);

  function handleDownloadReceipt(rcpt: FeesResponse['receipts'][number]) {
    const linkedInvoice = data?.invoices.find((inv) => inv.invoiceNo === rcpt.invoiceNo);
    const issuedDateTime = formatDateTime(rcpt.issuedAt);
    const downloadedAt = formatDateTime(new Date().toISOString());

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Fee Receipt - ${escapeHtml(rcpt.receiptNo)}</title>
<style>
  body { font-family: 'Inter', 'Segoe UI', Arial, sans-serif; color: #171717; margin: 32px; background: #F6F5F0; }
  .sheet { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #D9D8D2; border-radius: 2px; padding: 28px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #171717; padding-bottom: 14px; margin-bottom: 18px; }
  h1 { margin: 0; font-size: 20px; color: #171717; }
  .sub { font-size: 12px; color: #52524E; margin-top: 4px; }
  .badge { background: #EBF3EF; color: #1F6B4E; border: 1px solid #C6DDD2; font-weight: 700; padding: 4px 10px; border-radius: 2px; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; }
  th, td { text-align: left; padding: 10px 12px; border: 1px solid #D9D8D2; font-size: 13px; }
  th { background: #F6F5F0; color: #52524E; width: 34%; }
  .total { font-size: 16px; font-weight: 700; color: #1F6B4E; }
  .foot { margin-top: 22px; font-size: 11px; color: #76756F; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <h1>CampusOS Institute of Technology</h1>
        <div class="sub">Accounts &amp; Finance Cell — Official Fee Payment Receipt</div>
      </div>
      <span class="badge">PAID RECEIPT</span>
    </div>
    <table>
      <tr><th>Receipt Number</th><td><strong>${escapeHtml(rcpt.receiptNo)}</strong></td></tr>
      <tr><th>Invoice Number</th><td>${escapeHtml(rcpt.invoiceNo)}${linkedInvoice ? ` (Semester ${linkedInvoice.semester} — ${escapeHtml(linkedInvoice.title)})` : ''}</td></tr>
      <tr><th>Student Name</th><td>${escapeHtml(studentName)}</td></tr>
      <tr><th>Student ID</th><td>${escapeHtml(studentId)}</td></tr>
      <tr><th>Payment Date &amp; Time</th><td>${escapeHtml(issuedDateTime)}</td></tr>
      <tr><th>Payment Mode</th><td>${escapeHtml(rcpt.mode)}</td></tr>
      <tr><th>Amount Paid</th><td class="total">${escapeHtml(formatCurrencyInr(rcpt.amount))} (${escapeHtml(data?.currency ?? 'INR')})</td></tr>
      <tr><th>Remarks</th><td>${escapeHtml(rcpt.remarks || 'Fee payment acknowledged')}</td></tr>
    </table>
    <div class="foot">
      <span>Generated via CampusOS Student Portal — Accounts &amp; Finance Office</span>
      <span>Downloaded: ${escapeHtml(downloadedAt)}</span>
    </div>
  </div>
</body>
</html>`;

    downloadHtmlFile(`Fee-Receipt-${rcpt.receiptNo}.html`, html);
    onSuccess(`Downloaded receipt ${rcpt.receiptNo}.`);
  }

  if (loading) return <div className="panel">Loading fee chart and ledger…</div>;
  if (error) return <div className="notice-banner warn">{error}</div>;

  const q = query.trim().toLowerCase();
  const feeSemestersAvailable = Array.from(new Set((data?.invoices ?? []).map((inv) => inv.semester))).sort((a, b) => b - a);
  const filteredInvoices = (data?.invoices ?? []).filter(
    (inv) =>
      (feeSemester === 'all' || String(inv.semester) === feeSemester) &&
      (!q || inv.invoiceNo.toLowerCase().includes(q) || inv.title.toLowerCase().includes(q) || inv.status.toLowerCase().includes(q)),
  );
  const allowedInvoiceNos = new Set(filteredInvoices.map((inv) => inv.invoiceNo));
  const filteredReceipts = (data?.receipts ?? []).filter(
    (rcpt) =>
      (feeSemester === 'all' || allowedInvoiceNos.has(rcpt.invoiceNo)) &&
      (!q ||
        rcpt.receiptNo.toLowerCase().includes(q) ||
        rcpt.invoiceNo.toLowerCase().includes(q) ||
        rcpt.mode.toLowerCase().includes(q) ||
        rcpt.remarks.toLowerCase().includes(q)),
  );

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ACCOUNTS &amp; FINANCE</div>
          <h1 className="page-title">Fees &amp; Receipts</h1>
          <p className="page-subtitle">Track semester fee invoices, payment status, and downloadable payment receipts.</p>
        </div>
        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="fee-view-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="fee-view-filter"
            className="select-input input"
            value={feeViewMode}
            onChange={(e) => setFeeViewMode(e.target.value as 'all' | 'invoices' | 'receipts')}
          >
            <option value="all">All Fee Records</option>
            <option value="invoices">Fee Invoices</option>
            <option value="receipts">Payment Receipts</option>
          </select>
          <label htmlFor="fee-sem-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>Semester:</label>
          <select
            id="fee-sem-filter"
            className="select-input input"
            value={feeSemester}
            onChange={(e) => setFeeSemester(e.target.value)}
          >
            <option value="all">All Semesters</option>
            {feeSemestersAvailable.map((sem) => (
              <option key={sem} value={String(sem)}>Semester {sem}</option>
            ))}
          </select>
          <button
            className="btn btn-primary"
            type="button"
            disabled
            title="Online payment gateway integration is pending approval"
          >
            Pay Fee Online (Pending Gateway Approval)
          </button>
        </div>
      </div>

      <div className="notice-banner warn">{data?.readOnlyOnlyNotice}</div>

      {!data?.available ? (
        <div className="notice-banner warn">No fee ledger has been published for your student ID yet.</div>
      ) : (
        <>
          <div className="student-split">
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Fee Overview</div>
                  <div className="panel-caption">Comparison of total, paid, and pending fees</div>
                </div>
              </div>
              <FeeDonutChart totalBilled={data.totalBilled} totalPaid={data.totalPaid} totalDue={data.totalDue} />
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Fee Summary</div>
                  <div className="panel-caption">Verified account statement figures (INR)</div>
                </div>
              </div>
              <div className="kv-grid">
                <div className="kv-item"><div className="kv-label">Total Fee</div><div className="kv-value" style={{ fontSize: 18 }}>{formatCurrencyInr(data.totalBilled)}</div></div>
                <div className="kv-item"><div className="kv-label">Submitted Fee</div><div className="kv-value" style={{ fontSize: 18, color: 'var(--status-success)' }}>{formatCurrencyInr(data.totalPaid)}</div></div>
                <div className="kv-item"><div className="kv-label">Pending Due</div><div className="kv-value" style={{ fontSize: 18, color: data.totalDue > 0 ? 'var(--accent-red)' : 'var(--status-success)' }}>{formatCurrencyInr(data.totalDue)}</div></div>
                <div className="kv-item"><div className="kv-label">Payment Mode</div><div className="kv-value">Accounts Counter / Pending Online Gateway</div></div>
              </div>
            </section>
          </div>

          {(feeViewMode === 'all' || feeViewMode === 'invoices') && (
          <section className="panel table-panel">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Fee Invoices</div>
                <div className="panel-caption">Semester-wise tuition and campus fee statements</div>
              </div>
            </div>
            {filteredInvoices.length === 0 ? (
              <div className="empty-state">No invoices match your filter.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Invoice No</th>
                      <th>Description</th>
                      <th>Semester</th>
                      <th>Due Date</th>
                      <th>Billed</th>
                      <th>Submitted</th>
                      <th>Due</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.invoiceNo}>
                        <td className="primary-text">{inv.invoiceNo}</td>
                        <td>{inv.title}</td>
                        <td>Sem {inv.semester}</td>
                        <td>{formatShortDate(inv.dueDate)}</td>
                        <td>{formatCurrencyInr(inv.amount)}</td>
                        <td>{formatCurrencyInr(inv.paidAmount)}</td>
                        <td><strong>{formatCurrencyInr(inv.balanceAmount)}</strong></td>
                        <td><span className={`status-pill ${inv.status === 'DUE' ? 'pending' : ''}`}>{inv.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          )}

          {(feeViewMode === 'all' || feeViewMode === 'receipts') && (
          <section className="panel table-panel">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Payment Receipts</div>
                <div className="panel-caption">Payment date, mode, and downloadable official receipts</div>
              </div>
            </div>
            {filteredReceipts.length === 0 ? (
              <div className="empty-state">No fee receipts match your filter.</div>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Receipt No</th>
                      <th>Invoice</th>
                      <th>Date &amp; Time</th>
                      <th>Payment Mode</th>
                      <th>Amount</th>
                      <th>Remarks</th>
                      <th>Download</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReceipts.map((rcpt) => (
                      <tr key={rcpt.receiptNo}>
                        <td className="primary-text">{rcpt.receiptNo}</td>
                        <td>{rcpt.invoiceNo}</td>
                        <td>{formatDateTime(rcpt.issuedAt)}</td>
                        <td>{rcpt.mode}</td>
                        <td><strong>{formatCurrencyInr(rcpt.amount)}</strong></td>
                        <td>{rcpt.remarks}</td>
                        <td>
                          <button className="btn btn-light" type="button" onClick={() => handleDownloadReceipt(rcpt)}>
                            Download Receipt ↓
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          )}
        </>
      )}
    </div>
  );
}

export function LibraryView({
  csrf,
  query,
  studentName,
  studentId,
  onSuccess,
  onAuthError,
}: {
  csrf: string;
  query: string;
  studentName: string;
  studentId: string;
  onSuccess: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [data, setData] = useState<LibraryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [fineModalBook, setFineModalBook] = useState<LibraryBookItem | null>(null);
  const [libraryStatusFilter, setLibraryStatusFilter] = useState<'all' | 'ISSUED' | 'OVERDUE' | 'RETURNED'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await studentRequest<LibraryResponse>('/student/library', csrf));
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Unable to load library records.');
    } finally {
      setLoading(false);
    }
  }, [csrf, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleReissue(issueId: string) {
    setBusyId(issueId);
    setError('');
    try {
      await studentRequest(`/student/library/reissue/${encodeURIComponent(issueId)}`, csrf, {
        method: 'POST',
      });
      onSuccess('Book reissued online (+14 days extended).');
      await load();
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Could not reissue book.');
    } finally {
      setBusyId('');
    }
  }

  function handleDownloadFineChallan(book: LibraryBookItem) {
    const generatedAt = formatDateTime(new Date().toISOString());
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Library Fine Challan - ${escapeHtml(book.issueId)}</title>
<style>
  body { font-family: 'Inter', 'Segoe UI', Arial, sans-serif; color: #171717; margin: 32px; background: #F6F5F0; }
  .sheet { max-width: 680px; margin: 0 auto; background: #fff; border: 1px solid #D9D8D2; border-radius: 2px; padding: 26px; }
  h1 { margin: 0 0 4px; font-size: 19px; color: #171717; }
  .sub { font-size: 12px; color: #52524E; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 10px 12px; border: 1px solid #D9D8D2; font-size: 13px; }
  th { background: #F6F5F0; width: 36%; }
  .fine { font-size: 16px; font-weight: 700; color: #B83232; }
</style>
</head>
<body>
  <div class="sheet">
    <h1>CampusOS Central Library — Overdue Fine Challan</h1>
    <div class="sub">Present this challan at the Library / Accounts Desk to clear overdue fine and unlock re-issue.</div>
    <table>
      <tr><th>Issue Reference</th><td>${escapeHtml(book.issueId)}</td></tr>
      <tr><th>Student Name &amp; ID</th><td>${escapeHtml(studentName)} (${escapeHtml(studentId)})</td></tr>
      <tr><th>Book Title &amp; ISBN</th><td>${escapeHtml(book.bookTitle)} (ISBN ${escapeHtml(book.isbn)})</td></tr>
      <tr><th>Issued / Due Date</th><td>${escapeHtml(formatShortDate(book.issuedAt))} → ${escapeHtml(formatShortDate(book.dueDate))}</td></tr>
      <tr><th>Overdue Days</th><td>${book.overdueDays} day(s)</td></tr>
      <tr><th>Total Fine Due</th><td class="fine">${escapeHtml(formatCurrencyInr(book.fineAmount))}</td></tr>
      <tr><th>Generated On</th><td>${escapeHtml(generatedAt)}</td></tr>
    </table>
  </div>
</body>
</html>`;
    downloadHtmlFile(`Library-Fine-Challan-${book.issueId}.html`, html);
    onSuccess(`Downloaded fine challan for ${book.issueId}.`);
  }

  if (loading) return <div className="panel">Loading library circulation &amp; fine details…</div>;
  if (error && !data) return <div className="notice-banner warn">{error}</div>;

  const q = query.trim().toLowerCase();
  const filteredBooks = (data?.books ?? []).filter(
    (b) =>
      (libraryStatusFilter === 'all' || b.status === libraryStatusFilter) &&
      (!q ||
        b.bookTitle.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.isbn.toLowerCase().includes(q) ||
        b.status.toLowerCase().includes(q)),
  );
  const firstOverdue = data?.books.find((b) => b.fineAmount > 0) ?? null;

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CENTRAL LIBRARY</div>
          <h1 className="page-title">Library Borrowings</h1>
          <p className="page-subtitle">View issued books, renewal eligibility, and overdue fines ({formatCurrencyInr(data?.finePerDayInr ?? 10)}/day).</p>
        </div>
        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="lib-status-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="lib-status-filter"
            className="select-input input"
            value={libraryStatusFilter}
            onChange={(e) => setLibraryStatusFilter(e.target.value as 'all' | 'ISSUED' | 'OVERDUE' | 'RETURNED')}
          >
            <option value="all">All Books</option>
            <option value="ISSUED">Issued</option>
            <option value="OVERDUE">Overdue</option>
            <option value="RETURNED">Returned</option>
          </select>
          {(data?.totalFineInr ?? 0) > 0 && firstOverdue && (
            <button className="btn btn-primary" type="button" onClick={() => setFineModalBook(firstOverdue)}>
              Pay Fine ({formatCurrencyInr(data?.totalFineInr ?? 0)})
            </button>
          )}
        </div>
      </div>

      {error && <div className="notice-banner warn">{error}</div>}

      <div className="metric-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <article className="metric-card">
          <div className="metric-top"><span className="metric-label">Issued Books</span></div>
          <div className="metric-number">{data?.books.length ?? 0}</div>
          <div className="metric-foot">Active circulation records</div>
        </article>
        <article className="metric-card">
          <div className="metric-top"><span className="metric-label">Overdue Books</span></div>
          <div className="metric-number">{data?.books.filter((b) => b.status === 'OVERDUE').length ?? 0}</div>
          <div className="metric-foot">Missed return deadline</div>
        </article>
        <article className="metric-card">
          <div className="metric-top"><span className="metric-label">Total Accrued Fine</span></div>
          <div className="metric-number" style={{ color: (data?.totalFineInr ?? 0) > 0 ? 'var(--accent-red)' : 'var(--status-success)' }}>
            {formatCurrencyInr(data?.totalFineInr ?? 0)}
          </div>
          <div className="metric-foot">{formatCurrencyInr(data?.finePerDayInr ?? 10)} per missed day</div>
        </article>
      </div>

      <section className="panel table-panel">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Borrowed Books &amp; Renewals</div>
            <div className="panel-caption">Eligible books can be renewed online for 14 days; overdue items require fine clearance</div>
          </div>
        </div>
        {!data?.available || filteredBooks.length === 0 ? (
          <div className="empty-state">No library books match your filter.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Book Title &amp; ISBN</th>
                  <th>Issue Date</th>
                  <th>Due / Re-issue Date</th>
                  <th>Re-issues</th>
                  <th>Status &amp; Fine</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredBooks.map((book) => (
                  <tr key={book.issueId}>
                    <td>
                      <div className="primary-text">{book.bookTitle}</div>
                      <div className="secondary-text">{book.author} · ISBN {book.isbn}</div>
                    </td>
                    <td>{formatShortDate(book.issuedAt)}</td>
                    <td>{formatShortDate(book.dueDate)}</td>
                    <td>{book.reissueCount} / {book.maxReissues}</td>
                    <td>
                      <span className={`status-pill ${book.status === 'OVERDUE' ? 'pending' : ''}`}>{book.status}</span>
                      {book.fineAmount > 0 && (
                        <div className="danger-text" style={{ fontSize: 10, marginTop: 4 }}>
                          {book.overdueDays} day(s) late · Fine {formatCurrencyInr(book.fineAmount)}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        {book.canReissueOnline ? (
                          <button
                            className="btn btn-light"
                            type="button"
                            disabled={busyId === book.issueId}
                            onClick={() => void handleReissue(book.issueId)}
                          >
                            {busyId === book.issueId ? 'Re-issuing…' : 'Re-issue (+14d)'}
                          </button>
                        ) : book.fineAmount > 0 ? (
                          <button className="btn btn-primary" type="button" onClick={() => setFineModalBook(book)}>
                            Pay Fine ({formatCurrencyInr(book.fineAmount)})
                          </button>
                        ) : (
                          <span className="secondary-text">Re-issue limit reached</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {fineModalBook && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="fine-modal-title">
          <div className="modal">
            <div className="modal-head">
              <div>
                <div className="modal-title" id="fine-modal-title">Overdue Fine Details</div>
                <div className="panel-caption">{fineModalBook.bookTitle} · Issue {fineModalBook.issueId}</div>
              </div>
              <button className="close-btn" type="button" aria-label="Close" onClick={() => setFineModalBook(null)}>×</button>
            </div>
            <div className="notice-banner warn">
              Online fine payment is disabled until the Finance / Library payment gateway is approved. Download the fine challan to settle at the Library / Accounts Counter.
            </div>
            <div className="kv-grid">
              <div className="kv-item"><div className="kv-label">Due Date Missed</div><div className="kv-value">{formatShortDate(fineModalBook.dueDate)}</div></div>
              <div className="kv-item"><div className="kv-label">Overdue Days</div><div className="kv-value">{fineModalBook.overdueDays} day(s)</div></div>
              <div className="kv-item"><div className="kv-label">Fine Amount</div><div className="kv-value danger-text">{formatCurrencyInr(fineModalBook.fineAmount)}</div></div>
              <div className="kv-item"><div className="kv-label">Re-issue Status</div><div className="kv-value">Blocked until fine cleared</div></div>
            </div>
            <div className="modal-actions">
              <button className="btn" type="button" onClick={() => handleDownloadFineChallan(fineModalBook)}>
                Download Fine Challan ↓
              </button>
              <button className="btn btn-primary" type="button" disabled title="Payment gateway integration is pending approval">
                Pay Fine Online (Pending Gateway Approval)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function PlacementView({
  csrf,
  query,
  onSuccess,
  onAuthError,
}: {
  csrf: string;
  query: string;
  onSuccess: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [data, setData] = useState<PlacementResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedDrive, setSelectedDrive] = useState<PlacementDriveItem | null>(null);
  const [resumeUrl, setResumeUrl] = useState('');
  const [skills, setSkills] = useState('');
  const [coverNote, setCoverNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [placementFilter, setPlacementFilter] = useState<'all' | 'applied' | 'open'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await studentRequest<PlacementResponse>('/student/placement', csrf));
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Unable to load placement drives.');
    } finally {
      setLoading(false);
    }
  }, [csrf, onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  function openForm(drive: PlacementDriveItem) {
    setSelectedDrive(drive);
    setResumeUrl(drive.application?.resumeUrl || '');
    setSkills(drive.application?.skills || '');
    setCoverNote(drive.application?.coverNote || '');
  }

  async function submitApplication(event: FormEvent) {
    event.preventDefault();
    if (!selectedDrive) return;
    setSubmitting(true);
    setError('');
    try {
      await studentRequest(`/student/placement/${selectedDrive.id}/apply`, csrf, {
        method: 'POST',
        body: JSON.stringify({ resumeUrl, skills, coverNote }),
      });
      setSelectedDrive(null);
      onSuccess(`Placement application submitted for ${selectedDrive.companyName}.`);
      await load();
    } catch (cause) {
      onAuthError(cause);
      setError(cause instanceof Error ? cause.message : 'Could not submit placement form.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div className="panel">Loading upcoming placement drives…</div>;
  if (error && !data) return <div className="notice-banner warn">{error}</div>;

  const q = query.trim().toLowerCase();
  const filteredDrives = (data?.drives ?? []).filter(
    (d) =>
      (placementFilter === 'all' || (placementFilter === 'applied' ? Boolean(d.application) : !d.application)) &&
      (!q ||
        d.companyName.toLowerCase().includes(q) ||
        d.role.toLowerCase().includes(q) ||
        d.location.toLowerCase().includes(q) ||
        d.eligibleBranches.join(' ').toLowerCase().includes(q)),
  );

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">TRAINING &amp; PLACEMENT CELL</div>
          <h1 className="page-title">Campus Placements</h1>
          <p className="page-subtitle">Browse upcoming companies, open external apply links, and submit campus placement forms.</p>
        </div>
        <div className="heading-actions" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="placement-view-filter" style={{ fontSize: 11, color: '#65758a', fontWeight: 600 }}>View:</label>
          <select
            id="placement-view-filter"
            className="select-input input"
            value={placementFilter}
            onChange={(e) => setPlacementFilter(e.target.value as 'all' | 'applied' | 'open')}
          >
            <option value="all">All Drives</option>
            <option value="open">Open Drives</option>
            <option value="applied">My Applications</option>
          </select>
        </div>
      </div>

      {error && <div className="notice-banner warn">{error}</div>}

      {filteredDrives.length === 0 ? (
        <div className="panel empty-state">No placement drives match your filter.</div>
      ) : (
        <div className="course-cards">
          {filteredDrives.map((drive) => (
            <article key={drive.id} className="course-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span className="course-code-badge">{drive.ctc}</span>
                {drive.application ? (
                  <span className="status-pill">{drive.application.status}</span>
                ) : (
                  <span className="status-pill pending">Open</span>
                )}
              </div>
              <div>
                <div className="panel-title">{drive.companyName}</div>
                <div className="primary-text" style={{ fontSize: 12, marginTop: 2 }}>{drive.role} · {drive.location}</div>
                <div className="panel-caption" style={{ marginTop: 5 }}>{drive.description}</div>
              </div>
              <div className="kv-grid">
                <div className="kv-item"><div className="kv-label">Drive Date</div><div className="kv-value">{formatShortDate(drive.driveDate)}</div></div>
                <div className="kv-item"><div className="kv-label">Apply Deadline</div><div className="kv-value">{formatShortDate(drive.deadline)}</div></div>
                <div className="kv-item"><div className="kv-label">Min CGPA</div><div className="kv-value">{drive.minCgpa}</div></div>
                <div className="kv-item"><div className="kv-label">Branches</div><div className="kv-value">{drive.eligibleBranches.join(', ')}</div></div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-primary" type="button" onClick={() => openForm(drive)}>
                  {drive.application ? 'Update Campus Form' : 'Fill Application Form'}
                </button>
                <a className="btn" style={{ display: 'inline-flex', alignItems: 'center' }} href={drive.applyLink} target="_blank" rel="noreferrer">
                  External Apply Link ↗
                </a>
              </div>
            </article>
          ))}
        </div>
      )}

      {selectedDrive && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="placement-modal-title">
          <div className="modal">
            <div className="modal-head">
              <div>
                <div className="modal-title" id="placement-modal-title">{selectedDrive.companyName}</div>
                <div className="panel-caption">{selectedDrive.role} · {selectedDrive.ctc}</div>
              </div>
              <button className="close-btn" type="button" aria-label="Close" onClick={() => setSelectedDrive(null)}>×</button>
            </div>
            <form className="view-grid" onSubmit={submitApplication}>
              <div className="field">
                <label htmlFor="pl-resume">Resume / Portfolio Link (https://)</label>
                <input id="pl-resume" className="input" type="url" value={resumeUrl} onChange={(e) => setResumeUrl(e.target.value)} required placeholder="https://example.test/my-resume" />
              </div>
              <div className="field">
                <label htmlFor="pl-skills">Key Technical Skills</label>
                <input id="pl-skills" className="input" value={skills} onChange={(e) => setSkills(e.target.value)} required placeholder="React, TypeScript, Node.js, MongoDB" />
              </div>
              <div className="field">
                <label htmlFor="pl-note">Cover Note / Project Highlights (optional)</label>
                <textarea id="pl-note" className="textarea" value={coverNote} onChange={(e) => setCoverNote(e.target.value)} maxLength={800} />
              </div>
              <div className="modal-actions">
                <button className="btn" type="button" onClick={() => setSelectedDrive(null)}>Cancel</button>
                <button className="btn btn-primary" type="submit" disabled={submitting}>
                  {submitting ? 'Submitting…' : 'Submit Application'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
