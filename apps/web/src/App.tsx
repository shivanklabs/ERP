import { Suspense, lazy, startTransition, useEffect, useState } from 'react';
import { LoadingState, readActivePortal, saveActivePortal, type PortalSwitchOption } from '../../../shared/components/src';

const portalLoaders = {
  finance: () => import('../../../modules/yash-finance/frontend/src/FinancePortal'),
  admin: () => import('../../../modules/shivank-admin/frontend/src/AdminPortal'),
  faculty: () => import('../../../modules/shivank-faculty/frontend/src/FacultyPortal'),
  student: () => import('../../../modules/dev-student/frontend/src/StudentPortal'),
  library: () => import('../../../modules/saurabh-library/frontend/src/LibraryPortal'),
  parent: () => import('../../../modules/shivank-parent/frontend/src/ParentPortal'),
  exam: () => import('../../../modules/nishta-exam/frontend/src/ExamPortal'),
  comm: () => import('../../../modules/communication/frontend/src/CommunicationPortal'),
};

const FinancePortal = lazy(portalLoaders.finance);
const AdminPortal = lazy(portalLoaders.admin);
const FacultyPortal = lazy(portalLoaders.faculty);
const StudentPortal = lazy(portalLoaders.student);
const LibraryPortal = lazy(portalLoaders.library);
const ParentPortal = lazy(portalLoaders.parent);
const ExamPortal = lazy(portalLoaders.exam);
const CommunicationPortal = lazy(portalLoaders.comm);

export type PortalMode = 'admin' | 'faculty' | 'student' | 'library' | 'parent' | 'exam' | 'finance' | 'comm';

/**
 * Purpose: Resolve an explicit portal target from pathname/hash when a user visits a direct link.
 * Inputs: None.
 * Outputs: PortalMode when explicitly targeted, otherwise null.
 * Side Effects: Reads window.location.pathname and window.location.hash.
 */
function readExplicitPortal(): PortalMode | null {
  const pathname = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  if (pathname === '/finance' || pathname.startsWith('/finance/')) return 'finance';
  if (pathname === '/comm' || pathname.startsWith('/comm/') || pathname === '/communication' || pathname.startsWith('/communication/')) return 'comm';
  if (pathname === '/faculty' || pathname.startsWith('/faculty/') || hash.includes('faculty')) return 'faculty';
  if (pathname === '/student' || pathname.startsWith('/student/') || hash.includes('student')) return 'student';
  if (pathname === '/library' || pathname.startsWith('/library/') || hash.includes('library')) return 'library';
  if (pathname === '/parent' || pathname.startsWith('/parent/') || hash.includes('parent')) return 'parent';
  if (pathname === '/exam' || pathname.startsWith('/exam/') || hash.includes('exam')) return 'exam';
  if (pathname === '/admin' || pathname.startsWith('/admin/') || hash.includes('admin')) return 'admin';
  return null;
}

/**
 * Purpose: Determine whether an authenticated user's verified roles allow opening the requested portal chunk.
 * Inputs: target PortalMode and verified role list from /api/auth/me.
 * Outputs: Boolean true when authorized; false triggers immediate redirect to main college website (/).
 * Side Effects: None.
 */
export function canAccessPortal(target: PortalMode, roles: string[]): boolean {
  if (roles.includes('IT_CELL_ADMIN')) return true;
  if (roles.length === 0) return false;
  switch (target) {
    case 'admin':
      return roles.some((r) => ['PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR'].includes(r));
    case 'faculty':
      return roles.some((r) => ['PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR'].includes(r));
    case 'student':
      return roles.includes('STUDENT');
    case 'parent':
      return roles.includes('PARENT');
    case 'exam':
      return roles.some((r) => ['EXAM_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'STUDENT'].includes(r));
    case 'finance':
      return roles.includes('STAFF');
    case 'library':
      return roles.some((r) => ['STAFF', 'FACULTY', 'HOD', 'DEAN', 'PRINCIPAL', 'STUDENT'].includes(r));
    case 'comm':
      return roles.some((r) => ['PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR', 'EXAM_ADMIN', 'STAFF', 'STUDENT'].includes(r));
    default:
      return false;
  }
}

/**
 * Purpose: Choose the default owning portal for an authenticated user based on verified server roles.
 * Inputs: Verified role list from /api/auth/me.
 * Outputs: Target PortalMode string.
 * Side Effects: None.
 */
export function resolveDefaultPortal(roles: string[]): PortalMode {
  if (roles.includes('IT_CELL_ADMIN') || roles.includes('PRINCIPAL') || roles.includes('CLASS_MENTOR')) return 'admin';
  if (roles.includes('EXAM_ADMIN')) return 'exam';
  if (roles.includes('DEAN') || roles.includes('HOD') || roles.includes('FACULTY')) return 'faculty';
  if (roles.includes('STUDENT')) return 'student';
  if (roles.includes('PARENT')) return 'parent';
  return 'library';
}

/**
 * Purpose: Root ERP portal shell with auth-first gate & stealth /erp URL handling.
 * - Verifies /api/auth/me BEFORE downloading any lazy portal JS chunk (prevents stuck "Loading portal…" on unauthorized/stale routes).
 * - Immediately redirects unauthenticated or unauthorized direct portal URLs (/admin, /faculty, etc.) back to the main college website (/).
 * - Keeps active portal strictly in React state so /admin, /student, etc. never stay exposed in the browser URL bar.
 * Inputs: Optional initialPortal and initialRoles passed by RootGateway after login.
 * Outputs: Active portal React element or lightweight verifying state.
 * Side Effects: Calls /api/auth/me when uninitialized; replaces browser URL with /erp; redirects unauthorized visitors to /.
 */
export default function App({
  initialPortal,
  initialRoles,
}: {
  initialPortal?: PortalMode;
  initialRoles?: string[];
}) {
  const hasSeed = Boolean(initialPortal && initialRoles && initialRoles.length > 0);
  const [portal, setPortal] = useState<PortalMode>(() => initialPortal ?? resolveDefaultPortal(initialRoles ?? []));
  const [roles, setRoles] = useState<string[]>(() => initialRoles ?? []);
  const [authorized, setAuthorized] = useState<boolean>(hasSeed);

  // Clear any one-shot chunk reload guard once the shell mounts cleanly so future deploys recover automatically.
  useEffect(() => {
    try {
      window.sessionStorage.removeItem('campusos:chunk-reload-attempted');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  // Keep the browser URL bar cleanly at /erp so internal portal paths are never exposed (flat single-slot history).
  useEffect(() => {
    if (!authorized) return;
    if (window.location.pathname !== '/erp' || window.location.hash) {
      window.history.replaceState(null, '', '/erp');
    }
  }, [authorized, portal]);

  useEffect(() => {
    if (hasSeed) return;
    let active = true;
    const requested = readExplicitPortal();

    const redirectToWebsite = () => {
      try {
        window.sessionStorage.removeItem('campusos:admin-user-hint');
        window.sessionStorage.removeItem('campusos:last-portal-hint');
      } catch {
        // Ignore storage errors.
      }
      window.location.replace('/');
    };

    const verifyAndRoute = () => {
      fetch('/api/auth/me', { credentials: 'include' })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { data?: { assignments?: Array<{ role: string }> } } | null) => {
          if (!active) return;
          const userRoles = (payload?.data?.assignments ?? []).map((entry) => entry.role);
          if (userRoles.length === 0) {
            redirectToWebsite();
            return;
          }
          if (requested && !canAccessPortal(requested, userRoles)) {
            redirectToWebsite();
            return;
          }
          const savedPortal = readActivePortal() as PortalMode | null;
          const validSaved = savedPortal && canAccessPortal(savedPortal, userRoles) ? savedPortal : null;
          const nextPortal = requested ?? validSaved ?? resolveDefaultPortal(userRoles);
          saveActivePortal(nextPortal);
          setRoles(userRoles);
          setPortal(nextPortal);
          setAuthorized(true);
          if (window.location.pathname !== '/erp' || window.location.hash) {
            window.history.replaceState(null, '', '/erp');
          }
        })
        .catch(() => {
          if (active) redirectToWebsite();
        });
    };

    verifyAndRoute();
    window.addEventListener('campusos:auth-changed', verifyAndRoute);
    return () => {
      active = false;
      window.removeEventListener('campusos:auth-changed', verifyAndRoute);
    };
  }, [hasSeed]);

  // Keep browser document.title synced with the active portal when switching.
  useEffect(() => {
    if (!authorized) return;
    const titles: Record<PortalMode, string> = {
      admin: 'CampusOS | Admin Portal',
      faculty: 'CampusOS | Faculty Portal',
      student: 'CampusOS | Student Portal',
      library: 'CampusOS | Library Portal',
      exam: 'CampusOS | Exam Cell Portal',
      finance: 'CampusOS | Finance Portal',
      parent: 'CampusOS | Parent Portal',
      comm: 'CampusOS | Communication Desk',
    };
    document.title = titles[portal] ?? 'CampusOS | College ERP';
  }, [portal, authorized]);

  // Warm sibling portal chunks once after idle for IT_CELL_ADMIN so switching portals feels instantaneous.
  useEffect(() => {
    if (!authorized || !roles.includes('IT_CELL_ADMIN')) return;
    const timer = window.setTimeout(() => {
      (Object.keys(portalLoaders) as PortalMode[]).forEach((key) => {
        if (key !== portal) void portalLoaders[key]().catch(() => undefined);
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [authorized, roles, portal]);

  /**
   * Purpose: Switch the active portal purely in React state (keeping the URL bar cleanly at /erp).
   * Inputs: next target PortalMode.
   * Outputs: None.
   * Side Effects: Triggers non-blocking portal transition without exposing portal paths in URL.
   */
  function switchPortal(next: PortalMode) {
    if (!canAccessPortal(next, roles)) {
      window.location.replace('/');
      return;
    }
    saveActivePortal(next);
    if (window.location.pathname !== '/erp' || window.location.hash) {
      window.history.replaceState(null, '', '/erp');
    }
    startTransition(() => {
      setPortal(next);
    });
  }

  if (!authorized) {
    return <LoadingState message="Verifying access…" />;
  }

  const isItCellAdmin = roles.includes('IT_CELL_ADMIN');
  const portalSwitcher: PortalSwitchOption[] = [];
  if (isItCellAdmin) {
    portalSwitcher.push(
      { id: 'admin', label: 'Admin', active: portal === 'admin', onClick: () => switchPortal('admin') },
      { id: 'faculty', label: 'Faculty', active: portal === 'faculty', onClick: () => switchPortal('faculty') },
      { id: 'exam', label: 'Exam Cell', active: portal === 'exam', onClick: () => switchPortal('exam') },
      { id: 'student', label: 'Student', active: portal === 'student', onClick: () => switchPortal('student') },
      { id: 'library', label: 'Library', active: portal === 'library', onClick: () => switchPortal('library') },
      { id: 'finance', label: 'Finance', active: portal === 'finance', onClick: () => switchPortal('finance') },
      { id: 'parent', label: 'Parent', active: portal === 'parent', onClick: () => switchPortal('parent') },
      { id: 'comm', label: 'Comm Desk', active: portal === 'comm', onClick: () => switchPortal('comm') },
    );
  }
  const switcherProp = portalSwitcher.length > 1 ? portalSwitcher : undefined;

  const content =
    portal === 'comm' ? (
      <CommunicationPortal portalSwitcher={switcherProp} />
    ) : portal === 'finance' ? (
      <FinancePortal portalSwitcher={switcherProp} />
    ) : portal === 'faculty' ? (
      <FacultyPortal portalSwitcher={switcherProp} />
    ) : portal === 'student' ? (
      <StudentPortal portalSwitcher={switcherProp} />
    ) : portal === 'library' ? (
      <LibraryPortal portalSwitcher={switcherProp} />
    ) : portal === 'parent' ? (
      <ParentPortal portalSwitcher={switcherProp} />
    ) : portal === 'exam' ? (
      <ExamPortal portalSwitcher={switcherProp} />
    ) : (
      <AdminPortal portalSwitcher={switcherProp} />
    );

  return (
    <Suspense key={portal} fallback={<LoadingState message="Loading portal…" />}>
      <div className="erp-view-enter">{content}</div>
    </Suspense>
  );
}
