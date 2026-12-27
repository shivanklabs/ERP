import { useEffect, useState } from 'react';
import { InlineNotice, SectionBlock } from '../../../../shared/components/src';
import {
  CONFIGURABLE_FACULTY_ROLES,
  FACULTY_RESOURCE_LABELS,
  FACULTY_RESOURCES,
  ROLE_HIERARCHY_RANK,
  type ConfigurableFacultyRole,
  type FacultyAccessPolicy,
  type FacultyResource,
  type ResourceCapability,
} from '../../../shivank-faculty/shared/contracts';

type ApiEnvelope<T> = { data: T; error?: string; message?: string };

async function policyRequest<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const body = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
  if (!res.ok) throw new Error(body.error || body.message || `Request failed (${res.status})`);
  return body.data;
}

/**
 * Purpose: Provide IT Cell Admin with a role-by-resource matrix to control what data each faculty role can fetch and manipulate inside /faculty.
 * Inputs: CSRF token, refresh counter, and onChanged toast callback.
 * Outputs: Swiss Academic SectionBlock containing the dynamic permission matrix.
 * Side Effects: Fetches and persists /api/admin/settings/faculty-policy.
 */
export function FacultyPolicySettings({
  csrf,
  refresh,
  onChanged,
}: {
  csrf: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [policy, setPolicy] = useState<FacultyAccessPolicy | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    policyRequest<{ policy: FacultyAccessPolicy }>('/admin/settings/faculty-policy', csrf)
      .then((res) => { if (active) setPolicy(res.policy); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load faculty access policy.'); });
    return () => { active = false; };
  }, [csrf, refresh]);

  function toggleFlag(
    role: ConfigurableFacultyRole,
    resource: FacultyResource,
    flag: keyof ResourceCapability,
    checked: boolean,
  ) {
    setPolicy((current) => {
      if (!current) return current;
      const prevCap = current.roles[role][resource];
      const nextCap: ResourceCapability = { ...prevCap, [flag]: checked };
      if (flag === 'read' && !checked) {
        nextCap.write = false;
        if (FACULTY_RESOURCE_LABELS[resource].supportsAssign) nextCap.assign = false;
        if (FACULTY_RESOURCE_LABELS[resource].supportsApprove) nextCap.approve = false;
        if (FACULTY_RESOURCE_LABELS[resource].supportsExport) nextCap.export = false;
      }
      if (flag !== 'read' && checked) {
        nextCap.read = true;
      }
      return {
        ...current,
        roles: {
          ...current.roles,
          [role]: {
            ...current.roles[role],
            [resource]: nextCap,
          },
        },
      };
    });
  }

  async function savePolicy() {
    if (!policy) return;
    setSaving(true);
    setError('');
    try {
      await policyRequest('/admin/settings/faculty-policy', csrf, {
        method: 'PUT',
        body: JSON.stringify(policy),
      });
      onChanged('Faculty Portal access policy saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save faculty access policy.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionBlock
      title="Faculty Portal access policy"
      caption="Control which data each faculty role can fetch (R), manipulate (W), assign downward (A), approve (P), or export (E)"
      action={
        <button type="button" className="btn btn-primary" onClick={() => void savePolicy()} disabled={saving || !policy}>
          {saving ? 'Saving…' : 'Save faculty policy'}
        </button>
      }
      flushBody
    >
      {error && <div style={{ padding: 12 }}><InlineNotice tone="warning">{error}</InlineNotice></div>}
      <div style={{ padding: '10px 14px' }}>
        <InlineNotice>
          Strict hierarchy invariant: even when <strong>Assign (A)</strong> is enabled, backend rules always block peer, upward, or cross-department task assignment.
        </InlineNotice>
      </div>
      {policy && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Role (Rank)</th>
                {FACULTY_RESOURCES.map((resource) => (
                  <th key={resource} style={{ fontSize: 11 }}>{FACULTY_RESOURCE_LABELS[resource].label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {CONFIGURABLE_FACULTY_ROLES.map((role) => (
                <tr key={role}>
                  <td className="primary-text">
                    {role.replaceAll('_', ' ')}
                    <div className="muted" style={{ fontSize: 11 }}>Rank {ROLE_HIERARCHY_RANK[role]}</div>
                  </td>
                  {FACULTY_RESOURCES.map((resource) => {
                    const cap = policy.roles[role][resource];
                    const meta = FACULTY_RESOURCE_LABELS[resource];
                    return (
                      <td key={resource} style={{ verticalAlign: 'top' }}>
                        <div style={{ display: 'grid', gap: 3, fontSize: 11 }}>
                          <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                            <input type="checkbox" checked={cap.read} onChange={(e) => toggleFlag(role, resource, 'read', e.target.checked)} />
                            R
                          </label>
                          <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                            <input type="checkbox" checked={cap.write} onChange={(e) => toggleFlag(role, resource, 'write', e.target.checked)} />
                            W
                          </label>
                          {meta.supportsAssign && (
                            <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                              <input type="checkbox" checked={Boolean(cap.assign)} onChange={(e) => toggleFlag(role, resource, 'assign', e.target.checked)} />
                              A
                            </label>
                          )}
                          {meta.supportsApprove && (
                            <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                              <input type="checkbox" checked={Boolean(cap.approve)} onChange={(e) => toggleFlag(role, resource, 'approve', e.target.checked)} />
                              P
                            </label>
                          )}
                          {meta.supportsExport && (
                            <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                              <input type="checkbox" checked={Boolean(cap.export)} onChange={(e) => toggleFlag(role, resource, 'export', e.target.checked)} />
                              E
                            </label>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionBlock>
  );
}
