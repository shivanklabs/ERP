import { useEffect, useState } from 'react';
import FinancePortal from '../../../modules/yash-finance/frontend/src/FinancePortal';
import AdminPortal from '../../../modules/shivank-admin/frontend/src/AdminPortal';
import FacultyPortal from '../../../modules/shivank-faculty/frontend/src/FacultyPortal';
import StudentPortal from '../../../modules/dev-student/frontend/src/StudentPortal';
import LibraryPortal from '../../../modules/saurabh-library/frontend/src/LibraryPortal';
// Temporarily hidden from frontend:
// import ParentPortal from '../../../modules/shivank-parent/frontend/src/ParentPortal';
import ExamPortal from '../../../modules/nishta-exam/frontend/src/ExamPortal';
import CommunicationPortal from '../../../modules/communication/frontend/src/CommunicationPortal';
import type { PortalSwitchOption } from '../../../shared/components/src';

type PortalMode = 'admin' | 'faculty' | 'student' | 'library' | /* 'parent' | */ 'exam' | 'finance' | 'comm';
const ADMIN_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR']);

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
  // Temporarily hidden from frontend:
  // if (pathname === '/parent' || pathname.startsWith('/parent/') || hash.includes('parent')) return 'parent';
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
  const [roles, setRoles] = useState<string[]>([]);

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
            if (userRoles.includes('EXAM_ADMIN')) setPortal('exam');
            else if (userRoles.includes('STUDENT')) setPortal('student');
            // Temporarily hidden from frontend:
            // else if (userRoles.includes('PARENT')) setPortal('parent');
            else if (userRoles.includes('FACULTY')) setPortal('faculty');
            else setPortal('library');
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

  /**
   * Purpose: Switch the active portal view and synchronize browser URL.
   * Inputs: next target PortalMode.
   * Outputs: None.
   * Side Effects: Updates React state and browser history.
   */
  function switchPortal(next: PortalMode) {
    if (next === 'finance') {
      window.history.pushState(null, '', '/finance');
    } else if (next === 'comm') {
      window.history.pushState(null, '', '/comm');
    } else if (next === 'faculty') {
      window.history.pushState(null, '', '/faculty');
    } else if (next === 'student') {
      window.history.pushState(null, '', '/student');
    } else if (next === 'library') {
      window.history.pushState(null, '', '/library');
    // Temporarily hidden from frontend:
    // } else if (next === 'parent') {
    //   window.history.pushState(null, '', '/parent');
    } else if (next === 'exam') {
      window.history.pushState(null, '', '/exam');
    } else {
      window.history.pushState(null, '', '/admin');
    }
    setPortal(next);
  }

  const isItCellAdmin = roles.includes('IT_CELL_ADMIN');
  const portalSwitcher: PortalSwitchOption[] = [];
  // Only IT_CELL_ADMIN receives cross-portal switching; all other IDs stay permanently on their Admin-assigned portal.
  if (isItCellAdmin) {
    portalSwitcher.push(
      { id: 'admin', label: 'Admin', active: portal === 'admin', onClick: () => switchPortal('admin') },
      { id: 'faculty', label: 'Faculty', active: portal === 'faculty', onClick: () => switchPortal('faculty') },
      { id: 'exam', label: 'Exam Cell', active: portal === 'exam', onClick: () => switchPortal('exam') },
      { id: 'student', label: 'Student', active: portal === 'student', onClick: () => switchPortal('student') },
      { id: 'library', label: 'Library', active: portal === 'library', onClick: () => switchPortal('library') },
      { id: 'finance', label: 'Finance', active: portal === 'finance', onClick: () => switchPortal('finance') },
      // Temporarily hidden from frontend:
      // { id: 'parent', label: 'Parent', active: portal === 'parent', onClick: () => switchPortal('parent') },
    );
  }
  if (roles.length > 0 && !portalSwitcher.some((entry) => entry.id === 'comm')) {
    if (portalSwitcher.length === 0) {
      if (portal === 'library') portalSwitcher.push({ id: 'library', label: 'Library', active: true, onClick: () => switchPortal('library') });
      else if (portal === 'faculty') portalSwitcher.push({ id: 'faculty', label: 'Faculty', active: true, onClick: () => switchPortal('faculty') });
      else if (portal === 'finance') portalSwitcher.push({ id: 'finance', label: 'Finance', active: true, onClick: () => switchPortal('finance') });
      else if (portal === 'exam') portalSwitcher.push({ id: 'exam', label: 'Exam Cell', active: true, onClick: () => switchPortal('exam') });
      else if (portal === 'student') portalSwitcher.push({ id: 'student', label: 'Student', active: true, onClick: () => switchPortal('student') });
      else if (portal === 'admin') portalSwitcher.push({ id: 'admin', label: 'Admin', active: true, onClick: () => switchPortal('admin') });
    }
    portalSwitcher.push({ id: 'comm', label: 'Comm Desk', active: portal === 'comm', onClick: () => switchPortal('comm') });
  }
  const switcherProp = portalSwitcher.length > 1 ? portalSwitcher : undefined;

  if (portal === 'comm') return <CommunicationPortal portalSwitcher={switcherProp} />;
  if (portal === 'finance') return <FinancePortal portalSwitcher={switcherProp} />;

  if (portal === 'faculty') {
    return <FacultyPortal portalSwitcher={switcherProp} />;
  }

  if (portal === 'student') {
    return <StudentPortal portalSwitcher={switcherProp} />;
  }

  if (portal === 'library') {
    return <LibraryPortal onSwitchToAdmin={() => switchPortal('admin')} portalSwitcher={switcherProp} />;
  }

  // Temporarily hidden from frontend:
  // if (portal === 'parent') {
  //   return <ParentPortal onSwitchToAdmin={() => switchPortal('admin')} portalSwitcher={switcherProp} />;
  // }

  if (portal === 'exam') {
    return <ExamPortal onSwitchPortal={switchPortal} portalSwitcher={switcherProp} />;
  }

  return <AdminPortal portalSwitcher={switcherProp} />;
}
