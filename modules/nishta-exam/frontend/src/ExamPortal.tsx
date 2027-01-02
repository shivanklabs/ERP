import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  FormField,
  KeepAliveTab,
  PortalShell,
  SwissAuthCard,
  SwissIcon,
  clearErpNavState,
  usePersistedPortalNav,
  type NavGroupSpec,
  type PortalSwitchOption,
  type SearchSuggestionItem,
  type SwissIconName,
} from '../../../../shared/components/src';
import {
  ExamApiError,
  examRequest,
  formatShortDate,
  type CurrentActor,
  type ExamContextData,
  type ExamDashboardData,
} from './examApi';
import {
  AdmitCardsView,
  ExaminationsView,
  StudentRecordsView,
  TimetableView,
} from './components/ExamOperationsViews';
import {
  MarksManagementView,
  NotificationsView,
  ReportsAnalyticsView,
  ResultsView,
  RevaluationView,
} from './components/ExamMarksResultViews';
import './exam.css';
import { EmbeddedCommDesk } from '../../../communication/frontend/src/EmbeddedCommDesk';

type ExamSection =
  | 'Dashboard'
  | 'Examinations'
  | 'Student Records'
  | 'Timetable'
  | 'Admit Cards'
  | 'Marks & Approval'
  | 'Results'
  | 'Revaluation'
  | 'Notifications'
  | 'Communication'
  | 'Reports & Analytics';

type NavEntry = {
  section: ExamSection;
  icon: SwissIconName;
  group: 'overview' | 'operations' | 'evaluation' | 'insights';
};

const ALL_EXAM_SECTIONS: readonly ExamSection[] = [
  'Dashboard',
  'Examinations',
  'Student Records',
  'Timetable',
  'Admit Cards',
  'Marks & Approval',
  'Results',
  'Revaluation',
  'Notifications',
  'Communication',
  'Reports & Analytics',
];

export default function ExamPortal({
  onSwitchPortal,
  portalSwitcher,
}: {
  onSwitchPortal?: (target: 'admin' | 'student' | 'library') => void;
  portalSwitcher?: PortalSwitchOption[];
}) {
  const [csrf, setCsrf] = useState('');
  const [actor, setActor] = useState<CurrentActor | null>(null);
  const [context, setContext] = useState<ExamContextData | null>(null);
  const [dashboard, setDashboard] = useState<ExamDashboardData | null>(null);
  const {
    activeTab: section,
    setActiveTab: setSection,
    isVisited: isSectionVisited,
    resetNav: resetExamNav,
  } = usePersistedPortalNav<ExamSection>('examination-cell', 'Dashboard', ALL_EXAM_SECTIONS, 6);
  const [loadingSession, setLoadingSession] = useState(true);

  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordError, setPasswordError] = useState('');
  const [toast, setToast] = useState('');
  const [topSearch, setTopSearch] = useState('');

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleAuthError = useCallback((err: unknown) => {
    if (err instanceof ExamApiError && err.status === 401) {
      setActor(null);
      setContext(null);
    }
  }, []);

  const loadSessionAndContext = useCallback(async () => {
    setLoadingSession(true);
    try {
      const csrfRes = await examRequest<{ token: string }>('/auth/csrf', '');
      setCsrf(csrfRes.token);

      const me = await examRequest<CurrentActor>('/auth/me', csrfRes.token);
      setActor(me);
      if (!me.mustChangePassword) {
        const [ctx, dash] = await Promise.all([
          examRequest<ExamContextData>('/exam/context', csrfRes.token),
          examRequest<ExamDashboardData>('/exam/dashboard', csrfRes.token),
        ]);
        setContext(ctx);
        setDashboard(dash);
      }
    } catch {
      setActor(null);
      setContext(null);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    void loadSessionAndContext();
  }, [loadSessionAndContext]);

  const refreshDashboard = useCallback(async () => {
    if (!csrf || !actor || actor.mustChangePassword) return;
    try {
      const dash = await examRequest<ExamDashboardData>('/exam/dashboard', csrf);
      setDashboard(dash);
    } catch (err) {
      handleAuthError(err);
    }
  }, [csrf, actor, handleAuthError]);

  useEffect(() => {
    if (section === 'Dashboard') {
      void refreshDashboard();
    }
  }, [section, refreshDashboard]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError('');
    try {
      const csrfRes = await examRequest<{ token: string }>('/auth/csrf', '');
      setCsrf(csrfRes.token);
      await examRequest('/auth/login', csrfRes.token, {
        method: 'POST',
        body: JSON.stringify({ loginId, password }),
      });
      setPassword('');
      await loadSessionAndContext();
      window.dispatchEvent(new Event('campusos:auth-changed'));
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    if (passwordBusy) return;
    setPasswordError('');
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      await examRequest('/auth/change-password', csrf, {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
        }),
      });
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      showToast('Password updated.');
      await loadSessionAndContext();
      window.dispatchEvent(new Event('campusos:auth-changed'));
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleLogout() {
    try {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
      const csrfBody = (await csrfRes.json().catch(() => ({}))) as { data?: { token?: string } };
      const activeCsrf = csrfRes.ok && csrfBody.data?.token ? csrfBody.data.token : csrf;
      await examRequest('/auth/logout', activeCsrf, { method: 'POST' });
    } finally {
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
      resetExamNav();
      clearErpNavState();
      setActor(null);
      setContext(null);
      setDashboard(null);
      window.dispatchEvent(new Event('campusos:auth-changed'));
      window.location.replace('/erp');
    }
  }

  const navItems = useMemo<NavEntry[]>(() => {
    if (!context) return [];
    const { isExamAdmin, isHod, isFaculty, isStudent } = context.capabilities;
    const items: NavEntry[] = [{ section: 'Dashboard', icon: 'home', group: 'overview' }];

    if (isExamAdmin || isHod || isFaculty) {
      items.push({ section: 'Examinations', icon: 'exam', group: 'operations' });
    }
    if (isExamAdmin || isHod) {
      items.push({ section: 'Student Records', icon: 'student', group: 'operations' });
    }
    items.push({ section: 'Timetable', icon: 'calendar', group: 'operations' });
    if (isExamAdmin || isHod || isStudent) {
      items.push({ section: 'Admit Cards', icon: 'academics', group: 'operations' });
    }
    if (isExamAdmin || isHod || isFaculty) {
      items.push({ section: 'Marks & Approval', icon: 'check', group: 'evaluation' });
    }
    items.push({ section: 'Results', icon: 'faculty', group: 'evaluation' });
    if (isExamAdmin || isHod || isStudent) {
      items.push({ section: 'Revaluation', icon: 'refresh', group: 'evaluation' });
    }
    items.push({ section: 'Notifications', icon: 'bell', group: 'insights' });
    items.push({ section: 'Communication', icon: 'users', group: 'insights' });
    if (isExamAdmin || isHod) {
      items.push({ section: 'Reports & Analytics', icon: 'report', group: 'insights' });
    }
    return items;
  }, [context]);

  const roleBadgeLabel = useMemo(() => {
    if (!context) return 'Portal User';
    if (context.capabilities.isExamAdmin) return 'Examination Admin';
    if (context.capabilities.isHod) return 'Head of Department';
    if (context.capabilities.isFaculty) return 'Faculty / Examiner';
    if (context.capabilities.isStudent) return 'Student';
    return context.actor.roles[0] ?? 'User';
  }, [context]);

  if (loadingSession) {
    return (
      <SwissAuthCard portalLabel="Examination Cell" mark="E">
        <h1>Loading Examination Cell…</h1>
        <p>Verifying your active College ERP session.</p>
      </SwissAuthCard>
    );
  }

  if (!actor) {
    return (
      <SwissAuthCard portalLabel="Examination Cell" mark="E">
        <h1>Examination Cell Portal</h1>
        <p>Sign in with your College ERP credentials (Exam Admin, HOD, Faculty, or Student).</p>
        {loginError && <div className="login-error" role="alert">{loginError}</div>}
        <form className="login-form" onSubmit={handleLogin}>
          <FormField label="Login ID">
            <input
              className="input"
              required
              autoComplete="username"
              placeholder="e.g. SAURABH101"
              value={loginId}
              onChange={(e) => setLoginId(e.target.value.toUpperCase())}
            />
          </FormField>
          <FormField label="Password">
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loginBusy}>
            {loginBusy ? 'Signing in…' : 'Sign In to Exam Cell'}
          </button>
        </form>
      </SwissAuthCard>
    );
  }

  if (actor.mustChangePassword) {
    return (
      <SwissAuthCard portalLabel="Examination Cell" mark="E">
        <h1>Change Temporary Password</h1>
        <p>Update your temporary password (minimum 6 characters) before accessing Examination Cell records.</p>
        {passwordError && <div className="login-error" role="alert">{passwordError}</div>}
        <form className="login-form" onSubmit={handleChangePassword}>
          <FormField label="Current Password">
            <input
              className="input"
              type="password"
              required
              value={passwordForm.currentPassword}
              onChange={(e) => setPasswordForm((p) => ({ ...p, currentPassword: e.target.value }))}
            />
          </FormField>
          <FormField label="New Password">
            <input
              className="input"
              type="password"
              required
              minLength={6}
              value={passwordForm.newPassword}
              onChange={(e) => setPasswordForm((p) => ({ ...p, newPassword: e.target.value }))}
            />
          </FormField>
          <FormField label="Confirm New Password">
            <input
              className="input"
              type="password"
              required
              minLength={6}
              value={passwordForm.confirmPassword}
              onChange={(e) => setPasswordForm((p) => ({ ...p, confirmPassword: e.target.value }))}
            />
          </FormField>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={passwordBusy}>
            {passwordBusy ? 'Saving…' : 'Save Password & Continue'}
          </button>
        </form>
      </SwissAuthCard>
    );
  }

  if (!context) {
    return (
      <SwissAuthCard portalLabel="Examination Cell" mark="E">
        <h1>Access Restricted</h1>
        <p>Your account does not have an active Examination Cell role assignment.</p>
        <button type="button" className="btn" onClick={() => void handleLogout()}>Sign Out</button>
      </SwissAuthCard>
    );
  }

  const navGroups: NavGroupSpec[] = (['overview', 'operations', 'evaluation', 'insights'] as const)
    .map((groupKey) => ({
      label: groupKey.toUpperCase(),
      items: navItems
        .filter((item) => item.group === groupKey)
        .map((item) => ({
          id: item.section,
          label: item.section,
          icon: item.icon,
          badge: item.section === 'Notifications' ? dashboard?.recentNotifications.length : undefined,
        })),
    }))
    .filter((group) => group.items.length > 0);

  const fallbackSwitcher: PortalSwitchOption[] | undefined =
    portalSwitcher ??
    (onSwitchPortal
      ? [
          {
            id: 'back',
            label: context.capabilities.isStudent ? 'Student Portal' : 'Admin Console',
            onClick: () => onSwitchPortal(context.capabilities.isStudent ? 'student' : 'admin'),
          },
        ]
      : undefined);

  const filteredQuickNotifications = (dashboard?.recentNotifications ?? []).filter((n) =>
    topSearch.trim() ? `${n.title} ${n.message}`.toLowerCase().includes(topSearch.trim().toLowerCase()) : true,
  );

  const examSearchSuggestions: SearchSuggestionItem[] = (dashboard?.recentNotifications ?? []).map((n) => ({
    id: n._id ?? n.title,
    label: n.title,
    meta: n.message.slice(0, 72),
    searchValue: n.title,
  }));

  return (
    <PortalShell
      portalLabel="Examination Cell"
      brandMark="E"
      breadcrumbRoot="Examination Cell"
      breadcrumbCurrent={section}
      navGroups={navGroups}
      activeNavId={section}
      onSelectNav={(id) => setSection(id as ExamSection)}
      footerTitle={roleBadgeLabel}
      footerCaption={actor.loginId}
      searchQuery={topSearch}
      onSearchChange={setTopSearch}
      searchPlaceholder="Search exam notices…"
      searchSuggestions={examSearchSuggestions}
      portalSwitcher={fallbackSwitcher}
      onNotificationsClick={() => setSection('Notifications')}
      hasUnreadNotifications={(dashboard?.recentNotifications.length ?? 0) > 0}
      userName={actor.displayName}
      userRole={`${roleBadgeLabel} · ${actor.loginId}`}
      onSignOut={() => void handleLogout()}
      toast={toast}
    >
      <KeepAliveTab active={section === 'Dashboard'} visited={isSectionVisited('Dashboard')}>
        <div className="view-grid">
          <div className="page-heading">
            <div>
              <div className="eyebrow">MODULE A — EXAMINATION DASHBOARD ({roleBadgeLabel.toUpperCase()})</div>
              <h1 className="page-title">Welcome, {actor.displayName}</h1>
              <p className="page-subtitle">
                {context.capabilities.isExamAdmin && 'Centralized overview of registrations, schedules, marks approval, results, and revaluations.'}
                {!context.capabilities.isExamAdmin && context.capabilities.isHod && 'Monitor department examination activities, approve faculty marks, and track results.'}
                {!context.capabilities.isExamAdmin && !context.capabilities.isHod && context.capabilities.isFaculty && 'View assigned examination subjects, timetable schedules, and submit student marks.'}
                {!context.capabilities.isExamAdmin && !context.capabilities.isHod && !context.capabilities.isFaculty && context.capabilities.isStudent && 'Access your examination timetable, admit card, published marksheets, and revaluation status.'}
              </p>
            </div>
            <div className="heading-actions">
              {context.capabilities.isExamAdmin && (
                <button type="button" className="btn btn-primary" onClick={() => setSection('Examinations')}>
                  Manage Examinations
                </button>
              )}
              {context.capabilities.isHod && (
                <button type="button" className="btn btn-primary" onClick={() => setSection('Marks & Approval')}>
                  Review Pending Marks
                </button>
              )}
              {context.capabilities.isFaculty && !context.capabilities.isHod && (
                <button type="button" className="btn btn-primary" onClick={() => setSection('Marks & Approval')}>
                  Enter Student Marks
                </button>
              )}
              {context.capabilities.isStudent && (
                <button type="button" className="btn btn-primary" onClick={() => setSection('Admit Cards')}>
                  Download Admit Card
                </button>
              )}
            </div>
          </div>

          <div className="metric-grid">
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-label">Registered Students</span>
              </div>
              <div className="metric-number tabular-nums">{dashboard?.stats.totalRegisteredStudents ?? 0}</div>
              <div className="metric-foot">Active exam registrations</div>
            </article>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-label">Upcoming Exams</span>
              </div>
              <div className="metric-number tabular-nums">{dashboard?.stats.upcomingExaminations ?? 0}</div>
              <div className="metric-foot">Scheduled &amp; ongoing</div>
            </article>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-label">Completed Exams</span>
              </div>
              <div className="metric-number tabular-nums">{dashboard?.stats.completedExaminations ?? 0}</div>
              <div className="metric-foot">Finished exam cycles</div>
            </article>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-label">Pending Marks</span>
              </div>
              <div className="metric-number tabular-nums">{dashboard?.stats.pendingMarksSubmissions ?? 0}</div>
              <div className="metric-foot">Draft / awaiting HOD approval</div>
            </article>
          </div>

          <div className="metric-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-label">Results Published</span>
              </div>
              <div className="metric-number tabular-nums">{dashboard?.stats.resultsPublished ?? 0}</div>
              <div className="metric-foot">Published student marksheets</div>
            </article>
            <article className="metric-card">
              <div className="metric-top">
                <span className="metric-label">Revaluation Requests</span>
              </div>
              <div className="metric-number tabular-nums">{dashboard?.stats.revaluationRequests ?? 0}</div>
              <div className="metric-foot">Open rechecking / revaluation tickets</div>
            </article>
          </div>

          <div className="lower-grid">
            <section className="panel table-panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Upcoming Examination Schedule</div>
                  <div className="panel-caption">Published timetable slots and assigned rooms</div>
                </div>
                <button type="button" className="btn" style={{ height: 29 }} onClick={() => setSection('Timetable')}>
                  View Full Timetable
                </button>
              </div>
              {(dashboard?.upcomingTimetables.length ?? 0) === 0 ? (
                <div className="empty-state">No upcoming examination slots scheduled yet.</div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr><th>Date</th><th>Time</th><th>Subject</th><th>Sem</th><th>Room</th></tr>
                    </thead>
                    <tbody>
                      {dashboard?.upcomingTimetables.map((slot) => (
                        <tr key={slot._id}>
                          <td className="primary-text">{formatShortDate(slot.examDate)}</td>
                          <td>{slot.startTime} – {slot.endTime}</td>
                          <td>{slot.subjectCode} — {slot.subjectTitle}</td>
                          <td>Sem {slot.semester}</td>
                          <td>{slot.roomNumber}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Recent Examination Notices</div>
                  <div className="panel-caption">Latest updates from Examination Cell</div>
                </div>
              </div>
              <div className="notifications">
                {filteredQuickNotifications.map((n) => (
                  <div key={n._id} className="notice">
                    <div className="notice-mark"><SwissIcon name="bell" size={14} /></div>
                    <div>
                      <div className="notice-title">{n.title}</div>
                      <div className="notice-copy">{n.message}</div>
                    </div>
                  </div>
                ))}
                {filteredQuickNotifications.length === 0 && (
                  <div className="helper">No matching examination notices.</div>
                )}
              </div>
            </section>
          </div>

          {(dashboard?.recentActivity.length ?? 0) > 0 && (
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Recent Examination Activities</div>
                  <div className="panel-caption">Audited actions across scheduling, marks, results, and revaluations</div>
                </div>
              </div>
              <div className="activity-list">
                {dashboard?.recentActivity.map((item) => (
                  <div key={item._id} className="activity-row">
                    <div className="activity-icon"><SwissIcon name="check" size={14} /></div>
                    <div>
                      <div className="activity-title">
                        <strong>{item.actorLabel}</strong> — {item.summary}
                      </div>
                      <div className="activity-time">{formatShortDate(item.createdAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </KeepAliveTab>

      <KeepAliveTab active={section === 'Examinations'} visited={isSectionVisited('Examinations')}>
        <ExaminationsView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Student Records'} visited={isSectionVisited('Student Records')}>
        <StudentRecordsView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Timetable'} visited={isSectionVisited('Timetable')}>
        <TimetableView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Admit Cards'} visited={isSectionVisited('Admit Cards')}>
        <AdmitCardsView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Marks & Approval'} visited={isSectionVisited('Marks & Approval')}>
        <MarksManagementView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Results'} visited={isSectionVisited('Results')}>
        <ResultsView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Revaluation'} visited={isSectionVisited('Revaluation')}>
        <RevaluationView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Communication'} visited={isSectionVisited('Communication')}>
        <EmbeddedCommDesk mode="cell" cellTarget="EXAM_CELL" title="Exam Cell Communication Desk" />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Notifications'} visited={isSectionVisited('Notifications')}>
        <NotificationsView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
      <KeepAliveTab active={section === 'Reports & Analytics'} visited={isSectionVisited('Reports & Analytics')}>
        <ReportsAnalyticsView csrf={csrf} context={context} onToast={showToast} onAuthError={handleAuthError} />
      </KeepAliveTab>
    </PortalShell>
  );
}
