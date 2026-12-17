import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { SwissIcon } from '../../../../../shared/components/src';
import {
  escapeHtml,
  examRequest,
  formatShortDate,
  openPrintablePdfSheet,
  type ExamAnalyticsData,
  type ExamContextData,
  type ExaminationItem,
  type ExamMarkItem,
  type ExamNotificationItem,
  type ExamRegistrationItem,
  type ExamResultItem,
  type ExamSubjectItem,
  type RevaluationItem,
} from '../examApi';

function previewGrade(total: number, maxTotal: number, passingPct: number, isAbsent: boolean) {
  if (isAbsent) return { pct: 0, grade: 'AB' };
  const pct = maxTotal > 0 ? Math.round((total / maxTotal) * 10000) / 100 : 0;
  if (pct < passingPct) return { pct, grade: 'F' };
  if (pct >= 90) return { pct, grade: 'O' };
  if (pct >= 80) return { pct, grade: 'A+' };
  if (pct >= 70) return { pct, grade: 'A' };
  if (pct >= 60) return { pct, grade: 'B+' };
  if (pct >= 50) return { pct, grade: 'B' };
  return { pct, grade: 'C' };
}

type DraftMarkRow = {
  studentId: string;
  rollNumber: string;
  studentName: string;
  internalMarks: number;
  externalMarks: number;
  practicalMarks: number;
  isAbsent: boolean;
  marksheetFileName: string;
  approvalStatus: string;
  hodRemarks: string;
};

export function MarksManagementView({
  csrf,
  context,
  onToast,
  onAuthError,
}: {
  csrf: string;
  context: ExamContextData;
  onToast: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const isAdmin = context.capabilities.isExamAdmin;
  const isHod = context.capabilities.isHod;
  const isFaculty = context.capabilities.isFaculty;

  const [exams, setExams] = useState<ExaminationItem[]>([]);
  const [subjects, setSubjects] = useState<ExamSubjectItem[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [draftRows, setDraftRows] = useState<DraftMarkRow[]>([]);
  const [marksheetFileName, setMarksheetFileName] = useState('');
  const [hodRemarks, setHodRemarks] = useState('');
  const [loading, setLoading] = useState(true);

  const loadMeta = useCallback(async () => {
    try {
      const [examRows, subjectRows] = await Promise.all([
        examRequest<ExaminationItem[]>('/exam/examinations', csrf),
        examRequest<ExamSubjectItem[]>('/exam/subjects', csrf),
      ]);
      setExams(examRows);
      setSubjects(subjectRows);
      setSelectedExamId((prev) => prev || examRows[0]?._id || '');
      setSelectedSubjectId((prev) => prev || subjectRows[0]?._id || '');
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load exams or subjects.');
    }
  }, [csrf, onAuthError, onToast]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const activeSubject = useMemo(
    () => subjects.find((s) => s._id === selectedSubjectId) ?? null,
    [subjects, selectedSubjectId],
  );

  const loadMarksWorkspace = useCallback(async () => {
    if (!selectedExamId || !selectedSubjectId) {
      setDraftRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [marks, regs] = await Promise.all([
        examRequest<ExamMarkItem[]>(`/exam/marks?examinationId=${selectedExamId}&subjectId=${selectedSubjectId}`, csrf),
        examRequest<ExamRegistrationItem[]>(`/exam/registrations?examinationId=${selectedExamId}`, csrf),
      ]);
      const markByStudent = new Map(marks.map((m) => [m.studentId, m]));
      const merged: DraftMarkRow[] = regs
        .filter((r) => r.registrationStatus === 'REGISTERED')
        .map((r) => {
          const existing = markByStudent.get(r.studentId);
          return {
            studentId: r.studentId,
            rollNumber: r.rollNumber,
            studentName: r.studentName,
            internalMarks: existing?.internalMarks ?? 0,
            externalMarks: existing?.externalMarks ?? 0,
            practicalMarks: existing?.practicalMarks ?? 0,
            isAbsent: existing?.isAbsent ?? false,
            marksheetFileName: existing?.marksheetFileName ?? '',
            approvalStatus: existing?.approvalStatus ?? 'DRAFT',
            hodRemarks: existing?.hodRemarks ?? '',
          };
        });
      setDraftRows(merged);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load marks for this subject.');
    } finally {
      setLoading(false);
    }
  }, [csrf, selectedExamId, selectedSubjectId, onAuthError, onToast]);

  useEffect(() => {
    void loadMarksWorkspace();
  }, [loadMarksWorkspace]);

  function updateRow(studentId: string, patch: Partial<DraftMarkRow>) {
    setDraftRows((prev) => prev.map((r) => (r.studentId === studentId ? { ...r, ...patch } : r)));
  }

  async function saveMarks(submitForApproval: boolean) {
    if (!selectedExamId || !selectedSubjectId || draftRows.length === 0) return;
    try {
      const res = await examRequest<{ savedCount: number; submitted: boolean }>('/exam/marks/batch', csrf, {
        method: 'POST',
        body: JSON.stringify({
          examinationId: selectedExamId,
          subjectId: selectedSubjectId,
          submitForApproval,
          entries: draftRows.map((r) => ({
            studentId: r.studentId,
            internalMarks: r.internalMarks,
            externalMarks: r.externalMarks,
            practicalMarks: r.practicalMarks,
            isAbsent: r.isAbsent,
            marksheetFileName: marksheetFileName || r.marksheetFileName,
          })),
        }),
      });
      onToast(res.submitted ? `Submitted ${res.savedCount} mark(s) for HOD approval.` : `Saved ${res.savedCount} draft mark(s).`);
      await loadMarksWorkspace();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to save marks.');
    }
  }

  async function submitHodDecision(decision: 'APPROVE' | 'RETURN') {
    if (!selectedExamId || !selectedSubjectId) return;
    try {
      const res = await examRequest<{ updatedCount: number }>('/exam/marks/hod-review', csrf, {
        method: 'POST',
        body: JSON.stringify({
          examinationId: selectedExamId,
          subjectId: selectedSubjectId,
          decision,
          hodRemarks,
        }),
      });
      onToast(`${decision === 'APPROVE' ? 'Approved' : 'Returned'} ${res.updatedCount} mark record(s).`);
      setHodRemarks('');
      await loadMarksWorkspace();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'HOD review action failed.');
    }
  }

  const maxInt = activeSubject?.maxInternalMarks ?? 30;
  const maxExt = activeSubject?.maxExternalMarks ?? 70;
  const maxPrac = activeSubject?.maxPracticalMarks ?? 0;
  const maxTotal = maxInt + maxExt + maxPrac;
  const passingPct = activeSubject?.passingPercentage ?? 40;
  const canEditMarks = isAdmin || isFaculty;

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE F — MARKS MANAGEMENT &amp; HOD APPROVAL</div>
          <h1 className="page-title">Marks Entry &amp; Approval Workflow</h1>
          <p className="page-subtitle">Enter internal, external, and practical marks with automatic grade calculation and HOD verification.</p>
        </div>
        <div className="heading-actions">
          {canEditMarks && draftRows.length > 0 && (
            <>
              <button type="button" className="btn" onClick={() => saveMarks(false)}>
                Save Draft
              </button>
              <button type="button" className="btn btn-primary" onClick={() => saveMarks(true)}>
                Submit to HOD
              </button>
            </>
          )}
        </div>
      </div>

      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select className="input select-input" value={selectedExamId} onChange={(e) => setSelectedExamId(e.target.value)}>
              <option value="">Select Examination</option>
              {exams.map((ex) => (
                <option key={ex._id} value={ex._id}>{ex.examCode} — {ex.title}</option>
              ))}
            </select>
            <select className="input select-input" value={selectedSubjectId} onChange={(e) => setSelectedSubjectId(e.target.value)}>
              <option value="">Select Subject</option>
              {subjects.map((s) => (
                <option key={s._id} value={s._id}>{s.subjectCode} — {s.title}</option>
              ))}
            </select>
            {canEditMarks && (
              <label className="btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span>{marksheetFileName ? `Sheet: ${marksheetFileName}` : 'Attach Marksheet CSV/PDF'}</span>
                <input
                  type="file"
                  accept=".csv,.pdf,.xlsx,.xls"
                  style={{ display: 'none' }}
                  onChange={(e) => setMarksheetFileName(e.target.files?.[0]?.name ?? '')}
                />
              </label>
            )}
          </div>
          {activeSubject && (
            <div className="toolbar-right">
              <span className="exam-badge">Max: Int {maxInt} · Ext {maxExt} · Prac {maxPrac} (Total {maxTotal})</span>
            </div>
          )}
        </div>

        {(isHod || isAdmin) && draftRows.length > 0 && (
          <div className="notice-banner" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <strong>HOD Review Controls:</strong> Verify submitted marks before approving for result generation.
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                className="input"
                style={{ width: 220, height: 32 }}
                placeholder="HOD review remarks (optional)"
                value={hodRemarks}
                onChange={(e) => setHodRemarks(e.target.value)}
              />
              <button type="button" className="btn" style={{ height: 32, color: 'var(--accent-red)' }} onClick={() => submitHodDecision('RETURN')}>
                Return to Faculty
              </button>
              <button type="button" className="btn btn-primary" style={{ height: 32 }} onClick={() => submitHodDecision('APPROVE')}>
                Approve Marks
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="empty-state">Loading marks sheet…</div>
        ) : draftRows.length === 0 ? (
          <div className="empty-state">No registered students or assigned marks found for this examination &amp; subject.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Student</th>
                  <th>Internal (/{maxInt})</th>
                  <th>External (/{maxExt})</th>
                  {maxPrac > 0 && <th>Practical (/{maxPrac})</th>}
                  <th>Absent</th>
                  <th>Total (/{maxTotal})</th>
                  <th>% &amp; Grade</th>
                  <th>Workflow Status</th>
                </tr>
              </thead>
              <tbody>
                {draftRows.map((row) => {
                  const total = row.isAbsent ? 0 : row.internalMarks + row.externalMarks + row.practicalMarks;
                  const calc = previewGrade(total, maxTotal, passingPct, row.isAbsent);
                  const locked = !isAdmin && !['DRAFT', 'RETURNED'].includes(row.approvalStatus);

                  return (
                    <tr key={row.studentId}>
                      <td className="primary-text">{row.rollNumber}</td>
                      <td>
                        <div className="primary-text">{row.studentName}</div>
                        {row.hodRemarks && <div className="secondary-text">HOD: {row.hodRemarks}</div>}
                      </td>
                      <td>
                        <input
                          type="number"
                          className="exam-mark-input"
                          min={0}
                          max={maxInt}
                          disabled={!canEditMarks || locked || row.isAbsent}
                          value={row.internalMarks}
                          onChange={(e) => updateRow(row.studentId, { internalMarks: Math.min(maxInt, Math.max(0, Number(e.target.value))) })}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="exam-mark-input"
                          min={0}
                          max={maxExt}
                          disabled={!canEditMarks || locked || row.isAbsent}
                          value={row.externalMarks}
                          onChange={(e) => updateRow(row.studentId, { externalMarks: Math.min(maxExt, Math.max(0, Number(e.target.value))) })}
                        />
                      </td>
                      {maxPrac > 0 && (
                        <td>
                          <input
                            type="number"
                            className="exam-mark-input"
                            min={0}
                            max={maxPrac}
                            disabled={!canEditMarks || locked || row.isAbsent}
                            value={row.practicalMarks}
                            onChange={(e) => updateRow(row.studentId, { practicalMarks: Math.min(maxPrac, Math.max(0, Number(e.target.value))) })}
                          />
                        </td>
                      )}
                      <td>
                        <input
                          type="checkbox"
                          disabled={!canEditMarks || locked}
                          checked={row.isAbsent}
                          onChange={(e) => updateRow(row.studentId, { isAbsent: e.target.checked })}
                        />
                      </td>
                      <td className="primary-text">{total}</td>
                      <td>
                        <span className={`exam-badge ${calc.grade === 'F' || calc.grade === 'AB' ? 'danger' : 'success'}`}>
                          {calc.pct}% · {calc.grade}
                        </span>
                      </td>
                      <td><span className="exam-badge">{row.approvalStatus}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function ResultsView({
  csrf,
  context,
  onToast,
  onAuthError,
}: {
  csrf: string;
  context: ExamContextData;
  onToast: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const isAdmin = context.capabilities.isExamAdmin;
  const [exams, setExams] = useState<ExaminationItem[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<ExamResultItem[]>([]);
  const [activeResult, setActiveResult] = useState<ExamResultItem | null>(null);

  const loadResults = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (selectedExamId) params.set('examinationId', selectedExamId);
      if (search.trim()) params.set('q', search.trim());

      const [examRows, resultRows] = await Promise.all([
        examRequest<ExaminationItem[]>('/exam/examinations', csrf),
        examRequest<ExamResultItem[]>(`/exam/results?${params.toString()}`, csrf),
      ]);
      setExams(examRows);
      setResults(resultRows);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load examination results.');
    }
  }, [csrf, selectedExamId, search, onAuthError, onToast]);

  useEffect(() => {
    void loadResults();
  }, [loadResults]);

  async function computeAndPublish(publishImmediately: boolean) {
    if (!selectedExamId) return;
    try {
      const res = await examRequest<{ computedCount: number; published: boolean }>('/exam/results/compute', csrf, {
        method: 'POST',
        body: JSON.stringify({ examinationId: selectedExamId, publishImmediately }),
      });
      onToast(
        res.published
          ? `Computed and published ${res.computedCount} student result(s).`
          : `Computed ${res.computedCount} draft result(s).`,
      );
      await loadResults();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to compute results.');
    }
  }

  async function publishOnly() {
    if (!selectedExamId) return;
    try {
      const res = await examRequest<{ publishedCount: number }>(`/exam/results/${selectedExamId}/publish`, csrf, {
        method: 'POST',
      });
      onToast(`Published ${res.publishedCount} result(s) to students.`);
      await loadResults();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to publish results.');
    }
  }

  function printMarksheetPdf(res: ExamResultItem) {
    const subjectsHtml = res.subjectResults
      .map(
        (s) => `<tr>
          <td>${escapeHtml(s.subjectCode)}</td>
          <td>${escapeHtml(s.subjectTitle)}</td>
          <td>${escapeHtml(s.credits)}</td>
          <td>${escapeHtml(s.internalMarks)}</td>
          <td>${escapeHtml(s.externalMarks + s.practicalMarks)}</td>
          <td>${escapeHtml(s.totalMarks)} / ${escapeHtml(s.maxMarks)}</td>
          <td>${escapeHtml(s.grade)}</td>
          <td>${escapeHtml(s.status)}</td>
        </tr>`,
      )
      .join('');

    openPrintablePdfSheet(
      `Marksheet — ${res.rollNumber}`,
      `<div class="header">
        <div>
          <div class="college">CampusOS College ERP — Statement of Marks</div>
          <div class="sub">${escapeHtml(res.examTitle)} (${escapeHtml(res.examCode)}) · AY ${escapeHtml(res.academicYear)}</div>
        </div>
        <div class="badge">${escapeHtml(res.resultStatus)}</div>
      </div>
      <div class="meta-grid">
        <div><div class="meta-label">Student Name</div><div class="meta-value">${escapeHtml(res.studentName)}</div></div>
        <div><div class="meta-label">Roll Number</div><div class="meta-value">${escapeHtml(res.rollNumber)}</div></div>
        <div><div class="meta-label">Department</div><div class="meta-value">${escapeHtml(res.departmentName)}</div></div>
        <div><div class="meta-label">Semester &amp; Class</div><div class="meta-value">Sem ${escapeHtml(res.semester)} · ${escapeHtml(res.classId)}</div></div>
        <div><div class="meta-label">Total &amp; %</div><div class="meta-value">${escapeHtml(res.totalObtained)} / ${escapeHtml(res.totalMax)} (${escapeHtml(res.percentage)}%)</div></div>
        <div><div class="meta-label">SGPA / CGPA</div><div class="meta-value">${escapeHtml(res.sgpa)} / ${escapeHtml(res.cgpa)}</div></div>
      </div>
      <table>
        <thead><tr><th>Code</th><th>Subject</th><th>Credits</th><th>Internal</th><th>Ext/Prac</th><th>Total</th><th>Grade</th><th>Status</th></tr></thead>
        <tbody>${subjectsHtml}</tbody>
      </table>
      <div class="footer">
        <span>Published: ${escapeHtml(formatShortDate(res.publishedAt))}</span>
        <span>Controller of Examinations (Verified Digital Marksheet)</span>
      </div>`,
    );
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE G — RESULT MANAGEMENT</div>
          <h1 className="page-title">Examination Results &amp; Marksheets</h1>
          <p className="page-subtitle">Semester-wise results, SGPA/CGPA calculations, result history, and PDF marksheet downloads.</p>
        </div>
        {isAdmin && (
          <div className="heading-actions">
            <button type="button" className="btn" onClick={() => computeAndPublish(false)} disabled={!selectedExamId}>
              Compute Results
            </button>
            <button type="button" className="btn btn-primary" onClick={publishOnly} disabled={!selectedExamId}>
              Publish Results
            </button>
          </div>
        )}
      </div>

      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select className="input select-input" value={selectedExamId} onChange={(e) => setSelectedExamId(e.target.value)}>
              <option value="">All Examinations</option>
              {exams.map((ex) => (
                <option key={ex._id} value={ex._id}>{ex.examCode} — {ex.title}</option>
              ))}
            </select>
            <input
              className="input search-input"
              placeholder="Search roll number or student name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {results.length === 0 ? (
          <div className="empty-state">No results computed or published for the selected filters.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Student</th>
                  <th>Exam</th>
                  <th>Semester</th>
                  <th>Total</th>
                  <th>Percentage</th>
                  <th>SGPA / CGPA</th>
                  <th>Status</th>
                  <th>Published</th>
                  <th>Marksheet</th>
                </tr>
              </thead>
              <tbody>
                {results.map((res) => (
                  <tr key={res._id}>
                    <td className="primary-text">{res.rollNumber}</td>
                    <td>
                      <div className="primary-text">{res.studentName}</div>
                      <div className="secondary-text">{res.departmentCode} · {res.classId}</div>
                    </td>
                    <td>{res.examCode}</td>
                    <td>Sem {res.semester} ({res.academicYear})</td>
                    <td>{res.totalObtained} / {res.totalMax}</td>
                    <td className="primary-text">{res.percentage}%</td>
                    <td>{res.sgpa.toFixed(2)} / {res.cgpa.toFixed(2)}</td>
                    <td>
                      <span className={`exam-badge ${res.resultStatus === 'PASS' ? 'success' : res.resultStatus === 'WITHHELD' ? 'warn' : 'danger'}`}>
                        {res.resultStatus}
                      </span>
                    </td>
                    <td>{res.isPublished ? formatShortDate(res.publishedAt) : 'Draft'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="btn" style={{ height: 28 }} onClick={() => setActiveResult(res)}>
                          Subjects
                        </button>
                        <button type="button" className="btn btn-light" style={{ height: 28 }} onClick={() => printMarksheetPdf(res)}>
                          PDF Marksheet
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {activeResult && (
        <div className="modal-backdrop">
          <div className="modal" style={{ width: 'min(740px, 100%)' }}>
            <div className="modal-head">
              <div className="modal-title">Subject-wise Marks — {activeResult.studentName} ({activeResult.rollNumber})</div>
              <button type="button" className="close-btn" onClick={() => setActiveResult(null)}>✕</button>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Subject</th>
                    <th>Internal</th>
                    <th>External</th>
                    <th>Practical</th>
                    <th>Total</th>
                    <th>Grade</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {activeResult.subjectResults.map((s) => (
                    <tr key={s.subjectCode}>
                      <td className="primary-text">{s.subjectCode}</td>
                      <td>{s.subjectTitle}</td>
                      <td>{s.internalMarks}</td>
                      <td>{s.externalMarks}</td>
                      <td>{s.practicalMarks}</td>
                      <td className="primary-text">{s.totalMarks} / {s.maxMarks}</td>
                      <td>{s.grade}</td>
                      <td><span className={`exam-badge ${s.status === 'PASS' ? 'success' : 'danger'}`}>{s.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setActiveResult(null)}>Close</button>
              <button type="button" className="btn btn-primary" onClick={() => printMarksheetPdf(activeResult)}>
                Download PDF Marksheet
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function RevaluationView({
  csrf,
  context,
  onToast,
  onAuthError,
}: {
  csrf: string;
  context: ExamContextData;
  onToast: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const isAdmin = context.capabilities.isExamAdmin;
  const isStudent = context.capabilities.isStudent;

  const [requests, setRequests] = useState<RevaluationItem[]>([]);
  const [results, setResults] = useState<ExamResultItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');

  const [showApplyModal, setShowApplyModal] = useState(false);
  const [applyForm, setApplyForm] = useState({
    resultId: '',
    subjectId: '',
    requestType: 'REVALUATION' as 'RECHECKING' | 'REVALUATION',
    reason: '',
  });

  const [reviewTarget, setReviewTarget] = useState<RevaluationItem | null>(null);
  const [reviewForm, setReviewForm] = useState({
    status: 'APPROVED' as RevaluationItem['status'],
    revisedInternalMarks: 0,
    revisedExternalMarks: 0,
    revisedPracticalMarks: 0,
    adminRemarks: '',
  });

  const loadData = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const [reqRows, resRows] = await Promise.all([
        examRequest<RevaluationItem[]>(`/exam/revaluations?${params.toString()}`, csrf),
        isStudent ? examRequest<ExamResultItem[]>('/exam/results', csrf) : Promise.resolve([]),
      ]);
      setRequests(reqRows);
      setResults(resRows);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load revaluation requests.');
    }
  }, [csrf, statusFilter, isStudent, onAuthError, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedResult = useMemo(
    () => results.find((r) => r._id === applyForm.resultId) ?? results[0] ?? null,
    [results, applyForm.resultId],
  );

  async function submitApplication(e: FormEvent) {
    e.preventDefault();
    try {
      await examRequest('/exam/revaluations', csrf, {
        method: 'POST',
        body: JSON.stringify({
          resultId: applyForm.resultId || selectedResult?._id,
          subjectId: applyForm.subjectId || selectedResult?.subjectResults[0]?.subjectId,
          requestType: applyForm.requestType,
          reason: applyForm.reason,
        }),
      });
      onToast('Revaluation request submitted.');
      setShowApplyModal(false);
      setApplyForm({ resultId: '', subjectId: '', requestType: 'REVALUATION', reason: '' });
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to submit revaluation request.');
    }
  }

  async function submitReview(e: FormEvent) {
    e.preventDefault();
    if (!reviewTarget) return;
    try {
      await examRequest(`/exam/revaluations/${reviewTarget._id}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify(reviewForm),
      });
      onToast(`Revaluation ${reviewTarget.requestNumber} updated (${reviewForm.status}).`);
      setReviewTarget(null);
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to review request.');
    }
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE H — REVALUATION &amp; RECHECKING</div>
          <h1 className="page-title">Revaluation &amp; Rechecking Requests</h1>
          <p className="page-subtitle">Apply for answer-script rechecking, track application status, and update revised marks.</p>
        </div>
        {isStudent && (
          <div className="heading-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={results.length === 0}
              onClick={() => {
                const firstRes = results[0];
                setApplyForm({
                  resultId: firstRes?._id ?? '',
                  subjectId: firstRes?.subjectResults[0]?.subjectId ?? '',
                  requestType: 'REVALUATION',
                  reason: '',
                });
                setShowApplyModal(true);
              }}
            >
              + Apply for Revaluation
            </button>
          </div>
        )}
      </div>

      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select className="input select-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="UNDER_REVIEW">Under Review</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
        </div>

        {requests.length === 0 ? (
          <div className="empty-state">No revaluation or rechecking requests found.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Request #</th>
                  <th>Student</th>
                  <th>Subject</th>
                  <th>Type</th>
                  <th>Original Total</th>
                  <th>Revised Total</th>
                  <th>Reason</th>
                  <th>Status</th>
                  {isAdmin && <th>Review</th>}
                </tr>
              </thead>
              <tbody>
                {requests.map((req) => (
                  <tr key={req._id}>
                    <td className="primary-text">{req.requestNumber}</td>
                    <td>
                      <div className="primary-text">{req.studentName}</div>
                      <div className="secondary-text">{req.rollNumber}</div>
                    </td>
                    <td>{req.subjectCode} — {req.subjectTitle}</td>
                    <td>{req.requestType}</td>
                    <td>{req.originalTotalMarks}</td>
                    <td className="primary-text">{req.revisedTotalMarks ?? '—'}</td>
                    <td style={{ maxWidth: 260, whiteSpace: 'normal' }}>{req.reason}</td>
                    <td>
                      <span className={`exam-badge ${req.status === 'APPROVED' ? 'success' : req.status === 'REJECTED' ? 'danger' : 'warn'}`}>
                        {req.status}
                      </span>
                    </td>
                    {isAdmin && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-light"
                          style={{ height: 28 }}
                          onClick={() => {
                            setReviewTarget(req);
                            setReviewForm({
                              status: 'APPROVED',
                              revisedInternalMarks: req.originalInternalMarks,
                              revisedExternalMarks: req.originalExternalMarks,
                              revisedPracticalMarks: req.originalPracticalMarks,
                              adminRemarks: req.adminRemarks,
                            });
                          }}
                        >
                          Review
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showApplyModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Apply for Revaluation / Rechecking</div>
              <button type="button" className="close-btn" onClick={() => setShowApplyModal(false)}>✕</button>
            </div>
            <form onSubmit={submitApplication}>
              <div className="view-grid">
                <div className="field">
                  <label>Examination Result</label>
                  <select
                    className="input"
                    value={applyForm.resultId}
                    onChange={(e) => {
                      const next = results.find((r) => r._id === e.target.value);
                      setApplyForm((p) => ({
                        ...p,
                        resultId: e.target.value,
                        subjectId: next?.subjectResults[0]?.subjectId ?? '',
                      }));
                    }}
                  >
                    {results.map((r) => (
                      <option key={r._id} value={r._id}>{r.examCode} — Sem {r.semester}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Subject</label>
                  <select
                    className="input"
                    required
                    value={applyForm.subjectId}
                    onChange={(e) => setApplyForm((p) => ({ ...p, subjectId: e.target.value }))}
                  >
                    {(selectedResult?.subjectResults ?? []).map((s) => (
                      <option key={s.subjectId} value={s.subjectId}>
                        {s.subjectCode} — {s.subjectTitle} (Scored {s.totalMarks}/{s.maxMarks})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Request Type</label>
                  <select
                    className="input"
                    value={applyForm.requestType}
                    onChange={(e) => setApplyForm((p) => ({ ...p, requestType: e.target.value as 'RECHECKING' | 'REVALUATION' }))}
                  >
                    <option value="REVALUATION">Revaluation (Full Answer Script Review)</option>
                    <option value="RECHECKING">Rechecking (Totaling Verification)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Reason</label>
                  <input
                    className="input"
                    required
                    minLength={10}
                    placeholder="Specify question numbers or marks discrepancy..."
                    value={applyForm.reason}
                    onChange={(e) => setApplyForm((p) => ({ ...p, reason: e.target.value }))}
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowApplyModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Submit Request</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reviewTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Review {reviewTarget.requestNumber} ({reviewTarget.subjectCode})</div>
              <button type="button" className="close-btn" onClick={() => setReviewTarget(null)}>✕</button>
            </div>
            <form onSubmit={submitReview}>
              <div className="form-grid">
                <div className="field">
                  <label>Decision</label>
                  <select
                    className="input"
                    value={reviewForm.status}
                    onChange={(e) => setReviewForm((p) => ({ ...p, status: e.target.value as RevaluationItem['status'] }))}
                  >
                    <option value="UNDER_REVIEW">Mark Under Review</option>
                    <option value="APPROVED">Approve &amp; Update Marks</option>
                    <option value="REJECTED">Reject (No Change)</option>
                  </select>
                </div>
                <div className="field">
                  <label>Revised Internal Marks</label>
                  <input
                    type="number"
                    className="input"
                    min={0}
                    value={reviewForm.revisedInternalMarks}
                    onChange={(e) => setReviewForm((p) => ({ ...p, revisedInternalMarks: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Revised External Marks</label>
                  <input
                    type="number"
                    className="input"
                    min={0}
                    value={reviewForm.revisedExternalMarks}
                    onChange={(e) => setReviewForm((p) => ({ ...p, revisedExternalMarks: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Revised Practical Marks</label>
                  <input
                    type="number"
                    className="input"
                    min={0}
                    value={reviewForm.revisedPracticalMarks}
                    onChange={(e) => setReviewForm((p) => ({ ...p, revisedPracticalMarks: Number(e.target.value) }))}
                  />
                </div>
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label>Admin Remarks</label>
                <input
                  className="input"
                  placeholder="Review comments for student record..."
                  value={reviewForm.adminRemarks}
                  onChange={(e) => setReviewForm((p) => ({ ...p, adminRemarks: e.target.value }))}
                />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setReviewTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Review</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function NotificationsView({
  csrf,
  context,
  onToast,
  onAuthError,
}: {
  csrf: string;
  context: ExamContextData;
  onToast: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const canPublish = context.capabilities.isExamAdmin || context.capabilities.isHod;
  const [items, setItems] = useState<ExamNotificationItem[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({
    title: '',
    message: '',
    category: 'NOTICE' as ExamNotificationItem['category'],
    isPinned: false,
  });

  const loadNotices = useCallback(async () => {
    try {
      setItems(await examRequest<ExamNotificationItem[]>('/exam/notifications', csrf));
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load notifications.');
    }
  }, [csrf, onAuthError, onToast]);

  useEffect(() => {
    void loadNotices();
  }, [loadNotices]);

  async function publishNotice(e: FormEvent) {
    e.preventDefault();
    try {
      await examRequest('/exam/notifications', csrf, {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          targetRoles: ['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'],
        }),
      });
      onToast('Examination notice published.');
      setShowModal(false);
      setForm({ title: '', message: '', category: 'NOTICE', isPinned: false });
      await loadNotices();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to publish notice.');
    }
  }

  async function removeNotice(id: string) {
    try {
      await examRequest(`/exam/notifications/${id}`, csrf, { method: 'DELETE' });
      onToast('Examination notice deleted.');
      await loadNotices();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to delete notice.');
    }
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE I — EXAMINATION NOTIFICATIONS</div>
          <h1 className="page-title">Examination Notices &amp; Alerts</h1>
          <p className="page-subtitle">Stay updated on upcoming exams, timetable releases, admit cards, and result announcements.</p>
        </div>
        {canPublish && (
          <div className="heading-actions">
            <button type="button" className="btn btn-primary" onClick={() => setShowModal(true)}>
              + Post Notice
            </button>
          </div>
        )}
      </div>

      <section className="panel">
        {items.length === 0 ? (
          <div className="empty-state">No examination notifications available.</div>
        ) : (
          <div className="notifications">
            {items.map((n) => (
              <div key={n._id} className="notice">
                <div className="notice-mark"><SwissIcon name="bell" size={14} /></div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div className="notice-title">{n.title}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="exam-badge">{n.category.replace('_', ' ')}</span>
                      {context.capabilities.isExamAdmin && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void removeNotice(n._id)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="notice-copy" style={{ fontSize: 11, color: '#4d5d73' }}>{n.message}</div>
                  <div className="activity-time">
                    Posted by {n.createdByName} · {formatShortDate(n.createdAt)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {showModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Publish Examination Notice</div>
              <button type="button" className="close-btn" onClick={() => setShowModal(false)}>✕</button>
            </div>
            <form onSubmit={publishNotice}>
              <div className="view-grid">
                <div className="field">
                  <label>Notice Title</label>
                  <input className="input" required value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} />
                </div>
                <div className="field">
                  <label>Category</label>
                  <select
                    className="input"
                    value={form.category}
                    onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as ExamNotificationItem['category'] }))}
                  >
                    <option value="UPCOMING_EXAM">Upcoming Exam</option>
                    <option value="TIMETABLE">Timetable Update</option>
                    <option value="ADMIT_CARD">Admit Card Availability</option>
                    <option value="RESULT">Result Announcement</option>
                    <option value="NOTICE">Important Notice</option>
                  </select>
                </div>
                <div className="field">
                  <label>Message</label>
                  <input className="input" required value={form.message} onChange={(e) => setForm((p) => ({ ...p, message: e.target.value }))} />
                </div>
                <label className="exam-check-label">
                  <input type="checkbox" checked={form.isPinned} onChange={(e) => setForm((p) => ({ ...p, isPinned: e.target.checked }))} />
                  <span>Pin notice to top of dashboard</span>
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Publish Notice</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function ReportsAnalyticsView({
  csrf,
  context,
  onToast,
  onAuthError,
}: {
  csrf: string;
  context: ExamContextData;
  onToast: (msg: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [exams, setExams] = useState<ExaminationItem[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [analytics, setAnalytics] = useState<ExamAnalyticsData | null>(null);

  const loadAnalytics = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (selectedExamId) params.set('examinationId', selectedExamId);
      if (selectedDeptId) params.set('departmentId', selectedDeptId);
      const [examRows, data] = await Promise.all([
        examRequest<ExaminationItem[]>('/exam/examinations', csrf),
        examRequest<ExamAnalyticsData>(`/exam/analytics?${params.toString()}`, csrf),
      ]);
      setExams(examRows);
      setAnalytics(data);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load examination analytics.');
    }
  }, [csrf, selectedExamId, selectedDeptId, onAuthError, onToast]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  function exportExcel(format: 'xls' | 'csv') {
    const params = new URLSearchParams({ format });
    if (selectedExamId) params.set('examinationId', selectedExamId);
    if (selectedDeptId) params.set('departmentId', selectedDeptId);
    window.open(`/api/exam/reports/export?${params.toString()}`, '_blank');
  }

  function printPdfReport() {
    if (!analytics) return;
    const rowsHtml = analytics.subjectPerformance
      .map(
        (s) => `<tr>
          <td>${escapeHtml(s.subjectCode)}</td>
          <td>${escapeHtml(s.subjectTitle)}</td>
          <td>${escapeHtml(s.appeared)}</td>
          <td>${escapeHtml(s.passed)}</td>
          <td>${escapeHtml(s.passPercentage)}%</td>
          <td>${escapeHtml(s.averagePercentage)}%</td>
        </tr>`,
      )
      .join('');

    openPrintablePdfSheet(
      'Examination Analytics Report',
      `<div class="header">
        <div>
          <div class="college">CampusOS Examination Cell — Performance &amp; Pass Analytics</div>
          <div class="sub">Evaluated Students: ${escapeHtml(analytics.summary.totalStudentsEvaluated)} · Pass Rate: ${escapeHtml(analytics.summary.overallPassRate)}%</div>
        </div>
        <div class="badge">ANALYTICS REPORT</div>
      </div>
      <table>
        <thead><tr><th>Subject Code</th><th>Title</th><th>Appeared</th><th>Passed</th><th>Pass %</th><th>Avg %</th></tr></thead>
        <tbody>${rowsHtml || '<tr><td colspan="6">No analytics records available.</td></tr>'}</tbody>
      </table>`,
    );
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE J — REPORTS &amp; ANALYTICS</div>
          <h1 className="page-title">Examination Reports &amp; Analytics</h1>
          <p className="page-subtitle">Course-wise, semester-wise, subject-wise pass percentages and downloadable PDF/Excel reports.</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="btn" onClick={() => exportExcel('csv')}>Export CSV</button>
          <button type="button" className="btn btn-light" onClick={() => exportExcel('xls')}>Export Excel (.xls)</button>
          <button type="button" className="btn btn-primary" onClick={printPdfReport} disabled={!analytics}>Export PDF Report</button>
        </div>
      </div>

      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select className="input select-input" value={selectedExamId} onChange={(e) => setSelectedExamId(e.target.value)}>
              <option value="">All Examinations</option>
              {exams.map((ex) => (
                <option key={ex._id} value={ex._id}>{ex.examCode} — {ex.title}</option>
              ))}
            </select>
            <select className="input select-input" value={selectedDeptId} onChange={(e) => setSelectedDeptId(e.target.value)}>
              <option value="">All Departments</option>
              {context.departments.map((d) => (
                <option key={d._id} value={d._id}>{d.code} — {d.name}</option>
              ))}
            </select>
          </div>
        </div>

        {analytics && (
          <>
            <div className="metric-grid" style={{ marginBottom: 18 }}>
              <article className="metric-card">
                <div className="metric-label">Evaluated Students</div>
                <div className="metric-number">{analytics.summary.totalStudentsEvaluated}</div>
                <div className="metric-foot">Total student results</div>
              </article>
              <article className="metric-card">
                <div className="metric-label">Overall Pass %</div>
                <div className="metric-number">{analytics.summary.overallPassRate}%</div>
                <div className="metric-foot">{analytics.summary.passedStudents} passed</div>
              </article>
              <article className="metric-card">
                <div className="metric-label">Average Percentage</div>
                <div className="metric-number">{analytics.summary.averagePercentage}%</div>
                <div className="metric-foot">Across evaluated exams</div>
              </article>
              <article className="metric-card">
                <div className="metric-label">Average SGPA</div>
                <div className="metric-number">{analytics.summary.averageSgpa.toFixed(2)}</div>
                <div className="metric-foot">10-point credit scale</div>
              </article>
            </div>

            <div className="exam-two-col">
              <div className="panel" style={{ borderColor: '#edf0f5' }}>
                <div className="panel-title" style={{ marginBottom: 12 }}>Subject-wise Pass Percentage</div>
                <div className="progress-list">
                  {analytics.subjectPerformance.map((subj) => (
                    <div key={subj.subjectCode} className="progress-item">
                      <span>{subj.subjectCode}</span>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${subj.passPercentage}%` }} />
                      </div>
                      <span className="progress-value">{subj.passPercentage}%</span>
                    </div>
                  ))}
                  {analytics.subjectPerformance.length === 0 && <div className="helper">No subject marks recorded yet.</div>}
                </div>
              </div>

              <div className="panel" style={{ borderColor: '#edf0f5' }}>
                <div className="panel-title" style={{ marginBottom: 12 }}>Course / Department &amp; Semester Performance</div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr><th>Group</th><th>Students</th><th>Pass %</th><th>Avg</th></tr>
                    </thead>
                    <tbody>
                      {analytics.departmentPerformance.map((d) => (
                        <tr key={d.departmentCode}>
                          <td className="primary-text">{d.departmentCode}</td>
                          <td>{d.totalStudents}</td>
                          <td>{d.passPercentage}%</td>
                          <td>{d.averagePercentage}%</td>
                        </tr>
                      ))}
                      {analytics.semesterPerformance.map((s) => (
                        <tr key={`sem-${s.semester}`}>
                          <td className="primary-text">Semester {s.semester}</td>
                          <td>{s.totalStudents}</td>
                          <td>{s.passPercentage}%</td>
                          <td>SGPA {s.averageSgpa.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
