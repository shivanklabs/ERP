import { useCallback, useEffect, useState } from 'react';
import {
  DialogModal,
  EmptyState,
  FilterToolbar,
  InlineNotice,
  PageHeader,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';

type FacultyRequestItem = {
  _id: string;
  displayName: string;
  email: string;
  phone: string;
  alternateEmail?: string;
  requestedRole: 'FACULTY' | 'CLASS_MENTOR' | 'STAFF';
  isSubjectTeacher?: boolean;
  subjectsTaught?: string;
  departmentCode: string;
  departmentName: string;
  employeeCode?: string;
  designation: string;
  qualification: string;
  specialization?: string;
  experienceYears?: number;
  joiningDate?: string;
  assignedClassSection?: string;
  employmentType?: string;
  gender?: string;
  dateOfBirth?: string;
  emergencyContact?: string;
  cabinRoom?: string;
  highestDegreeUniversity?: string;
  passingYear?: string;
  currentAddress?: string;
  remarks?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByLoginId?: string;
  reviewedAt?: string;
  reviewRemarks?: string;
  createdLoginId?: string;
  createdAt: string;
};

type ApprovedAccountResult = {
  loginId: string;
  initialPassword: string;
  displayName: string;
  role: string;
  email?: string;
  phone?: string;
  loginUrl?: string;
  dispatch?: Array<{ channel: 'email' | 'whatsapp'; status: 'SENT' | 'NOT_CONFIGURED' | 'FAILED'; detail?: string }>;
};

/**
 * Purpose: Render the IT Cell Admin / Principal / Dean / HOD review desk for self-submitted faculty account creation requests.
 * Inputs: CSRF token, refresh counter, and onChanged toast callback.
 * Outputs: Swiss Academic table, status filter toolbar, and detail review modal.
 * Side Effects: Fetches GET /api/admin/faculty-account-requests and submits PATCH /:id/review.
 */
export default function FacultyRequestsView({
  csrf,
  refresh,
  onChanged,
}: {
  csrf: string;
  refresh: number;
  onChanged: (message: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [items, setItems] = useState<FacultyRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<FacultyRequestItem | null>(null);
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [assignmentMode, setAssignmentMode] = useState<'later' | 'requested' | 'override'>('later');
  const [overrideClassId, setOverrideClassId] = useState('');
  const [overrideSubjects, setOverrideSubjects] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [approvedInfo, setApprovedInfo] = useState<ApprovedAccountResult | null>(null);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/faculty-account-requests?status=${statusFilter}`, {
        credentials: 'include',
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { items?: FacultyRequestItem[] };
        error?: string;
        requestId?: string;
      };
      if (!res.ok) {
        const msg = body.error || `Request failed (HTTP ${res.status}).`;
        throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
      }
      setItems(body.data?.items ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load faculty account requests.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadItems();
  }, [loadItems, refresh]);

  async function handleReview(decision: 'approve' | 'reject') {
    if (!selected) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/faculty-account-requests/${selected._id}/review`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          decision,
          reviewRemarks,
          ...(decision === 'approve'
            ? {
                assignmentMode,
                ...(assignmentMode === 'override'
                  ? {
                      assignedClassId: overrideClassId.trim().toUpperCase(),
                      assignedSubjects: overrideSubjects.trim(),
                    }
                  : {}),
              }
            : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { createdAccount?: ApprovedAccountResult; message?: string };
        error?: string;
        requestId?: string;
      };
      if (!res.ok) {
        const msg = body.error || `Review failed (HTTP ${res.status}).`;
        throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
      }
      if (decision === 'approve' && body.data?.createdAccount) {
        setApprovedInfo(body.data.createdAccount);
        onChanged(`Created account ${body.data.createdAccount.loginId}.`);
      } else {
        onChanged('Faculty account request rejected.');
      }
      setSelected(null);
      setReviewRemarks('');
      setAssignmentMode('later');
      setOverrideClassId('');
      setOverrideSubjects('');
      await loadItems();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit review.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="ONBOARDING & APPROVALS"
        title="Faculty account requests"
        subtitle="Review self-submitted faculty profiles and issue name-based institutional Login IDs."
      />

      {error && <InlineNotice tone="error">{error}</InlineNotice>}

      {approvedInfo && (() => {
        const shareText = [
          `Hello ${approvedInfo.displayName},`,
          `Your CampusOS ERP Faculty account is approved.`,
          `Login URL: ${approvedInfo.loginUrl || `${window.location.origin}/faculty`}`,
          `Login ID: ${approvedInfo.loginId}`,
          `Temporary Password: ${approvedInfo.initialPassword}`,
          `Please update your temporary password after first login.`,
        ].join('\n');
        const waDigits = (approvedInfo.phone ?? '').replace(/\D/g, '');
        const waHref = waDigits
          ? `https://wa.me/${waDigits}?text=${encodeURIComponent(shareText)}`
          : '';
        const mailHref = approvedInfo.email
          ? `mailto:${encodeURIComponent(approvedInfo.email)}?subject=${encodeURIComponent('Your CampusOS Faculty Account Credentials')}&body=${encodeURIComponent(shareText)}`
          : '';
        return (
          <InlineNotice tone="info" title={`Account created: ${approvedInfo.loginId}`}>
            <div>
              <strong>{approvedInfo.displayName}</strong> ({approvedInfo.role.replaceAll('_', ' ')}) — Temporary Password:{' '}
              <code className="tabular-nums">{approvedInfo.initialPassword}</code>.
            </div>
            {approvedInfo.dispatch && approvedInfo.dispatch.length > 0 && (
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                Auto-dispatch:{' '}
                {approvedInfo.dispatch.map((d) => `${d.channel.toUpperCase()}: ${d.status}`).join(' · ')}
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(approvedInfo.loginId).catch(() => undefined);
                  try { window.sessionStorage.setItem('campusos:last-login-id', approvedInfo.loginId); } catch { /* ignore */ }
                  onChanged(`Copied Login ID: ${approvedInfo.loginId}`);
                }}
              >
                Copy ID
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(approvedInfo.initialPassword).catch(() => undefined);
                  onChanged('Temporary password copied.');
                }}
              >
                Copy Password
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  void navigator.clipboard?.writeText(shareText).catch(() => undefined);
                  try { window.sessionStorage.setItem('campusos:last-login-id', approvedInfo.loginId); } catch { /* ignore */ }
                  onChanged('Credentials copied to clipboard.');
                }}
              >
                Copy All
              </button>
              {waHref && (
                <a className="btn btn-sm" href={waHref} target="_blank" rel="noreferrer">
                  Send on WhatsApp
                </a>
              )}
              {mailHref && (
                <a className="btn btn-sm" href={mailHref}>
                  Send via Email
                </a>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setApprovedInfo(null)}>
                Dismiss
              </button>
            </div>
          </InlineNotice>
        );
      })()}

      <SectionBlock title="Submitted requests" caption="Department-scoped for Dean/HOD; college-wide for IT Cell Admin & Principal" flushBody>
        <FilterToolbar
          left={
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(['pending', 'approved', 'rejected', 'all'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  className={`btn btn-sm ${statusFilter === status ? 'btn-primary' : ''}`}
                  onClick={() => setStatusFilter(status)}
                >
                  {status.charAt(0).toUpperCase() + status.slice(1)}
                </button>
              ))}
            </div>
          }
        />

        {loading ? (
          <EmptyState message="Loading faculty requests…" />
        ) : !items.length ? (
          <EmptyState message={`No ${statusFilter === 'all' ? '' : statusFilter + ' '}faculty account requests found.`} />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Department</th>
                  <th>Role</th>
                  <th>Designation</th>
                  <th>Contact</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item._id}>
                    <td>
                      <strong>{item.displayName}</strong>
                      {item.createdLoginId && (
                        <div className="muted tabular-nums" style={{ fontSize: 11 }}>{item.createdLoginId}</div>
                      )}
                    </td>
                    <td>{item.departmentCode}</td>
                    <td>{item.requestedRole.replaceAll('_', ' ')}</td>
                    <td>{item.designation}</td>
                    <td style={{ fontSize: 12 }}>
                      <div>{item.email}</div>
                      <div className="muted tabular-nums">{item.phone}</div>
                    </td>
                    <td>
                      <StatusBadge
                        status={item.status}
                        tone={item.status === 'approved' ? 'success' : item.status === 'rejected' ? 'danger' : 'warning'}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setSelected(item);
                          setReviewRemarks(item.reviewRemarks ?? '');
                        }}
                      >
                        {item.status === 'pending' ? 'Review' : 'Details'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionBlock>

      {selected && (
        <DialogModal
          title={selected.displayName}
          subtitle={`${selected.departmentName} (${selected.departmentCode}) · ${selected.requestedRole.replaceAll('_', ' ')}`}
          onClose={() => { if (!submitting) setSelected(null); }}
          actions={
            selected.status === 'pending' ? (
              <>
                <button
                  type="button"
                  className="btn"
                  disabled={submitting}
                  onClick={() => void handleReview('reject')}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={submitting}
                  onClick={() => void handleReview('approve')}
                >
                  {submitting ? 'Processing…' : 'Approve & Create Account'}
                </button>
              </>
            ) : (
              <button type="button" className="btn" onClick={() => setSelected(null)}>
                Close
              </button>
            )
          }
        >
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 13 }}>
            <div><strong>Email:</strong> {selected.email}</div>
            <div><strong>Phone:</strong> {selected.phone}</div>
            <div><strong>Designation:</strong> {selected.designation}</div>
            <div><strong>Employee Code:</strong> {selected.employeeCode || '—'}</div>
            <div><strong>Subject Teacher:</strong> {selected.isSubjectTeacher ? 'Yes (optional)' : 'No'}</div>
            <div><strong>Subjects Taught:</strong> {selected.subjectsTaught || '—'}</div>
            <div><strong>Qualification:</strong> {selected.qualification}</div>
            <div><strong>Specialization:</strong> {selected.specialization || '—'}</div>
            <div><strong>Experience:</strong> {selected.experienceYears ?? 0} yrs</div>
            <div><strong>Joining Date:</strong> {selected.joiningDate || '—'}</div>
            <div><strong>Class / Section:</strong> {selected.assignedClassSection || '—'}</div>
            <div><strong>Employment Type:</strong> {selected.employmentType || '—'}</div>
            <div><strong>Gender:</strong> {selected.gender || '—'}</div>
            <div><strong>Date of Birth:</strong> {selected.dateOfBirth || '—'}</div>
            <div><strong>Emergency Contact:</strong> {selected.emergencyContact || '—'}</div>
            <div><strong>Cabin / Room:</strong> {selected.cabinRoom || '—'}</div>
            <div><strong>University / Year:</strong> {[selected.highestDegreeUniversity, selected.passingYear].filter(Boolean).join(' · ') || '—'}</div>
            <div style={{ gridColumn: '1 / -1' }}><strong>Address:</strong> {selected.currentAddress || '—'}</div>
            {selected.remarks && (
              <div style={{ gridColumn: '1 / -1' }}><strong>Applicant Note:</strong> {selected.remarks}</div>
            )}
            {selected.createdLoginId && (
              <div style={{ gridColumn: '1 / -1' }}><strong>Created Login ID:</strong> <code>{selected.createdLoginId}</code></div>
            )}
            {selected.status === 'pending' && (
              <>
                <div className="field" style={{ gridColumn: '1 / -1', marginTop: 6 }}>
                  <label htmlFor="faculty-assignment-mode">Class &amp; Subject Assignment (HOD Decision)</label>
                  <select
                    id="faculty-assignment-mode"
                    className="input"
                    value={assignmentMode}
                    onChange={(e) => setAssignmentMode(e.target.value as 'later' | 'requested' | 'override')}
                  >
                    <option value="later">Approve &amp; Assign Later (Recommended — 0 random students/groups)</option>
                    {selected.assignedClassSection && (
                      <option value="requested">
                        Approve &amp; Assign Requested Class ({selected.assignedClassSection})
                      </option>
                    )}
                    <option value="override">Approve &amp; Assign Custom Class / Subject (Override)</option>
                  </select>
                </div>
                {assignmentMode === 'override' && (
                  <>
                    <div className="field">
                      <label htmlFor="faculty-override-class">Assigned Class ID *</label>
                      <input
                        id="faculty-override-class"
                        className="input"
                        value={overrideClassId}
                        onChange={(e) => setOverrideClassId(e.target.value)}
                        placeholder="e.g., BCA01"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="faculty-override-subjects">Assigned Subject(s)</label>
                      <input
                        id="faculty-override-subjects"
                        className="input"
                        value={overrideSubjects}
                        onChange={(e) => setOverrideSubjects(e.target.value)}
                        placeholder="e.g., Maths, Discrete Structures"
                      />
                    </div>
                  </>
                )}
                <div className="field" style={{ gridColumn: '1 / -1', marginTop: 6 }}>
                  <label htmlFor="faculty-review-remarks">Review Remarks (optional)</label>
                  <input
                    id="faculty-review-remarks"
                    className="input"
                    value={reviewRemarks}
                    onChange={(e) => setReviewRemarks(e.target.value)}
                    placeholder="Optional note for audit record"
                  />
                </div>
              </>
            )}
          </div>
        </DialogModal>
      )}
    </>
  );
}
