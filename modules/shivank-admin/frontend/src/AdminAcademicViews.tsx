import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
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
  SwissIcon,
  UndoToast,
} from '../../../../shared/components/src';
import { AdminQrAttendanceReports } from '../../../qr-attendance/frontend/src/AdminQrAttendanceReports';
import { CampusBuildingsManager } from '../../../qr-attendance/frontend/src/CampusBuildingsManager';

const WEEK_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
type WeekDay = (typeof WEEK_DAYS)[number];
type SlotType = 'lecture' | 'lab' | 'tutorial';
type MarkStatus = 'present' | 'absent' | 'late';

type DepartmentOption = { _id: string; code: string; name: string };
type ProgramOption = { _id: string; code: string; name: string; departmentId: string };

type CourseOfferingRow = {
  id: string;
  courseCode: string;
  title: string;
  credits: number;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  programId?: string | null;
  programCode?: string;
  classId: string;
  section?: string;
  semester: number;
  facultyName: string;
  description?: string;
  highlights?: string[];
  syllabusUrl: string;
  enrolledCount: number;
};

type TimetableSlotRow = {
  id: string;
  classId: string;
  semester: number;
  dayOfWeek: WeekDay;
  startTime: string;
  endTime: string;
  courseCode: string;
  courseTitle: string;
  facultyName: string;
  room: string;
  slotType: SlotType;
};

type CourseQuickOption = {
  id: string;
  courseCode: string;
  title: string;
  classId: string;
  semester: number;
  facultyName?: string;
};

type AttendanceRow = {
  id: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  classId: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  semester: number;
  academicYear: string;
  attendedClasses: number;
  totalClasses: number;
  percent: number;
  lastMarkedAt: string | null;
};

type StudentOption = {
  studentId: string;
  rollNumber: string;
  fullName: string;
  classId: string;
  semester: number;
};

/**
 * Purpose: Execute an authenticated JSON request against Admin academic endpoints with CSRF protection.
 * Inputs: Endpoint path relative to /api, CSRF token, and optional Fetch RequestInit.
 * Outputs: Unwrapped JSON data payload typed as T.
 * Side Effects: Performs HTTP request to backend API.
 */
async function academicApi<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string; message?: string };
  if (!res.ok) throw new Error(body.error || body.message || `Request failed (${res.status})`);
  return body.data as T;
}

/**
 * Purpose: Render Admin management workspace for course offerings (Academics) with create, edit, and archive actions.
 * Inputs: CSRF token, global search query, refresh counter, canManage flag, and onChanged callback.
 * Outputs: AdminAcademicsView JSX element.
 * Side Effects: Fetches /api/admin/academics and mutates course offerings.
 */
export function AdminAcademicsView({
  csrf,
  query,
  refresh,
  canManage,
  onChanged,
}: {
  csrf: string;
  query: string;
  refresh: number;
  canManage: boolean;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<CourseOfferingRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [programs, setPrograms] = useState<ProgramOption[]>([]);
  const [facultyNames, setFacultyNames] = useState<string[]>([]);
  const [deptFilter, setDeptFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [undoCourse, setUndoCourse] = useState<{ id: string; label: string; expiresAt: number } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CourseOfferingRow | null>(null);
  const [courseCode, setCourseCode] = useState('');
  const [title, setTitle] = useState('');
  const [credits, setCredits] = useState('4');
  const [departmentId, setDepartmentId] = useState('');
  const [programId, setProgramId] = useState('');
  const [classId, setClassId] = useState('');
  const [section, setSection] = useState('A');
  const [semester, setSemester] = useState('1');
  const [facultyName, setFacultyName] = useState('');
  const [description, setDescription] = useState('');
  const [highlights, setHighlights] = useState('');
  const [syllabusUrl, setSyllabusUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (deptFilter) params.set('departmentId', deptFilter);
      if (semFilter) params.set('semester', semFilter);
      if (query.trim()) params.set('q', query.trim());
      const res = await academicApi<{
        items: CourseOfferingRow[];
        departments: DepartmentOption[];
        programs?: ProgramOption[];
        facultyNames: string[];
      }>(`/admin/academics?${params.toString()}`, csrf);
      setItems(res.items);
      setDepartments(res.departments);
      setPrograms(Array.isArray(res.programs) ? res.programs : []);
      setFacultyNames(res.facultyNames);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load courses.');
    } finally {
      setLoading(false);
    }
  }, [csrf, deptFilter, semFilter, query]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  function openModal(item?: CourseOfferingRow) {
    setModalError('');
    if (item) {
      setEditing(item);
      setCourseCode(item.courseCode);
      setTitle(item.title);
      setCredits(String(item.credits));
      setDepartmentId(item.departmentId);
      setProgramId(item.programId ?? '');
      setClassId(item.classId);
      setSection(item.section ?? 'A');
      setSemester(String(item.semester));
      setFacultyName(item.facultyName);
      setDescription(item.description ?? '');
      setHighlights((item.highlights ?? []).join('\n'));
      setSyllabusUrl(item.syllabusUrl);
    } else {
      setEditing(null);
      setCourseCode('');
      setTitle('');
      setCredits('4');
      setDepartmentId(departments[0]?._id ?? '');
      setProgramId('');
      setClassId('');
      setSection('A');
      setSemester('1');
      setFacultyName('');
      setDescription('');
      setHighlights('');
      setSyllabusUrl('');
    }
    setModalOpen(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setModalError('');
    try {
      const payload = {
        courseCode,
        title,
        credits: Number(credits),
        departmentId,
        programId: programId || null,
        classId,
        section: section.trim().toUpperCase() || 'A',
        semester: Number(semester),
        facultyName,
        description: description.trim(),
        highlights: highlights.split(/[\n,]/).map((s) => s.trim()).filter(Boolean).slice(0, 10),
        syllabusUrl,
      };
      if (editing) {
        await academicApi(`/admin/academics/${encodeURIComponent(editing.id)}`, csrf, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onChanged('Course offering updated.');
      } else {
        await academicApi('/admin/academics', csrf, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onChanged('Course offering created and matching students enrolled.');
      }
      setModalOpen(false);
      await load();
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : 'Unable to save course offering.');
    } finally {
      setBusy(false);
    }
  }

  async function archive(item: CourseOfferingRow) {
    if (!window.confirm(`Delete course ${item.courseCode} (${item.classId})? You can undo for 10 seconds.`)) return;
    try {
      await academicApi(`/admin/academics/${encodeURIComponent(item.id)}`, csrf, { method: 'DELETE' });
      setUndoCourse({ id: item.id, label: item.courseCode, expiresAt: Date.now() + 10_000 });
      onChanged(`Deleted ${item.courseCode}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete course.');
    }
  }

  async function undoDeleteCourse() {
    if (!undoCourse || undoBusy) return;
    setUndoBusy(true);
    try {
      await academicApi(`/admin/academics/${encodeURIComponent(undoCourse.id)}/restore`, csrf, { method: 'POST', body: '{}' });
      const label = undoCourse.label;
      setUndoCourse(null);
      await load();
      onChanged(`Restored ${label}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore course.');
    } finally {
      setUndoBusy(false);
    }
  }

  const totalCredits = useMemo(() => items.reduce((sum, item) => sum + item.credits, 0), [items]);
  const distinctClasses = useMemo(() => new Set(items.map((item) => item.classId)).size, [items]);

  return (
    <>
      <PageHeader
        eyebrow="ACADEMIC STRUCTURE"
        title="Academics"
        subtitle="Create and manage course offerings, faculty assignments, and semester classes."
        actions={
          canManage ? (
            <button type="button" className="btn btn-primary" onClick={() => openModal()}>
              <SwissIcon name="plus" size={14} />
              Add course
            </button>
          ) : undefined
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Course Offerings', value: items.length.toLocaleString(), note: 'Active in authorized scope' },
          { label: 'Classes Covered', value: distinctClasses.toLocaleString(), note: 'Distinct class sections' },
          { label: 'Total Credits', value: totalCredits.toLocaleString(), note: 'Combined active credit load' },
        ]}
      />

      <SectionBlock title="Course catalog" caption="Synced live with Student Portal courses and enrollments" flushBody>
        <FilterToolbar
          left={
            <>
              <select className="input select-input" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} aria-label="Filter by department">
                <option value="">All departments</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.code} · {d.name}
                  </option>
                ))}
              </select>
              <select className="input select-input" value={semFilter} onChange={(e) => setSemFilter(e.target.value)} aria-label="Filter by semester">
                <option value="">All semesters</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((sem) => (
                  <option key={sem} value={String(sem)}>
                    Semester {sem}
                  </option>
                ))}
              </select>
            </>
          }
          right={<span className="secondary-text tabular-nums">{items.length} course(s)</span>}
        />

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Course title</th>
                <th>Class & Sem</th>
                <th>Department</th>
                <th>Faculty</th>
                <th>Enrolled</th>
                {canManage && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="tabular-nums primary-text">{item.courseCode}</td>
                  <td>
                    <div className="primary-text">{item.title}</div>
                    <div className="secondary-text">{item.credits} credits</div>
                  </td>
                  <td className="tabular-nums">
                    {item.classId} · Sem {item.semester}
                  </td>
                  <td>{item.departmentCode || item.departmentName || '—'}</td>
                  <td>{item.facultyName}</td>
                  <td className="tabular-nums">{item.enrolledCount}</td>
                  {canManage && (
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" className="table-action" onClick={() => openModal(item)}>
                          Edit
                        </button>
                        <button type="button" className="table-action" style={{ color: 'var(--accent-red)' }} onClick={() => void archive(item)}>
                          Delete
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <EmptyState message="Loading course offerings…" />}
          {!loading && !items.length && <EmptyState message="No course offerings found. Use Add course to create one." />}
        </div>
      </SectionBlock>

      {modalOpen && (
        <DialogModal title={editing ? `Edit course · ${editing.courseCode}` : 'Add course offering'} onClose={() => setModalOpen(false)}>
          <form onSubmit={save}>
            {modalError && <InlineNotice tone="warning">{modalError}</InlineNotice>}
            <div className="form-grid">
              <FormField label="Course code">
                <input className="input" value={courseCode} onChange={(e) => setCourseCode(e.target.value)} required maxLength={24} placeholder="e.g. BCA-301" />
              </FormField>
              <FormField label="Course title">
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={160} placeholder="e.g. Node.js Backend Engineering" />
              </FormField>
              <FormField label="Department">
                <select className="input" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setProgramId(''); }} required>
                  <option value="">Select department</option>
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.code} · {d.name}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Program (optional)">
                <select className="input" value={programId} onChange={(e) => setProgramId(e.target.value)}>
                  <option value="">— General / Unlinked —</option>
                  {programs.filter((p) => !departmentId || p.departmentId === departmentId).map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Class ID">
                <input className="input" value={classId} onChange={(e) => setClassId(e.target.value)} required maxLength={80} placeholder="e.g. BCA-2026-A" />
              </FormField>
              <FormField label="Section">
                <input className="input" value={section} onChange={(e) => setSection(e.target.value.toUpperCase())} maxLength={16} placeholder="A" />
              </FormField>
              <FormField label="Semester">
                <input className="input" type="number" min={1} max={12} value={semester} onChange={(e) => setSemester(e.target.value)} required />
              </FormField>
              <FormField label="Credits">
                <input className="input" type="number" min={1} max={10} value={credits} onChange={(e) => setCredits(e.target.value)} required />
              </FormField>
              <FormField label="Faculty name">
                <input
                  className="input"
                  list="admin-faculty-names"
                  value={facultyName}
                  onChange={(e) => setFacultyName(e.target.value)}
                  required
                  maxLength={120}
                  placeholder="Enter or pick faculty name"
                />
                <datalist id="admin-faculty-names">
                  {facultyNames.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </FormField>
              <FormField label="Syllabus URL (optional HTTPS)">
                <input className="input" value={syllabusUrl} onChange={(e) => setSyllabusUrl(e.target.value)} maxLength={500} placeholder="https://..." />
              </FormField>
              <FormField label="About This Course / What Is Offered" fullWidth>
                <textarea className="input" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Core topics, labs, and outcomes offered…" />
              </FormField>
              <FormField label="Highlights (comma or new line separated)" fullWidth>
                <textarea className="input" rows={2} value={highlights} onChange={(e) => setHighlights(e.target.value)} placeholder="Practical Lab, Capstone Project" />
              </FormField>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModalOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Saving…' : editing ? 'Save changes' : 'Create course'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}
      {undoCourse && (
        <UndoToast
          label={undoCourse.label}
          expiresAt={undoCourse.expiresAt}
          busy={undoBusy}
          onUndo={() => void undoDeleteCourse()}
          onExpire={() => setUndoCourse(null)}
        />
      )}
    </>
  );
}

/**
 * Purpose: Render Admin timetable management workspace with schedule filtering and CRUD controls.
 * Inputs: CSRF token, search query, refresh counter, and onChanged callback.
 * Outputs: AdminTimetableView JSX element.
 * Side Effects: Fetches /api/admin/timetable and mutates TimetableSlot records.
 */
export function AdminTimetableView({
  csrf,
  query,
  refresh,
  onChanged,
}: {
  csrf: string;
  query: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<TimetableSlotRow[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [courses, setCourses] = useState<CourseQuickOption[]>([]);
  const [classFilter, setClassFilter] = useState('');
  const [dayFilter, setDayFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [undoSlot, setUndoSlot] = useState<{ id: string; label: string; expiresAt: number } | null>(null);
  const [undoSlotBusy, setUndoSlotBusy] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TimetableSlotRow | null>(null);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [classId, setClassId] = useState('');
  const [semester, setSemester] = useState('1');
  const [dayOfWeek, setDayOfWeek] = useState<WeekDay>('MON');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [courseCode, setCourseCode] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [facultyName, setFacultyName] = useState('');
  const [room, setRoom] = useState('');
  const [slotType, setSlotType] = useState<SlotType>('lecture');
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (classFilter) params.set('classId', classFilter);
      if (dayFilter) params.set('dayOfWeek', dayFilter);
      if (semFilter) params.set('semester', semFilter);
      const res = await academicApi<{
        items: TimetableSlotRow[];
        classes: string[];
        courses: CourseQuickOption[];
      }>(`/admin/timetable?${params.toString()}`, csrf);
      setItems(res.items);
      setClasses(res.classes);
      setCourses(res.courses);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load timetable.');
    } finally {
      setLoading(false);
    }
  }, [csrf, classFilter, dayFilter, semFilter]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  function applyCourseSelection(id: string) {
    setSelectedCourseId(id);
    const chosen = courses.find((c) => c.id === id);
    if (!chosen) return;
    setClassId(chosen.classId);
    setSemester(String(chosen.semester));
    setCourseCode(chosen.courseCode);
    setCourseTitle(chosen.title);
    if (chosen.facultyName) setFacultyName(chosen.facultyName);
  }

  function openModal(slot?: TimetableSlotRow) {
    setModalError('');
    setSelectedCourseId('');
    if (slot) {
      setEditing(slot);
      setClassId(slot.classId);
      setSemester(String(slot.semester));
      setDayOfWeek(slot.dayOfWeek);
      setStartTime(slot.startTime);
      setEndTime(slot.endTime);
      setCourseCode(slot.courseCode);
      setCourseTitle(slot.courseTitle);
      setFacultyName(slot.facultyName);
      setRoom(slot.room);
      setSlotType(slot.slotType);
    } else {
      setEditing(null);
      setClassId(classFilter || classes[0] || '');
      setSemester(semFilter || '1');
      setDayOfWeek((dayFilter as WeekDay) || 'MON');
      setStartTime('09:00');
      setEndTime('10:00');
      setCourseCode('');
      setCourseTitle('');
      setFacultyName('');
      setRoom('');
      setSlotType('lecture');
    }
    setModalOpen(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setModalError('');
    try {
      const payload = {
        classId,
        semester: Number(semester),
        dayOfWeek,
        startTime,
        endTime,
        courseCode,
        courseTitle,
        facultyName,
        room,
        slotType,
      };
      if (editing) {
        await academicApi(`/admin/timetable/${encodeURIComponent(editing.id)}`, csrf, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onChanged('Timetable slot updated.');
      } else {
        await academicApi('/admin/timetable', csrf, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onChanged('Timetable slot added.');
      }
      setModalOpen(false);
      await load();
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : 'Unable to save timetable slot.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(slot: TimetableSlotRow) {
    if (!window.confirm(`Delete ${slot.courseCode} (${slot.dayOfWeek} ${slot.startTime}) for ${slot.classId}?`)) return;
    try {
      await academicApi(`/admin/timetable/${encodeURIComponent(slot.id)}`, csrf, { method: 'DELETE' });
      setUndoSlot({ id: slot.id, label: `${slot.courseCode} (${slot.dayOfWeek})`, expiresAt: Date.now() + 10_000 });
      onChanged('Timetable slot deleted.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete slot.');
    }
  }

  async function undoRemoveSlot() {
    if (!undoSlot || undoSlotBusy) return;
    setUndoSlotBusy(true);
    try {
      await academicApi(`/admin/timetable/${encodeURIComponent(undoSlot.id)}/restore`, csrf, { method: 'POST', body: '{}' });
      const label = undoSlot.label;
      setUndoSlot(null);
      await load();
      onChanged(`Restored ${label}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore slot.');
    } finally {
      setUndoSlotBusy(false);
    }
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (s) =>
        s.classId.toLowerCase().includes(q) ||
        s.courseCode.toLowerCase().includes(q) ||
        s.courseTitle.toLowerCase().includes(q) ||
        s.facultyName.toLowerCase().includes(q) ||
        s.room.toLowerCase().includes(q),
    );
  }, [items, query]);

  return (
    <>
      <PageHeader
        eyebrow="ACADEMIC SCHEDULE"
        title="Timetable"
        subtitle="Create and manage class timetable slots visible across Student and Admin portals."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openModal()}>
            <SwissIcon name="plus" size={14} />
            Add slot
          </button>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Scheduled Slots', value: visible.length.toLocaleString(), note: 'Weekly lecture, lab & tutorial blocks' },
          { label: 'Classes Scheduled', value: new Set(visible.map((s) => s.classId)).size.toLocaleString(), note: 'Active timetable sections' },
          { label: 'Courses Mapped', value: new Set(visible.map((s) => s.courseCode)).size.toLocaleString(), note: 'Distinct subject codes' },
        ]}
      />

      <SectionBlock title="Weekly timetable slots" caption="Changes sync immediately to Student Portal timetable" flushBody>
        <FilterToolbar
          left={
            <>
              <select className="input select-input" value={classFilter} onChange={(e) => setClassFilter(e.target.value)} aria-label="Filter by class">
                <option value="">All classes</option>
                {classes.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select className="input select-input" value={dayFilter} onChange={(e) => setDayFilter(e.target.value)} aria-label="Filter by day">
                <option value="">All days</option>
                {WEEK_DAYS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
              <select className="input select-input" value={semFilter} onChange={(e) => setSemFilter(e.target.value)} aria-label="Filter by semester">
                <option value="">All semesters</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((sem) => (
                  <option key={sem} value={String(sem)}>Sem {sem}</option>
                ))}
              </select>
            </>
          }
          right={<span className="secondary-text tabular-nums">{visible.length} slot(s)</span>}
        />

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Day & Time</th>
                <th>Class & Sem</th>
                <th>Course</th>
                <th>Faculty</th>
                <th>Room & Type</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((slot) => (
                <tr key={slot.id}>
                  <td className="tabular-nums">
                    <div className="primary-text">{slot.dayOfWeek}</div>
                    <div className="secondary-text">{slot.startTime} – {slot.endTime}</div>
                  </td>
                  <td className="tabular-nums">{slot.classId} · Sem {slot.semester}</td>
                  <td>
                    <div className="primary-text">{slot.courseCode}</div>
                    <div className="secondary-text">{slot.courseTitle}</div>
                  </td>
                  <td>{slot.facultyName}</td>
                  <td>
                    <div>{slot.room}</div>
                    <StatusBadge status={slot.slotType} tone="neutral" />
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="table-action" onClick={() => openModal(slot)}>Edit</button>
                      <button type="button" className="table-action" style={{ color: 'var(--accent-red)' }} onClick={() => void remove(slot)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <EmptyState message="Loading timetable…" />}
          {!loading && !visible.length && <EmptyState message="No timetable slots found. Use Add slot to schedule classes." />}
        </div>
      </SectionBlock>

      {modalOpen && (
        <DialogModal title={editing ? `Edit slot · ${editing.courseCode}` : 'Add timetable slot'} onClose={() => setModalOpen(false)}>
          <form onSubmit={save}>
            {modalError && <InlineNotice tone="warning">{modalError}</InlineNotice>}
            {courses.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <FormField label="Quick-fill from course offering (optional)">
                  <select className="input" value={selectedCourseId} onChange={(e) => applyCourseSelection(e.target.value)}>
                    <option value="">Choose an existing course…</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.courseCode} · {c.title} ({c.classId}, Sem {c.semester})
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
            )}
            <div className="form-grid">
              <FormField label="Class ID">
                <input className="input" value={classId} onChange={(e) => setClassId(e.target.value)} required maxLength={80} placeholder="e.g. BCA-2026-A" />
              </FormField>
              <FormField label="Semester">
                <input className="input" type="number" min={1} max={12} value={semester} onChange={(e) => setSemester(e.target.value)} required />
              </FormField>
              <FormField label="Day">
                <select className="input" value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value as WeekDay)}>
                  {WEEK_DAYS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Slot type">
                <select className="input" value={slotType} onChange={(e) => setSlotType(e.target.value as SlotType)}>
                  <option value="lecture">Lecture</option>
                  <option value="lab">Lab</option>
                  <option value="tutorial">Tutorial</option>
                </select>
              </FormField>
              <FormField label="Start time (24h)">
                <input className="input" value={startTime} onChange={(e) => setStartTime(e.target.value)} required placeholder="09:00" />
              </FormField>
              <FormField label="End time (24h)">
                <input className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} required placeholder="10:00" />
              </FormField>
              <FormField label="Course code">
                <input className="input" value={courseCode} onChange={(e) => setCourseCode(e.target.value)} required maxLength={24} placeholder="BCA-301" />
              </FormField>
              <FormField label="Course title">
                <input className="input" value={courseTitle} onChange={(e) => setCourseTitle(e.target.value)} required maxLength={160} placeholder="Node.js Backend" />
              </FormField>
              <FormField label="Faculty name">
                <input className="input" value={facultyName} onChange={(e) => setFacultyName(e.target.value)} required maxLength={120} placeholder="Prof. Sharma" />
              </FormField>
              <FormField label="Room / Lab">
                <input className="input" value={room} onChange={(e) => setRoom(e.target.value)} required maxLength={40} placeholder="Room 204" />
              </FormField>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModalOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Saving…' : editing ? 'Save changes' : 'Add slot'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}
      {undoSlot && (
        <UndoToast
          label={undoSlot.label}
          expiresAt={undoSlot.expiresAt}
          busy={undoSlotBusy}
          onUndo={() => void undoRemoveSlot()}
          onExpire={() => setUndoSlot(null)}
        />
      )}
    </>
  );
}

/**
 * Purpose: Render Admin attendance oversight, daily class marking, and record adjustment controls.
 * Inputs: CSRF token, search query, refresh counter, and onChanged callback.
 * Outputs: AdminAttendanceView JSX element.
 * Side Effects: Fetches /api/admin/attendance and submits attendance mark/update requests.
 */
export function AdminAttendanceView({
  csrf,
  query,
  refresh,
  onChanged,
}: {
  csrf: string;
  query: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<AttendanceRow[]>([]);
  const [overallPercent, setOverallPercent] = useState<number | null>(null);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [courses, setCourses] = useState<CourseQuickOption[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [classFilter, setClassFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [adminAttTab, setAdminAttTab] = useState<'totals' | 'qr-reports' | 'buildings'>('qr-reports');

  const [markOpen, setMarkOpen] = useState(false);
  const [markCourseId, setMarkCourseId] = useState('');
  const [markDate, setMarkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [markTopic, setMarkTopic] = useState('');
  const [marksMap, setMarksMap] = useState<Record<string, MarkStatus>>({});
  const [markBusy, setMarkBusy] = useState(false);
  const [markError, setMarkError] = useState('');

  const [adjustTarget, setAdjustTarget] = useState<AttendanceRow | null>(null);
  const [adjustTotal, setAdjustTotal] = useState('0');
  const [adjustAttended, setAdjustAttended] = useState('0');
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustError, setAdjustError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (classFilter) params.set('classId', classFilter);
      if (courseFilter) params.set('courseCode', courseFilter);
      if (query.trim()) params.set('q', query.trim());
      const res = await academicApi<{
        items: AttendanceRow[];
        overallPercent: number | null;
        students: StudentOption[];
        courses: CourseQuickOption[];
        classes: string[];
      }>(`/admin/attendance?${params.toString()}`, csrf);
      setItems(res.items);
      setOverallPercent(res.overallPercent);
      setStudents(res.students);
      setCourses(res.courses);
      setClasses(res.classes);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load attendance.');
    } finally {
      setLoading(false);
    }
  }, [csrf, classFilter, courseFilter, query]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === markCourseId) ?? null,
    [courses, markCourseId],
  );

  const classStudents = useMemo(() => {
    if (!selectedCourse) return [];
    const matching = students.filter(
      (s) => s.classId === selectedCourse.classId && s.semester === selectedCourse.semester,
    );
    return matching.length ? matching : students.filter((s) => s.classId === selectedCourse.classId);
  }, [students, selectedCourse]);

  function openMarkModal() {
    setMarkError('');
    setMarkTopic('');
    const initialCourse = courses[0]?.id ?? '';
    setMarkCourseId(initialCourse);
    setMarkDate(new Date().toISOString().slice(0, 10));
    const defaults: Record<string, MarkStatus> = {};
    if (initialCourse) {
      const c = courses[0];
      students
        .filter((s) => s.classId === c.classId)
        .forEach((s) => {
          defaults[s.studentId] = 'present';
        });
    }
    setMarksMap(defaults);
    setMarkOpen(true);
  }

  function handleCourseChange(nextId: string) {
    setMarkCourseId(nextId);
    const chosen = courses.find((c) => c.id === nextId);
    const defaults: Record<string, MarkStatus> = {};
    if (chosen) {
      students
        .filter((s) => s.classId === chosen.classId)
        .forEach((s) => {
          defaults[s.studentId] = 'present';
        });
    }
    setMarksMap(defaults);
  }

  async function submitMark(event: FormEvent) {
    event.preventDefault();
    if (!selectedCourse || !classStudents.length) return;
    setMarkBusy(true);
    setMarkError('');
    try {
      const entries = classStudents.map((s) => ({
        studentId: s.studentId,
        status: marksMap[s.studentId] ?? 'present',
      }));
      await academicApi('/admin/attendance/mark', csrf, {
        method: 'POST',
        body: JSON.stringify({
          courseOfferingId: selectedCourse.id,
          date: markDate,
          topic: markTopic,
          entries,
        }),
      });
      setMarkOpen(false);
      onChanged(`Attendance marked for ${entries.length} student(s).`);
      await load();
    } catch (cause) {
      setMarkError(cause instanceof Error ? cause.message : 'Unable to mark attendance.');
    } finally {
      setMarkBusy(false);
    }
  }

  function openAdjust(row: AttendanceRow) {
    setAdjustTarget(row);
    setAdjustTotal(String(row.totalClasses));
    setAdjustAttended(String(row.attendedClasses));
    setAdjustError('');
  }

  async function submitAdjust(event: FormEvent) {
    event.preventDefault();
    if (!adjustTarget) return;
    setAdjustBusy(true);
    setAdjustError('');
    try {
      await academicApi(`/admin/attendance/${encodeURIComponent(adjustTarget.id)}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({
          totalClasses: Number(adjustTotal),
          attendedClasses: Number(adjustAttended),
        }),
      });
      setAdjustTarget(null);
      onChanged('Attendance record updated.');
      await load();
    } catch (cause) {
      setAdjustError(cause instanceof Error ? cause.message : 'Unable to update attendance.');
    } finally {
      setAdjustBusy(false);
    }
  }

  const below75Count = useMemo(() => items.filter((r) => r.totalClasses > 0 && r.percent < 75).length, [items]);

  return (
    <>
      <PageHeader
        eyebrow="STUDENT ATTENDANCE"
        title="Attendance"
        subtitle="Mark daily class attendance and manage student attendance totals within scope."
        actions={
          <button type="button" className="btn btn-primary" onClick={openMarkModal} disabled={!courses.length}>
            <SwissIcon name="plus" size={14} />
            Mark attendance
          </button>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <div className="qr-mode-bar" role="tablist" aria-label="Admin attendance views">
        <button
          type="button"
          className={`qr-mode-btn ${adminAttTab === 'qr-reports' ? 'active' : ''}`}
          onClick={() => setAdminAttTab('qr-reports')}
        >
          QR Drill-Down Reports
        </button>
        <button
          type="button"
          className={`qr-mode-btn ${adminAttTab === 'totals' ? 'active' : ''}`}
          onClick={() => setAdminAttTab('totals')}
        >
          Student Totals &amp; Manual Sheet
        </button>
        <button
          type="button"
          className={`qr-mode-btn ${adminAttTab === 'buildings' ? 'active' : ''}`}
          onClick={() => setAdminAttTab('buildings')}
        >
          Campus Buildings (GPS)
        </button>
      </div>

      {adminAttTab === 'qr-reports' && <AdminQrAttendanceReports />}
      {adminAttTab === 'buildings' && <CampusBuildingsManager csrf={csrf} onToast={onChanged} />}

      {adminAttTab === 'totals' && !courses.length && !loading && (
        <InlineNotice>
          Add at least one course offering under Academics and onboard students before marking daily class attendance.
        </InlineNotice>
      )}

      {adminAttTab === 'totals' && (
        <>
      <StatStrip
        items={[
          { label: 'Overall Attendance', value: overallPercent !== null ? `${overallPercent}%` : '—', note: 'Across filtered records' },
          { label: 'Tracked Records', value: items.length.toLocaleString(), note: `${students.length} active students in scope` },
          { label: 'Below 75% Threshold', value: below75Count.toLocaleString(), note: 'Records requiring attention' },
        ]}
      />

      <SectionBlock title="Attendance register" caption="Updates sync immediately with Student and Parent portals" flushBody>
        <FilterToolbar
          left={
            <>
              <select className="input select-input" value={classFilter} onChange={(e) => setClassFilter(e.target.value)} aria-label="Filter by class">
                <option value="">All classes</option>
                {classes.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select className="input select-input" value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} aria-label="Filter by course">
                <option value="">All courses</option>
                {[...new Set(courses.map((c) => c.courseCode))].map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </>
          }
          right={<span className="secondary-text tabular-nums">{items.length} record(s)</span>}
        />

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Class & Sem</th>
                <th>Course</th>
                <th>Attended / Total</th>
                <th>Percentage</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="primary-text">{row.studentName}</div>
                    <div className="secondary-text tabular-nums">{row.rollNumber || row.studentId}</div>
                  </td>
                  <td className="tabular-nums">{row.classId} · Sem {row.semester}</td>
                  <td>
                    <div className="primary-text">{row.courseCode}</div>
                    <div className="secondary-text">{row.courseTitle}</div>
                  </td>
                  <td className="tabular-nums">{row.attendedClasses} / {row.totalClasses}</td>
                  <td className="tabular-nums">
                    <StatusBadge status={`${row.percent}%`} tone={row.percent >= 75 ? 'success' : 'warning'} />
                  </td>
                  <td>
                    <button type="button" className="table-action" onClick={() => openAdjust(row)}>
                      Adjust
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <EmptyState message="Loading attendance register…" />}
          {!loading && !items.length && <EmptyState message="No attendance records yet. Use Mark attendance to record a session." />}
        </div>
      </SectionBlock>
        </>
      )}

      {markOpen && (
        <DialogModal title="Mark class attendance" onClose={() => setMarkOpen(false)}>
          <form onSubmit={submitMark}>
            {markError && <InlineNotice tone="warning">{markError}</InlineNotice>}
            <div className="form-grid">
              <FormField label="Course offering">
                <select className="input" value={markCourseId} onChange={(e) => handleCourseChange(e.target.value)} required>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.courseCode} · {c.title} ({c.classId}, Sem {c.semester})
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Session date">
                <input className="input" type="date" value={markDate} onChange={(e) => setMarkDate(e.target.value)} required />
              </FormField>
              <FormField label="Topic covered (optional)">
                <input className="input" value={markTopic} onChange={(e) => setMarkTopic(e.target.value)} maxLength={160} placeholder="e.g. Express Middleware & Routing" />
              </FormField>
            </div>

            <div style={{ marginTop: 12, maxHeight: 260, overflowY: 'auto', border: '1px solid var(--border-grid)' }}>
              {classStudents.length === 0 ? (
                <div style={{ padding: 14 }} className="secondary-text">
                  No active students found in class {selectedCourse?.classId ?? 'selected'}. Onboard students in the Students tab first.
                </div>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {classStudents.map((s) => {
                      const current = marksMap[s.studentId] ?? 'present';
                      return (
                        <tr key={s.studentId}>
                          <td>
                            <div className="primary-text">{s.fullName}</div>
                            <div className="secondary-text tabular-nums">{s.rollNumber}</div>
                          </td>
                          <td>
                            <select
                              className="input"
                              value={current}
                              onChange={(e) =>
                                setMarksMap((prev) => ({ ...prev, [s.studentId]: e.target.value as MarkStatus }))
                              }
                            >
                              <option value="present">Present</option>
                              <option value="absent">Absent</option>
                              <option value="late">Late</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setMarkOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={markBusy || classStudents.length === 0}>
                {markBusy ? 'Saving…' : 'Save attendance'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}

      {adjustTarget && (
        <DialogModal title={`Adjust attendance · ${adjustTarget.studentName}`} onClose={() => setAdjustTarget(null)}>
          <form onSubmit={submitAdjust}>
            {adjustError && <InlineNotice tone="warning">{adjustError}</InlineNotice>}
            <div className="form-grid">
              <FormField label="Attended classes">
                <input className="input" type="number" min={0} max={500} value={adjustAttended} onChange={(e) => setAdjustAttended(e.target.value)} required />
              </FormField>
              <FormField label="Total classes">
                <input className="input" type="number" min={0} max={500} value={adjustTotal} onChange={(e) => setAdjustTotal(e.target.value)} required />
              </FormField>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setAdjustTarget(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={adjustBusy}>
                {adjustBusy ? 'Saving…' : 'Save totals'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}
    </>
  );
}
