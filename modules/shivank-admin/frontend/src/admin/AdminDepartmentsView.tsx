import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FilterToolbar,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatusBadge,
  SwissIcon,
} from '../../../../../shared/components/src';
import { request, type Department } from './adminTypes';

/**
 * Purpose: Manage departments (create, edit, activate/deactivate, assign HOD) within the actor's authorized scope.
 * Inputs: CSRF token, search query, refresh counter, and onChanged callback.
 * Outputs: Departments management JSX element.
 * Side Effects: Calls /api/admin/departments endpoints.
 */
export function Departments({ csrf, query, refresh, onChanged }: { csrf: string; query: string; refresh: number; onChanged: (message: string) => void }) {
  const [items, setItems] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [deanModal, setDeanModal] = useState<{
    deans: Array<{ id: string; loginId: string; displayName: string; email: string; departmentIds: string[] }>;
    selectedDeanId: string;
    checkedDeptIds: string[];
    busy: boolean;
    error: string;
  } | null>(null);

  /**
   * Purpose: Load active DEAN accounts and open the multi-department assignment modal.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /api/admin/deans and updates deanModal state.
   */
  async function openDeanManager() {
    setError('');
    try {
      const data = await request<{ items: Array<{ id: string; loginId: string; displayName: string; email: string; departmentIds: string[] }> }>('/admin/deans', csrf);
      const list = Array.isArray(data?.items) ? data.items : [];
      const first = list[0];
      setDeanModal({
        deans: list,
        selectedDeanId: first?.id ?? '',
        checkedDeptIds: first ? [...first.departmentIds] : [],
        busy: false,
        error: '',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load Deans.');
    }
  }

  /**
   * Purpose: Save the selected Dean's multi-department oversight list.
   * Inputs: None (reads deanModal state).
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /api/admin/deans/:userId/departments and refreshes departments list.
   */
  async function saveDeanDepartments() {
    if (!deanModal?.selectedDeanId) return;
    setDeanModal((prev) => (prev ? { ...prev, busy: true, error: '' } : prev));
    try {
      await request(`/admin/deans/${deanModal.selectedDeanId}/departments`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ departmentIds: deanModal.checkedDeptIds }),
      });
      await load();
      onChanged('Dean department assignments updated.');
      setDeanModal(null);
    } catch (cause) {
      setDeanModal((prev) => (prev ? { ...prev, busy: false, error: cause instanceof Error ? cause.message : 'Could not update Dean departments.' } : prev));
    }
  }
  const [facultyModal, setFacultyModal] = useState<{
    department: Department;
    members: Array<{ _id: string; loginId: string; displayName: string; email: string; status: string }>;
    candidates: Array<{
      _id: string;
      loginId: string;
      displayName: string;
      email: string;
      currentDepartmentCode?: string | null;
      currentDepartmentName?: string | null;
    }>;
    selectedLoginId: string;
    busy: boolean;
    error: string;
  } | null>(null);

  /**
   * Purpose: Open the Department Faculty management modal showing current faculty and available candidates to add.
   * Inputs: Target Department record.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /api/admin/departments/:id/faculty and opens facultyModal.
   */
  async function openFacultyManager(item: Department) {
    setError('');
    try {
      const data = await request<{
        members: Array<{ _id: string; loginId: string; displayName: string; email: string; status: string }>;
        candidates: Array<{
          _id: string;
          loginId: string;
          displayName: string;
          email: string;
          currentDepartmentCode?: string | null;
          currentDepartmentName?: string | null;
        }>;
      }>(`/admin/departments/${item._id}/faculty`, csrf);
      setFacultyModal({
        department: item,
        members: data.members,
        candidates: data.candidates,
        selectedLoginId: '',
        busy: false,
        error: '',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load department faculty.');
    }
  }

  /**
   * Purpose: Add or remove a faculty member from the currently open department modal and refresh counts.
   * Inputs: action ('add' | 'remove') and target loginId string.
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /api/admin/departments/:id/faculty, reloads modal & department list.
   */
  async function updateDepartmentFaculty(action: 'add' | 'remove', loginId: string) {
    if (!facultyModal || !loginId.trim()) return;
    setFacultyModal((prev) => (prev ? { ...prev, busy: true, error: '' } : prev));
    try {
      await request(`/admin/departments/${facultyModal.department._id}/faculty`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ action, loginId: loginId.trim() }),
      });
      await Promise.all([load(), openFacultyManager(facultyModal.department)]);
      onChanged(action === 'add' ? `Added ${loginId} to ${facultyModal.department.code}.` : `Removed ${loginId} from ${facultyModal.department.code}.`);
    } catch (cause) {
      setFacultyModal((prev) =>
        prev ? { ...prev, busy: false, error: cause instanceof Error ? cause.message : 'Unable to update faculty.' } : prev,
      );
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await request<{ items: Department[] }>('/admin/departments?limit=100', csrf);
      setItems(result.items);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load departments.');
    } finally {
      setLoading(false);
    }
  }, [csrf]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  const shown = items.filter(
    (item) => (!statusFilter || item.status === statusFilter) && `${item.name} ${item.code} ${item.hodName ?? ''}`.toLowerCase().includes(query.toLowerCase()),
  );

  function open(item?: Department) {
    setEditing(item ?? null);
    setName(item?.name ?? '');
    setCode(item?.code ?? '');
    setDescription(item?.description ?? '');
    setModal(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      await request(`/admin/departments${editing ? `/${editing._id}` : ''}`, csrf, {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({ name, code, description }),
      });
      setModal(false);
      await load();
      onChanged(editing ? 'Department updated.' : 'Department created.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save department.');
    } finally {
      setSaving(false);
    }
  }

  async function toggle(item: Department) {
    try {
      await request(`/admin/departments/${item._id}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ status: item.status === 'active' ? 'inactive' : 'active' }),
      });
      await load();
      onChanged('Department status updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update status.');
    }
  }

  const [hodAssignModal, setHodAssignModal] = useState<{
    department: Department;
    candidates: Array<{ _id: string; loginId: string; displayName: string; email: string }>;
    selectedLoginId: string;
    busy: boolean;
    error: string;
  } | null>(null);
  const [deptOverviewModal, setDeptOverviewModal] = useState<{
    department: Department;
    tab: 'faculty' | 'students' | 'courses' | 'timetable';
    studentSearch: string;
    loading: boolean;
    error: string;
    faculty: Array<{ _id: string; loginId: string; displayName: string; email: string; status: string; roles: string[] }>;
    students: Array<{ studentId: string; rollNumber: string; fullName: string; classId: string; semester: number; status: string }>;
    courses: Array<{ _id: string; courseCode: string; title: string; classId: string; semester: number; credits: number; facultyName: string }>;
    timetable: Array<{ _id: string; dayOfWeek: string; startTime: string; endTime: string; courseCode: string; courseTitle: string; classId: string; room: string; facultyName: string }>;
  } | null>(null);

  /**
   * Purpose: Open a department-wise 360° drill-down modal displaying all faculty, students, courses, and timetable slots for the selected department.
   * Inputs: Target Department record.
   * Outputs: Promise<void>.
   * Side Effects: Fetches GET /api/admin/departments/:id/overview and updates deptOverviewModal state.
   */
  async function openDepartmentOverview(item: Department) {
    setDeptOverviewModal({
      department: item,
      tab: 'students',
      studentSearch: '',
      loading: true,
      error: '',
      faculty: [],
      students: [],
      courses: [],
      timetable: [],
    });
    try {
      const data = await request<{
        faculty: Array<{ _id: string; loginId: string; displayName: string; email: string; status: string; roles: string[] }>;
        students: Array<{ studentId: string; rollNumber: string; fullName: string; classId: string; semester: number; status: string }>;
        courses: Array<{ _id: string; courseCode: string; title: string; classId: string; semester: number; credits: number; facultyName: string }>;
        timetable: Array<{ _id: string; dayOfWeek: string; startTime: string; endTime: string; courseCode: string; courseTitle: string; classId: string; room: string; facultyName: string }>;
      }>(`/admin/departments/${item._id}/overview`, csrf);
      setDeptOverviewModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              faculty: Array.isArray(data.faculty) ? data.faculty : [],
              students: Array.isArray(data.students) ? data.students : [],
              courses: Array.isArray(data.courses) ? data.courses : [],
              timetable: Array.isArray(data.timetable) ? data.timetable : [],
            }
          : prev,
      );
    } catch (cause) {
      setDeptOverviewModal((prev) =>
        prev ? { ...prev, loading: false, error: cause instanceof Error ? cause.message : 'Unable to load department data.' } : prev,
      );
    }
  }

  /**
   * Purpose: Open an in-app HOD selection modal (replacing window.prompt) with active Faculty/HOD candidates.
   * Inputs: Target Department record.
   * Outputs: Promise<void>.
   * Side Effects: Fetches department members and eligible candidates from GET /admin/departments/:id/faculty.
   */
  async function assignHod(item: Department) {
    setError('');
    try {
      const data = await request<{
        members: Array<{ _id: string; loginId: string; displayName: string; email: string; status: string }>;
        candidates: Array<{ _id: string; loginId: string; displayName: string; email: string }>;
      }>(`/admin/departments/${item._id}/faculty`, csrf);
      const seen = new Set<string>();
      const allEligible = [...data.members, ...data.candidates].filter((u) => {
        if (seen.has(u.loginId)) return false;
        seen.add(u.loginId);
        return true;
      });
      setHodAssignModal({
        department: item,
        candidates: allEligible,
        selectedLoginId: '',
        busy: false,
        error: '',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load eligible HOD candidates.');
    }
  }

  /**
   * Purpose: Submit the selected Faculty/HOD candidate as the department's HOD.
   * Inputs: None (reads hodAssignModal state).
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /admin/departments/:id/hod and reloads departments.
   */
  async function submitAssignHod() {
    if (!hodAssignModal || !hodAssignModal.selectedLoginId) return;
    setHodAssignModal((prev) => (prev ? { ...prev, busy: true, error: '' } : prev));
    try {
      await request(`/admin/departments/${hodAssignModal.department._id}/hod`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ loginId: hodAssignModal.selectedLoginId }),
      });
      setHodAssignModal(null);
      await load();
      onChanged('Department HOD assigned.');
    } catch (cause) {
      setHodAssignModal((prev) =>
        prev ? { ...prev, busy: false, error: cause instanceof Error ? cause.message : 'Could not assign HOD.' } : prev,
      );
    }
  }

  /**
   * Purpose: Remove the currently assigned HOD from a department.
   * Inputs: Target Department record.
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /admin/departments/:id/hod with { action: 'remove' } and reloads departments.
   */
  async function removeHod(item: Department) {
    if (!window.confirm(`Remove ${item.hodName ?? 'current HOD'} from ${item.name}?`)) return;
    try {
      await request(`/admin/departments/${item._id}/hod`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'remove' }),
      });
      await load();
      onChanged('Department HOD removed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove HOD.');
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="INSTITUTIONAL STRUCTURE"
        title="Departments"
        subtitle="Manage college departments, HOD assignments, and activation status."
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={() => void openDeanManager()}>
              Manage Deans
            </button>
            <button type="button" className="btn btn-primary" onClick={() => open()}>
              <SwissIcon name="plus" size={14} />
              Add department
            </button>
          </div>
        }
      />
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <SectionBlock title="Department directory" caption="Soft-deactivation preserves linked academic records" flushBody>
        <FilterToolbar
          left={<span className="secondary-text tabular-nums">{shown.length} department(s)</span>}
          right={
            <select
              className="input select-input"
              aria-label="Department status filter"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          }
        />

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Department</th>
                <th>Code</th>
                <th>HOD</th>
                <th>Dean(s)</th>
                <th>Faculty</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => (
                <tr key={item._id}>
                  <td>
                    <div className="primary-text">{item.name}</div>
                    <div className="secondary-text">{item.description || '—'}</div>
                  </td>
                  <td className="tabular-nums">{item.code}</td>
                  <td>
                    <span>{item.hodName || 'Not assigned'} </span>
                    <button type="button" className="table-action" title="Assign HOD" onClick={() => void assignHod(item)}>
                      {item.hodName ? 'Change' : 'Assign'}
                    </button>
                    {item.hodName && (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="table-action"
                          style={{ color: '#B83232' }}
                          title="Remove HOD"
                          onClick={() => void removeHod(item)}
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </td>
                  <td>
                    {Array.isArray(item.deanNames) && item.deanNames.length > 0 ? item.deanNames.join(', ') : <span className="secondary-text">—</span>}
                  </td>
                  <td className="tabular-nums">
                    <span>{item.facultyCount ?? 0} </span>
                    <button
                      type="button"
                      className="table-action"
                      title="View or manage faculty in this department"
                      onClick={() => void openFacultyManager(item)}
                    >
                      Manage
                    </button>
                  </td>
                  <td><StatusBadge status={item.status} /></td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => void openDepartmentOverview(item)}>View Data</button>
                      <button type="button" className="btn btn-sm" onClick={() => open(item)}>Edit</button>
                      <button
                        type="button"
                        className="table-action"
                        title={item.status === 'active' ? 'Deactivate' : 'Activate'}
                        onClick={() => void toggle(item)}
                      >
                        <SwissIcon name="power" size={13} />
                        {item.status === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <EmptyState message="Loading departments…" />}
          {!loading && !shown.length && <EmptyState message="No departments match this search." />}
        </div>
      </SectionBlock>

      {deanModal && (
        <DialogModal
          title="Manage Multi-Department Deans"
          onClose={() => { if (!deanModal.busy) setDeanModal(null); }}
        >
          <div style={{ display: 'grid', gap: 12 }}>
            {deanModal.error && <InlineNotice tone="error">{deanModal.error}</InlineNotice>}
            {deanModal.deans.length === 0 ? (
              <EmptyState message="No active DEAN accounts found. Create a user with role DEAN first." />
            ) : (
              <>
                <FormField label="Select Dean">
                  <select
                    className="input"
                    value={deanModal.selectedDeanId}
                    onChange={(e) => {
                      const next = deanModal.deans.find((d) => d.id === e.target.value);
                      setDeanModal((prev) =>
                        prev
                          ? { ...prev, selectedDeanId: e.target.value, checkedDeptIds: next ? [...next.departmentIds] : [] }
                          : prev,
                      );
                    }}
                  >
                    {deanModal.deans.map((d) => (
                      <option key={d.id} value={d.id}>{d.displayName} ({d.loginId})</option>
                    ))}
                  </select>
                </FormField>
                <div>
                  <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
                    Assigned Departments ({deanModal.checkedDeptIds.length} selected — leave empty for Institutional Dean)
                  </strong>
                  <div style={{ display: 'grid', gap: 6, maxHeight: 200, overflowY: 'auto', padding: 8, border: '1px solid var(--border-grid)' }}>
                    {items.filter((d) => d.status === 'active').map((dept) => (
                      <label key={dept._id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={deanModal.checkedDeptIds.includes(dept._id)}
                          onChange={() =>
                            setDeanModal((prev) => {
                              if (!prev) return prev;
                              const exists = prev.checkedDeptIds.includes(dept._id);
                              return {
                                ...prev,
                                checkedDeptIds: exists
                                  ? prev.checkedDeptIds.filter((id) => id !== dept._id)
                                  : [...prev.checkedDeptIds, dept._id],
                              };
                            })
                          }
                        />
                        <span><strong>{dept.code}</strong> — {dept.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" className="btn btn-sm" disabled={deanModal.busy} onClick={() => setDeanModal(null)}>Cancel</button>
                  <button type="button" className="btn btn-sm btn-primary" disabled={deanModal.busy} onClick={() => void saveDeanDepartments()}>
                    {deanModal.busy ? 'Saving…' : 'Save Dean Departments'}
                  </button>
                </div>
              </>
            )}
          </div>
        </DialogModal>
      )}

      {deptOverviewModal && (() => {
        const sq = deptOverviewModal.studentSearch.trim().toLowerCase();
        const filteredStudents = sq
          ? deptOverviewModal.students.filter((s) => `${s.fullName} ${s.studentId} ${s.rollNumber} ${s.classId}`.toLowerCase().includes(sq))
          : deptOverviewModal.students;
        return (
          <DialogModal
            title={`${deptOverviewModal.department.name} (${deptOverviewModal.department.code}) — Department Data`}
            onClose={() => setDeptOverviewModal(null)}
          >
            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {([
                  ['students', `Students (${deptOverviewModal.students.length})`],
                  ['faculty', `Faculty (${deptOverviewModal.faculty.length})`],
                  ['courses', `Courses (${deptOverviewModal.courses.length})`],
                  ['timetable', `Timetable (${deptOverviewModal.timetable.length})`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`btn btn-sm${deptOverviewModal.tab === key ? ' btn-primary' : ''}`}
                    onClick={() => setDeptOverviewModal((prev) => (prev ? { ...prev, tab: key } : prev))}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {deptOverviewModal.error && <InlineNotice tone="error">{deptOverviewModal.error}</InlineNotice>}
              {deptOverviewModal.loading ? (
                <div className="empty-state">Loading department data…</div>
              ) : deptOverviewModal.tab === 'students' ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  <input
                    className="input"
                    value={deptOverviewModal.studentSearch}
                    onChange={(e) => setDeptOverviewModal((prev) => (prev ? { ...prev, studentSearch: e.target.value } : prev))}
                    placeholder="Filter by name, Student ID, roll number, or class…"
                  />
                  <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead><tr><th>Roll</th><th>Student ID</th><th>Name</th><th>Class</th><th>Sem</th><th>Status</th></tr></thead>
                      <tbody>
                        {filteredStudents.length === 0 ? (
                          <tr><td colSpan={6} style={{ textAlign: 'center', padding: 16 }}>No students in this department.</td></tr>
                        ) : (
                          filteredStudents.map((s) => (
                            <tr key={s.studentId}>
                              <td className="tabular-nums">{s.rollNumber}</td>
                              <td className="tabular-nums">{s.studentId}</td>
                              <td><strong>{s.fullName}</strong></td>
                              <td>{s.classId}</td>
                              <td>{s.semester}</td>
                              <td><StatusBadge status={s.status} /></td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : deptOverviewModal.tab === 'faculty' ? (
                <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  <table className="data-table">
                    <thead><tr><th>Name</th><th>Login ID</th><th>Role(s)</th><th>Status</th></tr></thead>
                    <tbody>
                      {deptOverviewModal.faculty.length === 0 ? (
                        <tr><td colSpan={4} style={{ textAlign: 'center', padding: 16 }}>No faculty assigned to this department.</td></tr>
                      ) : (
                        deptOverviewModal.faculty.map((f) => (
                          <tr key={f._id}>
                            <td><strong>{f.displayName}</strong><div className="secondary-text" style={{ fontSize: 11 }}>{f.email}</div></td>
                            <td className="tabular-nums">{f.loginId}</td>
                            <td>{f.roles.join(', ')}</td>
                            <td><StatusBadge status={f.status} /></td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : deptOverviewModal.tab === 'courses' ? (
                <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  <table className="data-table">
                    <thead><tr><th>Code</th><th>Title</th><th>Class</th><th>Sem</th><th>Credits</th><th>Faculty</th></tr></thead>
                    <tbody>
                      {deptOverviewModal.courses.length === 0 ? (
                        <tr><td colSpan={6} style={{ textAlign: 'center', padding: 16 }}>No courses in this department.</td></tr>
                      ) : (
                        deptOverviewModal.courses.map((c) => (
                          <tr key={c._id}>
                            <td className="tabular-nums"><strong>{c.courseCode}</strong></td>
                            <td>{c.title}</td>
                            <td>{c.classId}</td>
                            <td>{c.semester}</td>
                            <td className="tabular-nums">{c.credits}</td>
                            <td>{c.facultyName || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="table-wrap" style={{ maxHeight: 340, overflowY: 'auto' }}>
                  <table className="data-table">
                    <thead><tr><th>Day</th><th>Time</th><th>Course</th><th>Class</th><th>Room</th><th>Faculty</th></tr></thead>
                    <tbody>
                      {deptOverviewModal.timetable.length === 0 ? (
                        <tr><td colSpan={6} style={{ textAlign: 'center', padding: 16 }}>No timetable slots in this department.</td></tr>
                      ) : (
                        deptOverviewModal.timetable.map((t) => (
                          <tr key={t._id}>
                            <td>{t.dayOfWeek}</td>
                            <td className="tabular-nums">{t.startTime}–{t.endTime}</td>
                            <td><strong>{t.courseCode}</strong> {t.courseTitle}</td>
                            <td>{t.classId}</td>
                            <td>{t.room}</td>
                            <td>{t.facultyName || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setDeptOverviewModal(null)}>Close</button>
              </div>
            </div>
          </DialogModal>
        );
      })()}
      {hodAssignModal && (
        <DialogModal
          title={`Assign HOD — ${hodAssignModal.department.name}`}
          onClose={() => { if (!hodAssignModal.busy) setHodAssignModal(null); }}
        >
          <div style={{ display: 'grid', gap: 14 }}>
            {hodAssignModal.error && <InlineNotice tone="error">{hodAssignModal.error}</InlineNotice>}
            <FormField label="Select active Faculty or HOD">
              <select
                className="input"
                value={hodAssignModal.selectedLoginId}
                onChange={(e) => setHodAssignModal((prev) => (prev ? { ...prev, selectedLoginId: e.target.value } : prev))}
                disabled={hodAssignModal.busy}
              >
                <option value="">-- Select Faculty / HOD --</option>
                {hodAssignModal.candidates.map((c) => (
                  <option key={c.loginId} value={c.loginId}>
                    {c.displayName} ({c.loginId})
                  </option>
                ))}
              </select>
            </FormField>
            <div className="modal-actions">
              <button type="button" className="btn" disabled={hodAssignModal.busy} onClick={() => setHodAssignModal(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!hodAssignModal.selectedLoginId || hodAssignModal.busy}
                onClick={() => void submitAssignHod()}
              >
                {hodAssignModal.busy ? 'Assigning…' : 'Assign HOD'}
              </button>
            </div>
          </div>
        </DialogModal>
      )}
      {facultyModal && (
        <DialogModal
          title={`${facultyModal.department.name} (${facultyModal.department.code}) — Faculty`}
          onClose={() => { if (!facultyModal.busy) setFacultyModal(null); }}
        >
          <div style={{ display: 'grid', gap: 14 }}>
            {facultyModal.error && <InlineNotice tone="error">{facultyModal.error}</InlineNotice>}
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <FormField label="Add existing faculty to department">
                  <select
                    className="input"
                    value={facultyModal.selectedLoginId}
                    onChange={(e) => setFacultyModal((prev) => (prev ? { ...prev, selectedLoginId: e.target.value } : prev))}
                    disabled={facultyModal.candidates.length === 0 || facultyModal.busy}
                  >
                    {facultyModal.candidates.length === 0 ? (
                      <option value="">All active faculty already in this department</option>
                    ) : (
                      <>
                        <option value="">-- Select faculty --</option>
                        {facultyModal.candidates.map((c) => (
                          <option key={c._id} value={c.loginId}>
                            {c.displayName} ({c.loginId}) — {c.currentDepartmentCode ? `In ${c.currentDepartmentCode} · Switch` : 'Unassigned'}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </FormField>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!facultyModal.selectedLoginId || facultyModal.busy}
                onClick={() => void updateDepartmentFaculty('add', facultyModal.selectedLoginId)}
              >
                {facultyModal.busy
                  ? 'Updating…'
                  : facultyModal.candidates.find((c) => c.loginId === facultyModal.selectedLoginId)?.currentDepartmentCode
                    ? 'Switch Department'
                    : 'Add'}
              </button>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Login ID</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {facultyModal.members.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', padding: '16px', color: '#52514B' }}>
                        No faculty assigned to this department yet.
                      </td>
                    </tr>
                  ) : (
                    facultyModal.members.map((m) => (
                      <tr key={m._id}>
                        <td>
                          <strong>{m.displayName}</strong>
                          <div className="muted" style={{ fontSize: 11 }}>{m.email}</div>
                        </td>
                        <td className="tabular-nums">{m.loginId}</td>
                        <td><StatusBadge status={m.status} /></td>
                        <td>
                          <button
                            type="button"
                            className="table-action"
                            style={{ color: '#B83232' }}
                            disabled={facultyModal.busy}
                            onClick={() => void updateDepartmentFaculty('remove', m.loginId)}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setFacultyModal(null)}>Close</button>
            </div>
          </div>
        </DialogModal>
      )}
      {modal && (
        <DialogModal title={editing ? 'Edit department' : 'Add department'} onClose={() => setModal(false)}>
          <form onSubmit={save}>
            <div className="form-grid">
              <FormField label="Department name">
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
              </FormField>
              <FormField label="Department code">
                <input className="input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required maxLength={12} pattern="[-A-Z0-9]+" placeholder="e.g. CS2026" />
              </FormField>
              <FormField label="Description" fullWidth>
                <textarea className="input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} />
              </FormField>
            </div>
            <div className="helper">Department records are archived by deactivation. Existing linked academic records are retained.</div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModal(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save department'}</button>
            </div>
          </form>
        </DialogModal>
      )}
    </>
  );
}
