import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatusBadge,
  UndoToast,
} from '../../../../shared/components/src';
import type { ApiRequestFn } from './FacultyViews';
import FacultyRequestsView from '../../../shivank-admin/frontend/src/FacultyRequestsView';
import { DepartmentCatalogPanel } from '../../../shivank-admin/frontend/src/admin/DepartmentCatalogPanel';

/**
 * Purpose: Download an authenticated CSV endpoint cleanly in-place via Blob URL instead of opening a blank target="_blank" tab.
 * Inputs: API URL string and fallback filename string.
 * Outputs: Promise<void>.
 * Side Effects: Fetches CSV with credentials, creates temporary object URL, triggers browser download, and revokes URL.
 */
async function downloadCsv(url: string, filename: string): Promise<void> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Export failed (HTTP ${res.status}).`);
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

const WorkspaceBuilderPanel = lazy(() => import('./WorkspaceBuilderPanel'));

type Tab = 'departments' | 'courses' | 'timetable' | 'roster' | 'defaulters' | 'requests' | 'builder';

interface DeptSummaryRow {
  id: string;
  code: string;
  name: string;
  hodName: string | null;
  hodLoginId: string | null;
  facultyCount: number;
  programCount?: number;
  courseCount?: number;
  classCount?: number;
  studentCount: number;
}

interface CourseRow {
  id: string;
  courseCode: string;
  title: string;
  credits: number;
  classId: string;
  semester: number;
  facultyName: string;
}

interface TimetableRow {
  id: string;
  classId: string;
  semester: number;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  courseCode: string;
  courseTitle: string;
  facultyName: string;
  room: string;
  slotType: string;
}

interface StudentRow {
  studentId: string;
  rollNumber: string;
  fullName: string;
  classId: string;
  semester: number;
  status: string;
}

interface DefaulterRow {
  studentId: string;
  rollNumber: string;
  fullName: string;
  classId: string;
  semester: number;
  email: string;
  attendedClasses: number;
  totalClasses: number;
  percent: number;
}

/**
 * Purpose: Unified Department Management Console inside /faculty giving HOD/Dean/Principal/Admin
 * direct control over Courses, Timetable, Student Roster, <75% Defaulters (Brevo email warning),
 * and Faculty Account Requests without leaving the Faculty Portal.
 * Inputs: api helper, csrf token, department scope summary, and toast callback.
 * Outputs: Swiss Academic tabbed management panel JSX element.
 * Side Effects: Calls /api/faculty/hod/* and /api/faculty/* endpoints.
 */
export default function HodControlPanel({
  api,
  csrf,
  scopeSummary,
  highestRole,
  onToast,
  onModulesChanged,
}: {
  api: ApiRequestFn;
  csrf: string;
  scopeSummary: string;
  highestRole?: string;
  onToast: (msg: string) => void;
  onModulesChanged?: () => void;
}) {
  const [tab, setTab] = useState<Tab>('departments');
  const [undoItem, setUndoItem] = useState<{ label: string; restorePath: string; expiresAt: number } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  async function handleUndo() {
    if (!undoItem || undoBusy) return;
    setUndoBusy(true);
    try {
      await api(undoItem.restorePath, { method: 'POST', body: '{}' });
      const label = undoItem.label;
      setUndoItem(null);
      onToast(`Restored ${label}.`);
      await loadTab(tab);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore item.');
    } finally {
      setUndoBusy(false);
    }
  }
  const [exploreDept, setExploreDept] = useState<DeptSummaryRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reqRefresh, setReqRefresh] = useState(0);

  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [cCode, setCCode] = useState('');
  const [cTitle, setCTitle] = useState('');
  const [cCredits, setCCredits] = useState('4');
  const [cClassId, setCClassId] = useState('');
  const [cSem, setCSem] = useState('1');
  const [cFaculty, setCFaculty] = useState('');

  const [slots, setSlots] = useState<TimetableRow[]>([]);
  const [tClassId, setTClassId] = useState('');
  const [tSem, setTSem] = useState('1');
  const [tDay, setTDay] = useState('MON');
  const [tStart, setTStart] = useState('09:00');
  const [tEnd, setTEnd] = useState('10:00');
  const [tCode, setTCode] = useState('');
  const [tTitle, setTTitle] = useState('');
  const [tFaculty, setTFaculty] = useState('');
  const [tRoom, setTRoom] = useState('');

  const [students, setStudents] = useState<StudentRow[]>([]);
  const [studentQuery, setStudentQuery] = useState('');

  const [defaulters, setDefaulters] = useState<DefaulterRow[]>([]);
  const [threshold, setThreshold] = useState('75');

  const [depts, setDepts] = useState<DeptSummaryRow[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [ovModule, setOvModule] = useState('library');
  const [ovAction, setOvAction] = useState('waiveFine');
  const [ovTargetId, setOvTargetId] = useState('');
  const [ovReason, setOvReason] = useState('');

  async function handleSubmitOverride(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/admin/override-requests', {
        method: 'POST',
        body: JSON.stringify({
          moduleId: ovModule,
          actionKey: ovAction.trim(),
          targetId: ovTargetId.trim(),
          reason: ovReason.trim(),
        }),
      });
      setOverrideOpen(false);
      setOvTargetId('');
      setOvReason('');
      setNotice('Emergency override request sent to IT Cell Admin.');
      onToast('Override request submitted.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit override request.');
    } finally {
      setBusy(false);
    }
  }

  const loadDepts = useCallback(async () => {
    try {
      const res = await api<{ items?: DeptSummaryRow[] }>('/faculty/hod/departments');
      setDepts(Array.isArray(res?.items) ? res.items : []);
    } catch {
      setDepts([]);
    }
  }, [api]);

  useEffect(() => {
    void loadDepts();
  }, [loadDepts]);

  const loadTab = useCallback(async (target: Tab) => {
    setError('');
    try {
      if (target === 'departments') {
        await loadDepts();
      } else if (target === 'courses') {
        const res = await api<{ items?: CourseRow[] }>('/faculty/courses');
        setCourses(Array.isArray(res?.items) ? res.items : []);
      } else if (target === 'timetable') {
        const res = await api<{ items?: TimetableRow[] }>('/faculty/timetable');
        setSlots(Array.isArray(res?.items) ? res.items : []);
      } else if (target === 'roster') {
        const qs = studentQuery.trim() ? `?q=${encodeURIComponent(studentQuery.trim())}` : '';
        const res = await api<{ items?: StudentRow[] }>(`/faculty/students${qs}`);
        setStudents(Array.isArray(res?.items) ? res.items : []);
      } else if (target === 'defaulters') {
        const deptQs = selectedDeptId ? `&departmentId=${encodeURIComponent(selectedDeptId)}` : '';
        const res = await api<{ items?: DefaulterRow[] }>(`/faculty/hod/attendance/defaulters?threshold=${encodeURIComponent(threshold)}${deptQs}`);
        setDefaulters(Array.isArray(res?.items) ? res.items : []);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load department data.');
    }
  }, [api, loadDepts, selectedDeptId, studentQuery, threshold]);

  useEffect(() => {
    if (tab !== 'requests' && tab !== 'builder') void loadTab(tab);
  }, [loadTab, tab]);

  async function handleAddCourse(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/faculty/hod/courses', {
        method: 'POST',
        body: JSON.stringify({
          courseCode: cCode,
          title: cTitle,
          credits: Number(cCredits) || 4,
          classId: cClassId,
          semester: Number(cSem) || 1,
          facultyName: cFaculty,
          ...(selectedDeptId ? { departmentId: selectedDeptId } : {}),
        }),
      });
      setCCode('');
      setCTitle('');
      setCClassId('');
      setCFaculty('');
      setNotice('Course offering created.');
      onToast('Course added.');
      await loadTab('courses');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to add course.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddSlot(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/faculty/hod/timetable', {
        method: 'POST',
        body: JSON.stringify({
          classId: tClassId,
          semester: Number(tSem) || 1,
          dayOfWeek: tDay,
          startTime: tStart,
          endTime: tEnd,
          courseCode: tCode,
          courseTitle: tTitle,
          facultyName: tFaculty,
          room: tRoom,
          ...(selectedDeptId ? { departmentId: selectedDeptId } : {}),
        }),
      });
      setTCode('');
      setTTitle('');
      setTRoom('');
      setNotice('Timetable slot added.');
      onToast('Timetable updated.');
      await loadTab('timetable');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to add timetable slot.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveSlot(id: string) {
    if (!window.confirm('Delete this timetable slot? You can undo for 10 seconds.')) return;
    setBusy(true);
    try {
      await api(`/faculty/hod/timetable/${id}`, { method: 'DELETE' });
      setUndoItem({ label: 'timetable slot', restorePath: `/faculty/hod/timetable/${id}/restore`, expiresAt: Date.now() + 10_000 });
      onToast('Timetable slot deleted.');
      await loadTab('timetable');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete slot.');
    } finally {
      setBusy(false);
    }
  }

  async function handleEditStudent(s: StudentRow) {
    const newClass = window.prompt('Class ID:', s.classId);
    if (newClass === null) return;
    const newSem = window.prompt('Semester (1-12):', String(s.semester));
    if (newSem === null) return;
    const newRoll = window.prompt('Roll Number:', s.rollNumber);
    if (newRoll === null) return;
    const trimmedClass = newClass.trim().toUpperCase();
    const trimmedRoll = newRoll.trim().toUpperCase();
    const parsedSem = Number(newSem.trim());
    if (!trimmedClass || !trimmedRoll) {
      setError('Class ID and Roll Number cannot be empty.');
      return;
    }
    if (!Number.isInteger(parsedSem) || parsedSem < 1 || parsedSem > 12) {
      setError('Semester must be a whole number between 1 and 12.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(`/faculty/hod/students/${encodeURIComponent(s.studentId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          classId: trimmedClass,
          semester: parsedSem,
          rollNumber: trimmedRoll,
          reason: 'HOD roster update',
        }),
      });
      onToast(`Updated roster for ${s.fullName}.`);
      await loadTab('roster');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update student.');
    } finally {
      setBusy(false);
    }
  }

  async function handleWarnDefaulters() {
    if (defaulters.length === 0) return;
    if (!window.confirm(`Send Brevo warning email to ${defaulters.length} student(s) below ${threshold}% attendance?`)) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ sent: number; targeted: number }>('/faculty/hod/attendance/defaulters/warn', {
        method: 'POST',
        body: JSON.stringify({
          studentIds: defaulters.map((d) => d.studentId),
          threshold: Number(threshold) || 75,
        }),
      });
      setNotice(`Warning emailed to ${res.sent}/${res.targeted} student(s).`);
      onToast(`Sent ${res.sent} attendance warning email(s).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send warning emails.');
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveCourse(c: CourseRow) {
    if (!window.confirm(`Delete course ${c.courseCode} — ${c.title}? You can undo for 10 seconds.`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`/faculty/hod/courses/${c.id}`, { method: 'DELETE' });
      setUndoItem({ label: c.courseCode, restorePath: `/faculty/hod/courses/${c.id}/restore`, expiresAt: Date.now() + 10_000 });
      onToast(`Deleted ${c.courseCode}.`);
      await loadTab('courses');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete course.');
    } finally {
      setBusy(false);
    }
  }

  const canManagePrograms = ['DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(highestRole ?? '');

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'departments' as Tab, label: `Departments (${depts.length})` },
    { id: 'courses', label: 'Courses' },
    { id: 'timetable', label: 'Timetable' },
    { id: 'roster', label: 'Roster Editor' },
    { id: 'defaulters', label: 'Defaulters (<75%)' },
    { id: 'requests', label: 'Faculty Requests' },
    { id: 'builder', label: 'Workspace Builder' },
  ];

  if (exploreDept) {
    return (
      <DepartmentCatalogPanel
        department={{
          _id: exploreDept.id,
          code: exploreDept.code,
          name: exploreDept.name,
          hodName: exploreDept.hodName,
        }}
        mode="hod"
        csrf={csrf}
        canManagePrograms={canManagePrograms}
        canManageCourses
        onBack={() => {
          setExploreDept(null);
          void loadDepts();
        }}
        onChanged={onToast}
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={depts.length > 1 ? 'DEAN / MULTI-DEPARTMENT AUTHORITY' : 'HOD FULL AUTHORITY'}
        title="Department Management"
        subtitle={`Direct control over courses, timetable, student roster, low-attendance alerts, and faculty requests · ${scopeSummary}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {depts.length > 1 && (
              <select
                className="input"
                aria-label="Active department scope"
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                style={{ minWidth: 220 }}
              >
                <option value="">All Assigned Departments ({depts.length})</option>
                {depts.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
                ))}
              </select>
            )}
            <button type="button" className="btn btn-sm" onClick={() => setOverrideOpen(true)}>
              Request Admin Override
            </button>
          </div>
        }
      />
      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {notice && <InlineNotice tone="info">{notice}</InlineNotice>}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`btn btn-sm ${tab === t.id ? 'btn-primary' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'departments' && (
        <SectionBlock title="Assigned Departments & HODs" caption={`${depts.length} department(s) under your oversight`}>
          {depts.length === 0 ? (
            <EmptyState message="No departments assigned yet." />
          ) : (
            <div style={{ display: 'grid' }}>
              {depts.map((d) => (
                <div
                  key={d.id}
                  style={{
                    padding: '14px 16px',
                    borderBottom: '1px solid var(--border-grid)',
                    display: 'grid',
                    gap: 8,
                    background: 'var(--bg-surface)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => setExploreDept(d)}
                        style={{
                          background: 'none',
                          border: 0,
                          padding: 0,
                          cursor: 'pointer',
                          fontSize: 16,
                          fontWeight: 700,
                          color: 'var(--ink-black)',
                          textAlign: 'left',
                        }}
                      >
                        {d.name}
                      </button>
                      <span
                        className="tabular-nums"
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 9px',
                          borderRadius: 'var(--radius-pill)',
                          border: '1px solid var(--border-grid)',
                          background: 'var(--bg-paper)',
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        {d.code}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => setExploreDept(d)}>
                        Open Department
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => { setSelectedDeptId(d.id); setTab('defaulters'); }}
                      >
                        Defaulters
                      </button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
                    <div>
                      <span className="secondary-text">HOD: </span>
                      <strong>{d.hodName ? `${d.hodName} (${d.hodLoginId ?? ''})` : 'Not assigned'}</strong>
                    </div>
                    <div className="secondary-text tabular-nums" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <span>{d.programCount ?? 0} Programs</span>
                      <span>·</span>
                      <span>{d.courseCount ?? 0} Courses</span>
                      <span>·</span>
                      <span>{d.classCount ?? 0} Classes</span>
                      <span>·</span>
                      <span>{d.studentCount} Students</span>
                      <span>·</span>
                      <span>{d.facultyCount} Faculty</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionBlock>
      )}

      {tab === 'courses' && (
        <SectionBlock title="Department Courses" caption={`${courses.length} active course(s)`}>
          <form onSubmit={(e) => { void handleAddCourse(e); }} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, marginBottom: 14 }}>
            <FormField label="Course Code"><input className="input" required value={cCode} onChange={(e) => setCCode(e.target.value)} placeholder="MATH101" /></FormField>
            <FormField label="Title"><input className="input" required value={cTitle} onChange={(e) => setCTitle(e.target.value)} placeholder="Mathematics" /></FormField>
            <FormField label="Class ID"><input className="input" required value={cClassId} onChange={(e) => setCClassId(e.target.value)} placeholder="BCA01" /></FormField>
            <FormField label="Sem"><input className="input" type="number" min={1} max={12} required value={cSem} onChange={(e) => setCSem(e.target.value)} /></FormField>
            <FormField label="Credits"><input className="input" type="number" min={1} max={10} required value={cCredits} onChange={(e) => setCCredits(e.target.value)} /></FormField>
            <FormField label="Faculty Name"><input className="input" required value={cFaculty} onChange={(e) => setCFaculty(e.target.value)} placeholder="Dr. Sharma" /></FormField>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>Add Course</button>
            </div>
          </form>
          {courses.length === 0 ? (
            <EmptyState message="No courses yet. Add your first department course above." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Code</th><th>Title</th><th>Class</th><th>Sem</th><th>Credits</th><th>Faculty</th><th>Action</th></tr></thead>
                <tbody>
                  {courses.map((c) => (
                    <tr key={c.id}>
                      <td className="tabular-nums"><strong>{c.courseCode}</strong></td>
                      <td>{c.title}</td>
                      <td>{c.classId}</td>
                      <td>{c.semester}</td>
                      <td>{c.credits}</td>
                      <td>{c.facultyName}</td>
                      <td>
                        <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleArchiveCourse(c)}>
                          Archive
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      )}

      {tab === 'timetable' && (
        <SectionBlock title="Department Timetable" caption={`${slots.length} slot(s)`}>
          <form onSubmit={(e) => { void handleAddSlot(e); }} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginBottom: 14 }}>
            <FormField label="Class ID"><input className="input" required value={tClassId} onChange={(e) => setTClassId(e.target.value)} placeholder="BCA01" /></FormField>
            <FormField label="Sem"><input className="input" type="number" min={1} max={12} required value={tSem} onChange={(e) => setTSem(e.target.value)} /></FormField>
            <FormField label="Day">
              <select className="input" value={tDay} onChange={(e) => setTDay(e.target.value)}>
                {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </FormField>
            <FormField label="Start"><input className="input" required value={tStart} onChange={(e) => setTStart(e.target.value)} placeholder="09:00" /></FormField>
            <FormField label="End"><input className="input" required value={tEnd} onChange={(e) => setTEnd(e.target.value)} placeholder="10:00" /></FormField>
            <FormField label="Course Code"><input className="input" required value={tCode} onChange={(e) => setTCode(e.target.value)} placeholder="MATH101" /></FormField>
            <FormField label="Subject"><input className="input" required value={tTitle} onChange={(e) => setTTitle(e.target.value)} placeholder="Maths" /></FormField>
            <FormField label="Faculty"><input className="input" required value={tFaculty} onChange={(e) => setTFaculty(e.target.value)} placeholder="Name" /></FormField>
            <FormField label="Room"><input className="input" required value={tRoom} onChange={(e) => setTRoom(e.target.value)} placeholder="Lab 1" /></FormField>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%' }}>Add Slot</button>
            </div>
          </form>
          {slots.length === 0 ? (
            <EmptyState message="No timetable slots yet." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Day</th><th>Time</th><th>Class</th><th>Subject</th><th>Faculty</th><th>Room</th><th>Action</th></tr></thead>
                <tbody>
                  {slots.map((s) => (
                    <tr key={s.id}>
                      <td><strong>{s.dayOfWeek}</strong></td>
                      <td className="tabular-nums">{s.startTime}–{s.endTime}</td>
                      <td>{s.classId} (S{s.semester})</td>
                      <td>{s.courseCode} — {s.courseTitle}</td>
                      <td>{s.facultyName}</td>
                      <td>{s.room}</td>
                      <td>
                        <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleRemoveSlot(s.id)}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      )}

      {tab === 'roster' && (
        <SectionBlock
          title="Department Student Roster Editor"
          caption="Click Edit to update class, semester, or roll number"
          action={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const url = `/api/faculty/hod/export/roster.csv${selectedDeptId ? `?departmentId=${encodeURIComponent(selectedDeptId)}` : ''}`;
                void downloadCsv(url, 'department-roster.csv').catch((err) => setError(err instanceof Error ? err.message : 'Export failed.'));
              }}
            >
              Export Roster CSV
            </button>
          }
        >
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              value={studentQuery}
              onChange={(e) => setStudentQuery(e.target.value)}
              placeholder="Search student name, ID, or roll number…"
            />
            <button type="button" className="btn btn-primary" onClick={() => void loadTab('roster')}>Search</button>
          </div>
          {students.length === 0 ? (
            <EmptyState message="No students found in your department." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Roll</th><th>Student ID</th><th>Name</th><th>Class</th><th>Sem</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  {students.map((s) => (
                    <tr key={s.studentId}>
                      <td className="tabular-nums">{s.rollNumber}</td>
                      <td className="tabular-nums">{s.studentId}</td>
                      <td><strong>{s.fullName}</strong></td>
                      <td>{s.classId}</td>
                      <td>{s.semester}</td>
                      <td><StatusBadge status={s.status} /></td>
                      <td><button type="button" className="table-action" disabled={busy} onClick={() => void handleEditStudent(s)}>Edit</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      )}

      {tab === 'defaulters' && (
        <SectionBlock
          title="Low-Attendance Defaulters"
          caption={`Students below ${threshold}% overall attendance`}
          action={
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                className="input tabular-nums"
                type="number"
                min={10}
                max={100}
                style={{ width: 70 }}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
              <button type="button" className="btn btn-sm" onClick={() => void loadTab('defaulters')}>Refresh</button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const url = `/api/faculty/hod/export/defaulters.csv?threshold=${encodeURIComponent(threshold)}${selectedDeptId ? `&departmentId=${encodeURIComponent(selectedDeptId)}` : ''}`;
                  void downloadCsv(url, `defaulters-below-${threshold}.csv`).catch((err) => setError(err instanceof Error ? err.message : 'Export failed.'));
                }}
              >
                Export CSV
              </button>
              <button type="button" className="btn btn-sm btn-primary" disabled={busy || defaulters.length === 0} onClick={() => void handleWarnDefaulters()}>
                Email All ({defaulters.length})
              </button>
            </div>
          }
        >
          {defaulters.length === 0 ? (
            <EmptyState message={`No students below ${threshold}% attendance.`} />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Roll</th><th>Student ID</th><th>Name</th><th>Class</th><th>Attended / Total</th><th>%</th></tr></thead>
                <tbody>
                  {defaulters.map((d) => (
                    <tr key={d.studentId}>
                      <td className="tabular-nums">{d.rollNumber}</td>
                      <td className="tabular-nums">{d.studentId}</td>
                      <td><strong>{d.fullName}</strong></td>
                      <td>{d.classId}</td>
                      <td className="tabular-nums">{d.attendedClasses} / {d.totalClasses}</td>
                      <td><StatusBadge tone="bad">{`${d.percent}%`}</StatusBadge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      )}

      {tab === 'requests' && (
        <FacultyRequestsView
          csrf={csrf}
          refresh={reqRefresh}
          onChanged={(msg) => {
            onToast(msg);
            setReqRefresh((r) => r + 1);
          }}
        />
      )}

      {tab === 'builder' && (
        <Suspense fallback={<EmptyState message="Loading Workspace Builder…" />}>
          <WorkspaceBuilderPanel
            api={api}
            onToast={onToast}
            onModulesChanged={() => onModulesChanged?.()}
          />
        </Suspense>
      )}

      {overrideOpen && (
        <DialogModal
          title="Request Admin Emergency Override"
          subtitle="Sends a tracked request to IT Cell Admin for approval & audited execution."
          onClose={() => { if (!busy) setOverrideOpen(false); }}
        >
          <form onSubmit={(e) => { void handleSubmitOverride(e); }} style={{ display: 'grid', gap: 10 }}>
            <FormField label="Module">
              <select className="input" value={ovModule} onChange={(e) => setOvModule(e.target.value)}>
                <option value="library">Library (waiveFine / forceReturn)</option>
                <option value="exam">Exam (overrideResultStatus)</option>
                <option value="finance">Finance (voidInvoice)</option>
                <option value="student">Student (overrideAttendance)</option>
                <option value="parent">Parent (revokeGuardianLink)</option>
                <option value="communication">Communication (archiveGroup)</option>
                <option value="faculty">Faculty (pauseCustomModule)</option>
              </select>
            </FormField>
            <FormField label="Action Key *">
              <input className="input" required value={ovAction} onChange={(e) => setOvAction(e.target.value)} placeholder="e.g. waiveFine" />
            </FormField>
            <FormField label="Target ID / Invoice No *">
              <input className="input" required value={ovTargetId} onChange={(e) => setOvTargetId(e.target.value)} placeholder="Record ID or Invoice No" />
            </FormField>
            <FormField label="Reason *">
              <textarea className="input" required minLength={3} maxLength={300} rows={2} value={ovReason} onChange={(e) => setOvReason(e.target.value)} placeholder="Explain why this emergency override is needed…" />
            </FormField>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setOverrideOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit Request'}</button>
            </div>
          </form>
        </DialogModal>
      )}
      {undoItem && (
        <UndoToast
          label={undoItem.label}
          expiresAt={undoItem.expiresAt}
          busy={undoBusy}
          onUndo={() => void handleUndo()}
          onExpire={() => setUndoItem(null)}
        />
      )}
    </>
  );
}
