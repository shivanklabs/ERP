import React, { Suspense, lazy, useCallback, useEffect, useState, type FormEvent } from 'react';
import ReactDOM from 'react-dom/client';
import { LoadingState, SwissAuthCard } from '../../../shared/components/src';
import App from './App';
import './styles.css';

const CollegeWebsite = lazy(() => import('./CollegeWebsite'));
const FacultyAccountRequestForm = lazy(() => import('../../../modules/shivank-faculty/frontend/src/FacultyAccountRequestForm'));
const ForgotCredentialsForm = lazy(() => import('../../../modules/shivank-faculty/frontend/src/ForgotCredentialsForm'));

type PortalActor = {
  id: string;
  loginId: string;
  displayName: string;
  studentId?: string;
  mustChangePassword: boolean;
  assignments: Array<{ role: string }>;
};

function isStudentPath(pathname: string): boolean {
  return pathname === '/student' || pathname.startsWith('/student/');
}

function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/**
 * Purpose: Determine whether the current browser pathname targets the Faculty Portal.
 * Inputs: Browser pathname string.
 * Outputs: Boolean true for /faculty or /faculty/*.
 * Side Effects: None.
 */
function isFacultyPath(pathname: string): boolean {
  return pathname === '/faculty' || pathname.startsWith('/faculty/');
}

function isLibraryPath(pathname: string): boolean {
  return pathname === '/library' || pathname.startsWith('/library/');
}

/**
 * Purpose: Determine whether the current browser pathname targets the Parent Portal.
 * Inputs: Browser pathname string.
 * Outputs: Boolean true for /parent or /parent/*.
 * Side Effects: None.
 */
function isParentPath(pathname: string): boolean {
  return pathname === '/parent' || pathname.startsWith('/parent/');
}

/**
 * Purpose: Determine whether the current browser pathname targets the Examination Cell Portal.
 * Inputs: Browser pathname string.
 * Outputs: Boolean true for /exam or /exam/*.
 * Side Effects: None.
 */
function isExamPath(pathname: string): boolean {
  return pathname === '/exam' || pathname.startsWith('/exam/');
}

/**
 * Purpose: Determine whether the current browser pathname targets the Official Communication Desk.
 * Inputs: Browser pathname string.
 * Outputs: Boolean true for /comm, /comm/*, /communication, or /communication/*.
 * Side Effects: None.
 */
function isCommPath(pathname: string): boolean {
  return pathname === '/comm' || pathname.startsWith('/comm/') || pathname === '/communication' || pathname.startsWith('/communication/');
}

/**
 * Purpose: Determine whether the current browser pathname targets the unified ERP sign-in gateway.
 * Inputs: Browser pathname string.
 * Outputs: Boolean true for /erp or /login (including trailing subpaths).
 * Side Effects: None.
 */
function isErpGatewayPath(pathname: string): boolean {
  return pathname === '/erp' || pathname.startsWith('/erp/') || pathname === '/login' || pathname.startsWith('/login/');
}

function isStudentOnly(actor: PortalActor): boolean {
  const roles = actor.assignments.map((entry) => entry.role);
  const hasAdminOrMentor = roles.some((role) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'].includes(role));
  return roles.includes('STUDENT') && Boolean(actor.studentId) && !hasAdminOrMentor;
}

/**
 * Purpose: Determine whether an authenticated actor should route automatically to the Parent Portal.
 * Inputs: Hydrated PortalActor from /api/auth/me.
 * Outputs: Boolean true when user holds PARENT role without administrative, mentor, or student roles.
 * Side Effects: None.
 */
function isParentOnly(actor: PortalActor): boolean {
  const roles = actor.assignments.map((entry) => entry.role);
  const hasAdminOrMentor = roles.some((role) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'].includes(role));
  return roles.includes('PARENT') && !hasAdminOrMentor && !roles.includes('STUDENT');
}

/**
 * Purpose: Determine whether an authenticated actor should route automatically to the Examination Cell Portal.
 * Inputs: Hydrated PortalActor from /api/auth/me.
 * Outputs: Boolean true when user holds EXAM_ADMIN without administrative, mentor, student, or parent roles.
 * Side Effects: None.
 */
function isExamOnly(actor: PortalActor): boolean {
  const roles = actor.assignments.map((entry) => entry.role);
  const hasAdminOrMentor = roles.some((role) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'].includes(role));
  return !hasAdminOrMentor && !roles.includes('STUDENT') && !roles.includes('PARENT') && roles.includes('EXAM_ADMIN');
}

/**
 * Purpose: Determine whether an authenticated actor should route automatically to the Faculty Portal.
 * Inputs: Hydrated PortalActor from /api/auth/me.
 * Outputs: Boolean true when user holds FACULTY without administrative, mentor, student, parent, or EXAM_ADMIN roles.
 * Side Effects: None.
 */
function isFacultyOnly(actor: PortalActor): boolean {
  const roles = actor.assignments.map((entry) => entry.role);
  const hasAdminOrMentor = roles.some((role) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'].includes(role));
  return !hasAdminOrMentor && !roles.includes('STUDENT') && !roles.includes('PARENT') && !roles.includes('EXAM_ADMIN') && roles.includes('FACULTY');
}

/**
 * Purpose: Determine whether an authenticated non-admin staff user should route automatically to the Library Portal.
 * Inputs: Hydrated PortalActor from /api/auth/me.
 * Outputs: Boolean true when user holds STAFF without admin, mentor, student, parent, exam, or faculty roles.
 * Side Effects: None.
 */
function isLibraryOnly(actor: PortalActor): boolean {
  const roles = actor.assignments.map((entry) => entry.role);
  const hasAdminOrMentor = roles.some((role) => ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'].includes(role));
  return (
    !hasAdminOrMentor &&
    !roles.includes('STUDENT') &&
    !roles.includes('PARENT') &&
    !roles.includes('EXAM_ADMIN') &&
    !roles.includes('FACULTY') &&
    roles.includes('STAFF')
  );
}

async function fetchJson<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string; message?: string; requestId?: string };
  if (!res.ok) {
    const baseMsg = body.error || body.message || `Request failed (HTTP ${res.status}).`;
    throw new Error(body.requestId ? `${baseMsg} [Ref: ${body.requestId}]` : baseMsg);
  }
  return body.data as T;
}

const PORTAL_HINT_KEY = 'campusos:last-portal-hint';

/**
 * Purpose: Read the non-sensitive last-portal routing hint from sessionStorage to avoid a blocking session-check flash on refresh.
 * Inputs: None.
 * Outputs: Cached portal route string or null.
 * Side Effects: Reads window.sessionStorage safely.
 */
function readPortalHint(): string | null {
  try {
    return window.sessionStorage.getItem(PORTAL_HINT_KEY);
  } catch {
    return null;
  }
}

/**
 * Purpose: Save or clear the non-sensitive last-portal routing hint in sessionStorage.
 * Inputs: Target route string or null to clear.
 * Outputs: None.
 * Side Effects: Writes or removes key in window.sessionStorage safely.
 */
function writePortalHint(route: string | null): void {
  try {
    if (route) window.sessionStorage.setItem(PORTAL_HINT_KEY, route);
    else window.sessionStorage.removeItem(PORTAL_HINT_KEY);
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

/**
 * Purpose: Render the unified CampusOS ERP authentication gateway with instant refresh routing and parallel background session verification.
 * Inputs: onRoute navigation callback and optional onBackToWebsite callback.
 * Outputs: Authenticated portal App or SwissAuthCard sign-in view.
 * Side Effects: Checks /api/auth/csrf and /api/auth/me in parallel; stores only a non-sensitive UI route hint in sessionStorage; posts credentials to /api/auth/login on form submit.
 */
function RootGateway({ onRoute, onBackToWebsite }: { onRoute: (path: string) => void; onBackToWebsite?: () => void }) {
  const initialHint = readPortalHint();
  const [checking, setChecking] = useState(false);
  const [delegateToAdmin, setDelegateToAdmin] = useState(() => initialHint === '/admin');
  const [csrf, setCsrf] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showFacultyRegister, setShowFacultyRegister] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  /**
   * Purpose: Resolve the authenticated actor's target portal path.
   * Inputs: Verified PortalActor from /api/auth/me.
   * Outputs: Target pathname string.
   * Side Effects: None.
   */
  const resolveActorRoute = useCallback((actor: PortalActor): string => {
    if (window.location.pathname.split('/')[1] === 'finance') return '/finance';
    if (isStudentOnly(actor) && !actor.mustChangePassword) return '/student/dashboard';
    if (isParentOnly(actor) && !actor.mustChangePassword) return '/parent/overview';
    if (isExamOnly(actor) && !actor.mustChangePassword) return '/exam';
    if (isFacultyOnly(actor) && !actor.mustChangePassword) return '/faculty';
    if (isLibraryOnly(actor) && !actor.mustChangePassword) return '/library';
    return '/admin';
  }, []);

  /**
   * Purpose: Fetch CSRF token and verify server session in parallel without blocking initial paint when a cached route hint exists.
   * Inputs: Optional showSpinner boolean (true only after explicit login submission).
   * Outputs: Promise<void>.
   * Side Effects: Updates csrf, delegateToAdmin, sessionStorage hint, and triggers navigation.
   */
  const checkSession = useCallback(async (showSpinner = false) => {
    if (showSpinner) setChecking(true);
    try {
      const [csrfResult, meResult] = await Promise.allSettled([
        fetchJson<{ token: string }>('/auth/csrf', ''),
        fetchJson<PortalActor>('/auth/me', ''),
      ]);
      if (csrfResult.status === 'fulfilled') {
        setCsrf(csrfResult.value.token);
      }
      if (meResult.status !== 'fulfilled') {
        writePortalHint(null);
        setDelegateToAdmin(false);
        return;
      }
      const target = resolveActorRoute(meResult.value);
      writePortalHint(target);
      if (target === '/admin' || target === '/finance') {
        setDelegateToAdmin(true);
        return;
      }
      onRoute(target);
    } catch {
      writePortalHint(null);
      setDelegateToAdmin(false);
    } finally {
      if (showSpinner) setChecking(false);
    }
  }, [onRoute, resolveActorRoute]);

  useEffect(() => {
    if (initialHint && initialHint !== '/admin' && initialHint !== '/finance' && window.location.pathname.startsWith('/erp')) {
      onRoute(initialHint);
      return;
    }
    void checkSession(false);
  }, [checkSession, initialHint, onRoute]);

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      let activeCsrf = csrf;
      if (!activeCsrf) {
        const token = await fetchJson<{ token: string }>('/auth/csrf', '');
        activeCsrf = token.token;
        setCsrf(activeCsrf);
      }
      await fetchJson('/auth/login', activeCsrf, {
        method: 'POST',
        body: JSON.stringify({ loginId, password }),
      });
      setPassword('');
      await checkSession(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  if (delegateToAdmin) return <App />;

  if (showFacultyRegister) {
    return (
      <Suspense fallback={<LoadingState message="Loading Faculty registration form…" />}>
        <FacultyAccountRequestForm onBack={() => setShowFacultyRegister(false)} />
      </Suspense>
    );
  }

  if (showForgot) {
    return (
      <Suspense fallback={<LoadingState message="Loading account recovery…" />}>
        <ForgotCredentialsForm onBack={() => setShowForgot(false)} />
      </Suspense>
    );
  }

  if (checking) {
    return (
      <SwissAuthCard portalLabel="College ERP">
        <p>Checking your secure session…</p>
      </SwissAuthCard>
    );
  }

  return (
    <SwissAuthCard portalLabel="College ERP">
      <h1>Welcome back</h1>
      <p>Sign in with your college account. You will be routed to your assigned portal automatically.</p>
      <form className="login-form" onSubmit={handleLogin}>
        <div className="field">
          <label htmlFor="root-loginId">Login ID</label>
          <input
            className="input"
            id="root-loginId"
            autoComplete="username"
            value={loginId}
            onChange={(e) => setLoginId(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="root-password">Password</label>
          <input
            className="input"
            id="root-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button className="btn btn-primary" type="submit" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in securely'}
        </button>
      </form>
      <div className="helper" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn"
          style={{ width: '100%' }}
          onClick={() => setShowFacultyRegister(true)}
        >
          Create Faculty Account (Faculty Only)
        </button>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
          Only for Faculty &amp; Academic Staff. Student &amp; Parent accounts are issued by the college.
        </div>
        <button
          type="button"
          className="btn btn-sm"
          style={{ width: '100%', marginTop: 8 }}
          onClick={() => setShowForgot(true)}
        >
          Forgot Login ID / Password?
        </button>
      </div>
      {onBackToWebsite && (
        <div className="helper" style={{ marginTop: 10 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onBackToWebsite}
          >
            Back to DPG Degree College Website
          </button>
        </div>
      )}
    </SwissAuthCard>
  );
}

/**
 * Purpose: Route root traffic to the DPG Degree College public website while preserving /erp and portal routes.
 * Inputs: None.
 * Outputs: Active React route element for CollegeWebsite, RootGateway, or App.
 * Side Effects: Subscribes to window popstate and updates browser history on navigation.
 */
function PortalRouter() {
  const [pathname, setPathname] = useState(() => window.location.pathname);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0 });
  }, []);

  if (
    isAdminPath(pathname) ||
    isFacultyPath(pathname) ||
    isStudentPath(pathname) ||
    isLibraryPath(pathname) ||
    isParentPath(pathname) ||
    isExamPath(pathname) ||
    isCommPath(pathname) ||
    pathname === '/finance' ||
    pathname.startsWith('/finance/') ||
    window.location.hash
  ) {
    return <App />;
  }
  if (isErpGatewayPath(pathname)) {
    return <RootGateway onRoute={navigate} onBackToWebsite={() => navigate('/')} />;
  }
  return (
    <Suspense fallback={<LoadingState message="Loading DPG Degree College…" />}>
      <CollegeWebsite onNavigate={navigate} />
    </Suspense>
  );
}

/**
 * Purpose: Catch any runtime or lazy-chunk error inside portals and render the exact error message with a recovery action instead of a blank white screen.
 * Inputs: React children subtree.
 * Outputs: Rendered subtree or SwissAuthCard error recovery UI.
 * Side Effects: Logs caught errors to console and auto-reloads once on stale chunk load failures.
 */
class PortalErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; errorMessage: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    const message = error instanceof Error ? error.message : 'An unexpected rendering error occurred.';
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Portal render error:', error);
    const isChunkError =
      /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(message);
    if (isChunkError && typeof window !== 'undefined') {
      const key = 'campusos:chunk-reload-attempted';
      if (!window.sessionStorage.getItem(key)) {
        window.sessionStorage.setItem(key, '1');
        window.location.reload();
      }
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <SwissAuthCard portalLabel="College ERP">
          <h1>Could not open portal</h1>
          <p>A runtime error interrupted this screen. Refreshing usually resolves updates after a deployment.</p>
          <div className="login-error" role="alert" style={{ marginTop: 12, wordBreak: 'break-word' }}>
            {this.state.errorMessage}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                window.sessionStorage.removeItem('campusos:chunk-reload-attempted');
                window.location.reload();
              }}
            >
              Reload page
            </button>
            <a className="btn" href="/erp">Go to Sign In</a>
          </div>
        </SwissAuthCard>
      );
    }
    return this.props.children;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    const key = 'campusos:chunk-reload-attempted';
    if (!window.sessionStorage.getItem(key)) {
      window.sessionStorage.setItem(key, '1');
      window.location.reload();
    }
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PortalErrorBoundary>
      <PortalRouter />
    </PortalErrorBoundary>
  </React.StrictMode>,
);

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
