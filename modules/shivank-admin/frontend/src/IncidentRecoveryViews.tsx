import { useCallback, useEffect, useState } from 'react';
import {
  DialogModal,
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

type ErrorEventItem = {
  id: string;
  requestId: string;
  module: string;
  method: string;
  path: string;
  statusCode: number;
  errorType: string;
  messageSummary: string;
  actorLoginId: string | null;
  resolved: boolean;
  resolvedAt: string | null;
  resolutionNote: string;
  createdAt: string;
};

type EscalationItem = {
  id: string;
  portal: 'student' | 'library' | 'parent';
  type: string;
  reference: string;
  summary: string;
  status: string;
  createdAt: string;
  ageHours: number;
};

type DeletedRecord = {
  id: string;
  entityType: 'user' | 'department';
  label: string;
  name: string;
  roles: string[];
  deletedAt: string | null;
  reason: string;
};

/**
 * Purpose: Execute an authenticated JSON request against the shared API with CSRF headers on mutations.
 * Inputs: path relative to /api, csrf token string, and optional RequestInit.
 * Outputs: Resolved response payload typed as T.
 * Side Effects: Performs a credentialed network request.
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
 * Purpose: Format an ISO timestamp into a short institutional date-time string.
 * Inputs: ISO timestamp string or null.
 * Outputs: Formatted date-time string or em-dash.
 * Side Effects: None.
 */
function formatDateTime(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Purpose: Render sanitized API error events for IT Cell Admin with module/resolution filtering and resolve/reopen actions.
 * Inputs: CSRF token, search query string, refresh counter, and onChanged toast callback.
 * Outputs: ErrorLogsView JSX element.
 * Side Effects: Calls GET /api/admin/system/errors and PATCH /api/admin/system/errors/:id/resolve.
 */
export function ErrorLogsView({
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
  const [items, setItems] = useState<ErrorEventItem[]>([]);
  const [moduleSummary, setModuleSummary] = useState<Array<{ module: string; count: number }>>([]);
  const [moduleFilter, setModuleFilter] = useState('all');
  const [resolvedFilter, setResolvedFilter] = useState('false');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({ limit: '100' });
    if (moduleFilter !== 'all') params.set('module', moduleFilter);
    if (resolvedFilter !== 'all') params.set('resolved', resolvedFilter);
    request<{
      items: ErrorEventItem[];
      unresolvedLast24hByModule: Array<{ module: string; count: number }>;
    }>(`/admin/system/errors?${params.toString()}`, csrf)
      .then((result) => {
        setItems(result.items);
        setModuleSummary(result.unresolvedLast24hByModule);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load error logs.'))
      .finally(() => setLoading(false));
  }, [csrf, moduleFilter, resolvedFilter]);

  useEffect(() => {
    load();
  }, [load, refresh]);

  /**
   * Purpose: Toggle resolved/reopened state for an incident record.
   * Inputs: target ErrorEventItem row.
   * Outputs: Promise<void>.
   * Side Effects: Sends PATCH /api/admin/system/errors/:id/resolve and refreshes list.
   */
  async function toggleResolved(item: ErrorEventItem) {
    setBusyId(item.id);
    try {
      await request(`/admin/system/errors/${item.id}/resolve`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({
          resolved: !item.resolved,
          resolutionNote: !item.resolved ? 'Reviewed by IT Cell Admin.' : '',
        }),
      });
      onChanged(`${item.requestId} marked as ${item.resolved ? 'reopened' : 'resolved'}.`);
      load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update incident.');
    } finally {
      setBusyId(null);
    }
  }

  const normalized = query.trim().toLowerCase();
  const shown = items.filter((item) =>
    `${item.requestId} ${item.module} ${item.path} ${item.errorType} ${item.messageSummary} ${item.actorLoginId ?? ''}`
      .toLowerCase()
      .includes(normalized),
  );
  const unresolved24hTotal = moduleSummary.reduce((sum, entry) => sum + entry.count, 0);

  return (
    <>
      <PageHeader
        eyebrow="INCIDENT DIAGNOSTICS"
        title="Error logs"
        subtitle="Sanitized server and conflict errors captured across all ERP portals (30-day retention)."
        actions={
          <button type="button" className="btn" onClick={load} disabled={loading}>
            <SwissIcon name="refresh" size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Unresolved (24h)', value: unresolved24hTotal, note: 'Across all API modules' },
          { label: 'Visible records', value: shown.length, note: 'After active filters' },
          { label: 'Top affected module', value: moduleSummary[0]?.module ?? '—', note: moduleSummary[0] ? `${moduleSummary[0].count} unresolved` : 'No recent incidents' },
        ]}
      />

      <SectionBlock
        title="Captured API incidents"
        caption="No request bodies, tokens, passwords, or raw stack traces are stored"
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <select className="input" aria-label="Filter by module" value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)}>
              <option value="all">All modules</option>
              <option value="admin">Admin</option>
              <option value="faculty">Faculty</option>
              <option value="student">Student</option>
              <option value="library">Library</option>
              <option value="parent">Parent</option>
              <option value="exam">Exam</option>
              <option value="finance">Finance</option>
              <option value="comm">Comm</option>
              <option value="auth">Auth</option>
              <option value="other">Other</option>
            </select>
            <select className="input" aria-label="Filter by status" value={resolvedFilter} onChange={(e) => setResolvedFilter(e.target.value)}>
              <option value="false">Unresolved</option>
              <option value="true">Resolved</option>
              <option value="all">All</option>
            </select>
          </div>
        }
        flushBody
      >
        {loading && !items.length ? (
          <LoadingState message="Loading incident log…" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Request ID</th>
                  <th>Module</th>
                  <th>Endpoint</th>
                  <th>Status</th>
                  <th>Summary</th>
                  <th>When</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <tr key={item.id}>
                    <td className="tabular-nums primary-text">{item.requestId}</td>
                    <td><StatusBadge status={item.module} tone="neutral" /></td>
                    <td className="tabular-nums">{item.method} {item.path}</td>
                    <td>
                      <StatusBadge
                        status={String(item.statusCode)}
                        tone={item.statusCode >= 500 ? 'warning' : 'neutral'}
                      />
                    </td>
                    <td>{item.messageSummary}</td>
                    <td className="tabular-nums">{formatDateTime(item.createdAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        disabled={busyId === item.id}
                        onClick={() => void toggleResolved(item)}
                      >
                        <SwissIcon name="check" size={13} />
                        {item.resolved ? 'Reopen' : 'Resolve'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <EmptyState message="No matching error events found." />}
          </div>
        )}
      </SectionBlock>
    </>
  );
}

/**
 * Purpose: Display a unified read-only queue of pending/stuck requests across Student, Library, and Parent portals.
 * Inputs: CSRF token, search query string, refresh counter, and optional portalSwitcher actions.
 * Outputs: EscalationsQueueView JSX element.
 * Side Effects: Fetches GET /api/admin/system/escalations.
 */
export function EscalationsQueueView({
  csrf,
  query,
  refresh,
  portalSwitcher,
}: {
  csrf: string;
  query: string;
  refresh: number;
  portalSwitcher?: PortalSwitchOption[];
}) {
  const [items, setItems] = useState<EscalationItem[]>([]);
  const [counts, setCounts] = useState({ student: 0, library: 0, parent: 0, staleOver24h: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    request<{ items: EscalationItem[]; counts: typeof counts }>('/admin/system/escalations', csrf)
      .then((result) => {
        setItems(result.items);
        setCounts(result.counts);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load escalations queue.'))
      .finally(() => setLoading(false));
  }, [csrf]);

  useEffect(() => {
    load();
  }, [load, refresh]);

  const normalized = query.trim().toLowerCase();
  const shown = items.filter((item) =>
    `${item.portal} ${item.type} ${item.reference} ${item.summary} ${item.status}`.toLowerCase().includes(normalized),
  );

  return (
    <>
      <PageHeader
        eyebrow="CROSS-PORTAL OVERSIGHT"
        title="Escalations"
        subtitle="Monitor pending and overdue requests across connected portals sorted oldest-first."
        actions={
          <button type="button" className="btn" onClick={load} disabled={loading}>
            <SwissIcon name="refresh" size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Total pending', value: counts.total, note: 'Across connected portals' },
          { label: 'Stuck > 24h', value: counts.staleOver24h, note: 'Needs attention' },
          { label: 'Student / Library', value: `${counts.student} / ${counts.library}`, note: 'Gatepasses & book requests' },
          { label: 'Parent', value: counts.parent, note: 'Links & open inquiries' },
        ]}
      />

      <SectionBlock title="Pending request queue" caption="Read-only monitoring with direct jump to the owning portal" flushBody>
        {loading && !items.length ? (
          <LoadingState message="Checking pending queues…" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Portal</th>
                  <th>Type</th>
                  <th>Reference</th>
                  <th>Summary</th>
                  <th>Age</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => {
                  const switchOption = portalSwitcher?.find((option) => option.id === item.portal);
                  return (
                    <tr key={`${item.portal}-${item.id}`}>
                      <td><StatusBadge status={item.portal} tone="neutral" /></td>
                      <td className="primary-text">{item.type}</td>
                      <td className="tabular-nums">{item.reference}</td>
                      <td>{item.summary}</td>
                      <td className="tabular-nums">
                        <StatusBadge
                          status={`${item.ageHours}h`}
                          tone={item.ageHours >= 24 ? 'warning' : 'neutral'}
                        />
                      </td>
                      <td>
                        {switchOption ? (
                          <button type="button" className="btn" onClick={switchOption.onClick}>
                            Open portal
                            <SwissIcon name="arrowRight" size={13} />
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!shown.length && <EmptyState message="No pending requests across connected portals." />}
          </div>
        )}
      </SectionBlock>
    </>
  );
}

/**
 * Purpose: List soft-deleted User and Department records and allow IT Cell Admin to restore them with an audited reason.
 * Inputs: CSRF token, search query string, refresh counter, and onChanged toast callback.
 * Outputs: RecoveryVaultView JSX element.
 * Side Effects: Calls GET /api/admin/system/deleted and POST /api/admin/system/restore.
 */
export function RecoveryVaultView({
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
  const [records, setRecords] = useState<DeletedRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<DeletedRecord | null>(null);
  const [reason, setReason] = useState('');
  const [restoring, setRestoring] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    request<{ users: DeletedRecord[]; departments: DeletedRecord[] }>('/admin/system/deleted', csrf)
      .then((result) => {
        setRecords([...result.users, ...result.departments]);
        setError('');
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load deleted records.'))
      .finally(() => setLoading(false));
  }, [csrf]);

  useEffect(() => {
    load();
  }, [load, refresh]);

  /**
   * Purpose: Submit a soft-delete restoration request with mandatory audit reason.
   * Inputs: None (reads selected record and reason state).
   * Outputs: Promise<void>.
   * Side Effects: Posts to /api/admin/system/restore, closes modal, and refreshes list.
   */
  async function confirmRestore() {
    if (!selected || reason.trim().length < 4) return;
    setRestoring(true);
    try {
      await request('/admin/system/restore', csrf, {
        method: 'POST',
        body: JSON.stringify({ entityType: selected.entityType, id: selected.id, reason: reason.trim() }),
      });
      onChanged(`Restored ${selected.entityType} ${selected.label}.`);
      setSelected(null);
      setReason('');
      load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore record.');
    } finally {
      setRestoring(false);
    }
  }

  const normalized = query.trim().toLowerCase();
  const shown = records.filter((item) =>
    `${item.entityType} ${item.label} ${item.name} ${item.reason}`.toLowerCase().includes(normalized),
  );

  return (
    <>
      <PageHeader
        eyebrow="DATA RECOVERY"
        title="Recovery vault"
        subtitle="Restore accidentally soft-deleted user accounts and departments with a mandatory audit reason."
        actions={
          <button type="button" className="btn" onClick={load} disabled={loading}>
            <SwissIcon name="refresh" size={14} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      <SectionBlock title="Soft-deleted records" caption="Permanent deletion is intentionally disabled" flushBody>
        {loading && !records.length ? (
          <LoadingState message="Loading deleted records…" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Identifier</th>
                  <th>Name</th>
                  <th>Deleted at</th>
                  <th>Deletion reason</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <tr key={`${item.entityType}-${item.id}`}>
                    <td><StatusBadge status={item.entityType} tone="neutral" /></td>
                    <td className="tabular-nums primary-text">{item.label}</td>
                    <td>{item.name}</td>
                    <td className="tabular-nums">{formatDateTime(item.deletedAt)}</td>
                    <td>{item.reason || '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setSelected(item);
                          setReason('');
                        }}
                      >
                        Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <EmptyState message="No soft-deleted accounts or departments found." />}
          </div>
        )}
      </SectionBlock>

      {selected && (
        <DialogModal
          title={`Restore ${selected.entityType}: ${selected.label}`}
          onClose={() => setSelected(null)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setSelected(null)} disabled={restoring}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={restoring || reason.trim().length < 4}
                onClick={() => void confirmRestore()}
              >
                {restoring ? 'Restoring…' : 'Confirm restore'}
              </button>
            </>
          }
        >
          <p style={{ marginBottom: 12 }}>
            Restoring <strong>{selected.name}</strong> will reactivate the record and write an entry to the audit ledger.
          </p>
          <FormField label="Reason for restoration (required)">
            <input
              className="input"
              maxLength={300}
              placeholder="e.g., Accidental deactivation verified with department"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </FormField>
        </DialogModal>
      )}
    </>
  );
}
