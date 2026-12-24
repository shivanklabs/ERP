import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

export type SearchSuggestionItem = {
  id: string;
  label: string;
  code?: string;
  meta?: string;
  searchValue?: string;
};

/**
 * Purpose: Match a query against suggestion label, unique code/ID, and meta using token-based AND matching so first or last words of a name always surface matches.
 * Inputs: SearchSuggestionItem and raw query string.
 * Outputs: Boolean true when every query token matches at least one searchable field.
 * Side Effects: None.
 */
function matchesSuggestion(item: SearchSuggestionItem, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  const haystack = `${item.label} ${item.code ?? ''} ${item.meta ?? ''} ${item.searchValue ?? ''}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/**
 * Purpose: Render a Swiss Academic reusable search input with live autocomplete suggestions matching first/last name words or unique IDs.
 * Inputs: value, onChange, suggestions list, optional onSelect callback, placeholder, ariaLabel, maxSuggestions, and className.
 * Outputs: Search input wrapped with keyboard-navigable suggestion dropdown and clear button.
 * Side Effects: Attaches mousedown listener on document to close dropdown when clicking outside.
 */
export function SearchSuggestInput({
  value,
  onChange,
  suggestions,
  onSelect,
  placeholder = 'Search by name or unique ID…',
  ariaLabel = 'Search',
  maxSuggestions = 8,
  className = '',
  showOnFocusEmpty = true,
}: {
  value: string;
  onChange: (next: string) => void;
  suggestions: SearchSuggestionItem[];
  onSelect?: (item: SearchSuggestionItem) => void;
  placeholder?: string;
  ariaLabel?: string;
  maxSuggestions?: number;
  className?: string;
  showOnFocusEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const q = value.trim();
    if (!q && !showOnFocusEmpty) return [];
    const seen = new Set<string>();
    const out: SearchSuggestionItem[] = [];
    for (const item of suggestions) {
      if (seen.has(item.id)) continue;
      if (!matchesSuggestion(item, q)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= maxSuggestions) break;
    }
    return out;
  }, [suggestions, value, maxSuggestions, showOnFocusEmpty]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const chooseItem = (item: SearchSuggestionItem) => {
    onChange(item.searchValue ?? item.code ?? item.label);
    onSelect?.(item);
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open || filtered.length === 0) {
      if (event.key === 'ArrowDown' && filtered.length > 0) {
        setOpen(true);
        setActiveIndex(0);
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? filtered.length - 1 : prev - 1));
    } else if (event.key === 'Enter' && activeIndex >= 0 && activeIndex < filtered.length) {
      event.preventDefault();
      chooseItem(filtered[activeIndex]);
    } else if (event.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div ref={containerRef} className={`swiss-suggest-wrap ${className}`.trim()}>
      <input
        className="input swiss-suggest-input"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={open && filtered.length > 0}
        autoComplete="off"
      />
      {value && (
        <button
          type="button"
          className="swiss-suggest-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            setOpen(false);
            setActiveIndex(-1);
          }}
        >
          ×
        </button>
      )}
      {open && filtered.length > 0 && (
        <ul className="swiss-suggest-list" role="listbox" aria-label="Search suggestions">
          {filtered.map((item, idx) => (
            <li key={item.id} role="option" aria-selected={idx === activeIndex}>
              <button
                type="button"
                className={`swiss-suggest-option${idx === activeIndex ? ' is-active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  chooseItem(item);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
              >
                <div className="swiss-suggest-option-top">
                  <span className="swiss-suggest-label">{item.label}</span>
                  {item.code && <span className="swiss-suggest-code">{item.code}</span>}
                </div>
                {item.meta && <div className="swiss-suggest-meta">{item.meta}</div>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
