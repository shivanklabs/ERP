import { Suspense, lazy, startTransition, useEffect, useState } from 'react';
import { LoadingState, type PortalSwitchOption } from '../../../shared/components/src';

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

type PortalMode = 'admin' | 'faculty' | 'student' | 'library' | 'parent' | 'exam' | 'finance' | 'comm';
const ADMIN_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'CLASS_MENTOR']);

/**
 * Purpose: Resolve explicit portal selection from browser pathname or URL hash.
 * Inputs: None.
 * Outputs: PortalMode when explicitly targeted (/admin, /student, /library, /parent, /exam, or hash), otherwise null.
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
 * Purpose: Root ERP portal shell routing users across Administration, Student, Library, Parent, and Examination Cell portals using one unified topbar switcher.
 * Inputs: None.
 * Outputs: Active portal React element with role-scoped portalSwitcher.
 * Side Effects: Checks /api/auth/me for role-scoped switching and updates URL on portal switches.
 */
export default function App() {
  const [portal, setPortal] = useState<PortalMode>(() => readExplicitPortal() ?? 'admin');
  const [roles, setRoles] = useState<string[]>(() => {
    try {
      const raw = window.sessionStorage.getItem('campusos:admin-user-hint');
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { assignments?: Array<{ role: string }> };
      return (parsed.assignments ?? []).map((entry) => entry.role);
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const syncFromLocation = () => {
      const explicit = readExplicitPortal();
      setPortal(explicit ?? 'admin');
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const syncRoles = () => {
      fetch('/api/auth/me', { credentials: 'include' })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { data?: { assignments?: Array<{ role: string }> } } | null) => {
          if (!active) return;
          const userRoles = (payload?.data?.assignments ?? []).map((entry) => entry.role);
          setRoles(userRoles);
          if (!readExplicitPortal() && userRoles.length > 0 && !userRoles.some((role) => ADMIN_ROLES.has(role))) {
            let nextPortal: PortalMode = 'library';
            if (userRoles.includes('EXAM_ADMIN')) nextPortal = 'exam';
            else if (userRoles.includes('STUDENT')) nextPortal = 'student';
            else if (userRoles.includes('PARENT')) nextPortal = 'parent';
            else if (userRoles.includes('DEAN') || userRoles.includes('HOD') || userRoles.includes('FACULTY')) nextPortal = 'faculty';
            setPortal(nextPortal);
            if (window.location.pathname.startsWith('/erp')) {
              window.history.replaceState(null, '', `/${nextPortal}`);
            }
          }
        })
        .catch(() => undefined);
    };
    syncRoles();
    window.addEventListener('campusos:auth-changed', syncRoles);
    return () => {
      active = false;
      window.removeEventListener('campusos:auth-changed', syncRoles);
    };
  }, []);

  // Keep browser document.title synced with the active portal when switching.
  useEffect(() => {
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
  }, [portal]);

  // Warm sibling portal chunks once after idle for IT_CELL_ADMIN so switching portals feels instantaneous.
  useEffect(() => {
    if (!roles.includes('IT_CELL_ADMIN')) return;
    const timer = window.setTimeout(() => {
      (Object.keys(portalLoaders) as PortalMode[]).forEach((key) => {
        if (key !== portal) void portalLoaders[key]().catch(() => undefined);
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [roles, portal]);

  /**
   * Purpose: Switch the active portal view with startTransition so React keeps UI responsive instead of flashing a blocking fallback.
   * Inputs: next target PortalMode.
   * Outputs: None.
   * Side Effects: Updates browser history and triggers non-blocking portal transition.
   */
  function switchPortal(next: PortalMode) {
    const targetPath = next === 'admin' ? '/admin' : `/${next}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    startTransition(() => {
      setPortal(next);
    });
  }

  const isItCellAdmin = roles.includes('IT_CELL_ADMIN');
  const portalSwitcher: PortalSwitchOption[] = [];
  // Only IT_CELL_ADMIN receives cross-portal switching (including standalone Comm Desk).
  // All other roles use the embedded Communication section inside their own portal sidebar
  // so they never leave their portal or lose context when navigating back.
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
      <LibraryPortal onSwitchToAdmin={() => switchPortal('admin')} portalSwitcher={switcherProp} />
    ) : portal === 'parent' ? (
      <ParentPortal onSwitchToAdmin={() => switchPortal('admin')} portalSwitcher={switcherProp} />
    ) : portal === 'exam' ? (
      <ExamPortal onSwitchPortal={switchPortal} portalSwitcher={switcherProp} />
    ) : (
      <AdminPortal portalSwitcher={switcherProp} />
    );

  return (
    <Suspense fallback={<LoadingState message="Loading portal…" />}>
      {content}
    </Suspense>
  );
}
