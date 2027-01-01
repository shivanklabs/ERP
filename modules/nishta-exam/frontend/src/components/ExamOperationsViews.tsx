import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { SwissIcon, UndoToast } from '../../../../../shared/components/src';
import {
  escapeHtml,
  examRequest,
  formatShortDate,
  openPrintablePdfSheet,
  type AdmitCardItem,
  type CandidateStudentItem,
  type ExamContextData,
  type ExaminationItem,
  type ExamRegistrationItem,
  type ExamSubjectItem,
  type FacultyAssignmentItem,
  type FacultyDirectoryItem,
  type TimetableItem,
} from '../examApi';

type AcademicSemesterItem = {
  _id: string;
  code: string;
  title: string;
  semesterNumber: number;
  academicYear: string;
  departmentId: string | null;
  startDate: string | null;
  endDate: string | null;
  status: 'ACTIVE' | 'UPCOMING' | 'CLOSED';
};

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'SCHEDULED' || status === 'COMPLETED' || status === 'ELIGIBLE' || status === 'ISSUED' || status === 'REGISTERED'
      ? 'success'
      : status === 'CANCELLED' || status === 'DETAINED' || status === 'REVOKED'
        ? 'danger'
        : 'warn';
  return <span className={`exam-badge ${tone}`}>{status}</span>;
}

export function ExaminationsView({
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
  const [subTab, setSubTab] = useState<'exams' | 'subjects' | 'semesters' | 'faculty'>('exams');
  const [exams, setExams] = useState<ExaminationItem[]>([]);
  const [subjects, setSubjects] = useState<ExamSubjectItem[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemesterItem[]>([]);
  const [facultyAssignments, setFacultyAssignments] = useState<FacultyAssignmentItem[]>([]);
  const [facultyUsers, setFacultyUsers] = useState<FacultyDirectoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const [showExamModal, setShowExamModal] = useState(false);
  const [editingExam, setEditingExam] = useState<ExaminationItem | null>(null);
  const [examForm, setExamForm] = useState({
    examCode: '',
    title: '',
    academicYear: '2026-27',
    semester: 5,
    departmentId: '',
    examType: 'END_TERM' as ExaminationItem['examType'],
    subjectIds: [] as string[],
    startDate: '',
    endDate: '',
    durationMinutes: 180,
    instructions: '',
    status: 'SCHEDULED' as ExaminationItem['status'],
  });

  const [cancelTarget, setCancelTarget] = useState<ExaminationItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [undoExam, setUndoExam] = useState<{ id: string; label: string; expiresAt: number } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  async function deleteDraftExam(exam: ExaminationItem) {
    if (!window.confirm(`Delete draft examination ${exam.examCode}? You can undo for 10 seconds.`)) return;
    try {
      await examRequest(`/exam/examinations/${exam._id}`, csrf, { method: 'DELETE' });
      setUndoExam({ id: exam._id, label: exam.examCode, expiresAt: Date.now() + 10_000 });
      onToast(`Deleted draft ${exam.examCode}.`);
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to delete exam.');
    }
  }

  async function undoDeleteExam() {
    if (!undoExam || undoBusy) return;
    setUndoBusy(true);
    try {
      await examRequest(`/exam/examinations/${undoExam.id}/restore`, csrf, { method: 'POST', body: '{}' });
      const label = undoExam.label;
      setUndoExam(null);
      onToast(`Restored ${label}.`);
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to restore exam.');
    } finally {
      setUndoBusy(false);
    }
  }

  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [subjectForm, setSubjectForm] = useState({
    subjectCode: '',
    title: '',
    departmentId: context.departments[0]?._id ?? '',
    semester: 5,
    credits: 4,
    maxInternalMarks: 30,
    maxExternalMarks: 70,
    maxPracticalMarks: 0,
    passingPercentage: 40,
    hasPractical: false,
  });

  const [showFacultyModal, setShowFacultyModal] = useState(false);
  const [facultyForm, setFacultyForm] = useState({
    facultyUserId: '',
    subjectId: '',
    academicYear: '2026-27',
    roleType: 'EXAMINER' as 'EXAMINER' | 'INVIGILATOR',
  });

  const [showSemesterModal, setShowSemesterModal] = useState(false);
  const [semesterForm, setSemesterForm] = useState({
    code: '',
    title: '',
    semesterNumber: 5,
    academicYear: '2026-27',
    departmentId: context.departments[0]?._id ?? '',
    status: 'ACTIVE' as 'ACTIVE' | 'UPCOMING' | 'CLOSED',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (typeFilter) params.set('examType', typeFilter);
      if (statusFilter) params.set('status', statusFilter);

      const [examRows, subjectRows, semesterRows, assignRows] = await Promise.all([
        examRequest<ExaminationItem[]>(`/exam/examinations?${params.toString()}`, csrf),
        examRequest<ExamSubjectItem[]>('/exam/subjects', csrf),
        examRequest<AcademicSemesterItem[]>('/exam/semesters', csrf),
        isAdmin || isHod || context.capabilities.isFaculty
          ? examRequest<FacultyAssignmentItem[]>('/exam/faculty-assignments', csrf)
          : Promise.resolve([]),
      ]);
      setExams(examRows);
      setSubjects(subjectRows);
      setSemesters(semesterRows);
      setFacultyAssignments(assignRows);

      if (isAdmin || isHod) {
        const dir = await examRequest<FacultyDirectoryItem[]>('/exam/faculty', csrf);
        setFacultyUsers(dir);
      }
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load examination setup.');
    } finally {
      setLoading(false);
    }
  }, [csrf, search, typeFilter, statusFilter, isAdmin, isHod, context.capabilities.isFaculty, onAuthError, onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openNewExamModal() {
    setEditingExam(null);
    setExamForm({
      examCode: '',
      title: '',
      academicYear: '2026-27',
      semester: 5,
      departmentId: context.departments[0]?._id ?? '',
      examType: 'END_TERM',
      subjectIds: subjects.filter((s) => s.semester === 5).map((s) => s._id),
      startDate: new Date().toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
      durationMinutes: 180,
      instructions: '',
      status: 'SCHEDULED',
    });
    setShowExamModal(true);
  }

  function openEditExamModal(exam: ExaminationItem) {
    setEditingExam(exam);
    setExamForm({
      examCode: exam.examCode,
      title: exam.title,
      academicYear: exam.academicYear,
      semester: exam.semester,
      departmentId: exam.departmentId ?? '',
      examType: exam.examType,
      subjectIds: exam.subjects.map((s) => s._id),
      startDate: exam.startDate.slice(0, 10),
      endDate: exam.endDate.slice(0, 10),
      durationMinutes: exam.durationMinutes,
      instructions: exam.instructions,
      status: exam.status,
    });
    setShowExamModal(true);
  }

  async function saveExam(e: FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...examForm,
        departmentId: examForm.departmentId || null,
      };
      if (editingExam) {
        await examRequest(`/exam/examinations/${editingExam._id}`, csrf, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onToast('Examination schedule updated.');
      } else {
        await examRequest('/exam/examinations', csrf, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast('Examination created and scheduled.');
      }
      setShowExamModal(false);
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to save examination.');
    }
  }

  async function confirmCancelExam(e: FormEvent) {
    e.preventDefault();
    if (!cancelTarget) return;
    try {
      await examRequest(`/exam/examinations/${cancelTarget._id}/cancel`, csrf, {
        method: 'POST',
        body: JSON.stringify({ cancelReason }),
      });
      onToast(`Examination ${cancelTarget.examCode} cancelled.`);
      setCancelTarget(null);
      setCancelReason('');
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to cancel examination.');
    }
  }

  async function saveSemester(e: FormEvent) {
    e.preventDefault();
    try {
      await examRequest('/exam/semesters', csrf, {
        method: 'POST',
        body: JSON.stringify({
          ...semesterForm,
          departmentId: semesterForm.departmentId || null,
        }),
      });
      onToast('Academic semester added.');
      setShowSemesterModal(false);
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to create semester.');
    }
  }

  async function saveSubject(e: FormEvent) {
    e.preventDefault();
    try {
      await examRequest('/exam/subjects', csrf, {
        method: 'POST',
        body: JSON.stringify(subjectForm),
      });
      onToast('Examination subject added.');
      setShowSubjectModal(false);
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to create subject.');
    }
  }

  async function saveFacultyAssignment(e: FormEvent) {
    e.preventDefault();
    try {
      await examRequest('/exam/faculty-assignments', csrf, {
        method: 'POST',
        body: JSON.stringify(facultyForm),
      });
      onToast('Faculty examiner assigned.');
      setShowFacultyModal(false);
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to assign faculty.');
    }
  }

  async function removeAssignment(id: string) {
    try {
      await examRequest(`/exam/faculty-assignments/${id}`, csrf, { method: 'DELETE' });
      onToast('Faculty assignment removed.');
      await loadData();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to remove assignment.');
    }
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE B — EXAMINATION MANAGEMENT</div>
          <h1 className="page-title">Examinations, Subjects &amp; Examiners</h1>
          <p className="page-subtitle">Configure exam cycles, assign subjects and faculty examiners, and manage schedules.</p>
        </div>
        <div className="heading-actions">
          {isAdmin && (
            <>
              <button type="button" className="btn" onClick={() => setShowSemesterModal(true)}>
                + New Semester
              </button>
              <button type="button" className="btn" onClick={() => setShowSubjectModal(true)}>
                + New Subject
              </button>
              <button type="button" className="btn btn-primary" onClick={openNewExamModal}>
                + Create Examination
              </button>
            </>
          )}
          {(isAdmin || isHod) && (
            <button
              type="button"
              className="btn btn-light"
              onClick={() => {
                setFacultyForm({
                  facultyUserId: facultyUsers[0]?._id ?? '',
                  subjectId: subjects[0]?._id ?? '',
                  academicYear: '2026-27',
                  roleType: 'EXAMINER',
                });
                setShowFacultyModal(true);
              }}
            >
              + Assign Examiner
            </button>
          )}
        </div>
      </div>

      <div className="exam-tabs">
        <button type="button" className={`exam-tab ${subTab === 'exams' ? 'active' : ''}`} onClick={() => setSubTab('exams')}>
          Examinations ({exams.length})
        </button>
        <button type="button" className={`exam-tab ${subTab === 'subjects' ? 'active' : ''}`} onClick={() => setSubTab('subjects')}>
          Subjects ({subjects.length})
        </button>
        <button type="button" className={`exam-tab ${subTab === 'semesters' ? 'active' : ''}`} onClick={() => setSubTab('semesters')}>
          Semesters ({semesters.length})
        </button>
        <button type="button" className={`exam-tab ${subTab === 'faculty' ? 'active' : ''}`} onClick={() => setSubTab('faculty')}>
          Assigned Examiners ({facultyAssignments.length})
        </button>
      </div>

      {subTab === 'exams' && (
        <section className="panel table-panel">
          <div className="toolbar">
            <div className="toolbar-left">
              <input
                className="input search-input"
                placeholder="Search exam code or title..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select className="input select-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">All Types</option>
                <option value="INTERNAL">Internal</option>
                <option value="EXTERNAL">External</option>
                <option value="PRACTICAL">Practical</option>
                <option value="MID_TERM">Mid-Term</option>
                <option value="END_TERM">End-Term</option>
              </select>
              <select className="input select-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="ONGOING">Ongoing</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="empty-state">Loading examinations…</div>
          ) : exams.length === 0 ? (
            <div className="empty-state">No examinations match the current filters.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Exam Code</th>
                    <th>Title</th>
                    <th>Type</th>
                    <th>Dept / Sem</th>
                    <th>Dates</th>
                    <th>Duration</th>
                    <th>Subjects</th>
                    <th>Status</th>
                    {isAdmin && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {exams.map((exam) => (
                    <tr key={exam._id}>
                      <td className="primary-text">{exam.examCode}</td>
                      <td>
                        <div className="primary-text">{exam.title}</div>
                        <div className="secondary-text">AY {exam.academicYear}</div>
                      </td>
                      <td>{exam.examType.replace('_', ' ')}</td>
                      <td>{exam.departmentCode} · Sem {exam.semester}</td>
                      <td>{formatShortDate(exam.startDate)} – {formatShortDate(exam.endDate)}</td>
                      <td>{exam.durationMinutes} min</td>
                      <td>{exam.subjects.map((s) => s.subjectCode).join(', ') || '—'}</td>
                      <td><StatusBadge status={exam.status} /></td>
                      {isAdmin && (
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button type="button" className="btn" style={{ height: 28, padding: '0 9px' }} onClick={() => openEditExamModal(exam)}>
                              Edit
                            </button>
                            {exam.status === 'DRAFT' && (
                              <button
                                type="button"
                                className="btn"
                                style={{ height: 28, padding: '0 9px', color: 'var(--accent-red)' }}
                                onClick={() => void deleteDraftExam(exam)}
                              >
                                Delete
                              </button>
                            )}
                            {exam.status !== 'CANCELLED' && exam.status !== 'COMPLETED' && (
                              <button
                                type="button"
                                className="btn"
                                style={{ height: 28, padding: '0 9px', color: 'var(--accent-red)' }}
                                onClick={() => {
                                  setCancelTarget(exam);
                                  setCancelReason('');
                                }}
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === 'subjects' && (
        <section className="panel table-panel">
          {subjects.length === 0 ? (
            <div className="empty-state">No examination subjects configured yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Subject Title</th>
                    <th>Department</th>
                    <th>Semester</th>
                    <th>Credits</th>
                    <th>Max Marks (Int / Ext / Prac)</th>
                    <th>Pass %</th>
                  </tr>
                </thead>
                <tbody>
                  {subjects.map((subj) => (
                    <tr key={subj._id}>
                      <td className="primary-text">{subj.subjectCode}</td>
                      <td>{subj.title}</td>
                      <td>{subj.departmentCode} — {subj.departmentName}</td>
                      <td>Sem {subj.semester}</td>
                      <td>{subj.credits}</td>
                      <td>{subj.maxInternalMarks} / {subj.maxExternalMarks} / {subj.maxPracticalMarks}</td>
                      <td>{subj.passingPercentage}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === 'semesters' && (
        <section className="panel table-panel">
          {semesters.length === 0 ? (
            <div className="empty-state">No academic semesters configured yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Semester Code</th>
                    <th>Title</th>
                    <th>Semester #</th>
                    <th>Academic Year</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {semesters.map((sem) => (
                    <tr key={sem._id}>
                      <td className="primary-text">{sem.code}</td>
                      <td>{sem.title}</td>
                      <td className="tabular-nums">Sem {sem.semesterNumber}</td>
                      <td>{sem.academicYear}</td>
                      <td><StatusBadge status={sem.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {subTab === 'faculty' && (
        <section className="panel table-panel">
          {facultyAssignments.length === 0 ? (
            <div className="empty-state">No faculty examiners assigned yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Faculty</th>
                    <th>Subject</th>
                    <th>Department</th>
                    <th>Semester</th>
                    <th>Academic Year</th>
                    <th>Role</th>
                    {(isAdmin || isHod) && <th>Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {facultyAssignments.map((item) => (
                    <tr key={item._id}>
                      <td>
                        <div className="primary-text">{item.facultyName}</div>
                        <div className="secondary-text">{item.facultyLoginId}</div>
                      </td>
                      <td>{item.subjectCode} — {item.subjectTitle}</td>
                      <td>{item.departmentCode}</td>
                      <td>Sem {item.semester}</td>
                      <td>{item.academicYear}</td>
                      <td><StatusBadge status={item.roleType} /></td>
                      {(isAdmin || isHod) && (
                        <td>
                          <button type="button" className="btn" style={{ height: 28 }} onClick={() => removeAssignment(item._id)}>
                            Remove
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
      )}

      {showExamModal && (
        <div className="modal-backdrop">
          <div className="modal" style={{ width: 'min(660px, 100%)' }}>
              <div className="modal-head">
              <div className="modal-title">{editingExam ? `Update ${editingExam.examCode}` : 'Create Examination'}</div>
              <button type="button" className="close-btn" onClick={() => setShowExamModal(false)} aria-label="Close"><SwissIcon name="close" size={14} /></button>
            </div>
            <form onSubmit={saveExam}>
              <div className="form-grid">
                <div className="field">
                  <label>Exam Code</label>
                  <input
                    className="input"
                    required
                    disabled={Boolean(editingExam)}
                    placeholder="e.g. END-2026-SEM5"
                    value={examForm.examCode}
                    onChange={(e) => setExamForm((p) => ({ ...p, examCode: e.target.value.toUpperCase() }))}
                  />
                </div>
                <div className="field">
                  <label>Examination Title</label>
                  <input
                    className="input"
                    required
                    placeholder="B.Tech Semester V End-Term"
                    value={examForm.title}
                    onChange={(e) => setExamForm((p) => ({ ...p, title: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Academic Year</label>
                  <input
                    className="input"
                    required
                    value={examForm.academicYear}
                    onChange={(e) => setExamForm((p) => ({ ...p, academicYear: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Semester</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={12}
                    required
                    value={examForm.semester}
                    onChange={(e) => setExamForm((p) => ({ ...p, semester: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Examination Type</label>
                  <select
                    className="input"
                    value={examForm.examType}
                    onChange={(e) => setExamForm((p) => ({ ...p, examType: e.target.value as ExaminationItem['examType'] }))}
                  >
                    <option value="INTERNAL">Internal</option>
                    <option value="EXTERNAL">External</option>
                    <option value="PRACTICAL">Practical</option>
                    <option value="MID_TERM">Mid-Term</option>
                    <option value="END_TERM">End-Term</option>
                  </select>
                </div>
                <div className="field">
                  <label>Department (optional)</label>
                  <select
                    className="input"
                    value={examForm.departmentId}
                    onChange={(e) => setExamForm((p) => ({ ...p, departmentId: e.target.value }))}
                  >
                    <option value="">All Departments</option>
                    {context.departments.map((d) => (
                      <option key={d._id} value={d._id}>{d.code} — {d.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Start Date</label>
                  <input
                    className="input"
                    type="date"
                    required
                    value={examForm.startDate}
                    onChange={(e) => setExamForm((p) => ({ ...p, startDate: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>End Date</label>
                  <input
                    className="input"
                    type="date"
                    required
                    value={examForm.endDate}
                    onChange={(e) => setExamForm((p) => ({ ...p, endDate: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Duration (minutes)</label>
                  <input
                    className="input"
                    type="number"
                    min={15}
                    max={480}
                    required
                    value={examForm.durationMinutes}
                    onChange={(e) => setExamForm((p) => ({ ...p, durationMinutes: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Status</label>
                  <select
                    className="input"
                    value={examForm.status}
                    onChange={(e) => setExamForm((p) => ({ ...p, status: e.target.value as ExaminationItem['status'] }))}
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="ONGOING">Ongoing</option>
                    <option value="COMPLETED">Completed</option>
                  </select>
                </div>
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label>Assign Subjects ({examForm.subjectIds.length} selected)</label>
                <div className="exam-subject-checks">
                  {subjects.map((subj) => {
                    const checked = examForm.subjectIds.includes(subj._id);
                    return (
                      <label key={subj._id} className="exam-check-label">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setExamForm((p) => ({
                              ...p,
                              subjectIds: checked ? p.subjectIds.filter((id) => id !== subj._id) : [...p.subjectIds, subj._id],
                            }))
                          }
                        />
                        <span>{subj.subjectCode} · {subj.title} (S{subj.semester})</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="field" style={{ marginTop: 12 }}>
                <label>Instructions</label>
                <input
                  className="input"
                  placeholder="Reporting instructions for students"
                  value={examForm.instructions}
                  onChange={(e) => setExamForm((p) => ({ ...p, instructions: e.target.value }))}
                />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowExamModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">{editingExam ? 'Save Changes' : 'Create Examination'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {cancelTarget && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Cancel {cancelTarget.examCode}</div>
              <button type="button" className="close-btn" onClick={() => setCancelTarget(null)}>✕</button>
            </div>
            <form onSubmit={confirmCancelExam}>
              <div className="field">
                <label>Reason for cancellation</label>
                <input
                  className="input"
                  required
                  minLength={3}
                  placeholder="e.g. Rescheduled due to academic calendar update"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setCancelTarget(null)}>Close</button>
                <button type="submit" className="btn btn-primary" style={{ background: 'var(--accent-red)', borderColor: 'var(--accent-red)' }}>
                  Confirm Cancellation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showSemesterModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Add Academic Semester</div>
              <button type="button" className="close-btn" onClick={() => setShowSemesterModal(false)} aria-label="Close"><SwissIcon name="close" size={14} /></button>
            </div>
            <form onSubmit={saveSemester}>
              <div className="form-grid">
                <div className="field">
                  <label>Semester Code</label>
                  <input
                    className="input"
                    required
                    placeholder="e.g. 2026-27-SEM6"
                    value={semesterForm.code}
                    onChange={(e) => setSemesterForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  />
                </div>
                <div className="field">
                  <label>Title</label>
                  <input
                    className="input"
                    required
                    placeholder="Semester 6 (Even 2026-27)"
                    value={semesterForm.title}
                    onChange={(e) => setSemesterForm((p) => ({ ...p, title: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Semester Number</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={12}
                    required
                    value={semesterForm.semesterNumber}
                    onChange={(e) => setSemesterForm((p) => ({ ...p, semesterNumber: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Academic Year</label>
                  <input
                    className="input"
                    required
                    value={semesterForm.academicYear}
                    onChange={(e) => setSemesterForm((p) => ({ ...p, academicYear: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Department (optional)</label>
                  <select
                    className="input"
                    value={semesterForm.departmentId}
                    onChange={(e) => setSemesterForm((p) => ({ ...p, departmentId: e.target.value }))}
                  >
                    <option value="">All Departments</option>
                    {context.departments.map((d) => (
                      <option key={d._id} value={d._id}>{d.code} — {d.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Status</label>
                  <select
                    className="input"
                    value={semesterForm.status}
                    onChange={(e) => setSemesterForm((p) => ({ ...p, status: e.target.value as 'ACTIVE' | 'UPCOMING' | 'CLOSED' }))}
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="UPCOMING">UPCOMING</option>
                    <option value="CLOSED">CLOSED</option>
                  </select>
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowSemesterModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Semester</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showSubjectModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Add Examination Subject</div>
              <button type="button" className="close-btn" onClick={() => setShowSubjectModal(false)}>✕</button>
            </div>
            <form onSubmit={saveSubject}>
              <div className="form-grid">
                <div className="field">
                  <label>Subject Code</label>
                  <input
                    className="input"
                    required
                    placeholder="e.g. CS504"
                    value={subjectForm.subjectCode}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, subjectCode: e.target.value.toUpperCase() }))}
                  />
                </div>
                <div className="field">
                  <label>Subject Title</label>
                  <input
                    className="input"
                    required
                    value={subjectForm.title}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, title: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Department</label>
                  <select
                    className="input"
                    required
                    value={subjectForm.departmentId}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, departmentId: e.target.value }))}
                  >
                    {context.departments.map((d) => (
                      <option key={d._id} value={d._id}>{d.code} — {d.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Semester</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={12}
                    value={subjectForm.semester}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, semester: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Credits</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={10}
                    value={subjectForm.credits}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, credits: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Passing %</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={100}
                    value={subjectForm.passingPercentage}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, passingPercentage: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Max Internal</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={200}
                    value={subjectForm.maxInternalMarks}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, maxInternalMarks: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Max External</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={200}
                    value={subjectForm.maxExternalMarks}
                    onChange={(e) => setSubjectForm((p) => ({ ...p, maxExternalMarks: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Max Practical</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={200}
                    value={subjectForm.maxPracticalMarks}
                    onChange={(e) =>
                      setSubjectForm((p) => ({ ...p, maxPracticalMarks: Number(e.target.value), hasPractical: Number(e.target.value) > 0 }))
                    }
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowSubjectModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Subject</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showFacultyModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Assign Faculty Examiner</div>
              <button type="button" className="close-btn" onClick={() => setShowFacultyModal(false)}>✕</button>
            </div>
            <form onSubmit={saveFacultyAssignment}>
              <div className="view-grid">
                <div className="field">
                  <label>Faculty Member</label>
                  <select
                    className="input"
                    required
                    value={facultyForm.facultyUserId}
                    onChange={(e) => setFacultyForm((p) => ({ ...p, facultyUserId: e.target.value }))}
                  >
                    <option value="">Select faculty...</option>
                    {facultyUsers.map((u) => (
                      <option key={u._id} value={u._id}>{u.displayName} ({u.loginId})</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Subject</label>
                  <select
                    className="input"
                    required
                    value={facultyForm.subjectId}
                    onChange={(e) => setFacultyForm((p) => ({ ...p, subjectId: e.target.value }))}
                  >
                    <option value="">Select subject...</option>
                    {subjects.map((s) => (
                      <option key={s._id} value={s._id}>{s.subjectCode} — {s.title} (Sem {s.semester})</option>
                    ))}
                  </select>
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label>Academic Year</label>
                    <input
                      className="input"
                      required
                      value={facultyForm.academicYear}
                      onChange={(e) => setFacultyForm((p) => ({ ...p, academicYear: e.target.value }))}
                    />
                  </div>
                  <div className="field">
                    <label>Role</label>
                    <select
                      className="input"
                      value={facultyForm.roleType}
                      onChange={(e) => setFacultyForm((p) => ({ ...p, roleType: e.target.value as 'EXAMINER' | 'INVIGILATOR' }))}
                    >
                      <option value="EXAMINER">Examiner (Marks Entry)</option>
                      <option value="INVIGILATOR">Invigilator</option>
                    </select>
                  </div>
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowFacultyModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Assign Faculty</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {undoExam && (
        <UndoToast
          label={undoExam.label}
          expiresAt={undoExam.expiresAt}
          busy={undoBusy}
          onUndo={() => void undoDeleteExam()}
          onExpire={() => setUndoExam(null)}
        />
      )}
    </div>
  );
}

export function StudentRecordsView({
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
  const [eligibilityFilter, setEligibilityFilter] = useState('');
  const [search, setSearch] = useState('');
  const [registrations, setRegistrations] = useState<ExamRegistrationItem[]>([]);
  const [candidates, setCandidates] = useState<CandidateStudentItem[]>([]);
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);

  const loadRegistrations = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (selectedExamId) params.set('examinationId', selectedExamId);
      if (eligibilityFilter) params.set('eligibilityStatus', eligibilityFilter);
      if (search.trim()) params.set('q', search.trim());

      const [examRows, regRows] = await Promise.all([
        examRequest<ExaminationItem[]>('/exam/examinations', csrf),
        examRequest<ExamRegistrationItem[]>(`/exam/registrations?${params.toString()}`, csrf),
      ]);
      setExams(examRows);
      if (!selectedExamId && examRows[0]) setSelectedExamId(examRows[0]._id);
      setRegistrations(regRows);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load student exam records.');
    }
  }, [csrf, selectedExamId, eligibilityFilter, search, onAuthError, onToast]);

  useEffect(() => {
    void loadRegistrations();
  }, [loadRegistrations]);

  async function openRegisterModal() {
    try {
      const list = await examRequest<CandidateStudentItem[]>('/exam/students/candidates', csrf);
      setCandidates(list);
      setSelectedStudentIds([]);
      setShowRegisterModal(true);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load student profiles.');
    }
  }

  async function submitRegistration(e: FormEvent) {
    e.preventDefault();
    if (!selectedExamId || selectedStudentIds.length === 0) return;
    try {
      const res = await examRequest<{ registeredCount: number }>('/exam/registrations', csrf, {
        method: 'POST',
        body: JSON.stringify({
          examinationId: selectedExamId,
          studentIds: selectedStudentIds,
          eligibilityStatus: 'ELIGIBLE',
        }),
      });
      onToast(`Registered ${res.registeredCount} student(s) for examination.`);
      setShowRegisterModal(false);
      await loadRegistrations();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to register students.');
    }
  }

  async function changeEligibility(reg: ExamRegistrationItem, eligibilityStatus: 'ELIGIBLE' | 'DETAINED' | 'PENDING') {
    try {
      await examRequest(`/exam/registrations/${reg._id}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ eligibilityStatus }),
      });
      onToast(`${reg.rollNumber} marked as ${eligibilityStatus}.`);
      await loadRegistrations();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to update eligibility.');
    }
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE C — STUDENT EXAMINATION RECORDS</div>
          <h1 className="page-title">Registrations &amp; Eligibility</h1>
          <p className="page-subtitle">Manage roll numbers, subject-wise exam registrations, and detain/eligibility verification.</p>
        </div>
        {isAdmin && (
          <div className="heading-actions">
            <button type="button" className="btn btn-primary" onClick={openRegisterModal} disabled={!selectedExamId}>
              + Register Students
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
            <select className="input select-input" value={eligibilityFilter} onChange={(e) => setEligibilityFilter(e.target.value)}>
              <option value="">All Eligibility</option>
              <option value="ELIGIBLE">Eligible</option>
              <option value="DETAINED">Detained</option>
              <option value="PENDING">Pending</option>
            </select>
            <input
              className="input search-input"
              placeholder="Search roll number or student name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {registrations.length === 0 ? (
          <div className="empty-state">No student examination registrations found.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Student</th>
                  <th>Course / Class</th>
                  <th>Exam</th>
                  <th>Registered Subjects</th>
                  <th>Eligibility</th>
                  {isAdmin && <th>Update Eligibility</th>}
                </tr>
              </thead>
              <tbody>
                {registrations.map((reg) => (
                  <tr key={reg._id}>
                    <td className="primary-text">{reg.rollNumber}</td>
                    <td>
                      <div className="primary-text">{reg.studentName}</div>
                      <div className="secondary-text">{reg.studentId}</div>
                    </td>
                    <td>{reg.departmentCode} · {reg.classId} (Sem {reg.semester})</td>
                    <td>{reg.examCode}</td>
                    <td>{reg.subjects.map((s) => s.subjectCode).join(', ') || '—'}</td>
                    <td><StatusBadge status={reg.eligibilityStatus} /></td>
                    {isAdmin && (
                      <td>
                        <select
                          className="input"
                          style={{ height: 30 }}
                          value={reg.eligibilityStatus}
                          onChange={(e) => changeEligibility(reg, e.target.value as 'ELIGIBLE' | 'DETAINED' | 'PENDING')}
                        >
                          <option value="ELIGIBLE">ELIGIBLE</option>
                          <option value="DETAINED">DETAINED</option>
                          <option value="PENDING">PENDING</option>
                        </select>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showRegisterModal && (
        <div className="modal-backdrop">
          <div className="modal" style={{ width: 'min(620px, 100%)' }}>
            <div className="modal-head">
              <div className="modal-title">Register Eligible Students</div>
              <button type="button" className="close-btn" onClick={() => setShowRegisterModal(false)}>✕</button>
            </div>
            <form onSubmit={submitRegistration}>
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <label style={{ margin: 0 }}>Select Active Students ({selectedStudentIds.length} selected)</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn" style={{ padding: '4px 8px', fontSize: 11 }} onClick={() => setSelectedStudentIds(candidates.map((s) => s.studentId))}>
                      Select All
                    </button>
                    <button type="button" className="btn" style={{ padding: '4px 8px', fontSize: 11 }} onClick={() => setSelectedStudentIds([])}>
                      Clear
                    </button>
                  </div>
                </div>
                <div className="exam-subject-checks" style={{ maxHeight: 260 }}>
                  {candidates.map((stu) => {
                    const checked = selectedStudentIds.includes(stu.studentId);
                    return (
                      <label key={stu.studentId} className="exam-check-label">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedStudentIds((prev) =>
                              checked ? prev.filter((id) => id !== stu.studentId) : [...prev, stu.studentId],
                            )
                          }
                        />
                        <span>{stu.rollNumber} — {stu.fullName} ({stu.classId})</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowRegisterModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={selectedStudentIds.length === 0}>
                  Register Selected ({selectedStudentIds.length})
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function TimetableView({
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
  const [slots, setSlots] = useState<TimetableItem[]>([]);
  const [undoSlot, setUndoSlot] = useState<{ id: string; expiresAt: number } | null>(null);
  const [undoSlotBusy, setUndoSlotBusy] = useState(false);
  const [showSlotModal, setShowSlotModal] = useState(false);
  const [slotForm, setSlotForm] = useState({
    examinationId: '',
    subjectId: '',
    examDate: new Date().toISOString().slice(0, 10),
    startTime: '10:00',
    endTime: '13:00',
    durationMinutes: 180,
    roomNumber: 'EXAM-HALL-01',
    seatCapacity: 60,
    invigilatorName: '',
  });

  const loadTimetable = useCallback(async () => {
    try {
      const [examRows, slotRows] = await Promise.all([
        examRequest<ExaminationItem[]>('/exam/examinations', csrf),
        examRequest<TimetableItem[]>(`/exam/timetables${selectedExamId ? `?examinationId=${selectedExamId}` : ''}`, csrf),
      ]);
      setExams(examRows);
      setSlots(slotRows);
      if (!selectedExamId && examRows[0]) setSelectedExamId(examRows[0]._id);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load examination timetable.');
    }
  }, [csrf, selectedExamId, onAuthError, onToast]);

  useEffect(() => {
    void loadTimetable();
  }, [loadTimetable]);

  const activeExam = useMemo(() => exams.find((e) => e._id === selectedExamId) ?? exams[0] ?? null, [exams, selectedExamId]);

  async function saveSlot(e: FormEvent) {
    e.preventDefault();
    try {
      await examRequest('/exam/timetables', csrf, {
        method: 'POST',
        body: JSON.stringify(slotForm),
      });
      onToast('Timetable slot saved.');
      setShowSlotModal(false);
      await loadTimetable();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to save timetable slot.');
    }
  }

  async function deleteSlot(id: string) {
    try {
      await examRequest(`/exam/timetables/${id}`, csrf, { method: 'DELETE' });
      setUndoSlot({ id, expiresAt: Date.now() + 10_000 });
      onToast('Timetable slot deleted.');
      await loadTimetable();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to delete slot.');
    }
  }

  async function undoDeleteSlot() {
    if (!undoSlot || undoSlotBusy) return;
    setUndoSlotBusy(true);
    try {
      await examRequest(`/exam/timetables/${undoSlot.id}/restore`, csrf, { method: 'POST', body: '{}' });
      setUndoSlot(null);
      onToast('Timetable slot restored.');
      await loadTimetable();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to restore slot.');
    } finally {
      setUndoSlotBusy(false);
    }
  }

  async function publishAllSlots() {
    if (!selectedExamId) return;
    try {
      const res = await examRequest<{ publishedSlots: number }>(`/exam/timetables/${selectedExamId}/publish`, csrf, {
        method: 'POST',
      });
      onToast(`Published ${res.publishedSlots} timetable slot(s) for students.`);
      await loadTimetable();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to publish timetable.');
    }
  }

  function printTimetablePdf() {
    const rowsHtml = slots
      .map(
        (s) => `<tr>
          <td>${escapeHtml(formatShortDate(s.examDate))}</td>
          <td>${escapeHtml(s.startTime)} – ${escapeHtml(s.endTime)}</td>
          <td><strong>${escapeHtml(s.subjectCode)}</strong> — ${escapeHtml(s.subjectTitle)}</td>
          <td>Sem ${escapeHtml(s.semester)} (${escapeHtml(s.departmentCode)})</td>
          <td>${escapeHtml(s.roomNumber)}</td>
          <td>${escapeHtml(s.invigilatorName || 'Assigned')}</td>
        </tr>`,
      )
      .join('');

    openPrintablePdfSheet(
      'Examination Timetable',
      `<div class="header">
        <div>
          <div class="college">CampusOS Examination Cell — Official Timetable</div>
          <div class="sub">${escapeHtml(activeExam ? `${activeExam.examCode} · ${activeExam.title}` : 'All Examinations')}</div>
        </div>
        <div class="badge">PDF SCHEDULE</div>
      </div>
      <table>
        <thead>
          <tr><th>Date</th><th>Time</th><th>Subject</th><th>Program</th><th>Room</th><th>Invigilator</th></tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="6">No timetable entries available.</td></tr>'}</tbody>
      </table>
      <div class="footer"><span>Generated by CampusOS Examination Cell</span><span>Printed on ${escapeHtml(new Date().toLocaleDateString())}</span></div>`,
    );
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE D — TIMETABLE MANAGEMENT</div>
          <h1 className="page-title">Examination Timetable</h1>
          <p className="page-subtitle">Schedule subject exam dates, rooms with clash detection, publish to students, and export PDF.</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="btn" onClick={printTimetablePdf} disabled={slots.length === 0}>
            Download / Print PDF
          </button>
          {isAdmin && activeExam && (
            <>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => {
                  setSlotForm({
                    examinationId: activeExam._id,
                    subjectId: activeExam.subjects[0]?._id ?? '',
                    examDate: activeExam.startDate.slice(0, 10),
                    startTime: '10:00',
                    endTime: '13:00',
                    durationMinutes: activeExam.durationMinutes,
                    roomNumber: 'EXAM-HALL-01',
                    seatCapacity: 60,
                    invigilatorName: '',
                  });
                  setShowSlotModal(true);
                }}
              >
                + Add Slot
              </button>
              <button type="button" className="btn btn-primary" onClick={publishAllSlots}>
                Publish Timetable
              </button>
            </>
          )}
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
          </div>
        </div>

        {slots.length === 0 ? (
          <div className="empty-state">No timetable slots found for the selected examination.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Time Slot</th>
                  <th>Subject</th>
                  <th>Dept / Sem</th>
                  <th>Room</th>
                  <th>Invigilator</th>
                  <th>Published</th>
                  {isAdmin && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {slots.map((slot) => (
                  <tr key={slot._id}>
                    <td className="primary-text">{formatShortDate(slot.examDate)}</td>
                    <td>{slot.startTime} – {slot.endTime} ({slot.durationMinutes}m)</td>
                    <td>
                      <div className="primary-text">{slot.subjectCode}</div>
                      <div className="secondary-text">{slot.subjectTitle}</div>
                    </td>
                    <td>{slot.departmentCode} · Sem {slot.semester}</td>
                    <td>{slot.roomNumber} (Cap {slot.seatCapacity})</td>
                    <td>{slot.invigilatorName || '—'}</td>
                    <td><StatusBadge status={slot.isPublished ? 'ISSUED' : 'PENDING'} /></td>
                    {isAdmin && (
                      <td>
                        <button type="button" className="btn" style={{ height: 28, color: 'var(--accent-red)' }} onClick={() => deleteSlot(slot._id)}>
                          Remove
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

      {showSlotModal && activeExam && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-head">
              <div className="modal-title">Schedule Timetable Slot ({activeExam.examCode})</div>
              <button type="button" className="close-btn" onClick={() => setShowSlotModal(false)}>✕</button>
            </div>
            <form onSubmit={saveSlot}>
              <div className="form-grid">
                <div className="field">
                  <label>Subject</label>
                  <select
                    className="input"
                    required
                    value={slotForm.subjectId}
                    onChange={(e) => setSlotForm((p) => ({ ...p, subjectId: e.target.value }))}
                  >
                    {activeExam.subjects.map((s) => (
                      <option key={s._id} value={s._id}>{s.subjectCode} — {s.title}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Exam Date</label>
                  <input
                    className="input"
                    type="date"
                    required
                    value={slotForm.examDate}
                    onChange={(e) => setSlotForm((p) => ({ ...p, examDate: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Start Time</label>
                  <input
                    className="input"
                    type="time"
                    required
                    value={slotForm.startTime}
                    onChange={(e) => setSlotForm((p) => ({ ...p, startTime: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>End Time</label>
                  <input
                    className="input"
                    type="time"
                    required
                    value={slotForm.endTime}
                    onChange={(e) => setSlotForm((p) => ({ ...p, endTime: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>Room Number</label>
                  <input
                    className="input"
                    required
                    value={slotForm.roomNumber}
                    onChange={(e) => setSlotForm((p) => ({ ...p, roomNumber: e.target.value.toUpperCase() }))}
                  />
                </div>
                <div className="field">
                  <label>Seat Capacity</label>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={500}
                    value={slotForm.seatCapacity}
                    onChange={(e) => setSlotForm((p) => ({ ...p, seatCapacity: Number(e.target.value) }))}
                  />
                </div>
                <div className="field">
                  <label>Invigilator Name</label>
                  <input
                    className="input"
                    placeholder="Optional"
                    value={slotForm.invigilatorName}
                    onChange={(e) => setSlotForm((p) => ({ ...p, invigilatorName: e.target.value }))}
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowSlotModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Timetable Slot</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {undoSlot && (
        <UndoToast
          label="timetable slot"
          expiresAt={undoSlot.expiresAt}
          busy={undoSlotBusy}
          onUndo={() => void undoDeleteSlot()}
          onExpire={() => setUndoSlot(null)}
        />
      )}
    </div>
  );
}

export function AdmitCardsView({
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
  const [cards, setCards] = useState<AdmitCardItem[]>([]);
  const [examCenter, setExamCenter] = useState('Block A — Main Examination Hall');
  const [previewCard, setPreviewCard] = useState<AdmitCardItem | null>(null);

  const loadCards = useCallback(async () => {
    try {
      const [examRows, cardRows] = await Promise.all([
        examRequest<ExaminationItem[]>('/exam/examinations', csrf),
        examRequest<AdmitCardItem[]>(`/exam/admit-cards${selectedExamId ? `?examinationId=${selectedExamId}` : ''}`, csrf),
      ]);
      setExams(examRows);
      setCards(cardRows);
      if (!selectedExamId && examRows[0]) setSelectedExamId(examRows[0]._id);
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to load admit cards.');
    }
  }, [csrf, selectedExamId, onAuthError, onToast]);

  useEffect(() => {
    void loadCards();
  }, [loadCards]);

  async function handleGenerateAll() {
    if (!selectedExamId) return;
    try {
      const res = await examRequest<{ generatedCount: number }>('/exam/admit-cards/generate', csrf, {
        method: 'POST',
        body: JSON.stringify({ examinationId: selectedExamId, examCenter }),
      });
      onToast(`Generated ${res.generatedCount} admit card(s).`);
      await loadCards();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Failed to generate admit cards.');
    }
  }

  async function handleRevoke(card: AdmitCardItem) {
    try {
      await examRequest(`/exam/admit-cards/${card._id}/revoke`, csrf, {
        method: 'POST',
        body: JSON.stringify({ revokeReason: 'Revoked by Examination Cell' }),
      });
      onToast(`Admit card ${card.admitCardNumber} revoked.`);
      await loadCards();
    } catch (err) {
      onAuthError(err);
      onToast(err instanceof Error ? err.message : 'Unable to revoke admit card.');
    }
  }

  function printAdmitCard(card: AdmitCardItem) {
    const entriesHtml = card.entries
      .map(
        (e) => `<tr>
          <td>${escapeHtml(e.subjectCode)}</td>
          <td>${escapeHtml(e.subjectTitle)}</td>
          <td>${escapeHtml(formatShortDate(e.examDate))}</td>
          <td>${escapeHtml(e.startTime)} – ${escapeHtml(e.endTime)}</td>
          <td>${escapeHtml(e.roomNumber)}</td>
        </tr>`,
      )
      .join('');

    openPrintablePdfSheet(
      `Admit Card — ${card.rollNumber}`,
      `<div class="header">
        <div>
          <div class="college">CampusOS College ERP — Examination Admit Card</div>
          <div class="sub">${escapeHtml(card.examTitle)} (${escapeHtml(card.examCode)}) · AY ${escapeHtml(card.academicYear)}</div>
        </div>
        <div class="photo-box">${card.photoUrl ? `<img src="${escapeHtml(card.photoUrl)}" style="width:100%;height:100%;object-fit:cover" />` : 'Student<br/>Photograph'}</div>
      </div>
      <div class="meta-grid">
        <div><div class="meta-label">Admit Card No</div><div class="meta-value">${escapeHtml(card.admitCardNumber)}</div></div>
        <div><div class="meta-label">Student Name</div><div class="meta-value">${escapeHtml(card.studentName)}</div></div>
        <div><div class="meta-label">Roll Number</div><div class="meta-value">${escapeHtml(card.rollNumber)}</div></div>
        <div><div class="meta-label">Department</div><div class="meta-value">${escapeHtml(card.departmentName)}</div></div>
        <div><div class="meta-label">Class &amp; Semester</div><div class="meta-value">${escapeHtml(card.classId)} · Sem ${escapeHtml(card.semester)}</div></div>
        <div><div class="meta-label">Exam Center</div><div class="meta-value">${escapeHtml(card.examCenter)}</div></div>
      </div>
      <table>
        <thead><tr><th>Code</th><th>Subject</th><th>Date</th><th>Time</th><th>Room</th></tr></thead>
        <tbody>${entriesHtml}</tbody>
      </table>
      <div class="footer">
        <span>Controller of Examinations (Digital Seal)</span>
        <span>Candidate Signature: _____________________</span>
      </div>`,
    );
  }

  return (
    <div className="view-grid">
      <div className="page-heading">
        <div>
          <div className="eyebrow">MODULE E — ADMIT CARD MANAGEMENT</div>
          <h1 className="page-title">Admit Cards &amp; Hall Tickets</h1>
          <p className="page-subtitle">Automatically generate hall tickets for eligible students and download printable PDF admit cards.</p>
        </div>
        {isAdmin && (
          <div className="heading-actions">
            <input
              className="input"
              style={{ width: 230 }}
              value={examCenter}
              onChange={(e) => setExamCenter(e.target.value)}
              placeholder="Examination Center"
            />
            <button type="button" className="btn btn-primary" onClick={handleGenerateAll} disabled={!selectedExamId}>
              Auto-Generate Admit Cards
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
          </div>
        </div>

        {cards.length === 0 ? (
          <div className="empty-state">No admit cards have been generated yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Admit Card No</th>
                  <th>Student</th>
                  <th>Exam</th>
                  <th>Semester / Class</th>
                  <th>Center</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {cards.map((card) => (
                  <tr key={card._id}>
                    <td className="primary-text">{card.admitCardNumber}</td>
                    <td>
                      <div className="primary-text">{card.studentName}</div>
                      <div className="secondary-text">Roll: {card.rollNumber}</div>
                    </td>
                    <td>{card.examCode}</td>
                    <td>Sem {card.semester} · {card.classId}</td>
                    <td>{card.examCenter}</td>
                    <td><StatusBadge status={card.status} /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="btn" style={{ height: 28 }} onClick={() => setPreviewCard(card)}>
                          Preview
                        </button>
                        <button
                          type="button"
                          className="btn btn-light"
                          style={{ height: 28 }}
                          disabled={card.status === 'REVOKED'}
                          onClick={() => printAdmitCard(card)}
                        >
                          Download PDF
                        </button>
                        {isAdmin && card.status === 'ISSUED' && (
                          <button type="button" className="btn" style={{ height: 28, color: 'var(--accent-red)' }} onClick={() => handleRevoke(card)}>
                            Revoke
                          </button>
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

      {previewCard && (
        <div className="modal-backdrop">
          <div className="modal" style={{ width: 'min(700px, 100%)' }}>
            <div className="modal-head">
              <div className="modal-title">Admit Card Preview</div>
              <button type="button" className="close-btn" onClick={() => setPreviewCard(null)}>✕</button>
            </div>
            <div className="exam-admit-card">
              <div className="exam-admit-head">
                <div>
                  <div className="panel-title">{previewCard.examTitle} ({previewCard.examCode})</div>
                  <div className="panel-caption">Admit Card No: {previewCard.admitCardNumber} · Issued {formatShortDate(previewCard.issuedAt)}</div>
                </div>
                <div className="exam-admit-photo">
                  {previewCard.photoUrl ? <img src={previewCard.photoUrl} alt={previewCard.studentName} /> : <span>Student Photo</span>}
                </div>
              </div>
              <div className="exam-meta-grid">
                <div className="exam-meta-item"><small>Student Name</small><strong>{previewCard.studentName}</strong></div>
                <div className="exam-meta-item"><small>Roll Number</small><strong>{previewCard.rollNumber}</strong></div>
                <div className="exam-meta-item"><small>Course / Dept</small><strong>{previewCard.departmentName}</strong></div>
                <div className="exam-meta-item"><small>Class &amp; Sem</small><strong>{previewCard.classId} · Sem {previewCard.semester}</strong></div>
                <div className="exam-meta-item"><small>Exam Center</small><strong>{previewCard.examCenter}</strong></div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Code</th><th>Subject</th><th>Date</th><th>Time</th><th>Room</th></tr>
                  </thead>
                  <tbody>
                    {previewCard.entries.map((entry) => (
                      <tr key={entry.subjectCode}>
                        <td className="primary-text">{entry.subjectCode}</td>
                        <td>{entry.subjectTitle}</td>
                        <td>{formatShortDate(entry.examDate)}</td>
                        <td>{entry.startTime} – {entry.endTime}</td>
                        <td>{entry.roomNumber}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setPreviewCard(null)}>Close</button>
              <button type="button" className="btn btn-primary" onClick={() => printAdmitCard(previewCard)}>
                Print / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
