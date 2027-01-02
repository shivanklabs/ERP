import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  InlineNotice,
  KeepAliveTab,
  PortalShell,
  SwissAuthCard,
  clearErpNavState,
  usePersistedPortalNav,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SearchSuggestionItem,
  type SwissIconName,
} from '../../../../shared/components/src';
import type { FacultyResource, WorkspaceManifest } from '../../shared/contracts';
import { FacultyAssignmentsDesk, FacultyAttendanceDesk, FacultyMarksDesk } from './FacultyAcademicDesks';
import { FacultyDashboardView, FacultyDirectoryView, FacultyScopedResourceView, FacultyTasksView } from './FacultyViews';
import FacultyAccountRequestForm from './FacultyAccountRequestForm';
import ForgotCredentialsForm from './ForgotCredentialsForm';
import { EmbeddedCommDesk } from '../../../communication/frontend/src/EmbeddedCommDesk';

type ApiEnvelope<T> = { data: T; error?: string; message?: string; requestId?: string };

/**
 * Purpose: Format API error responses with exact server message and traceable requestId when present.
 * Inputs: Parsed error body and HTTP status code.
 * Outputs: Human-readable error string without exposing stack traces.
 * Side Effects: None.
 */
function formatApiError(body: { error?: string; message?: string; requestId?: string }, status: number): string {
  const message = body.error || body.message || `Request failed (HTTP ${status}).`;
  return body.requestId ? `${message} [Ref: ${body.requestId}]` : message;
}

type BootstrapData = {
  user: {
    id: string;
    loginId: string;
    displayName: string;
    departments: Array<{ id: string; code: string; name: string }>;
  };
  manifest: WorkspaceManifest;
  badges: {
    tasks: number;
    gatepasses: number;
  };
};

const RESOURCE_ICONS: Record<FacultyResource, SwissIconName> = {
  dashboard: 'home',
  tasks: 'check',
  directory: 'users',
  courses: 'academics',
  timetable: 'calendar',
  students: 'student',
  attendance: 'clock',
  assignments: 'faculty',
  marks: 'exam',
  announcements: 'bell',
  gatepasses: 'gatepass',
  reports: 'report',
};

const GROUP_LABELS: Record<'overview' | 'work' | 'academics' | 'operations', string> = {
  overview: 'Overview',
  work: 'Work & People',
  academics: 'Academics',
  operations: 'Operations',
};

const ALL_FACULTY_STATIC_NAVS: readonly string[] = [
  ...Object.keys(RESOURCE_ICONS),
  'hod_control',
  'communication',
];

const HodControlPanel = lazy(() => import('./HodControlPanel'));
const DynamicCustomModuleView = lazy(() => import('./DynamicCustomModuleView'));
import type { AssignedCustomModule } from './DynamicCustomModuleView';

/**
 * Purpose: Render the backend-driven, role-adaptive Faculty Portal shell (HOD, Dean, Principal, Class Mentor, Faculty, Staff, and IT Cell Admin inspection).
 * Inputs: Optional portalSwitcher items from root App.
 * Outputs: Authenticated Swiss Academic PortalShell or SwissAuthCard sign-in screen.
 * Side Effects: Calls /api/auth/me, /api/auth/login, /api/auth/logout, and /api/faculty/bootstrap.
 */
export default function FacultyPortal({ portalSwitcher }: { portalSwitcher?: PortalSwitchOption[] }) {
  const [csrf, setCsrf] = useState('');
  const [authChecked, setAuthChecked] = useState(false);
  const [showRegister, setShowRegister] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [newLoginIdInput, setNewLoginIdInput] = useState('');
  const [accountCurrentPass, setAccountCurrentPass] = useState('');
  const [accountNewPass, setAccountNewPass] = useState('');
  const [notifChannel, setNotifChannel] = useState<'email' | 'whatsapp' | 'sms' | 'in_app'>('email');
  const [accountMsg, setAccountMsg] = useState('');
  const [accountErr, setAccountErr] = useState('');
  const [accountBusy, setAccountBusy] = useState(false);
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showTempPasswords, setShowTempPasswords] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const {
    activeTab: activeNav,
    setActiveTab: setActiveNav,
    isVisited: isNavVisited,
    resetNav: resetFacultyNav,
  } = usePersistedPortalNav<string>('faculty-portal', 'dashboard', ALL_FACULTY_STATIC_NAVS, 6);
  const activeNavRef = useRef<string>(activeNav);
  activeNavRef.current = activeNav;
  const [customModules, setCustomModules] = useState<AssignedCustomModule[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<SearchSuggestionItem[]>([]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!bootstrap || trimmed.length < 1) {
      setSearchSuggestions([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed });
      void fetch(`/api/faculty/directory?${params.toString()}`, { credentials: 'include' })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { data?: Array<{ id: string; displayName: string; loginId: string; role?: string; departmentCode?: string }> } | null) => {
          if (!active || !Array.isArray(payload?.data)) return;
          setSearchSuggestions(
            payload.data.slice(0, 8).map((u) => ({
              id: u.id,
              label: u.displayName,
              code: u.loginId,
              meta: [u.role, u.departmentCode].filter(Boolean).join(' • '),
              searchValue: u.loginId,
            })),
          );
        })
        .catch(() => {
          if (active) setSearchSuggestions([]);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [bootstrap, searchQuery]);
  const [toast, setToast] = useState('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3200);
  }, []);

  const api = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
    const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
    const body = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
    if (!res.ok) throw new Error(formatApiError(body, res.status));
    return body.data;
  }, [csrf]);

  /**
   * Purpose: Fetch CSRF token, verify active session, detect temporary-password state, and load Faculty Portal bootstrap in parallel.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /api/auth/csrf, /api/auth/me, and /api/faculty/bootstrap concurrently; updates csrf, bootstrap, mustChangePassword, authError, and authChecked state.
   */
  const loadBootstrap = useCallback(async () => {
    try {
      const [csrfRes, meRes] = await Promise.all([
        fetch('/api/auth/csrf', { credentials: 'include' }),
        fetch('/api/auth/me', { credentials: 'include' }),
      ]);
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as ApiEnvelope<{ token?: string }>;
      if (csrfRes.ok && csrfBody.data?.token) {
        setCsrf(csrfBody.data.token);
      }

      if (!meRes.ok) {
        setBootstrap(null);
        setMustChangePassword(false);
        return;
      }
      const meBody = (await meRes.json().catch(() => ({}))) as ApiEnvelope<{ mustChangePassword?: boolean }>;
      if (meBody.data?.mustChangePassword) {
        setMustChangePassword(true);
        setBootstrap(null);
        setAuthError('');
        return;
      }
      setMustChangePassword(false);

      const bootRes = await fetch('/api/faculty/bootstrap', { credentials: 'include' });
      const bootBody = (await bootRes.json().catch(() => ({}))) as ApiEnvelope<BootstrapData>;
      if (!bootRes.ok) {
        setAuthError(formatApiError(bootBody, bootRes.status));
        setBootstrap(null);
      } else {
        setAuthError('');
        setBootstrap(bootBody.data);
        const firstAllowed = bootBody.data.manifest.navigation[0]?.id ?? 'dashboard';
        const prevNav = activeNavRef.current;
        const canKeepPrev =
          prevNav === 'communication' ||
          prevNav.startsWith('custom:') ||
          (prevNav === 'hod_control' && ['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(bootBody.data.manifest.highestRole)) ||
          bootBody.data.manifest.navigation.some((n) => n.id === prevNav);
        if (!canKeepPrev) {
          setActiveNav(firstAllowed);
        }
      }
    } catch (cause) {
      setAuthError(cause instanceof Error ? `Unable to reach the Faculty Portal API: ${cause.message}` : 'Unable to reach the Faculty Portal API.');
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => { void loadBootstrap(); }, [loadBootstrap]);

  /**
   * Purpose: Authenticate faculty credentials with a fresh CSRF token and reload workspace bootstrap.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /api/auth/csrf, POST /api/auth/login with X-CSRF-Token, and refreshes session state.
   */
  async function handleSignIn(event: FormEvent) {
    event.preventDefault();
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as ApiEnvelope<{ token?: string }>;
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      if (activeCsrf) setCsrf(activeCsrf);

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeCsrf ? { 'X-CSRF-Token': activeCsrf } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({ loginId, password }),
      });
      const body = (await res.json().catch(() => ({}))) as ApiEnvelope<{ signedIn?: boolean }>;
      if (!res.ok) {
        setAuthError(formatApiError(body, res.status));
        return;
      }
      setPassword('');
      await loadBootstrap();
      window.dispatchEvent(new Event('campusos:auth-changed'));
    } catch (cause) {
      setAuthError(cause instanceof Error ? `Could not sign in: ${cause.message}` : 'Could not sign in. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  }

  /**
   * Purpose: Submit a temporary-password update for newly created or admin-reset Faculty Portal users.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/auth/change-password with fresh CSRF token and reloads Faculty Portal bootstrap.
   */
  async function handleChangePassword(event: FormEvent) {
    event.preventDefault();
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError('');
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as ApiEnvelope<{ token?: string }>;
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      if (activeCsrf) setCsrf(activeCsrf);

      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeCsrf ? { 'X-CSRF-Token': activeCsrf } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const body = (await res.json().catch(() => ({}))) as ApiEnvelope<{ changed?: boolean }>;
      if (!res.ok) {
        setAuthError(formatApiError(body, res.status));
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setMustChangePassword(false);
      await loadBootstrap();
      window.dispatchEvent(new Event('campusos:auth-changed'));
    } catch (cause) {
      setAuthError(cause instanceof Error ? `Could not update password: ${cause.message}` : 'Could not update password. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  }

  /**
   * Purpose: Sign out cleanly using a fresh CSRF token and reset all Faculty Portal auth and temp-password UI state.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Fetches /api/auth/csrf, calls POST /api/auth/logout, clears sessionStorage hints, and resets local auth state.
   */
  async function handleSignOut() {
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as ApiEnvelope<{ token?: string }>;
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: activeCsrf ? { 'X-CSRF-Token': activeCsrf } : undefined,
        credentials: 'include',
      });
    } catch {
      // Proceed with local cleanup even if session already expired.
    }
    try {
      window.sessionStorage.removeItem('campusos:admin-user-hint');
      window.sessionStorage.removeItem('campusos:last-portal-hint');
    } catch {
      // Ignore storage errors.
    }
    resetFacultyNav();
    clearErpNavState();
    setBootstrap(null);
    setMustChangePassword(false);
    setCurrentPassword('');
    setNewPassword('');
    setPassword('');
    setAuthError('');
    setCsrf('');
    window.dispatchEvent(new Event('campusos:auth-changed'));
    window.location.replace('/erp');
  }

  const loadCustomModules = useCallback(async () => {
    try {
      const res = await fetch('/api/faculty/workspace/assigned', { credentials: 'include' });
      if (!res.ok) return;
      const body = (await res.json().catch(() => ({}))) as ApiEnvelope<{ items?: AssignedCustomModule[] }>;
      if (Array.isArray(body.data?.items)) {
        setCustomModules(body.data.items);
      }
    } catch {
      // Non-fatal: dynamic modules refresh on next reload.
    }
  }, []);

  useEffect(() => {
    if (bootstrap) void loadCustomModules();
  }, [bootstrap, loadCustomModules]);

  const navGroups: NavGroupSpec[] = useMemo(() => {
    if (!bootstrap) return [];
    const order: Array<'overview' | 'work' | 'academics' | 'operations'> = ['overview', 'work', 'academics', 'operations'];
    const groups = order.map((group) => ({
      label: GROUP_LABELS[group],
      items: bootstrap.manifest.navigation
        .filter((item) => item.group === group)
        .map((item) => ({
          id: item.id,
          label: item.label,
          icon: RESOURCE_ICONS[item.id],
          badge:
            item.id === 'tasks'
              ? bootstrap.badges.tasks
              : item.id === 'gatepasses'
                ? bootstrap.badges.gatepasses
                : undefined,
        })),
    }));
    if (customModules.length > 0) {
      groups.push({
        label: 'Assigned Modules',
        items: customModules.map((m) => ({
          id: `custom:${m.id}` as FacultyResource,
          label: m.title,
          icon: RESOURCE_ICONS.tasks,
          badge: undefined,
        })),
      });
    }
    if (['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(bootstrap.manifest.highestRole)) {
      groups.push({
        label: 'Department Control',
        items: [{ id: 'hod_control' as FacultyResource, label: 'Dept Management', icon: 'settings', badge: undefined }],
      });
    }
    groups.push({
      label: 'Communication',
      items: [{ id: 'communication' as FacultyResource, label: 'Communication Desk', icon: 'bell', badge: undefined }],
    });
    return groups;
  }, [bootstrap, customModules]);

  if (!authChecked) {
    return (
      <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-muted)' }}>
        Loading Faculty Portal...
      </div>
    );
  }

  if (mustChangePassword) {
    return (
      <SwissAuthCard portalLabel="Faculty Portal">
        <h1>Update temporary password</h1>
        <p>Enter the 10-character temporary password you used to sign in, then choose a new password.</p>
        <form className="login-form" autoComplete="off" onSubmit={(e) => { void handleChangePassword(e); }}>
          <div className="field">
            <label htmlFor="faculty-current-password">Temporary / Current Password</label>
            <input
              id="faculty-current-password"
              className="input"
              required
              type={showTempPasswords ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter 10-char temporary password"
              autoComplete="off"
              name="temp-current-pass"
            />
          </div>
          <div className="field">
            <label htmlFor="faculty-new-password">New Password (min 6 characters)</label>
            <input
              id="faculty-new-password"
              className="input"
              required
              type={showTempPasswords ? 'text' : 'password'}
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Choose a new password"
              autoComplete="new-password"
            />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showTempPasswords}
              onChange={(e) => setShowTempPasswords(e.target.checked)}
            />
            <span>Show passwords</span>
          </label>
          {authError && <div className="login-error" role="alert">{authError}</div>}
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={authBusy}>
            {authBusy ? 'Updating…' : 'Update password'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => { void handleSignOut(); }}>Sign out</button>
        </form>
      </SwissAuthCard>
    );
  }

  if (!bootstrap) {
    if (showRegister) {
      return <FacultyAccountRequestForm onBack={() => setShowRegister(false)} />;
    }
    if (showForgot) {
      return <ForgotCredentialsForm onBack={() => setShowForgot(false)} />;
    }
    return (
      <SwissAuthCard portalLabel="Faculty Portal">
        <h1>Sign in to Faculty Workspace</h1>
        <p>Teachers, HODs, Deans, Class Mentors, and Academic Staff</p>
        <form className="login-form" onSubmit={(e) => { void handleSignIn(e); }}>
          <div className="field">
            <label htmlFor="faculty-loginId">Login ID</label>
            <input
              id="faculty-loginId"
              className="input"
              required
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              placeholder="e.g. RAJESH101"
              autoComplete="username"
            />
          </div>
          <div className="field">
            <label htmlFor="faculty-password">Password</label>
            <input
              id="faculty-password"
              className="input"
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              autoComplete="current-password"
            />
          </div>
          {authError && <div className="login-error" role="alert">{authError}</div>}
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={authBusy}>
            {authBusy ? 'Signing in…' : 'Sign in'}
          </button>
          <button
            type="button"
            className="btn"
            style={{ width: '100%', marginTop: 4 }}
            onClick={() => {
              setAuthError('');
              setShowRegister(true);
            }}
          >
            Create Faculty Account
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ width: '100%', marginTop: 2 }}
            onClick={() => {
              setAuthError('');
              setShowForgot(true);
            }}
          >
            Forgot Login ID / Password?
          </button>
        </form>
      </SwissAuthCard>
    );
  }

  const activeCustomModule = activeNav.startsWith('custom:')
    ? customModules.find((m) => `custom:${m.id}` === activeNav) ?? null
    : null;
  const currentNav =
    activeNav === 'communication' || activeNav === 'hod_control' || activeCustomModule
      ? undefined
      : bootstrap.manifest.navigation.find((item) => item.id === activeNav);

  return (
    <PortalShell
      portalLabel="Faculty Portal"
      breadcrumbRoot={bootstrap.manifest.personaLabel}
      breadcrumbCurrent={
        activeNav === 'communication'
          ? 'Communication Desk'
          : activeNav === 'hod_control'
            ? 'Dept Management'
            : activeCustomModule
              ? activeCustomModule.title
              : (currentNav?.label ?? 'Overview')
      }
      navGroups={navGroups}
      activeNavId={activeNav}
      onSelectNav={(id) => { setActiveNav(id); setSearchQuery(''); }}
      footerTitle={bootstrap.manifest.highestRole.replaceAll('_', ' ')}
      footerCaption={`Rank ${bootstrap.manifest.hierarchyRank} · ${bootstrap.manifest.scopeSummary}`}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Search name or login ID…"
      searchSuggestions={searchSuggestions}
      portalSwitcher={portalSwitcher}
      userName={bootstrap.user.displayName}
      userRole={bootstrap.manifest.personaLabel}
      sidebarExtra={
        <div style={{ padding: '8px 12px' }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{ width: '100%' }}
            onClick={() => {
              setNewLoginIdInput(bootstrap.user.loginId);
              setAccountCurrentPass('');
              setAccountNewPass('');
              setAccountMsg('');
              setAccountErr('');
              setShowAccountModal(true);
            }}
          >
            My Account (ID / Password)
          </button>
        </div>
      }
      onSignOut={() => { void handleSignOut(); }}
      toast={toast}
    >
      {showAccountModal && (
        <DialogModal
          title="My Account Settings"
          subtitle={`Current Login ID: ${bootstrap.user.loginId}`}
          onClose={() => { if (!accountBusy) setShowAccountModal(false); }}
        >
          {accountErr && <InlineNotice tone="error">{accountErr}</InlineNotice>}
          {accountMsg && <InlineNotice tone="info">{accountMsg}</InlineNotice>}
          <form
            className="login-form"
            style={{ marginBottom: 16 }}
            onSubmit={(e) => {
              e.preventDefault();
              setAccountErr('');
              setAccountMsg('');
              setAccountBusy(true);
              void (async () => {
                try {
                  const res = await api<{ loginId: string }>('/auth/update-login-id', {
                    method: 'POST',
                    body: JSON.stringify({ newLoginId: newLoginIdInput }),
                  });
                  setAccountMsg(`Login ID updated to ${res.loginId}.`);
                  showToast(`Login ID updated to ${res.loginId}.`);
                  await loadBootstrap();
                } catch (cause) {
                  setAccountErr(cause instanceof Error ? cause.message : 'Could not update Login ID.');
                } finally {
                  setAccountBusy(false);
                }
              })();
            }}
          >
            <div className="field">
              <label htmlFor="my-new-login-id">Change Login ID / Username</label>
              <input
                id="my-new-login-id"
                className="input"
                required
                minLength={3}
                maxLength={40}
                value={newLoginIdInput}
                onChange={(e) => setNewLoginIdInput(e.target.value)}
                placeholder="e.g. FAC-RAJESH-CS"
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={accountBusy}>
              Save Login ID
            </button>
          </form>
          <form
            className="login-form"
            onSubmit={(e) => {
              e.preventDefault();
              setAccountErr('');
              setAccountMsg('');
              setAccountBusy(true);
              void (async () => {
                try {
                  await api('/auth/change-password', {
                    method: 'POST',
                    body: JSON.stringify({
                      currentPassword: accountCurrentPass,
                      newPassword: accountNewPass,
                    }),
                  });
                  setAccountCurrentPass('');
                  setAccountNewPass('');
                  setAccountMsg('Password updated successfully.');
                  showToast('Password updated successfully.');
                  await loadBootstrap();
                } catch (cause) {
                  setAccountErr(cause instanceof Error ? cause.message : 'Could not update password.');
                } finally {
                  setAccountBusy(false);
                }
              })();
            }}
          >
            <div className="field">
              <label htmlFor="my-curr-pass">Current Password</label>
              <input
                id="my-curr-pass"
                className="input"
                type="password"
                required
                value={accountCurrentPass}
                onChange={(e) => setAccountCurrentPass(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="my-new-pass">New Password (min 6 chars)</label>
              <input
                id="my-new-pass"
                className="input"
                type="password"
                required
                minLength={6}
                value={accountNewPass}
                onChange={(e) => setAccountNewPass(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={accountBusy}>
              Update Password
            </button>
          </form>
          <form
            className="login-form"
            style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border-grid)' }}
            onSubmit={(e) => {
              e.preventDefault();
              setAccountErr('');
              setAccountMsg('');
              setAccountBusy(true);
              void (async () => {
                try {
                  const res = await api<{ preferredNotificationChannel: 'email' | 'whatsapp' | 'sms' | 'in_app' }>(
                    '/auth/update-notification-channel',
                    {
                      method: 'POST',
                      body: JSON.stringify({ channel: notifChannel }),
                    },
                  );
                  setNotifChannel(res.preferredNotificationChannel);
                  setAccountMsg(`Alerts will now be sent only via ${res.preferredNotificationChannel.toUpperCase()}.`);
                  showToast(`Notification channel set to ${res.preferredNotificationChannel.toUpperCase()}.`);
                } catch (cause) {
                  setAccountErr(cause instanceof Error ? cause.message : 'Could not save notification preference.');
                } finally {
                  setAccountBusy(false);
                }
              })();
            }}
          >
            <div className="field">
              <label htmlFor="my-notif-channel">Preferred Alert Channel (only 1 at a time)</label>
              <select
                id="my-notif-channel"
                className="input"
                value={notifChannel}
                onChange={(e) => setNotifChannel(e.target.value as 'email' | 'whatsapp' | 'sms' | 'in_app')}
              >
                <option value="email">Email only</option>
                <option value="whatsapp" disabled>WhatsApp (Currently unavailable)</option>
                <option value="sms" disabled>SMS (Currently unavailable)</option>
                <option value="in_app">In-App only (no external alert)</option>
              </select>
            </div>
            <button type="submit" className="btn btn-sm" disabled={accountBusy}>
              Save Alert Preference
            </button>
          </form>
        </DialogModal>
      )}
      {activeCustomModule && (
        <Suspense fallback={<EmptyState message="Loading assigned module…" />}>
          <DynamicCustomModuleView
            api={api}
            moduleDef={activeCustomModule}
            onToast={showToast}
          />
        </Suspense>
      )}
      {['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'].includes(bootstrap.manifest.highestRole) && (
        <KeepAliveTab active={activeNav === 'hod_control'} visited={isNavVisited('hod_control')}>
          <Suspense fallback={<EmptyState message="Loading Department Management…" />}>
            <HodControlPanel
              api={api}
              csrf={csrf}
              scopeSummary={bootstrap.manifest.scopeSummary}
              highestRole={bootstrap.manifest.highestRole}
              onToast={showToast}
              onModulesChanged={() => { void loadCustomModules(); }}
            />
          </Suspense>
        </KeepAliveTab>
      )}
      <KeepAliveTab active={activeNav === 'communication'} visited={isNavVisited('communication')}>
        <EmbeddedCommDesk mode="faculty" />
      </KeepAliveTab>
      {bootstrap.manifest.navigation.length === 0 && !activeCustomModule && activeNav !== 'hod_control' && activeNav !== 'communication' && (
        <InlineNotice tone="warning" title="No modules assigned">
          The IT Cell Administrator has not enabled any Faculty Portal modules for your role yet.
        </InlineNotice>
      )}
      {bootstrap.manifest.navigation.length > 0 && (
        <>
          <KeepAliveTab active={activeNav === 'dashboard'} visited={isNavVisited('dashboard')}>
            <FacultyDashboardView api={api} manifest={bootstrap.manifest} onNavigate={(id) => setActiveNav(id)} />
          </KeepAliveTab>
          <KeepAliveTab active={activeNav === 'tasks'} visited={isNavVisited('tasks')}>
            <FacultyTasksView api={api} manifest={bootstrap.manifest} currentUserId={bootstrap.user.id} onToast={showToast} />
          </KeepAliveTab>
          <KeepAliveTab active={activeNav === 'directory'} visited={isNavVisited('directory')}>
            <FacultyDirectoryView api={api} searchQuery={searchQuery} manifest={bootstrap.manifest} />
          </KeepAliveTab>
          <KeepAliveTab active={activeNav === 'attendance'} visited={isNavVisited('attendance')}>
            <FacultyAttendanceDesk api={api} manifest={bootstrap.manifest} onToast={showToast} />
          </KeepAliveTab>
          <KeepAliveTab active={activeNav === 'assignments'} visited={isNavVisited('assignments')}>
            <FacultyAssignmentsDesk api={api} manifest={bootstrap.manifest} onToast={showToast} />
          </KeepAliveTab>
          <KeepAliveTab active={activeNav === 'marks'} visited={isNavVisited('marks')}>
            <FacultyMarksDesk api={api} manifest={bootstrap.manifest} onToast={showToast} />
          </KeepAliveTab>
          {(['courses', 'students', 'timetable', 'announcements', 'gatepasses', 'reports'] as const).map((res) => (
            <KeepAliveTab key={res} active={activeNav === res} visited={isNavVisited(res)}>
              <FacultyScopedResourceView
                resource={res}
                api={api}
                manifest={bootstrap.manifest}
                searchQuery={searchQuery}
                onToast={showToast}
              />
            </KeepAliveTab>
          ))}
        </>
      )}
      {!activeCustomModule &&
        activeNav !== 'hod_control' &&
        activeNav !== 'communication' &&
        !ALL_FACULTY_STATIC_NAVS.includes(activeNav) && (
          <EmptyState title="Select a section" description="Choose an authorized workspace section from the sidebar." />
        )}
    </PortalShell>
  );
}
