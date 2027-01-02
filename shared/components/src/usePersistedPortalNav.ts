import { useCallback, useEffect, useState } from 'react';
import { readLastNavTab, saveLastNavTab } from './erpNavState';

/**
 * Purpose: Manage persisted active portal tab state (survives F5 refresh) plus a bounded LRU set of visited tabs for KeepAliveTab.
 * Inputs: portalKey (unique per portal), defaultTab fallback, validTabs allowlist, and optional maxAlive LRU cap (default 6).
 * Outputs: activeTab, setActiveTab, isVisited(tab), and resetNav().
 * Side Effects: Persists activeTab to sessionStorage under campusos:last-nav:<portalKey>.
 */
export function usePersistedPortalNav<T extends string>(
  portalKey: string,
  defaultTab: T,
  validTabs: readonly T[],
  maxAlive = 6,
): {
  activeTab: T;
  setActiveTab: (next: T) => void;
  isVisited: (tab: T) => boolean;
  resetNav: () => void;
} {
  const [activeTab, setActiveTabState] = useState<T>(
    () => readLastNavTab(portalKey, validTabs) ?? defaultTab,
  );
  const [visitedOrder, setVisitedOrder] = useState<T[]>(() => {
    const initial = readLastNavTab(portalKey, validTabs) ?? defaultTab;
    return [initial];
  });

  useEffect(() => {
    saveLastNavTab(portalKey, activeTab);
  }, [portalKey, activeTab]);

  const setActiveTab = useCallback(
    (next: T) => {
      setActiveTabState(next);
      setVisitedOrder((prev) => {
        const deduped = prev.filter((item) => item !== next);
        deduped.push(next);
        if (deduped.length > maxAlive) {
          return deduped.slice(deduped.length - maxAlive);
        }
        return deduped;
      });
    },
    [maxAlive],
  );

  const isVisited = useCallback(
    (tab: T) => tab === activeTab || visitedOrder.includes(tab),
    [activeTab, visitedOrder],
  );

  const resetNav = useCallback(() => {
    setActiveTabState(defaultTab);
    setVisitedOrder([defaultTab]);
  }, [defaultTab]);

  return { activeTab, setActiveTab, isVisited, resetNav };
}
