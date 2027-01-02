import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  formatParentDate,
  parentRequest,
  type GuardianLinkAdminRow,
  type GuardianLinkCandidatesData,
  type ParentScopeKey,
  type ScopedGuardianInquiryItem,
} from '../parentApi';
import { ParentHeading } from './ParentViews';

/**
 * Purpose: Provide authorized college staff (IT Cell Admin, Principal, Dean, HOD, Class Mentor) with guardian-student link provisioning, verification, and scope management.
 * Inputs: CSRF token, search query string, and optional onSignOut callback.
 * Outputs: Guardian Link Manager JSX view.
 * Side Effects: Fetches and mutates /api/parent/guardian-links endpoints.
 */
export function GuardianLinkManager({ csrf, query }: { csrf: string; query: string }) {
  const [links, setLinks] = useState<GuardianLinkAdminRow[]>([]);
  const [candidates, setCandidates] = useState<GuardianLinkCandidatesData>({ students: [], parents: [] });
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [showProvisionModal, setShowProvisionModal] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [showNoticeModal, setShowNoticeModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'links' | 'inquiries'>('links');
  const [inquiries, setInquiries] = useState<ScopedGuardianInquiryItem[]>([]);
  const [respondingId, setRespondingId] = useState('');
  const [responseText, setResponseText] = useState('');
  const [responseStatus, setResponseStatus] = useState<'in_review' | 'resolved' | 'closed'>('resolved');
  const [noticeStudentId, setNoticeStudentId] = useState('');
  const [noticeCategory, setNoticeCategory] = useState<'academic' | 'attendance' | 'exam' | 'fee' | 'general'>('general');
  const [noticeTone, setNoticeTone] = useState<'info' | 'warning' | 'alert'>('info');
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');
  const [credentials, setCredentials] = useState<{ loginId: string; initialPassword: string; parentProfileId: string } | null>(null);
  const [copiedCredField, setCopiedCredField] = useState<'' | 'id' | 'password'>('');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [occupation, setOccupation] = useState('');
  const [address, setAddress] = useState('');
  const [studentId, setStudentId] = useState('');
  const [relationship, setRelationship] = useState<'father' | 'mother' | 'legal_guardian' | 'other'>('father');
  const [isPrimaryGuardian, setIsPrimaryGuardian] = useState(true);
  const [verificationStatus, setVerificationStatus] = useState<'verified' | 'pending'>('verified');
  const [verificationNote, setVerificationNote] = useState('');

  const [existingParentId, setExistingParentId] = useState('');
  const [existingStudentId, setExistingStudentId] = useState('');
  const [existingRel, setExistingRel] = useState<'father' | 'mother' | 'legal_guardian' | 'other'>('mother');
  const [existingPrimary, setExistingPrimary] = useState(false);
  const [busy, setBusy] = useState(false);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3200);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ status: statusFilter, q: query });
      const [linksRes, candRes, inqRes] = await Promise.all([
        parentRequest<{ items: GuardianLinkAdminRow[] }>(`/parent/guardian-links?${params.toString()}`, csrf),
        parentRequest<GuardianLinkCandidatesData>('/parent/guardian-links/candidates', csrf),
        parentRequest<{ items: ScopedGuardianInquiryItem[] }>('/parent/guardian-links/inquiries', csrf),
      ]);
      setLinks(linksRes.items);
      setCandidates(candRes);
      setInquiries(inqRes.items);
      // Do not pre-select the first student alphabetically to avoid linking the wrong ward accidentally.
      if (!existingParentId && candRes.parents[0]) setExistingParentId(candRes.parents[0].parentProfileId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load guardian links.');
    } finally {
      setLoading(false);
    }
  }, [csrf, statusFilter, query, studentId, existingStudentId, existingParentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  /**
   * Purpose: Submit new parent account provisioning + guardian-student link creation.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/parent/guardian-links/provision-parent and displays one-time temporary credentials.
   */
  async function handleProvision(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const created = await parentRequest<{ loginId: string; initialPassword: string; parentProfileId: string }>(
        '/parent/guardian-links/provision-parent',
        csrf,
        {
          method: 'POST',
          body: JSON.stringify({
            fullName,
            email,
            phone,
            occupation,
            address,
            studentId,
            relationship,
            isPrimaryGuardian,
            verificationStatus,
            verificationMethod: 'admin_verified',
            verificationNote,
          }),
        },
      );
      setShowProvisionModal(false);
      setCredentials(created);
      setFullName('');
      setEmail('');
      setPhone('');
      setOccupation('');
      setAddress('');
      setVerificationNote('');
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to provision parent account.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Purpose: Link an existing guardian profile to an additional student or add a co-guardian.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/parent/guardian-links and refreshes link table.
   */
  async function handleAddLink(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await parentRequest('/parent/guardian-links', csrf, {
        method: 'POST',
        body: JSON.stringify({
          parentProfileId: existingParentId,
          studentId: existingStudentId,
          relationship: existingRel,
          isPrimaryGuardian: existingPrimary,
          verificationStatus: 'verified',
          verificationMethod: 'admin_verified',
          verificationNote: 'Linked via Guardian Management Desk',
        }),
      });
      setShowLinkModal(false);
      flash('Guardian link created and verified.');
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to create guardian link.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Purpose: Update verification status of a guardian-student link (verified or revoked).
   * Inputs: Link ID and next status ('verified' | 'revoked' | 'rejected').
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /api/parent/guardian-links/:linkId/verification and refreshes table.
   */
  async function handleVerification(linkId: string, nextStatus: 'verified' | 'revoked' | 'rejected') {
    try {
      await parentRequest(`/parent/guardian-links/${encodeURIComponent(linkId)}/verification`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus: nextStatus }),
      });
      flash(`Guardian link marked as ${nextStatus}.`);
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to update verification status.');
    }
  }

  /**
   * Purpose: Toggle an individual read-only visibility scope on a guardian link.
   * Inputs: Link row and scope key.
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /api/parent/guardian-links/:linkId/scopes.
   */
  async function handleToggleScope(row: GuardianLinkAdminRow, scope: ParentScopeKey) {
    try {
      await parentRequest(`/parent/guardian-links/${encodeURIComponent(row.linkId)}/scopes`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ [scope]: !row.scopes[scope] }),
      });
      flash(`Updated ${scope} visibility for ${row.parentName}.`);
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to update scope.');
    }
  }

  /**
   * Purpose: Publish a targeted ParentNotification from authorized staff to guardians in scope.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /api/parent/guardian-links/notifications and closes modal.
   */
  async function handlePublishNotice(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await parentRequest('/parent/guardian-links/notifications', csrf, {
        method: 'POST',
        body: JSON.stringify({
          studentId: noticeStudentId,
          parentProfileId: '',
          category: noticeCategory,
          tone: noticeTone,
          title: noticeTitle,
          message: noticeMessage,
        }),
      });
      setShowNoticeModal(false);
      setNoticeTitle('');
      setNoticeMessage('');
      flash('Parent notification published.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to publish parent alert.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Purpose: Submit a staff response to a parent inquiry or PTM request.
   * Inputs: React FormEvent.
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /api/parent/guardian-links/inquiries/:id/respond and reloads inquiries.
   */
  async function handleRespondInquiry(event: FormEvent) {
    event.preventDefault();
    if (!respondingId) return;
    setBusy(true);
    setError('');
    try {
      await parentRequest(`/parent/guardian-links/inquiries/${encodeURIComponent(respondingId)}/respond`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ status: responseStatus, staffResponse: responseText }),
      });
      setRespondingId('');
      setResponseText('');
      flash('Guardian inquiry response recorded.');
      await loadData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to respond to inquiry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ParentHeading
        eyebrow="STAFF GUARDIAN VERIFICATION DESK"
        title="Guardian-Student Links"
        subtitle="Provision parent accounts, verify guardian relationships, send parent alerts, and respond to PTM inquiries"
        actions={
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setShowNoticeModal(true)}>
              Send Parent Alert
            </button>
            <button type="button" className="btn" onClick={() => setShowLinkModal(true)} disabled={!candidates.parents.length || !candidates.students.length}>
              + Link Existing Guardian
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setShowProvisionModal(true)} disabled={!candidates.students.length}>
              + Provision Parent Account
            </button>
          </div>
        }
      />

      {error && <div className="notice-banner warn">{error}</div>}
      {toast && <div className="toast" role="status">{toast}</div>}

      <div className="child-switcher" style={{ marginBottom: 14 }}>
        <button type="button" className={`btn ${activeTab === 'links' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('links')}>
          Guardian Links ({links.length})
        </button>
        <button type="button" className={`btn ${activeTab === 'inquiries' ? 'btn-primary' : ''}`} onClick={() => setActiveTab('inquiries')}>
          Guardian Inquiries & PTMs ({inquiries.filter((i) => i.status === 'open' || i.status === 'in_review').length} open)
        </button>
      </div>

      {activeTab === 'inquiries' && (
        <section className="panel table-panel" style={{ marginBottom: 15 }}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Guardian</th>
                  <th>Student</th>
                  <th>Subject</th>
                  <th>Status</th>
                  <th>Response</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {inquiries.map((inq) => (
                  <tr key={inq.id}>
                    <td>
                      <div className="primary-text">{inq.parentName}</div>
                      <div className="secondary-text">{inq.parentPhone}</div>
                    </td>
                    <td>
                      <div className="primary-text">{inq.studentName}</div>
                      <div className="secondary-text">{inq.studentId} · {inq.studentClassId}</div>
                    </td>
                    <td>
                      <div className="primary-text">{inq.subject}</div>
                      <div className="secondary-text">{inq.category.replaceAll('_', ' ')}</div>
                    </td>
                    <td><span className={`status-pill ${inq.status === 'resolved' || inq.status === 'closed' ? '' : 'pending'}`}>{inq.status}</span></td>
                    <td>{inq.staffResponse || '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setRespondingId(inq.id);
                          setResponseText(inq.staffResponse || '');
                          setResponseStatus('resolved');
                        }}
                      >
                        Respond
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {inquiries.length === 0 && <div className="empty-state">No guardian inquiries in your scope.</div>}
          </div>
        </section>
      )}

      {activeTab === 'links' && <section className="panel table-panel">
        <div className="toolbar">
          <div className="toolbar-left">
            <select
              className="input select-input"
              aria-label="Filter link status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All statuses</option>
              <option value="verified">Verified</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
              <option value="revoked">Revoked</option>
            </select>
          </div>
          <div className="toolbar-right">
            <span style={{ fontSize: 11, color: '#8c98a8' }}>{links.length} guardian link(s)</span>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Guardian</th>
                <th>Linked Student</th>
                <th>Relationship</th>
                <th>Status</th>
                <th>Read-only Scopes</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {links.map((row) => (
                <tr key={row.linkId}>
                  <td>
                    <div className="primary-text">{row.parentName}</div>
                    <div className="secondary-text">
                      {row.parentLoginId} · {row.parentProfileId} · {row.parentPhone}
                    </div>
                  </td>
                  <td>
                    <div className="primary-text">{row.studentName}</div>
                    <div className="secondary-text">
                      {row.studentId} · {row.studentRollNumber} · {row.studentClassId}
                    </div>
                  </td>
                  <td>
                    {row.relationship.replaceAll('_', ' ')}
                    {row.isPrimaryGuardian ? ' (Primary)' : ''}
                  </td>
                  <td>
                    <span className={`status-pill ${row.verificationStatus === 'verified' ? '' : 'pending'}`}>
                      {row.verificationStatus}
                    </span>
                    {row.verifiedAt && <div className="secondary-text">{formatParentDate(row.verifiedAt)}</div>}
                  </td>
                  <td>
                    <div className="scope-pills">
                      {(['academics', 'attendance', 'results', 'fees', 'notifications', 'library'] as ParentScopeKey[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          className={`scope-tag ${row.scopes[key] ? 'enabled' : ''}`}
                          style={{ border: 0 }}
                          onClick={() => void handleToggleScope(row, key)}
                          title={`Toggle ${key} visibility`}
                        >
                          {key}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {row.verificationStatus !== 'verified' && (
                        <button type="button" className="btn" onClick={() => void handleVerification(row.linkId, 'verified')}>
                          Verify
                        </button>
                      )}
                      {row.verificationStatus === 'verified' && (
                        <button type="button" className="btn" onClick={() => void handleVerification(row.linkId, 'revoked')}>
                          Revoke
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && <div className="empty-state">Loading guardian links…</div>}
          {!loading && links.length === 0 && <div className="empty-state">No guardian-student links found in your scope.</div>}
        </div>
      </section>}

      {showProvisionModal && (
        <div className="modal-backdrop" onClick={() => setShowProvisionModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">Provision Parent Account & Link</div>
              <button type="button" className="close-btn" onClick={() => setShowProvisionModal(false)}>✕</button>
            </div>
            <form onSubmit={handleProvision} style={{ display: 'grid', gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Guardian Full Name</label>
                  <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required minLength={2} maxLength={120} />
                </div>
                <div className="field">
                  <label>Phone Number</label>
                  <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} required minLength={7} maxLength={20} placeholder="+91-98XXXXXXXX" />
                </div>
                <div className="field">
                  <label>Email (Optional)</label>
                  <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} />
                </div>
                <div className="field">
                  <label>Occupation</label>
                  <input className="input" value={occupation} onChange={(e) => setOccupation(e.target.value)} maxLength={120} />
                </div>
                <div className="field">
                  <label>Target Student</label>
                  <select className="input" value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
                    <option value="">-- Select a student --</option>
                    {candidates.students.map((s) => (
                      <option key={s.studentId} value={s.studentId}>
                        {s.fullName} ({s.studentId} · {s.classId})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Relationship</label>
                  <select className="input" value={relationship} onChange={(e) => setRelationship(e.target.value as typeof relationship)}>
                    <option value="father">Father</option>
                    <option value="mother">Mother</option>
                    <option value="legal_guardian">Legal Guardian</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label>Initial Verification</label>
                  <select className="input" value={verificationStatus} onChange={(e) => setVerificationStatus(e.target.value as 'verified' | 'pending')}>
                    <option value="verified">Verified immediately</option>
                    <option value="pending">Pending verification</option>
                  </select>
                </div>
                <div className="field">
                  <label>Primary Guardian?</label>
                  <select className="input" value={isPrimaryGuardian ? 'yes' : 'no'} onChange={(e) => setIsPrimaryGuardian(e.target.value === 'yes')}>
                    <option value="yes">Yes — Primary</option>
                    <option value="no">No — Secondary</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Address</label>
                <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} />
              </div>
              <div className="field">
                <label>Verification Note</label>
                <input className="input" value={verificationNote} onChange={(e) => setVerificationNote(e.target.value)} maxLength={300} placeholder="e.g. Verified against admission records" />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowProvisionModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Provisioning…' : 'Create & Link Parent'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showLinkModal && (
        <div className="modal-backdrop" onClick={() => setShowLinkModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">Link Existing Guardian to Student</div>
              <button type="button" className="close-btn" onClick={() => setShowLinkModal(false)}>✕</button>
            </div>
            <form onSubmit={handleAddLink} style={{ display: 'grid', gap: 12 }}>
              <div className="field">
                <label>Existing Guardian</label>
                <select className="input" value={existingParentId} onChange={(e) => setExistingParentId(e.target.value)} required>
                  {candidates.parents.map((p) => (
                    <option key={p.parentProfileId} value={p.parentProfileId}>
                      {p.fullName} ({p.parentProfileId} · {p.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Student</label>
                <select className="input" value={existingStudentId} onChange={(e) => setExistingStudentId(e.target.value)} required>
                  <option value="">-- Select a student --</option>
                  {candidates.students.map((s) => (
                    <option key={s.studentId} value={s.studentId}>
                      {s.fullName} ({s.studentId} · {s.classId})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Relationship</label>
                  <select className="input" value={existingRel} onChange={(e) => setExistingRel(e.target.value as typeof existingRel)}>
                    <option value="father">Father</option>
                    <option value="mother">Mother</option>
                    <option value="legal_guardian">Legal Guardian</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label>Primary Guardian?</label>
                  <select className="input" value={existingPrimary ? 'yes' : 'no'} onChange={(e) => setExistingPrimary(e.target.value === 'yes')}>
                    <option value="no">No — Co-Guardian</option>
                    <option value="yes">Yes — Primary</option>
                  </select>
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowLinkModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Linking…' : 'Create Verified Link'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showNoticeModal && (
        <div className="modal-backdrop" onClick={() => setShowNoticeModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">Publish Parent Notification</div>
              <button type="button" className="close-btn" onClick={() => setShowNoticeModal(false)}>✕</button>
            </div>
            <form onSubmit={handlePublishNotice} style={{ display: 'grid', gap: 12 }}>
              <div className="field">
                <label>Target Student (leave blank for college-wide admin notice)</label>
                <select className="input" value={noticeStudentId} onChange={(e) => setNoticeStudentId(e.target.value)}>
                  <option value="">College-wide (IT Cell Admin / Principal only)</option>
                  {candidates.students.map((s) => (
                    <option key={s.studentId} value={s.studentId}>
                      {s.fullName} ({s.studentId} · {s.classId})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Category</label>
                  <select className="input" value={noticeCategory} onChange={(e) => setNoticeCategory(e.target.value as typeof noticeCategory)}>
                    <option value="general">General</option>
                    <option value="academic">Academic</option>
                    <option value="attendance">Attendance</option>
                    <option value="exam">Examination</option>
                    <option value="fee">Fee</option>
                  </select>
                </div>
                <div className="field">
                  <label>Tone</label>
                  <select className="input" value={noticeTone} onChange={(e) => setNoticeTone(e.target.value as typeof noticeTone)}>
                    <option value="info">Info</option>
                    <option value="warning">Warning</option>
                    <option value="alert">Alert</option>
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Title</label>
                <input className="input" value={noticeTitle} onChange={(e) => setNoticeTitle(e.target.value)} required minLength={4} maxLength={160} />
              </div>
              <div className="field">
                <label>Message</label>
                <textarea className="input" rows={3} style={{ height: 'auto', padding: 10 }} value={noticeMessage} onChange={(e) => setNoticeMessage(e.target.value)} required minLength={8} maxLength={800} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowNoticeModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Publishing…' : 'Publish Notification'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {respondingId && (
        <div className="modal-backdrop" onClick={() => setRespondingId('')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">Respond to Guardian Inquiry</div>
              <button type="button" className="close-btn" onClick={() => setRespondingId('')}>✕</button>
            </div>
            <form onSubmit={handleRespondInquiry} style={{ display: 'grid', gap: 12 }}>
              <div className="field">
                <label>Status</label>
                <select className="input" value={responseStatus} onChange={(e) => setResponseStatus(e.target.value as typeof responseStatus)}>
                  <option value="in_review">In Review</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
              <div className="field">
                <label>Official Response</label>
                <textarea className="input" rows={4} style={{ height: 'auto', padding: 10 }} value={responseText} onChange={(e) => setResponseText(e.target.value)} required minLength={4} maxLength={1000} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setRespondingId('')}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Response'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {credentials && (
        <div className="modal-backdrop" onClick={() => setCredentials(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">One-Time Parent Credentials</div>
              <button type="button" className="close-btn" onClick={() => setCredentials(null)}>✕</button>
            </div>
            <div className="notice-banner warn">Copy the temporary password now. It will not be displayed again.</div>
            <div style={{ display: 'grid', gap: 10 }}>
              <div className="field">
                <label>Parent Login / Profile ID</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="input tabular-nums" readOnly value={credentials.loginId} />
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flexShrink: 0, height: 'auto' }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(credentials.loginId).catch(() => undefined);
                      try { window.sessionStorage.setItem('campusos:last-login-id', credentials.loginId); } catch { /* ignore */ }
                      setCopiedCredField('id');
                    }}
                  >
                    {copiedCredField === 'id' ? 'Copied' : 'Copy ID'}
                  </button>
                </div>
              </div>
              <div className="field">
                <label>Temporary Password (10 characters)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input className="input tabular-nums" readOnly value={credentials.initialPassword} />
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flexShrink: 0, height: 'auto' }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(credentials.initialPassword).catch(() => undefined);
                      setCopiedCredField('password');
                    }}
                  >
                    {copiedCredField === 'password' ? 'Copied' : 'Copy Password'}
                  </button>
                </div>
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setCredentials(null)}>Close</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void navigator.clipboard?.writeText(
                    `Login ID: ${credentials.loginId}\nTemporary password: ${credentials.initialPassword}`,
                  ).catch(() => undefined);
                  try { window.sessionStorage.setItem('campusos:last-login-id', credentials.loginId); } catch { /* ignore */ }
                  setCredentials(null);
                  setCopiedCredField('');
                  flash(`Copied credentials for ${credentials.loginId}.`);
                }}
              >
                Copy both &amp; close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
