import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  EmptyState,
  FormField,
  InlineNotice,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import type { ApiRequestFn } from './FacultyViews';
import type { DynamicFieldSpec } from './DynamicCustomModuleView';

interface ManagedModule {
  id: string;
  moduleKey: string;
  title: string;
  description: string;
  fields: DynamicFieldSpec[];
  permissions: {
    canCreate: boolean;
    canEdit: boolean;
    canDelete: boolean;
    canExportCsv: boolean;
    requireHodApproval: boolean;
  };
  visibility: 'own_records_only' | 'assigned_users_shared' | 'department_wide_read';
  assignedUserIds: string[];
  expiresAt: string | null;
  status: 'active' | 'paused' | 'archived';
  recordCount: number;
  pendingCount: number;
}

interface AssignableUser {
  id: string;
  displayName: string;
  loginId: string;
  role: string;
}

const STARTER_TEMPLATES: Array<{
  key: string;
  title: string;
  description: string;
  requireApproval: boolean;
  fields: DynamicFieldSpec[];
}> = [
  {
    key: 'LAB_EQUIPMENT_LOG',
    title: 'Lab Equipment Issue Log',
    description: 'Track lab hardware issued to students or faculty.',
    requireApproval: false,
    fields: [
      { key: 'item_name', label: 'Equipment Name', type: 'text', required: true, showInTable: true, options: [], maxLength: 120 },
      { key: 'student_id', label: 'Student', type: 'student_ref', required: false, showInTable: true, options: [], maxLength: 80 },
      { key: 'issue_date', label: 'Issue Date', type: 'date', required: true, showInTable: true, options: [], maxLength: 20 },
      { key: 'condition', label: 'Condition', type: 'select', required: true, showInTable: true, options: ['Good', 'Minor Wear', 'Damaged'], maxLength: 40 },
      { key: 'returned', label: 'Returned', type: 'checkbox', required: false, showInTable: true, options: [], maxLength: 10 },
    ],
  },
  {
    key: 'PLACEMENT_TRACKER',
    title: 'Placement Drive Tracker',
    description: 'Coordinate campus placement drives and student shortlists.',
    requireApproval: true,
    fields: [
      { key: 'company', label: 'Company Name', type: 'text', required: true, showInTable: true, options: [], maxLength: 120 },
      { key: 'drive_date', label: 'Drive Date', type: 'date', required: true, showInTable: true, options: [], maxLength: 20 },
      { key: 'student_id', label: 'Student', type: 'student_ref', required: true, showInTable: true, options: [], maxLength: 80 },
      { key: 'stage', label: 'Stage', type: 'select', required: true, showInTable: true, options: ['Registered', 'Shortlisted', 'Interview', 'Selected'], maxLength: 40 },
      { key: 'offer_link', label: 'Offer / Doc URL', type: 'url', required: false, showInTable: true, options: [], maxLength: 300 },
    ],
  },
  {
    key: 'NAAC_EVIDENCE_LOG',
    title: 'NAAC Evidence Checklist',
    description: 'Collect verified documentation links for IQAC / NAAC criteria.',
    requireApproval: true,
    fields: [
      { key: 'criteria', label: 'Criteria', type: 'select', required: true, showInTable: true, options: ['C1 Curricular', 'C2 Teaching', 'C3 Research', 'C4 Infrastructure', 'C5 Student Support'], maxLength: 60 },
      { key: 'evidence_title', label: 'Evidence Title', type: 'text', required: true, showInTable: true, options: [], maxLength: 160 },
      { key: 'doc_url', label: 'Drive / PDF Link', type: 'url', required: true, showInTable: true, options: [], maxLength: 400 },
      { key: 'remarks', label: 'Notes', type: 'textarea', required: false, showInTable: false, options: [], maxLength: 600 },
    ],
  },
  {
    key: 'EVENT_DUTY_SHEET',
    title: 'Event & Tech Fest Duty Sheet',
    description: 'Manage volunteer assignments and completion status.',
    requireApproval: false,
    fields: [
      { key: 'event_name', label: 'Event Name', type: 'text', required: true, showInTable: true, options: [], maxLength: 120 },
      { key: 'event_date', label: 'Date', type: 'date', required: true, showInTable: true, options: [], maxLength: 20 },
      { key: 'duty_role', label: 'Duty / Responsibility', type: 'text', required: true, showInTable: true, options: [], maxLength: 120 },
      { key: 'completed', label: 'Completed', type: 'checkbox', required: false, showInTable: true, options: [], maxLength: 10 },
    ],
  },
  {
    key: 'COUNSELING_LOG',
    title: 'Student Counseling Log',
    description: 'Track academic mentoring sessions (non-sensitive summary).',
    requireApproval: false,
    fields: [
      { key: 'student_id', label: 'Student', type: 'student_ref', required: true, showInTable: true, options: [], maxLength: 80 },
      { key: 'session_date', label: 'Session Date', type: 'date', required: true, showInTable: true, options: [], maxLength: 20 },
      { key: 'topic', label: 'Focus Area', type: 'select', required: true, showInTable: true, options: ['Attendance', 'Academic Support', 'Career Guidance', 'General'], maxLength: 60 },
      { key: 'action_plan', label: 'Action Plan', type: 'textarea', required: true, showInTable: false, options: [], maxLength: 800 },
    ],
  },
];

/**
 * Purpose: HOD/Dean no-code Workspace Builder panel for designing custom data apps and assigning them
 * dynamically to department Coordinators, Faculty, and Staff.
 * Inputs: api helper, onToast callback, and onModulesChanged callback to refresh the sidebar immediately.
 * Outputs: Swiss Academic Builder UI JSX element.
 * Side Effects: Calls /api/faculty/workspace/modules and /assignable-users endpoints.
 */
export default function WorkspaceBuilderPanel({
  api,
  onToast,
  onModulesChanged,
}: {
  api: ApiRequestFn;
  onToast: (msg: string) => void;
  onModulesChanged: () => void;
}) {
  const [modules, setModules] = useState<ManagedModule[]>([]);
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [moduleKey, setModuleKey] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [canCreate, setCanCreate] = useState(true);
  const [canEdit, setCanEdit] = useState(true);
  const [canDelete, setCanDelete] = useState(false);
  const [canExportCsv, setCanExportCsv] = useState(true);
  const [requireHodApproval, setRequireHodApproval] = useState(false);
  const [assignedIds, setAssignedIds] = useState<string[]>([]);
  const [fields, setFields] = useState<DynamicFieldSpec[]>([
    { key: 'title', label: 'Title', type: 'text', required: true, showInTable: true, options: [], maxLength: 160 },
  ]);

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [modRes, userRes] = await Promise.all([
        api<{ items?: ManagedModule[] }>('/faculty/workspace/modules'),
        api<{ items?: AssignableUser[] }>('/faculty/workspace/assignable-users'),
      ]);
      setModules(Array.isArray(modRes?.items) ? modRes.items : []);
      setUsers(Array.isArray(userRes?.items) ? userRes.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load Workspace Builder.');
    }
  }, [api]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function applyTemplate(tpl: (typeof STARTER_TEMPLATES)[number]) {
    setModuleKey(tpl.key);
    setTitle(tpl.title);
    setDescription(tpl.description);
    setRequireHodApproval(tpl.requireApproval);
    setFields(tpl.fields.map((f) => ({ ...f, options: [...f.options] })));
  }

  function addField() {
    if (fields.length >= 15) return;
    setFields((prev) => [
      ...prev,
      { key: `field_${prev.length + 1}`, label: `Field ${prev.length + 1}`, type: 'text', required: false, showInTable: true, options: [], maxLength: 300 },
    ]);
  }

  function toggleUser(uid: string) {
    setAssignedIds((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/faculty/workspace/modules', {
        method: 'POST',
        body: JSON.stringify({
          moduleKey: moduleKey.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          title: title.trim(),
          description: description.trim(),
          fields: fields.map((f) => ({
            ...f,
            key: f.key.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_'),
            options: f.type === 'select' ? f.options.filter(Boolean) : [],
          })),
          permissions: { canCreate, canEdit, canDelete, canExportCsv, requireHodApproval },
          assignedUserIds: assignedIds,
          expiresAt: expiresAt || null,
        }),
      });
      setModuleKey('');
      setTitle('');
      setDescription('');
      setExpiresAt('');
      setAssignedIds([]);
      onToast('Custom module created and pushed to assigned staff portals.');
      await loadData();
      onModulesChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create custom module.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(m: ManagedModule) {
    setBusy(true);
    try {
      const next = m.status === 'active' ? 'paused' : 'active';
      await api(`/faculty/workspace/modules/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      onToast(`Module ${next}.`);
      await loadData();
      onModulesChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update status.');
    } finally {
      setBusy(false);
    }
  }

  async function archiveModule(m: ManagedModule) {
    if (!window.confirm(`Archive "${m.title}"? Assigned staff will no longer see it in their portal.`)) return;
    setBusy(true);
    try {
      await api(`/faculty/workspace/modules/${m.id}`, { method: 'DELETE' });
      onToast('Custom module archived.');
      await loadData();
      onModulesChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to archive module.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {error && <InlineNotice tone="error">{error}</InlineNotice>}

      <SectionBlock title="Design Custom Feature (No-Code App Builder)" caption="Start from a template or build from scratch — appears instantly in assigned staff sidebars">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          {STARTER_TEMPLATES.map((tpl) => (
            <button key={tpl.key} type="button" className="btn btn-sm" onClick={() => applyTemplate(tpl)}>
              Template: {tpl.title}
            </button>
          ))}
        </div>

        <form onSubmit={(e) => { void handleCreate(e); }} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
            <FormField label="Module Title *"><input className="input" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Lab Equipment Log" /></FormField>
            <FormField label="Module Key *"><input className="input" required value={moduleKey} onChange={(e) => setModuleKey(e.target.value.toUpperCase())} placeholder="e.g. LAB_LOG" /></FormField>
            <FormField label="Description"><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Short purpose" /></FormField>
            <FormField label="Auto-Expire Date (optional)"><input className="input" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></FormField>
          </div>

          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13 }}>
            <label><input type="checkbox" checked={canCreate} onChange={(e) => setCanCreate(e.target.checked)} /> Can Add</label>
            <label><input type="checkbox" checked={canEdit} onChange={(e) => setCanEdit(e.target.checked)} /> Can Edit</label>
            <label><input type="checkbox" checked={canDelete} onChange={(e) => setCanDelete(e.target.checked)} /> Can Delete</label>
            <label><input type="checkbox" checked={canExportCsv} onChange={(e) => setCanExportCsv(e.target.checked)} /> Export CSV</label>
            <label><input type="checkbox" checked={requireHodApproval} onChange={(e) => setRequireHodApproval(e.target.checked)} /> Require HOD Approval</label>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong style={{ fontSize: 13 }}>Custom Fields ({fields.length}/15)</strong>
              <button type="button" className="btn btn-sm" onClick={addField} disabled={fields.length >= 15}>+ Add Field</button>
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {fields.map((f, idx) => (
                <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 120px 1fr auto', gap: 6, alignItems: 'center' }}>
                  <input className="input" placeholder="Label" value={f.label} onChange={(e) => setFields((prev) => prev.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))} />
                  <input className="input" placeholder="key_name" value={f.key} onChange={(e) => setFields((prev) => prev.map((x, i) => i === idx ? { ...x, key: e.target.value.toLowerCase() } : x))} />
                  <select className="input" value={f.type} onChange={(e) => setFields((prev) => prev.map((x, i) => i === idx ? { ...x, type: e.target.value as DynamicFieldSpec['type'] } : x))}>
                    <option value="text">Text</option>
                    <option value="textarea">Long Text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                    <option value="select">Dropdown</option>
                    <option value="checkbox">Checkbox</option>
                    <option value="student_ref">Student Picker</option>
                    <option value="url">HTTPS Link</option>
                  </select>
                  {f.type === 'select' ? (
                    <input className="input" placeholder="Opt1, Opt2, Opt3" value={f.options.join(', ')} onChange={(e) => setFields((prev) => prev.map((x, i) => i === idx ? { ...x, options: e.target.value.split(',').map((s) => s.trim()) } : x))} />
                  ) : (
                    <label style={{ fontSize: 12 }}>
                      <input type="checkbox" checked={f.required} onChange={(e) => setFields((prev) => prev.map((x, i) => i === idx ? { ...x, required: e.target.checked } : x))} /> Required
                    </label>
                  )}
                  <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={fields.length <= 1} onClick={() => setFields((prev) => prev.filter((_, i) => i !== idx))}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <strong style={{ fontSize: 13, display: 'block', marginBottom: 6 }}>Assign to Coordinator / Faculty / Staff ({assignedIds.length} selected)</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 120, overflowY: 'auto', padding: 8, border: '1px solid var(--border-grid)' }}>
              {users.length === 0 ? (
                <span className="secondary-text">No assignable staff found in scope.</span>
              ) : (
                users.map((u) => (
                  <label key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                    <input type="checkbox" checked={assignedIds.includes(u.id)} onChange={() => toggleUser(u.id)} />
                    <span>{u.displayName} ({u.role})</span>
                  </label>
                ))
              )}
            </div>
          </div>

          <div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Creating…' : 'Publish Custom Module'}
            </button>
          </div>
        </form>
      </SectionBlock>

      <SectionBlock title="Active Custom Modules" caption={`${modules.length} custom app(s) built`}>
        {modules.length === 0 ? (
          <EmptyState message="No custom modules created yet. Pick a template above to launch your first one." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Module</th><th>Fields</th><th>Assigned</th><th>Records</th><th>Pending</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {modules.map((m) => (
                  <tr key={m.id}>
                    <td><strong>{m.title}</strong><div className="secondary-text">{m.moduleKey}{m.expiresAt ? ` · Expires ${new Date(m.expiresAt).toLocaleDateString()}` : ''}</div></td>
                    <td>{m.fields.length}</td>
                    <td>{m.assignedUserIds.length} staff</td>
                    <td className="tabular-nums">{m.recordCount}</td>
                    <td className="tabular-nums">{m.pendingCount > 0 ? <StatusBadge tone="warn">{String(m.pendingCount)}</StatusBadge> : '0'}</td>
                    <td><StatusBadge status={m.status} /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="table-action" disabled={busy} onClick={() => void toggleStatus(m)}>
                        {m.status === 'active' ? 'Pause' : 'Resume'}
                      </button>
                      {' '}
                      <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void archiveModule(m)}>
                        Archive
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>
    </div>
  );
}
