import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SwissIcon, type SwissIconName } from './Icons';
import { SwissBrand } from './Primitives';
import { QuickSearchModal, type QuickSearchResultItem } from './QuickSearchModal';
import { SearchSuggestInput, type SearchSuggestionItem } from './SearchSuggestInput';

export type NavItemSpec = {
  id: string;
  label: string;
  icon: SwissIconName;
  badge?: number;
};

export type NavGroupSpec = {
  label: string;
  items: NavItemSpec[];
};

export type PortalSwitchOption = {
  id: string;
  label: string;
  active?: boolean;
  onClick: () => void;
};

/**
 * Purpose: Compute 1-2 uppercase initials from a user display name for the topbar identity badge.
 * Inputs: Display name string.
 * Outputs: Initials string.
 * Side Effects: None.
 */
function formatInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Purpose: Render the unified Swiss Academic Application Shell shared across all ERP portals (sidebar, topbar, portal switcher, search, user menu, mobile drawer, toast).
 * Inputs: Shell metadata, navigation groups, active section, search state, portal switcher items, user info, and main content children.
 * Outputs: Complete responsive ERP shell layout.
 * Side Effects: Manages mobile navigation drawer toggle state and triggers navigation/search/sign-out callbacks.
 */
export function PortalShell({
  portalLabel,
  brandMark = 'C',
  breadcrumbRoot,
  breadcrumbCurrent,
  navGroups,
  activeNavId,
  onSelectNav,
  footerTitle = 'Academic Workspace',
  footerCaption,
  sidebarExtra,
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Search this page',
  searchSuggestions,
  onSearchSelect,
  onQuickSearchSelect,
  portalSwitcher,
  onNotificationsClick,
  hasUnreadNotifications = false,
  userName,
  userRole,
  onSignOut,
  toast,
  children,
}: {
  portalLabel: string;
  brandMark?: string;
  breadcrumbRoot: string;
  breadcrumbCurrent: string;
  navGroups: NavGroupSpec[];
  activeNavId: string;
  onSelectNav: (id: string) => void;
  footerTitle?: string;
  footerCaption: string;
  sidebarExtra?: ReactNode;
  searchQuery?: string;
  onSearchChange?: (nextQuery: string) => void;
  searchPlaceholder?: string;
  searchSuggestions?: SearchSuggestionItem[];
  onSearchSelect?: (item: SearchSuggestionItem) => void;
  onQuickSearchSelect?: (item: QuickSearchResultItem) => void;
  portalSwitcher?: PortalSwitchOption[];
  onNotificationsClick?: () => void;
  hasUnreadNotifications?: boolean;
  userName: string;
  userRole: string;
  onSignOut: () => void;
  toast?: string;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const navHistoryRef = useRef<string[]>([activeNavId]);
  const lastNavRef = useRef<string>(activeNavId);

  useEffect(() => {
    if (lastNavRef.current !== activeNavId) {
      navHistoryRef.current.push(lastNavRef.current);
      if (navHistoryRef.current.length > 25) navHistoryRef.current.shift();
      lastNavRef.current = activeNavId;
    }
  }, [activeNavId]);

  useEffect(() => {
    const firstNavId = navGroups.flatMap((group) => group.items)[0]?.id;
    const handleErpBack = () => {
      const prev = navHistoryRef.current.pop();
      if (prev && prev !== lastNavRef.current) {
        lastNavRef.current = prev;
        setMobileOpen(false);
        onSelectNav(prev);
      } else if (firstNavId && firstNavId !== lastNavRef.current) {
        lastNavRef.current = firstNavId;
        setMobileOpen(false);
        onSelectNav(firstNavId);
      }
    };
    window.addEventListener('campusos:erp-back', handleErpBack);
    return () => window.removeEventListener('campusos:erp-back', handleErpBack);
  }, [navGroups, onSelectNav]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /**
   * Purpose: Select a navigation item and close the mobile drawer when active.
   * Inputs: Target navigation ID string.
   * Outputs: None.
   * Side Effects: Updates local mobile drawer state and invokes onSelectNav.
   */
  function handleNavClick(id: string) {
    setMobileOpen(false);
    onSelectNav(id);
  }

  return (
    <div className="app-shell">
      <div
        className={`mobile-overlay ${mobileOpen ? 'show' : ''}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`} aria-label={`${portalLabel} navigation`}>
        <SwissBrand portalLabel={portalLabel} mark={brandMark} />
        <div className="sidebar-scroll">
          {navGroups.map((group) =>
            group.items.length > 0 ? (
              <div key={group.label} className="nav-group">
                <div className="nav-label">{group.label}</div>
                <nav className="nav-list">
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`nav-item ${activeNavId === item.id ? 'active' : ''}`}
                      aria-current={activeNavId === item.id ? 'page' : undefined}
                      onClick={() => handleNavClick(item.id)}
                    >
                      <span className="nav-icon" aria-hidden="true">
                        <SwissIcon name={item.icon} size={15} />
                      </span>
                      <span className="nav-text">{item.label}</span>
                      {typeof item.badge === 'number' && item.badge > 0 && (
                        <span className="nav-badge tabular-nums">{item.badge}</span>
                      )}
                    </button>
                  ))}
                </nav>
              </div>
            ) : null,
          )}
        </div>
        {sidebarExtra}
        <div className="sidebar-bottom">
          <div className="campus-chip">
            <div className="campus-title">{footerTitle}</div>
            <div className="campus-caption">{footerCaption}</div>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <SwissIcon name="menu" size={16} />
            </button>
            <div className="crumb">
              <span>{breadcrumbRoot}</span>
              <span className="crumb-sep" aria-hidden="true">/</span>
              <strong>{breadcrumbCurrent}</strong>
            </div>
          </div>

          <div className="top-actions">
            {portalSwitcher && portalSwitcher.length > 0 && (
              <nav className="portal-switcher" aria-label="Switch ERP portal">
                {portalSwitcher.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`portal-tab ${option.active ? 'active' : ''}`}
                    onClick={option.onClick}
                  >
                    {option.label}
                  </button>
                ))}
              </nav>
            )}

            {onSearchChange !== undefined && (
              searchSuggestions && searchSuggestions.length > 0 ? (
                <div className="searchbox" style={{ padding: 0, border: 0, background: 'transparent' }}>
                  <SearchSuggestInput
                    value={searchQuery ?? ''}
                    onChange={onSearchChange}
                    suggestions={searchSuggestions}
                    onSelect={onSearchSelect}
                    placeholder={searchPlaceholder}
                    ariaLabel="Search current page"
                    showOnFocusEmpty={false}
                  />
                </div>
              ) : (
                <label className="searchbox">
                  <SwissIcon name="search" size={14} />
                  <input
                    aria-label="Search current page"
                    placeholder={searchPlaceholder}
                    value={searchQuery ?? ''}
                    onChange={(event) => onSearchChange(event.target.value)}
                  />
                </label>
              )
            )}

            <button
              type="button"
              className="btn btn-sm"
              aria-label="Open quick search (Ctrl+K)"
              title="Quick Search (Ctrl+K)"
              onClick={() => setQuickOpen(true)}
              style={{ height: 36, color: 'var(--ink-muted)' }}
            >
              <SwissIcon name="search" size={14} />
              <span className="quick-search-kbd">Ctrl+K</span>
            </button>

            {onNotificationsClick && (
              <button
                type="button"
                className="icon-button"
                aria-label="Notifications"
                onClick={onNotificationsClick}
              >
                <SwissIcon name="bell" size={16} />
                {hasUnreadNotifications && <i className="notify-dot" />}
              </button>
            )}

            <span className="top-divider" />

            <div className="user-menu">
              <div className="user-avatar" aria-hidden="true">{formatInitials(userName)}</div>
              <div className="user-copy">
                <div className="user-name">{userName}</div>
                <div className="user-role">{userRole}</div>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Sign out"
                title="Sign out"
                onClick={onSignOut}
              >
                <SwissIcon name="logout" size={15} />
              </button>
            </div>
          </div>
        </header>

        <main className="content">
          <div key={activeNavId} className="erp-tab-panel">
            {children}
          </div>
        </main>
      </div>

      <QuickSearchModal
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        onSelectItem={(item) => {
          if (onQuickSearchSelect) onQuickSearchSelect(item);
          else if (onSearchChange) onSearchChange(item.title);
        }}
      />

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
