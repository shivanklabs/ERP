import { useEffect, type ReactNode } from 'react';
import { SwissIcon } from './Icons';

export interface ProfileDrawerField {
  label: string;
  value?: string | number | null;
  mono?: boolean;
}

export interface ProfileDrawerAction {
  label: string;
  href?: string;
  onClick?: () => void;
  variant?: 'default' | 'primary';
  disabled?: boolean;
}

/**
 * Purpose: Render a reusable Soft Swiss right-side slide-over ProfileDetailDrawer (full-screen sheet on <640px mobile)
 * displaying 100% of a staff/student/leadership record with quick actions (Copy ID, Call, Email, Jump to Class).
 * Inputs: open/title/subtitle/eyebrow/avatar, fields array, optional extra children, quick actions, and onClose callback.
 * Outputs: Accessible dialog drawer JSX or null when closed.
 * Side Effects: Locks body scroll while open and registers Escape key listener.
 */
export function ProfileDetailDrawer({
  open,
  eyebrow,
  title,
  subtitle,
  avatarText,
  avatarUrl,
  badges,
  fields,
  extra,
  actions,
  onClose,
}: {
  open: boolean;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  avatarText?: string;
  avatarUrl?: string;
  badges?: ReactNode;
  fields: ProfileDrawerField[];
  extra?: ReactNode;
  actions?: ProfileDrawerAction[];
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const hasPhoto = Boolean(avatarUrl && (avatarUrl.startsWith('data:image/') || avatarUrl.startsWith('https://')));

  return (
    <div
      className="profile-drawer-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="profile-drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="profile-drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            {hasPhoto ? (
              <img src={avatarUrl} alt={title} className="profile-drawer-avatar-img" />
            ) : (
              <div className="profile-drawer-avatar" aria-hidden="true">
                {avatarText || '?'}
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              {eyebrow && (
                <div className="profile-drawer-eyebrow">{eyebrow}</div>
              )}
              <h2 className="profile-drawer-title">{title}</h2>
              {subtitle && (
                <div className="secondary-text tabular-nums" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                  {subtitle}
                </div>
              )}
            </div>
          </div>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Close profile drawer">
            <SwissIcon name="close" size={14} />
          </button>
        </div>

        {badges && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 22px 14px' }}>
            {badges}
          </div>
        )}

        <div className="profile-drawer-body">
          <div className="profile-drawer-grid">
            {fields.map((field) => {
              const display =
                field.value === null || field.value === undefined || field.value === '' ? '—' : String(field.value);
              return (
                <div key={field.label} style={{ minWidth: 0 }}>
                  <div className="profile-drawer-label">{field.label}</div>
                  <div
                    className={field.mono ? 'tabular-nums profile-drawer-val' : 'profile-drawer-val'}
                    style={{ color: display === '—' ? 'var(--ink-muted)' : 'var(--ink-primary)' }}
                  >
                    {display}
                  </div>
                </div>
              );
            })}
          </div>
          {extra && <div style={{ marginTop: 18 }}>{extra}</div>}
        </div>

        {actions && actions.length > 0 && (
          <div className="profile-drawer-foot">
            {actions.map((act) =>
              act.href ? (
                <a
                  key={act.label}
                  href={act.href}
                  className={`btn btn-sm${act.variant === 'primary' ? ' btn-primary' : ''}`}
                >
                  {act.label}
                </a>
              ) : (
                <button
                  key={act.label}
                  type="button"
                  disabled={act.disabled}
                  className={`btn btn-sm${act.variant === 'primary' ? ' btn-primary' : ''}`}
                  onClick={act.onClick}
                >
                  {act.label}
                </button>
              ),
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
