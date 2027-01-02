const ACTIVE_PORTAL_KEY = 'campusos:active-portal';
const LAST_NAV_PREFIX = 'campusos:last-nav:';

/**
 * Purpose: Persist the currently active ERP portal key in sessionStorage so F5 refresh restores it under stealth /erp.
 * Inputs: portal key string (e.g. 'admin', 'faculty', 'student').
 * Outputs: None.
 * Side Effects: Writes non-sensitive portal key to window.sessionStorage.
 */
export function saveActivePortal(portal: string): void {
  try {
    window.sessionStorage.setItem(ACTIVE_PORTAL_KEY, portal);
  } catch {
    // Ignore storage errors (private mode / disabled storage).
  }
}

/**
 * Purpose: Read the last active ERP portal key from sessionStorage (caller MUST validate against /api/auth/me roles).
 * Inputs: None.
 * Outputs: Stored portal key string or null.
 * Side Effects: Reads window.sessionStorage.
 */
export function readActivePortal(): string | null {
  try {
    const val = window.sessionStorage.getItem(ACTIVE_PORTAL_KEY)?.trim();
    return val || null;
  } catch {
    return null;
  }
}

/**
 * Purpose: Persist the last active tab/section ID for a given portal in sessionStorage so F5 refresh keeps the user in place.
 * Inputs: portalKey string and navId string.
 * Outputs: None.
 * Side Effects: Writes non-sensitive tab ID to window.sessionStorage.
 */
export function saveLastNavTab(portalKey: string, navId: string): void {
  try {
    window.sessionStorage.setItem(`${LAST_NAV_PREFIX}${portalKey}`, navId);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Purpose: Read and validate the last active tab/section ID for a given portal from sessionStorage.
 * Inputs: portalKey string and readonly array of allowed tab IDs.
 * Outputs: Matching valid tab ID or null.
 * Side Effects: Reads window.sessionStorage.
 */
export function readLastNavTab<T extends string>(portalKey: string, validTabs: readonly T[]): T | null {
  try {
    const saved = window.sessionStorage.getItem(`${LAST_NAV_PREFIX}${portalKey}`);
    if (!saved) return null;
    return validTabs.includes(saved as T) ? (saved as T) : null;
  } catch {
    return null;
  }
}

/**
 * Purpose: Clear all saved ERP portal and tab navigation state on Sign Out so shared devices never leak the previous user's view.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Removes campusos:active-portal and all campusos:last-nav:* keys from window.sessionStorage.
 */
export function clearErpNavState(): void {
  try {
    window.sessionStorage.removeItem(ACTIVE_PORTAL_KEY);
    const toRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(LAST_NAV_PREFIX)) toRemove.push(key);
    }
    for (const key of toRemove) window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}
