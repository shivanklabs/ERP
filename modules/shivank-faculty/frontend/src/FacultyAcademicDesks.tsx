import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import type { WorkspaceManifest } from '../../shared/contracts';
import type { ApiRequestFn } from './FacultyViews';

const TeacherQrAttendanceView = lazy(() =>
  import('../../../qr-attendance/frontend/src/TeacherQrAttendanceView').then((m) => ({
    default: m.TeacherQrAttendanceView,
  })),
);

type CourseOption = {
  id: string;
  courseCode: string;
  title: string;
  classId: string;
  semester: number;
};

type WindowInfo = {
  isOpen: boolean;
  isSundayMaintenance: boolean;
  reason: string;
  currentTimeLabel: string;
  lectureStartTime: string;
  collegeOffTime: string;
  dayOfWeek: string;
};

type AttendanceStudent = {
  studentId: string;
  rollNumber: string;
  fullName: string;
  status: 'present' | 'absent' | 'late';
};

type MarksConfig = {
  assignmentMax: number;
  sessional1Max: number;
  sessional2Max: number;
  pptMax: number;
  attendanceMax: number;
};

type MarksRow = {
  studentId: string;
  rollNumber: string;
  fullName: string;
  assignmentMarks: number;
  sessional1Marks: number;
  sessional2Marks: number;
  pptMarks: number;
  attendancePercent: number;
  attendanceMarks: number;
  grandTotal: number;
  grandMax: number;
};

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Purpose: Daily attendance desk enforcing lecture start -> college off time (Mon-Sat) and Sunday weekly maintenance window.
 * Inputs: api helper, WorkspaceManifest, and onToast callback.
 * Outputs: Interactive Attendance Desk JSX.
 * Side Effects: Fetches assigned courses and daily sessions; saves idempotent attendance sessions.
 */
export function FacultyAttendanceDesk({
  api,
  manifest,
  onToast,
}: {
  api: ApiRequestFn;
  manifest: WorkspaceManifest;
  onToast: (msg: string) => void;
}) {
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [courseId, setCourseId] = useState('');
  const [section, setSection] = useState('A');
  const [date, setDate] = useState(todayIsoDate());
  const [topic, setTopic] = useState('');
  const [windowInfo, setWindowInfo] = useState<WindowInfo | null>(null);
  const [students, setStudents] = useState<AttendanceStudent[]>([]);
  const [alreadyMarked, setAlreadyMarked] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deskMode, setDeskMode] = useState<'qr' | 'manual'>('qr');

  const selectedCourse = courses.find((c) => c.id === courseId);

  useEffect(() => {
    api<{ items: CourseOption[] }>('/faculty/courses')
      .then((res) => {
        setCourses(res.items);
        if (res.items.length > 0) setCourseId((prev) => prev || res.items[0].id);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unable to load courses.'));
  }, [api]);

  const loadSession = useCallback(async () => {
    if (!selectedCourse) return;
    try {
      setError('');
      const qs = new URLSearchParams({
        courseOfferingId: selectedCourse.id,
        classId: selectedCourse.classId,
        section: section.trim().toUpperCase() || 'A',
        date,
      });
      const res = await api<{
        window: WindowInfo;
        topic: string;
        alreadyMarked: boolean;
        students: AttendanceStudent[];
      }>(`/faculty/attendance/session?${qs.toString()}`);
      setWindowInfo(res.window);
      setTopic(res.topic);
      setAlreadyMarked(res.alreadyMarked);
      setStudents(res.students);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load attendance sheet.');
    }
  }, [api, selectedCourse, section, date]);

  useEffect(() => { void loadSession(); }, [loadSession]);

  function setStatus(studentId: string, status: 'present' | 'absent' | 'late') {
    setStudents((prev) => prev.map((s) => (s.studentId === studentId ? { ...s, status } : s)));
  }

  async function saveSession() {
    if (!selectedCourse || students.length === 0) return;
    setSaving(true);
    setError('');
    try {
      await api('/faculty/attendance/session', {
        method: 'POST',
        body: JSON.stringify({
          courseOfferingId: selectedCourse.id,
          classId: selectedCourse.classId,
          section: section.trim().toUpperCase() || 'A',
          date,
          topic,
          entries: students.map((s) => ({ studentId: s.studentId, status: s.status })),
        }),
      });
      onToast('Daily attendance session saved.');
      await loadSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save attendance.');
    } finally {
      setSaving(false);
    }
  }

  const canSubmit = manifest.capabilities.attendance.write && (Boolean(windowInfo?.isOpen) || manifest.isAdminInspection);

  return (
    <>
      <PageHeader
        eyebrow="Live Daily Attendance"
        title="Attendance"
        subtitle="Open Mon–Sat from lecture start until college off time. Sunday open for weekly maintenance."
        actions={windowInfo ? (
          <StatusBadge tone={windowInfo.isOpen ? 'ok' : 'warn'}>
            {windowInfo.isSundayMaintenance
              ? 'Sunday Maintenance Open'
              : windowInfo.isOpen
                ? `Live (${windowInfo.currentTimeLabel} / Off ${windowInfo.collegeOffTime})`
                : `Closed (${windowInfo.currentTimeLabel})`}
          </StatusBadge>
        ) : undefined}
      />
      <div className="qr-mode-bar" role="tablist" aria-label="Attendance marking mode">
        <button
          type="button"
          className={`qr-mode-btn ${deskMode === 'qr' ? 'active' : ''}`}
          onClick={() => setDeskMode('qr')}
        >
          Smart QR Attendance
        </button>
        <button
          type="button"
          className={`qr-mode-btn ${deskMode === 'manual' ? 'active' : ''}`}
          onClick={() => setDeskMode('manual')}
        >
          Manual Daily Sheet
        </button>
      </div>

      {deskMode === 'qr' ? (
        <Suspense fallback={<SectionBlock title="QR Attendance"><EmptyState message="Loading live QR console…" /></SectionBlock>}>
          <TeacherQrAttendanceView
            courses={courses}
            defaultCourseId={courseId}
            defaultSection={section}
            onToast={onToast}
          />
        </Suspense>
      ) : (
        <>
      {error && <InlineNotice tone="warning" title="Attendance error">{error}</InlineNotice>}
      {windowInfo && !windowInfo.isOpen && (
        <InlineNotice tone="warning" title="Attendance window closed">{windowInfo.reason}</InlineNotice>
      )}

      <SectionBlock title="Select assigned course & class" caption="Data stays bound to course/class/section across teacher handovers">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <FormField label="Course & Class">
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>{c.courseCode} — {c.classId} (Sem {c.semester})</option>
              ))}
            </select>
          </FormField>
          <FormField label="Section">
            <input value={section} maxLength={8} onChange={(e) => setSection(e.target.value.toUpperCase())} />
          </FormField>
          <FormField label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </FormField>
          <FormField label="Lecture topic">
            <input value={topic} placeholder="Optional topic covered" onChange={(e) => setTopic(e.target.value)} />
          </FormField>
        </div>
      </SectionBlock>

      <SectionBlock
        title={alreadyMarked ? 'Edit today’s attendance sheet' : 'Mark daily attendance'}
        caption={`${students.length} student(s)`}
        action={
          <button type="button" className="btn btn-primary" disabled={saving || !canSubmit || students.length === 0} onClick={() => { void saveSession(); }}>
            {saving ? 'Saving…' : alreadyMarked ? 'Update attendance' : 'Save attendance'}
          </button>
        }
        flushBody
      >
        {students.length === 0 ? (
          <EmptyState title="No students found" description="Select an assigned course with active students." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Roll No</th><th>Student ID</th><th>Name</th><th>Status</th></tr></thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.studentId}>
                    <td className="tabular-nums">{s.rollNumber}</td>
                    <td className="tabular-nums">{s.studentId}</td>
                    <td><strong>{s.fullName}</strong></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {(['present', 'absent', 'late'] as const).map((option) => (
                          <button
                            key={option}
                            type="button"
                            className={`btn ${s.status === option ? 'primary' : 'ghost'}`}
                            disabled={!canSubmit}
                            onClick={() => setStatus(s.studentId, option)}
                          >
                            {option.charAt(0).toUpperCase() + option.slice(1)}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>
        </>
      )}
    </>
  );
}

/**
 * Purpose: Create and list assignments bound to assigned courses, classes, and sections.
 * Inputs: api helper, WorkspaceManifest, and onToast callback.
 * Outputs: Assignments Desk JSX.
 * Side Effects: Fetches courses/assignments and creates new StudentAssignment records.
 */
export function FacultyAssignmentsDesk({
  api,
  manifest,
  onToast,
}: {
  api: ApiRequestFn;
  manifest: WorkspaceManifest;
  onToast: (msg: string) => void;
}) {
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [items, setItems] = useState<Array<{ id: string; courseCode: string; classId: string; title: string; dueDate: string; maxMarks: number }>>([]);
  const [form, setForm] = useState({ courseOfferingId: '', title: '', description: '', dueDate: todayIsoDate(), maxMarks: 20 });
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [cRes, aRes] = await Promise.all([
        api<{ items: CourseOption[] }>('/faculty/courses'),
        api<{ items: typeof items }>('/faculty/assignments'),
      ]);
      setCourses(cRes.items);
      if (cRes.items.length > 0) setForm((p) => ({ ...p, courseOfferingId: p.courseOfferingId || cRes.items[0].id }));
      setItems(aRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load assignments.');
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    try {
      setError('');
      await api('/faculty/assignments', {
        method: 'POST',
        body: JSON.stringify({ ...form, maxMarks: Number(form.maxMarks) }),
      });
      setForm((p) => ({ ...p, title: '', description: '' }));
      onToast('Assignment created for class.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create assignment.');
    }
  }

  return (
    <>
      <PageHeader eyebrow="Course Work" title="Assignments" subtitle="Create and manage assignments for each assigned course and class/section." />
      {error && <InlineNotice tone="warning" title="Assignment error">{error}</InlineNotice>}
      {manifest.capabilities.assignments.write && (
        <SectionBlock title="Create assignment" caption="Bound persistently to the selected course offering">
          <form onSubmit={(e) => { void handleCreate(e); }} style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
              <FormField label="Course & Class">
                <select value={form.courseOfferingId} onChange={(e) => setForm((p) => ({ ...p, courseOfferingId: e.target.value }))}>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>{c.courseCode} — {c.classId} (Sem {c.semester})</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Due Date">
                <input type="date" required value={form.dueDate} onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))} />
              </FormField>
              <FormField label="Max Marks">
                <input type="number" min={1} max={500} required value={form.maxMarks} onChange={(e) => setForm((p) => ({ ...p, maxMarks: Number(e.target.value) }))} />
              </FormField>
            </div>
            <FormField label="Assignment Title">
              <input required minLength={3} maxLength={180} value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} />
            </FormField>
            <FormField label="Instructions">
              <textarea rows={2} maxLength={1000} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
            </FormField>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary">Create assignment</button>
            </div>
          </form>
        </SectionBlock>
      )}
      <SectionBlock title="Active assignments" caption={`${items.length} assignment(s)`} flushBody>
        {items.length === 0 ? <EmptyState title="No assignments yet" description="Create your first class assignment above." /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Title</th><th>Course</th><th>Class</th><th>Max Marks</th><th>Due Date</th></tr></thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a.id}>
                    <td><strong>{a.title}</strong></td>
                    <td>{a.courseCode}</td>
                    <td>{a.classId}</td>
                    <td className="tabular-nums">{a.maxMarks}</td>
                    <td className="tabular-nums">{new Date(a.dueDate).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>
    </>
  );
}

/**
 * Purpose: Upload Assignment, Sessional 1, Sessional 2, and PPT marks per course/class/section with configurable max weights
 * and automatic percent-based attendance marks calculation.
 * Inputs: api helper, WorkspaceManifest, and onToast callback.
 * Outputs: Marks & Assessment Desk JSX.
 * Side Effects: Reads/writes /api/faculty/marks, /marks/config, and /marks/entries.
 */
export function FacultyMarksDesk({
  api,
  manifest,
  onToast,
}: {
  api: ApiRequestFn;
  manifest: WorkspaceManifest;
  onToast: (msg: string) => void;
}) {
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [courseId, setCourseId] = useState('');
  const [section, setSection] = useState('A');
  const [config, setConfig] = useState<MarksConfig>({ assignmentMax: 10, sessional1Max: 20, sessional2Max: 20, pptMax: 10, attendanceMax: 10 });
  const [rows, setRows] = useState<MarksRow[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const selectedCourse = courses.find((c) => c.id === courseId);
  const canWrite = manifest.capabilities.marks.write;

  useEffect(() => {
    api<{ items: CourseOption[] }>('/faculty/courses')
      .then((res) => {
        setCourses(res.items);
        if (res.items.length > 0) setCourseId((prev) => prev || res.items[0].id);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unable to load courses.'));
  }, [api]);

  const loadMarks = useCallback(async () => {
    if (!selectedCourse) return;
    try {
      setError('');
      const qs = new URLSearchParams({
        courseOfferingId: selectedCourse.id,
        classId: selectedCourse.classId,
        section: section.trim().toUpperCase() || 'A',
      });
      const res = await api<{ config: MarksConfig; students: MarksRow[] }>(`/faculty/marks?${qs.toString()}`);
      setConfig(res.config);
      setRows(res.students);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load marks sheet.');
    }
  }, [api, selectedCourse, section]);

  useEffect(() => { void loadMarks(); }, [loadMarks]);

  function updateRow(studentId: string, field: 'assignmentMarks' | 'sessional1Marks' | 'sessional2Marks' | 'pptMarks', value: number) {
    setRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        const next = { ...row, [field]: value };
        const attMarks = Math.round((next.attendancePercent / 100) * config.attendanceMax * 100) / 100;
        next.attendanceMarks = attMarks;
        next.grandTotal =
          Math.round((next.assignmentMarks + next.sessional1Marks + next.sessional2Marks + next.pptMarks + attMarks) * 100) / 100;
        return next;
      }),
    );
  }

  async function saveConfig() {
    if (!selectedCourse) return;
    setSaving(true);
    setError('');
    try {
      await api('/faculty/marks/config', {
        method: 'PUT',
        body: JSON.stringify({
          courseOfferingId: selectedCourse.id,
          classId: selectedCourse.classId,
          section: section.trim().toUpperCase() || 'A',
          ...config,
        }),
      });
      onToast('Course max marks updated.');
      await loadMarks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save config.');
    } finally {
      setSaving(false);
    }
  }

  async function saveEntries() {
    if (!selectedCourse || rows.length === 0) return;
    setSaving(true);
    setError('');
    try {
      await api('/faculty/marks/entries', {
        method: 'PUT',
        body: JSON.stringify({
          courseOfferingId: selectedCourse.id,
          classId: selectedCourse.classId,
          section: section.trim().toUpperCase() || 'A',
          entries: rows.map((r) => ({
            studentId: r.studentId,
            assignmentMarks: Number(r.assignmentMarks),
            sessional1Marks: Number(r.sessional1Marks),
            sessional2Marks: Number(r.sessional2Marks),
            pptMarks: Number(r.pptMarks),
          })),
        }),
      });
      onToast('Student marks saved with automatic attendance marks.');
      await loadMarks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save marks.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Internal Assessment"
        title="Marks & Assessment"
        subtitle="Configure course-wise max marks per semester. Attendance marks calculate automatically from percentage (100% = full attendance marks)."
      />
      {error && <InlineNotice tone="warning" title="Marks error">{error}</InlineNotice>}

      <SectionBlock title="Course & max marks configuration" caption="Attendance max marks vary semester to semester and stay bound to the course">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
          <FormField label="Course & Class">
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.courseCode} — {c.classId}</option>)}
            </select>
          </FormField>
          <FormField label="Section"><input value={section} maxLength={8} onChange={(e) => setSection(e.target.value.toUpperCase())} /></FormField>
          <FormField label="Assignment Max"><input type="number" min={0} max={200} disabled={!canWrite} value={config.assignmentMax} onChange={(e) => setConfig((c) => ({ ...c, assignmentMax: Number(e.target.value) }))} /></FormField>
          <FormField label="Sessional 1 Max"><input type="number" min={0} max={200} disabled={!canWrite} value={config.sessional1Max} onChange={(e) => setConfig((c) => ({ ...c, sessional1Max: Number(e.target.value) }))} /></FormField>
          <FormField label="Sessional 2 Max"><input type="number" min={0} max={200} disabled={!canWrite} value={config.sessional2Max} onChange={(e) => setConfig((c) => ({ ...c, sessional2Max: Number(e.target.value) }))} /></FormField>
          <FormField label="PPT Max"><input type="number" min={0} max={200} disabled={!canWrite} value={config.pptMax} onChange={(e) => setConfig((c) => ({ ...c, pptMax: Number(e.target.value) }))} /></FormField>
          <FormField label="Attendance Max"><input type="number" min={0} max={100} disabled={!canWrite} value={config.attendanceMax} onChange={(e) => setConfig((c) => ({ ...c, attendanceMax: Number(e.target.value) }))} /></FormField>
        </div>
        {canWrite && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
            <button type="button" className="btn ghost" disabled={saving} onClick={() => { void saveConfig(); }}>Save max marks</button>
          </div>
        )}
      </SectionBlock>

      <SectionBlock
        title="Student marks ledger"
        caption={`${rows.length} student(s) · Attendance marks are auto-calculated server-side`}
        action={canWrite ? (
          <button type="button" className="btn btn-primary" disabled={saving || rows.length === 0} onClick={() => { void saveEntries(); }}>
            {saving ? 'Saving…' : 'Save marks'}
          </button>
        ) : undefined}
        flushBody
      >
        {rows.length === 0 ? <EmptyState title="No students" description="No active students found for this course and class." /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Assign /{config.assignmentMax}</th>
                  <th>Sess 1 /{config.sessional1Max}</th>
                  <th>Sess 2 /{config.sessional2Max}</th>
                  <th>PPT /{config.pptMax}</th>
                  <th>Att %</th>
                  <th>Att Marks /{config.attendanceMax}</th>
                  <th>Total /{config.assignmentMax + config.sessional1Max + config.sessional2Max + config.pptMax + config.attendanceMax}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.studentId}>
                    <td><strong>{r.fullName}</strong><div className="muted" style={{ fontSize: 11 }}>{r.rollNumber}</div></td>
                    <td><input style={{ width: 64 }} type="number" min={0} max={config.assignmentMax} step="0.5" disabled={!canWrite} value={r.assignmentMarks} onChange={(e) => updateRow(r.studentId, 'assignmentMarks', Number(e.target.value))} /></td>
                    <td><input style={{ width: 64 }} type="number" min={0} max={config.sessional1Max} step="0.5" disabled={!canWrite} value={r.sessional1Marks} onChange={(e) => updateRow(r.studentId, 'sessional1Marks', Number(e.target.value))} /></td>
                    <td><input style={{ width: 64 }} type="number" min={0} max={config.sessional2Max} step="0.5" disabled={!canWrite} value={r.sessional2Marks} onChange={(e) => updateRow(r.studentId, 'sessional2Marks', Number(e.target.value))} /></td>
                    <td><input style={{ width: 64 }} type="number" min={0} max={config.pptMax} step="0.5" disabled={!canWrite} value={r.pptMarks} onChange={(e) => updateRow(r.studentId, 'pptMarks', Number(e.target.value))} /></td>
                    <td className="tabular-nums"><StatusBadge tone={r.attendancePercent >= 75 ? 'ok' : 'warn'}>{r.attendancePercent}%</StatusBadge></td>
                    <td className="tabular-nums"><strong>{r.attendanceMarks}</strong></td>
                    <td className="tabular-nums"><strong>{r.grandTotal}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>
    </>
  );
}
