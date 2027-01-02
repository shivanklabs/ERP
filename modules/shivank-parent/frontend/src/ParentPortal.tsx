import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  KeepAliveTab,
  PortalShell,
  SectionBlock,
  SwissAuthCard,
  clearErpNavState,
  usePersistedPortalNav,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SearchSuggestionItem,
  type SwissIconName,
} from '../../../../shared/components/src';
import {
  parentRequest,
  type CurrentActor,
  type ParentContextData,
} from './parentApi';
import { GuardianLinkManager } from './components/GuardianLinkManager';
import {
  AllWardsOverviewView,
  ChildAcademicsView,
  ChildAttendanceView,
  ChildFeesView,
  ChildLibraryView,
  ChildOverviewView,
  ChildResultsView,
  GuardianLinksOverviewView,
  ParentInquiriesView,
  ParentNotificationsView,
  ParentProfilePreferencesView,
} from './components/ParentViews';
import './parent.css';

type ParentSection =
  | 'All Wards'
  | 'Overview'
  | 'Attendance'
  | 'Academic Progress'
  | 'Published Results'
  | 'Fee Status'
  | 'Library Summary'
  | 'Notifications'
  | 'Inquiries & PTM'
  | 'Guardian Links'
  | 'Contact Preferences';

const MENU_ITEMS: Array<{
  section: ParentSection;
  icon: SwissIconName;
  group: 'ward' | 'records' | 'account';
}> = [
  { section: 'All Wards', icon: 'users', group: 'ward' },
  { section: 'Overview', icon: 'home', group: 'ward' },
  { section: 'Attendance', icon: 'clock', group: 'ward' },
  { section: 'Academic Progress', icon: 'academics', group: 'ward' },
  { section: 'Published Results', icon: 'exam', group: 'records' },
  { section: 'Fee Status', icon: 'finance', group: 'records' },
  { section: 'Library Summary', icon: 'faculty', group: 'records' },
  { section: 'Notifications', icon: 'bell', group: 'account' },
  { section: 'Inquiries & PTM', icon: 'report', group: 'account' },
  { section: 'Guardian Links', icon: 'audit', group: 'account' },
  { section: 'Contact Preferences', icon: 'settings', group: 'account' },
];

const GUARDIAN_MANAGER_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR']);
const ALL_PARENT_SECTIONS: readonly ParentSection[] = MENU_ITEMS.map((item) => item.section);

/**
 * Purpose: Compute 1-2 uppercase initials from a user display name for child switcher chips.
 * Inputs: Full name string.
 * Outputs: Initials string.
 * Side Effects: None.
 */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Purpose: Render a mandatory password-change form when a newly provisioned parent signs in with a temporary password.
 * Inputs: CSRF token, onChanged callback, and onSignOut callback.
 * Outputs: Password change screen JSX wrapped in SwissAuthCard.
 * Side Effects: Submits POST /api/auth/change-password.
 */
function ParentPasswordChange({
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

  /**
   * Purpose: Submit the password update request after client-side confirmation matching.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls /api/auth/change-password and triggers session refresh.
   */
  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await parentRequest('/auth/change-password', csrf, {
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
    <SwissAuthCard portalLabel="Parent Portal" mark="P">
      <h1>Set a new password</h1>
      <p>Replace your temporary guardian password before viewing your ward’s portal.</p>
      <form className="login-form" onSubmit={handleSubmit}>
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
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Updating…' : 'Update password'}
        </button>
        <button type="button" className="btn" onClick={onSignOut}>Sign out</button>
      </form>
    </SwissAuthCard>
  );
}

/**
 * Purpose: Main Parent Portal shell supporting read-only multi-child guardian views and authorized staff guardian-link verification on the Swiss Academic Design System.
 * Inputs: Optional onSwitchToAdmin callback and optional portalSwitcher options for topbar integration.
 * Outputs: Full Parent Portal React UI.
 * Side Effects: Manages session auth, CSRF token, selected ward state, and API queries.
 */
export default function ParentPortal({
  onSwitchToAdmin,
  portalSwitcher,
}: {
  onSwitchToAdmin?: () => void;
  portalSwitcher?: PortalSwitchOption[];
}) {
  const [csrf, setCsrf] = useState('');
  const [actor, setActor] = useState<CurrentActor | null>(null);
  const [context, setContext] = useState<ParentContextData | null>(null);
  const [contextError, setContextError] = useState('');
  const [loadingSession, setLoadingSession] = useState(true);

  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  const {
    activeTab: section,
    setActiveTab: setSection,
    isVisited: isSectionVisited,
    resetNav: resetParentNav,
  } = usePersistedPortalNav<ParentSection>('parent-portal', 'Overview', ALL_PARENT_SECTIONS, 6);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [query, setQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<SearchSuggestionItem[]>([]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!actor || trimmed.length < 1) {
      setSearchSuggestions([]);
      return;
    }
    const isStaffManager = actor.assignments.some((a) => GUARDIAN_MANAGER_ROLES.has(a.role));
    if (!isStaffManager) {
      setSearchSuggestions([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed });
      void fetch(`/api/parent/guardian-links/candidates?${params.toString()}`, { credentials: 'include' })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: {
          students?: Array<{ id?: string; _id?: string; fullName: string; studentId: string; rollNumber?: string }>;
          parents?: Array<{ id?: string; _id?: string; displayName: string; loginId: string }>;
        } | null) => {
          if (!active || !payload) return;
          const studentItems: SearchSuggestionItem[] = (payload.students ?? []).slice(0, 4).map((s) => ({
            id: `stu-${s.id ?? s._id ?? s.studentId}`,
            label: s.fullName,
            code: s.studentId,
            meta: s.rollNumber ? `Student • Roll ${s.rollNumber}` : 'Student',
            searchValue: s.studentId,
          }));
          const parentItems: SearchSuggestionItem[] = (payload.parents ?? []).slice(0, 4).map((p) => ({
            id: `par-${p.id ?? p._id ?? p.loginId}`,
            label: p.displayName,
            code: p.loginId,
            meta: 'Parent / Guardian',
            searchValue: p.loginId,
          }));
          setSearchSuggestions([...studentItems, ...parentItems]);
        })
        .catch(() => {
          if (active) setSearchSuggestions([]);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [actor, query]);
  const [refresh, setRefresh] = useState(0);

  const refreshSession = useCallback(async () => {
    setLoadingSession(true);
    setContextError('');
    try {
      const token = await parentRequest<{ token: string }>('/auth/csrf', '');
      setCsrf(token.token);
      const currentActor = await parentRequest<CurrentActor>('/auth/me', token.token);
      setActor(currentActor);

      const hasParentRole = currentActor.assignments.some((a) => a.role === 'PARENT');
      if (hasParentRole && !currentActor.mustChangePassword) {
        try {
          const ctx = await parentRequest<ParentContextData>('/parent/context', token.token);
          setContext(ctx);
          setSelectedStudentId((prev) =>
            prev && ctx.verifiedChildren.some((c) => c.studentId === prev)
              ? prev
              : ctx.verifiedChildren[0]?.studentId ?? '',
          );
        } catch (cause) {
          setContext(null);
          setContextError(cause instanceof Error ? cause.message : 'Unable to load guardian profile.');
        }
      } else {
        setContext(null);
      }
    } catch {
      setActor(null);
      setContext(null);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  /**
   * Purpose: Authenticate a guardian or staff user into the shared ERP session.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/auth/login and refreshes session state.
   */
  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError('');
    try {
      const freshToken = await parentRequest<{ token: string }>('/auth/csrf', '');
      setCsrf(freshToken.token);
      await parentRequest('/auth/login', freshToken.token, {
        method: 'POST',
        body: JSON.stringify({ loginId, password }),
      });
      setPassword('');
      await refreshSession();
      window.dispatchEvent(new Event('campusos:auth-changed'));
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause.message : 'Sign in failed.');
    } finally {
      setLoginBusy(false);
    }
  }

  /**
   * Purpose: Sign out the current ERP session cleanly and reset local portal state.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/auth/logout.
   */
  async function handleLogout() {
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as { data?: { token?: string } };
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      await parentRequest('/auth/logout', activeCsrf, { method: 'POST' });
    } finally {
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
      resetParentNav();
      clearErpNavState();
      setActor(null);
      setContext(null);
      setSection('Overview');
      window.dispatchEvent(new Event('campusos:auth-changed'));
      window.location.replace('/erp');
    }
  }

  if (loadingSession) {
    return (
      <SwissAuthCard portalLabel="Parent Portal" mark="P">
        <p>Checking your secure guardian session…</p>
      </SwissAuthCard>
    );
  }

  if (!actor) {
    return (
      <SwissAuthCard portalLabel="Parent Portal" mark="P">
        <h1>Parent &amp; Guardian Sign In</h1>
        <p>Sign in with your verified guardian login ID to view your ward’s academic progress, attendance, results, and fee status.</p>
        <form className="login-form" onSubmit={handleLogin}>
          <FormField label="Login ID">
            <input id="parent-loginId" className="input" autoComplete="username" value={loginId} onChange={(e) => setLoginId(e.target.value)} required />
          </FormField>
          <FormField label="Password">
            <input id="parent-password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </FormField>
          {loginError && <div className="login-error" role="alert">{loginError}</div>}
          <button type="submit" className="btn btn-primary" disabled={loginBusy}>
            {loginBusy ? 'Signing in…' : 'Sign in securely'}
          </button>
        </form>
        <div className="helper">Guardian accounts are provisioned and verified by college administration or your ward’s Class Mentor.</div>
      </SwissAuthCard>
    );
  }

  if (actor.mustChangePassword) {
    return <ParentPasswordChange csrf={csrf} onChanged={() => void refreshSession()} onSignOut={() => void handleLogout()} />;
  }

  const isParent = actor.assignments.some((a) => a.role === 'PARENT');
  const isStaffManager = actor.assignments.some((a) => GUARDIAN_MANAGER_ROLES.has(a.role));

  if (!isParent && isStaffManager) {
    const staffNavGroups: NavGroupSpec[] = [
      {
        label: 'Administration',
        items: [{ id: 'Guardian Links', label: 'Guardian Links', icon: 'audit' }],
      },
    ];

    const fallbackSwitcher: PortalSwitchOption[] | undefined =
      portalSwitcher ??
      (onSwitchToAdmin && actor.assignments.some((a) => ['IT_CELL_ADMIN', 'PRINCIPAL'].includes(a.role))
        ? [{ id: 'admin', label: 'Admin Console', onClick: onSwitchToAdmin }]
        : undefined);

    return (
      <PortalShell
        portalLabel="Parent Portal"
        brandMark="P"
        breadcrumbRoot="Parent Portal"
        breadcrumbCurrent="Guardian Verification"
        navGroups={staffNavGroups}
        activeNavId="Guardian Links"
        onSelectNav={() => undefined}
        footerTitle={actor.displayName}
        footerCaption="Guardian verification"
        searchQuery={query}
        onSearchChange={setQuery}
        searchPlaceholder="Search parent/student name or ID…"
        searchSuggestions={searchSuggestions}
        portalSwitcher={fallbackSwitcher}
        userName={actor.displayName}
        userRole={actor.assignments[0]?.role.replaceAll('_', ' ') ?? 'STAFF'}
        onSignOut={() => void handleLogout()}
      >
        <GuardianLinkManager csrf={csrf} query={query} />
      </PortalShell>
    );
  }

  if (!isParent) {
    return (
      <SwissAuthCard portalLabel="Parent Portal" mark="P">
        <h1>Parent access unavailable</h1>
        <p>Your account does not hold a PARENT guardian role or guardian verification authority.</p>
        <button type="button" className="btn" onClick={() => void handleLogout()}>Sign out</button>
      </SwissAuthCard>
    );
  }

  const verifiedChildren = context?.verifiedChildren ?? [];
  const activeChild = verifiedChildren.find((c) => c.studentId === selectedStudentId) ?? verifiedChildren[0] ?? null;

  const navGroups: NavGroupSpec[] = [
    {
      label: 'Ward Progress',
      items: MENU_ITEMS.filter((i) => i.group === 'ward').map((i) => ({ id: i.section, label: i.section, icon: i.icon })),
    },
    {
      label: 'Records & Finance',
      items: MENU_ITEMS.filter((i) => i.group === 'records').map((i) => ({ id: i.section, label: i.section, icon: i.icon })),
    },
    {
      label: 'Guardian Account',
      items: MENU_ITEMS.filter((i) => i.group === 'account').map((i) => ({
        id: i.section,
        label: i.section,
        icon: i.icon,
        badge: i.section === 'Notifications' ? context?.unreadNotifications ?? 0 : undefined,
      })),
    },
  ];

  return (
    <PortalShell
      portalLabel="Parent Portal"
      brandMark="P"
      breadcrumbRoot="Parent Portal"
      breadcrumbCurrent={section}
      navGroups={navGroups}
      activeNavId={section}
      onSelectNav={(id) => setSection(id as ParentSection)}
      footerTitle={context?.parentProfile.parentProfileId ?? 'Parent Portal'}
      footerCaption="Read-only guardian mode"
      portalSwitcher={portalSwitcher}
      onNotificationsClick={() => setSection('Notifications')}
      hasUnreadNotifications={(context?.unreadNotifications ?? 0) > 0}
      userName={actor.displayName}
      userRole="VERIFIED GUARDIAN"
      onSignOut={() => void handleLogout()}
    >
      {contextError && <InlineNotice tone="warning">{contextError}</InlineNotice>}

      {verifiedChildren.length > 0 &&
        section !== 'All Wards' &&
        section !== 'Notifications' &&
        section !== 'Inquiries & PTM' &&
        section !== 'Guardian Links' &&
        section !== 'Contact Preferences' && (
          <div className="child-switcher" role="tablist" aria-label="Select verified child">
            {verifiedChildren.map((child) => (
              <button
                type="button"
                key={child.studentId}
                role="tab"
                aria-selected={activeChild?.studentId === child.studentId}
                className={`child-chip ${activeChild?.studentId === child.studentId ? 'active' : ''}`}
                onClick={() => setSelectedStudentId(child.studentId)}
              >
                <div className="child-chip-avatar">{initials(child.fullName)}</div>
                <div>
                  <div className="child-chip-name">{child.fullName}</div>
                  <div className="child-chip-meta tabular-nums">
                    {child.rollNumber} · {child.classId} · Sem {child.semester}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

      {context &&
        verifiedChildren.length === 0 &&
        section !== 'Guardian Links' &&
        section !== 'Notifications' &&
        section !== 'Contact Preferences' && (
          <SectionBlock title="No verified student links yet" caption={context.parentProfile.parentProfileId}>
            <EmptyState
              message="No verified student links yet"
              detail="Your guardian profile does not have an active verified student link yet. Check the Guardian Links tab for pending verification details."
            />
            <div style={{ textAlign: 'center', paddingBottom: 16 }}>
              <button type="button" className="btn btn-primary" onClick={() => setSection('Guardian Links')}>
                View Guardian Links
              </button>
            </div>
          </SectionBlock>
        )}

      <KeepAliveTab active={section === 'All Wards'} visited={isSectionVisited('All Wards')}>
        <AllWardsOverviewView
          refresh={refresh}
          onSelectChild={(id) => {
            setSelectedStudentId(id);
            setSection('Overview');
          }}
        />
      </KeepAliveTab>
      {activeChild && (
        <>
          <KeepAliveTab active={section === 'Overview'} visited={isSectionVisited('Overview')}>
            <ChildOverviewView child={activeChild} refresh={refresh} onNavigate={(next) => setSection(next as ParentSection)} />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Attendance'} visited={isSectionVisited('Attendance')}>
            <ChildAttendanceView child={activeChild} refresh={refresh} />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Academic Progress'} visited={isSectionVisited('Academic Progress')}>
            <ChildAcademicsView child={activeChild} refresh={refresh} />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Published Results'} visited={isSectionVisited('Published Results')}>
            <ChildResultsView child={activeChild} refresh={refresh} />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Fee Status'} visited={isSectionVisited('Fee Status')}>
            <ChildFeesView child={activeChild} refresh={refresh} />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Library Summary'} visited={isSectionVisited('Library Summary')}>
            <ChildLibraryView child={activeChild} refresh={refresh} />
          </KeepAliveTab>
        </>
      )}
      {context && (
        <>
          <KeepAliveTab active={section === 'Notifications'} visited={isSectionVisited('Notifications')}>
            <ParentNotificationsView
              csrf={csrf}
              context={context}
              refresh={refresh}
              onAcknowledged={() => {
                setRefresh((val) => val + 1);
                void refreshSession();
              }}
            />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Inquiries & PTM'} visited={isSectionVisited('Inquiries & PTM')}>
            <ParentInquiriesView
              csrf={csrf}
              context={context}
              refresh={refresh}
              onSubmitted={() => setRefresh((val) => val + 1)}
            />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Guardian Links'} visited={isSectionVisited('Guardian Links')}>
            <GuardianLinksOverviewView context={context} />
          </KeepAliveTab>
          <KeepAliveTab active={section === 'Contact Preferences'} visited={isSectionVisited('Contact Preferences')}>
            <ParentProfilePreferencesView
              csrf={csrf}
              context={context}
              onUpdated={() => {
                setRefresh((val) => val + 1);
                void refreshSession();
              }}
            />
          </KeepAliveTab>
        </>
      )}
    </PortalShell>
  );
}
