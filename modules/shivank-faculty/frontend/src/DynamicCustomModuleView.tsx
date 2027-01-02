import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import type { ApiRequestFn } from './FacultyViews';

export interface DynamicFieldSpec {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'checkbox' | 'student_ref' | 'url';
  required: boolean;
  showInTable: boolean;
  options: string[];
  maxLength: number;
}

export interface AssignedCustomModule {
  id: string;
  moduleKey: string;
  title: string;
  description: string;
  departmentId: string;
  fields: DynamicFieldSpec[];
  permissions: {
    canCreate: boolean;
    canEdit: boolean;
    canDelete: boolean;
    canExportCsv: boolean;
    requireHodApproval: boolean;
  };
  visibility: 'own_records_only' | 'assigned_users_shared' | 'department_wide_read';
  expiresAt: string | null;
  isManager: boolean;
}

interface RecordRow {
  id: string;
  data: Record<string, string | number | boolean>;
  linkedStudentId: string;
  approvalStatus: 'not_required' | 'pending' | 'approved' | 'rejected';
  approvalRemarks: string;
  reviewedByLoginId: string;
  createdByUserId: string;
  createdByName: string;
  createdByLoginId: string;
  createdAt: string;
}

interface StudentOption {
  studentId: string;
  rollNumber: string;
  fullName: string;
  classId: string;
}

/**
 * Purpose: Build initial blank form state matching a custom module's field schema.
 * Inputs: Array of DynamicFieldSpec.
 * Outputs: Record keyed by field key with safe typed defaults.
 * Side Effects: None.
 */
function buildInitialForm(fields: DynamicFieldSpec[], existing?: Record<string, string | number | boolean>) {
  const result: Record<string, string | number | boolean> = {};
  for (const f of fields) {
    if (existing && f.key in existing) {
      result[f.key] = existing[f.key];
    } else if (f.type === 'checkbox') {
      result[f.key] = false;
    } else {
      result[f.key] = '';
    }
  }
  return result;
}

/**
 * Purpose: Generic Swiss Academic runtime renderer for any HOD-designed custom module inside /faculty.
 * Inputs: api helper, active AssignedCustomModule definition, and toast callback.
 * Outputs: Interactive data table, search bar, Add/Edit dynamic modal, approval controls, and CSV export.
 * Side Effects: Calls /api/faculty/workspace/modules/:id/* endpoints.
 */
export default function DynamicCustomModuleView({
  api,
  moduleDef,
  onToast,
}: {
  api: ApiRequestFn;
  moduleDef: AssignedCustomModule;
  onToast: (msg: string) => void;
}) {
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<Record<string, string | number | boolean>>({});
  const [studentOptions, setStudentOptions] = useState<StudentOption[]>([]);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
      const res = await api<{ items?: RecordRow[] }>(`/faculty/workspace/modules/${moduleDef.id}/records${qs}`);
      setRows(Array.isArray(res?.items) ? res.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load module records.');
    } finally {
      setLoading(false);
    }
  }, [api, moduleDef.id, search]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  useEffect(() => {
    const hasStudentRef = moduleDef.fields.some((f) => f.type === 'student_ref');
    if (!modalOpen || !hasStudentRef) return;
    void api<{ items?: StudentOption[] }>('/faculty/workspace/student-options')
      .then((res) => setStudentOptions(Array.isArray(res?.items) ? res.items : []))
      .catch(() => setStudentOptions([]));
  }, [api, modalOpen, moduleDef.fields]);

  const tableFields = moduleDef.fields.filter((f) => f.showInTable).slice(0, 6);
  const canCreate = moduleDef.isManager || moduleDef.permissions.canCreate;
  const canEdit = moduleDef.isManager || moduleDef.permissions.canEdit;
  const canDelete = moduleDef.isManager || moduleDef.permissions.canDelete;
  const canExport = moduleDef.isManager || moduleDef.permissions.canExportCsv;

  function openAdd() {
    setEditingId(null);
    setFormData(buildInitialForm(moduleDef.fields));
    setModalOpen(true);
  }

  function openEdit(row: RecordRow) {
    setEditingId(row.id);
    setFormData(buildInitialForm(moduleDef.fields, row.data));
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (editingId) {
        await api(`/faculty/workspace/modules/${moduleDef.id}/records/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({ data: formData }),
        });
        onToast('Entry updated.');
      } else {
        await api(`/faculty/workspace/modules/${moduleDef.id}/records`, {
          method: 'POST',
          body: JSON.stringify({ data: formData }),
        });
        onToast(moduleDef.permissions.requireHodApproval && !moduleDef.isManager ? 'Submitted for HOD approval.' : 'Entry added.');
      }
      setModalOpen(false);
      await loadRecords();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save entry.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(rowId: string) {
    if (!window.confirm('Delete this entry?')) return;
    setBusy(true);
    try {
      await api(`/faculty/workspace/modules/${moduleDef.id}/records/${rowId}`, { method: 'DELETE' });
      onToast('Entry deleted.');
      await loadRecords();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to delete entry.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(rowId: string, decision: 'approved' | 'rejected') {
    const remarksInput = window.prompt(`${decision === 'approved' ? 'Approval' : 'Rejection'} remarks (optional):`, '');
    if (remarksInput === null) return;
    const remarks = remarksInput.trim();
    setBusy(true);
    try {
      await api(`/faculty/workspace/modules/${moduleDef.id}/records/${rowId}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, remarks }),
      });
      onToast(`Entry ${decision}.`);
      await loadRecords();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to review entry.');
    } finally {
      setBusy(false);
    }
  }

  function formatCellValue(field: DynamicFieldSpec, val: string | number | boolean | undefined): string {
    if (val === undefined || val === null || val === '') return '—';
    if (field.type === 'checkbox') return val ? 'Yes' : 'No';
    return String(val);
  }

  return (
    <>
      <PageHeader
        eyebrow={`ASSIGNED MODULE · ${moduleDef.moduleKey}`}
        title={moduleDef.title}
        subtitle={
          moduleDef.description ||
          (moduleDef.expiresAt ? `Active until ${new Date(moduleDef.expiresAt).toLocaleDateString()}` : 'HOD-assigned dynamic workspace')
        }
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            {canExport && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  void fetch(`/api/faculty/workspace/modules/${moduleDef.id}/export`, { credentials: 'include' })
                    .then(async (res) => {
                      if (!res.ok) throw new Error(`Export failed (HTTP ${res.status}).`);
                      const blob = await res.blob();
                      const objectUrl = URL.createObjectURL(blob);
                      const link = document.createElement('a');
                      link.href = objectUrl;
                      link.download = `${moduleDef.moduleKey.toLowerCase()}.csv`;
                      document.body.appendChild(link);
                      link.click();
                      link.remove();
                      URL.revokeObjectURL(objectUrl);
                    })
                    .catch((err) => setError(err instanceof Error ? err.message : 'Export failed.'));
                }}
              >
                Export CSV
              </button>
            )}
            {canCreate && (
              <button type="button" className="btn btn-sm btn-primary" onClick={openAdd}>
                + Add Entry
              </button>
            )}
          </div>
        }
      />

      {error && <InlineNotice tone="error">{error}</InlineNotice>}

      <SectionBlock
        title={`${moduleDef.title} Records`}
        caption={`${rows.length} record(s)`}
        action={
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              style={{ width: 200 }}
              placeholder="Search entries…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button type="button" className="btn btn-sm" onClick={() => void loadRecords()}>Search</button>
          </div>
        }
      >
        {loading ? (
          <EmptyState message="Loading entries…" />
        ) : rows.length === 0 ? (
          <EmptyState message="No entries yet. Click '+ Add Entry' to record the first item." />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {tableFields.map((f) => <th key={f.key}>{f.label}</th>)}
                  {moduleDef.permissions.requireHodApproval && <th>Status</th>}
                  <th>By</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    {tableFields.map((f) => (
                      <td key={f.key}>
                        {f.type === 'url' && r.data[f.key] ? (
                          <a href={String(r.data[f.key])} target="_blank" rel="noreferrer" className="table-action">
                            Open Link
                          </a>
                        ) : (
                          formatCellValue(f, r.data[f.key])
                        )}
                      </td>
                    ))}
                    {moduleDef.permissions.requireHodApproval && (
                      <td>
                        <StatusBadge
                          tone={r.approvalStatus === 'approved' ? 'ok' : r.approvalStatus === 'rejected' ? 'bad' : 'warn'}
                        >
                          {r.approvalStatus.replaceAll('_', ' ')}
                        </StatusBadge>
                      </td>
                    )}
                    <td>{r.createdByName}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canEdit && (moduleDef.isManager || r.approvalStatus !== 'approved') && (
                        <button type="button" className="table-action" onClick={() => openEdit(r)}>Edit</button>
                      )}
                      {moduleDef.isManager && moduleDef.permissions.requireHodApproval && r.approvalStatus === 'pending' && (
                        <>
                          {' '}
                          <button type="button" className="table-action" disabled={busy} onClick={() => void handleReview(r.id, 'approved')}>
                            Approve
                          </button>
                          {' '}
                          <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleReview(r.id, 'rejected')}>
                            Reject
                          </button>
                        </>
                      )}
                      {canDelete && (
                        <>
                          {' '}
                          <button type="button" className="table-action" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleDelete(r.id)}>
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>

      {modalOpen && (
        <DialogModal
          title={editingId ? `Edit ${moduleDef.title} Entry` : `Add ${moduleDef.title} Entry`}
          onClose={() => { if (!busy) setModalOpen(false); }}
        >
          <form onSubmit={(e) => { void handleSave(e); }} style={{ display: 'grid', gap: 10 }}>
            {moduleDef.fields.map((f) => (
              <FormField key={f.key} label={`${f.label}${f.required ? ' *' : ''}`}>
                {f.type === 'textarea' ? (
                  <textarea
                    className="input"
                    required={f.required}
                    rows={3}
                    maxLength={f.maxLength}
                    value={String(formData[f.key] ?? '')}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  />
                ) : f.type === 'select' ? (
                  <select
                    className="input"
                    required={f.required}
                    value={String(formData[f.key] ?? '')}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {f.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                ) : f.type === 'checkbox' ? (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(formData[f.key])}
                      onChange={(e) => setFormData((prev) => ({ ...prev, [f.key]: e.target.checked }))}
                    />
                    <span>Yes</span>
                  </label>
                ) : f.type === 'student_ref' ? (
                  <select
                    className="input"
                    required={f.required}
                    value={String(formData[f.key] ?? '')}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  >
                    <option value="">Select student…</option>
                    {studentOptions.map((s) => (
                      <option key={s.studentId} value={s.studentId}>
                        {s.fullName} ({s.rollNumber} · {s.classId})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input"
                    type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'url' ? 'url' : 'text'}
                    required={f.required}
                    maxLength={f.type === 'text' ? f.maxLength : undefined}
                    placeholder={f.type === 'url' ? 'https://...' : ''}
                    value={String(formData[f.key] ?? '')}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        [f.key]: f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value,
                      }))
                    }
                  />
                )}
              </FormField>
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setModalOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
                {busy ? 'Saving…' : editingId ? 'Save Changes' : 'Submit Entry'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}
    </>
  );
}
