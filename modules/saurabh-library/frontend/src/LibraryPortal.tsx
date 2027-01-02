import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  KeepAliveTab,
  PortalShell,
  StatStrip,
  SwissAuthCard,
  clearErpNavState,
  usePersistedPortalNav,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SearchSuggestionItem,
} from '../../../../shared/components/src';
import {
  CirculationDeskView,
  DepartmentLibrariansView,
  DepartmentRequestsView,
  formatShortDate,
  LibrarianOverviewView,
  LibraryField,
  LibraryHeading,
  LibraryModal,
  LibraryPill,
  ManageBooksView,
} from './LibrarianDeskViews';
import { ManageOnlineResourcesView, OnlineResourcesBrowseView } from './OnlineResourceViews';
import { LibrarianPolicyClearanceView, MyAlertsView, MyClearanceView } from './LibraryExtrasViews';
import { EmbeddedCommDesk } from '../../../communication/frontend/src/EmbeddedCommDesk';
import {
  libraryRequest,
  type CatalogBook,
  type CurrentUser,
  type LibraryContextData,
  type MyIssuesData,
  type MyRequestRecord,
} from './libraryApi';

type LibrarySection =
  | 'Catalog'
  | 'Online Resources'
  | 'My Issued Books'
  | 'My Requests'
  | 'Alerts'
  | 'Communication'
  | 'No-Dues Clearance'
  | 'Department Overview'
  | 'Manage Books'
  | 'Online Resources & Mapping'
  | 'Circulation & Fines'
  | 'Department Requests'
  | 'Policy & Clearance'
  | 'Faculty Subject Notes'
  | 'Department Librarians';

const ALL_LIBRARY_SECTIONS: readonly LibrarySection[] = [
  'Catalog',
  'Online Resources',
  'My Issued Books',
  'My Requests',
  'Alerts',
  'Communication',
  'No-Dues Clearance',
  'Department Overview',
  'Manage Books',
  'Online Resources & Mapping',
  'Circulation & Fines',
  'Department Requests',
  'Policy & Clearance',
  'Faculty Subject Notes',
  'Department Librarians',
];

/**
 * Purpose: Main Library Portal entry component providing borrower self-service, cross-department catalog, librarian desk, and Dean/Admin appointment views.
 * Inputs: optional onSwitchToAdmin callback to switch to Administration console when user has admin roles.
 * Outputs: Full Library Portal React UI.
 * Side Effects: Manages session auth, CSRF tokens, and library API requests.
 */
export default function LibraryPortal({
  onSwitchToAdmin,
  portalSwitcher,
}: {
  onSwitchToAdmin?: () => void;
  portalSwitcher?: PortalSwitchOption[];
}) {
  const [csrf, setCsrf] = useState('');
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [context, setContext] = useState<LibraryContextData | null>(null);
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
    resetNav: resetLibraryNav,
  } = usePersistedPortalNav<LibrarySection>('library-portal', 'Catalog', ALL_LIBRARY_SECTIONS, 6);
  const [activeDeptId, setActiveDeptId] = useState('');
  const [query, setQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<SearchSuggestionItem[]>([]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!context || trimmed.length < 1) {
      setSearchSuggestions([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed, limit: '8', page: '1' });
      void fetch(`/api/library/catalog?${params.toString()}`, { credentials: 'include' })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { items?: CatalogBook[] } | null) => {
          if (!active || !Array.isArray(payload?.items)) return;
          setSearchSuggestions(
            payload.items.slice(0, 8).map((book) => ({
              id: book._id,
              label: book.title,
              code: book.accessionCode,
              meta: [book.author, book.isbn ? `ISBN: ${book.isbn}` : '', book.category].filter(Boolean).join(' • '),
              searchValue: book.accessionCode || book.title,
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
  }, [context, query]);
  const [toast, setToast] = useState('');
  const [dataRefresh, setDataRefresh] = useState(0);
  const [unreadAlerts, setUnreadAlerts] = useState(0);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 3400);
  }, []);

  const loadContext = useCallback(async (token: string) => {
    try {
      const [data, alertSummary] = await Promise.all([
        libraryRequest<LibraryContextData>('/library/context', token),
        libraryRequest<{ unreadCount: number }>('/library/my/alerts', token).catch(() => ({ unreadCount: 0 })),
      ]);
      setContext(data);
      setUnreadAlerts(alertSummary.unreadCount);
      setContextError('');
      setActiveDeptId((prev) => {
        const allowed = [...new Set([...data.capabilities.managedDepartmentIds, ...(data.capabilities.facultyDepartmentIds ?? [])])];
        if (prev && allowed.includes(prev)) return prev;
        return data.capabilities.managedDepartmentIds[0] ?? data.capabilities.facultyDepartmentIds?.[0] ?? '';
      });
    } catch (cause) {
      setContext(null);
      setContextError(cause instanceof Error ? cause.message : 'Unable to load library portal.');
    }
  }, []);

  const refreshSession = useCallback(async () => {
    const token = await libraryRequest<{ token: string }>('/auth/csrf', '');
    setCsrf(token.token);
    try {
      const me = await libraryRequest<CurrentUser>('/auth/me', token.token);
      setUser(me);
      if (!me.mustChangePassword) {
        await loadContext(token.token);
      }
    } catch {
      setUser(null);
      setContext(null);
    } finally {
      setLoadingSession(false);
    }
  }, [loadContext]);

  useEffect(() => {
    void refreshSession().catch(() => setLoadingSession(false));
  }, [refreshSession]);

  /**
   * Purpose: Authenticate user against shared /api/auth/login and refresh library context.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Signs in session cookie and loads user/library context.
   */
  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError('');
    try {
      const freshToken = await libraryRequest<{ token: string }>('/auth/csrf', '');
      setCsrf(freshToken.token);
      await libraryRequest('/auth/login', freshToken.token, {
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
   * Purpose: Destroy active user session and reset Library Portal state.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/auth/logout and clears local state.
   */
  async function handleLogout() {
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as { data?: { token?: string } };
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      await libraryRequest('/auth/logout', activeCsrf, { method: 'POST' });
    } finally {
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
      resetLibraryNav();
      clearErpNavState();
      setUser(null);
      setContext(null);
      setSection('Catalog');
      window.dispatchEvent(new Event('campusos:auth-changed'));
      window.location.replace('/erp');
    }
  }

  /**
   * Purpose: Trigger toast feedback and refresh active views after a mutation.
   * Inputs: message toast message.
   * Outputs: None.
   * Side Effects: Updates toast and increments refresh counter.
   */
  function afterChange(message: string) {
    flash(message);
    setDataRefresh((value) => value + 1);
  }

  /**
   * Purpose: Navigate to a Library Portal section and reset search input on mobile/desktop.
   * Inputs: next target LibrarySection.
   * Outputs: None.
   * Side Effects: Updates section, clears query, closes mobile sidebar.
   */
  function changeSection(next: LibrarySection) {
    setSection(next);
    setQuery('');
  }

  if (loadingSession) {
    return (
      <SwissAuthCard portalLabel="Library Portal" mark="L">
        <p>Checking your secure session…</p>
      </SwissAuthCard>
    );
  }

  if (!user) {
    return (
      <SwissAuthCard portalLabel="Library Portal" mark="L">
        <h1>Library Sign In</h1>
        <p>Sign in with your college Login ID to browse books, borrow across departments, or manage your department library.</p>
        <form className="login-form" onSubmit={handleLogin}>
          <div className="field">
            <label htmlFor="libLoginId">Login ID</label>
            <input
              className="input"
              id="libLoginId"
              autoComplete="username"
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="libPassword">Password</label>
            <input
              className="input"
              id="libPassword"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {loginError && (
            <div className="login-error" role="alert">
              {loginError}
            </div>
          )}
          <button className="btn btn-primary" type="submit" disabled={loginBusy}>
            {loginBusy ? 'Signing in…' : 'Sign in securely'}
          </button>
          {onSwitchToAdmin && (
            <button type="button" className="btn" onClick={onSwitchToAdmin}>
              Go to Administration Sign In
            </button>
          )}
        </form>
      </SwissAuthCard>
    );
  }

  if (user.mustChangePassword) {
    return <LibraryPasswordChange csrf={csrf} onChanged={() => void refreshSession()} onSignOut={() => void handleLogout()} />;
  }

  if (!context) {
    return (
      <SwissAuthCard portalLabel="Library Portal" mark="L">
        <h1>Library access unavailable</h1>
        <p>{contextError || 'Your account cannot access the Library Portal right now.'}</p>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => void handleLogout()}>
            Sign out
          </button>
          {onSwitchToAdmin && (
            <button className="btn btn-primary" onClick={onSwitchToAdmin}>
              Administration
            </button>
          )}
        </div>
      </SwissAuthCard>
    );
  }

  const canSwitchAdmin =
    Boolean(onSwitchToAdmin) &&
    user.assignments.some((entry) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'].includes(entry.role));

  const managedDepartments = context.departments.filter((dept) => context.capabilities.managedDepartmentIds.includes(dept._id));
  const facultyDepartments = context.departments.filter((dept) =>
    (context.capabilities.facultyDepartmentIds ?? []).includes(dept._id),
  );
  const activeDept = managedDepartments.find((dept) => dept._id === activeDeptId) ?? managedDepartments[0] ?? null;
  const activeFacultyDept = facultyDepartments.find((dept) => dept._id === activeDeptId) ?? facultyDepartments[0] ?? null;
  const isItCellAdmin = user.assignments.some((entry) => entry.role === 'IT_CELL_ADMIN');
  const topRole = isItCellAdmin
    ? 'IT CELL ADMIN'
    : context.capabilities.isLibrarian
      ? 'FACULTY LIBRARIAN'
      : (user.assignments[0]?.role?.replaceAll('_', ' ') ?? 'MEMBER');

  const navGroups: NavGroupSpec[] = [
    {
      label: 'Borrow & Explore',
      items: [
        { id: 'Catalog', label: 'Catalog', icon: 'academics' },
        { id: 'Online Resources', label: 'Online Resources', icon: 'faculty' },
        { id: 'My Issued Books', label: 'My Issued Books', icon: 'refresh' },
        { id: 'My Requests', label: 'My Requests', icon: 'clock' },
        { id: 'Alerts', label: 'Alerts', icon: 'bell', badge: unreadAlerts },
        { id: 'Communication', label: 'Communication', icon: 'users' },
        { id: 'No-Dues Clearance', label: 'No-Dues Clearance', icon: 'check' },
      ],
    },
    ...(context.capabilities.isLibrarian
      ? [
          {
            label: 'Librarian Desk',
            items: [
              { id: 'Department Overview', label: 'Department Overview', icon: 'home' as const },
              { id: 'Manage Books', label: 'Manage Books', icon: 'department' as const },
              { id: 'Online Resources & Mapping', label: 'Online Resources & Mapping', icon: 'academics' as const },
              { id: 'Circulation & Fines', label: 'Circulation & Fines', icon: 'finance' as const },
              { id: 'Department Requests', label: 'Department Requests', icon: 'exam' as const },
              { id: 'Policy & Clearance', label: 'Policy & Clearance', icon: 'settings' as const },
            ],
          },
        ]
      : []),
    ...(context.capabilities.isFacultyPublisher && !context.capabilities.isLibrarian && activeFacultyDept
      ? [
          {
            label: 'Faculty Notes',
            items: [{ id: 'Faculty Subject Notes', label: 'Subject Notes & Material', icon: 'faculty' as const }],
          },
        ]
      : []),
    {
      label: 'Governance',
      items: [{ id: 'Department Librarians', label: 'Department Librarians', icon: 'users' }],
    },
  ];

  const resolvedSwitcher: PortalSwitchOption[] | undefined =
    portalSwitcher ??
    (canSwitchAdmin && onSwitchToAdmin ? [{ id: 'admin', label: 'Admin Console', onClick: onSwitchToAdmin }] : undefined);

  const deptSelectorExtra =
    context.capabilities.isLibrarian && managedDepartments.length > 1 ? (
      <div style={{ padding: '8px 4px 0' }}>
        <div className="nav-label" style={{ paddingLeft: 4 }}>Managed Department</div>
        <select
          className="input"
          style={{ width: '100%', height: 32, fontSize: 11 }}
          value={activeDept?._id ?? ''}
          onChange={(e) => setActiveDeptId(e.target.value)}
        >
          {managedDepartments.map((dept) => (
            <option key={dept._id} value={dept._id}>
              {dept.name}
            </option>
          ))}
        </select>
      </div>
    ) : undefined;

  return (
    <PortalShell
      portalLabel="Library Portal"
      brandMark="L"
      breadcrumbRoot="Library"
      breadcrumbCurrent={section}
      navGroups={navGroups}
      activeNavId={section}
      onSelectNav={(id) => changeSection(id as LibrarySection)}
      sidebarExtra={deptSelectorExtra}
      footerTitle={`Overdue fine: ₹${context.policy.fineRatePerDay}/day`}
      footerCaption={`Default ${context.policy.defaultLoanDays}d · Cross-dept enabled`}
      searchQuery={query}
      onSearchChange={setQuery}
      searchPlaceholder="Search title, author, code, ISBN…"
      searchSuggestions={searchSuggestions}
      portalSwitcher={resolvedSwitcher}
      onNotificationsClick={() => changeSection('Alerts')}
      hasUnreadNotifications={unreadAlerts > 0}
      userName={user.displayName}
      userRole={topRole}
      onSignOut={() => void handleLogout()}
      toast={toast}
    >
      <KeepAliveTab active={section === 'Catalog'} visited={isSectionVisited('Catalog')}>
        <CatalogView
          csrf={csrf}
          context={context}
          query={query}
          refresh={dataRefresh}
          onRequested={afterChange}
        />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Online Resources'} visited={isSectionVisited('Online Resources')}>
        <OnlineResourcesBrowseView
          csrf={csrf}
          context={context}
          query={query}
          refresh={dataRefresh}
        />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'My Issued Books'} visited={isSectionVisited('My Issued Books')}>
        <MyIssuesView csrf={csrf} refresh={dataRefresh} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'My Requests'} visited={isSectionVisited('My Requests')}>
        <MyRequestsView csrf={csrf} refresh={dataRefresh} onChanged={afterChange} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Alerts'} visited={isSectionVisited('Alerts')}>
        <MyAlertsView csrf={csrf} refresh={dataRefresh} onUnreadChange={setUnreadAlerts} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Communication'} visited={isSectionVisited('Communication')}>
        <EmbeddedCommDesk mode="cell" cellTarget="LIBRARY" title="Library Communication Desk" />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'No-Dues Clearance'} visited={isSectionVisited('No-Dues Clearance')}>
        <MyClearanceView csrf={csrf} refresh={dataRefresh} />
      </KeepAliveTab>
      {activeDept && (
        <KeepAliveTab active={section === 'Department Overview'} visited={isSectionVisited('Department Overview')}>
          <LibrarianOverviewView
            csrf={csrf}
            departmentId={activeDept._id}
            departmentName={activeDept.name}
            refresh={dataRefresh}
            onNavigate={(nextTab) => changeSection(nextTab)}
          />
        </KeepAliveTab>
      )}
      {activeDept && (
        <KeepAliveTab active={section === 'Manage Books'} visited={isSectionVisited('Manage Books')}>
          <ManageBooksView
            csrf={csrf}
            departmentId={activeDept._id}
            departmentName={activeDept.name}
            query={query}
            refresh={dataRefresh}
            onChanged={afterChange}
          />
        </KeepAliveTab>
      )}
      {activeDept && (
        <KeepAliveTab active={section === 'Online Resources & Mapping'} visited={isSectionVisited('Online Resources & Mapping')}>
          <ManageOnlineResourcesView
            csrf={csrf}
            context={context}
            departmentId={activeDept._id}
            departmentName={activeDept.name}
            query={query}
            refresh={dataRefresh}
            onChanged={afterChange}
          />
        </KeepAliveTab>
      )}
      {activeDept && (
        <KeepAliveTab active={section === 'Circulation & Fines'} visited={isSectionVisited('Circulation & Fines')}>
          <CirculationDeskView
            csrf={csrf}
            departmentId={activeDept._id}
            departmentName={activeDept.name}
            query={query}
            refresh={dataRefresh}
            onChanged={afterChange}
          />
        </KeepAliveTab>
      )}
      {activeDept && (
        <KeepAliveTab active={section === 'Department Requests'} visited={isSectionVisited('Department Requests')}>
          <DepartmentRequestsView
            csrf={csrf}
            departmentId={activeDept._id}
            departmentName={activeDept.name}
            refresh={dataRefresh}
            onChanged={afterChange}
          />
        </KeepAliveTab>
      )}
      {activeDept && (
        <KeepAliveTab active={section === 'Policy & Clearance'} visited={isSectionVisited('Policy & Clearance')}>
          <LibrarianPolicyClearanceView
            csrf={csrf}
            departmentId={activeDept._id}
            departmentName={activeDept.name}
            refresh={dataRefresh}
            onChanged={afterChange}
          />
        </KeepAliveTab>
      )}
      {activeFacultyDept && (
        <KeepAliveTab active={section === 'Faculty Subject Notes'} visited={isSectionVisited('Faculty Subject Notes')}>
          <ManageOnlineResourcesView
            csrf={csrf}
            context={context}
            departmentId={activeFacultyDept._id}
            departmentName={activeFacultyDept.name}
            query={query}
            refresh={dataRefresh}
            onChanged={afterChange}
            mode="faculty"
          />
        </KeepAliveTab>
      )}
      <KeepAliveTab active={section === 'Department Librarians'} visited={isSectionVisited('Department Librarians')}>
        <DepartmentLibrariansView
          csrf={csrf}
          context={context}
          onReloadContext={() => loadContext(csrf)}
          onChanged={afterChange}
        />
      </KeepAliveTab>
    </PortalShell>
  );
}

/**
 * Purpose: Enforce temporary password replacement on first login inside Library Portal.
 * Inputs: csrf CSRF token, onChanged callback, onSignOut callback.
 * Outputs: Password update form JSX.
 * Side Effects: Calls POST /api/auth/change-password.
 */
function LibraryPasswordChange({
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
   * Purpose: Submit password update form after matching confirmation password.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls /auth/change-password and triggers onChanged.
   */
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await libraryRequest('/auth/change-password', csrf, {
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
    <SwissAuthCard portalLabel="Library Portal" mark="L">
      <h1>Set a new password</h1>
      <p>Your temporary password must be replaced before using the Library Portal.</p>
      <form className="login-form" onSubmit={submit}>
        <LibraryField label="Temporary password">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
        </LibraryField>
        <LibraryField label="New password">
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={6}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <span className="helper">Use at least 6 characters.</span>
        </LibraryField>
        <LibraryField label="Confirm new password">
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
        </LibraryField>
        {error && (
          <div className="login-error" role="alert">
            {error}
          </div>
        )}
        <button className="btn btn-primary" disabled={saving}>
          {saving ? 'Updating…' : 'Update password'}
        </button>
        <button type="button" className="btn" onClick={onSignOut}>
          Sign out
        </button>
      </form>
    </SwissAuthCard>
  );
}

/**
 * Purpose: Render cross-department book catalog with filters and borrow request modal.
 * Inputs: csrf CSRF token, context LibraryContextData, query search string, refresh counter, onRequested toast callback.
 * Outputs: Catalog JSX element.
 * Side Effects: Fetches GET /library/catalog and submits POST /library/requests.
 */
function CatalogView({
  csrf,
  context,
  query,
  refresh,
  onRequested,
}: {
  csrf: string;
  context: LibraryContextData;
  query: string;
  refresh: number;
  onRequested: (message: string) => void;
}) {
  const [items, setItems] = useState<CatalogBook[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [departmentId, setDepartmentId] = useState('');
  const [category, setCategory] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [requestBook, setRequestBook] = useState<CatalogBook | null>(null);
  const [requestedDays, setRequestedDays] = useState('14');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (query.trim()) params.set('q', query.trim());
      if (departmentId) params.set('departmentId', departmentId);
      if (category) params.set('category', category);
      if (availableOnly) params.set('availableOnly', 'true');
      const result = await libraryRequest<{ items: CatalogBook[]; total: number; pages: number; categories: string[] }>(
        `/library/catalog?${params}`,
        csrf,
      );
      setItems(result.items);
      setTotal(result.total);
      setPages(result.pages);
      setCategories(result.categories);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load catalog.');
    } finally {
      setLoading(false);
    }
  }, [csrf, page, query, departmentId, category, availableOnly]);

  useEffect(() => {
    setPage(1);
  }, [query, departmentId, category, availableOnly]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Submit a cross-department borrow request for the selected catalog book.
   * Inputs: event FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/requests and closes modal.
   */
  async function submitRequest(event: FormEvent) {
    event.preventDefault();
    if (!requestBook) return;
    setSubmitting(true);
    try {
      const created = await libraryRequest<{ requestCode: string; requestType?: 'borrow' | 'waitlist' }>('/library/requests', csrf, {
        method: 'POST',
        body: JSON.stringify({ bookId: requestBook._id, requestedDays: Number(requestedDays), remarks }),
      });
      setRequestBook(null);
      setRemarks('');
      onRequested(
        created.requestType === 'waitlist'
          ? `Joined waitlist (${created.requestCode}) for ${requestBook.title}. You will get an in-app alert when a copy returns.`
          : `Borrow request ${created.requestCode} sent to ${requestBook.departmentName} librarian.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit borrow request.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="CROSS-DEPARTMENT CATALOG"
        title="College Book Catalog"
        subtitle="Browse books across all departments. Request any available copy; that department's Faculty Librarian will issue it."
      />
      {error && <div className="notice-banner warn">{error}</div>}
      <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select
              className="input select-input"
              aria-label="Filter catalog by department"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">All departments</option>
              {context.departments.map((dept) => (
                <option key={dept._id} value={dept._id}>
                  {dept.name} ({dept.code})
                </option>
              ))}
            </select>
            <select
              className="input select-input"
              aria-label="Filter catalog by category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#58677c' }}>
              <input type="checkbox" checked={availableOnly} onChange={(e) => setAvailableOnly(e.target.checked)} />
              Available only
            </label>
          </div>
          <div className="toolbar-right">
            <span style={{ fontSize: 10, color: '#8c98a8' }}>{total} books</span>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Title & Author</th>
                <th>Department</th>
                <th>Category</th>
                <th>Code / Shelf</th>
                <th>Availability</th>
                <th>Borrow</th>
              </tr>
            </thead>
            <tbody>
              {items.map((book) => (
                <tr key={book._id}>
                  <td>
                    <div className="primary-text">{book.title}</div>
                    <div className="secondary-text">
                      {book.author}
                      {book.edition ? ` · ${book.edition}` : ''}
                    </div>
                  </td>
                  <td>
                    <div className="primary-text">{book.departmentName}</div>
                    <div className="secondary-text">{book.departmentCode}</div>
                  </td>
                  <td>{book.category}</td>
                  <td>
                    <div>{book.accessionCode}</div>
                    <div className="secondary-text">{book.shelfCode ? `Shelf ${book.shelfCode}` : book.isbn || '—'}</div>
                  </td>
                  <td>
                    <LibraryPill
                      status={book.availableCopies > 0 ? `${book.availableCopies}/${book.totalCopies} available` : 'Out of stock'}
                      tone={book.availableCopies > 0 ? 'active' : 'inactive'}
                    />
                  </td>
                  <td>
                    <button
                      className={`btn ${book.availableCopies > 0 ? 'btn-primary' : ''}`}
                      onClick={() => {
                        setRequestBook(book);
                        setRequestedDays(String(context.policy.defaultLoanDays));
                      }}
                    >
                      {book.availableCopies > 0 ? 'Request' : 'Join Waitlist'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <div className="empty-state">Loading catalog…</div>}
          {!loading && !items.length && <div className="empty-state">No books match your filters.</div>}
        </div>

        <div className="table-footer">
          <span>Showing {items.length} of {total} books</span>
          <div className="pagination">
            <button className="page-btn" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              ‹
            </button>
            <span className="page-btn current">{page}/{pages}</span>
            <button className="page-btn" disabled={page >= pages || loading} onClick={() => setPage((p) => Math.min(pages, p + 1))}>
              ›
            </button>
          </div>
        </div>
      </section>

      {requestBook && (
        <LibraryModal
          title={requestBook.availableCopies > 0 ? `Request "${requestBook.title}"` : `Join Waitlist · "${requestBook.title}"`}
          onClose={() => setRequestBook(null)}
        >
          <form onSubmit={submitRequest}>
            <div className="notice-banner">
              {requestBook.availableCopies > 0 ? (
                <>
                  Owned by <strong>{requestBook.departmentName}</strong> library ({requestBook.availableCopies} copy available). Due date fine policy: <strong>₹{context.policy.fineRatePerDay}/day</strong> after due date.
                </>
              ) : (
                <>
                  All copies in <strong>{requestBook.departmentName}</strong> are currently issued. Submitting puts you in the FIFO waitlist and triggers an in-app alert when a copy returns.
                </>
              )}
            </div>
            <div className="form-grid">
              <LibraryField label="Requested loan days (1-30)">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={30}
                  value={requestedDays}
                  onChange={(e) => setRequestedDays(e.target.value)}
                  required
                />
              </LibraryField>
              <LibraryField label="Note for librarian (optional)">
                <input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={240} />
              </LibraryField>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setRequestBook(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Submitting…' : 'Submit request'}
              </button>
            </div>
          </form>
        </LibraryModal>
      )}
    </>
  );
}

/**
 * Purpose: Display the signed-in borrower's active/past issues, due dates, and live ₹5/day overdue fines.
 * Inputs: csrf CSRF token, refresh counter.
 * Outputs: My Issued Books JSX element.
 * Side Effects: Fetches GET /library/my/issues.
 */
function MyIssuesView({ csrf, refresh }: { csrf: string; refresh: number }) {
  const [data, setData] = useState<MyIssuesData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    libraryRequest<MyIssuesData>('/library/my/issues', csrf)
      .then((result) => {
        setData(result);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load your issued books.'));
  }, [csrf, refresh]);

  return (
    <>
      <LibraryHeading
        eyebrow="BORROWER LEDGER"
        title="My Issued Books & Fines"
        subtitle="Track due dates across all departments. Overdue books incur ₹5 per day after the due date."
      />
      {error && <div className="notice-banner warn">{error}</div>}
      {!data ? (
        <div className="panel empty-state">Loading your borrowing history…</div>
      ) : (
        <>
          <StatStrip
            items={[
              {
                label: 'Active issued books',
                value: `${data.summary.activeCount} / ${data.summary.maxActiveIssues}`,
                note: 'Maximum active borrow limit',
              },
              {
                label: 'Overdue books',
                value: data.summary.overdueCount,
                note: 'Return immediately to stop daily ₹5 fine',
              },
              {
                label: 'Pending overdue fine',
                value: `₹${data.summary.pendingFineTotal}`,
                note: 'Settle at the issuing department desk',
              },
              {
                label: 'Total records',
                value: data.items.length,
                note: 'Active + returned history',
              },
            ]}
          />

          <section className="panel table-panel" style={{ marginTop: 16 }}>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Book</th>
                    <th>Issuing Department</th>
                    <th>Issued → Due Date</th>
                    <th>Fine (₹5/day)</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr key={item._id}>
                      <td>
                        <div className="primary-text">{item.bookTitle}</div>
                        <div className="secondary-text">{item.issueCode} · {item.accessionCode}</div>
                      </td>
                      <td>{item.departmentName}</td>
                      <td>
                        <div>{formatShortDate(item.issuedAt)} → <strong>{formatShortDate(item.dueAt)}</strong></div>
                        <div className="secondary-text">
                          {item.returnedAt ? `Returned ${formatShortDate(item.returnedAt)}` : `Renewals ${item.renewCount}/3`}
                        </div>
                      </td>
                      <td>
                        <div className="primary-text">₹{item.fineAmount}</div>
                        <div className="secondary-text">
                          {item.overdueDays > 0 ? `${item.overdueDays}d overdue · ${item.fineStatus.replaceAll('_', ' ')}` : 'No fine'}
                        </div>
                      </td>
                      <td>
                        <LibraryPill
                          status={item.isOverdue && item.status === 'issued' ? 'overdue' : item.status}
                          tone={item.isOverdue && item.status === 'issued' ? 'pending' : undefined}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.items.length && <div className="empty-state">You have not borrowed any books yet.</div>}
            </div>
          </section>
        </>
      )}
    </>
  );
}

/**
 * Purpose: Display and manage the signed-in borrower's cross-department borrow requests.
 * Inputs: csrf CSRF token, refresh counter, onChanged toast callback.
 * Outputs: My Borrow Requests JSX element.
 * Side Effects: Calls GET /library/my/requests and POST /library/requests/:id/cancel.
 */
function MyRequestsView({
  csrf,
  refresh,
  onChanged,
}: {
  csrf: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<MyRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await libraryRequest<{ items: MyRequestRecord[] }>('/library/my/requests', csrf);
      setItems(result.items);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load requests.');
    } finally {
      setLoading(false);
    }
  }, [csrf]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  /**
   * Purpose: Cancel a pending borrow request created by the current user.
   * Inputs: item target MyRequestRecord.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /library/requests/:id/cancel and reloads table.
   */
  async function cancelRequest(item: MyRequestRecord) {
    try {
      await libraryRequest(`/library/requests/${item._id}/cancel`, csrf, { method: 'POST', body: '{}' });
      await load();
      onChanged('Borrow request cancelled.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to cancel request.');
    }
  }

  return (
    <>
      <LibraryHeading
        eyebrow="CROSS-DEPARTMENT REQUESTS"
        title="My Borrow Requests"
        subtitle="Track pending and processed borrow requests across department libraries."
      />
      {error && <div className="notice-banner warn">{error}</div>}
      <section className="panel table-panel">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Request</th>
                <th>Book</th>
                <th>Department</th>
                <th>Requested Days</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item._id}>
                  <td>
                    <div className="primary-text">{item.requestCode}</div>
                    <div className="secondary-text">
                      {item.requestType === 'waitlist' ? 'WAITLIST' : 'BORROW'} · {formatShortDate(item.createdAt)}
                      {item.notifiedAt ? ' · Copy Ready!' : ''}
                    </div>
                  </td>
                  <td>
                    <div className="primary-text">{item.bookTitle}</div>
                    <div className="secondary-text">{item.accessionCode}</div>
                  </td>
                  <td>{item.departmentName}</td>
                  <td>{item.requestedDays} days</td>
                  <td>
                    <LibraryPill status={item.status} />
                  </td>
                  <td>
                    {item.status === 'pending' ? (
                      <button className="btn" onClick={() => void cancelRequest(item)}>
                        Cancel
                      </button>
                    ) : (
                      <span className="secondary-text">{item.remarks || formatShortDate(item.handledAt)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <div className="empty-state">Loading your requests…</div>}
          {!loading && !items.length && <div className="empty-state">No borrow requests submitted yet.</div>}
        </div>
      </section>
    </>
  );
}
