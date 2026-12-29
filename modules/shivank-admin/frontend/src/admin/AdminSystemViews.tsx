import { useEffect, useState, type FormEvent } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatusBadge,
  SwissAuthCard,
  SwissIcon,
} from '../../../../../shared/components/src';
import { FacultyPolicySettings } from '../FacultyPolicySettings';
import { PortalControlsPanel } from '../SuperAdminViews';
import { formatDateTime, request, type AuditEntry, type Section } from './adminTypes';

/**
 * Purpose: Force temporary password replacement before accessing the Admin Portal.
 * Inputs: CSRF token, onChanged callback, and onSignOut callback.
 * Outputs: PasswordChange form wrapped in SwissAuthCard.
 * Side Effects: Sends POST /api/auth/change-password.
 */
export function PasswordChange({ csrf, onChanged, onSignOut }: { csrf: string; onChanged: () => void; onSignOut: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await request('/auth/change-password', csrf, { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password update failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SwissAuthCard portalLabel="Administration">
      <h1>Set a new password</h1>
      <p>Your temporary password must be replaced before using the portal.</p>
      <form className="login-form" onSubmit={submit}>
        <FormField label="Temporary password">
          <input className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
        </FormField>
        <FormField label="New password">
          <input className="input" type="password" autoComplete="new-password" minLength={6} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required />
          <span className="helper">Use at least 6 characters.</span>
        </FormField>
        <FormField label="Confirm new password">
          <input className="input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
        </FormField>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button className="btn btn-primary" disabled={saving}>{saving ? 'Updating…' : 'Update password'}</button>
        <button type="button" className="btn" onClick={onSignOut}>Sign out</button>
      </form>
    </SwissAuthCard>
  );
}

/**
 * Purpose: Render the immutable audit trail with login/logout session filtering.
 * Inputs: CSRF token, search query string, and refresh counter.
 * Outputs: AuditLogs JSX element.
 * Side Effects: Fetches /api/admin/audit-logs.
 */
export function AuditLogs({ csrf, query, refresh }: { csrf: string; query: string; refresh: number }) {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [category, setCategory] = useState<'all' | 'auth'>('all');
  const [error, setError] = useState('');

  useEffect(() => {
    const suffix = category === 'auth' ? '&category=auth' : '';
    request<{ items: AuditEntry[] }>(`/admin/audit-logs?limit=100${suffix}`, csrf)
      .then((result) => {
        setItems(result.items);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load audit history.'));
  }, [csrf, refresh, category]);

  const shown = items.filter((item) =>
    `${item.actorLabel} ${item.targetLabel ?? ''} ${item.action} ${item.summary}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <>
      <PageHeader
        eyebrow="SECURITY & COMPLIANCE"
        title="Audit logs"
        subtitle="Review per-user login/logout timestamps, account changes, and administrative activity."
        actions={
          <button type="button" className="btn" onClick={() => window.print()}>
            <SwissIcon name="download" size={14} />
            Export
          </button>
        }
      />
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <SectionBlock
        title="Event ledger"
        caption="Immutable trail of logins, logouts, and administrative mutations"
        action={
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${category === 'all' ? 'btn-primary' : ''}`}
              onClick={() => setCategory('all')}
            >
              All events
            </button>
            <button
              type="button"
              className={`btn btn-sm ${category === 'auth' ? 'btn-primary' : ''}`}
              onClick={() => setCategory('auth')}
            >
              Logins &amp; Logouts
            </button>
          </div>
        }
        flushBody
      >
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Action</th>
                <th>User</th>
                <th>Target</th>
                <th>Summary / Session</th>
                <th>Date &amp; Time</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const loginAt = item.metadata?.loginAt;
                const logoutAt = item.metadata?.logoutAt;
                const duration = item.metadata?.durationMinutes;
                return (
                  <tr key={item._id}>
                    <td>
                      <StatusBadge
                        status={item.action}
                        tone={item.action === 'USER_LOGIN' ? 'success' : item.action === 'USER_LOGOUT' ? 'warning' : 'neutral'}
                      />
                    </td>
                    <td className="tabular-nums">{item.actorLabel}</td>
                    <td className="tabular-nums">{item.targetLabel || '—'}</td>
                    <td>
                      <div>{item.summary}</div>
                      {(loginAt || logoutAt) && (
                        <div className="muted tabular-nums" style={{ fontSize: 11, marginTop: 2 }}>
                          {loginAt ? `In: ${formatDateTime(loginAt)}` : ''}
                          {loginAt && logoutAt ? ' · ' : ''}
                          {logoutAt ? `Out: ${formatDateTime(logoutAt)}` : ''}
                          {typeof duration === 'number' ? ` (${duration} min)` : ''}
                        </div>
                      )}
                    </td>
                    <td className="tabular-nums">{formatDateTime(item.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length && <EmptyState message="No matching audit events yet." />}
        </div>
      </SectionBlock>
    </>
  );
}

type DelegationRule = { actorRole: string; assignableRoles: string[] };

/**
 * Purpose: Configure IT Cell Admin role-delegation boundaries across administrative roles.
 * Inputs: CSRF token, refresh counter, and onChanged callback.
 * Outputs: Settings JSX element.
 * Side Effects: Fetches and updates /api/admin/settings/delegation.
 */
export function Settings({ csrf, refresh, onChanged }: { csrf: string; refresh: number; onChanged: (message: string) => void }) {
  const [rules, setRules] = useState<DelegationRule[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    request<{ delegationRules: DelegationRule[] }>('/admin/settings/delegation', csrf)
      .then((result) => setRules(result.delegationRules))
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load settings.'));
  }, [csrf, refresh]);

  async function save() {
    setSaving(true);
    try {
      await request('/admin/settings/delegation', csrf, {
        method: 'PUT',
        body: JSON.stringify({ delegationRules: rules }),
      });
      onChanged('Delegation settings saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="SYSTEM GOVERNANCE"
        title="System settings"
        subtitle="Configure account delegation rules for authorized administrators."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        }
      />
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <InlineNotice>
        Only IT Cell administrators can change delegation policy. A role assignment never grants access beyond its configured department or class scope.
      </InlineNotice>
      <SectionBlock title="Role delegation matrix" caption="Choose which role types each administrator role may create" flushBody>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Actor role</th>
                <th>May assign</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.actorRole}>
                  <td className="primary-text">{rule.actorRole.replaceAll('_', ' ')}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      {['PRINCIPAL', 'DEAN', 'HOD', 'FACULTY', 'CLASS_MENTOR', 'STUDENT', 'PARENT', 'STAFF'].map((roleOption) => (
                        <label
                          key={roleOption}
                          style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 11, color: 'var(--ink-secondary)' }}
                        >
                          <input
                            type="checkbox"
                            checked={rule.assignableRoles.includes(roleOption)}
                            onChange={(event) =>
                              setRules((current) =>
                                current.map((item) =>
                                  item.actorRole === rule.actorRole
                                    ? {
                                        ...item,
                                        assignableRoles: event.target.checked
                                          ? [...item.assignableRoles, roleOption]
                                          : item.assignableRoles.filter((value) => value !== roleOption),
                                      }
                                    : item,
                                ),
                              )
                            }
                          />
                          {roleOption.replaceAll('_', ' ')}
                        </label>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionBlock>
      <PortalControlsPanel csrf={csrf} refresh={refresh} onChanged={onChanged} />
      <div style={{ marginTop: 16 }}>
        <FacultyPolicySettings csrf={csrf} refresh={refresh} onChanged={onChanged} />
      </div>
    </>
  );
}

/**
 * Purpose: Render honest unintegrated placeholders for future or unowned cross-module operational views.
 * Inputs: Active Section identifier.
 * Outputs: IntegrationView JSX element.
 * Side Effects: None.
 */
export function IntegrationView({ section }: { section: Section }) {
  const info: Record<string, { title: string; copy: string; owner: string }> = {
    'Finance overview': {
      title: 'Finance module connected',
      copy: 'Live fee collection and pending balances are displayed on the Admin Dashboard. Switch to the Finance Portal from the topbar to manage fee structures, invoices, receipts, and reconciliation.',
      owner: 'Yash · Finance Portal',
    },
    Academics: {
      title: 'Academic configuration workspace',
      copy: 'Active course offerings and department structures are connected live. Use the Academics & Faculty portals to manage daily teaching operations.',
      owner: 'Admin oversight',
    },
    Timetable: {
      title: 'Timetable managed in Faculty & Student Portals',
      copy: 'Class schedules and lecture slots are actively served via the Faculty and Student portals.',
      owner: 'Academic workflows',
    },
    Attendance: {
      title: 'Attendance module connected',
      copy: 'Live institutional attendance averages are shown on the Admin Dashboard. Switch to the Faculty Portal for daily attendance entry and class rosters.',
      owner: 'Academic workflows',
    },
    Examinations: {
      title: 'Examination module connected',
      copy: 'Active scheduled and ongoing examination counts are shown live on the Admin Dashboard. Switch to the Exam Cell Portal from the topbar to manage schedules, marks, and results.',
      owner: 'Nistha · Examination Portal',
    },
    'Gate passes': {
      title: 'Gate pass workflow active',
      copy: 'Student gate pass submissions and faculty approvals run live in the Student and Faculty portals.',
      owner: 'College operations',
    },
    Notifications: {
      title: 'College announcements & Brevo Email active',
      copy: 'Published announcements and important notices are delivered live in-app and automatically emailed to registered students and faculty via Brevo.',
      owner: 'Admin communications',
    },
    Reports: {
      title: 'Live institutional reports',
      copy: 'Core Finance, Attendance, Course, and Examination feeds are connected on the Admin Dashboard and owning portals.',
      owner: 'Administrative analytics',
    },
  };
  const selected = info[section] ?? {
    title: section,
    copy: 'This module view is managed in the Admin Console.',
    owner: 'Administration',
  };

  return (
    <>
      <PageHeader eyebrow="MODULE INTEGRATION" title={section} subtitle="Administrative monitoring and configuration." />
      <SectionBlock title={selected.title} caption={selected.owner}>
        <EmptyState message={selected.title} detail={selected.copy} />
      </SectionBlock>
    </>
  );
}
