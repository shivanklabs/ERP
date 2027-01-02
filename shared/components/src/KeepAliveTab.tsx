import type { ReactNode } from 'react';

/**
 * Purpose: Preserve React state (forms, drafts, filters, loaded rows) across feature/tab switches inside a portal.
 * Lazily mounts a tab on first visit and hides inactive tabs via native `hidden` (`display: none`) instead of unmounting.
 * Inputs: active boolean (currently selected), visited boolean (ever opened within LRU cap), and children ReactNode.
 * Outputs: Wrapper div when visited, otherwise null.
 * Side Effects: None.
 */
export function KeepAliveTab({
  active,
  visited,
  children,
}: {
  active: boolean;
  visited: boolean;
  children: ReactNode;
}) {
  if (!visited) return null;
  return (
    <div
      className={active ? 'erp-tab-panel' : undefined}
      hidden={!active}
      aria-hidden={!active}
    >
      {children}
    </div>
  );
}
