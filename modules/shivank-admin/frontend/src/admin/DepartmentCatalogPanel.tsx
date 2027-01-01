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
} from '../../../../../shared/components/src';
import { request } from './adminTypes';

export interface CatalogDepartmentSummary {
  _id: string;
  code: string;
  name: string;
  description?: string;
  hodName?: string | null;
  deanNames?: string[];
}

interface CatalogProgram {
  _id: string;
  code: string;
  name: string;
  degreeType: string;
  durationSemesters: number;
  description: string;
  highlights: string[];
  eligibility: string;
  totalSeats: number;
  isActive: boolean;
  courseCount: number;
  studentCount: number;
}

interface CatalogPerson {
  id: string;
  loginId: string;
  displayName: string;
  email: string;
}

interface CatalogCourse {
  _id: string;
  courseCode: string;
  title: string;
  classId: string;
  section: string;
  semester: number;
  credits: number;
  facultyName: string;
  assignedFaculty: CatalogPerson[];
  classMentors: CatalogPerson[];
  programId: string | null;
  programCode: string;
  programName: string;
  description: string;
  highlights: string[];
  syllabusUrl: string;
  enrolledCount: number;
}

interface CatalogStudent {
  studentId: string;
  rollNumber: string;
  fullName: string;
  classId: string;
  semester: number;
  program: string;
  programId: string | null;
  status: string;
}

interface CatalogTimetable {
  _id: string;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  courseCode: string;
  courseTitle: string;
  classId: string;
  semester: number;
  room: string;
  slotType: string;
  facultyName: string;
}

interface CatalogClass {
  classId: string;
  semester: number;
  programCode: string;
  programName: string;
  studentCount: number;
  courseCount: number;
  timetableCount: number;
  mentors: CatalogPerson[];
  faculty: Array<CatalogPerson & { courses: string[] }>;
  courseCodes: string[];
  students: CatalogStudent[];
  timetableSlots: CatalogTimetable[];
}

interface CatalogFaculty {
  _id: string;
  loginId: string;
  displayName: string;
  email: string;
  status: string;
  roles: string[];
  assignedCourses: Array<{ id: string; courseCode: string; title: string; classId: string; section: string }>;
}

interface DepartmentCatalogPayload {
  department: { _id: string; code: string; name: string; description: string; status: string };
  counts: {
    programs: number;
    courses: number;
    classes: number;
    students: number;
    faculty: number;
    timetableSlots: number;
  };
  programs: CatalogProgram[];
  courses: CatalogCourse[];
  classes: CatalogClass[];
  faculty: CatalogFaculty[];
  students: CatalogStudent[];
  timetable: CatalogTimetable[];
}

type CatalogTab = 'programs' | 'courses' | 'classes' | 'faculty' | 'timetable';

/**
 * Purpose: Parse comma- or newline-separated highlight bullets into a clean trimmed array (max 10 items).
 * Inputs: Raw textarea string.
 * Outputs: Array of non-empty highlight strings (each <= 120 chars).
 * Side Effects: None.
 */
function parseHighlights(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10)
    .map((s) => s.slice(0, 120));
}

/**
 * Purpose: Full-width inline Department -> Program -> Course -> Class/Section drill-down shared by Admin and Dean/HOD portals.
 * Displays live counts, course offerings/highlights, assigned faculty, class mentors, students, and weekly timetable,
 * plus inline Create/Edit dialogs for Programs and Courses/Classes within the actor's permission scope.
 * Inputs: Target department summary, mode ('admin' | 'hod'), CSRF token, permission flags, onBack, onChanged callbacks.
 * Outputs: Swiss Academic full-width drill-down panel JSX element.
 * Side Effects: Fetches and mutates department catalog records via /api/admin/* or /api/faculty/hod/*.
 */
export function DepartmentCatalogPanel({
  department,
  mode,
  csrf,
  canManagePrograms,
  canManageCourses,
  onBack,
  onChanged,
}: {
  department: CatalogDepartmentSummary;
  mode: 'admin' | 'hod';
  csrf: string;
  canManagePrograms: boolean;
  canManageCourses: boolean;
  onBack: () => void;
  onChanged: (message: string) => void;
}) {
  const [data, setData] = useState<DepartmentCatalogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<CatalogTab>('courses');
  const [search, setSearch] = useState('');
  const [dayFilter, setDayFilter] = useState('');
  const [classFilter, setClassFilter] = useState('');

  // Detail inspection modals
  const [selectedCourse, setSelectedCourse] = useState<CatalogCourse | null>(null);
  const [selectedClass, setSelectedClass] = useState<CatalogClass | null>(null);
  const [detailStudentSearch, setDetailStudentSearch] = useState('');

  // Program create/edit modal state
  const [programModalOpen, setProgramModalOpen] = useState(false);
  const [editingProgram, setEditingProgram] = useState<CatalogProgram | null>(null);
  const [pCode, setPCode] = useState('');
  const [pName, setPName] = useState('');
  const [pDegree, setPDegree] = useState('UG');
  const [pDuration, setPDuration] = useState('6');
  const [pSeats, setPSeats] = useState('60');
  const [pEligibility, setPEligibility] = useState('');
  const [pDescription, setPDescription] = useState('');
  const [pHighlights, setPHighlights] = useState('');
  const [pBusy, setPBusy] = useState(false);
  const [pError, setPError] = useState('');

  // Course / Class create/edit modal state
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CatalogCourse | null>(null);
  const [cCode, setCCode] = useState('');
  const [cTitle, setCTitle] = useState('');
  const [cProgramId, setCProgramId] = useState('');
  const [cClassId, setCClassId] = useState('');
  const [cSection, setCSection] = useState('A');
  const [cSemester, setCSemester] = useState('1');
  const [cCredits, setCCredits] = useState('4');
  const [cFaculty, setCFaculty] = useState('');
  const [cDescription, setCDescription] = useState('');
  const [cHighlights, setCHighlights] = useState('');
  const [cSyllabusUrl, setCSyllabusUrl] = useState('');
  const [cBusy, setCBusy] = useState(false);
  const [cError, setCError] = useState('');

  const catalogEndpoint =
    mode === 'admin'
      ? `/admin/departments/${encodeURIComponent(department._id)}/overview`
      : `/faculty/hod/departments/${encodeURIComponent(department._id)}/catalog`;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const payload = await request<DepartmentCatalogPayload>(catalogEndpoint, csrf);
      setData(payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load department catalog.');
    } finally {
      setLoading(false);
    }
  }, [catalogEndpoint, csrf]);

  useEffect(() => {
    void load();
  }, [load]);

  const q = search.trim().toLowerCase();

  const filteredPrograms = useMemo(() => {
    const list = data?.programs ?? [];
    if (!q) return list;
    return list.filter((p) => `${p.code} ${p.name} ${p.degreeType} ${p.description}`.toLowerCase().includes(q));
  }, [data?.programs, q]);

  const filteredCourses = useMemo(() => {
    const list = data?.courses ?? [];
    if (!q) return list;
    return list.filter((c) =>
      `${c.courseCode} ${c.title} ${c.classId} ${c.section} ${c.programCode} ${c.facultyName} ${c.description}`
        .toLowerCase()
        .includes(q),
    );
  }, [data?.courses, q]);

  const filteredClasses = useMemo(() => {
    const list = data?.classes ?? [];
    if (!q) return list;
    return list.filter((cl) =>
      `${cl.classId} ${cl.programCode} ${cl.mentors.map((m) => m.displayName).join(' ')} ${cl.courseCodes.join(' ')}`
        .toLowerCase()
        .includes(q),
    );
  }, [data?.classes, q]);

  const filteredFaculty = useMemo(() => {
    const list = data?.faculty ?? [];
    if (!q) return list;
    return list.filter((f) => `${f.displayName} ${f.loginId} ${f.email} ${f.roles.join(' ')}`.toLowerCase().includes(q));
  }, [data?.faculty, q]);

  const filteredTimetable = useMemo(() => {
    const list = data?.timetable ?? [];
    return list.filter((t) => {
      if (dayFilter && t.dayOfWeek !== dayFilter) return false;
      if (classFilter && t.classId !== classFilter) return false;
      if (q && !`${t.courseCode} ${t.courseTitle} ${t.classId} ${t.room} ${t.facultyName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data?.timetable, dayFilter, classFilter, q]);

  function openProgramModal(prog?: CatalogProgram) {
    setPError('');
    if (prog) {
      setEditingProgram(prog);
      setPCode(prog.code);
      setPName(prog.name);
      setPDegree(prog.degreeType);
      setPDuration(String(prog.durationSemesters));
      setPSeats(String(prog.totalSeats ?? 0));
      setPEligibility(prog.eligibility ?? '');
      setPDescription(prog.description ?? '');
      setPHighlights((prog.highlights ?? []).join('\n'));
    } else {
      setEditingProgram(null);
      setPCode('');
      setPName('');
      setPDegree('UG');
      setPDuration('6');
      setPSeats('60');
      setPEligibility('');
      setPDescription('');
      setPHighlights('');
    }
    setProgramModalOpen(true);
  }

  async function saveProgram(event: FormEvent) {
    event.preventDefault();
    setPBusy(true);
    setPError('');
    try {
      const basePayload = {
        name: pName.trim(),
        degreeType: pDegree,
        durationSemesters: Number(pDuration) || 6,
        totalSeats: Number(pSeats) || 0,
        eligibility: pEligibility.trim(),
        description: pDescription.trim(),
        highlights: parseHighlights(pHighlights),
      };
      if (editingProgram) {
        const path =
          mode === 'admin'
            ? `/admin/programs/${encodeURIComponent(editingProgram._id)}`
            : `/faculty/hod/programs/${encodeURIComponent(editingProgram._id)}`;
        await request(path, csrf, { method: 'PATCH', body: JSON.stringify(basePayload) });
        onChanged(`Updated program ${editingProgram.code}.`);
      } else {
        const path = mode === 'admin' ? '/admin/programs' : '/faculty/hod/programs';
        await request(path, csrf, {
          method: 'POST',
          body: JSON.stringify({ ...basePayload, code: pCode.trim().toUpperCase(), departmentId: department._id }),
        });
        onChanged(`Created program ${pCode.trim().toUpperCase()}.`);
      }
      setProgramModalOpen(false);
      await load();
    } catch (cause) {
      setPError(cause instanceof Error ? cause.message : 'Unable to save program.');
    } finally {
      setPBusy(false);
    }
  }

  function openCourseModal(course?: CatalogCourse, presetClassId?: string) {
    setCError('');
    if (course) {
      setEditingCourse(course);
      setCCode(course.courseCode);
      setCTitle(course.title);
      setCProgramId(course.programId ?? '');
      setCClassId(course.classId);
      setCSection(course.section || 'A');
      setCSemester(String(course.semester));
      setCCredits(String(course.credits));
      setCFaculty(course.facultyName);
      setCDescription(course.description ?? '');
      setCHighlights((course.highlights ?? []).join('\n'));
      setCSyllabusUrl(course.syllabusUrl ?? '');
    } else {
      setEditingCourse(null);
      setCCode('');
      setCTitle('');
      setCProgramId(data?.programs[0]?._id ?? '');
      setCClassId(presetClassId ?? '');
      setCSection('A');
      setCSemester('1');
      setCCredits('4');
      setCFaculty('');
      setCDescription('');
      setCHighlights('');
      setCSyllabusUrl('');
    }
    setCourseModalOpen(true);
  }

  async function saveCourse(event: FormEvent) {
    event.preventDefault();
    setCBusy(true);
    setCError('');
    try {
      const common = {
        title: cTitle.trim(),
        credits: Number(cCredits) || 4,
        classId: cClassId.trim().toUpperCase(),
        section: cSection.trim().toUpperCase() || 'A',
        semester: Number(cSemester) || 1,
        facultyName: cFaculty.trim(),
        programId: cProgramId || null,
        description: cDescription.trim(),
        highlights: parseHighlights(cHighlights),
        syllabusUrl: cSyllabusUrl.trim(),
      };
      if (editingCourse) {
        const path =
          mode === 'admin'
            ? `/admin/academics/${encodeURIComponent(editingCourse._id)}`
            : `/faculty/hod/courses/${encodeURIComponent(editingCourse._id)}`;
        await request(path, csrf, {
          method: 'PATCH',
          body: JSON.stringify(mode === 'admin' ? { ...common, courseCode: cCode.trim().toUpperCase(), departmentId: department._id } : common),
        });
        onChanged(`Updated course ${editingCourse.courseCode}.`);
      } else {
        const path = mode === 'admin' ? '/admin/academics' : '/faculty/hod/courses';
        await request(path, csrf, {
          method: 'POST',
          body: JSON.stringify({ ...common, courseCode: cCode.trim().toUpperCase(), departmentId: department._id }),
        });
        onChanged(`Created course ${cCode.trim().toUpperCase()} for class ${common.classId}.`);
      }
      setCourseModalOpen(false);
      await load();
    } catch (cause) {
      setCError(cause instanceof Error ? cause.message : 'Unable to save course.');
    } finally {
      setCBusy(false);
    }
  }

  async function archiveCourse(course: CatalogCourse) {
    if (!window.confirm(`Archive course ${course.courseCode} (${course.classId})?`)) return;
    try {
      const path =
        mode === 'admin'
          ? `/admin/academics/${encodeURIComponent(course._id)}`
          : `/faculty/hod/courses/${encodeURIComponent(course._id)}`;
      await request(path, csrf, { method: 'DELETE' });
      onChanged(`Archived ${course.courseCode}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to archive course.');
    }
  }

  const courseModalStudents = useMemo(() => {
    if (!selectedCourse || !data) return [];
    const sq = detailStudentSearch.trim().toLowerCase();
    return data.students.filter(
      (s) =>
        s.classId === selectedCourse.classId &&
        (!sq || `${s.fullName} ${s.rollNumber} ${s.studentId}`.toLowerCase().includes(sq)),
    );
  }, [selectedCourse, data, detailStudentSearch]);

  const courseModalTimetable = useMemo(() => {
    if (!selectedCourse || !data) return [];
    return data.timetable.filter(
      (t) => t.classId === selectedCourse.classId && t.courseCode.toUpperCase() === selectedCourse.courseCode.toUpperCase(),
    );
  }, [selectedCourse, data]);

  const classModalStudents = useMemo(() => {
    if (!selectedClass) return [];
    const sq = detailStudentSearch.trim().toLowerCase();
    return selectedClass.students.filter(
      (s) => !sq || `${s.fullName} ${s.rollNumber} ${s.studentId}`.toLowerCase().includes(sq),
    );
  }, [selectedClass, detailStudentSearch]);

  const counts = data?.counts;
  const facultyNameOptions = useMemo(() => (data?.faculty ?? []).map((f) => f.displayName), [data?.faculty]);

  return (
    <>
      <PageHeader
        eyebrow={`DEPARTMENT CATALOG · ${department.code}`}
        title={department.name}
        subtitle={[
          department.description || data?.department.description || 'Programs, courses, classes/sections, mentors, faculty, and timetable.',
          department.hodName ? `HOD: ${department.hodName}` : '',
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={onBack}>
              Back to Departments
            </button>
            {canManagePrograms && (
              <button type="button" className="btn" onClick={() => openProgramModal()}>
                <SwissIcon name="plus" size={14} />
                Add Program
              </button>
            )}
            {canManageCourses && (
              <button type="button" className="btn btn-primary" onClick={() => openCourseModal()}>
                <SwissIcon name="plus" size={14} />
                Add Course / Class
              </button>
            )}
          </div>
        }
      />

      {error && <InlineNotice tone="error">{error}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Programs', value: String(counts?.programs ?? 0), note: 'Degrees & tracks' },
          { label: 'Courses', value: String(counts?.courses ?? 0), note: 'Active offerings' },
          { label: 'Classes / Sections', value: String(counts?.classes ?? 0), note: 'Distinct class IDs' },
          { label: 'Students', value: String(counts?.students ?? 0), note: 'Enrolled roster' },
          { label: 'Faculty & Mentors', value: String(counts?.faculty ?? 0), note: 'Assigned staff' },
        ]}
      />

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {([
          ['programs', `Programs (${counts?.programs ?? 0})`],
          ['courses', `Courses (${counts?.courses ?? 0})`],
          ['classes', `Classes & Sections (${counts?.classes ?? 0})`],
          ['faculty', `Faculty (${counts?.faculty ?? 0})`],
          ['timetable', `Timetable (${counts?.timetableSlots ?? 0})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`btn btn-sm${tab === key ? ' btn-primary' : ''}`}
            onClick={() => {
              setTab(key);
              setSearch('');
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <SectionBlock title="Loading department catalog" caption="Fetching live academic records">
          <EmptyState message="Loading programs, courses, classes, faculty, and timetable…" />
        </SectionBlock>
      ) : tab === 'programs' ? (
        <SectionBlock title="Programs & Degrees Offered" caption="Degree overview, eligibility, seats, and key highlights" flushBody>
          <FilterToolbar
            left={
              <input
                className="input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search program code, name, or description…"
                style={{ minWidth: 260 }}
              />
            }
            right={<span className="secondary-text tabular-nums">{filteredPrograms.length} program(s)</span>}
          />
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Program</th>
                  <th>Degree & Duration</th>
                  <th>What College Offers</th>
                  <th>Seats</th>
                  <th>Courses / Students</th>
                  {canManagePrograms && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filteredPrograms.map((p) => (
                  <tr key={p._id}>
                    <td>
                      <div className="primary-text">{p.code}</div>
                      <div className="secondary-text">{p.name}</div>
                    </td>
                    <td>
                      <StatusBadge status={p.degreeType} tone="neutral" />
                      <div className="secondary-text tabular-nums">{p.durationSemesters} semesters</div>
                    </td>
                    <td style={{ maxWidth: 340 }}>
                      <div>{p.description || <span className="secondary-text">No overview added yet.</span>}</div>
                      {p.eligibility && <div className="secondary-text" style={{ fontSize: 12 }}>Eligibility: {p.eligibility}</div>}
                      {p.highlights.length > 0 && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                          {p.highlights.map((h) => (
                            <span key={h} className="secondary-text" style={{ border: '1px solid var(--border-grid)', padding: '1px 6px', fontSize: 11 }}>
                              {h}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="tabular-nums">{p.totalSeats || '—'}</td>
                    <td className="tabular-nums">
                      {p.courseCount} courses · {p.studentCount} students
                    </td>
                    {canManagePrograms && (
                      <td>
                        <button type="button" className="table-action" onClick={() => openProgramModal(p)}>
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredPrograms.length && (
              <EmptyState message={canManagePrograms ? 'No programs added yet. Use Add Program to define what this department offers.' : 'No programs defined yet.'} />
            )}
          </div>
        </SectionBlock>
      ) : tab === 'courses' ? (
        <SectionBlock title="Course Offerings" caption="Click Details to inspect syllabus, what the course offers, faculty, class mentor, students & timetable" flushBody>
          <FilterToolbar
            left={
              <input
                className="input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code, title, class, faculty…"
                style={{ minWidth: 260 }}
              />
            }
            right={<span className="secondary-text tabular-nums">{filteredCourses.length} course(s)</span>}
          />
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Program</th>
                  <th>Class / Section</th>
                  <th>Faculty</th>
                  <th>Class Mentor</th>
                  <th>Enrolled</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredCourses.map((c) => (
                  <tr key={c._id}>
                    <td>
                      <div className="primary-text tabular-nums">{c.courseCode} · {c.credits} cr</div>
                      <div className="secondary-text">{c.title}</div>
                    </td>
                    <td>{c.programCode || <span className="secondary-text">—</span>}</td>
                    <td className="tabular-nums">
                      <div className="primary-text">{c.classId}</div>
                      <div className="secondary-text">Sec {c.section} · Sem {c.semester}</div>
                    </td>
                    <td>
                      <div>{c.assignedFaculty[0]?.displayName || c.facultyName || '—'}</div>
                      {c.assignedFaculty[0]?.loginId && (
                        <div className="secondary-text tabular-nums" style={{ fontSize: 11 }}>{c.assignedFaculty[0].loginId}</div>
                      )}
                    </td>
                    <td>
                      {c.classMentors.length > 0 ? (
                        c.classMentors.map((m) => m.displayName).join(', ')
                      ) : (
                        <span className="secondary-text">Not assigned</span>
                      )}
                    </td>
                    <td className="tabular-nums">{c.enrolledCount}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            setDetailStudentSearch('');
                            setSelectedCourse(c);
                          }}
                        >
                          Details
                        </button>
                        {canManageCourses && (
                          <>
                            <button type="button" className="table-action" onClick={() => openCourseModal(c)}>Edit</button>
                            <button type="button" className="table-action" style={{ color: 'var(--accent-academic)' }} onClick={() => void archiveCourse(c)}>Archive</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredCourses.length && (
              <EmptyState message={canManageCourses ? 'No courses in this department yet. Use Add Course / Class to create one.' : 'No courses found.'} />
            )}
          </div>
        </SectionBlock>
      ) : tab === 'classes' ? (
        <SectionBlock title="Classes & Sections" caption="Live grouping of every class ID with mentor, faculty, students, and weekly timetable" flushBody>
          <FilterToolbar
            left={
              <input
                className="input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search class ID, program, mentor…"
                style={{ minWidth: 260 }}
              />
            }
            right={<span className="secondary-text tabular-nums">{filteredClasses.length} class(es)</span>}
          />
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Class ID</th>
                  <th>Program & Sem</th>
                  <th>Class Mentor</th>
                  <th>Students</th>
                  <th>Courses</th>
                  <th>Timetable</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredClasses.map((cl) => (
                  <tr key={cl.classId}>
                    <td className="primary-text tabular-nums">{cl.classId}</td>
                    <td>
                      <div>{cl.programCode || '—'}</div>
                      <div className="secondary-text tabular-nums">Sem {cl.semester}</div>
                    </td>
                    <td>
                      {cl.mentors.length > 0 ? (
                        cl.mentors.map((m) => (
                          <div key={m.id}>
                            <strong>{m.displayName}</strong>
                            <div className="secondary-text tabular-nums" style={{ fontSize: 11 }}>{m.loginId}</div>
                          </div>
                        ))
                      ) : (
                        <span className="secondary-text">Not assigned</span>
                      )}
                    </td>
                    <td className="tabular-nums">{cl.studentCount}</td>
                    <td className="tabular-nums">
                      <div>{cl.courseCount} course(s)</div>
                      <div className="secondary-text" style={{ fontSize: 11 }}>{cl.courseCodes.slice(0, 4).join(', ')}{cl.courseCodes.length > 4 ? '…' : ''}</div>
                    </td>
                    <td className="tabular-nums">{cl.timetableCount} slot(s)</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            setDetailStudentSearch('');
                            setSelectedClass(cl);
                          }}
                        >
                          Inspect Class
                        </button>
                        {canManageCourses && (
                          <button type="button" className="table-action" onClick={() => openCourseModal(undefined, cl.classId)}>
                            + Add Course
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredClasses.length && <EmptyState message="No classes found yet. Add a course with a new Class ID to create one." />}
          </div>
        </SectionBlock>
      ) : tab === 'faculty' ? (
        <SectionBlock title="Faculty & Class Mentors" caption="Staff assigned to this department and the courses they teach" flushBody>
          <FilterToolbar
            left={
              <input
                className="input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search faculty name, login ID, role…"
                style={{ minWidth: 260 }}
              />
            }
            right={<span className="secondary-text tabular-nums">{filteredFaculty.length} staff</span>}
          />
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Login ID</th>
                  <th>Role(s)</th>
                  <th>Assigned Courses</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredFaculty.map((f) => (
                  <tr key={f._id}>
                    <td>
                      <div className="primary-text">{f.displayName}</div>
                      <div className="secondary-text">{f.email || '—'}</div>
                    </td>
                    <td className="tabular-nums">{f.loginId}</td>
                    <td>{f.roles.join(', ')}</td>
                    <td>
                      {f.assignedCourses.length > 0 ? (
                        f.assignedCourses.map((ac) => `${ac.courseCode} (${ac.classId})`).join(', ')
                      ) : (
                        <span className="secondary-text">—</span>
                      )}
                    </td>
                    <td><StatusBadge status={f.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredFaculty.length && <EmptyState message="No faculty assigned to this department yet." />}
          </div>
        </SectionBlock>
      ) : (
        <SectionBlock title="Department Timetable" caption="Matched across all classes and course codes in this department" flushBody>
          <FilterToolbar
            left={
              <>
                <select className="input select-input" value={classFilter} onChange={(e) => setClassFilter(e.target.value)} aria-label="Filter timetable by class">
                  <option value="">All classes</option>
                  {(data?.classes ?? []).map((cl) => (
                    <option key={cl.classId} value={cl.classId}>{cl.classId}</option>
                  ))}
                </select>
                <select className="input select-input" value={dayFilter} onChange={(e) => setDayFilter(e.target.value)} aria-label="Filter timetable by day">
                  <option value="">All days</option>
                  {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </>
            }
            right={<span className="secondary-text tabular-nums">{filteredTimetable.length} slot(s)</span>}
          />
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Time</th>
                  <th>Class</th>
                  <th>Course</th>
                  <th>Room & Type</th>
                  <th>Faculty</th>
                </tr>
              </thead>
              <tbody>
                {filteredTimetable.map((t) => (
                  <tr key={t._id}>
                    <td><strong>{t.dayOfWeek}</strong></td>
                    <td className="tabular-nums">{t.startTime}–{t.endTime}</td>
                    <td className="tabular-nums">{t.classId}</td>
                    <td><strong>{t.courseCode}</strong> {t.courseTitle}</td>
                    <td>{t.room} · <StatusBadge status={t.slotType} tone="neutral" /></td>
                    <td>{t.facultyName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredTimetable.length && <EmptyState message="No timetable slots match this filter." />}
          </div>
        </SectionBlock>
      )}

      {selectedCourse && (
        <DialogModal
          title={`${selectedCourse.courseCode} — ${selectedCourse.title}`}
          subtitle={`${selectedCourse.classId} (Sec ${selectedCourse.section}) · Sem ${selectedCourse.semester} · ${selectedCourse.credits} credits`}
          onClose={() => setSelectedCourse(null)}
        >
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ padding: 12, border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
              <div className="secondary-text" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 }}>
                About This Course &amp; What College Offers
              </div>
              <div>{selectedCourse.description || 'No description added yet. Use Edit to add course overview and outcomes.'}</div>
              {selectedCourse.programName && (
                <div className="secondary-text" style={{ marginTop: 6, fontSize: 12 }}>
                  Program: <strong>{selectedCourse.programCode}</strong> — {selectedCourse.programName}
                </div>
              )}
              {selectedCourse.highlights.length > 0 && (
                <ul style={{ margin: '8px 0 0 18px', padding: 0, fontSize: 13 }}>
                  {selectedCourse.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              )}
              {selectedCourse.syllabusUrl && (
                <div style={{ marginTop: 8 }}>
                  <a href={selectedCourse.syllabusUrl} target="_blank" rel="noreferrer" className="table-action">
                    Open Syllabus PDF / Link
                  </a>
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <div style={{ padding: 10, border: '1px solid var(--border-grid)' }}>
                <div className="secondary-text" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Assigned Faculty</div>
                {selectedCourse.assignedFaculty.length > 0 ? (
                  selectedCourse.assignedFaculty.map((f) => (
                    <div key={f.id}>
                      <strong>{f.displayName}</strong> <span className="secondary-text tabular-nums">({f.loginId})</span>
                    </div>
                  ))
                ) : (
                  <div>{selectedCourse.facultyName || 'Not assigned'}</div>
                )}
              </div>
              <div style={{ padding: 10, border: '1px solid var(--border-grid)' }}>
                <div className="secondary-text" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Class Mentor ({selectedCourse.classId})</div>
                {selectedCourse.classMentors.length > 0 ? (
                  selectedCourse.classMentors.map((m) => (
                    <div key={m.id}>
                      <strong>{m.displayName}</strong> <span className="secondary-text tabular-nums">({m.loginId})</span>
                    </div>
                  ))
                ) : (
                  <div className="secondary-text">No mentor assigned to this class</div>
                )}
              </div>
            </div>

            <div>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
                Class Timetable ({courseModalTimetable.length} slot(s))
              </strong>
              {courseModalTimetable.length === 0 ? (
                <div className="secondary-text">No weekly timetable slots scheduled for this course yet.</div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Day</th><th>Time</th><th>Room</th><th>Type</th></tr></thead>
                    <tbody>
                      {courseModalTimetable.map((t) => (
                        <tr key={t._id}>
                          <td>{t.dayOfWeek}</td>
                          <td className="tabular-nums">{t.startTime}–{t.endTime}</td>
                          <td>{t.room}</td>
                          <td><StatusBadge status={t.slotType} tone="neutral" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
                Students in {selectedCourse.classId} ({courseModalStudents.length})
              </strong>
              <input
                className="input"
                value={detailStudentSearch}
                onChange={(e) => setDetailStudentSearch(e.target.value)}
                placeholder="Filter by name, roll number, or Student ID…"
                style={{ marginBottom: 8 }}
              />
              <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead><tr><th>Roll</th><th>Student ID</th><th>Name</th><th>Status</th></tr></thead>
                  <tbody>
                    {courseModalStudents.length === 0 ? (
                      <tr><td colSpan={4} style={{ textAlign: 'center', padding: 12 }}>No students matched.</td></tr>
                    ) : (
                      courseModalStudents.map((s) => (
                        <tr key={s.studentId}>
                          <td className="tabular-nums">{s.rollNumber}</td>
                          <td className="tabular-nums">{s.studentId}</td>
                          <td>{s.fullName}</td>
                          <td><StatusBadge status={s.status} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setSelectedCourse(null)}>Close</button>
            </div>
          </div>
        </DialogModal>
      )}

      {selectedClass && (
        <DialogModal
          title={`Class ${selectedClass.classId}`}
          subtitle={`${selectedClass.programCode || 'Department Class'} · Sem ${selectedClass.semester} · ${selectedClass.studentCount} students · ${selectedClass.courseCount} courses`}
          onClose={() => setSelectedClass(null)}
        >
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <div style={{ padding: 10, border: '1px solid var(--border-grid)' }}>
                <div className="secondary-text" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Class Mentor(s)</div>
                {selectedClass.mentors.length > 0 ? (
                  selectedClass.mentors.map((m) => (
                    <div key={m.id}><strong>{m.displayName}</strong> <span className="secondary-text tabular-nums">({m.loginId})</span></div>
                  ))
                ) : (
                  <div className="secondary-text">No mentor assigned</div>
                )}
              </div>
              <div style={{ padding: 10, border: '1px solid var(--border-grid)' }}>
                <div className="secondary-text" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Teaching Faculty</div>
                {selectedClass.faculty.length > 0 ? (
                  selectedClass.faculty.map((f) => (
                    <div key={f.id}>
                      <strong>{f.displayName}</strong> <span className="secondary-text">({f.courses.join(', ')})</span>
                    </div>
                  ))
                ) : (
                  <div className="secondary-text">No faculty mapped yet</div>
                )}
              </div>
            </div>

            <div>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
                Weekly Timetable ({selectedClass.timetableSlots.length} slot(s))
              </strong>
              <div className="table-wrap" style={{ maxHeight: 200, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead><tr><th>Day</th><th>Time</th><th>Course</th><th>Room</th><th>Faculty</th></tr></thead>
                  <tbody>
                    {selectedClass.timetableSlots.length === 0 ? (
                      <tr><td colSpan={5} style={{ textAlign: 'center', padding: 12 }}>No timetable slots scheduled.</td></tr>
                    ) : (
                      selectedClass.timetableSlots.map((t) => (
                        <tr key={t._id}>
                          <td>{t.dayOfWeek}</td>
                          <td className="tabular-nums">{t.startTime}–{t.endTime}</td>
                          <td><strong>{t.courseCode}</strong> {t.courseTitle}</td>
                          <td>{t.room}</td>
                          <td>{t.facultyName}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>
                Student Roster ({classModalStudents.length})
              </strong>
              <input
                className="input"
                value={detailStudentSearch}
                onChange={(e) => setDetailStudentSearch(e.target.value)}
                placeholder="Filter by name, roll number, or Student ID…"
                style={{ marginBottom: 8 }}
              />
              <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead><tr><th>Roll</th><th>Student ID</th><th>Name</th><th>Status</th></tr></thead>
                  <tbody>
                    {classModalStudents.length === 0 ? (
                      <tr><td colSpan={4} style={{ textAlign: 'center', padding: 12 }}>No students in this class.</td></tr>
                    ) : (
                      classModalStudents.map((s) => (
                        <tr key={s.studentId}>
                          <td className="tabular-nums">{s.rollNumber}</td>
                          <td className="tabular-nums">{s.studentId}</td>
                          <td>{s.fullName}</td>
                          <td><StatusBadge status={s.status} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setSelectedClass(null)}>Close</button>
            </div>
          </div>
        </DialogModal>
      )}

      {programModalOpen && (
        <DialogModal
          title={editingProgram ? `Edit Program · ${editingProgram.code}` : `Add Program — ${department.code}`}
          onClose={() => { if (!pBusy) setProgramModalOpen(false); }}
        >
          <form onSubmit={(e) => void saveProgram(e)}>
            {pError && <InlineNotice tone="error">{pError}</InlineNotice>}
            <div className="form-grid">
              {!editingProgram && (
                <FormField label="Program Code">
                  <input className="input" required maxLength={24} value={pCode} onChange={(e) => setPCode(e.target.value.toUpperCase())} placeholder="e.g. BCA-GEN" />
                </FormField>
              )}
              <FormField label="Program Name">
                <input className="input" required maxLength={140} value={pName} onChange={(e) => setPName(e.target.value)} placeholder="e.g. Bachelor of Computer Applications" />
              </FormField>
              <FormField label="Degree Type">
                <select className="input" value={pDegree} onChange={(e) => setPDegree(e.target.value)}>
                  {['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE'].map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Duration (Semesters)">
                <input className="input" type="number" min={1} max={16} required value={pDuration} onChange={(e) => setPDuration(e.target.value)} />
              </FormField>
              <FormField label="Total Intake Seats">
                <input className="input" type="number" min={0} max={10000} value={pSeats} onChange={(e) => setPSeats(e.target.value)} />
              </FormField>
              <FormField label="Eligibility">
                <input className="input" maxLength={300} value={pEligibility} onChange={(e) => setPEligibility(e.target.value)} placeholder="e.g. 10+2 with Math / 50%" />
              </FormField>
              <FormField label="About / What College Offers" fullWidth>
                <textarea className="input" rows={3} maxLength={1000} value={pDescription} onChange={(e) => setPDescription(e.target.value)} placeholder="Describe core focus, tracks, labs, internships, and career paths…" />
              </FormField>
              <FormField label="Highlights (comma or new line separated)" fullWidth>
                <textarea className="input" rows={2} value={pHighlights} onChange={(e) => setPHighlights(e.target.value)} placeholder="AI Lab, Cloud Track, Industry Placement" />
              </FormField>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" disabled={pBusy} onClick={() => setProgramModalOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={pBusy}>
                {pBusy ? 'Saving…' : editingProgram ? 'Save Program' : 'Create Program'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}

      {courseModalOpen && (
        <DialogModal
          title={editingCourse ? `Edit Course · ${editingCourse.courseCode}` : `Add Course / Class — ${department.code}`}
          subtitle="Entering a new Class ID automatically creates that class/section inside this department."
          onClose={() => { if (!cBusy) setCourseModalOpen(false); }}
        >
          <form onSubmit={(e) => void saveCourse(e)}>
            {cError && <InlineNotice tone="error">{cError}</InlineNotice>}
            <div className="form-grid">
              <FormField label="Course Code">
                <input className="input" required maxLength={24} value={cCode} onChange={(e) => setCCode(e.target.value.toUpperCase())} placeholder="e.g. BCA-301" disabled={Boolean(editingCourse && mode === 'hod')} />
              </FormField>
              <FormField label="Course Title">
                <input className="input" required maxLength={160} value={cTitle} onChange={(e) => setCTitle(e.target.value)} placeholder="e.g. Full Stack Web Development" />
              </FormField>
              <FormField label="Program (optional)">
                <select className="input" value={cProgramId} onChange={(e) => setCProgramId(e.target.value)}>
                  <option value="">— None / General —</option>
                  {(data?.programs ?? []).map((p) => (
                    <option key={p._id} value={p._id}>{p.code} · {p.name}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Class ID">
                <input className="input" required maxLength={80} value={cClassId} onChange={(e) => setCClassId(e.target.value.toUpperCase())} placeholder="e.g. BCA-2026-A" />
              </FormField>
              <FormField label="Section">
                <input className="input" maxLength={16} value={cSection} onChange={(e) => setCSection(e.target.value.toUpperCase())} placeholder="A" />
              </FormField>
              <FormField label="Semester">
                <input className="input" type="number" min={1} max={12} required value={cSemester} onChange={(e) => setCSemester(e.target.value)} />
              </FormField>
              <FormField label="Credits">
                <input className="input" type="number" min={1} max={10} required value={cCredits} onChange={(e) => setCCredits(e.target.value)} />
              </FormField>
              <FormField label="Faculty Name">
                <input
                  className="input"
                  list={`dept-faculty-names-${department._id}`}
                  required
                  maxLength={120}
                  value={cFaculty}
                  onChange={(e) => setCFaculty(e.target.value)}
                  placeholder="Pick or enter faculty name"
                />
                <datalist id={`dept-faculty-names-${department._id}`}>
                  {facultyNameOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </FormField>
              <FormField label="Syllabus URL (optional HTTPS)" fullWidth>
                <input className="input" maxLength={500} value={cSyllabusUrl} onChange={(e) => setCSyllabusUrl(e.target.value)} placeholder="https://..." />
              </FormField>
              <FormField label="About This Course / What Is Offered" fullWidth>
                <textarea className="input" rows={3} maxLength={1000} value={cDescription} onChange={(e) => setCDescription(e.target.value)} placeholder="Core topics, practical labs, project outcomes…" />
              </FormField>
              <FormField label="Highlights (comma or new line separated)" fullWidth>
                <textarea className="input" rows={2} value={cHighlights} onChange={(e) => setCHighlights(e.target.value)} placeholder="Hands-on Lab, Capstone Project, Certification" />
              </FormField>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" disabled={cBusy} onClick={() => setCourseModalOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={cBusy}>
                {cBusy ? 'Saving…' : editingCourse ? 'Save Course' : 'Create Course / Class'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}
    </>
  );
}
