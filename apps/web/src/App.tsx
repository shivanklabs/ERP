import { useEffect, useState } from 'react';
import AdminPortal from '../../../modules/shivank-admin/frontend/src/AdminPortal';
import ParentPortal from '../../../modules/shivank-parent/frontend/src/ParentPortal';
import type { PortalSwitchOption } from '../../../shared/components/src';

type PortalMode = 'admin' | 'parent';
const ADMIN_ROLES = new Set(['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'CLASS_MENTOR']);

/**
 * Purpose: Resolve explicit portal selection from browser pathname or URL hash.
 * Inputs: None.
 * Outputs: PortalMode when explicitly targeted (/admin, /parent, or hash), otherwise null.
 * Side Effects: Reads window.location.pathname and window.location.hash.
 */
function readExplicitPortal(): PortalMode | null {
  const pathname = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  if (pathname === '/parent' || pathname.startsWith('/parent/') || hash.includes('parent')) return 'parent';
  if (pathname === '/admin' || pathname.startsWith('/admin/') || hash.includes('admin')) return 'admin';
  return null;
}

/**
 * Purpose: Root ERP portal shell routing users across Administration and Parent portals using one unified topbar switcher.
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
            if (userRoles.includes('PARENT')) setPortal('parent');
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
    if (next === 'parent') {
      window.history.pushState(null, '', '/parent');
    } else {
      window.history.pushState(null, '', '/admin');
    }
    setPortal(next);
  }

  const isAdmin = roles.some((role) => ADMIN_ROLES.has(role));

  const portalSwitcher: PortalSwitchOption[] = [];
  if (isAdmin) {
    portalSwitcher.push(
      { id: 'admin', label: 'Admin', active: portal === 'admin', onClick: () => switchPortal('admin') },
      { id: 'parent', label: 'Parent', active: portal === 'parent', onClick: () => switchPortal('parent') },
    );
  }

  const switcherProp = portalSwitcher.length > 1 ? portalSwitcher : undefined;

  if (portal === 'parent') {
    return <ParentPortal onSwitchToAdmin={() => switchPortal('admin')} portalSwitcher={switcherProp} />;
  }

  return <AdminPortal portalSwitcher={switcherProp} />;
}
