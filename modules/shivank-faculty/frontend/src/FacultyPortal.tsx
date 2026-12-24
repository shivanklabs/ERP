import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  EmptyState,
  InlineNotice,
  PortalShell,
  SwissAuthCard,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SwissIconName,
} from '../../../../shared/components/src';
import type { FacultyResource, WorkspaceManifest } from '../../shared/contracts';
import { FacultyAssignmentsDesk, FacultyAttendanceDesk, FacultyMarksDesk } from './FacultyAcademicDesks';
import { FacultyDashboardView, FacultyDirectoryView, FacultyScopedResourceView, FacultyTasksView } from './FacultyViews';

type ApiEnvelope<T> = { data: T; error?: string; message?: string };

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

/**
 * Purpose: Render the backend-driven, role-adaptive Faculty Portal shell (HOD, Dean, Principal, Class Mentor, Faculty, Staff, and IT Cell Admin inspection).
 * Inputs: Optional portalSwitcher items from root App.
 * Outputs: Authenticated Swiss Academic PortalShell or SwissAuthCard sign-in screen.
 * Side Effects: Calls /api/auth/me, /api/auth/login, /api/auth/logout, and /api/faculty/bootstrap.
 */
export default function FacultyPortal({ portalSwitcher }: { portalSwitcher?: PortalSwitchOption[] }) {
  const [csrf, setCsrf] = useState('');
  const [authChecked, setAuthChecked] = useState(false);
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [authError, setAuthError] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [activeNav, setActiveNav] = useState<FacultyResource>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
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
    if (!res.ok) throw new Error(body.error || body.message || `Request failed (${res.status})`);
    return body.data;
  }, [csrf]);

  /**
   * Purpose: Fetch CSRF token, verify active session, and load Faculty Portal bootstrap context.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Calls GET /api/auth/csrf, /api/auth/me, and /api/faculty/bootstrap; updates csrf, bootstrap, authError, and authChecked state.
   */
  const loadBootstrap = useCallback(async () => {
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as ApiEnvelope<{ token?: string }>;
      if (csrfRes.ok && csrfBody.data?.token) {
        setCsrf(csrfBody.data.token);
      }

      const meRes = await fetch('/api/auth/me', { credentials: 'include' });
      if (!meRes.ok) {
        setBootstrap(null);
        setAuthChecked(true);
        return;
      }

      const bootRes = await fetch('/api/faculty/bootstrap', { credentials: 'include' });
      const bootBody = (await bootRes.json().catch(() => ({}))) as ApiEnvelope<BootstrapData>;
      if (!bootRes.ok) {
        setAuthError(bootBody.error || 'This account does not have access to the Faculty Portal.');
        setBootstrap(null);
      } else {
        setAuthError('');
        setBootstrap(bootBody.data);
        const firstAllowed = bootBody.data.manifest.navigation[0]?.id ?? 'dashboard';
        setActiveNav((prev) => (bootBody.data.manifest.navigation.some((n) => n.id === prev) ? prev : firstAllowed));
      }
    } catch {
      setAuthError('Unable to reach the Faculty Portal API.');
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
        setAuthError(body.error || 'Invalid credentials.');
        return;
      }
      setPassword('');
      await loadBootstrap();
      window.dispatchEvent(new Event('campusos:auth-changed'));
    } catch {
      setAuthError('Could not sign in. Please try again.');
    }
  }

  async function handleSignOut() {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: csrf ? { 'X-CSRF-Token': csrf } : undefined,
      credentials: 'include',
    }).catch(() => undefined);
    setBootstrap(null);
    setCsrf('');
    window.dispatchEvent(new Event('campusos:auth-changed'));
  }

  const navGroups: NavGroupSpec[] = useMemo(() => {
    if (!bootstrap) return [];
    const order: Array<'overview' | 'work' | 'academics' | 'operations'> = ['overview', 'work', 'academics', 'operations'];
    return order.map((group) => ({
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
  }, [bootstrap]);

  if (!authChecked) {
    return (
      <div style={{ padding: 48, textAlign: 'center', color: 'var(--ink-muted)' }}>
        Loading Faculty Portal...
      </div>
    );
  }

  if (!bootstrap) {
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
              placeholder="e.g. FAC-1A2B3C4D"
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
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>Sign in</button>
        </form>
      </SwissAuthCard>
    );
  }

  const currentNav = bootstrap.manifest.navigation.find((item) => item.id === activeNav);

  return (
    <PortalShell
      portalLabel="Faculty Portal"
      breadcrumbRoot={bootstrap.manifest.personaLabel}
      breadcrumbCurrent={currentNav?.label ?? 'Overview'}
      navGroups={navGroups}
      activeNavId={activeNav}
      onSelectNav={(id) => { setActiveNav(id as FacultyResource); setSearchQuery(''); }}
      footerTitle={bootstrap.manifest.highestRole.replaceAll('_', ' ')}
      footerCaption={`Rank ${bootstrap.manifest.hierarchyRank} · ${bootstrap.manifest.scopeSummary}`}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Search current view"
      portalSwitcher={portalSwitcher}
      userName={bootstrap.user.displayName}
      userRole={bootstrap.manifest.personaLabel}
      onSignOut={() => { void handleSignOut(); }}
      toast={toast}
    >
      {bootstrap.manifest.navigation.length === 0 ? (
        <InlineNotice tone="warning" title="No modules assigned">
          The IT Cell Administrator has not enabled any Faculty Portal modules for your role yet.
        </InlineNotice>
      ) : activeNav === 'dashboard' ? (
        <FacultyDashboardView api={api} manifest={bootstrap.manifest} onNavigate={(id) => setActiveNav(id)} />
      ) : activeNav === 'tasks' ? (
        <FacultyTasksView api={api} manifest={bootstrap.manifest} currentUserId={bootstrap.user.id} onToast={showToast} />
      ) : activeNav === 'directory' ? (
        <FacultyDirectoryView api={api} searchQuery={searchQuery} manifest={bootstrap.manifest} />
      ) : activeNav === 'attendance' ? (
        <FacultyAttendanceDesk api={api} manifest={bootstrap.manifest} onToast={showToast} />
      ) : activeNav === 'assignments' ? (
        <FacultyAssignmentsDesk api={api} manifest={bootstrap.manifest} onToast={showToast} />
      ) : activeNav === 'marks' ? (
        <FacultyMarksDesk api={api} manifest={bootstrap.manifest} onToast={showToast} />
      ) : activeNav ? (
        <FacultyScopedResourceView
          resource={activeNav}
          api={api}
          manifest={bootstrap.manifest}
          searchQuery={searchQuery}
          onToast={showToast}
        />
      ) : (
        <EmptyState title="Select a section" description="Choose an authorized workspace section from the sidebar." />
      )}
    </PortalShell>
  );
}
