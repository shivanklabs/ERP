import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { SwissIcon } from './Icons';

type CampusSpotlightSlide = {
  src: string;
  label: string;
};

const CAMPUS_SPOTLIGHT_SLIDES: readonly CampusSpotlightSlide[] = [
  { src: '/images/campus/slider-1.jpg', label: 'DPG Degree College Campus' },
  { src: '/images/campus/welcome-campus.jpg', label: 'Main Campus Grounds' },
  { src: '/images/campus/campus-why.jpg', label: 'Academic Block' },
  { src: '/images/campus/library.jpg', label: 'Central Library' },
  { src: '/images/campus/computer-lab.jpg', label: 'Computer Laboratory' },
  { src: '/images/campus/innovative-labs.jpg', label: 'Innovation Labs' },
  { src: '/images/campus/classroom-1.jpg', label: 'Lecture Hall' },
  { src: '/images/campus/sports-1.jpg', label: 'Sports Complex' },
];

const SPOTLIGHT_INTERVAL_MS = 7000;

export type StatItem = {
  label: string;
  value: string | number;
  note: string;
  trend?: string;
};

/**
 * Purpose: Render the CampusOS monogram and institutional header block for sidebars and auth cards.
 * Inputs: portalLabel subtitle (e.g., "Administration"), optional short mark letter (default "C").
 * Outputs: Brand header JSX element.
 * Side Effects: None.
 */
export function SwissBrand({ portalLabel, mark = 'C' }: { portalLabel: string; mark?: string }) {
  return (
    <div className="brand">
      <div className="brand-mark" aria-hidden="true">{mark}</div>
      <div>
        <div className="brand-name">CampusOS</div>
        <div className="brand-sub">{portalLabel}</div>
      </div>
    </div>
  );
}

/**
 * Purpose: Render a standardized Swiss editorial page heading with eyebrow, display title, subtitle, and action controls.
 * Inputs: eyebrow text, title string, optional subtitle string, and optional actions ReactNode.
 * Outputs: PageHeader JSX element.
 * Side Effects: None.
 */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </header>
  );
}

/**
 * Purpose: Render a horizontal hairline-divided metric strip in place of repetitive floating SaaS KPI cards.
 * Inputs: items array of StatItem objects.
 * Outputs: StatStrip JSX section.
 * Side Effects: None.
 */
export function StatStrip({ items }: { items: StatItem[] }) {
  return (
    <section className="stat-strip" aria-label="Key institutional metrics">
      {items.map((item) => (
        <article key={item.label} className="stat-cell">
          <div className="stat-label">{item.label}</div>
          <div className="stat-value tabular-nums">{item.value}</div>
          <div className="stat-note">
            {item.trend && <span className="stat-trend">{item.trend}</span>}
            <span>{item.note}</span>
          </div>
        </article>
      ))}
    </section>
  );
}

/**
 * Purpose: Render a disciplined Swiss content section with a ruled header and crisp 1px grid framing.
 * Inputs: title, optional caption, optional header action/actions ReactNode, optional flushBody boolean, and children.
 * Outputs: SectionBlock JSX element.
 * Side Effects: None.
 */
export function SectionBlock({
  title,
  caption,
  action,
  actions,
  flushBody = false,
  className = '',
  children,
}: {
  title: string;
  caption?: string;
  action?: ReactNode;
  actions?: ReactNode;
  flushBody?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const headerAction = action ?? actions;
  return (
    <section className={`section-block ${className}`.trim()}>
      <div className="section-head">
        <div>
          <h2 className="section-title">{title}</h2>
          {caption && <div className="section-caption">{caption}</div>}
        </div>
        {headerAction && <div className="section-action">{headerAction}</div>}
      </div>
      <div className={flushBody ? 'section-body-flush' : 'section-body'}>{children}</div>
    </section>
  );
}

/**
 * Purpose: Render a standardized filter/action toolbar above tables and directories.
 * Inputs: optional left ReactNode and optional right ReactNode.
 * Outputs: FilterToolbar JSX element.
 * Side Effects: None.
 */
export function FilterToolbar({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <div className="toolbar">
      <div className="toolbar-left">{left}</div>
      <div className="toolbar-right">{right}</div>
    </div>
  );
}

/**
 * Purpose: Render a standardized tabular pagination footer.
 * Inputs: summary label, current page, total pages, loading flag, and onPageChange callback.
 * Outputs: Pagination JSX footer.
 * Side Effects: Invokes onPageChange on button clicks.
 */
export function PaginationBar({
  summary,
  page,
  pages,
  loading = false,
  onPageChange,
}: {
  summary: string;
  page: number;
  pages: number;
  loading?: boolean;
  onPageChange: (nextPage: number) => void;
}) {
  return (
    <div className="table-footer">
      <span className="tabular-nums">{summary}</span>
      <div className="pagination">
        <button
          type="button"
          className="page-btn"
          disabled={page <= 1 || loading}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          Previous
        </button>
        <span className="page-btn current tabular-nums">{page} / {pages}</span>
        <button
          type="button"
          className="page-btn"
          disabled={page >= pages || loading}
          onClick={() => onPageChange(Math.min(pages, page + 1))}
        >
          Next
        </button>
      </div>
    </div>
  );
}

/**
 * Purpose: Render a consistent rectangular Swiss status badge with semantic tone mapping.
 * Inputs: status label string (or children fallback) and optional explicit tone override (including short aliases ok/warn/bad/info).
 * Outputs: StatusBadge span element.
 * Side Effects: None.
 */
export function StatusBadge({
  status,
  tone,
  children,
}: {
  status?: string;
  tone?: 'success' | 'warning' | 'danger' | 'neutral' | 'ok' | 'warn' | 'bad' | 'info';
  children?: ReactNode;
}) {
  const rawLabel = status ?? (typeof children === 'string' || typeof children === 'number' ? String(children) : '');
  const normalized = rawLabel.toLowerCase();
  const mappedTone =
    tone === 'ok'
      ? 'success'
      : tone === 'warn'
        ? 'warning'
        : tone === 'bad'
          ? 'danger'
          : tone === 'info'
            ? 'neutral'
            : tone;
  const resolved =
    mappedTone ??
    (['active', 'approved', 'connected', 'verified', 'fulfilled', 'paid_offline'].includes(normalized)
      ? 'success'
      : ['pending', 'unavailable', 'requested', 'waitlisted'].includes(normalized)
        ? 'warning'
        : ['rejected', 'revoked', 'overdue', 'lost', 'failed'].includes(normalized)
          ? 'danger'
          : 'neutral');
  return <span className={`status-pill tone-${resolved}`}>{status ? status.replaceAll('_', ' ') : children}</span>;
}

/**
 * Purpose: Render an editorial inline notice banner with a 3px left rule.
 * Inputs: tone ('info' | 'warning' | 'error'), optional title string, and children content.
 * Outputs: InlineNotice div element.
 * Side Effects: None.
 */
export function InlineNotice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'error';
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={`notice-banner ${tone === 'warning' ? 'warn' : tone === 'error' ? 'error' : ''}`.trim()} role={tone === 'error' ? 'alert' : undefined}>
      {title && <strong style={{ display: 'block', marginBottom: 4 }}>{title}</strong>}
      {children}
    </div>
  );
}

/**
 * Purpose: Render a crisp Swiss modal dialog with backdrop dismissal and accessible labeling.
 * Inputs: title string, optional subtitle, children body, optional footer actions, optional variant ('default' | 'fast' for snappy attendance modals), and onClose callback.
 * Outputs: DialogModal JSX overlay.
 * Side Effects: Calls onClose when backdrop or close button is clicked.
 */
export function DialogModal({
  title,
  subtitle,
  children,
  actions,
  variant = 'default',
  onClose,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  actions?: ReactNode;
  variant?: 'default' | 'fast';
  onClose: () => void;
}) {
  const isFast = variant === 'fast';
  return (
    <div
      className={isFast ? 'modal-backdrop modal-backdrop--fast' : 'modal-backdrop'}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className={isFast ? 'modal modal--fast' : 'modal'} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>
            <h3 className="modal-title">{title}</h3>
            {subtitle && <div className="section-caption" style={{ marginTop: 2 }}>{subtitle}</div>}
          </div>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Close">
            <SwissIcon name="close" size={14} />
          </button>
        </div>
        {children}
        {actions && <div className="modal-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>{actions}</div>}
      </section>
    </div>
  );
}

/**
 * Purpose: Render a standardized form field wrapper with uppercase/clean label.
 * Inputs: label string, optional fullWidth flag, and input children.
 * Outputs: FormField JSX div.
 * Side Effects: None.
 */
export function FormField({
  label,
  fullWidth = false,
  children,
}: {
  label: string;
  fullWidth?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="field" style={fullWidth ? { gridColumn: '1 / -1' } : undefined}>
      <label>{label}</label>
      {children}
    </div>
  );
}

/**
 * Purpose: Render a clean typographic empty state without decorative illustrations.
 * Inputs: message/title string and optional detail/description subtext.
 * Outputs: EmptyState div element.
 * Side Effects: None.
 */
export function EmptyState({
  message,
  detail,
  title,
  description,
  action,
}: {
  message?: string;
  detail?: string;
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  const heading = message ?? title ?? '';
  const body = detail ?? description;
  return (
    <div className="empty-state">
      <div className="empty-title">{heading}</div>
      {body && <div className="empty-detail">{body}</div>}
      {action && <div style={{ marginTop: 12 }}>{action}</div>}
    </div>
  );
}

/**
 * Purpose: Render a centered Swiss authentication/status card over a rotating campus spotlight background.
 * Inputs: portalLabel string, optional mark character, and children card body.
 * Outputs: SwissAuthCard JSX wrapper with auto-refreshing campus backdrop and minimal slide indicator.
 * Side Effects: Starts a periodic interval to rotate campus spotlight images and preloads the next image; respects prefers-reduced-motion.
 */
export function SwissAuthCard({
  portalLabel,
  mark = 'C',
  children,
}: {
  portalLabel: string;
  mark?: string;
  children: ReactNode;
}) {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (prefersReducedMotion || CAMPUS_SPOTLIGHT_SLIDES.length <= 1) return undefined;

    const timerId = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % CAMPUS_SPOTLIGHT_SLIDES.length);
    }, SPOTLIGHT_INTERVAL_MS);

    return () => window.clearInterval(timerId);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || CAMPUS_SPOTLIGHT_SLIDES.length <= 1) return;
    const nextSlide = CAMPUS_SPOTLIGHT_SLIDES[(activeIndex + 1) % CAMPUS_SPOTLIGHT_SLIDES.length];
    const preload = new window.Image();
    preload.src = nextSlide.src;
  }, [activeIndex]);

  const currentSlide = CAMPUS_SPOTLIGHT_SLIDES[activeIndex];
  const slideNumber = String(activeIndex + 1).padStart(2, '0');
  const totalSlides = String(CAMPUS_SPOTLIGHT_SLIDES.length).padStart(2, '0');

  return (
    <div className="login-wrap">
      <div className="login-spotlight-layer" aria-hidden="true">
        {CAMPUS_SPOTLIGHT_SLIDES.map((slide, index) => (
          <div
            key={slide.src}
            className={`login-spotlight-slide ${index === activeIndex ? 'is-active' : ''}`}
            style={{ backgroundImage: `url("${slide.src}")` }}
          />
        ))}
        <div className="login-spotlight-overlay" />
      </div>

      <div className="login-card">
        <SwissBrand portalLabel={portalLabel} mark={mark} />
        {children}
      </div>

      <div className="login-spotlight-caption" aria-label="Campus spotlight gallery">
        <div className="login-spotlight-meta">
          <span className="login-spotlight-index tabular-nums">{slideNumber} / {totalSlides}</span>
          <span className="login-spotlight-label">{currentSlide.label}</span>
        </div>
        <div className="login-spotlight-dots" role="tablist" aria-label="Select campus image">
          {CAMPUS_SPOTLIGHT_SLIDES.map((slide, index) => (
            <button
              key={slide.src}
              type="button"
              role="tab"
              aria-selected={index === activeIndex}
              aria-label={`Show ${slide.label}`}
              className={`login-spotlight-dot ${index === activeIndex ? 'is-active' : ''}`}
              onClick={() => setActiveIndex(index)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Purpose: Render a standardized Swiss Academic loading placeholder state with calm paper shimmer bars.
 * Inputs: Optional message string.
 * Outputs: Accessible status container with loading message and subtle shimmer skeleton.
 * Side Effects: None.
 */
export function LoadingState({ message = 'Loading…' }: { message?: string }) {
  return (
    <div className="empty-state erp-skeleton" role="status" aria-live="polite">
      <div className="erp-skeleton-bars" aria-hidden="true">
        <div className="erp-skeleton-bar" />
        <div className="erp-skeleton-bar erp-skeleton-bar--short" />
      </div>
      <div className="empty-state-title">{message}</div>
    </div>
  );
}

/**
 * Purpose: Render a unified Soft Swiss countdown Undo toast for reversible soft-delete actions across all ERP portals.
 * Inputs: label (deleted item label), expiresAt (epoch ms), busy flag, onUndo callback, and onExpire callback.
 * Outputs: Fixed accessible toast bar with GPU scaleX countdown bar or null once expired.
 * Side Effects: Runs a lightweight 500ms interval updating remaining seconds and auto-clearing on expiry.
 */
export function UndoToast({
  label,
  expiresAt,
  busy = false,
  onUndo,
  onExpire,
}: {
  label: string;
  expiresAt: number;
  busy?: boolean;
  onUndo: () => void;
  onExpire: () => void;
}) {
  const [secsLeft, setSecsLeft] = useState(() => Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
  const [initialDurationMs] = useState(() => Math.max(1000, expiresAt - Date.now()));

  useEffect(() => {
    const tick = () => {
      const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSecsLeft(left);
      if (left <= 0) onExpire();
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [expiresAt, onExpire]);

  if (secsLeft <= 0) return null;

  return (
    <div
      key={expiresAt}
      role="status"
      aria-live="polite"
      className="erp-undo-toast"
      style={{ '--undo-dur': `${initialDurationMs}ms` } as CSSProperties}
    >
      <span>Deleted {label}</span>
      <button
        type="button"
        className="btn btn-sm"
        style={{ background: '#fff', color: 'var(--ink-primary)', fontWeight: 700 }}
        disabled={busy}
        onClick={onUndo}
      >
        {busy ? 'Restoring…' : `Undo (${secsLeft}s)`}
      </button>
      <div className="erp-undo-progress" aria-hidden="true" />
    </div>
  );
}
