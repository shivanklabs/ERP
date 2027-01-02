import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  PageHeader,
  ProfileDetailDrawer,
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

interface CatalogStudentCourse {
  courseOfferingId: string;
  courseCode: string;
  title: string;
  semester: number;
  credits: number;
  facultyName: string;
  source: 'enrolled' | 'class_offering';
}

interface CatalogStudent {
  userId?: string | null;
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
  enrolledCourses?: CatalogStudentCourse[];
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
 * Purpose: Render a compact 5-field scannable Staff summary card (Initials/Photo, Name, Role/Designation, Login/Phone, Courses count)
 * that opens the full right-side ProfileDetailDrawer on click.
 * Inputs: CatalogFaculty object, optional roleLabel eyebrow, and onOpen callback.
 * Outputs: Accessible button summary card JSX element.
 * Side Effects: Invokes onOpen on click.
 */
function StaffSummaryCard({
  person,
  roleLabel,
  onOpen,
}: {
  person: CatalogFaculty;
  roleLabel?: string;
  onOpen: () => void;
}) {
  const hasPhoto = Boolean(person.avatarUrl && (person.avatarUrl.startsWith('data:image/') || person.avatarUrl.startsWith('https://')));
  const subRole = person.staffDetails.designation || person.roles.join(', ');
  const contact = person.staffDetails.phone || person.loginId;
  return (
    <button type="button" className="summary-card" onClick={onOpen}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {hasPhoto ? (
            <img
              src={person.avatarUrl}
              alt={person.displayName}
              style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 'var(--radius-xs)', border: '1px solid var(--border-grid)', flexShrink: 0 }}
            />
          ) : (
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 'var(--radius-xs)',
                border: '1px solid var(--border-grid)',
                background: roleLabel ? 'var(--accent-red-tint)' : 'var(--bg-paper)',
                color: roleLabel ? 'var(--accent-red)' : 'var(--ink-primary)',
                display: 'grid',
                placeItems: 'center',
                fontSize: 12,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {cardInitials(person.displayName)}
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            {roleLabel && (
              <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--accent-red)' }}>
                {roleLabel}
              </div>
            )}
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {person.displayName}
            </div>
            <div className="secondary-text" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {subRole}
            </div>
          </div>
        </div>
        <StatusBadge status={person.status} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border-grid)', fontSize: 12 }}>
        <span className="secondary-text tabular-nums">{contact}</span>
        <span style={{ fontWeight: 600, color: 'var(--ink-primary)', whiteSpace: 'nowrap' }}>
          {person.assignedCourses.length} course(s) · View →
        </span>
      </div>
    </button>
  );
}

/**
 * Purpose: Render a compact 5-field scannable Student summary card (Initials, Name, Roll No, Class & Sem, Attendance % pill)
 * that opens the full right-side ProfileDetailDrawer on click.
 * Inputs: CatalogStudent object and onOpen callback.
 * Outputs: Accessible button summary card JSX element.
 * Side Effects: Invokes onOpen on click.
 */
function StudentSummaryCard({
  student,
  onOpen,
}: {
  student: CatalogStudent;
  onOpen: () => void;
}) {
  const attTone =
    student.attendancePercent === null
      ? 'neutral'
      : student.attendancePercent < 75
        ? 'bad'
        : 'ok';
  return (
    <button type="button" className="summary-card" onClick={onOpen}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 'var(--radius-xs)',
              border: '1px solid var(--border-grid)',
              background: 'var(--bg-paper)',
              color: 'var(--ink-primary)',
              display: 'grid',
              placeItems: 'center',
              fontSize: 12,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {cardInitials(student.fullName)}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {student.fullName}
            </div>
            <div className="secondary-text tabular-nums" style={{ fontSize: 12 }}>
              Roll {student.rollNumber} · {student.classId} (Sem {student.semester})
            </div>
          </div>
        </div>
        <StatusBadge tone={attTone}>
          {student.attendancePercent === null ? 'N/A' : `${student.attendancePercent}%`}
        </StatusBadge>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border-grid)', fontSize: 12 }}>
        <span className="secondary-text tabular-nums">{student.studentId}</span>
        <span style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
          {student.enrolledCourses && student.enrolledCourses.length > 0
            ? `${student.enrolledCourses.length} course(s) · View →`
            : 'View Profile →'}
        </span>
      </div>
    </button>
  );
}

/**
 * Purpose: Full-width vertical headed Department Detail page shared by Admin and Dean/HOD portals.
 * Uses progressive disclosure: scannable 5-field summary cards by default, opening a full right-side ProfileDetailDrawer on click
 * (zero horizontal overflow from 375px mobile to desktop, plain college language, actionable empty states).
 * Inputs: Target department summary, mode ('admin' | 'hod'), CSRF token, permission flags, onBack, onChanged callbacks.
 * Outputs: Soft Swiss full-width department detail JSX element.
 * Side Effects: Fetches and mutates department catalog records via /api/admin/* or /api/faculty/hod/*.
 */
export function DepartmentCatalogPanel({
  department,
  mode,
  csrf,
  canManagePrograms,
  canManageCourses,
  allowTestHardDelete = false,
  actorId = '',
  onBack,
  onChanged,
}: {
  department: CatalogDepartmentSummary;
  mode: 'admin' | 'hod';
  csrf: string;
  canManagePrograms: boolean;
  canManageCourses: boolean;
  allowTestHardDelete?: boolean;
  actorId?: string;
  onBack: () => void;
  onChanged: (message: string) => void;
}) {
  const [data, setData] = useState<DepartmentCatalogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<{ label: string; restorePath: string; expiresAt: number } | null>(null);
  const [undoSecs, setUndoSecs] = useState(0);
  const [undoBusy, setUndoBusy] = useState(false);

  useEffect(() => {
    if (!undoItem) { setUndoSecs(0); return undefined; }
    const tick = () => {
      const left = Math.max(0, Math.ceil((undoItem.expiresAt - Date.now()) / 1000));
      setUndoSecs(left);
      if (left <= 0) setUndoItem(null);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [undoItem]);

  /**
   * Purpose: Restore a recently archived course within its 10-second Undo window.
   * Inputs: None (reads undoItem state).
   * Outputs: Promise<void>.
   * Side Effects: Calls POST restore endpoint, reloads catalog, and shows confirmation toast.
   */
  async function handleUndoArchive() {
    if (!undoItem || undoBusy) return;
    setUndoBusy(true);
    try {
      await request(undoItem.restorePath, csrf, { method: 'POST', body: '{}' });
      const label = undoItem.label;
      setUndoItem(null);
      await load();
      onChanged(`Restored ${label}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore item.');
    } finally {
      setUndoBusy(false);
    }
  }

  // Filters & collapsible state (all hooks unconditionally at top)
  const [facultySearch, setFacultySearch] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentClassFilter, setStudentClassFilter] = useState('');
  const [studentsExpanded, setStudentsExpanded] = useState<boolean | null>(null);
  const [timetableDayFilter, setTimetableDayFilter] = useState('');
  const [timetableClassFilter, setTimetableClassFilter] = useState('');
  const [timetableExpanded, setTimetableExpanded] = useState<boolean | null>(null);

  // Right-side ProfileDetailDrawer state
  const [drawerStaff, setDrawerStaff] = useState<{ person: CatalogFaculty; roleLabel?: string } | null>(null);
  const [drawerStudent, setDrawerStudent] = useState<CatalogStudent | null>(null);
  const [confirmPurgeTarget, setConfirmPurgeTarget] = useState<string | null>(null);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState('');

  const canPurgeAccount = (targetUserId: string | null | undefined, targetLoginId: string) => {
    if (mode !== 'admin' || !allowTestHardDelete || !targetUserId) return false;
    const upper = targetLoginId.trim().toUpperCase();
    if (upper === 'ADMIN01') return false;
    return targetUserId !== actorId;
  };

  /**
   * Purpose: Permanently delete a single test account from inside ProfileDetailDrawer after inline 2-tap confirmation.
   * Inputs: Target userId, loginId, displayName.
   * Outputs: Promise<void>.
   * Side Effects: Calls DELETE /api/admin/users/:userId/test-purge, closes drawer, refreshes catalog, and fires toast.
   */
  async function purgeFromDrawer(targetUserId: string, loginId: string, displayName: string) {
    setPurgeBusy(true);
    setPurgeError('');
    setError('');
    try {
      await request(`/admin/users/${targetUserId}/test-purge`, csrf, { method: 'DELETE' });
      setConfirmPurgeTarget(null);
      setDrawerStaff(null);
      setDrawerStudent(null);
      await load();
      onChanged(`Deleted ${displayName} (${loginId}) and linked records.`);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : 'Unable to purge test user.';
      setPurgeError(msg);
      setError(msg);
    } finally {
      setPurgeBusy(false);
    }
  }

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
      : Boolean(studentSearch.trim() || studentClassFilter || (data?.students.length ?? 0) <= 24);

  const showTimetable =
    timetableExpanded !== null
      ? timetableExpanded
      : Boolean(timetableDayFilter || timetableClassFilter || (data?.timetable.length ?? 0) <= 24);

  function jumpToSection(id: string) {
    if (id === 'dept-students') setStudentsExpanded(true);
    if (id === 'dept-timetable') setTimetableExpanded(true);
    const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
    }, 30);
  }

  function copyText(label: string, value: string) {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => onChanged(`Copied ${label}: ${value}`));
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
    if (!window.confirm(`Delete course ${course.courseCode} (${course.classId})? You can undo for 10 seconds.`)) return;
    setArchivingId(course._id);
    try {
      const path =
        mode === 'admin'
          ? `/admin/academics/${encodeURIComponent(course._id)}`
          : `/faculty/hod/courses/${encodeURIComponent(course._id)}`;
      await request(path, csrf, { method: 'DELETE' });
      setUndoItem({ label: course.courseCode, restorePath: `${path}/restore`, expiresAt: Date.now() + 10_000 });
      onChanged(`Deleted ${course.courseCode}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete course.');
    } finally {
      setArchivingId(null);
    }
  }

  /**
   * Purpose: Soft-delete a Program inside the department and show a 10-second Undo toast.
   * Inputs: Target CatalogProgram object.
   * Outputs: Promise<void>.
   * Side Effects: Calls DELETE /admin/programs/:id or /faculty/hod/programs/:id, reloads catalog, sets undoItem.
   */
  async function deleteProgram(program: CatalogProgram) {
    if (!window.confirm(`Delete program ${program.code} — ${program.name}? You can undo for 10 seconds.`)) return;
    setArchivingId(program._id);
    setError('');
    try {
      const path =
        mode === 'admin'
          ? `/admin/programs/${encodeURIComponent(program._id)}`
          : `/faculty/hod/programs/${encodeURIComponent(program._id)}`;
      await request(path, csrf, { method: 'DELETE' });
      setUndoItem({ label: program.code, restorePath: `${path}/restore`, expiresAt: Date.now() + 10_000 });
      onChanged(`Deleted program ${program.code}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete program.');
    } finally {
      setArchivingId(null);
    }
  }

  /**
   * Purpose: Soft-delete a Timetable slot inside the department and show a 10-second Undo toast.
   * Inputs: Target CatalogTimetable object.
   * Outputs: Promise<void>.
   * Side Effects: Calls DELETE /admin/timetable/:id or /faculty/hod/timetable/:id, reloads catalog, sets undoItem.
   */
  async function deleteTimetableSlot(slot: CatalogTimetable) {
    if (!window.confirm(`Delete ${slot.dayOfWeek} ${slot.startTime} ${slot.courseCode} (${slot.classId})?`)) return;
    setArchivingId(slot._id);
    setError('');
    try {
      const path =
        mode === 'admin'
          ? `/admin/timetable/${encodeURIComponent(slot._id)}`
          : `/faculty/hod/timetable/${encodeURIComponent(slot._id)}`;
      await request(path, csrf, { method: 'DELETE' });
      setUndoItem({ label: `${slot.courseCode} (${slot.dayOfWeek})`, restorePath: `${path}/restore`, expiresAt: Date.now() + 10_000 });
      onChanged(`Deleted ${slot.courseCode} timetable slot.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete timetable slot.');
    } finally {
      setArchivingId(null);
    }
  }

  const counts = data?.counts;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <PageHeader
        eyebrow={`DEPARTMENT · ${department.code}`}
        title={department.name}
        subtitle={department.description || data?.department.description || 'Click any person card to open their complete profile drawer.'}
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

      {/* Sticky Quick-Jump Bar */}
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
        <SectionBlock title="Loading department details" caption="Fetching live records">
          <EmptyState message="Loading department leadership, courses, classes, faculty, and students…" />
        </SectionBlock>
      ) : (
        <>
          {/* 1. Department Leadership */}
          <div id="dept-leadership">
            <SectionBlock title="1. Department Leadership" caption="Click any leader card to view full contact & office details">
              {!data?.leadership.hod && !(data?.leadership.deans.length) ? (
                <EmptyState
                  message="No HOD or Dean assigned to this department yet."
                  detail="Use Assign HOD or Manage Deans from the Departments directory."
                />
              ) : (
                <div className="summary-card-grid">
                  {data?.leadership.hod && (
                    <StaffSummaryCard
                      person={data.leadership.hod}
                      roleLabel="Head of Department"
                      onOpen={() => setDrawerStaff({ person: data.leadership.hod!, roleLabel: 'Head of Department (HOD)' })}
                    />
                  )}
                  {(data?.leadership.deans ?? [])
                    .filter((d) => d._id !== data?.leadership.hod?._id)
                    .map((dean) => (
                      <StaffSummaryCard
                        key={dean._id}
                        person={dean}
                        roleLabel="Dean"
                        onOpen={() => setDrawerStaff({ person: dean, roleLabel: 'Dean' })}
                      />
                    ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 2. Programs & Degrees Offered */}
          <div id="dept-programs">
            <SectionBlock
              title="2. Programs & Degrees Offered"
              caption={`${counts?.programs ?? 0} program(s) · Overview, eligibility, seats & highlights`}
              action={canManagePrograms ? <button type="button" className="btn btn-sm" onClick={() => openProgramModal()}>+ Add Program</button> : undefined}
            >
              {(data?.programs ?? []).length === 0 ? (
                <EmptyState
                  message="No programs added yet."
                  detail="Define the degrees this department offers (e.g., BCA, B.Tech, MCA)."
                  action={canManagePrograms ? <button type="button" className="btn btn-sm btn-primary" onClick={() => openProgramModal()}>+ Add First Program</button> : undefined}
                />
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {(data?.programs ?? []).map((p) => (
                    <div key={p._id} style={{ border: '1px solid var(--border-grid)', borderRadius: 'var(--radius-sm)', padding: 16, display: 'grid', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 15.5, color: 'var(--ink-primary)' }}>{p.name}</strong>
                            <StatusBadge status={p.degreeType} tone="neutral" />
                          </div>
                          <div className="secondary-text tabular-nums" style={{ fontSize: 12, marginTop: 2 }}>
                            {p.code} · {p.durationSemesters} semesters · {p.totalSeats ? `${p.totalSeats} seats` : 'Seats not set'} · {p.courseCount} courses · {p.studentCount} students
                          </div>
                        </div>
                        {canManagePrograms && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button type="button" className="btn btn-sm" onClick={() => openProgramModal(p)}>Edit</button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ color: 'var(--accent-red)' }}
                              disabled={archivingId === p._id}
                              onClick={() => void deleteProgram(p)}
                            >
                              {archivingId === p._id ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        )}
                      </div>
                      {p.description && <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>{p.description}</div>}
                      {p.eligibility && <div className="secondary-text" style={{ fontSize: 12 }}>Eligibility: <strong>{p.eligibility}</strong></div>}
                      {p.highlights.length > 0 && (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {p.highlights.map((h) => (
                            <span key={h} style={{ fontSize: 11.5, padding: '2px 9px', borderRadius: 'var(--radius-pill)', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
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
              caption={`${counts?.courses ?? 0} active course(s) · Assigned teachers, class mentor & syllabus`}
              action={canManageCourses ? <button type="button" className="btn btn-sm btn-primary" onClick={() => openCourseModal()}>+ Add Course / Class</button> : undefined}
            >
              {(data?.courses ?? []).length === 0 ? (
                <EmptyState
                  message="No courses in this department yet."
                  detail="Add a course and class section so students and teachers can see schedules."
                  action={canManageCourses ? <button type="button" className="btn btn-sm btn-primary" onClick={() => openCourseModal()}>+ Add First Course / Class</button> : undefined}
                />
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {(data?.courses ?? []).map((c) => (
                    <div key={c._id} style={{ border: '1px solid var(--border-grid)', borderRadius: 'var(--radius-sm)', padding: 16, display: 'grid', gap: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 15, color: 'var(--ink-primary)' }}>{c.courseCode} — {c.title}</strong>
                            {c.programCode && <StatusBadge status={c.programCode} tone="neutral" />}
                          </div>
                          <div className="secondary-text tabular-nums" style={{ fontSize: 12, marginTop: 2 }}>
                            Class {c.classId} · Sec {c.section} · Sem {c.semester} · {c.credits} cr · {c.enrolledCount} enrolled
                          </div>
                        </div>
                        {canManageCourses && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button type="button" className="btn btn-sm" onClick={() => openCourseModal(c)}>Edit</button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ color: 'var(--accent-red)' }}
                              disabled={archivingId === c._id}
                              title="Soft-delete course (undo available 10s)"
                              onClick={() => void archiveCourse(c)}
                            >
                              {archivingId === c._id ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        )}
                      </div>
                      {c.description && <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>{c.description}</div>}
                      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5, paddingTop: 8, borderTop: '1px solid var(--border-grid)' }}>
                        <span>
                          <span className="secondary-text">Teacher: </span>
                          <strong>{c.assignedFaculty[0]?.displayName || c.facultyName || 'Not assigned'}</strong>
                        </span>
                        <span>
                          <span className="secondary-text">Class Mentor: </span>
                          <strong>{c.classMentors[0]?.displayName || 'Not assigned'}</strong>
                        </span>
                        {c.syllabusUrl && (
                          <a href={c.syllabusUrl} target="_blank" rel="noreferrer" className="table-action">
                            Syllabus Link
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 4. Classes & Sections */}
          <div id="dept-classes">
            <SectionBlock title="4. Classes & Sections" caption={`${counts?.classes ?? 0} class(es) · Mentor, teaching faculty & student count`}>
              {(data?.classes ?? []).length === 0 ? (
                <EmptyState
                  message="No classes yet."
                  detail="Creating a course with a new Class ID (like BCA-2026-A) sets up the class automatically."
                  action={canManageCourses ? <button type="button" className="btn btn-sm btn-primary" onClick={() => openCourseModal()}>+ Add First Course / Class</button> : undefined}
                />
              ) : (
                <div className="summary-card-grid">
                  {(data?.classes ?? []).map((cl) => (
                    <div key={cl.classId} style={{ border: '1px solid var(--border-grid)', borderRadius: 'var(--radius-sm)', padding: 16, display: 'grid', gap: 8, background: 'var(--bg-surface)', boxShadow: 'var(--shadow-soft)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 15.5, color: 'var(--ink-primary)' }}>{cl.classId}</strong>
                        <span className="secondary-text tabular-nums" style={{ fontSize: 12 }}>Sem {cl.semester}</span>
                      </div>
                      <div className="secondary-text tabular-nums" style={{ fontSize: 12.5 }}>
                        {cl.studentCount} students · {cl.courseCount} courses · {cl.timetableCount} slots
                      </div>
                      <div style={{ fontSize: 12.5 }}>
                        <span className="secondary-text">Mentor: </span>
                        <strong>{cl.mentors[0]?.displayName || 'Not assigned'}</strong>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--border-grid)' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            setStudentClassFilter(cl.classId);
                            setStudentsExpanded(true);
                            jumpToSection('dept-students');
                          }}
                        >
                          Students ({cl.studentCount})
                        </button>
                        {canManageCourses && (
                          <button type="button" className="btn btn-sm" onClick={() => openCourseModal(undefined, cl.classId)}>
                            + Add Course
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 5. Faculty & Staff Summary Cards */}
          <div id="dept-faculty">
            <SectionBlock title="5. Faculty & Staff" caption={`${filteredFaculty.length} of ${counts?.faculty ?? 0} assigned · Click any card for full profile`}>
              <input
                className="input"
                value={facultySearch}
                onChange={(e) => setFacultySearch(e.target.value)}
                placeholder="Search faculty by name, login ID, designation, or phone…"
                style={{ marginBottom: 12, width: '100%' }}
              />
              {filteredFaculty.length === 0 ? (
                <EmptyState message="No faculty members match your search." />
              ) : (
                <div className="summary-card-grid">
                  {filteredFaculty.map((f) => (
                    <StaffSummaryCard key={f._id} person={f} onOpen={() => setDrawerStaff({ person: f })} />
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>

          {/* 6. Students Summary Cards */}
          <div id="dept-students">
            <SectionBlock
              title="6. Students"
              caption={`${filteredStudents.length} of ${counts?.students ?? 0} student(s) · Click any card for guardian, address & attendance details`}
              action={
                <button type="button" className="btn btn-sm" onClick={() => setStudentsExpanded(!showStudents)}>
                  {showStudents ? 'Collapse' : `Show All (${filteredStudents.length})`}
                </button>
              }
            >
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <input
                  className="input"
                  style={{ flex: '1 1 220px' }}
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Search student by name, roll no, ID, or phone…"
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
                  {filteredStudents.length} student card(s) ready. Click <strong>Show All</strong> or type above to search instantly.
                </div>
              ) : filteredStudents.length === 0 ? (
                <EmptyState
                  message="No students match your filter."
                  action={
                    (studentSearch || studentClassFilter) ? (
                      <button type="button" className="btn btn-sm" onClick={() => { setStudentSearch(''); setStudentClassFilter(''); }}>
                        Clear Filters
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="summary-card-grid">
                  {filteredStudents.map((s) => (
                    <StudentSummaryCard key={s.studentId} student={s} onOpen={() => setDrawerStudent(s)} />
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
                <EmptyState
                  message="No timetable slots scheduled yet."
                  detail="Add lecture or lab slots from the Timetable section."
                />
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
                        {canManageCourses && (
                          <button
                            type="button"
                            className="table-action"
                            style={{ color: 'var(--accent-red)' }}
                            disabled={archivingId === t._id}
                            onClick={() => void deleteTimetableSlot(t)}
                          >
                            {archivingId === t._id ? 'Deleting…' : 'Delete'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionBlock>
          </div>
        </>
      )}

      {/* Right-Side Drawer: Full Staff / Leadership Profile */}
      <ProfileDetailDrawer
        open={Boolean(drawerStaff)}
        eyebrow={drawerStaff?.roleLabel || 'Faculty & Staff'}
        title={drawerStaff?.person.displayName ?? ''}
        subtitle={drawerStaff ? `${drawerStaff.person.loginId} · ${drawerStaff.person.roles.join(', ')}` : ''}
        avatarText={drawerStaff ? cardInitials(drawerStaff.person.displayName) : ''}
        avatarUrl={drawerStaff?.person.avatarUrl}
        badges={drawerStaff ? <StatusBadge status={drawerStaff.person.status} /> : undefined}
        fields={
          drawerStaff
            ? [
                { label: 'Designation', value: drawerStaff.person.staffDetails.designation },
                { label: 'Employee Code', value: drawerStaff.person.staffDetails.employeeCode, mono: true },
                { label: 'Email', value: drawerStaff.person.email },
                { label: 'Phone', value: drawerStaff.person.staffDetails.phone, mono: true },
                { label: 'Qualification', value: drawerStaff.person.staffDetails.qualification },
                { label: 'Specialization', value: drawerStaff.person.staffDetails.specialization },
                {
                  label: 'Experience',
                  value: drawerStaff.person.staffDetails.experienceYears > 0 ? `${drawerStaff.person.staffDetails.experienceYears} year(s)` : '',
                },
                { label: 'Joining Date', value: drawerStaff.person.staffDetails.joiningDate, mono: true },
                { label: 'Alternate Email', value: drawerStaff.person.staffDetails.alternateEmail },
                { label: 'Current Address', value: drawerStaff.person.staffDetails.currentAddress },
              ]
            : []
        }
        extra={
          drawerStaff ? (
            <>
              {drawerStaff.person.assignedCourses.length > 0 && (
                <div style={{ paddingTop: 12, borderTop: '1px solid var(--border-grid)' }}>
                  <div className="profile-drawer-label" style={{ marginBottom: 6 }}>Assigned Courses</div>
                  <div style={{ display: 'grid', gap: 6 }}>
                    {drawerStaff.person.assignedCourses.map((ac) => (
                      <div key={ac.id} style={{ fontSize: 13 }}>
                        <strong>{ac.courseCode}</strong> — {ac.title} <span className="secondary-text">({ac.classId} · Sec {ac.section})</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {canPurgeAccount(drawerStaff.person._id, drawerStaff.person.loginId) && (
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-grid)', display: 'grid', gap: 8 }}>
                  {purgeError && <InlineNotice tone="error">{purgeError}</InlineNotice>}
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {confirmPurgeTarget === drawerStaff.person._id ? (
                    <>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent-red)' }}>
                        Confirm Purge {drawerStaff.person.loginId}?
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ background: 'var(--accent-red)', color: '#fff', borderColor: 'var(--accent-red)' }}
                        disabled={purgeBusy}
                        onClick={() => void purgeFromDrawer(drawerStaff.person._id, drawerStaff.person.loginId, drawerStaff.person.displayName)}
                      >
                        {purgeBusy ? 'Purging…' : 'Confirm'}
                      </button>
                      <button type="button" className="btn btn-sm" disabled={purgeBusy} onClick={() => { setConfirmPurgeTarget(null); setPurgeError(''); }}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ color: 'var(--accent-red)', borderColor: 'rgba(178, 58, 58, 0.35)' }}
                      onClick={() => { setPurgeError(''); setConfirmPurgeTarget(drawerStaff.person._id); }}
                    >
                      Test Delete User
                    </button>
                  )}
                  </div>
                </div>
              )}
            </>
          ) : undefined
        }
        actions={
          drawerStaff
            ? [
                { label: 'Copy Login ID', onClick: () => copyText('Login ID', drawerStaff.person.loginId) },
                ...(drawerStaff.person.staffDetails.phone ? [{ label: 'Call', href: `tel:${drawerStaff.person.staffDetails.phone}` }] : []),
                ...(drawerStaff.person.email ? [{ label: 'Email', href: `mailto:${drawerStaff.person.email}` }] : []),
              ]
            : []
        }
        onClose={() => { setConfirmPurgeTarget(null); setPurgeError(''); setDrawerStaff(null); }}
      />

      {/* Right-Side Drawer: Full Student Profile */}
      <ProfileDetailDrawer
        open={Boolean(drawerStudent)}
        eyebrow="Student Profile"
        title={drawerStudent?.fullName ?? ''}
        subtitle={drawerStudent ? `Roll ${drawerStudent.rollNumber} · ${drawerStudent.studentId} · ${drawerStudent.classId} (Sem ${drawerStudent.semester})` : ''}
        avatarText={drawerStudent ? cardInitials(drawerStudent.fullName) : ''}
        badges={
          drawerStudent ? (
            <>
              <StatusBadge tone={drawerStudent.attendancePercent === null ? 'neutral' : drawerStudent.attendancePercent < 75 ? 'bad' : 'ok'}>
                {drawerStudent.attendancePercent === null
                  ? 'No Attendance Yet'
                  : `${drawerStudent.attendancePercent}% (${drawerStudent.attendedClasses}/${drawerStudent.totalClasses})`}
              </StatusBadge>
              <StatusBadge status={drawerStudent.status} />
            </>
          ) : undefined
        }
        fields={
          drawerStudent
            ? [
                { label: 'Program', value: drawerStudent.program },
                { label: 'Batch / Session', value: [drawerStudent.admissionBatch, drawerStudent.academicYear].filter(Boolean).join(' · '), mono: true },
                { label: 'Class Mentor', value: drawerStudent.mentorName },
                { label: 'College Email', value: drawerStudent.collegeEmail },
                { label: 'Student Phone', value: drawerStudent.phone, mono: true },
                { label: 'Alternate Email', value: drawerStudent.alternateEmail },
                { label: 'Guardian Name', value: drawerStudent.guardianContactName },
                { label: 'Guardian Phone', value: drawerStudent.guardianPhone, mono: true },
                { label: 'Current Address', value: drawerStudent.currentAddress },
              ]
            : []
        }
        extra={
          drawerStudent ? (
            <div style={{ display: 'grid', gap: 14 }}>
              <div style={{ paddingTop: 12, borderTop: '1px solid var(--border-grid)', display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
                    Enrolled Courses ({drawerStudent.enrolledCourses?.length ?? 0})
                  </span>
                </div>
                {drawerStudent.enrolledCourses && drawerStudent.enrolledCourses.length > 0 ? (
                  <div style={{ display: 'grid', gap: 6 }}>
                    {drawerStudent.enrolledCourses.map((course) => (
                      <div
                        key={course.courseOfferingId}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                          gap: 8,
                          padding: '8px 10px',
                          borderRadius: 'var(--radius-xs)',
                          border: '1px solid var(--border-grid)',
                          background: 'var(--bg-paper)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-primary)' }}>
                            <span className="tabular-nums" style={{ color: 'var(--accent-red)', marginRight: 6 }}>{course.courseCode}</span>
                            {course.title}
                          </div>
                          <div className="secondary-text" style={{ fontSize: 11.5 }}>
                            Sem {course.semester}
                            {course.credits > 0 ? ` · ${course.credits} cr` : ''}
                            {course.facultyName ? ` · ${course.facultyName}` : ''}
                          </div>
                        </div>
                        <StatusBadge tone={course.source === 'enrolled' ? 'ok' : 'info'}>
                          {course.source === 'enrolled' ? 'Enrolled' : 'Class Course'}
                        </StatusBadge>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="secondary-text" style={{ fontSize: 12 }}>
                    No courses linked to {drawerStudent.classId} yet. Add courses under Courses &amp; Classes.
                  </div>
                )}
              </div>

              {canPurgeAccount(drawerStudent.userId, drawerStudent.studentId) && (
                <div style={{ paddingTop: 12, borderTop: '1px solid var(--border-grid)', display: 'grid', gap: 8 }}>
                  {purgeError && <InlineNotice tone="error">{purgeError}</InlineNotice>}
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {confirmPurgeTarget === drawerStudent.userId ? (
                      <>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent-red)' }}>
                          Confirm Purge {drawerStudent.studentId}?
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ background: 'var(--accent-red)', color: '#fff', borderColor: 'var(--accent-red)' }}
                          disabled={purgeBusy}
                          onClick={() => void purgeFromDrawer(drawerStudent.userId!, drawerStudent.studentId, drawerStudent.fullName)}
                        >
                          {purgeBusy ? 'Purging…' : 'Confirm'}
                        </button>
                        <button type="button" className="btn btn-sm" disabled={purgeBusy} onClick={() => { setConfirmPurgeTarget(null); setPurgeError(''); }}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ color: 'var(--accent-red)', borderColor: 'rgba(178, 58, 58, 0.35)' }}
                        onClick={() => { setPurgeError(''); setConfirmPurgeTarget(drawerStudent.userId!); }}
                      >
                        Delete User
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : undefined
        }
        actions={
          drawerStudent
            ? [
                { label: 'Copy Student ID', onClick: () => copyText('Student ID', drawerStudent.studentId) },
                ...(drawerStudent.phone ? [{ label: 'Call Student', href: `tel:${drawerStudent.phone}` }] : []),
                ...(drawerStudent.guardianPhone ? [{ label: 'Call Guardian', href: `tel:${drawerStudent.guardianPhone}` }] : []),
                ...(drawerStudent.collegeEmail ? [{ label: 'Email', href: `mailto:${drawerStudent.collegeEmail}` }] : []),
                {
                  label: 'Jump to Class',
                  variant: 'primary',
                  onClick: () => {
                    const cls = drawerStudent.classId;
                    setConfirmPurgeTarget(null);
                    setPurgeError('');
                    setDrawerStudent(null);
                    setStudentClassFilter(cls);
                    setStudentsExpanded(true);
                    jumpToSection('dept-students');
                  },
                },
              ]
            : []
        }
        onClose={() => { setConfirmPurgeTarget(null); setPurgeError(''); setDrawerStudent(null); }}
      />

      {undoItem && undoSecs > 0 && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 18,
            right: 18,
            zIndex: 90,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            background: 'var(--ink-primary)',
            color: '#fff',
            borderRadius: 'var(--radius-xs)',
            boxShadow: 'var(--shadow-soft)',
            fontSize: 13,
          }}
        >
          <span>Deleted {undoItem.label}</span>
          <button
            type="button"
            className="btn btn-sm"
            style={{ background: '#fff', color: 'var(--ink-primary)', fontWeight: 700 }}
            disabled={undoBusy}
            onClick={() => void handleUndoArchive()}
          >
            {undoBusy ? 'Restoring…' : `Undo (${undoSecs}s)`}
          </button>
        </div>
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
