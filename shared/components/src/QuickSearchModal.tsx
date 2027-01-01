import { useEffect, useMemo, useRef, useState } from 'react';
import { SwissIcon } from './Icons';

export interface QuickSearchResultItem {
  id: string;
  category: 'departments' | 'programs' | 'courses' | 'faculty' | 'students' | 'timetable' | 'notices';
  title: string;
  subtitle: string;
  meta?: string;
}

const CATEGORY_LABELS: Record<QuickSearchResultItem['category'], string> = {
  departments: 'Departments',
  programs: 'Programs',
  courses: 'Courses',
  faculty: 'Faculty & Staff',
  students: 'Students',
  timetable: 'Timetable',
  notices: 'Notices',
};

/**
 * Purpose: Render a lightweight, RBAC-scoped Ctrl+K / Cmd+K Quick Search command palette fetching GET /api/quick-search?q=...
 * Inputs: open boolean, onClose callback, and onSelectItem callback receiving the chosen QuickSearchResultItem.
 * Outputs: Modal command palette JSX or null when closed.
 * Side Effects: Debounces API search by 250ms and supports Up/Down/Enter/Escape keyboard navigation.
 */
export function QuickSearchModal({
  open,
  onClose,
  onSelectItem,
}: {
  open: boolean;
  onClose: () => void;
  onSelectItem: (item: QuickSearchResultItem) => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<QuickSearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setItems([]);
      setError('');
      setActiveIndex(0);
      return undefined;
    }
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(focusTimer);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setItems([]);
      setError('');
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      fetch(`/api/quick-search?q=${encodeURIComponent(trimmed)}`, {
        credentials: 'include',
        signal: controller.signal,
      })
        .then(async (res) => {
          const body = (await res.json().catch(() => ({}))) as {
            data?: { items?: QuickSearchResultItem[] };
            error?: string;
          };
          if (!res.ok) throw new Error(body.error || `Search failed (HTTP ${res.status})`);
          setItems(Array.isArray(body.data?.items) ? body.data.items : []);
          setActiveIndex(0);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setError(err instanceof Error ? err.message : 'Unable to search right now.');
          setItems([]);
        })
        .finally(() => setLoading(false));
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const grouped = useMemo(() => {
    const map = new Map<QuickSearchResultItem['category'], QuickSearchResultItem[]>();
    for (const item of items) {
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    }
    return Array.from(map.entries());
  }, [items]);

  if (!open) return null;

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      onSelectItem(items[activeIndex]);
      onClose();
    }
  }

  let flatCursor = -1;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="quick-search-modal" role="dialog" aria-modal="true" aria-label="Quick search">
        <div className="quick-search-input-row">
          <SwissIcon name="search" size={16} />
          <input
            ref={inputRef}
            className="quick-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search departments, courses, faculty, students, or notices…"
            aria-label="Quick search ERP"
          />
          <button type="button" className="close-btn" onClick={onClose} aria-label="Close quick search">
            <SwissIcon name="close" size={14} />
          </button>
        </div>

        <div className="quick-search-results">
          {error ? (
            <div className="empty-state">{error}</div>
          ) : query.trim().length < 2 ? (
            <div className="empty-state">Type at least 2 characters to search within your authorized scope.</div>
          ) : loading ? (
            <div className="empty-state">Searching…</div>
          ) : items.length === 0 ? (
            <div className="empty-state">No matches found for &ldquo;{query.trim()}&rdquo;.</div>
          ) : (
            grouped.map(([category, groupItems]) => (
              <div key={category} className="quick-search-group">
                <div className="quick-search-group-label">{CATEGORY_LABELS[category]}</div>
                {groupItems.map((item) => {
                  flatCursor += 1;
                  const idx = flatCursor;
                  return (
                    <button
                      key={`${category}-${item.id}`}
                      type="button"
                      className={`quick-search-item${idx === activeIndex ? ' active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onSelectItem(item);
                        onClose();
                      }}
                    >
                      <div style={{ minWidth: 0, textAlign: 'left' }}>
                        <div className="primary-text" style={{ fontSize: 13 }}>{item.title}</div>
                        <div className="secondary-text" style={{ fontSize: 11.5 }}>{item.subtitle}</div>
                      </div>
                      {item.meta && <span className="secondary-text tabular-nums" style={{ fontSize: 11 }}>{item.meta}</span>}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="quick-search-foot">
          <span>Use Up/Down to navigate · Enter to open · Esc to close</span>
        </div>
      </div>
    </div>
  );
}
