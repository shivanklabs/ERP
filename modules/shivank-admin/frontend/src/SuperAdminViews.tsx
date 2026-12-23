import { useCallback, useEffect, useState } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  LoadingState,
  PageHeader,
  SectionBlock,
  StatStrip,
  StatusBadge,
  SwissIcon,
  type PortalSwitchOption,
} from '../../../../shared/components/src';

type ApiEnvelope<T> = { data: T; error?: string; message?: string };

type HealthModule = {
  id: string;
  name: string;
  status: 'connected' | 'pending';
  enabled: boolean;
  note: string;
};

type SystemHealth = {
  checkedAt: string;
  database: { state: string; pingMs: number | null };
  runtime: { uptimeSeconds: number; memoryRssMb: number; heapUsedMb: number; nodeVersion: string };
  counts: {
    activeSessions: number;
    activeDepartments: number;
    totalDepartments: number;
    activeUsers: number;
    inactiveUsers: number;
    auditEvents24h: number;
    auditEvents30d: number;
  };
  roleBreakdown: Array<{ role: string; count: number }>;
  maintenanceMode: boolean;
  modules: HealthModule[];
};

type ActiveSessionUser = {
  userId: string;
  loginId: string;
  displayName: string;
  status: string;
  roles: string[];
  sessionCount: number;
  earliestExpiry: string;
  latestExpiry: string;
  isCurrentUser: boolean;
};

type PortalControls = {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  modules: {
    faculty: boolean;
    student: boolean;
    library: boolean;
    parent: boolean;
    exam: boolean;
    finance: boolean;
    comm: boolean;
  };
};

/**
 * Purpose: Execute an authenticated JSON request against the shared API with CSRF headers on mutations.
 * Inputs: path relative to /api, csrf token string, and optional RequestInit.
 * Outputs: Resolved response payload typed as T.
 * Side Effects: Performs a credentialed fetch request.
 */
async function request<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const response = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await response.json().catch(() => ({}))) as ApiEnvelope<T>;
  if (!response.ok) throw new Error(body.error || body.message || `Request failed (${response.status})`);
  return body.data;
}

/**
 * Purpose: Format server uptime seconds into a compact human-readable duration.
 * Inputs: uptimeSeconds integer.
 * Outputs: Duration string such as "2h 14m".
 * Side Effects: None.
 */
function formatUptime(uptimeSeconds: number): string {
  const days = Math.floor(uptimeSeconds / 86400);
  const hours = Math.floor((uptimeSeconds % 86400) / 3600);
  const minutes = Math.floor((uptimeSeconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${uptimeSeconds % 60}s`;
}

/**
 * Purpose: Format an ISO timestamp into a short local date-time string.
 * Inputs: ISO timestamp string.
 * Outputs: Formatted date-time string.
 * Side Effects: None.
 */
function formatDateTime(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Purpose: Render the IT Cell Admin system health command view with live diagnostics, role breakdown, and cross-portal launch controls.
 * Inputs: CSRF token, refresh counter, and optional portalSwitcher actions from App.tsx.
 * Outputs: SystemHealthView JSX element.
 * Side Effects: Fetches GET /api/admin/system/health.
 */
export function SystemHealthView({
  csrf,
  refresh,
  portalSwitcher,
}: {
  csrf: string;
  refresh: number;
  portalSwitcher?: PortalSwitchOption[];
}) {
  const [data, setData] = useState<SystemHealth | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    request<SystemHealth>('/admin/system/health', csrf)
      .then((result) => {
        setData(result);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load system health.'))
      .finally(() => setLoading(false));
  }, [csrf]);

  useEffect(() => {
    load();
  }, [load, refresh]);

  return (
    <>
      <PageHeader
        eyebrow="SYSTEM GOVERNANCE"
        title="System health"
        subtitle="Live database diagnostics, active session volume, role distribution, and cross-portal control."
        actions={
          <button type="button" className="btn" onClick={load} disabled={loading}>
            <SwissIcon name="refresh" size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      {data?.maintenanceMode && (
        <InlineNotice tone="warning">
          Maintenance mode is currently enabled in global portal controls. Review Settings before opening college-wide access.
        </InlineNotice>
      )}

      {loading && !data ? (
        <LoadingState message="Collecting system diagnostics…" />
      ) : data ? (
        <>
          <StatStrip
            items={[
              {
                label: 'Active sessions',
                value: data.counts.activeSessions,
                note: 'Unexpired authenticated sessions',
              },
              {
                label: 'Active accounts',
                value: data.counts.activeUsers,
                note: `${data.counts.inactiveUsers} inactive`,
              },
              {
                label: 'Active departments',
                value: data.counts.activeDepartments,
                note: `${data.counts.totalDepartments} total records`,
              },
              {
                label: 'Audit events (24h)',
                value: data.counts.auditEvents24h,
                note: `${data.counts.auditEvents30d} in last 30 days`,
              },
            ]}
          />

          <SectionBlock
            title="Runtime & database diagnostics"
            caption={`Last checked ${formatDateTime(data.checkedAt)}`}
            flushBody
          >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Status</th>
                    <th>Metric</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="primary-text">MongoDB connection</td>
                    <td>
                      <StatusBadge
                        status={data.database.state}
                        tone={data.database.state === 'connected' ? 'success' : 'warning'}
                      />
                    </td>
                    <td className="tabular-nums">
                      {data.database.pingMs === null ? '—' : `${data.database.pingMs} ms`}
                    </td>
                    <td>Primary database ping round-trip</td>
                  </tr>
                  <tr>
                    <td className="primary-text">API process uptime</td>
                    <td><StatusBadge status="online" tone="success" /></td>
                    <td className="tabular-nums">{formatUptime(data.runtime.uptimeSeconds)}</td>
                    <td>Runtime {data.runtime.nodeVersion}</td>
                  </tr>
                  <tr>
                    <td className="primary-text">Server memory</td>
                    <td><StatusBadge status="nominal" tone="neutral" /></td>
                    <td className="tabular-nums">{data.runtime.heapUsedMb} MB heap</td>
                    <td>{data.runtime.memoryRssMb} MB resident (RSS)</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </SectionBlock>

          <SectionBlock
            title="Portal modules & cross-portal launch"
            caption="Switch directly into connected portals or inspect pending module integrations"
            flushBody
          >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Portal module</th>
                    <th>Integration</th>
                    <th>Policy toggle</th>
                    <th>Notes</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.modules.map((mod) => {
                    const switchOption = portalSwitcher?.find((option) => option.id === mod.id);
                    return (
                      <tr key={mod.id}>
                        <td className="primary-text">{mod.name}</td>
                        <td>
                          <StatusBadge
                            status={mod.status}
                            tone={mod.status === 'connected' ? 'success' : 'neutral'}
                          />
                        </td>
                        <td>
                          <StatusBadge
                            status={mod.enabled ? 'enabled' : 'disabled'}
                            tone={mod.enabled ? 'success' : 'warning'}
                          />
                        </td>
                        <td>{mod.note}</td>
                        <td>
                          {switchOption && !switchOption.active ? (
                            <button type="button" className="btn" onClick={switchOption.onClick}>
                              Open
                              <SwissIcon name="arrowRight" size={13} />
                            </button>
                          ) : switchOption?.active ? (
                            <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>Active</span>
                          ) : (
                            <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionBlock>

          <SectionBlock
            title="Active account distribution by role"
            caption="Unique role assignments across active, non-deleted accounts"
            flushBody
          >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Active assignments</th>
                  </tr>
                </thead>
                <tbody>
                  {data.roleBreakdown.map((entry) => (
                    <tr key={entry.role}>
                      <td className="primary-text">{entry.role.replaceAll('_', ' ')}</td>
                      <td className="tabular-nums">{entry.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.roleBreakdown.length && <EmptyState message="No active role assignments found." />}
            </div>
          </SectionBlock>
        </>
      ) : null}
    </>
  );
}

/**
 * Purpose: Display active authenticated user sessions and let IT Cell Admin force-logout specific user accounts.
 * Inputs: CSRF token, search query string, refresh counter, and onChanged feedback callback.
 * Outputs: ActiveSessionsView JSX element.
 * Side Effects: Fetches GET /api/admin/system/sessions and posts to /api/admin/system/sessions/:userId/revoke.
 */
export function ActiveSessionsView({
  csrf,
  query,
  refresh,
  onChanged,
}: {
  csrf: string;
  query: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [items, setItems] = useState<ActiveSessionUser[]>([]);
  const [totalSessions, setTotalSessions] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    request<{ items: ActiveSessionUser[]; totalSessions: number }>('/admin/system/sessions', csrf)
      .then((result) => {
        setItems(result.items);
        setTotalSessions(result.totalSessions);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load active sessions.'))
      .finally(() => setLoading(false));
  }, [csrf]);

  useEffect(() => {
    load();
  }, [load, refresh]);

  /**
   * Purpose: Revoke all active sessions for a selected user account.
   * Inputs: target ActiveSessionUser row.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/admin/system/sessions/:userId/revoke and reloads session list.
   */
  async function revoke(target: ActiveSessionUser) {
    if (!window.confirm(`Force-logout ${target.displayName} (${target.loginId}) from all ${target.sessionCount} active session(s)?`)) {
      return;
    }
    setRevokingId(target.userId);
    try {
      await request(`/admin/system/sessions/${target.userId}/revoke`, csrf, { method: 'POST' });
      onChanged(`Revoked active sessions for ${target.loginId}.`);
      load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to revoke sessions.');
    } finally {
      setRevokingId(null);
    }
  }

  const normalizedQuery = query.trim().toLowerCase();
  const shown = items.filter((item) =>
    `${item.loginId} ${item.displayName} ${item.roles.join(' ')}`.toLowerCase().includes(normalizedQuery),
  );

  return (
    <>
      <PageHeader
        eyebrow="SECURITY & COMPLIANCE"
        title="Active sessions"
        subtitle="Inspect signed-in accounts and revoke sessions immediately when needed."
        actions={
          <button type="button" className="btn" onClick={load} disabled={loading}>
            <SwissIcon name="refresh" size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      <InlineNotice>
        Raw session tokens are never exposed. Revoking a user forces immediate re-authentication across all devices and records an audit event.
      </InlineNotice>

      <SectionBlock
        title="Signed-in accounts"
        caption={`${totalSessions} total unexpired session record(s) across ${items.length} account(s)`}
        flushBody
      >
        {loading && !items.length ? (
          <LoadingState message="Loading active sessions…" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Login ID</th>
                  <th>User</th>
                  <th>Roles</th>
                  <th>Sessions</th>
                  <th>Latest expiry</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <tr key={item.userId}>
                    <td className="tabular-nums primary-text">{item.loginId}</td>
                    <td>
                      {item.displayName}
                      {item.isCurrentUser && (
                        <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--ink-secondary)' }}>(You)</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {item.roles.map((role) => (
                          <StatusBadge key={role} status={role.replaceAll('_', ' ')} tone="neutral" />
                        ))}
                      </div>
                    </td>
                    <td className="tabular-nums">{item.sessionCount}</td>
                    <td className="tabular-nums">{formatDateTime(item.latestExpiry)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        disabled={item.isCurrentUser || revokingId === item.userId}
                        onClick={() => void revoke(item)}
                      >
                        <SwissIcon name="power" size={13} />
                        {revokingId === item.userId ? 'Revoking…' : 'Force logout'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <EmptyState message="No matching active sessions found." />}
          </div>
        )}
      </SectionBlock>
    </>
  );
}

const MODULE_LABELS: Array<{ key: keyof PortalControls['modules']; label: string; owner: string }> = [
  { key: 'faculty', label: 'Faculty Portal', owner: 'shivank-faculty' },
  { key: 'student', label: 'Student Portal', owner: 'dev-student' },
  { key: 'library', label: 'Library Portal', owner: 'saurabh-library' },
  { key: 'parent', label: 'Parent Portal', owner: 'shivank-parent' },
  { key: 'exam', label: 'Examination Portal', owner: 'nishta-exam' },
  { key: 'finance', label: 'Finance Portal', owner: 'yash-finance' },
  { key: 'comm', label: 'Communication Desk', owner: 'communication' },
];

/**
 * Purpose: Provide IT Cell Admin controls for maintenance mode and per-portal module feature flags inside System settings.
 * Inputs: CSRF token, refresh counter, and onChanged callback.
 * Outputs: PortalControlsPanel JSX element.
 * Side Effects: Fetches and persists /api/admin/system/settings.
 */
export function PortalControlsPanel({
  csrf,
  refresh,
  onChanged,
}: {
  csrf: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [controls, setControls] = useState<PortalControls | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    request<PortalControls>('/admin/system/settings', csrf)
      .then((result) => {
        setControls(result);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load portal controls.'));
  }, [csrf, refresh]);

  /**
   * Purpose: Persist updated maintenance mode and module toggle settings.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Sends PUT /api/admin/system/settings and triggers audit log entry.
   */
  async function save() {
    if (!controls) return;
    setSaving(true);
    try {
      const updated = await request<PortalControls>('/admin/system/settings', csrf, {
        method: 'PUT',
        body: JSON.stringify(controls),
      });
      setControls(updated);
      setError('');
      onChanged('Portal controls saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save portal controls.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionBlock
      title="Global portal controls"
      caption="Persist maintenance mode and portal module flags (audited in AdminSetting)"
      actions={
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!controls || saving}>
          {saving ? 'Saving…' : 'Save controls'}
        </button>
      }
    >
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      {!controls ? (
        <LoadingState message="Loading portal controls…" />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <InlineNotice>
            Changes are persisted centrally as system policy and logged to the audit trail. Cross-portal middleware enforcement will read this policy as each module adopts it.
          </InlineNotice>

          <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={controls.maintenanceMode}
              onChange={(event) =>
                setControls({ ...controls, maintenanceMode: event.target.checked })
              }
            />
            Enable college-wide maintenance mode flag
          </label>

          <FormField label="Maintenance notice message">
            <input
              className="input"
              maxLength={300}
              placeholder="Scheduled ERP maintenance window…"
              value={controls.maintenanceMessage}
              onChange={(event) =>
                setControls({ ...controls, maintenanceMessage: event.target.value })
              }
            />
          </FormField>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Portal module</th>
                  <th>Owner / workspace</th>
                  <th>Status</th>
                  <th>Enabled</th>
                </tr>
              </thead>
              <tbody>
                {MODULE_LABELS.map((item) => {
                  const enabled = controls.modules[item.key];
                  return (
                    <tr key={item.key}>
                      <td className="primary-text">{item.label}</td>
                      <td>{item.owner}</td>
                      <td>
                        <StatusBadge status={enabled ? 'enabled' : 'disabled'} tone={enabled ? 'success' : 'warning'} />
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Toggle ${item.label}`}
                          checked={enabled}
                          onChange={(event) =>
                            setControls({
                              ...controls,
                              modules: { ...controls.modules, [item.key]: event.target.checked },
                            })
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </SectionBlock>
  );
}
