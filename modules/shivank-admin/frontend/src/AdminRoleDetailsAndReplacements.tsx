import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  SectionBlock,
  StatusBadge,
  SwissIcon,
} from '../../../../shared/components/src';

export type StaffDetailFormValues = {
  employeeCode: string;
  designation: string;
  qualification: string;
  specialization: string;
  experienceYears: string;
  joiningDate: string;
  phone: string;
  alternateEmail: string;
  currentAddress: string;
};

export const EMPTY_STAFF_DETAILS: StaffDetailFormValues = {
  employeeCode: '',
  designation: '',
  qualification: '',
  specialization: '',
  experienceYears: '',
  joiningDate: '',
  phone: '',
  alternateEmail: '',
  currentAddress: '',
};

/**
 * Purpose: Resize and compress a selected image file into a compact JPEG data URL suitable for JSON storage.
 * Inputs: Browser File object (JPEG, PNG, or WebP).
 * Outputs: Promise resolving to a base64 JPEG data URL (<= 220x220).
 * Side Effects: Reads the file in memory via FileReader and draws to an offscreen HTMLCanvasElement.
 */
async function compressImageToDataUrl(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Selected file is not a valid image.'));
    image.src = dataUrl;
  });

  const maxSide = 220;
  const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas image processing is unavailable.');
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.78);
}

/**
 * Purpose: Render a photo upload picker with live thumbnail preview and client-side compression.
 * Inputs: Current avatarUrl value, onChange callback, and optional label.
 * Outputs: JSX field for uploading or clearing a profile photo.
 * Side Effects: Compresses chosen image in browser memory on file selection.
 */
export function PhotoPickerField({
  value,
  onChange,
  label = 'Profile photo',
}: {
  value: string;
  onChange: (nextUrl: string) => void;
  label?: string;
}) {
  const [photoError, setPhotoError] = useState('');

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setPhotoError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoError('Select a JPEG, PNG, or WebP photo.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setPhotoError('Choose an image under 5 MB.');
      return;
    }
    try {
      const compressed = await compressImageToDataUrl(file);
      onChange(compressed);
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Could not process photo.');
    }
  }

  return (
    <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', padding: '8px 0' }}>
      <div
        style={{
          width: 64,
          height: 64,
          border: '1px solid var(--border-grid, #D9D8D2)',
          background: '#F6F5F0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          flexShrink: 0,
        }}
      >
        {value ? (
          <img src={value} alt="Profile preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <SwissIcon name="users" size={22} />
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 220 }}>
        <span className="field-label">{label}</span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {value && (
            <button type="button" className="btn" onClick={() => onChange('')}>
              Remove photo
            </button>
          )}
        </div>
        {photoError && <span className="helper" style={{ color: '#B83232' }}>{photoError}</span>}
      </div>
    </div>
  );
}

/**
 * Purpose: Render full faculty, staff, or admin role detail inputs inside account creation and edit modals.
 * Inputs: StaffDetailFormValues state and onChange setter.
 * Outputs: Grid of structured FormField inputs.
 * Side Effects: None.
 */
export function StaffDetailFields({
  values,
  onChange,
}: {
  values: StaffDetailFormValues;
  onChange: (next: StaffDetailFormValues) => void;
}) {
  return (
    <>
      <FormField label="Employee code (optional)">
        <input className="input" value={values.employeeCode} onChange={(e) => onChange({ ...values, employeeCode: e.target.value })} maxLength={40} placeholder="e.g. EMP-2026-014" />
      </FormField>
      <FormField label="Designation (optional)">
        <input className="input" value={values.designation} onChange={(e) => onChange({ ...values, designation: e.target.value })} maxLength={100} placeholder="e.g. Assistant Professor" />
      </FormField>
      <FormField label="Qualification (optional)">
        <input className="input" value={values.qualification} onChange={(e) => onChange({ ...values, qualification: e.target.value })} maxLength={160} placeholder="e.g. Ph.D. / MCA" />
      </FormField>
      <FormField label="Specialization (optional)">
        <input className="input" value={values.specialization} onChange={(e) => onChange({ ...values, specialization: e.target.value })} maxLength={160} placeholder="e.g. Data Science" />
      </FormField>
      <FormField label="Experience (years)">
        <input className="input" type="number" min={0} max={60} value={values.experienceYears} onChange={(e) => onChange({ ...values, experienceYears: e.target.value })} placeholder="0" />
      </FormField>
      <FormField label="Joining date (optional)">
        <input className="input" type="date" value={values.joiningDate} onChange={(e) => onChange({ ...values, joiningDate: e.target.value })} />
      </FormField>
      <FormField label="Phone (optional)">
        <input className="input" value={values.phone} onChange={(e) => onChange({ ...values, phone: e.target.value })} maxLength={30} />
      </FormField>
      <FormField label="Alternate email (optional)">
        <input className="input" type="email" value={values.alternateEmail} onChange={(e) => onChange({ ...values, alternateEmail: e.target.value })} maxLength={254} />
      </FormField>
      <FormField label="Current address (optional)">
        <input className="input" value={values.currentAddress} onChange={(e) => onChange({ ...values, currentAddress: e.target.value })} maxLength={300} />
      </FormField>
    </>
  );
}

export type ReplacementRequestItem = {
  _id: string;
  requestedByLoginId: string;
  requestedByName: string;
  requestedByRole: string;
  departmentCode: string;
  departmentName: string;
  outgoingUserId: string;
  outgoingLoginId: string;
  outgoingName: string;
  outgoingRole: string;
  reason: string;
  effectiveDate: string;
  deactivateOutgoing: boolean;
  replacement: {
    displayName: string;
    email: string;
    role: 'FACULTY' | 'CLASS_MENTOR';
    classId: string;
    avatarUrl: string;
    employeeCode: string;
    designation: string;
    qualification: string;
    specialization: string;
    experienceYears: number;
    joiningDate: string;
    phone: string;
    alternateEmail: string;
    currentAddress: string;
  };
  status: 'pending' | 'approved' | 'rejected';
  reviewedByLoginId?: string;
  reviewRemarks?: string;
  createdLoginId?: string;
  createdAt: string;
};

type FacultyCandidate = {
  _id: string;
  loginId: string;
  displayName: string;
  assignments: Array<{ role: string; departmentId?: string; classId?: string }>;
};

/**
 * Purpose: Render the Faculty Replacement Requests desk for HOD/Dean submission and Admin approval.
 * Inputs: CSRF token, actor roles, and onAccountCreated callback to refresh user lists.
 * Outputs: JSX SectionBlock with request table, submit modal, and approval credentials modal.
 * Side Effects: Calls /api/admin/faculty-replacements endpoints.
 */
export function FacultyReplacementDesk({
  csrf,
  canApprove,
  onAccountCreated,
}: {
  csrf: string;
  canApprove: boolean;
  onAccountCreated: () => void;
}) {
  const [items, setItems] = useState<ReplacementRequestItem[]>([]);
  const [facultyList, setFacultyList] = useState<FacultyCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openModal, setOpenModal] = useState(false);
  const [busy, setBusy] = useState(false);

  const [outgoingUserId, setOutgoingUserId] = useState('');
  const [reason, setReason] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [deactivateOutgoing, setDeactivateOutgoing] = useState(true);
  const [repName, setRepName] = useState('');
  const [repEmail, setRepEmail] = useState('');
  const [repRole, setRepRole] = useState<'FACULTY' | 'CLASS_MENTOR'>('FACULTY');
  const [repClassId, setRepClassId] = useState('');
  const [repAvatar, setRepAvatar] = useState('');
  const [repDetails, setRepDetails] = useState<StaffDetailFormValues>(EMPTY_STAFF_DETAILS);
  const [approvedCreds, setApprovedCreds] = useState<{ loginId: string; initialPassword: string; displayName: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [repRes, facRes, menRes] = await Promise.all([
        fetch('/api/admin/faculty-replacements', { credentials: 'include' }),
        fetch('/api/admin/users?role=FACULTY&status=active&limit=100', { credentials: 'include' }),
        fetch('/api/admin/users?role=CLASS_MENTOR&status=active&limit=100', { credentials: 'include' }),
      ]);
      const repJson = await repRes.json();
      if (!repRes.ok) throw new Error(repJson.error || 'Could not load replacement requests.');
      setItems(repJson.data?.items ?? []);

      const merged: FacultyCandidate[] = [];
      const seen = new Set<string>();
      for (const r of [facRes, menRes]) {
        if (r.ok) {
          const j = await r.json();
          for (const u of (j.data?.items ?? []) as FacultyCandidate[]) {
            if (!seen.has(u._id)) {
              seen.add(u._id);
              merged.push(u);
            }
          }
        }
      }
      setFacultyList(merged);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load replacement data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function submitRequest(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/faculty-replacements', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({
          outgoingUserId,
          reason,
          effectiveDate,
          deactivateOutgoing,
          replacement: {
            displayName: repName,
            email: repEmail,
            role: repRole,
            classId: repRole === 'CLASS_MENTOR' ? repClassId : '',
            avatarUrl: repAvatar,
            employeeCode: repDetails.employeeCode,
            designation: repDetails.designation,
            qualification: repDetails.qualification,
            specialization: repDetails.specialization,
            experienceYears: Number(repDetails.experienceYears || 0),
            joiningDate: repDetails.joiningDate,
            phone: repDetails.phone,
            alternateEmail: repDetails.alternateEmail,
            currentAddress: repDetails.currentAddress,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not submit replacement request.');
      setOpenModal(false);
      setOutgoingUserId('');
      setReason('');
      setEffectiveDate('');
      setRepName('');
      setRepEmail('');
      setRepClassId('');
      setRepAvatar('');
      setRepDetails(EMPTY_STAFF_DETAILS);
      setNotice('Faculty replacement request sent to Admin for approval.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit replacement request.');
    } finally {
      setBusy(false);
    }
  }

  async function decide(item: ReplacementRequestItem, status: 'approved' | 'rejected') {
    if (busy) return;
    let reviewRemarks = 'Approved by Admin';
    if (status === 'rejected') {
      const promptValue = window.prompt('Enter rejection reason (optional):');
      if (promptValue === null) return;
      reviewRemarks = promptValue.trim();
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/admin/faculty-replacements/${item._id}/decision`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ status, reviewRemarks }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not process decision.');
      if (status === 'approved' && json.data?.createdAccount) {
        setApprovedCreds(json.data.createdAccount);
        onAccountCreated();
      } else {
        setNotice(`Request ${status}.`);
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionBlock
      title="Faculty replacement requests"
      caption="HOD / Dean direct requests to Admin with full replacement faculty details & photo"
      action={
        <button type="button" className="btn btn-primary" onClick={() => setOpenModal(true)}>
          Request replacement
        </button>
      }
    >
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      {notice && <InlineNotice tone="info">{notice}</InlineNotice>}
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Outgoing Faculty</th>
              <th>Replacement Details</th>
              <th>Department</th>
              <th>Requested By</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item._id}>
                <td>
                  <div className="primary-text">{item.outgoingName}</div>
                  <div className="secondary-text">{item.outgoingLoginId} · {item.outgoingRole}</div>
                </td>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {item.replacement.avatarUrl && (
                      <img src={item.replacement.avatarUrl} alt={item.replacement.displayName} style={{ width: 32, height: 32, objectFit: 'cover', border: '1px solid #D9D8D2' }} />
                    )}
                    <div>
                      <div className="primary-text">{item.replacement.displayName} ({item.replacement.role})</div>
                      <div className="secondary-text">
                        {[item.replacement.designation, item.replacement.qualification, item.replacement.phone].filter(Boolean).join(' · ') || item.replacement.email || 'Details attached'}
                      </div>
                      {item.createdLoginId && <div className="secondary-text">Provisioned ID: {item.createdLoginId}</div>}
                    </div>
                  </div>
                </td>
                <td>{item.departmentCode}</td>
                <td>
                  <div className="primary-text">{item.requestedByName}</div>
                  <div className="secondary-text">{item.requestedByRole}</div>
                </td>
                <td><StatusBadge status={item.status} /></td>
                <td>
                  {canApprove && item.status === 'pending' ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="table-action" onClick={() => void decide(item, 'approved')}>Approve</button>
                      <button type="button" className="table-action" onClick={() => void decide(item, 'rejected')}>Reject</button>
                    </div>
                  ) : (
                    <span className="secondary-text">{item.reviewRemarks || '—'}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && <EmptyState message="Loading replacement requests…" />}
        {!loading && !items.length && <EmptyState message="No faculty replacement requests found." />}
      </div>

      {openModal && (
        <DialogModal title="Request faculty replacement" onClose={() => setOpenModal(false)}>
          <form onSubmit={submitRequest}>
            <div className="form-grid">
              <FormField label="Outgoing faculty">
                <select className="input" value={outgoingUserId} onChange={(e) => setOutgoingUserId(e.target.value)} required>
                  <option value="">Select faculty member</option>
                  {facultyList.map((f) => (
                    <option key={f._id} value={f._id}>{f.displayName} ({f.loginId})</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Effective date (optional)">
                <input className="input" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
              </FormField>
              <FormField label="Replacement reason">
                <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={500} placeholder="Resignation, transfer, leave coverage..." />
              </FormField>
              <FormField label="Deactivate outgoing account on approval">
                <select className="input" value={deactivateOutgoing ? 'yes' : 'no'} onChange={(e) => setDeactivateOutgoing(e.target.value === 'yes')}>
                  <option value="yes">Yes — deactivate outgoing faculty</option>
                  <option value="no">No — keep outgoing faculty active</option>
                </select>
              </FormField>

              <div className="modal-section-label">Replacement faculty full details</div>
              <PhotoPickerField value={repAvatar} onChange={setRepAvatar} label="Replacement faculty photo" />
              <FormField label="Full name">
                <input className="input" value={repName} onChange={(e) => setRepName(e.target.value)} required minLength={2} maxLength={120} />
              </FormField>
              <FormField label="Email (optional)">
                <input className="input" type="email" value={repEmail} onChange={(e) => setRepEmail(e.target.value)} maxLength={254} />
              </FormField>
              <FormField label="Role">
                <select className="input" value={repRole} onChange={(e) => setRepRole(e.target.value as 'FACULTY' | 'CLASS_MENTOR')}>
                  <option value="FACULTY">FACULTY</option>
                  <option value="CLASS_MENTOR">CLASS MENTOR</option>
                </select>
              </FormField>
              {repRole === 'CLASS_MENTOR' && (
                <FormField label="Assigned class ID">
                  <input className="input" value={repClassId} onChange={(e) => setRepClassId(e.target.value)} required maxLength={80} placeholder="e.g. BCA-1A" />
                </FormField>
              )}
              <StaffDetailFields values={repDetails} onChange={setRepDetails} />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setOpenModal(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit to Admin'}</button>
            </div>
          </form>
        </DialogModal>
      )}

      {approvedCreds && (
        <DialogModal title="Replacement account provisioned" onClose={() => setApprovedCreds(null)}>
          <div className="form-grid">
            <FormField label="Faculty Name">
              <input className="input" readOnly value={approvedCreds.displayName} />
            </FormField>
            <FormField label="Login ID">
              <input className="input tabular-nums" readOnly value={approvedCreds.loginId} />
            </FormField>
            <FormField label="Initial Password (6-char)">
              <input className="input tabular-nums" readOnly value={approvedCreds.initialPassword} />
            </FormField>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={() => setApprovedCreds(null)}>Done</button>
          </div>
        </DialogModal>
      )}
    </SectionBlock>
  );
}
