import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FilterToolbar,
  FormField,
  InlineNotice,
  KeepAliveTab,
  PageHeader,
  PaginationBar,
  PortalShell,
  SectionBlock,
  StatusBadge,
  SwissAuthCard,
  SwissIcon,
  clearErpNavState,
  usePersistedPortalNav,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SearchSuggestionItem,
  type SwissIconName,
} from '../../../../shared/components/src';
import { AdminAcademicsView, AdminAttendanceView, AdminTimetableView } from './AdminAcademicViews';
import { AdminExaminationsView } from './AdminExamView';
import { AdminNotificationsView, AdminReportsView, GatePassesView } from './AdminIntegrationViews';
import { ActiveSessionsView, SystemHealthView } from './SuperAdminViews';
import { ErrorLogsView, EscalationsQueueView, RecoveryVaultView } from './IncidentRecoveryViews';
import {
  EMPTY_STAFF_DETAILS,
  FacultyReplacementDesk,
  PhotoPickerField,
  StaffDetailFields,
  type StaffDetailFormValues,
} from './AdminRoleDetailsAndReplacements';
import WebsiteContentEditor from './WebsiteContentEditor';
import FacultyRequestsView from './FacultyRequestsView';
import { EmbeddedCommDesk } from '../../../communication/frontend/src/EmbeddedCommDesk';
import { Dashboard } from './admin/AdminDashboardView';
import { Departments } from './admin/AdminDepartmentsView';
import { AuditLogs, IntegrationView, PasswordChange, Settings } from './admin/AdminSystemViews';
import {
  initials,
  request,
  type CurrentUser,
  type Department,
  type Section,
  type UserRecord,
} from './admin/adminTypes';
import { groupUsersByCategory, type UserCategoryKey } from './admin/userCategories';

const SuperAdminDataCenter = lazy(() => import('./SuperAdminDataCenter'));
const menu: { section: Section; icon: SwissIconName; group: 'overview' | 'management' | 'operations' | 'system'; advanced?: boolean; hidden?: boolean }[] = [
  { section: 'Dashboard', icon: 'home', group: 'overview' },
  { section: 'Departments', icon: 'department', group: 'overview' },
  { section: 'Data Control', icon: 'settings', group: 'overview' },
  { section: 'Faculty requests', icon: 'check', group: 'overview' },
  { section: 'Users & Roles', icon: 'users', group: 'management' },
  { section: 'Students', icon: 'student', group: 'management' },
  { section: 'Faculty', icon: 'faculty', group: 'management' },
  { section: 'Academics', icon: 'academics', group: 'management' },
  { section: 'Timetable', icon: 'calendar', group: 'management' },
  { section: 'Attendance', icon: 'clock', group: 'management' },
  { section: 'Examinations', icon: 'exam', group: 'management' },
  { section: 'Finance overview', icon: 'finance', group: 'management', hidden: true },
  { section: 'Gate passes', icon: 'gatepass', group: 'operations' },
  { section: 'Notifications', icon: 'bell', group: 'operations' },
  { section: 'Communication', icon: 'users', group: 'operations' },
  { section: 'Website content', icon: 'settings', group: 'operations' },
  { section: 'Reports', icon: 'report', group: 'system' },
  { section: 'Audit logs', icon: 'audit', group: 'system' },
  { section: 'System settings', icon: 'settings', group: 'system' },
  { section: 'System health', icon: 'alert', group: 'system', advanced: true },
  { section: 'Active sessions', icon: 'power', group: 'system', advanced: true },
  { section: 'Error logs', icon: 'info', group: 'system', advanced: true },
  { section: 'Escalations', icon: 'clock', group: 'system', advanced: true },
  { section: 'Recovery vault', icon: 'refresh', group: 'system', advanced: true },
];


const ALL_ADMIN_SECTIONS: readonly Section[] = menu.map((item) => item.section);

export default function AdminPortal({ portalSwitcher }: { portalSwitcher?: PortalSwitchOption[] }) {
  const [csrf, setCsrf] = useState('');
  const [user, setUser] = useState<CurrentUser | null>(() => {
    try {
      const raw = window.sessionStorage.getItem('campusos:admin-user-hint');
      return raw ? (JSON.parse(raw) as CurrentUser) : null;
    } catch {
      return null;
    }
  });
  const {
    activeTab: section,
    setActiveTab: setSection,
    isVisited: isSectionVisited,
    resetNav: resetSectionNav,
  } = usePersistedPortalNav<Section>('administration', 'Dashboard', ALL_ADMIN_SECTIONS, 6);
  const [showAdvancedSystem, setShowAdvancedSystem] = useState(false);
  const [loadingSession, setLoadingSession] = useState(() => {
    try {
      return !window.sessionStorage.getItem('campusos:admin-user-hint');
    } catch {
      return true;
    }
  });
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<SearchSuggestionItem[]>([]);
  const [dataRefresh, setDataRefresh] = useState(0);

  useEffect(() => {
    const trimmed = query.trim();
    const isUserSection = section === 'Users & Roles' || section === 'Students' || section === 'Faculty';
    const isDeptSection = section === 'Departments';
    if (!user || !csrf || (!isUserSection && !isDeptSection) || trimmed.length < 1) {
      setSearchSuggestions([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      if (isUserSection) {
        const params = new URLSearchParams({ search: trimmed, limit: '8' });
        void fetch(`/api/admin/users?${params.toString()}`, { credentials: 'include' })
          .then((res) => (res.ok ? res.json() : null))
          .then((payload: { users?: Array<{ id?: string; _id?: string; displayName: string; loginId: string; studentId?: string; primaryRole?: string }> } | null) => {
            if (!active || !payload?.users) return;
            setSearchSuggestions(
              payload.users.map((u) => ({
                id: u.id ?? u._id ?? u.loginId,
                label: u.displayName,
                code: u.loginId,
                meta: [u.primaryRole, u.studentId ? `ID: ${u.studentId}` : ''].filter(Boolean).join(' • '),
                searchValue: u.loginId,
              })),
            );
          })
          .catch(() => {
            if (active) setSearchSuggestions([]);
          });
      } else {
        const params = new URLSearchParams({ search: trimmed });
        void fetch(`/api/admin/departments?${params.toString()}`, { credentials: 'include' })
          .then((res) => (res.ok ? res.json() : null))
          .then((payload: { departments?: Array<{ id?: string; _id?: string; name: string; code: string }> } | null) => {
            if (!active || !payload?.departments) return;
            setSearchSuggestions(
              payload.departments.slice(0, 8).map((d) => ({
                id: d.id ?? d._id ?? d.code,
                label: d.name,
                code: d.code,
                meta: 'Department',
                searchValue: d.code,
              })),
            );
          })
          .catch(() => {
            if (active) setSearchSuggestions([]);
          });
      }
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [user, csrf, query, section]);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 3200);
  }, []);

  const refreshSession = useCallback(async () => {
    const [csrfResult, meResult] = await Promise.allSettled([
      request<{ token: string }>('/auth/csrf', ''),
      request<CurrentUser>('/auth/me', ''),
    ]);
    if (csrfResult.status === 'fulfilled') {
      setCsrf(csrfResult.value.token);
    }
    if (meResult.status === 'fulfilled') {
      setUser(meResult.value);
      try {
        window.sessionStorage.setItem('campusos:admin-user-hint', JSON.stringify(meResult.value));
      } catch {
        // Ignore storage errors.
      }
    } else {
      setUser(null);
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
    }
    setLoadingSession(false);
  }, []);

  useEffect(() => {
    void refreshSession().catch(() => setLoadingSession(false));
  }, [refreshSession]);

  useEffect(() => {
    if (
      user?.assignments.some((entry) => entry.role === 'CLASS_MENTOR') &&
      !user.assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(entry.role)) &&
      section === 'Dashboard'
    ) {
      setSection('Users & Roles');
    }
  }, [user, section]);

  /**
   * Purpose: Submit administrator credentials using a fresh CSRF token to prevent stale-token 403 errors on retries.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Fetches /api/auth/csrf, posts to /api/auth/login, and refreshes session state.
   */
  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError('');
    try {
      const freshToken = await request<{ token: string }>('/auth/csrf', '');
      setCsrf(freshToken.token);
      await request('/auth/login', freshToken.token, { method: 'POST', body: JSON.stringify({ loginId, password }) });
      setPassword('');
      await refreshSession();
      window.dispatchEvent(new Event('campusos:auth-changed'));
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : 'Sign in failed.');
    } finally {
      setLoginBusy(false);
    }
  }

  /**
   * Purpose: Destroy the authenticated session and reset portal state.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Posts to /api/auth/logout and clears user state.
   */
  async function handleLogout() {
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as { data?: { token?: string } };
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      await request('/auth/logout', activeCsrf, { method: 'POST' });
    } finally {
      setUser(null);
      resetSectionNav();
      clearErpNavState();
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
      window.dispatchEvent(new Event('campusos:auth-changed'));
      window.location.replace('/erp');
    }
  }

  if (loadingSession) {
    return (
      <SwissAuthCard portalLabel="Administration">
        <p>Checking your secure session…</p>
      </SwissAuthCard>
    );
  }

  if (!user) {
    return (
      <SwissAuthCard portalLabel="Administration">
        <h1>Welcome back</h1>
        <p>Sign in with your institutional account to continue.</p>
        <form className="login-form" onSubmit={handleLogin}>
          <div className="field">
            <label htmlFor="loginId">Login ID</label>
            <input
              className="input"
              id="loginId"
              autoComplete="username"
              value={loginId}
              onChange={(event) => setLoginId(event.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              className="input"
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </div>
          {loginError && <div className="login-error" role="alert">{loginError}</div>}
          <button className="btn btn-primary" type="submit" disabled={loginBusy}>
            {loginBusy ? 'Signing in…' : 'Sign in securely'}
          </button>
        </form>
        <div className="helper">
          Access is managed by your college IT Cell. Contact them if your account is inactive or you need a password reset.
        </div>
      </SwissAuthCard>
    );
  }

  if (user.mustChangePassword) {
    return <PasswordChange csrf={csrf} onChanged={() => void refreshSession()} onSignOut={() => void handleLogout()} />;
  }

  const assignments = user.assignments ?? [];
  const topRole = assignments[0]?.role?.replaceAll('_', ' ') ?? 'COLLEGE STAFF';
  const canUseAdminPortal = assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(entry.role));
  const isClassMentor = assignments.some((entry) => entry.role === 'CLASS_MENTOR');
  const isItCellAdmin = assignments.some((entry) => entry.role === 'IT_CELL_ADMIN');
  const visibleMenu = menu.filter((item) => {
    if (item.hidden) return false;
    if (item.advanced && !showAdvancedSystem && section !== item.section) return false;
    return canUseAdminPortal
      ? !['Data Control', 'System settings', 'System health', 'Active sessions', 'Error logs', 'Escalations', 'Recovery vault', 'Website content'].includes(item.section) || isItCellAdmin
      : isClassMentor && ['Users & Roles', 'Students', 'Timetable', 'Attendance', 'Gate passes', 'Notifications'].includes(item.section);
  });

  if (!canUseAdminPortal && !isClassMentor) {
    return (
      <SwissAuthCard portalLabel="Administration">
        <h1>Admin access unavailable</h1>
        <p>Your account does not have an Admin Portal role. Sign out and use the portal assigned to you.</p>
        <button className="btn" onClick={() => void handleLogout()}>Sign out</button>
      </SwissAuthCard>
    );
  }

  const navGroups: NavGroupSpec[] = [
    {
      label: 'Daily Work',
      items: visibleMenu.filter((i) => i.group === 'overview').map((i) => ({ id: i.section, label: i.section, icon: i.icon })),
    },
    {
      label: 'People & Academics',
      items: visibleMenu.filter((i) => i.group === 'management').map((i) => ({ id: i.section, label: i.section, icon: i.icon })),
    },
    {
      label: 'Campus',
      items: visibleMenu.filter((i) => i.group === 'operations').map((i) => ({ id: i.section, label: i.section, icon: i.icon })),
    },
    {
      label: 'System',
      items: [
        ...visibleMenu.filter((i) => i.group === 'system').map((i) => ({ id: i.section, label: i.section, icon: i.icon })),
        ...(isItCellAdmin
          ? [{ id: '__toggle_system__', label: showAdvancedSystem ? 'Hide advanced tools' : 'More system tools…', icon: 'settings' as SwissIconName }]
          : []),
      ],
    },
  ].filter((g) => g.items.length > 0);

  function changeSection(next: Section) {
    if ((next as string) === '__toggle_system__') {
      setShowAdvancedSystem((prev) => !prev);
      return;
    }
    setSection(next);
    setQuery('');
    setSearchSuggestions([]);
  }

  function afterChange(message: string) {
    flash(message);
    setDataRefresh((value) => value + 1);
  }

  return (
    <PortalShell
      portalLabel="Administration"
      breadcrumbRoot="Administration"
      breadcrumbCurrent={section}
      navGroups={navGroups}
      activeNavId={section}
      onSelectNav={(id) => changeSection(id as Section)}
      footerTitle="College Workspace"
      footerCaption="Administration console"
      searchQuery={query}
      onSearchChange={setQuery}
      searchPlaceholder="Search name, login ID, code…"
      searchSuggestions={searchSuggestions}
      portalSwitcher={isItCellAdmin ? undefined : portalSwitcher}
      onNotificationsClick={() => changeSection('Notifications')}
      hasUnreadNotifications
      userName={user.displayName}
      userRole={topRole}
      onSignOut={() => void handleLogout()}
      toast={toast}
    >
      <KeepAliveTab active={section === 'Dashboard'} visited={isSectionVisited('Dashboard')}>
        {canUseAdminPortal && <Dashboard csrf={csrf} refresh={dataRefresh} onNavigate={changeSection} />}
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Departments'} visited={isSectionVisited('Departments')}>
        <Departments
          csrf={csrf}
          query={query}
          refresh={dataRefresh}
          onChanged={afterChange}
          canManagePrograms={assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN'].includes(entry.role))}
          canManageCourses={canUseAdminPortal}
          canDeleteDepartments={assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL'].includes(entry.role))}
          allowTestHardDelete={Boolean(isItCellAdmin && user.allowTestHardDelete)}
          actorId={user.id}
        />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Users & Roles'} visited={isSectionVisited('Users & Roles')}>
        <Users csrf={csrf} query={query} refresh={dataRefresh} section="Users & Roles" user={user} onChanged={afterChange} portalSwitcher={portalSwitcher} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Students'} visited={isSectionVisited('Students')}>
        <Users csrf={csrf} query={query} refresh={dataRefresh} section="Students" user={user} onChanged={afterChange} portalSwitcher={portalSwitcher} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Faculty'} visited={isSectionVisited('Faculty')}>
        <Users csrf={csrf} query={query} refresh={dataRefresh} section="Faculty" user={user} onChanged={afterChange} portalSwitcher={portalSwitcher} />
      </KeepAliveTab>
      {canUseAdminPortal && (
        <KeepAliveTab active={section === 'Faculty requests'} visited={isSectionVisited('Faculty requests')}>
          <FacultyRequestsView csrf={csrf} refresh={dataRefresh} onChanged={afterChange} />
        </KeepAliveTab>
      )}
      <KeepAliveTab active={section === 'Audit logs'} visited={isSectionVisited('Audit logs')}>
        <AuditLogs csrf={csrf} query={query} refresh={dataRefresh} />
      </KeepAliveTab>
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'System health'} visited={isSectionVisited('System health')}>
          <SystemHealthView csrf={csrf} refresh={dataRefresh} portalSwitcher={portalSwitcher} />
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'Data Control'} visited={isSectionVisited('Data Control')}>
          <Suspense fallback={<EmptyState message="Loading Data Control Center…" />}>
            <SuperAdminDataCenter csrf={csrf} onChanged={afterChange} />
          </Suspense>
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'Finance overview'} visited={isSectionVisited('Finance overview')}>
          <Suspense fallback={<EmptyState message="Loading Finance Invoices…" />}>
            <SuperAdminDataCenter csrf={csrf} initialTab="finance" onChanged={afterChange} />
          </Suspense>
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'Active sessions'} visited={isSectionVisited('Active sessions')}>
          <ActiveSessionsView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'Error logs'} visited={isSectionVisited('Error logs')}>
          <ErrorLogsView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'Escalations'} visited={isSectionVisited('Escalations')}>
          <EscalationsQueueView csrf={csrf} query={query} refresh={dataRefresh} portalSwitcher={portalSwitcher} />
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'Recovery vault'} visited={isSectionVisited('Recovery vault')}>
          <RecoveryVaultView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'Website content'} visited={isSectionVisited('Website content')}>
          <WebsiteContentEditor csrf={csrf} refresh={() => setDataRefresh((value) => value + 1)} />
        </KeepAliveTab>
      )}
      {isItCellAdmin && (
        <KeepAliveTab active={section === 'System settings'} visited={isSectionVisited('System settings')}>
          <Settings csrf={csrf} refresh={dataRefresh} onChanged={afterChange} />
        </KeepAliveTab>
      )}
      {canUseAdminPortal && (
        <KeepAliveTab active={section === 'Academics'} visited={isSectionVisited('Academics')}>
          <AdminAcademicsView csrf={csrf} query={query} refresh={dataRefresh} canManage={canUseAdminPortal} onChanged={afterChange} />
        </KeepAliveTab>
      )}
      <KeepAliveTab active={section === 'Timetable'} visited={isSectionVisited('Timetable')}>
        <AdminTimetableView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Attendance'} visited={isSectionVisited('Attendance')}>
        <AdminAttendanceView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      </KeepAliveTab>
      {canUseAdminPortal && (
        <KeepAliveTab active={section === 'Examinations'} visited={isSectionVisited('Examinations')}>
          <AdminExaminationsView query={query} refresh={dataRefresh} />
        </KeepAliveTab>
      )}
      <KeepAliveTab active={section === 'Gate passes'} visited={isSectionVisited('Gate passes')}>
        <GatePassesView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Notifications'} visited={isSectionVisited('Notifications')}>
        <AdminNotificationsView csrf={csrf} refresh={dataRefresh} onChanged={afterChange} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Communication'} visited={isSectionVisited('Communication')}>
        <EmbeddedCommDesk mode="admin" title="Institutional Communication Desk" />
      </KeepAliveTab>
      {canUseAdminPortal && (
        <KeepAliveTab active={section === 'Reports'} visited={isSectionVisited('Reports')}>
          <AdminReportsView csrf={csrf} refresh={dataRefresh} />
        </KeepAliveTab>
      )}
      {section !== 'Dashboard' &&
        section !== 'Departments' &&
        section !== 'Users & Roles' &&
        section !== 'Students' &&
        section !== 'Faculty' &&
        (section !== 'Faculty requests' || !canUseAdminPortal) &&
        section !== 'Audit logs' &&
        section !== 'System health' &&
        (section !== 'Data Control' || !isItCellAdmin) &&
        (section !== 'Finance overview' || !isItCellAdmin) &&
        section !== 'Active sessions' &&
        section !== 'Error logs' &&
        section !== 'Escalations' &&
        section !== 'Recovery vault' &&
        section !== 'Website content' &&
        section !== 'System settings' &&
        (section !== 'Academics' || !canUseAdminPortal) &&
        section !== 'Timetable' &&
        section !== 'Attendance' &&
        (section !== 'Examinations' || !canUseAdminPortal) &&
        section !== 'Gate passes' &&
        section !== 'Notifications' &&
        section !== 'Communication' &&
        (section !== 'Reports' || !canUseAdminPortal) && <IntegrationView section={section} />}
    </PortalShell>
  );
}

type StudentProfileStatus = 'active' | 'inactive' | 'graduated';

type StudentDetailsForm = {
  rollNumber: string;
  programId: string;
  program: string;
  semester: string;
  academicYear: string;
  admissionBatch: string;
  mentorName: string;
  phone: string;
  alternateEmail: string;
  guardianContactName: string;
  guardianPhone: string;
  currentAddress: string;
  status: StudentProfileStatus;
};

type DeptAcademicOptions = {
  programs: Array<{ _id: string; code: string; name: string }>;
  classes: Array<{ classId: string; semester: number; programName: string; mentors: Array<{ displayName: string }> }>;
  courses: Array<{ _id: string; courseCode: string; title: string; classId: string; semester: number; programId: string | null }>;
};

type StudentProfileModalState = StudentDetailsForm & {
  exists: boolean;
  studentId: string;
  loginId: string;
  fullName: string;
  departmentId: string;
  classId: string;
  collegeEmail: string;
  avatarUrl: string;
};

/**
 * Purpose: Create default academic year and batch values for student onboarding forms.
 * Inputs: None.
 * Outputs: Empty/default StudentDetailsForm state object.
 * Side Effects: None.
 */
function createEmptyStudentDetails(): StudentDetailsForm {
  const now = new Date();
  const startYear = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  const academicYear = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  const admissionBatch = `${startYear}-${startYear + 4}`;
  return {
    rollNumber: '',
    programId: '',
    program: 'B.Tech',
    semester: '1',
    academicYear,
    admissionBatch,
    mentorName: '',
    phone: '',
    alternateEmail: '',
    guardianContactName: '',
    guardianPhone: '',
    currentAddress: '',
    status: 'active',
  };
}

/**
 * Purpose: Render reusable academic, personal, and guardian detail inputs shared by student creation and profile editing modals,
 * with live DB-driven Program dropdown and auto-enroll Course preview when department options are loaded.
 * Inputs: Current StudentDetailsForm values, state updater callback, optional classId, optional DeptAcademicOptions, and includeStatus flag.
 * Outputs: React fragment containing FormField controls inside a form-grid.
 * Side Effects: Invokes onChange when any input changes.
 */
function StudentDetailFields({
  values,
  onChange,
  includeStatus = false,
  classId = '',
  deptOptions = null,
}: {
  values: StudentDetailsForm;
  onChange: (next: StudentDetailsForm) => void;
  includeStatus?: boolean;
  classId?: string;
  deptOptions?: DeptAcademicOptions | null;
}) {
  const livePrograms = deptOptions?.programs ?? [];
  const normClass = classId.trim().toUpperCase();
  const semNum = Number(values.semester) || 1;
  const matchedCourses = useMemo(() => {
    if (!deptOptions || !normClass) return [];
    const exact = deptOptions.courses.filter(
      (c) => c.classId.toUpperCase() === normClass && c.semester === semNum,
    );
    return exact.length > 0 ? exact : [];
  }, [deptOptions, normClass, semNum]);

  return (
    <>
      <FormField label="Roll number">
        <input
          className="input"
          value={values.rollNumber}
          onChange={(e) => onChange({ ...values, rollNumber: e.target.value })}
          placeholder="Defaults to Student ID if blank"
          maxLength={60}
        />
      </FormField>
      <FormField label="Program / Course">
        {livePrograms.length > 0 ? (
          <select
            className="input"
            value={values.programId || livePrograms.find((p) => p.name.toLowerCase() === values.program.trim().toLowerCase() || p.code.toLowerCase() === values.program.trim().toLowerCase())?._id || ''}
            onChange={(e) => {
              const selected = livePrograms.find((p) => p._id === e.target.value);
              onChange({
                ...values,
                programId: selected ? selected._id : '',
                program: selected ? selected.name : values.program,
              });
            }}
          >
            <option value="">Select program…</option>
            {livePrograms.map((p) => (
              <option key={p._id} value={p._id}>{p.code} — {p.name}</option>
            ))}
          </select>
        ) : (
          <input
            className="input"
            list="student-program-options"
            value={values.program}
            onChange={(e) => onChange({ ...values, programId: '', program: e.target.value })}
            maxLength={80}
            placeholder="B.Tech, BCA, BBA…"
          />
        )}
      </FormField>
      {deptOptions && normClass && (
        <div className="field field-full" style={{ padding: '8px 10px', borderRadius: 'var(--radius-xs)', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)' }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)', marginBottom: matchedCourses.length > 0 ? 6 : 2 }}>
            {matchedCourses.length > 0
              ? `Auto-enrolls in ${matchedCourses.length} course(s) for ${normClass} (Sem ${semNum})`
              : `No active courses found for ${normClass} (Sem ${semNum}) yet`}
          </div>
          {matchedCourses.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {matchedCourses.map((c) => (
                <span
                  key={c._id}
                  style={{
                    fontSize: 11.5,
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-pill)',
                    border: '1px solid var(--border-grid)',
                    background: 'var(--bg-surface)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <strong className="tabular-nums" style={{ color: 'var(--accent-red)' }}>{c.courseCode}</strong> · {c.title}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <FormField label="Semester">
        <input
          className="input"
          type="number"
          min={1}
          max={12}
          value={values.semester}
          onChange={(e) => onChange({ ...values, semester: e.target.value })}
        />
      </FormField>
      <FormField label="Academic year">
        <input
          className="input"
          value={values.academicYear}
          onChange={(e) => onChange({ ...values, academicYear: e.target.value })}
          placeholder="2026-27"
          maxLength={32}
        />
      </FormField>
      <FormField label="Admission batch">
        <input
          className="input"
          value={values.admissionBatch}
          onChange={(e) => onChange({ ...values, admissionBatch: e.target.value })}
          placeholder="2026-2030"
          maxLength={32}
        />
      </FormField>
      <FormField label="Class mentor name">
        <input
          className="input"
          value={values.mentorName}
          onChange={(e) => onChange({ ...values, mentorName: e.target.value })}
          maxLength={120}
        />
      </FormField>
      <FormField label="Student phone">
        <input
          className="input"
          value={values.phone}
          onChange={(e) => onChange({ ...values, phone: e.target.value })}
          maxLength={30}
        />
      </FormField>
      <FormField label="Alternate email">
        <input
          className="input"
          type="email"
          value={values.alternateEmail}
          onChange={(e) => onChange({ ...values, alternateEmail: e.target.value })}
          maxLength={254}
        />
      </FormField>
      <FormField label="Guardian name">
        <input
          className="input"
          value={values.guardianContactName}
          onChange={(e) => onChange({ ...values, guardianContactName: e.target.value })}
          maxLength={120}
        />
      </FormField>
      <FormField label="Guardian phone">
        <input
          className="input"
          value={values.guardianPhone}
          onChange={(e) => onChange({ ...values, guardianPhone: e.target.value })}
          maxLength={30}
        />
      </FormField>
      {includeStatus && (
        <FormField label="Enrollment status">
          <select
            className="input"
            value={values.status}
            onChange={(e) => onChange({ ...values, status: e.target.value as StudentProfileStatus })}
          >
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="graduated">Graduated</option>
          </select>
        </FormField>
      )}
      <div className="field field-full">
        <label>Current address</label>
        <input
          className="input"
          value={values.currentAddress}
          onChange={(e) => onChange({ ...values, currentAddress: e.target.value })}
          maxLength={300}
        />
      </div>
      <datalist id="student-program-options">
        <option value="B.Tech" />
        <option value="BCA" />
        <option value="BBA" />
        <option value="B.Com" />
        <option value="B.Sc" />
        <option value="B.A" />
        <option value="MCA" />
        <option value="MBA" />
      </datalist>
    </>
  );
}

/**
 * Purpose: Compute the creatable account roles shown in the Create Account modal for the active management tab.
 * Inputs: allowedRoles list, active Section, mayCreateStudents flag, and isItCellAdmin flag.
 * Outputs: Filtered array of assignable role strings (excluding IT_CELL_ADMIN, PARENT, and STUDENT on Faculty tab).
 * Side Effects: None.
 */
function creatableRolesForSection(
  allowedRoles: readonly string[],
  section: Section,
  mayCreateStudents: boolean,
  isItCellAdmin: boolean,
): string[] {
  return allowedRoles.filter((roleOption) => {
    if (roleOption === 'IT_CELL_ADMIN' || roleOption === 'PARENT') return false;
    if (roleOption === 'STUDENT') {
      if (section === 'Faculty') return false;
      return mayCreateStudents || isItCellAdmin;
    }
    return true;
  });
}

/**
 * Purpose: Provision, search, filter, deactivate, and reset passwords for scoped institutional user accounts.
 * Inputs: CSRF token, search query, refresh counter, active section, current user, and onChanged callback.
 * Outputs: Users directory JSX element.
 * Side Effects: Calls /api/admin/users and /api/admin/departments endpoints.
 */
function Users({
  csrf,
  query,
  refresh,
  section,
  user,
  onChanged,
  portalSwitcher,
}: {
  csrf: string;
  query: string;
  refresh: number;
  section: Section;
  user: CurrentUser;
  onChanged: (message: string) => void;
  portalSwitcher?: PortalSwitchOption[];
}) {
  const requestSequence = useRef(0);
  const [items, setItems] = useState<UserRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | UserCategoryKey>('all');
  const [collapsedCategories, setCollapsedCategories] = useState<Partial<Record<UserCategoryKey, boolean>>>({});
  const [modal, setModal] = useState(false);
  const [modalError, setModalError] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [newRole, setNewRole] = useState('FACULTY');
  const [departmentId, setDepartmentId] = useState('');
  const [classId, setClassId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [staffDetails, setStaffDetails] = useState<StaffDetailFormValues>(EMPTY_STAFF_DETAILS);
  const [studentDetails, setStudentDetails] = useState<StudentDetailsForm>(() => createEmptyStudentDetails());
  const [departments, setDepartments] = useState<Department[]>([]);
  const deptOptionsCacheRef = useRef<Map<string, DeptAcademicOptions>>(new Map());
  const [createDeptOptions, setCreateDeptOptions] = useState<DeptAcademicOptions | null>(null);
  const [profileDeptOptions, setProfileDeptOptions] = useState<DeptAcademicOptions | null>(null);
  const [useCustomClassId, setUseCustomClassId] = useState(false);
  const [credentials, setCredentials] = useState<{
    loginId: string;
    initialPassword: string;
    dispatch?: Array<{ channel: string; status: string; detail?: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedField, setCopiedField] = useState<'' | 'id' | 'password'>('');
  const [profileModal, setProfileModal] = useState<StudentProfileModalState | null>(null);
  const [staffModal, setStaffModal] = useState<{ id: string; loginId: string; displayName: string; email: string; avatarUrl: string; details: StaffDetailFormValues } | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [purgeBusyId, setPurgeBusyId] = useState<string | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const canShowTestPurge = useCallback(
    (target: UserRecord) => {
      if (!user.allowTestHardDelete) return false;
      if (!user.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN')) return false;
      const loginUpper = target.loginId.trim().toUpperCase();
      if (loginUpper === 'ADMIN01') return false;
      return target._id !== user.id;
    },
    [user],
  );

  /**
   * Purpose: Execute env-gated single-user cascade delete for a testing account after inline 2-tap confirmation.
   * Inputs: Target UserRecord.
   * Outputs: Promise<void>.
   * Side Effects: Sends DELETE /api/admin/users/:userId/test-purge, flashes toast, clears confirm state, and reloads directory.
   */
  async function purgeTestUser(target: UserRecord) {
    setPurgeBusyId(target._id);
    setError('');
    try {
      const result = await request<{ deleted: boolean; loginId: string; displayName: string }>(
        `/admin/users/${target._id}/test-purge`,
        csrf,
        { method: 'DELETE' },
      );
      setConfirmPurgeId(null);
      await load();
      onChanged(`Deleted ${result.displayName} (${result.loginId}) and linked records.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to purge test user.');
    } finally {
      setPurgeBusyId(null);
    }
  }

  const load = useCallback(async () => {
    const requestId = ++requestSequence.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: section === 'Users & Roles' ? '100' : '25', page: String(page) });
      if (query.trim()) params.set('q', query.trim());
      if (role) params.set('role', role);
      if (status) params.set('status', status);
      if (section === 'Students') params.set('role', 'STUDENT');
      if (section === 'Faculty') params.set('role', 'FACULTY');
      const result = await request<{ items: UserRecord[]; total: number; pages: number }>(`/admin/users?${params}`, csrf);
      if (requestId !== requestSequence.current) return;
      setItems(result.items);
      setTotal(result.total);
      setPages(result.pages);
      setError('');
    } catch (cause) {
      if (requestId === requestSequence.current) setError(cause instanceof Error ? cause.message : 'Unable to load users.');
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [csrf, role, status, section, query, page]);

  useEffect(() => {
    void load();
    request<{ items: Department[] }>('/admin/departments?limit=100', csrf)
      .then((result) => setDepartments(result.items))
      .catch(() => undefined);
  }, [load, refresh, csrf]);

  /**
   * Purpose: Fetch and cache live department Programs, Classes, Mentors, and Courses for cascading student form auto-fill.
   * Inputs: Target department ObjectId string.
   * Outputs: Promise resolving to DeptAcademicOptions or null when unavailable.
   * Side Effects: Calls GET /api/admin/departments/:id/overview once per department and stores in deptOptionsCacheRef.
   */
  const fetchDeptAcademicOptions = useCallback(
    async (deptId: string): Promise<DeptAcademicOptions | null> => {
      if (!deptId) return null;
      const cached = deptOptionsCacheRef.current.get(deptId);
      if (cached) return cached;
      try {
        const res = await request<DeptAcademicOptions>(`/admin/departments/${encodeURIComponent(deptId)}/overview`, csrf);
        const normalized: DeptAcademicOptions = {
          programs: Array.isArray(res.programs) ? res.programs : [],
          classes: Array.isArray(res.classes) ? res.classes : [],
          courses: Array.isArray(res.courses) ? res.courses : [],
        };
        deptOptionsCacheRef.current.set(deptId, normalized);
        return normalized;
      } catch {
        return null;
      }
    },
    [csrf],
  );

  useEffect(() => {
    if (!modal || !departmentId) {
      setCreateDeptOptions(null);
      return;
    }
    let active = true;
    void fetchDeptAcademicOptions(departmentId).then((opts) => {
      if (active) setCreateDeptOptions(opts);
    });
    return () => { active = false; };
  }, [modal, departmentId, fetchDeptAcademicOptions]);

  useEffect(() => {
    const activeDeptId = profileModal?.departmentId ?? '';
    if (!profileModal || !activeDeptId) {
      setProfileDeptOptions(null);
      return;
    }
    let active = true;
    void fetchDeptAcademicOptions(activeDeptId).then((opts) => {
      if (active) setProfileDeptOptions(opts);
    });
    return () => { active = false; };
  }, [profileModal, fetchDeptAcademicOptions]);

  useEffect(() => {
    setPage(1);
    setRole('');
    setSelectedCategory('all');
    setCollapsedCategories({});
    setNewRole(section === 'Students' ? 'STUDENT' : 'FACULTY');
  }, [section]);

  useEffect(() => {
    setPage(1);
    setSelectedCategory('all');
  }, [query, role, status]);

  const lockedRole = section === 'Students' ? 'STUDENT' : null;
  const effectiveRole = lockedRole ?? newRole;

  /**
   * Purpose: Reset account creation form fields and open the modal with role scoped to the active directory tab.
   * Inputs: None.
   * Outputs: None.
   * Side Effects: Clears previous form inputs, sets default role for the active tab, and opens the modal.
   */
  function openCreateModal() {
    setModalError('');
    setDisplayName('');
    setEmail('');
    setDepartmentId('');
    setClassId('');
    setStudentId('');
    setAvatarUrl('');
    setStaffDetails(EMPTY_STAFF_DETAILS);
    setStudentDetails(createEmptyStudentDetails());
    setUseCustomClassId(false);
    setNewRole(lockedRole ?? 'FACULTY');
    setModal(true);
  }

  const roleFilter = section === 'Students' ? 'STUDENT' : section === 'Faculty' ? 'FACULTY' : role;
  const visible = useMemo(
    () => items.filter((item) => !roleFilter || item.assignments.some((assignment) => assignment.role === roleFilter)),
    [items, roleFilter],
  );
  const groupedCategories = useMemo(
    () => (section === 'Users & Roles' ? groupUsersByCategory(visible) : []),
    [section, visible],
  );
  const displayedCategories = useMemo(
    () => (selectedCategory === 'all' ? groupedCategories : groupedCategories.filter((group) => group.key === selectedCategory)),
    [groupedCategories, selectedCategory],
  );
  const displayedCount = useMemo(
    () => (section === 'Users & Roles' ? displayedCategories.reduce((sum, group) => sum + group.items.length, 0) : visible.length),
    [section, displayedCategories, visible.length],
  );

  /**
   * Purpose: Toggle collapse/expand state for a user category header in the Users & Roles directory.
   * Inputs: Category key to toggle.
   * Outputs: None.
   * Side Effects: Updates collapsedCategories local UI state.
   */
  function toggleCategoryGroup(categoryKey: UserCategoryKey) {
    setCollapsedCategories((prev) => ({ ...prev, [categoryKey]: !prev[categoryKey] }));
  }

  /**
   * Purpose: Render a single user account table row with shared actions for both flat and categorized views.
   * Inputs: UserRecord item.
   * Outputs: Table row JSX element.
   * Side Effects: Dispatches profile, reset, status toggle, or purge actions on button clicks.
   */
  function renderUserRow(item: UserRecord) {
    return (
      <tr key={item._id}>
        <td>
          <div className="person-cell">
            <span className="mini-avatar" aria-hidden="true">{initials(item.displayName)}</span>
            <div>
              <div className="primary-text" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span
                  title={item.isOnline ? 'Live Online' : 'Offline'}
                  aria-label={item.isOnline ? 'Online' : 'Offline'}
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    display: 'inline-block',
                    flexShrink: 0,
                    backgroundColor: item.isOnline ? '#16A34A' : '#DC2626',
                  }}
                />
                <span>{item.displayName}</span>
              </div>
              <div className="secondary-text">
                {item.studentId
                  ? (item.email ? `${item.studentId} · ${item.email}` : `Student ID ${item.studentId}`)
                  : item.email || 'No email'}
              </div>
            </div>
          </div>
        </td>
        <td className="tabular-nums">{item.loginId}</td>
        <td>{item.assignments.map((entry) => entry.role.replaceAll('_', ' ')).join(', ')}</td>
        <td>
          {item.assignments
            .map((entry) =>
              entry.classId
                ? `Class ${entry.classId}`
                : entry.departmentId
                  ? departments.find((dept) => dept._id === entry.departmentId)?.name ?? 'Department'
                  : 'College',
            )
            .join(', ')}
        </td>
        <td><StatusBadge status={item.status} /></td>
        <td>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {item.studentId ? (
              <button
                type="button"
                className="table-action"
                title="View or edit student details"
                disabled={profileLoading}
                onClick={() => void openStudentProfile(item)}
              >
                <SwissIcon name="student" size={13} />
                Details
              </button>
            ) : (
              <button
                type="button"
                className="table-action"
                title="View or edit role details and photo"
                disabled={profileLoading}
                onClick={() => {
                  setProfileLoading(true);
                  void request<{
                    _id: string;
                    loginId: string;
                    displayName: string;
                    email: string;
                    avatarUrl: string;
                    staffDetails: Partial<StaffDetailFormValues> & { experienceYears?: number };
                  }>(`/admin/users/${item._id}/details`, csrf)
                    .then((res) => {
                      setStaffModal({
                        id: res._id,
                        loginId: res.loginId,
                        displayName: res.displayName,
                        email: res.email ?? '',
                        avatarUrl: res.avatarUrl ?? '',
                        details: {
                          employeeCode: res.staffDetails?.employeeCode ?? '',
                          designation: res.staffDetails?.designation ?? '',
                          qualification: res.staffDetails?.qualification ?? '',
                          specialization: res.staffDetails?.specialization ?? '',
                          experienceYears: res.staffDetails?.experienceYears ? String(res.staffDetails.experienceYears) : '',
                          joiningDate: res.staffDetails?.joiningDate ?? '',
                          phone: res.staffDetails?.phone ?? '',
                          alternateEmail: res.staffDetails?.alternateEmail ?? '',
                          currentAddress: res.staffDetails?.currentAddress ?? '',
                        },
                      });
                    })
                    .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load details.'))
                    .finally(() => setProfileLoading(false));
                }}
              >
                <SwissIcon name="users" size={13} />
                Details
              </button>
            )}
            <button
              type="button"
              className="table-action"
              title="Reset password"
              disabled={rowBusyId === item._id}
              onClick={() => void reset(item)}
            >
              <SwissIcon name="refresh" size={13} />
              {rowBusyId === item._id ? 'Working…' : 'Reset'}
            </button>
            <button
              type="button"
              className="table-action"
              title={item.status === 'active' ? 'Deactivate' : 'Activate'}
              disabled={rowBusyId === item._id}
              onClick={() => void toggle(item)}
            >
              <SwissIcon name="power" size={13} />
              {item.status === 'active' ? 'Deactivate' : 'Activate'}
            </button>
            {canShowTestPurge(item) && (
              confirmPurgeId === item._id ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent-red)' }}>
                    Confirm Purge {item.loginId}?
                  </span>
                  <button
                    type="button"
                    className="table-action"
                    style={{ color: '#fff', background: 'var(--accent-red)', borderColor: 'var(--accent-red)' }}
                    disabled={purgeBusyId === item._id}
                    onClick={() => void purgeTestUser(item)}
                  >
                    {purgeBusyId === item._id ? 'Purging…' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    className="table-action"
                    disabled={purgeBusyId === item._id}
                    onClick={() => setConfirmPurgeId(null)}
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="table-action"
                  style={{ color: 'var(--accent-red)', borderColor: 'rgba(178, 58, 58, 0.35)' }}
                  title="Permanently delete this account and linked records"
                  onClick={() => setConfirmPurgeId(item._id)}
                >
                  Delete User
                </button>
              )
            )}
          </div>
        </td>
      </tr>
    );
  }

  /**
   * Purpose: Submit account creation (including structured StudentProfile onboarding fields for STUDENT role).
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Sends POST /admin/users, reveals one-time credentials modal, and reloads account directory.
   */
  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setModalError('');
    try {
      const payload: Record<string, unknown> = {
        displayName,
        email: email || undefined,
        role: effectiveRole,
        departmentId: departmentId || undefined,
        classId: classId || undefined,
        studentId: studentId || undefined,
        avatarUrl,
      };
      if (effectiveRole === 'STUDENT') {
        payload.studentDetails = {
          rollNumber: studentDetails.rollNumber.trim() || undefined,
          programId: studentDetails.programId || undefined,
          program: studentDetails.program.trim() || undefined,
          semester: studentDetails.semester ? Number(studentDetails.semester) : undefined,
          academicYear: studentDetails.academicYear.trim() || undefined,
          admissionBatch: studentDetails.admissionBatch.trim() || undefined,
          avatarUrl,
          mentorName: studentDetails.mentorName.trim() || undefined,
          phone: studentDetails.phone.trim() || undefined,
          alternateEmail: studentDetails.alternateEmail.trim() || undefined,
          guardianContactName: studentDetails.guardianContactName.trim() || undefined,
          guardianPhone: studentDetails.guardianPhone.trim() || undefined,
          currentAddress: studentDetails.currentAddress.trim() || undefined,
        };
      } else {
        payload.staffDetails = {
          employeeCode: staffDetails.employeeCode.trim(),
          designation: staffDetails.designation.trim(),
          qualification: staffDetails.qualification.trim(),
          specialization: staffDetails.specialization.trim(),
          experienceYears: Number(staffDetails.experienceYears || 0),
          joiningDate: staffDetails.joiningDate,
          phone: staffDetails.phone.trim(),
          alternateEmail: staffDetails.alternateEmail.trim(),
          currentAddress: staffDetails.currentAddress.trim(),
        };
      }
      const result = await request<{
        loginId: string;
        initialPassword: string;
        dispatch?: Array<{ channel: string; status: string; detail?: string }>;
      }>('/admin/users', csrf, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      try {
        window.sessionStorage.setItem('campusos:last-login-id', result.loginId);
      } catch {
        // Ignore storage errors.
      }
      setCopiedField('');
      setCredentials(result);
      setModal(false);
      await load();
    } catch (cause) {
      setModalError(cause instanceof Error ? cause.message : 'Unable to create account.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Purpose: Load canonical StudentProfile (or account defaults) into the student detail editor modal.
   * Inputs: UserRecord belonging to a student account.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /admin/students/:studentId/profile and opens profileModal.
   */
  async function openStudentProfile(item: UserRecord) {
    if (!item.studentId) return;
    setProfileLoading(true);
    setProfileError('');
    setError('');
    try {
      const result = await request<{
        exists: boolean;
        studentId: string;
        loginId: string;
        fullName: string;
        rollNumber: string;
        departmentId: string;
        classId: string;
        programId?: string;
        program: string;
        avatarUrl?: string;
        semester: number;
        academicYear: string;
        admissionBatch: string;
        mentorName: string;
        collegeEmail: string;
        phone: string;
        alternateEmail: string;
        guardianContactName: string;
        guardianPhone: string;
        currentAddress: string;
        status: StudentProfileStatus;
      }>(`/admin/students/${encodeURIComponent(item.studentId)}/profile`, csrf);

      setProfileModal({
        exists: result.exists,
        studentId: result.studentId,
        loginId: result.loginId || item.loginId,
        fullName: result.fullName,
        rollNumber: result.rollNumber,
        departmentId: result.departmentId,
        classId: result.classId,
        programId: result.programId ?? '',
        program: result.program,
        avatarUrl: result.avatarUrl ?? item.avatarUrl ?? '',
        semester: String(result.semester || 1),
        academicYear: result.academicYear,
        admissionBatch: result.admissionBatch,
        mentorName: result.mentorName,
        collegeEmail: result.collegeEmail,
        phone: result.phone,
        alternateEmail: result.alternateEmail,
        guardianContactName: result.guardianContactName,
        guardianPhone: result.guardianPhone,
        currentAddress: result.currentAddress,
        status: result.status,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load student details.');
    } finally {
      setProfileLoading(false);
    }
  }

  /**
   * Purpose: Persist edits made to a student's canonical StudentProfile and sync linked account fields.
   * Inputs: React FormEvent from the Student Details modal.
   * Outputs: Promise<void>.
   * Side Effects: Calls PUT /admin/students/:studentId/profile, closes modal, reloads directory, and triggers status banner.
   */
  async function saveStudentProfile(event: FormEvent) {
    event.preventDefault();
    if (!profileModal) return;
    setProfileBusy(true);
    setProfileError('');
    try {
      await request(`/admin/students/${encodeURIComponent(profileModal.studentId)}/profile`, csrf, {
        method: 'PUT',
        body: JSON.stringify({
          fullName: profileModal.fullName,
          rollNumber: profileModal.rollNumber.trim() || profileModal.studentId,
          departmentId: profileModal.departmentId,
          classId: profileModal.classId,
          programId: profileModal.programId || undefined,
          program: profileModal.program.trim() || 'B.Tech',
          avatarUrl: profileModal.avatarUrl,
          semester: Number(profileModal.semester) || 1,
          academicYear: profileModal.academicYear.trim(),
          admissionBatch: profileModal.admissionBatch.trim(),
          mentorName: profileModal.mentorName.trim(),
          collegeEmail: profileModal.collegeEmail.trim(),
          phone: profileModal.phone.trim(),
          alternateEmail: profileModal.alternateEmail.trim(),
          guardianContactName: profileModal.guardianContactName.trim(),
          guardianPhone: profileModal.guardianPhone.trim(),
          currentAddress: profileModal.currentAddress.trim(),
          status: profileModal.status,
        }),
      });
      setProfileModal(null);
      await load();
      onChanged('Student profile saved.');
    } catch (cause) {
      setProfileError(cause instanceof Error ? cause.message : 'Unable to save student details.');
    } finally {
      setProfileBusy(false);
    }
  }

  async function toggle(item: UserRecord) {
    if (rowBusyId) return;
    setRowBusyId(item._id);
    try {
      await request(`/admin/users/${item._id}/status`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ status: item.status === 'active' ? 'inactive' : 'active' }),
      });
      await load();
      onChanged('Account status updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update account.');
    } finally {
      setRowBusyId(null);
    }
  }

  async function reset(item: UserRecord) {
    if (rowBusyId) return;
    if (!window.confirm(`Generate a one-time temporary password for ${item.displayName}?`)) return;
    setRowBusyId(item._id);
    try {
      const result = await request<{
        loginId: string;
        initialPassword: string;
        dispatch?: Array<{ channel: string; status: string; detail?: string }>;
      }>(`/admin/users/${item._id}/reset-password`, csrf, {
        method: 'POST',
        body: '{}',
      });
      try {
        window.sessionStorage.setItem('campusos:last-login-id', result.loginId);
      } catch {
        // Ignore storage errors.
      }
      setCopiedField('');
      setCredentials(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reset password.');
    } finally {
      setRowBusyId(null);
    }
  }

  // Single unified FACULTY role for all teachers; class/subject charge is assigned by HOD.
  const allowedRoles = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'EXAM_ADMIN', 'FACULTY', 'STUDENT', 'PARENT', 'STAFF'];
  const assignments = user.assignments;
  const mayCreateStudents = assignments.some((entry) => entry.role === 'CLASS_MENTOR');

  return (
    <>
      <PageHeader
        eyebrow="IDENTITY & GOVERNANCE"
        title={section}
        subtitle={
          section === 'Users & Roles'
            ? 'Manage college accounts, authorized roles, and access status.'
            : section === 'Students'
              ? 'Student accounts linked to canonical Student Portal records.'
              : 'Faculty accounts and department assignments.'
        }
        actions={
          <>
            {(() => {
              const parentOption = portalSwitcher?.find((opt) => opt.id === 'parent');
              return parentOption ? (
                <button type="button" className="btn" onClick={parentOption.onClick}>
                  Guardian links
                  <SwissIcon name="arrowRight" size={13} />
                </button>
              ) : null;
            })()}
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <SwissIcon name="plus" size={14} />
              {section === 'Students' ? 'Create student' : section === 'Faculty' ? 'Create faculty' : 'Create account'}
            </button>
          </>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      {section === 'Students' && (
        <InlineNotice>
          Student accounts provision and sync with canonical Student Portal profiles. Use Create student or Details on any row to add academic, contact, and guardian information.
        </InlineNotice>
      )}

      <SectionBlock title="Account directory" caption="Role & scope enforced server-side" flushBody>
        <FilterToolbar
          left={
            <>
              {section === 'Users & Roles' && (
                <select className="input select-input" value={role} onChange={(e) => setRole(e.target.value)} aria-label="Filter by role">
                  <option value="">All roles</option>
                  {allowedRoles.map((item) => (
                    <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>
                  ))}
                </select>
              )}
              <select className="input select-input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </>
          }
          right={<span className="secondary-text tabular-nums">{displayedCount} account(s)</span>}
        />

        {section === 'Users & Roles' && !loading && groupedCategories.length > 0 && (
          <div className="user-category-strip" role="tablist" aria-label="Account categories">
            <button
              type="button"
              role="tab"
              aria-selected={selectedCategory === 'all'}
              className={`user-category-pill${selectedCategory === 'all' ? ' is-active' : ''}`}
              onClick={() => setSelectedCategory('all')}
            >
              <span>All</span>
              <span className="user-category-pill-count tabular-nums">{visible.length}</span>
            </button>
            {groupedCategories.map((group) => (
              <button
                key={group.key}
                type="button"
                role="tab"
                aria-selected={selectedCategory === group.key}
                className={`user-category-pill${selectedCategory === group.key ? ' is-active' : ''}`}
                onClick={() => setSelectedCategory(group.key)}
              >
                <span>{group.label}</span>
                <span className="user-category-pill-count tabular-nums">{group.items.length}</span>
              </button>
            ))}
          </div>
        )}

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Login ID</th>
                <th>Role</th>
                <th>Scope</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {section === 'Users & Roles'
                ? displayedCategories.map((group) => {
                  const isCollapsed = Boolean(collapsedCategories[group.key]);
                  return (
                    <Fragment key={group.key}>
                      <tr className="user-group-row">
                        <td colSpan={6}>
                          <button
                            type="button"
                            className="user-group-toggle"
                            aria-expanded={!isCollapsed}
                            onClick={() => toggleCategoryGroup(group.key)}
                          >
                            <svg
                              className={`user-group-chevron${isCollapsed ? '' : ' is-open'}`}
                              width={14}
                              height={14}
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth={1.8}
                              strokeLinecap="square"
                              strokeLinejoin="miter"
                              aria-hidden="true"
                            >
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                            <span className="user-group-label">{group.label}</span>
                            <span className="user-group-count tabular-nums">
                              {group.items.length} {group.items.length === 1 ? 'account' : 'accounts'}
                            </span>
                            <span className="user-group-hint">{group.hint}</span>
                          </button>
                        </td>
                      </tr>
                      {!isCollapsed && group.items.map((item) => renderUserRow(item))}
                    </Fragment>
                  );
                })
                : visible.map((item) => renderUserRow(item))}
            </tbody>
          </table>
          {loading && <EmptyState message="Loading accounts…" />}
          {!loading && !displayedCount && <EmptyState message="No accounts found for these filters." />}
        </div>

        <PaginationBar
          summary={
            section === 'Users & Roles' && total > displayedCount && selectedCategory === 'all'
              ? `Showing ${displayedCount} of ${total} accounts (grouped by category on this page)`
              : `Showing ${displayedCount} of ${total} accounts`
          }
          page={page}
          pages={pages}
          loading={loading}
          onPageChange={setPage}
        />
      </SectionBlock>

      {section === 'Faculty' && user.assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD'].includes(entry.role)) && (
        <FacultyReplacementDesk
          csrf={csrf}
          canApprove={user.assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL'].includes(entry.role))}
          onAccountCreated={() => void load()}
        />
      )}

      {modal && (
        <DialogModal
          title={section === 'Students' ? 'Create student account' : section === 'Faculty' ? 'Create faculty account' : 'Create account'}
          onClose={() => setModal(false)}
        >
          <form onSubmit={create}>
            {modalError && <InlineNotice tone="warning">{modalError}</InlineNotice>}
            <div className="form-grid">
              <PhotoPickerField value={avatarUrl} onChange={setAvatarUrl} label={effectiveRole === 'STUDENT' ? 'Student photo' : 'Profile photo'} />
              <FormField label="Full name">
                <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={120} autoComplete="name" />
              </FormField>
              <FormField label="Email (optional)">
                <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="email" />
              </FormField>
              <FormField label="Role">
                {lockedRole ? (
                  <input className="input" readOnly value={lockedRole} aria-label="Role" />
                ) : (
                  <select className="input" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                    {creatableRolesForSection(
                      allowedRoles,
                      section,
                      mayCreateStudents,
                      assignments.some((entry) => entry.role === 'IT_CELL_ADMIN'),
                    ).map((roleOption) => (
                      <option key={roleOption} value={roleOption}>{roleOption.replaceAll('_', ' ')}</option>
                    ))}
                  </select>
                )}
              </FormField>
              <FormField label="Department">
                <select
                  className="input"
                  value={departmentId}
                  onChange={(e) => {
                    setDepartmentId(e.target.value);
                    setClassId('');
                    setUseCustomClassId(false);
                    setStudentDetails((prev) => ({ ...prev, programId: '', mentorName: '' }));
                  }}
                  required={effectiveRole === 'STUDENT' || effectiveRole === 'DEAN' || effectiveRole === 'HOD'}
                >
                  <option value="">{effectiveRole === 'STUDENT' || effectiveRole === 'DEAN' || effectiveRole === 'HOD' ? 'Select department' : 'College-wide / not set'}</option>
                  {departments.map((dept) => (
                    <option key={dept._id} value={dept._id}>{dept.name}</option>
                  ))}
                </select>
              </FormField>
              {effectiveRole === 'STUDENT' && (
                <div className="field field-full" style={{ padding: '8px 10px', borderRadius: 'var(--radius-xs)', border: '1px solid var(--border-grid)', background: 'var(--bg-paper)', fontSize: 12, color: 'var(--ink-secondary)' }}>
                  System automatically generates <strong>one unified username ID</strong> (e.g. <span className="tabular-nums">SAURABH101</span>) used as Login ID, Student ID, and default Roll No.
                </div>
              )}
              {(effectiveRole === 'CLASS_MENTOR' || effectiveRole === 'STUDENT') && (
                <FormField label="Assigned class ID">
                  {createDeptOptions && createDeptOptions.classes.length > 0 && !useCustomClassId ? (
                    <select
                      className="input"
                      value={classId}
                      required
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        if (nextVal === '__CUSTOM__') {
                          setUseCustomClassId(true);
                          setClassId('');
                          return;
                        }
                        setClassId(nextVal);
                        const matched = createDeptOptions.classes.find((c) => c.classId === nextVal);
                        if (matched && effectiveRole === 'STUDENT') {
                          const matchedProg = createDeptOptions.programs.find(
                            (p) => p.name.toLowerCase() === matched.programName.toLowerCase() || p.code.toLowerCase() === matched.programName.toLowerCase(),
                          );
                          setStudentDetails((prev) => ({
                            ...prev,
                            semester: String(matched.semester || prev.semester),
                            mentorName: matched.mentors?.[0]?.displayName || prev.mentorName,
                            programId: matchedProg?._id || prev.programId,
                            program: matchedProg?.name || matched.programName || prev.program,
                          }));
                        }
                      }}
                    >
                      <option value="">Select class…</option>
                      {createDeptOptions.classes.map((cls) => (
                        <option key={cls.classId} value={cls.classId}>
                          {cls.classId} · Sem {cls.semester}{cls.programName ? ` · ${cls.programName}` : ''}
                        </option>
                      ))}
                      <option value="__CUSTOM__">+ Enter custom class ID…</option>
                    </select>
                  ) : (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="input" value={classId} onChange={(e) => setClassId(e.target.value)} required maxLength={80} placeholder="e.g. BCA-SEM-1" />
                      {createDeptOptions && createDeptOptions.classes.length > 0 && (
                        <button type="button" className="btn btn-sm" onClick={() => setUseCustomClassId(false)}>List</button>
                      )}
                    </div>
                  )}
                </FormField>
              )}
              {effectiveRole === 'STUDENT' ? (
                <>
                  <div className="modal-section-label">Academic & personal details</div>
                  <StudentDetailFields
                    values={studentDetails}
                    onChange={setStudentDetails}
                    classId={classId}
                    deptOptions={createDeptOptions}
                  />
                </>
              ) : (
                <>
                  <div className="modal-section-label">Role, designation & contact details</div>
                  <StaffDetailFields values={staffDetails} onChange={setStaffDetails} />
                </>
              )}
            </div>
            <div className="helper">
              The system generates one readable username Login ID (e.g. SAURABH101) and a 10-character temporary password. All new or reset accounts must change the temporary password at first sign in.
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setModal(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
            </div>
          </form>
        </DialogModal>
      )}

      {profileModal && (
        <DialogModal
          title={`Student details · ${profileModal.studentId}`}
          onClose={() => setProfileModal(null)}
        >
          <form onSubmit={saveStudentProfile}>
            {profileError && <InlineNotice tone="warning">{profileError}</InlineNotice>}
            {!profileModal.exists && (
              <InlineNotice>
                This student login account does not have a Student Portal profile yet. Fill and save these details to provision it.
              </InlineNotice>
            )}
            <div className="form-grid" style={{ marginTop: 10 }}>
              <PhotoPickerField value={profileModal.avatarUrl} onChange={(nextUrl) => setProfileModal({ ...profileModal, avatarUrl: nextUrl })} label="Student photo" />
              <FormField label="Student ID">
                <input className="input" readOnly value={profileModal.studentId} />
              </FormField>
              <FormField label="Login ID">
                {user.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN') &&
                profileModal.loginId &&
                profileModal.loginId.toUpperCase() !== 'ADMIN01' ? (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input tabular-nums"
                      value={profileModal.loginId}
                      onChange={(e) => setProfileModal({ ...profileModal, loginId: e.target.value.toUpperCase() })}
                      maxLength={40}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ flexShrink: 0, height: 'auto' }}
                      disabled={profileBusy}
                      onClick={async () => {
                        const targetRow = items.find((u) => u.studentId === profileModal.studentId);
                        if (!targetRow) return;
                        setProfileBusy(true);
                        setProfileError('');
                        try {
                          const res = await request<{ loginId: string }>(`/admin/users/${targetRow._id}/login-id`, csrf, {
                            method: 'PATCH',
                            body: JSON.stringify({ newLoginId: profileModal.loginId }),
                          });
                          setProfileModal({ ...profileModal, loginId: res.loginId });
                          await load();
                          onChanged(`Updated Login ID to ${res.loginId}.`);
                        } catch (err) {
                          setProfileError(err instanceof Error ? err.message : 'Unable to rename Login ID.');
                        } finally {
                          setProfileBusy(false);
                        }
                      }}
                    >
                      Save ID
                    </button>
                  </div>
                ) : (
                  <input className="input" readOnly value={profileModal.loginId || 'Not linked'} />
                )}
              </FormField>
              <FormField label="Full name">
                <input
                  className="input"
                  value={profileModal.fullName}
                  onChange={(e) => setProfileModal({ ...profileModal, fullName: e.target.value })}
                  required
                  maxLength={120}
                />
              </FormField>
              <FormField label="College email">
                <input
                  className="input"
                  type="email"
                  value={profileModal.collegeEmail}
                  onChange={(e) => setProfileModal({ ...profileModal, collegeEmail: e.target.value })}
                  maxLength={254}
                />
              </FormField>
              <FormField label="Department">
                <select
                  className="input"
                  value={profileModal.departmentId}
                  onChange={(e) => setProfileModal({ ...profileModal, departmentId: e.target.value })}
                  required
                >
                  <option value="">Select department</option>
                  {departments.map((dept) => (
                    <option key={dept._id} value={dept._id}>{dept.name}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Assigned class ID">
                {profileDeptOptions && profileDeptOptions.classes.length > 0 ? (
                  <input
                    className="input"
                    list="edit-student-class-options"
                    value={profileModal.classId}
                    onChange={(e) => {
                      const nextCls = e.target.value;
                      const matched = profileDeptOptions.classes.find((c) => c.classId.toUpperCase() === nextCls.trim().toUpperCase());
                      if (matched) {
                        const matchedProg = profileDeptOptions.programs.find(
                          (p) => p.name.toLowerCase() === matched.programName.toLowerCase() || p.code.toLowerCase() === matched.programName.toLowerCase(),
                        );
                        setProfileModal({
                          ...profileModal,
                          classId: matched.classId,
                          semester: String(matched.semester || profileModal.semester),
                          mentorName: matched.mentors?.[0]?.displayName || profileModal.mentorName,
                          programId: matchedProg?._id || profileModal.programId,
                          program: matchedProg?.name || matched.programName || profileModal.program,
                        });
                      } else {
                        setProfileModal({ ...profileModal, classId: nextCls });
                      }
                    }}
                    required
                    maxLength={80}
                  />
                ) : (
                  <input
                    className="input"
                    value={profileModal.classId}
                    onChange={(e) => setProfileModal({ ...profileModal, classId: e.target.value })}
                    required
                    maxLength={80}
                  />
                )}
                {profileDeptOptions && profileDeptOptions.classes.length > 0 && (
                  <datalist id="edit-student-class-options">
                    {profileDeptOptions.classes.map((cls) => (
                      <option key={cls.classId} value={cls.classId}>
                        Sem {cls.semester}{cls.programName ? ` · ${cls.programName}` : ''}
                      </option>
                    ))}
                  </datalist>
                )}
              </FormField>
              <div className="modal-section-label">Academic, personal & guardian record</div>
              <StudentDetailFields
                values={profileModal}
                includeStatus
                classId={profileModal.classId}
                deptOptions={profileDeptOptions}
                onChange={(next) => setProfileModal({ ...profileModal, ...next })}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setProfileModal(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={profileBusy}>{profileBusy ? 'Saving…' : 'Save details'}</button>
            </div>
          </form>
        </DialogModal>
      )}

      {staffModal && (
        <DialogModal title={`Account details · ${staffModal.loginId}`} onClose={() => setStaffModal(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setProfileBusy(true);
              setProfileError('');
              try {
                await request(`/admin/users/${staffModal.id}/details`, csrf, {
                  method: 'PUT',
                  body: JSON.stringify({
                    displayName: staffModal.displayName,
                    email: staffModal.email,
                    avatarUrl: staffModal.avatarUrl,
                    staffDetails: {
                      employeeCode: staffModal.details.employeeCode,
                      designation: staffModal.details.designation,
                      qualification: staffModal.details.qualification,
                      specialization: staffModal.details.specialization,
                      experienceYears: Number(staffModal.details.experienceYears || 0),
                      joiningDate: staffModal.details.joiningDate,
                      phone: staffModal.details.phone,
                      alternateEmail: staffModal.details.alternateEmail,
                      currentAddress: staffModal.details.currentAddress,
                    },
                  }),
                });
                setStaffModal(null);
                await load();
                onChanged(`Updated details for ${staffModal.loginId}.`);
              } catch (err) {
                setProfileError(err instanceof Error ? err.message : 'Unable to save account details.');
              } finally {
                setProfileBusy(false);
              }
            }}
          >
            {profileError && <InlineNotice tone="warning">{profileError}</InlineNotice>}
            <div className="form-grid">
              <PhotoPickerField value={staffModal.avatarUrl} onChange={(nextUrl) => setStaffModal({ ...staffModal, avatarUrl: nextUrl })} label="Profile photo" />
              <FormField label="Full name">
                <input className="input" value={staffModal.displayName} onChange={(e) => setStaffModal({ ...staffModal, displayName: e.target.value })} required maxLength={120} />
              </FormField>
              {user.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN') &&
                staffModal.loginId.toUpperCase() !== 'ADMIN01' && (
                <FormField label="Login ID">
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input tabular-nums"
                      value={staffModal.loginId}
                      onChange={(e) => setStaffModal({ ...staffModal, loginId: e.target.value.toUpperCase() })}
                      maxLength={40}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ flexShrink: 0, height: 'auto' }}
                      disabled={profileBusy}
                      onClick={async () => {
                        setProfileBusy(true);
                        setProfileError('');
                        try {
                          const res = await request<{ loginId: string }>(`/admin/users/${staffModal.id}/login-id`, csrf, {
                            method: 'PATCH',
                            body: JSON.stringify({ newLoginId: staffModal.loginId }),
                          });
                          setStaffModal({ ...staffModal, loginId: res.loginId });
                          await load();
                          onChanged(`Updated Login ID to ${res.loginId}.`);
                        } catch (err) {
                          setProfileError(err instanceof Error ? err.message : 'Unable to rename Login ID.');
                        } finally {
                          setProfileBusy(false);
                        }
                      }}
                    >
                      Save ID
                    </button>
                  </div>
                </FormField>
              )}
              <FormField label="Email (optional)">
                <input className="input" type="email" value={staffModal.email} onChange={(e) => setStaffModal({ ...staffModal, email: e.target.value })} maxLength={254} />
              </FormField>
              <div className="modal-section-label">Role, designation & contact details</div>
              <StaffDetailFields values={staffModal.details} onChange={(next) => setStaffModal({ ...staffModal, details: next })} />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setStaffModal(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={profileBusy}>{profileBusy ? 'Saving…' : 'Save details'}</button>
            </div>
          </form>
        </DialogModal>
      )}

      {credentials && (
        <DialogModal title="One-time temporary credentials" onClose={() => setCredentials(null)}>
          <div style={{ display: 'grid', gap: 14 }}>
            <InlineNotice tone="warning">Copy the temporary password now. It will not be shown again.</InlineNotice>
            {credentials.dispatch && credentials.dispatch.length > 0 && (() => {
              const primary = credentials.dispatch[0];
              const isSent = primary.status === 'SENT';
              return (
                <InlineNotice tone={isSent ? 'info' : 'error'}>
                  {isSent
                    ? `Credentials automatically emailed via ${primary.channel.toUpperCase()}.`
                    : `Auto-email (${primary.channel.toUpperCase()}): ${primary.status}${primary.detail ? ` — ${primary.detail}` : ''}. Please share the credentials manually below.`}
                </InlineNotice>
              );
            })()}
            <FormField label="Login ID (auto-prefilled on login screen)">
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="input tabular-nums" readOnly value={credentials.loginId} />
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ flexShrink: 0, height: 'auto' }}
                  onClick={() => {
                    void navigator.clipboard?.writeText(credentials.loginId).catch(() => undefined);
                    setCopiedField('id');
                  }}
                >
                  {copiedField === 'id' ? 'Copied' : 'Copy ID'}
                </button>
              </div>
            </FormField>
            <FormField label="Temporary password (10 characters)">
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="input tabular-nums" readOnly value={credentials.initialPassword} />
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ flexShrink: 0, height: 'auto' }}
                  onClick={() => {
                    void navigator.clipboard?.writeText(credentials.initialPassword).catch(() => undefined);
                    setCopiedField('password');
                  }}
                >
                  {copiedField === 'password' ? 'Copied' : 'Copy Password'}
                </button>
              </div>
            </FormField>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setCredentials(null)}>Close</button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void navigator.clipboard?.writeText(`Login ID: ${credentials.loginId}\nTemporary password: ${credentials.initialPassword}`).catch(() => undefined);
                setCredentials(null);
                onChanged(`Copied credentials for ${credentials.loginId}. Login ID will auto-fill on sign in.`);
              }}
            >
              Copy both &amp; close
            </button>
          </div>
        </DialogModal>
      )}
    </>
  );
}

