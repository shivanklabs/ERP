import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  KeepAliveTab,
  PageHeader,
  PortalShell,
  SectionBlock,
  StatStrip,
  StatusBadge,
  SwissAuthCard,
  clearErpNavState,
  usePersistedPortalNav,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SwissIconName,
} from '../../../../shared/components/src';
import {
  ApiHttpError,
  formatShortDate,
  setStudentInspectId,
  studentRequest,
  type CurrentActor,
  type DashboardResponse,
  type InspectStudentSummary,
} from './api';
import { AttendanceTimetableView, CoursesAssignmentsView, ProfileView } from './components/AcademicViews';
import { ServicesView } from './components/CampusServicesView';
import { AttendanceSubjectBarGraph, FeeDonutChart } from './components/Charts';
import { FeesView, LibraryView, PlacementView, ResultsView } from './components/ContractViews';
import { EmbeddedCommDesk } from '../../../communication/frontend/src/EmbeddedCommDesk';
import './student.css';

const StudentQrAttendanceView = lazy(() =>
  import('../../../qr-attendance/frontend/src/StudentQrAttendanceView').then((m) => ({
    default: m.StudentQrAttendanceView,
  })),
);

type StudentRoute =
  | 'dashboard'
  | 'profile'
  | 'attendance'
  | 'courses'
  | 'results'
  | 'fees'
  | 'library'
  | 'placement'
  | 'services'
  | 'communication';

const NAV_ITEMS: Array<{
  route: StudentRoute;
  label: string;
  icon: SwissIconName;
  group: 'overview' | 'academics' | 'records' | 'campus';
}> = [
  { route: 'dashboard', label: 'Dashboard', icon: 'home', group: 'overview' },
  { route: 'profile', label: 'My Profile', icon: 'student', group: 'overview' },
  { route: 'attendance', label: 'Attendance & Schedule', icon: 'clock', group: 'academics' },
  { route: 'courses', label: 'Courses & Assignments', icon: 'academics', group: 'academics' },
  { route: 'results', label: 'Exams & Results', icon: 'exam', group: 'records' },
  { route: 'fees', label: 'Fees & Receipts', icon: 'finance', group: 'records' },
  { route: 'library', label: 'Library', icon: 'faculty', group: 'campus' },
  { route: 'placement', label: 'Placements', icon: 'report', group: 'campus' },
  { route: 'communication', label: 'Communication', icon: 'bell', group: 'campus' },
  { route: 'services', label: 'Gatepass & Complaints', icon: 'gatepass', group: 'campus' },
];

/**
 * Purpose: Parse the current browser pathname into a StudentRoute identifier.
 * Inputs: Browser pathname string.
 * Outputs: Resolved StudentRoute (defaults to 'dashboard').
 * Side Effects: None.
 */
function routeFromPathname(pathname: string): StudentRoute {
  const clean = pathname.replace(/\/+$/, '');
  const suffix = clean.replace(/^\/student\/?/, '');
  if (suffix === '' || suffix === 'dashboard') return 'dashboard';
  if (suffix === 'profile') return 'profile';
  if (suffix === 'attendance' || suffix === 'timetable') return 'attendance';
  if (suffix === 'courses' || suffix === 'assignments') return 'courses';
  if (suffix === 'results') return 'results';
  if (suffix === 'fees') return 'fees';
  if (suffix === 'library') return 'library';
  if (suffix === 'placement') return 'placement';
  if (suffix === 'services' || suffix === 'gatepass' || suffix === 'complaints') return 'services';
  return 'dashboard';
}

const ALL_STUDENT_ROUTES: readonly StudentRoute[] = NAV_ITEMS.map((item) => item.route);

/**
 * Purpose: Main Student Portal shell built on the Swiss Academic Design System.
 * Inputs: Optional portalSwitcher options for integrated topbar navigation across ERP portals.
 * Outputs: Full Student Portal React UI.
 * Side Effects: Manages session auth, CSRF tokens, browser history routing, and Student API calls.
 */
export default function StudentPortal({ portalSwitcher }: { portalSwitcher?: PortalSwitchOption[] }) {
  const [csrf, setCsrf] = useState('');
  const [actor, setActor] = useState<CurrentActor | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const {
    activeTab: route,
    setActiveTab: setRoute,
    isVisited: isRouteVisited,
    resetNav: resetStudentNav,
  } = usePersistedPortalNav<StudentRoute>('student-portal', 'dashboard', ALL_STUDENT_ROUTES, 6);

  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [inspectList, setInspectList] = useState<InspectStudentSummary[]>([]);
  const [inspectStudentId, setInspectStudentId] = useState('');

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 3200);
  }, []);

  const refreshSession = useCallback(async () => {
    const token = await studentRequest<{ token: string }>('/auth/csrf', '');
    setCsrf(token.token);
    try {
      const me = await studentRequest<CurrentActor>('/auth/me', token.token);
      setActor(me);
      setAuthNotice('');
      const hasStudent = me.assignments.some((a) => a.role === 'STUDENT') && Boolean(me.studentId);
      const isAdminInspector = me.assignments.some((a) => a.role === 'IT_CELL_ADMIN');
      if (!hasStudent && isAdminInspector && !me.mustChangePassword) {
        const roster = await studentRequest<{ items: InspectStudentSummary[] }>('/student/admin/inspect-students', token.token);
        setInspectList(roster.items);
        if (roster.items.length) {
          const initialId = roster.items[0].studentId;
          setStudentInspectId(initialId);
          setInspectStudentId(initialId);
        }
      } else {
        setStudentInspectId('');
        setInspectStudentId('');
        setInspectList([]);
      }
    } catch {
      setActor(null);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'CampusOS | Student Portal';
    void refreshSession().catch(() => setLoadingSession(false));
  }, [refreshSession]);

  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname.toLowerCase() === '/erp') return;
      setRoute(routeFromPathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextRoute: StudentRoute) => {
    setRoute(nextRoute);
    setQuery('');
  }, []);

  const handleAuthError = useCallback((cause: unknown) => {
    if (cause instanceof ApiHttpError) {
      if (cause.status === 401) {
        setActor(null);
        setAuthNotice('Your session expired. Sign in again to continue.');
      } else if (cause.status === 403) {
        setAuthNotice(cause.message);
      }
    }
  }, []);

  /**
   * Purpose: Authenticate student credentials against /api/auth/login.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Updates session cookie and redirects /student root to /student/dashboard.
   */
  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError('');
    try {
      const freshToken = await studentRequest<{ token: string }>('/auth/csrf', '');
      setCsrf(freshToken.token);
      await studentRequest('/auth/login', freshToken.token, {
        method: 'POST',
        body: JSON.stringify({ loginId, password }),
      });
      setPassword('');
      await refreshSession();
      window.dispatchEvent(new Event('campusos:auth-changed'));
      setRoute('dashboard');
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause.message : 'Sign in failed.');
    } finally {
      setLoginBusy(false);
    }
  }

  /**
   * Purpose: Sign out of the shared ERP session and reset local student state.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/auth/logout.
   */
  async function handleLogout() {
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as { data?: { token?: string } };
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      await studentRequest('/auth/logout', activeCsrf, { method: 'POST' });
    } finally {
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
      resetStudentNav();
      clearErpNavState();
      setActor(null);
      setAuthNotice('');
      window.dispatchEvent(new Event('campusos:auth-changed'));
      window.location.replace('/erp');
    }
  }

  if (loadingSession) {
    return (
      <SwissAuthCard portalLabel="Student Portal" mark="S">
        <p>Checking your secure student session…</p>
      </SwissAuthCard>
    );
  }

  if (!actor) {
    return (
      <SwissAuthCard portalLabel="Student Portal" mark="S">
        <h1>Student Sign In</h1>
        <p>Sign in with your assigned Login ID to view attendance, courses, library, placements, and results.</p>
        {authNotice && <div className="login-error" role="alert" style={{ marginBottom: 14 }}>{authNotice}</div>}
        <form className="login-form" onSubmit={handleLogin}>
          <FormField label="Login ID">
            <input
              className="input"
              id="st-loginId"
              autoComplete="username"
              placeholder="e.g. STU-2024-001"
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              required
            />
          </FormField>
          <FormField label="Password">
            <input
              className="input"
              id="st-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </FormField>
          {loginError && <div className="login-error" role="alert">{loginError}</div>}
          <button className="btn btn-primary" type="submit" disabled={loginBusy}>
            {loginBusy ? 'Signing in…' : 'Sign in securely'}
          </button>
        </form>
        <button
          type="button"
          className="portal-switch-link"
          style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0 }}
          onClick={() => window.location.replace('/erp')}
        >
          Staff / Administration Sign In →
        </button>
      </SwissAuthCard>
    );
  }

  if (actor.mustChangePassword) {
    return <StudentPasswordChange csrf={csrf} onChanged={() => void refreshSession()} onSignOut={() => void handleLogout()} />;
  }

  const isStudent = actor.assignments.some((a) => a.role === 'STUDENT') && Boolean(actor.studentId);
  const isItCellAdmin = actor.assignments.some((a) => a.role === 'IT_CELL_ADMIN');
  const isAdminInspectMode = !isStudent && isItCellAdmin;
  if (!isStudent && !isItCellAdmin) {
    return (
      <SwissAuthCard portalLabel="Student Portal" mark="S">
        <h1>403 — Student access unavailable</h1>
        <p>
          Your account ({actor.loginId}) does not have an active <code>STUDENT</code> assignment with a linked Student ID / Login ID.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <a className="btn btn-primary" href="/erp">Return to Sign In</a>
          <button className="btn" type="button" onClick={() => void handleLogout()}>Sign out</button>
        </div>
      </SwissAuthCard>
    );
  }

  const inspectedStudent = isAdminInspectMode
    ? inspectList.find((item) => item.studentId === inspectStudentId) ?? inspectList[0] ?? null
    : null;
  const activeStudentId = isAdminInspectMode ? (inspectedStudent?.studentId ?? inspectStudentId) : (actor.studentId ?? '');
  const activeStudentName = isAdminInspectMode ? (inspectedStudent?.fullName ?? 'Student') : actor.displayName;

  if (isAdminInspectMode && !activeStudentId) {
    return (
      <SwissAuthCard portalLabel="Student Portal" mark="S">
        <h1>No student profiles provisioned</h1>
        <p>No active student records were found in the database yet. Create a student account in the Admin Portal first.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <a className="btn btn-primary" href="/erp">Return to Sign In</a>
          <button className="btn" type="button" onClick={() => void handleLogout()}>Sign out</button>
        </div>
      </SwissAuthCard>
    );
  }

  const currentLabel = NAV_ITEMS.find((item) => item.route === route)?.label ?? 'Dashboard';
  const navGroups: NavGroupSpec[] = [
    {
      label: 'Overview',
      items: NAV_ITEMS.filter((i) => i.group === 'overview').map((i) => ({ id: i.route, label: i.label, icon: i.icon })),
    },
    {
      label: 'Academics',
      items: NAV_ITEMS.filter((i) => i.group === 'academics').map((i) => ({ id: i.route, label: i.label, icon: i.icon })),
    },
    {
      label: 'Exams & Fees',
      items: NAV_ITEMS.filter((i) => i.group === 'records').map((i) => ({ id: i.route, label: i.label, icon: i.icon })),
    },
    {
      label: 'Campus & Career',
      items: NAV_ITEMS.filter((i) => i.group === 'campus').map((i) => ({ id: i.route, label: i.label, icon: i.icon })),
    },
  ];

  return (
    <PortalShell
      portalLabel="Student Portal"
      brandMark="S"
      breadcrumbRoot="Student Portal"
      breadcrumbCurrent={currentLabel}
      navGroups={navGroups}
      activeNavId={route}
      onSelectNav={(id) => navigate(id as StudentRoute)}
      footerTitle={activeStudentId || 'Student'}
      footerCaption={isAdminInspectMode ? 'Admin inspection mode (read-only)' : 'Student Portal workspace'}
      searchQuery={query}
      onSearchChange={setQuery}
      searchPlaceholder="Search this page…"
      portalSwitcher={portalSwitcher}
      userName={actor.displayName}
      userRole={isAdminInspectMode ? `IT CELL ADMIN · ${activeStudentId}` : `STUDENT · ${activeStudentId}`}
      onSignOut={() => void handleLogout()}
      toast={toast}
    >
      {authNotice && <InlineNotice tone="warning">{authNotice}</InlineNotice>}
      {isAdminInspectMode && inspectList.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            padding: '10px 14px',
            marginBottom: 16,
            border: '1px solid var(--border-grid)',
            background: 'var(--bg-surface)',
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 600 }}>
            Admin inspection (read-only) — viewing {inspectList.length} provisioned students
          </div>
          <select
            className="input select-input"
            aria-label="Inspect student record"
            style={{ minWidth: 280 }}
            value={activeStudentId}
            onChange={(e) => {
              const nextId = e.target.value;
              setStudentInspectId(nextId);
              setInspectStudentId(nextId);
            }}
          >
            {inspectList.map((item) => (
              <option key={item.studentId} value={item.studentId}>
                {item.studentId} · {item.fullName} ({item.departmentCode} · {item.classId})
              </option>
            ))}
          </select>
        </div>
      )}
      <div key={activeStudentId}>
        <KeepAliveTab active={route === 'dashboard'} visited={isRouteVisited('dashboard')}>
          <DashboardView csrf={csrf} query={query} onNavigate={navigate} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'profile'} visited={isRouteVisited('profile')}>
          <ProfileView csrf={csrf} query={query} onSuccess={flash} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'attendance'} visited={isRouteVisited('attendance')}>
          <AttendanceTimetableView csrf={csrf} query={query} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'courses'} visited={isRouteVisited('courses')}>
          <CoursesAssignmentsView csrf={csrf} query={query} onSuccess={flash} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'results'} visited={isRouteVisited('results')}>
          <ResultsView csrf={csrf} query={query} onSuccess={flash} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'fees'} visited={isRouteVisited('fees')}>
          <FeesView csrf={csrf} query={query} studentName={activeStudentName} studentId={activeStudentId} onSuccess={flash} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'library'} visited={isRouteVisited('library')}>
          <LibraryView csrf={csrf} query={query} studentName={activeStudentName} studentId={activeStudentId} onSuccess={flash} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'placement'} visited={isRouteVisited('placement')}>
          <PlacementView csrf={csrf} query={query} onSuccess={flash} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'services'} visited={isRouteVisited('services')}>
          <ServicesView csrf={csrf} query={query} onSuccess={flash} onAuthError={handleAuthError} />
        </KeepAliveTab>
        <KeepAliveTab active={route === 'communication'} visited={isRouteVisited('communication')}>
          <EmbeddedCommDesk mode="student" />
        </KeepAliveTab>
      </div>
    </PortalShell>
  );
}

/**
 * Purpose: Render the Student Dashboard using the Swiss editorial StatStrip and asymmetric 12-column grid.
 * Inputs: CSRF token, search query, onNavigate callback, and onAuthError handler.
 * Outputs: DashboardView JSX element.
 * Side Effects: Fetches /api/student/dashboard.
 */
function DashboardView({
  csrf,
  query,
  onNavigate,
  onAuthError,
}: {
  csrf: string;
  query: string;
  onNavigate: (route: StudentRoute, search?: string) => void;
  onAuthError: (err: unknown) => void;
}) {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [noticeTab, setNoticeTab] = useState<'all' | 'exam'>('all');
  const [qrOpenTick, setQrOpenTick] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    studentRequest<DashboardResponse>('/student/dashboard', csrf)
      .then((payload) => {
        if (active) setData(payload);
      })
      .catch((cause) => {
        if (!active) return;
        onAuthError(cause);
        setError(cause instanceof Error ? cause.message : 'Could not load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [csrf, onAuthError]);

  if (loading) {
    return (
      <SectionBlock title="Student overview">
        <EmptyState message="Loading student dashboard…" />
      </SectionBlock>
    );
  }
  if (error || !data) return <InlineNotice tone="warning">{error || 'Dashboard unavailable.'}</InlineNotice>;

  const q = query.trim().toLowerCase();
  const filteredAttendance = data.subjectAttendance.filter(
    (s) => !q || s.courseCode.toLowerCase().includes(q) || s.courseTitle.toLowerCase().includes(q),
  );
  const filteredSchedule = data.todaySchedule.filter(
    (s) => !q || s.courseCode.toLowerCase().includes(q) || s.courseTitle.toLowerCase().includes(q) || s.room.toLowerCase().includes(q),
  );
  const filteredNotices = data.announcements.filter((item) => {
    const tabMatch = noticeTab === 'exam' ? item.category === 'exam' : item.category !== 'exam';
    const queryMatch = !q || item.title.toLowerCase().includes(q) || item.message.toLowerCase().includes(q);
    return tabMatch && queryMatch;
  });

  return (
    <div className="view-grid">
      <PageHeader
        eyebrow={`${data.profile.departmentName} · ${data.profile.classId}`}
        title={`Welcome, ${data.profile.fullName}`}
        subtitle={`Roll No ${data.profile.rollNumber} · Semester ${data.profile.semester} (${data.profile.academicYear}) · Mentor: ${data.profile.mentorName}`}
        actions={
          <>
            <button className="btn btn-primary" type="button" onClick={() => setQrOpenTick((n) => n + 1)}>Scan QR / Mark Attendance</button>
            <button className="btn" type="button" onClick={() => onNavigate('services')}>Request Gatepass</button>
            <button className="btn" type="button" onClick={() => onNavigate('courses')}>Courses &amp; Assignments</button>
          </>
        }
      />

      <div className="todays-focus-strip" aria-label="Today's quick actions">
        <div>
          <div className="todays-focus-label">Today&apos;s Focus</div>
          <div className="secondary-text tabular-nums" style={{ fontSize: 12.5 }}>
            Attendance: <strong>{data.metrics.overallAttendancePercent !== null ? `${data.metrics.overallAttendancePercent}%` : '—'}</strong>
            {' · '}
            {data.metrics.pendingAssignments} pending assignment(s)
            {' · '}
            {data.announcements.length} notice(s)
          </div>
        </div>
        <div className="todays-focus-actions">
          <button className="btn btn-sm btn-primary" type="button" onClick={() => setQrOpenTick((n) => n + 1)}>
            Scan QR / PIN
          </button>
          <button className="btn btn-sm" type="button" onClick={() => onNavigate('attendance')}>
            Today&apos;s Schedule
          </button>
          <button
            className="btn btn-sm"
            type="button"
            onClick={() => document.getElementById('student-notices-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            Notices ({data.announcements.length})
          </button>
        </div>
      </div>

      <Suspense fallback={null}>
        <StudentQrAttendanceView csrf={csrf} openRequestTick={qrOpenTick} />
      </Suspense>

      <StatStrip
        items={[
          {
            label: 'Enrolled Courses',
            value: data.metrics.enrolledCourses,
            note: `Active in Semester ${data.profile.semester}`,
          },
          {
            label: 'Overall Attendance',
            value: data.metrics.overallAttendancePercent !== null ? `${data.metrics.overallAttendancePercent}%` : '—',
            note: `${data.metrics.attendedClasses} / ${data.metrics.totalClasses} classes attended`,
          },
          {
            label: 'Pending Assignments',
            value: data.metrics.pendingAssignments,
            note: 'Open submissions this term',
          },
          {
            label: 'Gatepasses & Complaints',
            value: `${data.metrics.gatepassesCount} / ${data.metrics.complaintsCount}`,
            note: 'Active requests & tickets',
          },
        ]}
      />

      <div className="swiss-grid-12" style={{ marginBottom: 0 }}>
        <div className="col-7">
          <SectionBlock
            title="Subject-wise Attendance"
            caption="Exact attendance percentage across enrolled courses"
            action={<button className="btn btn-sm" type="button" onClick={() => onNavigate('attendance')}>Detailed View</button>}
          >
            <AttendanceSubjectBarGraph subjects={filteredAttendance} />
          </SectionBlock>
        </div>

        <div className="col-5">
          <SectionBlock
            title="Fee Overview"
            caption="Summary of total, paid, and pending fees"
            action={<button className="btn btn-sm" type="button" onClick={() => onNavigate('fees')}>View Invoices</button>}
          >
            {data.feeSummary.available ? (
              <FeeDonutChart
                totalBilled={data.feeSummary.totalBilled}
                totalPaid={data.feeSummary.totalPaid}
                totalDue={data.feeSummary.totalDue}
              />
            ) : (
              <EmptyState message="Fee ledger not published yet." />
            )}
          </SectionBlock>
        </div>
      </div>

      <div className="swiss-grid-12" style={{ marginBottom: 0 }}>
        <div className="col-6" id="student-notices-section">
          <SectionBlock
            title="Notices & Updates"
            caption="Campus announcements and examination alerts"
            action={
              <div className="tab-strip">
                <button type="button" className={`tab-btn ${noticeTab === 'all' ? 'active' : ''}`} onClick={() => setNoticeTab('all')}>Notices</button>
                <button type="button" className={`tab-btn ${noticeTab === 'exam' ? 'active' : ''}`} onClick={() => setNoticeTab('exam')}>Exam</button>
              </div>
            }
          >
            {filteredNotices.length === 0 ? (
              <EmptyState message={`No ${noticeTab === 'exam' ? 'exam notifications' : 'general notices'} right now.`} />
            ) : (
              <div className="notifications">
                {filteredNotices.map((notice) => (
                  <div key={notice.id} className={`notice ${notice.tone === 'warning' ? 'warning' : ''}`}>
                    <div className="notice-mark" aria-hidden="true">{notice.tone === 'warning' ? '!' : 'i'}</div>
                    <div>
                      <div className="notice-title">{notice.title}</div>
                      <div className="notice-copy">{notice.message}</div>
                      <div className="activity-time">{notice.category.toUpperCase()} · {formatShortDate(notice.publishedAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionBlock>
        </div>

        <div className="col-6">
          <SectionBlock
            title={`Today's Classes (${data.activeDay})`}
            caption="Scheduled lectures, labs, and quick portal links"
            action={<button className="btn btn-sm" type="button" onClick={() => onNavigate('attendance')}>Weekly Timetable</button>}
          >
            {filteredSchedule.length === 0 ? (
              <EmptyState message={`No classes match for ${data.activeDay}.`} />
            ) : (
              <div className="slot-list">
                {filteredSchedule.map((slot) => (
                  <div key={slot.id} className="slot-item">
                    <div className="slot-time tabular-nums">{slot.startTime} – {slot.endTime} · {slot.slotType.toUpperCase()}</div>
                    <div className="slot-course">{slot.courseCode} — {slot.courseTitle}</div>
                    <div className="slot-meta">{slot.facultyName} · Room {slot.room}</div>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
              <button className="btn btn-sm" type="button" onClick={() => onNavigate('results', '?view=complete')}>Semester Marksheets</button>
              <button className="btn btn-sm" type="button" onClick={() => onNavigate('results', '?view=internal')}>Internal Assessment</button>
              <button className="btn btn-sm" type="button" onClick={() => onNavigate('services')}>Gatepass Portal</button>
              <button className="btn btn-sm" type="button" onClick={() => onNavigate('services')}>Student Complaint</button>
              <button className="btn btn-sm" type="button" onClick={() => onNavigate('library')}>Library Books</button>
              <button className="btn btn-sm" type="button" onClick={() => onNavigate('placement')}>Placements</button>
            </div>
          </SectionBlock>
        </div>
      </div>

      <StudentLibraryDashboardCard csrf={csrf} onOpenLibrary={() => onNavigate('library')} />
    </div>
  );
}

/**
 * Purpose: Read-only Student Portal dashboard card showing active library issues, ₹5/day pending fine, and No-Dues clearance status.
 * Inputs: csrf CSRF token, onOpenLibrary callback to switch to StudentPortal Library tab.
 * Outputs: Read-only summary card JSX.
 * Side Effects: Fetches GET /api/library/clearance once on mount.
 */
function StudentLibraryDashboardCard({ csrf, onOpenLibrary }: { csrf: string; onOpenLibrary: () => void }) {
  const [clearance, setClearance] = useState<{
    cleared: boolean;
    activeIssuesCount: number;
    pendingFinesTotal: number;
  } | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    studentRequest<{ cleared: boolean; activeIssuesCount: number; pendingFinesTotal: number }>('/library/clearance', csrf)
      .then((res) => {
        if (active) {
          setClearance(res);
          setUnavailable(false);
        }
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [csrf]);

  return (
    <SectionBlock
      title="Library & No-Dues Summary"
      caption="Active borrowings, overdue fines, and clearance status"
      action={
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" type="button" onClick={onOpenLibrary}>
            Issued Books
          </button>
          <button className="btn btn-primary btn-sm" type="button" onClick={onOpenLibrary}>
            Open Library Desk →
          </button>
        </div>
      }
    >
      {unavailable || !clearance ? (
        <EmptyState message={unavailable ? 'Library summary unavailable right now.' : 'Loading library clearance summary…'} />
      ) : (
        <div className="kv-grid">
          <div className="kv-item">
            <div className="kv-label">Active Issued Books</div>
            <div className="kv-value tabular-nums" style={{ fontSize: 18 }}>{clearance.activeIssuesCount}</div>
          </div>
          <div className="kv-item">
            <div className="kv-label">Pending Overdue Fine</div>
            <div
              className="kv-value tabular-nums"
              style={{ fontSize: 18, color: clearance.pendingFinesTotal > 0 ? 'var(--accent-red)' : 'var(--status-success)' }}
            >
              ₹{clearance.pendingFinesTotal}
            </div>
          </div>
          <div className="kv-item">
            <div className="kv-label">Library No-Dues Status</div>
            <div className="kv-value">
              <StatusBadge status={clearance.cleared ? 'CLEARED' : 'PENDING DUES'} tone={clearance.cleared ? 'success' : 'warning'} />
            </div>
          </div>
        </div>
      )}
    </SectionBlock>
  );
}

/**
 * Purpose: Enforce temporary password replacement before unlocking the Student Portal.
 * Inputs: CSRF token, onChanged callback, and onSignOut callback.
 * Outputs: Password change screen wrapped in SwissAuthCard.
 * Side Effects: Submits POST /api/auth/change-password.
 */
function StudentPasswordChange({
  csrf,
  onChanged,
  onSignOut,
}: {
  csrf: string;
  onChanged: () => void;
  onSignOut: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await studentRequest('/auth/change-password', csrf, {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password update failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SwissAuthCard portalLabel="Student Portal" mark="S">
      <h1>Set a new password</h1>
      <p>Your temporary password must be replaced before using the Student Portal.</p>
      <form className="login-form" onSubmit={submit}>
        <FormField label="Temporary password">
          <input className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
        </FormField>
        <FormField label="New password">
          <input className="input" type="password" autoComplete="new-password" minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          <span className="helper">Use at least 6 characters.</span>
        </FormField>
        <FormField label="Confirm new password">
          <input className="input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
        </FormField>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button className="btn btn-primary" disabled={saving}>{saving ? 'Updating…' : 'Update password'}</button>
        <button type="button" className="btn" onClick={onSignOut}>Sign out</button>
      </form>
    </SwissAuthCard>
  );
}
