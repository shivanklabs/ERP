import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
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

interface CatalogStaffDetails {
  employeeCode: string;
  designation: string;
  qualification: string;
  specialization: string;
  experienceYears: number;
  joiningDate: string;
  phone: string;
  alternateEmail: string;
  currentAddress: string;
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
  phone?: string;
  designation?: string;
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
  academicYear: string;
  admissionBatch: string;
  mentorName: string;
  collegeEmail: string;
  phone: string;
  alternateEmail: string;
  guardianContactName: string;
  guardianPhone: string;
  currentAddress: string;
  attendedClasses: number;
  totalClasses: number;
  attendancePercent: number | null;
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
  avatarUrl?: string;
  status: string;
  roles: string[];
  staffDetails: CatalogStaffDetails;
  assignedCourses: Array<{ id: string; courseCode: string; title: string; classId: string; section: string }>;
}

interface DepartmentCatalogPayload {
  department: { _id: string; code: string; name: string; description: string; status: string };
  leadership: {
    hod: CatalogFaculty | null;
    deans: CatalogFaculty[];
  };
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
 * Purpose: Derive 1–2 uppercase initials for clean monochrome profile card avatars.
 * Inputs: Person display name.
 * Outputs: Uppercase initials string.
 * Side Effects: None.
 */
function cardInitials(name: string): string {
  return (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Purpose: Render a consistent Swiss Academic key-value metadata item inside a profile card.
 * Inputs: Label string and value string (falls back to em-dash when empty).
 * Outputs: Metadata cell JSX element.
 * Side Effects: None.
 */
function DetailField({ label, value, mono }: { label: string; value?: string | number | null; mono?: boolean }) {
  const display = value === null || value === undefined || value === '' ? '—' : String(value);
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--ink-muted)' }}>
        {label}
      </div>
      <div
        className={mono ? 'tabular-nums' : undefined}
        style={{ fontSize: 13, color: display === '—' ? 'var(--ink-muted)' : 'var(--ink-primary)', overflowWrap: 'anywhere', marginTop: 1 }}
      >
        {display}
      </div>
    </div>
  );
}

/**
 * Purpose: Render a complete staff/leadership profile card displaying role, login ID, contact info, designation, qualification, experience, address, and assigned courses.
 * Inputs: CatalogFaculty object and optional roleOverride eyebrow string (e.g. 'HEAD OF DEPARTMENT').
 * Outputs: Swiss Academic profile card JSX element.
 * Side Effects: None.
 */
function StaffProfileCard({ person, roleLabel }: { person: CatalogFaculty; roleLabel?: string }) {
  const sd = person.staffDetails;
  const hasPhoto = Boolean(person.avatarUrl && (person.avatarUrl.startsWith('data:image/') || person.avatarUrl.startsWith('https://')));
  return (
    <div
      style={{
        border: '1px solid var(--border-grid)',
        borderRadius: 'var(--radius-sm)',
        boxShadow: 'var(--shadow-soft)',
        background: 'var(--bg-surface)',
        padding: 18,
        display: 'grid',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          {hasPhoto ? (
            <img
              src={person.avatarUrl}
              alt={person.displayName}
              style={{ width: 42, height: 42, objectFit: 'cover', borderRadius: 'var(--radius-xs)', border: '1px solid var(--border-grid)', flexShrink: 0 }}
            />
          ) : (
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 'var(--radius-xs)',
                border: '1px solid var(--border-grid)',
                background: 'var(--bg-paper)',
                display: 'grid',
                placeItems: 'center',
                fontSize: 13,
                fontWeight: 700,
                color: 'var(--ink-black)',
                flexShrink: 0,
              }}
            >
              {cardInitials(person.displayName)}
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            {roleLabel && (
              <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent-academic)', marginBottom: 2 }}>
                {roleLabel}
              </div>
            )}
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink-black)' }}>{person.displayName}</div>
            <div className="secondary-text tabular-nums" style={{ fontSize: 12 }}>
              {person.loginId} · {person.roles.join(', ')}
            </div>
          </div>
        </div>
        <StatusBadge status={person.status} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px 14px', paddingTop: 10, borderTop: '1px solid var(--border-grid)' }}>
        <DetailField label="Designation" value={sd.designation} />
        <DetailField label="Employee Code" value={sd.employeeCode} mono />
        <DetailField label="Email" value={person.email} />
        <DetailField label="Phone" value={sd.phone} mono />
        <DetailField label="Qualification" value={sd.qualification} />
        <DetailField label="Specialization" value={sd.specialization} />
        <DetailField label="Experience" value={sd.experienceYears > 0 ? `${sd.experienceYears} year(s)` : ''} />
        <DetailField label="Joining Date" value={sd.joiningDate} mono />
        <DetailField label="Alternate Email" value={sd.alternateEmail} />
        <DetailField label="Current Address" value={sd.currentAddress} />
      </div>

      {person.assignedCourses.length > 0 && (
        <div style={{ paddingTop: 10, borderTop: '1px solid var(--border-grid)', fontSize: 12 }}>
          <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)', fontSize: 10, marginRight: 8 }}>
            Assigned Courses:
          </span>
          {person.assignedCourses.map((ac) => `${ac.courseCode} — ${ac.title} (${ac.classId})`).join(' · ')}
        </div>
      )}
    </div>
  );
}

/**
 * Purpose: Render a complete student profile card displaying academic info, live attendance %, contact info, guardian details, mentor, and current address.
 * Inputs: CatalogStudent object.
 * Outputs: Swiss Academic student profile card JSX element.
 * Side Effects: None.
 */
function StudentProfileCard({ student }: { student: CatalogStudent }) {
  const attTone =
    student.attendancePercent === null
      ? 'neutral'
      : student.attendancePercent < 75
        ? 'bad'
        : 'ok';
  return (
    <div
      style={{
        border: '1px solid var(--border-grid)',
        borderRadius: 'var(--radius-sm)',
        boxShadow: 'var(--shadow-soft)',
        background: 'var(--bg-surface)',
        padding: 18,
        display: 'grid',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 'var(--radius-xs)',
              border: '1px solid var(--border-grid)',
              background: 'var(--bg-paper)',
              display: 'grid',
              placeItems: 'center',
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--ink-black)',
              flexShrink: 0,
            }}
          >
            {cardInitials(student.fullName)}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink-black)' }}>{student.fullName}</div>
            <div className="secondary-text tabular-nums" style={{ fontSize: 12 }}>
              Roll {student.rollNumber} · {student.studentId} · {student.classId} (Sem {student.semester})
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <StatusBadge tone={attTone}>
            {student.attendancePercent === null ? 'No Attendance Yet' : `${student.attendancePercent}% (${student.attendedClasses}/${student.totalClasses})`}
          </StatusBadge>
          <StatusBadge status={student.status} />
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px 14px', paddingTop: 10, borderTop: '1px solid var(--border-grid)' }}>
        <DetailField label="Program" value={student.program} />
        <DetailField label="Batch / Year" value={[student.admissionBatch, student.academicYear].filter(Boolean).join(' · ')} mono />
        <DetailField label="Class Mentor" value={student.mentorName} />
        <DetailField label="College Email" value={student.collegeEmail} />
        <DetailField label="Phone" value={student.phone} mono />
        <DetailField label="Alternate Email" value={student.alternateEmail} />
        <DetailField label="Guardian Name" value={student.guardianContactName} />
        <DetailField label="Guardian Phone" value={student.guardianPhone} mono />
        <DetailField label="Current Address" value={student.currentAddress} />
      </div>
    </div>
  );
}

/**
 * Purpose: Full-width vertical headed Department Detail page shared by Admin and Dean/HOD portals.
 * Displays complete structured Profile Cards for Leadership (HOD/Dean), Faculty & Staff, Students, and Class Mentors,
 * alongside Programs, Courses ("what college offers"), Classes & Sections, and Weekly Timetable with zero horizontal overflow.
 * Inputs: Target department summary, mode ('admin' | 'hod'), CSRF token, permission flags, onBack, onChanged callbacks.
 * Outputs: Swiss Academic full-width department detail JSX element.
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

  // Filters & collapsible state for large sections (all hooks unconditionally at top)
  const [facultySearch, setFacultySearch] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentClassFilter, setStudentClassFilter] = useState('');
  const [studentsExpanded, setStudentsExpanded] = useState<boolean | null>(null);
  const [timetableDayFilter, setTimetableDayFilter] = useState('');
  const [timetableClassFilter, setTimetableClassFilter] = useState('');
  const [timetableExpanded, setTimetableExpanded] = useState<boolean | null>(null);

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
      setError(cause instanceof Error ? cause.message : 'Unable to load department details.');
    } finally {
      setLoading(false);
    }
  }, [catalogEndpoint, csrf]);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredFaculty = useMemo(() => {
    const list = data?.faculty ?? [];
    const q = facultySearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((f) =>
      `${f.displayName} ${f.loginId} ${f.email} ${f.roles.join(' ')} ${f.staffDetails.designation} ${f.staffDetails.specialization} ${f.staffDetails.phone}`
        .toLowerCase()
        .includes(q),
    );
  }, [data?.faculty, facultySearch]);

  const filteredStudents = useMemo(() => {
    const list = data?.students ?? [];
    const q = studentSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (studentClassFilter && s.classId !== studentClassFilter) return false;
      if (q && !`${s.fullName} ${s.rollNumber} ${s.studentId} ${s.classId} ${s.collegeEmail} ${s.phone} ${s.guardianContactName} ${s.guardianPhone} ${s.mentorName}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data?.students, studentSearch, studentClassFilter]);

  const filteredTimetable = useMemo(() => {
    const list = data?.timetable ?? [];
    return list.filter((t) => {
      if (timetableDayFilter && t.dayOfWeek !== timetableDayFilter) return false;
      if (timetableClassFilter && t.classId !== timetableClassFilter) return false;
      return true;
    });
  }, [data?.timetable, timetableDayFilter, timetableClassFilter]);

  const facultyNameOptions = useMemo(() => (data?.faculty ?? []).map((f) => f.displayName), [data?.faculty]);

  const showStudents =
    studentsExpanded !== null
      ? studentsExpanded
      : Boolean(studentSearch.trim() || studentClassFilter || (data?.students.length ?? 0) <= 30);

  const showTimetable =
    timetableExpanded !== null
      ? timetableExpanded
      : Boolean(timetableDayFilter || timetableClassFilter || (data?.timetable.length ?? 0) <= 30);

  function jumpToSection(id: string) {
    if (id === 'dept-students') setStudentsExpanded(true);
    if (id === 'dept-timetable') setTimetableExpanded(true);
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  }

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

  const counts = data?.counts;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <PageHeader
        eyebrow={`DEPARTMENT PROFILE · ${department.code}`}
        title={department.name}
        subtitle={department.description || data?.department.description || 'Complete department leadership, programs, courses, classes, faculty, students, and timetable.'}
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

      {/* Quick-jump navigation bar */}
      <div
        style={{
          display: 'flex',
          gap: 6,
          flexWrap: 'wrap',
          padding: '10px 12px',
          border: '1px solid var(--border-grid)',
          borderRadius: 'var(--radius-sm)',
          boxShadow: 'var(--shadow-soft)',
          background: 'var(--bg-surface)',
        }}
      >
        {([
          ['dept-leadership', 'Leadership'],
          ['dept-programs', `Programs (${counts?.programs ?? 0})`],
          ['dept-courses', `Courses (${counts?.courses ?? 0})`],
          ['dept-classes', `Classes (${counts?.classes ?? 0})`],
          ['dept-faculty', `Faculty (${counts?.faculty ?? 0})`],
          ['dept-students', `Students (${counts?.students ?? 0})`],
          ['dept-timetable', `Timetable (${counts?.timetableSlots ?? 0})`],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" className="btn btn-sm" onClick={() => jumpToSection(id)}>
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <SectionBlock title="Loading department profile" caption="Fetching complete records">
          <EmptyState message="Loading leadership, programs, courses, classes, faculty profiles, student profiles, and timetable…" />
        </SectionBlock>
      ) : (
        <>
          {/* 1. Department Leadership */}
          <div id="dept-leadership">
            <SectionBlock title="1. Department Leadership" caption="Head of Department (HOD) and assigned Dean(s)">
              {!data?.leadership.hod && !(data?.leadership.deans.length) ? (
                <EmptyState message="No HOD or Dean assigned to this department yet." />
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
                  {data?.leadership.hod && (
                    <StaffProfileCard person={data.leadership.hod} roleLabel="Head of Department (HOD)" />
                  )}
                  {(data?.leadership.deans ?? [])
                    .filter((d) => d._id !== data?.leadership.hod?._id)
                    .map((dean) => (
                      <StaffProfileCard key={dean._id} person={dean} roleLabel="Dean" />
                    ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 2. Programs & Degrees Offered */}
          <div id="dept-programs">
            <SectionBlock
              title="2. Programs & Degrees Offered"
              caption={`${counts?.programs ?? 0} program(s) · Overview, eligibility, intake seats & highlights`}
              action={
                canManagePrograms ? (
                  <button type="button" className="btn btn-sm" onClick={() => openProgramModal()}>
                    + Add Program
                  </button>
                ) : undefined
              }
            >
              {(data?.programs ?? []).length === 0 ? (
                <EmptyState message={canManagePrograms ? 'No programs added yet. Use Add Program to define what this department offers.' : 'No programs defined yet.'} />
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {(data?.programs ?? []).map((p) => (
                    <div key={p._id} style={{ border: '1px solid var(--border-grid)', borderRadius: 'var(--radius-sm)', padding: 16, display: 'grid', gap: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 16, color: 'var(--ink-black)' }}>{p.name}</strong>
                            <span className="tabular-nums" style={{ fontSize: 11, fontWeight: 700, padding: '2px 6px', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
                              {p.code}
                            </span>
                            <StatusBadge status={p.degreeType} tone="neutral" />
                          </div>
                          <div className="secondary-text tabular-nums" style={{ fontSize: 12, marginTop: 3 }}>
                            {p.durationSemesters} semesters · {p.totalSeats ? `${p.totalSeats} seats` : 'Seats not set'} · {p.courseCount} courses · {p.studentCount} students
                          </div>
                        </div>
                        {canManagePrograms && (
                          <button type="button" className="btn btn-sm" onClick={() => openProgramModal(p)}>
                            Edit
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}>
                        {p.description || <span className="secondary-text">No overview added yet.</span>}
                      </div>
                      {p.eligibility && <DetailField label="Eligibility" value={p.eligibility} />}
                      {p.highlights.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {p.highlights.map((h) => (
                            <span key={h} style={{ fontSize: 12, padding: '2px 8px', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
                              {h}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 3. Courses Offered */}
          <div id="dept-courses">
            <SectionBlock
              title="3. Courses Offered"
              caption={`${counts?.courses ?? 0} active course(s) · Syllabus, outcomes, faculty & class mentor`}
              action={
                canManageCourses ? (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => openCourseModal()}>
                    + Add Course / Class
                  </button>
                ) : undefined
              }
            >
              {(data?.courses ?? []).length === 0 ? (
                <EmptyState message={canManageCourses ? 'No courses in this department yet. Use Add Course / Class to create one.' : 'No courses found.'} />
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {(data?.courses ?? []).map((c) => (
                    <div key={c._id} style={{ border: '1px solid var(--border-grid)', borderRadius: 'var(--radius-sm)', padding: 16, display: 'grid', gap: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 15, color: 'var(--ink-black)' }}>{c.courseCode} — {c.title}</strong>
                            <span className="tabular-nums" style={{ fontSize: 11, padding: '2px 6px', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
                              {c.credits} credits
                            </span>
                            {c.programCode && <StatusBadge status={c.programCode} tone="neutral" />}
                          </div>
                          <div className="secondary-text tabular-nums" style={{ fontSize: 12, marginTop: 3 }}>
                            Class {c.classId} · Section {c.section} · Semester {c.semester} · {c.enrolledCount} enrolled student(s)
                          </div>
                        </div>
                        {canManageCourses && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button type="button" className="btn btn-sm" onClick={() => openCourseModal(c)}>Edit</button>
                            <button type="button" className="btn btn-sm" style={{ color: 'var(--accent-academic)' }} onClick={() => void archiveCourse(c)}>Archive</button>
                          </div>
                        )}
                      </div>
                      {c.description && <div style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}>{c.description}</div>}
                      {c.highlights.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {c.highlights.map((h) => (
                            <span key={h} style={{ fontSize: 12, padding: '2px 8px', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
                              {h}
                            </span>
                          ))}
                        </div>
                      )}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px 14px', paddingTop: 10, borderTop: '1px solid var(--border-grid)' }}>
                        <DetailField
                          label="Assigned Faculty"
                          value={
                            c.assignedFaculty.length > 0
                              ? c.assignedFaculty.map((f) => `${f.displayName} (${f.loginId})`).join(', ')
                              : c.facultyName
                          }
                        />
                        <DetailField
                          label="Class Mentor"
                          value={
                            c.classMentors.length > 0
                              ? c.classMentors.map((m) => `${m.displayName} (${m.loginId})`).join(', ')
                              : 'Not assigned'
                          }
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--ink-muted)' }}>
                            Syllabus
                          </div>
                          {c.syllabusUrl ? (
                            <a href={c.syllabusUrl} target="_blank" rel="noreferrer" className="table-action">
                              Open Syllabus Link
                            </a>
                          ) : (
                            <span className="secondary-text" style={{ fontSize: 13 }}>—</span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 4. Classes & Sections */}
          <div id="dept-classes">
            <SectionBlock title="4. Classes & Sections" caption={`${counts?.classes ?? 0} class(es) · Class Mentor, teaching faculty, timetable & student count`}>
              {(data?.classes ?? []).length === 0 ? (
                <EmptyState message="No classes created yet. Add a course with a new Class ID to create one." />
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {(data?.classes ?? []).map((cl) => (
                    <div key={cl.classId} style={{ border: '1px solid var(--border-grid)', borderRadius: 'var(--radius-sm)', padding: 16, display: 'grid', gap: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink-black)' }}>
                            {cl.classId}
                          </div>
                          <div className="secondary-text tabular-nums" style={{ fontSize: 12 }}>
                            {cl.programCode || 'Department Class'} · Semester {cl.semester} · {cl.studentCount} students · {cl.courseCount} courses · {cl.timetableCount} timetable slot(s)
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setStudentClassFilter(cl.classId);
                              setStudentsExpanded(true);
                              jumpToSection('dept-students');
                            }}
                          >
                            View Students ({cl.studentCount})
                          </button>
                          {canManageCourses && (
                            <button type="button" className="btn btn-sm" onClick={() => openCourseModal(undefined, cl.classId)}>
                              + Add Course
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px 14px', paddingTop: 10, borderTop: '1px solid var(--border-grid)' }}>
                        <DetailField
                          label="Class Mentor(s)"
                          value={
                            cl.mentors.length > 0
                              ? cl.mentors.map((m) => `${m.displayName} (${m.loginId}${m.phone ? ` · ${m.phone}` : ''})`).join(', ')
                              : 'Not assigned'
                          }
                        />
                        <DetailField
                          label="Teaching Faculty"
                          value={
                            cl.faculty.length > 0
                              ? cl.faculty.map((f) => `${f.displayName} [${f.courses.join(', ')}]`).join(' · ')
                              : 'Not assigned'
                          }
                        />
                        <DetailField label="Courses" value={cl.courseCodes.join(', ')} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 5. Faculty & Staff Profile Cards */}
          <div id="dept-faculty">
            <SectionBlock title="5. Faculty & Staff — Full Details" caption={`${filteredFaculty.length} of ${counts?.faculty ?? 0} assigned staff member(s)`}>
              <input
                className="input"
                value={facultySearch}
                onChange={(e) => setFacultySearch(e.target.value)}
                placeholder="Search faculty by name, login ID, role, designation, phone, or email…"
                style={{ marginBottom: 12 }}
              />
              {filteredFaculty.length === 0 ? (
                <EmptyState message="No faculty members match your filter." />
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {filteredFaculty.map((f) => (
                    <StaffProfileCard key={f._id} person={f} />
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 6. Students Profile Cards */}
          <div id="dept-students">
            <SectionBlock
              title="6. Students — Full Details"
              caption={`${filteredStudents.length} of ${counts?.students ?? 0} student(s) · Profile, contact, guardian, mentor & live attendance`}
              action={
                <button type="button" className="btn btn-sm" onClick={() => setStudentsExpanded(!showStudents)}>
                  {showStudents ? 'Collapse' : `Show All (${filteredStudents.length})`}
                </button>
              }
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <input
                  className="input"
                  style={{ flex: '1 1 260px' }}
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Search student by name, roll no, ID, phone, email, guardian, or mentor…"
                />
                <select
                  className="input select-input"
                  value={studentClassFilter}
                  onChange={(e) => setStudentClassFilter(e.target.value)}
                  aria-label="Filter students by class"
                >
                  <option value="">All classes</option>
                  {(data?.classes ?? []).map((cl) => (
                    <option key={cl.classId} value={cl.classId}>{cl.classId} ({cl.studentCount})</option>
                  ))}
                </select>
              </div>
              {!showStudents ? (
                <div className="secondary-text" style={{ fontSize: 13 }}>
                  {filteredStudents.length} student profile card(s) ready. Click <strong>Show All</strong> or start typing above to inspect full details.
                </div>
              ) : filteredStudents.length === 0 ? (
                <EmptyState message="No students match your filter." />
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {filteredStudents.map((s) => (
                    <StudentProfileCard key={s.studentId} student={s} />
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 7. Weekly Timetable */}
          <div id="dept-timetable">
            <SectionBlock
              title="7. Weekly Timetable"
              caption={`${filteredTimetable.length} of ${counts?.timetableSlots ?? 0} scheduled slot(s)`}
              action={
                <button type="button" className="btn btn-sm" onClick={() => setTimetableExpanded(!showTimetable)}>
                  {showTimetable ? 'Collapse' : `Show Schedule (${filteredTimetable.length})`}
                </button>
              }
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <select className="input select-input" value={timetableClassFilter} onChange={(e) => setTimetableClassFilter(e.target.value)} aria-label="Filter timetable by class">
                  <option value="">All classes</option>
                  {(data?.classes ?? []).map((cl) => (
                    <option key={cl.classId} value={cl.classId}>{cl.classId}</option>
                  ))}
                </select>
                <select className="input select-input" value={timetableDayFilter} onChange={(e) => setTimetableDayFilter(e.target.value)} aria-label="Filter timetable by day">
                  <option value="">All days</option>
                  {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              {!showTimetable ? (
                <div className="secondary-text" style={{ fontSize: 13 }}>
                  {filteredTimetable.length} timetable slot(s) ready. Click <strong>Show Schedule</strong> to view.
                </div>
              ) : filteredTimetable.length === 0 ? (
                <EmptyState message="No timetable slots match this filter." />
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {filteredTimetable.map((t) => (
                    <div
                      key={t._id}
                      style={{
                        border: '1px solid var(--border-grid)',
                        borderRadius: 'var(--radius-xs)',
                        padding: '10px 14px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        flexWrap: 'wrap',
                        fontSize: 13,
                      }}
                    >
                      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <strong style={{ minWidth: 38 }}>{t.dayOfWeek}</strong>
                        <span className="tabular-nums secondary-text">{t.startTime}–{t.endTime}</span>
                        <strong>{t.courseCode}</strong>
                        <span>{t.courseTitle}</span>
                      </div>
                      <div className="secondary-text" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="tabular-nums">{t.classId}</span>
                        <span>·</span>
                        <span>{t.room}</span>
                        <span>·</span>
                        <span>{t.facultyName || '—'}</span>
                        <StatusBadge status={t.slotType} tone="neutral" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>
        </>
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
    </div>
  );
}
