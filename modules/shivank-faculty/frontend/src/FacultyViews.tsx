import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FilterToolbar,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatStrip,
  StatusBadge,
  type StatItem,
} from '../../../../shared/components/src';
import type {
  FacultyTaskCategory,
  FacultyTaskPriority,
  FacultyTaskStatus,
  WorkspaceManifest,
} from '../../shared/contracts';
import { FacultyAppointmentModal, type FacultyAppointmentDto } from './FacultyAppointmentModal';
import StudentAcademicNotesSection from './StudentAcademicNotesSection';

export type ApiRequestFn = <T>(path: string, init?: RequestInit) => Promise<T>;

export type FacultyTaskDto = {
  id: string;
  title: string;
  description: string;
  priority: FacultyTaskPriority;
  category: FacultyTaskCategory;
  status: FacultyTaskStatus;
  assignedByUserId: string;
  assignedByName: string;
  assignedByRole: string;
  assignedByRank: number;
  assignedToUserId: string;
  assignedToName: string;
  assignedToRole: string;
  assignedToRank: number;
  departmentId: string | null;
  classId: string | null;
  dueDate: string | null;
  submissionNote: string;
  reviewNote: string;
  updates: Array<{ authorId: string; authorName: string; authorRole: string; message: string; createdAt: string }>;
  createdAt: string;
  updatedAt: string;
};

type AssignableTarget = {
  id: string;
  loginId: string;
  displayName: string;
  role: string;
  rank: number;
  departmentId: string | null;
  departmentCode: string;
  departmentName: string;
};

type DashboardPayload = {
  persona: WorkspaceManifest['persona'];
  metrics: {
    myOpenTasks: number;
    delegatedOpenTasks: number;
    coursesCount: number;
    studentsCount: number;
    facultyCount: number;
    pendingGatepasses: number;
    todayClassesCount: number;
  };
  recentTasks: FacultyTaskDto[];
  todayClasses: Array<{
    id: string;
    classId: string;
    dayOfWeek: string;
    startTime: string;
    endTime: string;
    courseCode: string;
    courseTitle: string;
    room: string;
    slotType: string;
  }>;
  recentAnnouncements: Array<{
    id: string;
    title: string;
    message: string;
    category: string;
    tone: string;
    publishedAt: string;
  }>;
};

type CourseDto = {
  id: string;
  courseCode: string;
  title: string;
  credits: number;
  departmentCode: string;
  classId: string;
  semester: number;
  facultyName: string;
  syllabusUrl: string;
};

type StudentDto = {
  studentId: string;
  rollNumber: string;
  fullName: string;
  avatarUrl?: string;
  program?: string;
  departmentCode: string;
  classId: string;
  semester: number;
  academicYear: string;
  admissionBatch?: string;
  status: string;
};

type StudentCardData = {
  student: StudentDto & {
    mentorName?: string;
    collegeEmail?: string;
    phone?: string;
    guardianContactName?: string;
    guardianPhone?: string;
  };
  attendance: Array<{
    courseCode: string;
    courseTitle: string;
    semester: number;
    attendedClasses: number;
    totalClasses: number;
    percent: number;
  }>;
  marks: Array<{
    courseCode: string;
    courseTitle: string;
    semester: number;
    assignmentMarks: number;
    sessional1Marks: number;
    sessional2Marks: number;
    pptMarks: number;
    attendancePercent: number;
    attendanceMarks: number;
    grandTotal: number;
    grandMax: number;
  }>;
};

type AttendanceDto = {
  id: string;
  studentId: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  semester: number;
  totalClasses: number;
  attendedClasses: number;
  percentage: number;
};

type DirectoryDto = {
  id: string;
  loginId: string;
  displayName: string;
  email: string;
  role: string;
  rank: number;
  departmentCode: string;
  departmentName: string;
  classIds: string[];
};

type GatepassDto = {
  id: string;
  studentId: string;
  studentName: string;
  classId: string;
  passType: string;
  destination: string;
  reason: string;
  outDate: string;
  returnDate: string;
  status: 'pending' | 'approved' | 'rejected';
  remarks: string;
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function statusTone(status: string): 'ok' | 'warn' | 'bad' | 'info' | 'neutral' {
  if (status === 'completed' || status === 'approved' || status === 'active') return 'ok';
  if (status === 'pending' || status === 'in_progress' || status === 'submitted') return 'info';
  if (status === 'revision_requested') return 'warn';
  if (status === 'rejected' || status === 'cancelled') return 'bad';
  return 'neutral';
}

/**
 * Purpose: Render the adaptive overview dashboard whose KPI strip and operational tables morph based on the user's persona and capabilities.
 * Inputs: api helper, WorkspaceManifest, and onNavigate callback.
 * Outputs: Dashboard JSX element.
 * Side Effects: Fetches GET /api/faculty/dashboard on mount.
 */
export function FacultyDashboardView({
  api,
  manifest,
  onNavigate,
}: {
  api: ApiRequestFn;
  manifest: WorkspaceManifest;
  onNavigate: (id: WorkspaceManifest['navigation'][number]['id'] | 'communication' | 'hod_control') => void;
}) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [deptSummary, setDeptSummary] = useState<Array<{
    departmentId: string;
    code: string;
    name: string;
    hodName: string;
    facultyCount: number;
    coursesCount: number;
    studentsCount: number;
    openTasksCount: number;
    completedTasksCount: number;
    todayAttendanceMarked: number;
  }>>([]);
  const [error, setError] = useState('');
  const [quickQuery, setQuickQuery] = useState('');
  const [quickResults, setQuickResults] = useState<StudentDto[]>([]);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickSearched, setQuickSearched] = useState(false);
  const [myAppointments, setMyAppointments] = useState<FacultyAppointmentDto[]>([]);
  const isMultiDeptRole = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'].includes(manifest.highestRole);

  useEffect(() => {
    let active = true;
    api<{ items?: FacultyAppointmentDto[] }>('/faculty/appointments?status=active')
      .then((res) => { if (active) setMyAppointments(Array.isArray(res?.items) ? res.items.slice(0, 12) : []); })
      .catch(() => { if (active) setMyAppointments([]); });
    return () => { active = false; };
  }, [api]);

  /**
   * Purpose: Perform a lightweight search-first student lookup scoped strictly to the actor's assigned department/class.
   * Inputs: FormEvent from quick lookup bar.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /api/faculty/students?q=... and populates quickResults.
   */
  async function handleQuickStudentSearch(event: FormEvent) {
    event.preventDefault();
    const trimmed = quickQuery.trim();
    if (!trimmed) {
      setQuickResults([]);
      setQuickSearched(false);
      return;
    }
    setQuickBusy(true);
    setQuickSearched(true);
    try {
      const res = await api<{ items?: StudentDto[] }>(`/faculty/students?q=${encodeURIComponent(trimmed)}`);
      setQuickResults(Array.isArray(res?.items) ? res.items.slice(0, 8) : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to search students.');
    } finally {
      setQuickBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    api<DashboardPayload>('/faculty/dashboard')
      .then((res) => { if (active) setData(res); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Could not load overview.'); });
    if (isMultiDeptRole) {
      api<{ items?: typeof deptSummary }>('/faculty/departments/summary')
        .then((res) => { if (active) setDeptSummary(Array.isArray(res?.items) ? res.items : []); })
        .catch(() => { if (active) setDeptSummary([]); });
    }
    return () => { active = false; };
  }, [api, isMultiDeptRole]);

  const stats: StatItem[] = [];
  if (data) {
    stats.push({ label: 'My open tasks', value: data.metrics.myOpenTasks, note: 'Assigned to you' });
    if (manifest.capabilities.tasks.assign) {
      stats.push({ label: 'Delegated tasks', value: data.metrics.delegatedOpenTasks, note: 'Assigned downward' });
    }
    if (manifest.capabilities.directory.read) {
      stats.push({ label: 'Faculty in scope', value: data.metrics.facultyCount, note: manifest.scopeSummary });
    }
    if (manifest.capabilities.courses.read) {
      stats.push({ label: 'Active courses', value: data.metrics.coursesCount, note: 'Within your scope' });
    }
    if (manifest.capabilities.students.read) {
      stats.push({ label: 'Students', value: data.metrics.studentsCount, note: 'Active roster' });
    }
    if (manifest.capabilities.gatepasses.read) {
      stats.push({ label: 'Pending gate passes', value: data.metrics.pendingGatepasses, note: 'Awaiting review' });
    }
    if (manifest.capabilities.timetable.read && !manifest.capabilities.directory.read) {
      stats.push({ label: 'Classes today', value: data.metrics.todayClassesCount, note: 'Scheduled slots' });
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={`Faculty Portal · ${manifest.personaLabel}`}
        title="Overview"
        subtitle={`Role: ${manifest.highestRole.replaceAll('_', ' ')} (Rank ${manifest.hierarchyRank}) · Scope: ${manifest.scopeSummary}`}
      />
      {error && <InlineNotice tone="warning" title="Load error">{error}</InlineNotice>}
      {manifest.isAdminInspection && (
        <InlineNotice tone="info" title="Admin inspection mode">
          You are viewing the Faculty Portal with direct IT Cell Admin access. All sensitive operations are audited.
        </InlineNotice>
      )}

      <div className="todays-focus-strip" aria-label="Today's quick actions">
        <div>
          <div className="todays-focus-label">Today&apos;s Focus</div>
          <div className="secondary-text" style={{ fontSize: 12.5 }}>
            {['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(manifest.highestRole)
              ? 'Manage your department, courses, approvals, or start attendance in one click.'
              : `${data?.metrics.todayClassesCount ?? 0} class(es) scheduled · Start QR attendance or message your class directly.`}
          </div>
        </div>
        <div className="todays-focus-actions">
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onNavigate('attendance')}>
            Start QR Attendance
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('communication')}>
            Send Class Notice
          </button>
          {['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(manifest.highestRole) && (
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('hod_control')}>
              Open My Department
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => onNavigate('timetable')}>
            Timetable
          </button>
        </div>
      </div>

      {manifest.capabilities.students.read && (
        <div style={{ marginBottom: 16 }}>
          <SectionBlock
            title="Quick Student Search"
            caption={`Scoped to ${manifest.scopeSummary} — type a Student ID, Roll No, or Name to look up records instantly`}
          >
            <form onSubmit={(e) => { void handleQuickStudentSearch(e); }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 220 }}
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Search Student ID, Roll No, or Name…"
              />
              <button type="submit" className="btn btn-primary" disabled={quickBusy}>
                {quickBusy ? 'Searching…' : 'Search'}
              </button>
              <button type="button" className="btn" onClick={() => onNavigate('students')}>
                Open Roster
              </button>
            </form>
            {quickSearched && (
              <div style={{ marginTop: 12 }}>
                {quickResults.length === 0 ? (
                  <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                    No matching students found in your assigned scope.
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Roll No</th>
                          <th>Student ID</th>
                          <th>Name</th>
                          <th>Class</th>
                          <th>Sem</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {quickResults.map((s) => (
                          <tr key={s.studentId}>
                            <td className="tabular-nums">{s.rollNumber}</td>
                            <td className="tabular-nums">{s.studentId}</td>
                            <td><strong>{s.fullName}</strong></td>
                            <td>{s.classId}</td>
                            <td>{s.semester}</td>
                            <td><StatusBadge tone={statusTone(s.status)}>{s.status}</StatusBadge></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </SectionBlock>
        </div>
      )}
      {stats.length > 0 && <StatStrip items={stats.slice(0, 4)} />}
      {myAppointments.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <SectionBlock
            title={isMultiDeptRole || manifest.highestRole === 'HOD' ? 'Active department appointments' : 'My appointed duties & classes'}
            caption={`${myAppointments.length} active appointment(s)`}
          >
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {myAppointments.map((a) => (
                <div
                  key={a.id}
                  style={{
                    padding: '6px 10px',
                    border: '1px solid var(--border-grid)',
                    background: 'var(--bg-paper)',
                    fontSize: 12,
                  }}
                >
                  <strong>{a.title}</strong>
                  {a.classId ? <span className="muted"> · {a.classId}</span> : null}
                  {a.facultyName ? <span className="muted"> · {a.facultyName}</span> : null}
                </div>
              ))}
            </div>
          </SectionBlock>
        </div>
      )}

      {isMultiDeptRole && deptSummary.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <SectionBlock
            title="Department-wise overview"
            caption={`Comparing ${deptSummary.length} assigned department(s) side-by-side`}
            flushBody
          >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Department</th>
                    <th>HOD</th>
                    <th>Faculty</th>
                    <th>Courses</th>
                    <th>Students</th>
                    <th>Open Tasks</th>
                    <th>Completed</th>
                    <th>Attendance Today</th>
                  </tr>
                </thead>
                <tbody>
                  {deptSummary.map((d) => (
                    <tr key={d.departmentId}>
                      <td><strong>{d.code}</strong><div className="muted" style={{ fontSize: 11 }}>{d.name}</div></td>
                      <td>{d.hodName}</td>
                      <td className="tabular-nums">{d.facultyCount}</td>
                      <td className="tabular-nums">{d.coursesCount}</td>
                      <td className="tabular-nums">{d.studentsCount}</td>
                      <td className="tabular-nums">{d.openTasksCount}</td>
                      <td className="tabular-nums">{d.completedTasksCount}</td>
                      <td className="tabular-nums">{d.todayAttendanceMarked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionBlock>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, marginTop: 16 }}>
        <SectionBlock
          title="Recent work tasks"
          caption="Tasks assigned to you or delegated down the hierarchy"
          action={<button type="button" className="btn ghost" onClick={() => onNavigate('tasks')}>Open tasks</button>}
          flushBody
        >
          {!data || data.recentTasks.length === 0 ? (
            <EmptyState title="No tasks yet" description="Assigned or delegated tasks will appear here." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Task</th><th>Priority</th><th>Status</th><th>Due</th></tr>
                </thead>
                <tbody>
                  {data.recentTasks.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.title}</strong>
                        <div className="muted" style={{ fontSize: 12 }}>{t.assignedByName} → {t.assignedToName}</div>
                      </td>
                      <td>{t.priority}</td>
                      <td><StatusBadge tone={statusTone(t.status)}>{t.status.replaceAll('_', ' ')}</StatusBadge></td>
                      <td className="tabular-nums">{formatDate(t.dueDate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>

        {manifest.capabilities.timetable.read && (
          <SectionBlock
            title="Today's schedule"
            caption="Scoped lecture, tutorial, and lab slots"
            action={<button type="button" className="btn ghost" onClick={() => onNavigate('timetable')}>Full timetable</button>}
            flushBody
          >
            {!data || data.todayClasses.length === 0 ? (
              <EmptyState title="No classes today" description="No timetable slots are scheduled for today." />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Time</th><th>Course</th><th>Class</th><th>Room</th></tr></thead>
                  <tbody>
                    {data.todayClasses.map((s) => (
                      <tr key={s.id}>
                        <td className="tabular-nums">{s.startTime}–{s.endTime}</td>
                        <td><strong>{s.courseCode}</strong><div className="muted" style={{ fontSize: 12 }}>{s.courseTitle}</div></td>
                        <td>{s.classId}</td>
                        <td>{s.room}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionBlock>
        )}
      </div>
    </>
  );
}

/**
 * Purpose: Manage faculty work tasks with strict hierarchy-enforced delegation (only strictly lower-rank recipients returned by backend).
 * Inputs: api helper, WorkspaceManifest, current userId, and onToast callback.
 * Outputs: Tasks workspace JSX element.
 * Side Effects: Fetches tasks & assignable targets; executes task create/status/update/archive API calls.
 */
export function FacultyTasksView({
  api,
  manifest,
  currentUserId,
  onToast,
}: {
  api: ApiRequestFn;
  manifest: WorkspaceManifest;
  currentUserId: string;
  onToast: (msg: string) => void;
}) {
  const canAssign = Boolean(manifest.capabilities.tasks.assign);
  const canDeptView = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(manifest.highestRole);
  const [scope, setScope] = useState<'assigned_to_me' | 'assigned_by_me' | 'department'>('assigned_to_me');
  const [tasks, setTasks] = useState<FacultyTaskDto[]>([]);
  const [targets, setTargets] = useState<AssignableTarget[]>([]);
  const [error, setError] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  const [activeTask, setActiveTask] = useState<FacultyTaskDto | null>(null);
  const [updateMsg, setUpdateMsg] = useState('');
  const [form, setForm] = useState({
    title: '',
    description: '',
    priority: 'medium' as FacultyTaskPriority,
    category: 'academic' as FacultyTaskCategory,
    assignedToUserId: '',
    dueDate: '',
  });

  const load = useCallback(async () => {
    try {
      setError('');
      const res = await api<{ items: FacultyTaskDto[] }>(`/faculty/tasks?scope=${scope}`);
      setTasks(res.items);
      if (canAssign) {
        const tgt = await api<{ items: AssignableTarget[] }>('/faculty/tasks/assignable-targets');
        setTargets(tgt.items);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tasks.');
    }
  }, [api, scope, canAssign]);

  useEffect(() => { void load(); }, [load]);

  async function handleAssign(event: FormEvent) {
    event.preventDefault();
    try {
      await api('/faculty/tasks', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          dueDate: form.dueDate || undefined,
        }),
      });
      setAssignOpen(false);
      setForm({ title: '', description: '', priority: 'medium', category: 'academic', assignedToUserId: '', dueDate: '' });
      onToast('Task assigned successfully.');
      setScope('assigned_by_me');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not assign task.');
    }
  }

  async function handleStatus(taskId: string, status: FacultyTaskStatus) {
    try {
      const updated = await api<FacultyTaskDto>(`/faculty/tasks/${taskId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setActiveTask(updated);
      onToast(`Task marked ${status.replaceAll('_', ' ')}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    }
  }

  async function handleAddUpdate(event: FormEvent) {
    event.preventDefault();
    if (!activeTask || updateMsg.trim().length < 2) return;
    try {
      const updated = await api<FacultyTaskDto>(`/faculty/tasks/${activeTask.id}/updates`, {
        method: 'POST',
        body: JSON.stringify({ message: updateMsg.trim() }),
      });
      setActiveTask(updated);
      setUpdateMsg('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post update.');
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Work & Delegation"
        title="Work Tasks"
        subtitle="Strict hierarchy rule: higher-rank faculty can assign tasks only to lower-rank faculty/staff within scope."
        actions={canAssign ? (
          <button type="button" className="btn primary" onClick={() => setAssignOpen(true)}>
            Assign Work
          </button>
        ) : undefined}
      />
      {error && <InlineNotice tone="warning" title="Task error">{error}</InlineNotice>}
      <FilterToolbar
        left={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className={`btn ${scope === 'assigned_to_me' ? 'primary' : 'ghost'}`} onClick={() => setScope('assigned_to_me')}>Assigned to me</button>
            {canAssign && (
              <button type="button" className={`btn ${scope === 'assigned_by_me' ? 'primary' : 'ghost'}`} onClick={() => setScope('assigned_by_me')}>Delegated by me</button>
            )}
            {canDeptView && (
              <button type="button" className={`btn ${scope === 'department' ? 'primary' : 'ghost'}`} onClick={() => setScope('department')}>Department overview</button>
            )}
          </div>
        )}
      />
      <SectionBlock title="Task ledger" caption={`${tasks.length} task(s)`} flushBody>
        {tasks.length === 0 ? (
          <EmptyState title="No tasks in this view" description="Switch tabs or assign work to lower-rank faculty." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>Title</th><th>Assigned By</th><th>Assigned To</th><th>Priority</th><th>Status</th><th>Due</th><th /></tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td><strong>{task.title}</strong><div className="muted" style={{ fontSize: 12 }}>{task.category}</div></td>
                    <td>{task.assignedByName}<div className="muted" style={{ fontSize: 12 }}>{task.assignedByRole}</div></td>
                    <td>{task.assignedToName}<div className="muted" style={{ fontSize: 12 }}>{task.assignedToRole}</div></td>
                    <td>{task.priority}</td>
                    <td><StatusBadge tone={statusTone(task.status)}>{task.status.replaceAll('_', ' ')}</StatusBadge></td>
                    <td className="tabular-nums">{formatDate(task.dueDate)}</td>
                    <td><button type="button" className="btn ghost" onClick={() => setActiveTask(task)}>Manage</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>

      {assignOpen && (
        <DialogModal title="Assign Work" subtitle="Only strictly lower-rank recipients within your scope are listed." onClose={() => setAssignOpen(false)}>
          <form onSubmit={(e) => { void handleAssign(e); }} style={{ display: 'grid', gap: 12 }}>
            <FormField label="Recipient">
              <select
                required
                value={form.assignedToUserId}
                onChange={(e) => setForm((prev) => ({ ...prev, assignedToUserId: e.target.value }))}
              >
                <option value="">Select lower-rank faculty/staff</option>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName} — {t.role} (Rank {t.rank}){t.departmentCode ? ` · ${t.departmentCode}` : ''}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Task title">
              <input required minLength={3} maxLength={160} value={form.title} onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))} />
            </FormField>
            <FormField label="Instructions">
              <textarea rows={3} maxLength={1500} value={form.description} onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))} />
            </FormField>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <FormField label="Priority">
                <select value={form.priority} onChange={(e) => setForm((prev) => ({ ...prev, priority: e.target.value as FacultyTaskPriority }))}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </FormField>
              <FormField label="Category">
                <select value={form.category} onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value as FacultyTaskCategory }))}>
                  <option value="academic">Academic</option>
                  <option value="attendance">Attendance</option>
                  <option value="exam">Exam</option>
                  <option value="department">Department</option>
                  <option value="admin">Admin</option>
                  <option value="general">General</option>
                </select>
              </FormField>
              <FormField label="Due date">
                <input type="date" value={form.dueDate} onChange={(e) => setForm((prev) => ({ ...prev, dueDate: e.target.value }))} />
              </FormField>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn ghost" onClick={() => setAssignOpen(false)}>Cancel</button>
              <button type="submit" className="btn primary" disabled={targets.length === 0}>Assign task</button>
            </div>
          </form>
        </DialogModal>
      )}

      {activeTask && (
        <DialogModal title={activeTask.title} subtitle={`${activeTask.assignedByName} (${activeTask.assignedByRole}) → ${activeTask.assignedToName} (${activeTask.assignedToRole})`} onClose={() => setActiveTask(null)}>
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <StatusBadge tone={statusTone(activeTask.status)}>{activeTask.status.replaceAll('_', ' ')}</StatusBadge>
              <span className="muted" style={{ fontSize: 13 }}>Priority: {activeTask.priority} · Due: {formatDate(activeTask.dueDate)}</span>
            </div>
            {activeTask.description && <p style={{ margin: 0 }}>{activeTask.description}</p>}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(activeTask.assignedToUserId === currentUserId || manifest.isAdminInspection) && (
                <>
                  <button type="button" className="btn ghost" onClick={() => { void handleStatus(activeTask.id, 'in_progress'); }}>Start Work</button>
                  <button type="button" className="btn primary" onClick={() => { void handleStatus(activeTask.id, 'submitted'); }}>Submit</button>
                </>
              )}
              {(activeTask.assignedByUserId === currentUserId || manifest.hierarchyRank > activeTask.assignedByRank || manifest.isAdminInspection) && (
                <>
                  <button type="button" className="btn primary" onClick={() => { void handleStatus(activeTask.id, 'completed'); }}>Approve & Complete</button>
                  <button type="button" className="btn ghost" onClick={() => { void handleStatus(activeTask.id, 'revision_requested'); }}>Request Revision</button>
                  <button type="button" className="btn ghost" onClick={() => { void handleStatus(activeTask.id, 'cancelled'); }}>Cancel Task</button>
                </>
              )}
            </div>

            <SectionBlock title="Activity log" caption={`${activeTask.updates.length} update(s)`}>
              <div style={{ display: 'grid', gap: 8, maxHeight: 180, overflowY: 'auto' }}>
                {activeTask.updates.map((u, idx) => (
                  <div key={`${u.createdAt}-${idx}`} style={{ borderBottom: '1px solid var(--border-grid)', paddingBottom: 6 }}>
                    <div style={{ fontSize: 12 }}><strong>{u.authorName}</strong> · {u.authorRole} · {formatDate(u.createdAt)}</div>
                    <div style={{ fontSize: 13 }}>{u.message}</div>
                  </div>
                ))}
              </div>
              <form onSubmit={(e) => { void handleAddUpdate(e); }} style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <input
                  style={{ flex: 1 }}
                  placeholder="Add a progress note..."
                  value={updateMsg}
                  onChange={(e) => setUpdateMsg(e.target.value)}
                />
                <button type="submit" className="btn ghost">Post</button>
              </form>
            </SectionBlock>
          </div>
        </DialogModal>
      )}
    </>
  );
}

type FacultyDetailDto = {
  profile: {
    id: string;
    loginId: string;
    displayName: string;
    email: string;
    role: string;
    departmentCode: string;
    departmentName: string;
  };
  courses: Array<{ id: string; courseCode: string; title: string; classId: string; semester: number; credits: number }>;
  students: Array<{ studentId: string; rollNumber: string; fullName: string; classId: string; semester: number }>;
  tasks: Array<{ id: string; title: string; status: string; priority: string; assignedByName: string; assignedToName: string; dueDate: string | null }>;
  attendanceSessions: Array<{
    id: string;
    date: string;
    courseCode: string;
    courseTitle: string;
    classId: string;
    section: string;
    markedAt: string | null;
    markedTimeLabel: string;
    presentCount: number;
    absentCount: number;
    lateCount: number;
    isSundayMaintenance: boolean;
  }>;
};

type AttendanceMonitorDto = {
  date: string;
  dayOfWeek: string;
  summary: { totalScheduled: number; takenCount: number; pendingCount: number };
  items: Array<{
    key: string;
    courseCode: string;
    courseTitle: string;
    classId: string;
    section: string;
    facultyName: string;
    scheduledTime: string;
    status: 'taken' | 'pending';
    markedByName: string;
    markedAt: string | null;
    markedTimeLabel: string;
    presentCount: number;
    absentCount: number;
    lateCount: number;
    isSundayMaintenance: boolean;
  }>;
};

/**
 * Purpose: Display searchable department-scoped Faculty & Staff cards where HOD/Dean/Principal/Admin can tap any card
 * to inspect courses, students, tasks (kaam), and attendance logs, plus a live Department Daily Attendance Monitor.
 * Inputs: api helper, search query, and WorkspaceManifest.
 * Outputs: Interactive Directory & Compliance Monitor JSX element.
 * Side Effects: Fetches /api/faculty/directory, /directory/:id/detail, and /attendance/monitor.
 */
export function FacultyDirectoryView({
  api,
  searchQuery,
  manifest,
}: {
  api: ApiRequestFn;
  searchQuery: string;
  manifest: WorkspaceManifest;
}) {
  const canInspect = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(manifest.highestRole);
  const [items, setItems] = useState<DirectoryDto[]>([]);
  const [localSearch, setLocalSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [error, setError] = useState('');
  const [appointTarget, setAppointTarget] = useState<{ id: string; displayName: string; loginId: string } | null>(null);
  const [appointmentsByFaculty, setAppointmentsByFaculty] = useState<Map<string, FacultyAppointmentDto[]>>(new Map());
  const [apptTick, setApptTick] = useState(0);

  useEffect(() => {
    if (!canInspect) return;
    let active = true;
    api<{ items: FacultyAppointmentDto[] }>('/faculty/appointments?status=active')
      .then((res) => {
        if (!active) return;
        const grouped = new Map<string, FacultyAppointmentDto[]>();
        for (const a of res.items) {
          const list = grouped.get(a.facultyUserId) ?? [];
          list.push(a);
          grouped.set(a.facultyUserId, list);
        }
        setAppointmentsByFaculty(grouped);
      })
      .catch(() => { if (active) setAppointmentsByFaculty(new Map()); });
    return () => { active = false; };
  }, [api, canInspect, apptTick]);
  const [detail, setDetail] = useState<FacultyDetailDto | null>(null);
  const [detailTab, setDetailTab] = useState<'courses' | 'students' | 'tasks' | 'attendance'>('courses');
  const [detailLoading, setDetailLoading] = useState(false);

  const [monitorDate, setMonitorDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [monitor, setMonitor] = useState<AttendanceMonitorDto | null>(null);

  const effectiveQuery = (localSearch || searchQuery).trim();
  const departmentOptions = Array.from(
    new Map(items.filter((m) => m.departmentCode).map((m) => [m.departmentCode, m.departmentName || m.departmentCode])).entries(),
  );
  const visibleItems = deptFilter ? items.filter((m) => m.departmentCode === deptFilter) : items;

  useEffect(() => {
    let active = true;
    const qs = effectiveQuery ? `?q=${encodeURIComponent(effectiveQuery)}` : '';
    api<{ items: DirectoryDto[] }>(`/faculty/directory${qs}`)
      .then((res) => { if (active) setItems(res.items); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Failed to load directory.'); });
    return () => { active = false; };
  }, [api, effectiveQuery]);

  useEffect(() => {
    if (!canInspect) return;
    let active = true;
    api<AttendanceMonitorDto>(`/faculty/attendance/monitor?date=${encodeURIComponent(monitorDate)}`)
      .then((res) => { if (active) setMonitor(res); })
      .catch(() => { if (active) setMonitor(null); });
    return () => { active = false; };
  }, [api, canInspect, monitorDate]);

  async function openFacultyCard(userId: string) {
    if (!canInspect) return;
    setDetailLoading(true);
    setError('');
    setDetailTab('courses');
    try {
      const res = await api<FacultyDetailDto>(`/faculty/directory/${userId}/detail`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load faculty member details.');
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Department Supervision"
        title="Faculty Directory"
        subtitle={canInspect ? 'Search and tap any faculty card to inspect assigned courses, students, tasks, and attendance logs.' : 'Active faculty and staff within your authorized scope.'}
      />
      {error && <InlineNotice tone="warning" title="Directory error">{error}</InlineNotice>}

      <FilterToolbar
        left={(
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              style={{ minWidth: 260 }}
              placeholder="Search faculty by name, ID, or email..."
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
            />
            {departmentOptions.length > 1 && (
              <select
                aria-label="Filter by department"
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
              >
                <option value="">All assigned departments</option>
                {departmentOptions.map(([code, name]) => (
                  <option key={code} value={code}>{code} — {name}</option>
                ))}
              </select>
            )}
          </div>
        )}
      />

      <SectionBlock title="Active faculty members" caption={`${visibleItems.length} member(s)${deptFilter ? ` in ${deptFilter}` : ' in scope'}`}>
        {visibleItems.length === 0 ? (
          <EmptyState title="No faculty records" description="No active faculty accounts matched your search." />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
            {visibleItems.map((m) => {
              const memberAppts = appointmentsByFaculty.get(m.id) ?? [];
              return (
                <div
                  key={m.id}
                  style={{
                    textAlign: 'left',
                    padding: 14,
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-grid)',
                    display: 'grid',
                    gap: 6,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => { void openFacultyCard(m.id); }}
                    style={{
                      textAlign: 'left',
                      padding: 0,
                      border: 0,
                      background: 'transparent',
                      cursor: canInspect ? 'pointer' : 'default',
                      display: 'grid',
                      gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong>{m.displayName}</strong>
                      <StatusBadge status={m.role.replaceAll('_', ' ')} tone="neutral" />
                    </div>
                    <div className="muted tabular-nums" style={{ fontSize: 12 }}>{m.loginId} · Rank {m.rank}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{m.departmentCode || 'College-wide'}</div>
                    {memberAppts.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                        {memberAppts.slice(0, 3).map((a) => (
                          <span
                            key={a.id}
                            style={{
                              fontSize: 10,
                              padding: '2px 6px',
                              border: '1px solid var(--border-grid)',
                              background: 'var(--bg-paper)',
                              color: 'var(--ink-primary)',
                            }}
                          >
                            {a.title}{a.classId ? ` · ${a.classId}` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                    {canInspect && (
                      <div style={{ fontSize: 11, color: 'var(--accent-academic)', fontWeight: 600 }}>
                        Tap to inspect courses, students &amp; attendance →
                      </div>
                    )}
                  </button>
                  {canInspect && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--border-grid)', paddingTop: 6, marginTop: 2 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setAppointTarget({ id: m.id, displayName: m.displayName, loginId: m.loginId })}
                      >
                        Appoint / Duties
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SectionBlock>
      {appointTarget && (
        <FacultyAppointmentModal
          api={api}
          faculty={appointTarget}
          onClose={() => setAppointTarget(null)}
          onUpdated={() => setApptTick((t) => t + 1)}
        />
      )}

      {canInspect && (
        <div style={{ marginTop: 16 }}>
          <SectionBlock
            title="Department daily attendance log"
            caption={monitor ? `${monitor.summary.takenCount} taken · ${monitor.summary.pendingCount} pending (${monitor.dayOfWeek})` : 'Track which teacher took attendance and at what time'}
            action={(
              <input
                type="date"
                aria-label="Attendance monitor date"
                value={monitorDate}
                onChange={(e) => setMonitorDate(e.target.value)}
              />
            )}
            flushBody
          >
            {!monitor || monitor.items.length === 0 ? (
              <EmptyState title="No lectures or sessions on this date" description="Pick another date to check faculty attendance compliance." />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Course</th>
                      <th>Class</th>
                      <th>Teacher</th>
                      <th>Scheduled</th>
                      <th>Status</th>
                      <th>Marked Time (IST)</th>
                      <th>P / A / L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monitor.items.map((item) => (
                      <tr key={item.key}>
                        <td><strong>{item.courseCode}</strong><div className="muted" style={{ fontSize: 11 }}>{item.courseTitle}</div></td>
                        <td>{item.classId}-{item.section}</td>
                        <td>{item.markedByName || item.facultyName}</td>
                        <td className="tabular-nums">{item.scheduledTime}</td>
                        <td>
                          <StatusBadge tone={item.status === 'taken' ? 'ok' : 'warn'}>
                            {item.status === 'taken' ? (item.isSundayMaintenance ? 'Taken (Sun)' : 'Taken') : 'Pending'}
                          </StatusBadge>
                        </td>
                        <td className="tabular-nums">{item.markedTimeLabel || '—'}</td>
                        <td className="tabular-nums">
                          {item.status === 'taken' ? `${item.presentCount} / ${item.absentCount} / ${item.lateCount}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionBlock>
        </div>
      )}

      {detailLoading && (
        <div className="muted" style={{ marginTop: 12 }}>Loading faculty inspection details…</div>
      )}

      {detail && (
        <DialogModal
          title={detail.profile.displayName}
          subtitle={`${detail.profile.role.replaceAll('_', ' ')} · ${detail.profile.loginId} · ${detail.profile.departmentName || detail.profile.departmentCode || 'College-wide'}`}
          onClose={() => setDetail(null)}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button type="button" className={`btn ${detailTab === 'courses' ? 'primary' : 'ghost'}`} onClick={() => setDetailTab('courses')}>Courses ({detail.courses.length})</button>
            <button type="button" className={`btn ${detailTab === 'students' ? 'primary' : 'ghost'}`} onClick={() => setDetailTab('students')}>Students ({detail.students.length})</button>
            <button type="button" className={`btn ${detailTab === 'tasks' ? 'primary' : 'ghost'}`} onClick={() => setDetailTab('tasks')}>Tasks ({detail.tasks.length})</button>
            <button type="button" className={`btn ${detailTab === 'attendance' ? 'primary' : 'ghost'}`} onClick={() => setDetailTab('attendance')}>Attendance Logs ({detail.attendanceSessions.length})</button>
          </div>

          {detailTab === 'courses' && (
            detail.courses.length === 0 ? <EmptyState title="No courses bound" description="No courses are currently assigned in your department." /> : (
              <div className="table-wrap"><table className="data-table"><thead><tr><th>Code</th><th>Title</th><th>Class</th><th>Sem</th></tr></thead><tbody>
                {detail.courses.map((c) => <tr key={c.id}><td><strong>{c.courseCode}</strong></td><td>{c.title}</td><td>{c.classId}</td><td>{c.semester}</td></tr>)}
              </tbody></table></div>
            )
          )}

          {detailTab === 'students' && (
            detail.students.length === 0 ? <EmptyState title="No students" description="No active students found in this faculty member’s classes." /> : (
              <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto' }}><table className="data-table"><thead><tr><th>Roll No</th><th>Student ID</th><th>Name</th><th>Class</th></tr></thead><tbody>
                {detail.students.map((s) => <tr key={s.studentId}><td className="tabular-nums">{s.rollNumber}</td><td className="tabular-nums">{s.studentId}</td><td><strong>{s.fullName}</strong></td><td>{s.classId}</td></tr>)}
              </tbody></table></div>
            )
          )}

          {detailTab === 'tasks' && (
            detail.tasks.length === 0 ? <EmptyState title="No tasks" description="No tasks recorded for this faculty member." /> : (
              <div className="table-wrap"><table className="data-table"><thead><tr><th>Task</th><th>Flow</th><th>Status</th><th>Due</th></tr></thead><tbody>
                {detail.tasks.map((t) => <tr key={t.id}><td><strong>{t.title}</strong></td><td style={{ fontSize: 12 }}>{t.assignedByName} → {t.assignedToName}</td><td><StatusBadge tone={statusTone(t.status)}>{t.status.replaceAll('_', ' ')}</StatusBadge></td><td className="tabular-nums">{formatDate(t.dueDate)}</td></tr>)}
              </tbody></table></div>
            )
          )}

          {detailTab === 'attendance' && (
            detail.attendanceSessions.length === 0 ? <EmptyState title="No attendance taken yet" description="No daily attendance sessions recorded by this faculty member." /> : (
              <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Course</th><th>Class</th><th>Marked Time (IST)</th><th>P / A / L</th></tr></thead><tbody>
                {detail.attendanceSessions.map((a) => (
                  <tr key={a.id}>
                    <td className="tabular-nums">{a.date}</td>
                    <td><strong>{a.courseCode || 'Course'}</strong></td>
                    <td>{a.classId}-{a.section}</td>
                    <td className="tabular-nums">{a.markedTimeLabel || '—'}{a.isSundayMaintenance ? ' (Sun)' : ''}</td>
                    <td className="tabular-nums">{a.presentCount} / {a.absentCount} / {a.lateCount}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )
          )}
        </DialogModal>
      )}
    </>
  );
}

/**
 * Purpose: Render scoped academic lists (courses, timetable, students, attendance, assignments, announcements, gatepasses, reports).
 * Inputs: Active resource ID, api helper, WorkspaceManifest, and onToast callback.
 * Outputs: Appropriate view JSX element.
 * Side Effects: Fetches the corresponding /api/faculty/* endpoint and handles allowed write actions.
 */
export function FacultyScopedResourceView({
  resource,
  api,
  manifest,
  searchQuery,
  onToast,
}: {
  resource: 'courses' | 'timetable' | 'students' | 'attendance' | 'assignments' | 'announcements' | 'gatepasses' | 'reports';
  api: ApiRequestFn;
  manifest: WorkspaceManifest;
  searchQuery: string;
  onToast: (msg: string) => void;
}) {
  const [courses, setCourses] = useState<CourseDto[]>([]);
  const [students, setStudents] = useState<StudentDto[]>([]);
  const [attendance, setAttendance] = useState<AttendanceDto[]>([]);
  const [gatepasses, setGatepasses] = useState<GatepassDto[]>([]);
  const [timetable, setTimetable] = useState<DashboardPayload['todayClasses']>([]);
  const [announcements, setAnnouncements] = useState<DashboardPayload['recentAnnouncements']>([]);
  const [assignments, setAssignments] = useState<Array<{ id: string; courseCode: string; classId: string; title: string; dueDate: string; maxMarks: number }>>([]);
  const [report, setReport] = useState<{ scopeSummary: string; studentsCount: number; coursesCount: number; pendingGatepasses: number; tasks: Record<string, number> } | null>(null);
  const [selectedCard, setSelectedCard] = useState<StudentCardData | null>(null);
  const [cardLoading, setCardLoading] = useState(false);
  const [error, setError] = useState('');

  const [noticeForm, setNoticeForm] = useState({ title: '', message: '', category: 'academic', audienceScope: 'department' });

  const load = useCallback(async () => {
    try {
      setError('');
      if (resource === 'courses') setCourses((await api<{ items: CourseDto[] }>('/faculty/courses')).items);
      if (resource === 'timetable') setTimetable((await api<{ items: DashboardPayload['todayClasses'] }>('/faculty/timetable')).items);
      if (resource === 'students') {
        const qs = searchQuery ? `?q=${encodeURIComponent(searchQuery)}` : '';
        setStudents((await api<{ items: StudentDto[] }>(`/faculty/students${qs}`)).items);
      }
      if (resource === 'attendance') setAttendance((await api<{ items: AttendanceDto[] }>('/faculty/attendance')).items);
      if (resource === 'assignments') setAssignments((await api<{ items: typeof assignments }>('/faculty/assignments')).items);
      if (resource === 'announcements') setAnnouncements((await api<{ items: DashboardPayload['recentAnnouncements'] }>('/faculty/announcements')).items);
      if (resource === 'gatepasses') setGatepasses((await api<{ items: GatepassDto[] }>('/faculty/gatepasses')).items);
      if (resource === 'reports') setReport(await api<NonNullable<typeof report>>('/faculty/reports/summary'));
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load ${resource}.`);
    }
  }, [api, resource, searchQuery]);

  useEffect(() => { void load(); }, [load]);

  async function decideGatepass(id: string, status: 'approved' | 'rejected') {
    try {
      await api(`/faculty/gatepasses/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      onToast(`Gate pass ${status}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    }
  }

  async function publishNotice(event: FormEvent) {
    event.preventDefault();
    try {
      await api('/faculty/announcements', { method: 'POST', body: JSON.stringify(noticeForm) });
      setNoticeForm({ title: '', message: '', category: 'academic', audienceScope: 'department' });
      onToast('Announcement published.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publish failed.');
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Faculty Workspace"
        title={resource.charAt(0).toUpperCase() + resource.slice(1)}
        subtitle={`Scoped to: ${manifest.scopeSummary}`}
      />
      {error && <InlineNotice tone="warning" title="Error">{error}</InlineNotice>}

      {resource === 'courses' && (
        <SectionBlock title="Course offerings" caption={`${courses.length} course(s)`} flushBody>
          {courses.length === 0 ? <EmptyState title="No courses" description="No courses found in your scope." /> : (
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Code</th><th>Title</th><th>Class</th><th>Sem</th><th>Credits</th><th>Faculty</th></tr></thead><tbody>
              {courses.map((c) => <tr key={c.id}><td><strong>{c.courseCode}</strong></td><td>{c.title}</td><td>{c.classId}</td><td>{c.semester}</td><td>{c.credits}</td><td>{c.facultyName}</td></tr>)}
            </tbody></table></div>
          )}
        </SectionBlock>
      )}

      {resource === 'timetable' && (
        <SectionBlock title="Weekly timetable" caption={`${timetable.length} slot(s)`} flushBody>
          {timetable.length === 0 ? <EmptyState title="No timetable slots" description="No schedule slots are assigned." /> : (
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Day</th><th>Time</th><th>Course</th><th>Class</th><th>Room</th><th>Type</th></tr></thead><tbody>
              {timetable.map((s) => <tr key={s.id}><td>{s.dayOfWeek}</td><td className="tabular-nums">{s.startTime}–{s.endTime}</td><td><strong>{s.courseCode}</strong> {s.courseTitle}</td><td>{s.classId}</td><td>{s.room}</td><td>{s.slotType}</td></tr>)}
            </tbody></table></div>
          )}
        </SectionBlock>
      )}

      {resource === 'students' && (
        <SectionBlock title="Student roster" caption={`${students.length} assigned student(s) · Click any student for full non-sensitive bio-data card`} flushBody>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Photo</th>
                  <th>Roll No</th>
                  <th>Student ID</th>
                  <th>Name</th>
                  <th>Class</th>
                  <th>Sem</th>
                  <th>Status</th>
                  <th>Card</th>
                </tr>
              </thead>
              <tbody>
                {students.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '24px 16px', color: '#52514B' }}>
                      No students assigned to your classes yet. Students appear here only when an HOD, Dean, or Admin assigns you a class, section, or subject.
                    </td>
                  </tr>
                ) : (
                  students.map((s) => {
                    const initials = s.fullName.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
                    return (
                      <tr key={s.studentId}>
                        <td>
                          {s.avatarUrl ? (
                            <img
                              src={s.avatarUrl}
                              alt={s.fullName}
                              style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : (
                            <span className="mini-avatar" aria-hidden="true">{initials || 'S'}</span>
                          )}
                        </td>
                        <td className="tabular-nums">{s.rollNumber}</td>
                        <td className="tabular-nums">{s.studentId}</td>
                        <td><strong>{s.fullName}</strong></td>
                        <td>{s.classId}</td>
                        <td>{s.semester}</td>
                        <td><StatusBadge tone={statusTone(s.status)}>{s.status}</StatusBadge></td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={cardLoading}
                            onClick={() => {
                              setCardLoading(true);
                              setError('');
                              void api<StudentCardData>(`/faculty/students/${encodeURIComponent(s.studentId)}/card`)
                                .then((data) => setSelectedCard(data))
                                .catch((err) => setError(err instanceof Error ? err.message : 'Could not load student card.'))
                                .finally(() => setCardLoading(false));
                            }}
                          >
                            View Card
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </SectionBlock>
      )}
      {selectedCard && (
        <DialogModal
          title={selectedCard.student.fullName}
          subtitle={`${selectedCard.student.studentId} · ${selectedCard.student.classId} · Sem ${selectedCard.student.semester}`}
          onClose={() => setSelectedCard(null)}
        >
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14 }}>
            {selectedCard.student.avatarUrl ? (
              <img
                src={selectedCard.student.avatarUrl}
                alt={selectedCard.student.fullName}
                style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--border-grid)' }}
              />
            ) : (
              <span className="mini-avatar" style={{ width: 64, height: 64, fontSize: 20 }}>
                {selectedCard.student.fullName.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')}
              </span>
            )}
            <div style={{ fontSize: 13 }}>
              <div><strong>Roll No:</strong> {selectedCard.student.rollNumber} · <strong>Dept:</strong> {selectedCard.student.departmentCode}</div>
              <div><strong>Program:</strong> {selectedCard.student.program || '—'} · <strong>Batch:</strong> {selectedCard.student.admissionBatch || '—'}</div>
              <div><strong>Mentor:</strong> {selectedCard.student.mentorName || '—'} · <strong>Academic Year:</strong> {selectedCard.student.academicYear || '—'}</div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12, padding: '10px 0', borderTop: '1px solid var(--border-grid)', borderBottom: '1px solid var(--border-grid)' }}>
            <div><strong>College Email:</strong> {selectedCard.student.collegeEmail || '—'}</div>
            <div><strong>Phone:</strong> {selectedCard.student.phone || '—'}</div>
            <div><strong>Guardian:</strong> {selectedCard.student.guardianContactName || '—'}</div>
            <div><strong>Guardian Phone:</strong> {selectedCard.student.guardianPhone || '—'}</div>
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 6, marginBottom: 10 }}>
            Residential address and government documents are hidden for privacy.
          </div>
          <div style={{ marginBottom: 12 }}>
            <strong style={{ fontSize: 13 }}>Attendance Summary</strong>
            {selectedCard.attendance.length === 0 ? (
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>No attendance records yet.</div>
            ) : (
              <div className="table-wrap" style={{ marginTop: 6 }}>
                <table className="data-table">
                  <thead><tr><th>Course</th><th>Attended</th><th>Total</th><th>%</th></tr></thead>
                  <tbody>
                    {selectedCard.attendance.map((a) => (
                      <tr key={a.courseCode}>
                        <td>{a.courseCode} {a.courseTitle ? `· ${a.courseTitle}` : ''}</td>
                        <td className="tabular-nums">{a.attendedClasses}</td>
                        <td className="tabular-nums">{a.totalClasses}</td>
                        <td className="tabular-nums">{a.percent}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div>
            <strong style={{ fontSize: 13 }}>Internal Marks</strong>
            {selectedCard.marks.length === 0 ? (
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>No marks recorded yet.</div>
            ) : (
              <div className="table-wrap" style={{ marginTop: 6 }}>
                <table className="data-table">
                  <thead><tr><th>Course</th><th>Assign</th><th>S1</th><th>S2</th><th>PPT</th><th>Att.</th><th>Total</th></tr></thead>
                  <tbody>
                    {selectedCard.marks.map((m) => (
                      <tr key={`${m.courseCode}-${m.semester}`}>
                        <td>{m.courseCode}</td>
                        <td className="tabular-nums">{m.assignmentMarks}</td>
                        <td className="tabular-nums">{m.sessional1Marks}</td>
                        <td className="tabular-nums">{m.sessional2Marks}</td>
                        <td className="tabular-nums">{m.pptMarks}</td>
                        <td className="tabular-nums">{m.attendanceMarks}</td>
                        <td className="tabular-nums"><strong>{m.grandTotal}/{m.grandMax}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div style={{ marginTop: 12 }}>
              <h4 style={{ margin: '0 0 8px' }}>Academic Notes & Mentoring Remarks</h4>
              <StudentAcademicNotesSection
                api={api}
                studentId={selectedCard.student.studentId}
                onToast={onToast}
              />
            </div>
          </div>
        </DialogModal>
      )}

      {resource === 'attendance' && (
        <SectionBlock title="Attendance ledger" caption={`${attendance.length} record(s)`} flushBody>
          {attendance.length === 0 ? <EmptyState title="No attendance records" description="Attendance summaries will appear here." /> : (
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Student ID</th><th>Course</th><th>Attended</th><th>Total</th><th>Percentage</th></tr></thead><tbody>
              {attendance.map((r) => <tr key={r.id}><td className="tabular-nums">{r.studentId}</td><td><strong>{r.courseCode}</strong> {r.courseTitle}</td><td className="tabular-nums">{r.attendedClasses}</td><td className="tabular-nums">{r.totalClasses}</td><td className="tabular-nums"><StatusBadge tone={r.percentage >= 75 ? 'ok' : 'warn'}>{r.percentage}%</StatusBadge></td></tr>)}
            </tbody></table></div>
          )}
        </SectionBlock>
      )}

      {resource === 'assignments' && (
        <SectionBlock title="Course assignments" caption={`${assignments.length} assignment(s)`} flushBody>
          {assignments.length === 0 ? <EmptyState title="No assignments" description="No assignments found for your courses." /> : (
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Title</th><th>Course</th><th>Class</th><th>Max Marks</th><th>Due</th></tr></thead><tbody>
              {assignments.map((a) => <tr key={a.id}><td><strong>{a.title}</strong></td><td>{a.courseCode}</td><td>{a.classId}</td><td className="tabular-nums">{a.maxMarks}</td><td className="tabular-nums">{formatDate(a.dueDate)}</td></tr>)}
            </tbody></table></div>
          )}
        </SectionBlock>
      )}

      {resource === 'announcements' && (
        <>
          {manifest.capabilities.announcements.write && (
            <SectionBlock title="Publish notice" caption="Visible within your authorized audience scope">
              <form onSubmit={(e) => { void publishNotice(e); }} style={{ display: 'grid', gap: 10 }}>
                <FormField label="Title"><input required minLength={4} value={noticeForm.title} onChange={(e) => setNoticeForm((p) => ({ ...p, title: e.target.value }))} /></FormField>
                <FormField label="Message"><textarea required minLength={8} rows={2} value={noticeForm.message} onChange={(e) => setNoticeForm((p) => ({ ...p, message: e.target.value }))} /></FormField>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button type="submit" className="btn primary">Publish</button></div>
              </form>
            </SectionBlock>
          )}
          <SectionBlock title="Recent notices" caption={`${announcements.length} notice(s)`} flushBody>
            {announcements.length === 0 ? <EmptyState title="No announcements" description="Notices in your scope will appear here." /> : (
              <div className="table-wrap"><table className="data-table"><thead><tr><th>Title</th><th>Message</th><th>Published</th></tr></thead><tbody>
                {announcements.map((n) => <tr key={n.id}><td><strong>{n.title}</strong></td><td>{n.message}</td><td className="tabular-nums">{formatDate(n.publishedAt)}</td></tr>)}
              </tbody></table></div>
            )}
          </SectionBlock>
        </>
      )}

      {resource === 'gatepasses' && (
        <SectionBlock title="Student gate pass requests" caption={`${gatepasses.length} request(s)`} flushBody>
          {gatepasses.length === 0 ? <EmptyState title="No gate passes" description="No student gate pass requests in scope." /> : (
            <div className="table-wrap"><table className="data-table"><thead><tr><th>Student</th><th>Destination</th><th>Dates</th><th>Status</th><th>Action</th></tr></thead><tbody>
              {gatepasses.map((g) => (
                <tr key={g.id}>
                  <td><strong>{g.studentName}</strong><div className="muted" style={{ fontSize: 12 }}>{g.studentId} · {g.classId}</div></td>
                  <td>{g.destination}<div className="muted" style={{ fontSize: 12 }}>{g.reason}</div></td>
                  <td className="tabular-nums">{formatDate(g.outDate)} → {formatDate(g.returnDate)}</td>
                  <td><StatusBadge tone={statusTone(g.status)}>{g.status}</StatusBadge></td>
                  <td>
                    {g.status === 'pending' && manifest.capabilities.gatepasses.approve ? (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="btn primary" onClick={() => { void decideGatepass(g.id, 'approved'); }}>Approve</button>
                        <button type="button" className="btn ghost" onClick={() => { void decideGatepass(g.id, 'rejected'); }}>Reject</button>
                      </div>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody></table></div>
          )}
        </SectionBlock>
      )}

      {resource === 'reports' && report && (
        <>
          <StatStrip items={[
            { label: 'Students in scope', value: report.studentsCount, note: report.scopeSummary },
            { label: 'Courses', value: report.coursesCount, note: 'Active offerings' },
            { label: 'Pending gate passes', value: report.pendingGatepasses, note: 'Awaiting decision' },
            { label: 'Completed tasks', value: report.tasks.completed ?? 0, note: `${report.tasks.pending ?? 0} pending` },
          ]} />
        </>
      )}
    </>
  );
}
