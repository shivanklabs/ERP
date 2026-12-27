import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FilterToolbar,
  FormField,
  InlineNotice,
  PageHeader,
  PaginationBar,
  PortalShell,
  SectionBlock,
  StatStrip,
  StatusBadge,
  SwissAuthCard,
  SwissIcon,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SearchSuggestionItem,
  type SwissIconName,
} from '../../../../shared/components/src';
import { AdminAcademicsView, AdminAttendanceView, AdminTimetableView } from './AdminAcademicViews';
import { AdminExaminationsView } from './AdminExamView';
import { AdminNotificationsView, AdminReportsView, GatePassesView } from './AdminIntegrationViews';
import { ActiveSessionsView, PortalControlsPanel, SystemHealthView } from './SuperAdminViews';
import { ErrorLogsView, EscalationsQueueView, RecoveryVaultView } from './IncidentRecoveryViews';
import { FacultyPolicySettings } from './FacultyPolicySettings';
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

const SuperAdminDataCenter = lazy(() => import('./SuperAdminDataCenter'));

type Assignment = { role: string; departmentId?: string; classId?: string };
type CurrentUser = { id: string; displayName: string; loginId: string; assignments: Assignment[]; mustChangePassword: boolean };
type Metric = { value: number | null; note: string; trend?: string; percent?: number | null };
type DashboardData = {
  students: Metric;
  faculty: Metric;
  departments: Metric;
  courses: Metric;
  feeCollection: Metric;
  pendingFees: Metric;
  attendance: Metric;
  examinations: Metric;
  recentActivity: AuditEntry[];
  notifications: Notice[];
};
type Department = { _id: string; code: string; name: string; description?: string; status: 'active' | 'inactive'; facultyCount?: number; hodName?: string; deanNames?: string[] };
type UserRecord = { _id: string; loginId: string; displayName: string; email?: string; avatarUrl?: string; studentId?: string; isOnline?: boolean; assignments: Assignment[]; status: 'active' | 'inactive'; createdAt: string };
type AuditEntry = {
  _id: string;
  action: string;
  actorLabel: string;
  targetLabel?: string;
  createdAt: string;
  summary: string;
  metadata?: {
    loginAt?: string | null;
    logoutAt?: string | null;
    durationMinutes?: number | null;
  };
};
type Notice = { title: string; message: string; tone: 'info' | 'warning' };
type Section =
  | 'Dashboard'
  | 'Users & Roles'
  | 'Students'
  | 'Faculty'
  | 'Faculty requests'
  | 'Departments'
  | 'Finance overview'
  | 'Academics'
  | 'Timetable'
  | 'Attendance'
  | 'Examinations'
  | 'Gate passes'
  | 'Notifications'
  | 'Communication'
  | 'Reports'
  | 'System health'
  | 'Active sessions'
  | 'Error logs'
  | 'Escalations'
  | 'Recovery vault'
  | 'Website content'
  | 'Data Control'
  | 'System settings'
  | 'Audit logs';
type ApiEnvelope<T> = { data: T; error?: string; message?: string };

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

/**
 * Purpose: Execute an authenticated JSON request against the shared API with CSRF headers on mutations.
 * Inputs: path relative to /api, csrf token string, and optional RequestInit.
 * Outputs: Resolved response payload typed as T.
 * Side Effects: Performs network request with session cookies.
 */
async function request<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const response = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<T> & { requestId?: string };
  if (!response.ok) {
    const baseMsg = body.error || body.message || `Request failed (HTTP ${response.status}).`;
    throw new Error(body.requestId ? `${baseMsg} [Ref: ${body.requestId}]` : baseMsg);
  }
  return body.data;
}

/**
 * Purpose: Extract 1-2 uppercase initials from a user display name.
 * Inputs: User display name string.
 * Outputs: Initials string.
 * Side Effects: None.
 */
function initials(name: string): string {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
}

/**
 * Purpose: Format an ISO timestamp into a short institutional date string.
 * Inputs: ISO timestamp string.
 * Outputs: Formatted date string.
 * Side Effects: None.
 */
function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Purpose: Format an ISO timestamp into a readable date and time string for login/logout audit inspection.
 * Inputs: ISO timestamp string.
 * Outputs: Localized date-time string including hours, minutes, and seconds.
 * Side Effects: None.
 */
function formatDateTime(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Purpose: Render the Administration Portal reference implementation on the Swiss Academic Design System.
 * Inputs: Optional portalSwitcher array for integrated topbar navigation across ERP portals.
 * Outputs: Full Administration Portal JSX tree.
 * Side Effects: Manages session auth, CSRF tokens, and scoped Admin API requests.
 */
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
  const [section, setSection] = useState<Section>('Dashboard');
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
      setSection('Dashboard');
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
      window.dispatchEvent(new Event('campusos:auth-changed'));
      window.location.assign('/erp');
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
          <button className="btn btn-primary" type="submit">Sign in securely</button>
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
      {section === 'Dashboard' && canUseAdminPortal && <Dashboard csrf={csrf} refresh={dataRefresh} onNavigate={changeSection} />}
      {section === 'Departments' && <Departments csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />}
      {(section === 'Users & Roles' || section === 'Students' || section === 'Faculty') && (
        <Users csrf={csrf} query={query} refresh={dataRefresh} section={section} user={user} onChanged={afterChange} />
      )}
      {section === 'Faculty requests' && canUseAdminPortal && (
        <FacultyRequestsView csrf={csrf} refresh={dataRefresh} onChanged={afterChange} />
      )}
      {section === 'Audit logs' && <AuditLogs csrf={csrf} query={query} refresh={dataRefresh} />}
      {section === 'System health' && isItCellAdmin && (
        <SystemHealthView csrf={csrf} refresh={dataRefresh} portalSwitcher={portalSwitcher} />
      )}
      {section === 'Data Control' && isItCellAdmin && (
        <Suspense fallback={<EmptyState message="Loading Data Control Center…" />}>
          <SuperAdminDataCenter csrf={csrf} onChanged={afterChange} />
        </Suspense>
      )}
      {section === 'Finance overview' && isItCellAdmin && (
        <Suspense fallback={<EmptyState message="Loading Finance Invoices…" />}>
          <SuperAdminDataCenter csrf={csrf} initialTab="finance" onChanged={afterChange} />
        </Suspense>
      )}
      {section === 'Active sessions' && isItCellAdmin && (
        <ActiveSessionsView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      )}
      {section === 'Error logs' && isItCellAdmin && (
        <ErrorLogsView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      )}
      {section === 'Escalations' && isItCellAdmin && (
        <EscalationsQueueView csrf={csrf} query={query} refresh={dataRefresh} portalSwitcher={portalSwitcher} />
      )}
      {section === 'Recovery vault' && isItCellAdmin && (
        <RecoveryVaultView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      )}
      {section === 'Website content' && isItCellAdmin && (
        <WebsiteContentEditor csrf={csrf} refresh={() => setDataRefresh((value) => value + 1)} />
      )}
      {section === 'System settings' && isItCellAdmin && <Settings csrf={csrf} refresh={dataRefresh} onChanged={afterChange} />}
      {section === 'Academics' && canUseAdminPortal && (
        <AdminAcademicsView csrf={csrf} query={query} refresh={dataRefresh} canManage={canUseAdminPortal} onChanged={afterChange} />
      )}
      {section === 'Timetable' && (
        <AdminTimetableView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      )}
      {section === 'Attendance' && (
        <AdminAttendanceView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />
      )}
      {section === 'Examinations' && canUseAdminPortal && (
        <AdminExaminationsView query={query} refresh={dataRefresh} />
      )}
      {section === 'Gate passes' && <GatePassesView csrf={csrf} query={query} refresh={dataRefresh} onChanged={afterChange} />}
      {section === 'Notifications' && <AdminNotificationsView csrf={csrf} refresh={dataRefresh} onChanged={afterChange} />}
      {section === 'Communication' && <EmbeddedCommDesk mode="admin" title="Institutional Communication Desk" />}
      {section === 'Reports' && canUseAdminPortal && <AdminReportsView csrf={csrf} refresh={dataRefresh} />}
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

/**
 * Purpose: Enforce temporary password replacement before unlocking the Administration Portal.
 * Inputs: CSRF token, onChanged callback, and onSignOut callback.
 * Outputs: PasswordChange form wrapped in SwissAuthCard.
 * Side Effects: Sends POST /api/auth/change-password.
 */
function PasswordChange({ csrf, onChanged, onSignOut }: { csrf: string; onChanged: () => void; onSignOut: () => void }) {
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
      await request('/auth/change-password', csrf, { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password update failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SwissAuthCard portalLabel="Administration">
      <h1>Set a new password</h1>
      <p>Your temporary password must be replaced before using the portal.</p>
      <form className="login-form" onSubmit={submit}>
        <FormField label="Temporary password">
          <input className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
        </FormField>
        <FormField label="New password">
          <input className="input" type="password" autoComplete="new-password" minLength={6} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required />
          <span className="helper">Use at least 6 characters.</span>
        </FormField>
        <FormField label="Confirm new password">
          <input className="input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
        </FormField>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button className="btn btn-primary" disabled={saving}>{saving ? 'Updating…' : 'Update password'}</button>
        <button type="button" className="btn" onClick={onSignOut}>Sign out</button>
      </form>
    </SwissAuthCard>
  );
}

/**
 * Purpose: Render the Admin Dashboard using the Swiss editorial StatStrip and asymmetric 12-column grid.
 * Inputs: CSRF token, refresh counter, and onNavigate callback.
 * Outputs: Dashboard JSX element.
 * Side Effects: Fetches /api/admin/dashboard.
 */
function Dashboard({ csrf, refresh, onNavigate }: { csrf: string; refresh: number; onNavigate: (section: Section) => void }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    request<DashboardData>('/admin/dashboard', csrf)
      .then(setData)
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load dashboard.'));
  }, [csrf, refresh]);

  return (
    <>
      <PageHeader
        eyebrow="INSTITUTIONAL ADMINISTRATION"
        title="Overview"
        subtitle="Scoped administrative metrics, department governance, and audit activity."
        actions={
          <>
            <button type="button" className="btn" onClick={() => window.print()}>
              <SwissIcon name="download" size={14} />
              Export overview
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onNavigate('Users & Roles')}>
              <SwissIcon name="plus" size={14} />
              Add user
            </button>
          </>
        }
      />

      {error && <InlineNotice tone="warning">Dashboard data could not be loaded: {error}. Check the API connection or sign in again.</InlineNotice>}

      {!data ? (
        <SectionBlock title="Institutional snapshot">
          <EmptyState message="Loading college overview…" />
        </SectionBlock>
      ) : (
        <>
          <StatStrip
            items={[
              {
                label: 'Student accounts',
                value: data.students.value === null ? '—' : data.students.value.toLocaleString(),
                note: data.students.note,
                trend: data.students.trend,
              },
              {
                label: 'Active faculty',
                value: data.faculty.value === null ? '—' : data.faculty.value.toLocaleString(),
                note: data.faculty.note,
                trend: data.faculty.trend,
              },
              {
                label: 'Departments',
                value: data.departments.value === null ? '—' : data.departments.value.toLocaleString(),
                note: data.departments.note,
                trend: data.departments.trend,
              },
              {
                label: 'Active courses',
                value: data.courses.value === null ? '—' : data.courses.value.toLocaleString(),
                note: data.courses.note,
                trend: data.courses.trend,
              },
            ]}
          />

          <div className="swiss-grid-12">
            <div className="col-8">
              <SectionBlock
                title="Department directory"
                caption="Active academic units and assigned Heads of Department"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Departments')}>
                    Manage
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
                flushBody
              >
                <DepartmentPreview csrf={csrf} refresh={refresh} />
              </SectionBlock>
            </div>

            <div className="col-4">
              <SectionBlock
                title="Recent audit stream"
                caption="Sensitive administrative mutations"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Audit logs')}>
                    View all
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
                flushBody
              >
                {data.recentActivity.length ? (
                  <div className="activity-list">
                    {data.recentActivity.slice(0, 5).map((entry) => (
                      <div key={entry._id} className="activity-row">
                        <div className="activity-icon" aria-hidden="true">
                          <SwissIcon name="check" size={13} />
                        </div>
                        <div>
                          <div className="activity-title">
                            <strong>{entry.actorLabel}</strong> {entry.summary}
                          </div>
                          <div className="activity-time">{formatDate(entry.createdAt)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState message="No recent activity" detail="Administrative changes will appear here once recorded." />
                )}
              </SectionBlock>
            </div>
          </div>

          <div className="swiss-grid-12">
            <div className="col-7">
              <SectionBlock
                title="Connected institutional operations"
                caption="Live module feeds vs. unintegrated module endpoints"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Reports')}>
                    Full report
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
                flushBody
              >
                <div className="ops-list">
                  <div className="ops-row">
                    <div>
                      <div className="ops-title">Fee collection overview</div>
                      <div className="ops-copy">{data.feeCollection.note}</div>
                    </div>
                    <div className="ops-value tabular-nums">
                      {data.feeCollection.value === null ? 'No records yet' : `₹${data.feeCollection.value.toLocaleString('en-IN')}`}
                    </div>
                  </div>
                  <div className="ops-row">
                    <div>
                      <div className="ops-title">Attendance oversight</div>
                      <div className="ops-copy">{data.attendance.note}</div>
                    </div>
                    <div className="ops-value tabular-nums">
                      {data.attendance.value === null ? 'No records yet' : `${data.attendance.value}%`}
                    </div>
                  </div>
                  <div className="ops-row">
                    <div>
                      <div className="ops-title">Examination schedules &amp; publication</div>
                      <div className="ops-copy">{data.examinations.note}</div>
                    </div>
                    <div className="ops-value tabular-nums">
                      {data.examinations.value === null ? 'No records yet' : `${data.examinations.value} active`}
                    </div>
                  </div>
                </div>
              </SectionBlock>
            </div>

            <div className="col-5">
              <SectionBlock
                title="System notices"
                caption="Platform & integration advisories"
                action={
                  <button type="button" className="btn btn-sm" onClick={() => onNavigate('Notifications')}>
                    Manage
                    <SwissIcon name="arrowRight" size={13} />
                  </button>
                }
              >
                <div className="notifications">
                  {data.notifications.map((notice) => (
                    <div key={notice.title} className={`notice ${notice.tone === 'warning' ? 'warning' : ''}`}>
                      <div className="notice-mark" aria-hidden="true">
                        <SwissIcon name={notice.tone === 'warning' ? 'alert' : 'info'} size={13} />
                      </div>
                      <div>
                        <div className="notice-title">{notice.title}</div>
                        <div className="notice-copy">{notice.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </SectionBlock>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/**
 * Purpose: Render the compact department summary table inside the Dashboard section.
 * Inputs: CSRF token and refresh counter.
 * Outputs: Ruled DataTable JSX element.
 * Side Effects: Fetches /api/admin/departments?limit=5.
 */
function DepartmentPreview({ csrf, refresh }: { csrf: string; refresh: number }) {
  const [items, setItems] = useState<Department[]>([]);
  useEffect(() => {
    request<{ items: Department[] }>('/admin/departments?limit=5', csrf)
      .then((result) => setItems(result.items))
      .catch(() => setItems([]));
  }, [csrf, refresh]);

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Department</th>
            <th>Code</th>
            <th>HOD</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item._id}>
              <td className="primary-text">{item.name}</td>
              <td className="tabular-nums">{item.code}</td>
              <td>{item.hodName || '—'}</td>
              <td><StatusBadge status={item.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!items.length && <EmptyState message="No departments have been added yet." />}
    </div>
  );
}

/**
 * Purpose: Manage departments (create, edit, activate/deactivate, assign HOD) within the actor's authorized scope.
 * Inputs: CSRF token, search query, refresh counter, and onChanged callback.
 * Outputs: Departments management JSX element.
 * Side Effects: Calls /api/admin/departments endpoints.
 */
function Departments({ csrf, query, refresh, onChanged }: { csrf: string; query: string; refresh: number; onChanged: (message: string) => void }) {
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

type StudentProfileStatus = 'active' | 'inactive' | 'graduated';

type StudentDetailsForm = {
  rollNumber: string;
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
 * Purpose: Render reusable academic, personal, and guardian detail inputs shared by student creation and profile editing modals.
 * Inputs: Current StudentDetailsForm values, state updater callback, and optional flag to show profile status selector.
 * Outputs: React fragment containing FormField controls inside a form-grid.
 * Side Effects: Invokes onChange when any input changes.
 */
function StudentDetailFields({
  values,
  onChange,
  includeStatus = false,
}: {
  values: StudentDetailsForm;
  onChange: (next: StudentDetailsForm) => void;
  includeStatus?: boolean;
}) {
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
        <input
          className="input"
          list="student-program-options"
          value={values.program}
          onChange={(e) => onChange({ ...values, program: e.target.value })}
          maxLength={80}
          placeholder="B.Tech, BCA, BBA…"
        />
      </FormField>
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
}: {
  csrf: string;
  query: string;
  refresh: number;
  section: Section;
  user: CurrentUser;
  onChanged: (message: string) => void;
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
  const [credentials, setCredentials] = useState<{
    loginId: string;
    initialPassword: string;
    dispatch?: Array<{ channel: string; status: string; detail?: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [profileModal, setProfileModal] = useState<StudentProfileModalState | null>(null);
  const [staffModal, setStaffModal] = useState<{ id: string; loginId: string; displayName: string; email: string; avatarUrl: string; details: StaffDetailFormValues } | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState('');

  const load = useCallback(async () => {
    const requestId = ++requestSequence.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '25', page: String(page) });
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

  useEffect(() => {
    setPage(1);
    setRole('');
    setNewRole(section === 'Students' ? 'STUDENT' : 'FACULTY');
  }, [section]);

  useEffect(() => {
    setPage(1);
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
    setNewRole(lockedRole ?? 'FACULTY');
    setModal(true);
  }

  const roleFilter = section === 'Students' ? 'STUDENT' : section === 'Faculty' ? 'FACULTY' : role;
  const visible = useMemo(
    () => items.filter((item) => !roleFilter || item.assignments.some((assignment) => assignment.role === roleFilter)),
    [items, roleFilter],
  );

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
    try {
      await request(`/admin/users/${item._id}/status`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ status: item.status === 'active' ? 'inactive' : 'active' }),
      });
      await load();
      onChanged('Account status updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update account.');
    }
  }

  async function reset(item: UserRecord) {
    if (!window.confirm(`Generate a one-time temporary password for ${item.displayName}?`)) return;
    try {
      const result = await request<{
        loginId: string;
        initialPassword: string;
        dispatch?: Array<{ channel: string; status: string; detail?: string }>;
      }>(`/admin/users/${item._id}/reset-password`, csrf, {
        method: 'POST',
        body: '{}',
      });
      setCredentials(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to reset password.');
    }
  }

  // Single unified FACULTY role for all teachers; class/subject charge is assigned by HOD.
  const allowedRoles = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'STUDENT', 'PARENT', 'STAFF'];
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
            <a className="btn" href="/parent">
              Guardian links
              <SwissIcon name="arrowRight" size={13} />
            </a>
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
          right={<span className="secondary-text tabular-nums">{visible.length} account(s)</span>}
        />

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
              {visible.map((item) => (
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
                      <button type="button" className="table-action" title="Reset password" onClick={() => void reset(item)}>
                        <SwissIcon name="refresh" size={13} />
                        Reset
                      </button>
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
          {loading && <EmptyState message="Loading accounts…" />}
          {!loading && !visible.length && <EmptyState message="No accounts found for these filters." />}
        </div>

        <PaginationBar
          summary={`Showing ${visible.length} of ${total} accounts`}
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
                <select className="input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required={effectiveRole === 'STUDENT' || effectiveRole === 'DEAN' || effectiveRole === 'HOD'}>
                  <option value="">{effectiveRole === 'STUDENT' || effectiveRole === 'DEAN' || effectiveRole === 'HOD' ? 'Select department' : 'College-wide / not set'}</option>
                  {departments.map((dept) => (
                    <option key={dept._id} value={dept._id}>{dept.name}</option>
                  ))}
                </select>
              </FormField>
              {effectiveRole === 'STUDENT' && (
                <FormField label="Student ID">
                  <input className="input" value={studentId} onChange={(e) => setStudentId(e.target.value)} required maxLength={80} placeholder="e.g. STU-2026-001" />
                </FormField>
              )}
              {(effectiveRole === 'CLASS_MENTOR' || effectiveRole === 'STUDENT') && (
                <FormField label="Assigned class ID">
                  <input className="input" value={classId} onChange={(e) => setClassId(e.target.value)} required maxLength={80} placeholder="e.g. BCA-1A" />
                </FormField>
              )}
              {effectiveRole === 'STUDENT' ? (
                <>
                  <div className="modal-section-label">Academic & personal details</div>
                  <StudentDetailFields values={studentDetails} onChange={setStudentDetails} />
                </>
              ) : (
                <>
                  <div className="modal-section-label">Role, designation & contact details</div>
                  <StaffDetailFields values={staffDetails} onChange={setStaffDetails} />
                </>
              )}
            </div>
            <div className="helper">
              The system generates a login ID and a 6-character password. Student accounts receive a permanent password directly; staff accounts must change it at first sign in.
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
                <input className="input" readOnly value={profileModal.loginId || 'Not linked'} />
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
                <input
                  className="input"
                  value={profileModal.classId}
                  onChange={(e) => setProfileModal({ ...profileModal, classId: e.target.value })}
                  required
                  maxLength={80}
                />
              </FormField>
              <div className="modal-section-label">Academic, personal & guardian record</div>
              <StudentDetailFields
                values={profileModal}
                includeStatus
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
            <FormField label="Login ID">
              <input className="input tabular-nums" readOnly value={credentials.loginId} />
            </FormField>
            <FormField label="Temporary password">
              <input className="input tabular-nums" readOnly value={credentials.initialPassword} />
            </FormField>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void navigator.clipboard?.writeText(`Login ID: ${credentials.loginId}\nTemporary password: ${credentials.initialPassword}`);
                setCredentials(null);
                onChanged('Temporary credentials copied.');
              }}
            >
              Copy and close
            </button>
          </div>
        </DialogModal>
      )}
    </>
  );
}

/**
 * Purpose: Display audited administrative events filtered by search query.
 * Inputs: CSRF token, search query string, and refresh counter.
 * Outputs: AuditLogs JSX element.
 * Side Effects: Fetches /api/admin/audit-logs.
 */
function AuditLogs({ csrf, query, refresh }: { csrf: string; query: string; refresh: number }) {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [category, setCategory] = useState<'all' | 'auth'>('all');
  const [error, setError] = useState('');

  useEffect(() => {
    const suffix = category === 'auth' ? '&category=auth' : '';
    request<{ items: AuditEntry[] }>(`/admin/audit-logs?limit=100${suffix}`, csrf)
      .then((result) => {
        setItems(result.items);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load audit history.'));
  }, [csrf, refresh, category]);

  const shown = items.filter((item) =>
    `${item.actorLabel} ${item.targetLabel ?? ''} ${item.action} ${item.summary}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <>
      <PageHeader
        eyebrow="SECURITY & COMPLIANCE"
        title="Audit logs"
        subtitle="Review per-user login/logout timestamps, account changes, and administrative activity."
        actions={
          <button type="button" className="btn" onClick={() => window.print()}>
            <SwissIcon name="download" size={14} />
            Export
          </button>
        }
      />
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <SectionBlock
        title="Event ledger"
        caption="Immutable trail of logins, logouts, and administrative mutations"
        action={
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${category === 'all' ? 'btn-primary' : ''}`}
              onClick={() => setCategory('all')}
            >
              All events
            </button>
            <button
              type="button"
              className={`btn btn-sm ${category === 'auth' ? 'btn-primary' : ''}`}
              onClick={() => setCategory('auth')}
            >
              Logins &amp; Logouts
            </button>
          </div>
        }
        flushBody
      >
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Action</th>
                <th>User</th>
                <th>Target</th>
                <th>Summary / Session</th>
                <th>Date &amp; Time</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const loginAt = item.metadata?.loginAt;
                const logoutAt = item.metadata?.logoutAt;
                const duration = item.metadata?.durationMinutes;
                return (
                  <tr key={item._id}>
                    <td>
                      <StatusBadge
                        status={item.action}
                        tone={item.action === 'USER_LOGIN' ? 'success' : item.action === 'USER_LOGOUT' ? 'warning' : 'neutral'}
                      />
                    </td>
                    <td className="tabular-nums">{item.actorLabel}</td>
                    <td className="tabular-nums">{item.targetLabel || '—'}</td>
                    <td>
                      <div>{item.summary}</div>
                      {(loginAt || logoutAt) && (
                        <div className="muted tabular-nums" style={{ fontSize: 11, marginTop: 2 }}>
                          {loginAt ? `In: ${formatDateTime(loginAt)}` : ''}
                          {loginAt && logoutAt ? ' · ' : ''}
                          {logoutAt ? `Out: ${formatDateTime(logoutAt)}` : ''}
                          {typeof duration === 'number' ? ` (${duration} min)` : ''}
                        </div>
                      )}
                    </td>
                    <td className="tabular-nums">{formatDateTime(item.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length && <EmptyState message="No matching audit events yet." />}
        </div>
      </SectionBlock>
    </>
  );
}

type DelegationRule = { actorRole: string; assignableRoles: string[] };

/**
 * Purpose: Configure IT Cell Admin role-delegation boundaries across administrative roles.
 * Inputs: CSRF token, refresh counter, and onChanged callback.
 * Outputs: Settings JSX element.
 * Side Effects: Fetches and updates /api/admin/settings/delegation.
 */
function Settings({ csrf, refresh, onChanged }: { csrf: string; refresh: number; onChanged: (message: string) => void }) {
  const [rules, setRules] = useState<DelegationRule[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    request<{ delegationRules: DelegationRule[] }>('/admin/settings/delegation', csrf)
      .then((result) => setRules(result.delegationRules))
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load settings.'));
  }, [csrf, refresh]);

  async function save() {
    setSaving(true);
    try {
      await request('/admin/settings/delegation', csrf, {
        method: 'PUT',
        body: JSON.stringify({ delegationRules: rules }),
      });
      onChanged('Delegation settings saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="SYSTEM GOVERNANCE"
        title="System settings"
        subtitle="Configure account delegation rules for authorized administrators."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        }
      />
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <InlineNotice>
        Only IT Cell administrators can change delegation policy. A role assignment never grants access beyond its configured department or class scope.
      </InlineNotice>
      <SectionBlock title="Role delegation matrix" caption="Choose which role types each administrator role may create" flushBody>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Actor role</th>
                <th>May assign</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.actorRole}>
                  <td className="primary-text">{rule.actorRole.replaceAll('_', ' ')}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {['PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR', 'STUDENT', 'PARENT', 'STAFF'].map((roleOption) => (
                        <label
                          key={roleOption}
                          style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 11, color: 'var(--ink-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={rule.assignableRoles.includes(roleOption)}
                            onChange={(event) =>
                              setRules((current) =>
                                current.map((item) =>
                                  item.actorRole === rule.actorRole
                                    ? {
                                        ...item,
                                        assignableRoles: event.target.checked
                                          ? [...item.assignableRoles, roleOption]
                                          : item.assignableRoles.filter((value) => value !== roleOption),
                                      }
                                    : item,
                                ),
                              )
                            }
                          />
                          {roleOption.replaceAll('_', ' ')}
                        </label>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionBlock>
      <PortalControlsPanel csrf={csrf} refresh={refresh} onChanged={onChanged} />
      <div style={{ marginTop: 16 }}>
        <FacultyPolicySettings csrf={csrf} refresh={refresh} onChanged={onChanged} />
      </div>
    </>
  );
}

/**
 * Purpose: Render honest unintegrated placeholders for future or unowned cross-module operational views.
 * Inputs: Active Section identifier.
 * Outputs: IntegrationView JSX element.
 * Side Effects: None.
 */
function IntegrationView({ section }: { section: Section }) {
  const info: Record<string, { title: string; copy: string; owner: string }> = {
    'Finance overview': {
      title: 'Finance module connected',
      copy: 'Live fee collection and pending balances are displayed on the Admin Dashboard. Switch to the Finance Portal from the topbar to manage fee structures, invoices, receipts, and reconciliation.',
      owner: 'Yash · Finance Portal',
    },
    Academics: {
      title: 'Academic configuration workspace',
      copy: 'Active course offerings and department structures are connected live. Use the Academics & Faculty portals to manage daily teaching operations.',
      owner: 'Admin oversight',
    },
    Timetable: {
      title: 'Timetable managed in Faculty & Student Portals',
      copy: 'Class schedules and lecture slots are actively served via the Faculty and Student portals.',
      owner: 'Academic workflows',
    },
    Attendance: {
      title: 'Attendance module connected',
      copy: 'Live institutional attendance averages are shown on the Admin Dashboard. Switch to the Faculty Portal for daily attendance entry and class rosters.',
      owner: 'Academic workflows',
    },
    Examinations: {
      title: 'Examination module connected',
      copy: 'Active scheduled and ongoing examination counts are shown live on the Admin Dashboard. Switch to the Exam Cell Portal from the topbar to manage schedules, marks, and results.',
      owner: 'Nistha · Examination Portal',
    },
    'Gate passes': {
      title: 'Gate pass workflow active',
      copy: 'Student gate pass submissions and faculty approvals run live in the Student and Faculty portals.',
      owner: 'College operations',
    },
    Notifications: {
      title: 'College announcements & Brevo Email active',
      copy: 'Published announcements and important notices are delivered live in-app and automatically emailed to registered students and faculty via Brevo.',
      owner: 'Admin communications',
    },
    Reports: {
      title: 'Live institutional reports',
      copy: 'Core Finance, Attendance, Course, and Examination feeds are connected on the Admin Dashboard and owning portals.',
      owner: 'Administrative analytics',
    },
  };
  const selected = info[section] ?? {
    title: section,
    copy: 'This module view is managed in the Admin Console.',
    owner: 'Administration',
  };

  return (
    <>
      <PageHeader eyebrow="MODULE INTEGRATION" title={section} subtitle="Administrative monitoring and configuration." />
      <SectionBlock title={selected.title} caption={selected.owner}>
        <EmptyState message={selected.title} detail={selected.copy} />
      </SectionBlock>
    </>
  );
}
