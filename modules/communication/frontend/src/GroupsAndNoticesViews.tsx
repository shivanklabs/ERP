import { useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import type {
  BroadcastCategory,
  CommBroadcastItem,
  CommGroupDetail,
  CommGroupSummary,
  CommMetaResponse,
} from './types';

/**
 * Purpose: Format ISO date strings concisely for groups and official notices.
 * Inputs: ISO timestamp string.
 * Outputs: Short formatted date-time string.
 * Side Effects: None.
 */
function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * Purpose: Render the Official Class/Batch Groups workspace (WhatsApp replacement) with live WebSocket messaging and announcement-only teacher controls.
 * Inputs: Meta, CSRF token, groups list, selected group detail, fetch helper, and refresh callbacks.
 * Outputs: Two-column Swiss Academic group desk and creation modal.
 * Side Effects: Calls /api/comm/groups endpoints on create/select/send.
 */
export function ClassGroupsView({
  meta,
  csrf,
  groups,
  selectedGroupId,
  groupDetail,
  apiFetch,
  onSelectGroup,
  onRefreshGroups,
  onError,
  onNotice,
}: {
  meta: CommMetaResponse;
  csrf: string;
  groups: CommGroupSummary[];
  selectedGroupId: string | null;
  groupDetail: CommGroupDetail | null;
  apiFetch: <T>(path: string, token: string, init?: RequestInit) => Promise<T>;
  onSelectGroup: (groupId: string) => Promise<void>;
  onRefreshGroups: () => Promise<void>;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [classLabel, setClassLabel] = useState('');
  const [description, setDescription] = useState('');
  const [departmentId, setDepartmentId] = useState(
    meta.actor.hodDepartmentIds[0] ?? meta.actor.facultyDepartmentIds[0] ?? meta.departments[0]?.id ?? '',
  );
  const [announcementOnly, setAnnouncementOnly] = useState(true);
  const [autoInclude, setAutoInclude] = useState(true);
  const [creating, setCreating] = useState(false);

  const [msgBody, setMsgBody] = useState('');
  const [sending, setSending] = useState(false);

  const canCreate = !meta.actor.studentPrincipalRequestOnly;

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    onError('');
    try {
      const created = await apiFetch<{ id: string; groupCode: string }>('/comm/groups', csrf, {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          classLabel: classLabel.trim(),
          description: description.trim(),
          departmentId,
          announcementOnly,
          autoIncludeDepartmentStudents: autoInclude,
          memberIds: [],
        }),
      });
      setCreateOpen(false);
      setName('');
      setClassLabel('');
      setDescription('');
      onNotice(`Official group ${created.groupCode} created.`);
      await onRefreshGroups();
      await onSelectGroup(created.id);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to create official group.');
    } finally {
      setCreating(false);
    }
  };

  const handleSend = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedGroupId || !msgBody.trim()) return;
    setSending(true);
    onError('');
    try {
      await apiFetch(`/comm/groups/${selectedGroupId}/messages`, csrf, {
        method: 'POST',
        body: JSON.stringify({ body: msgBody.trim(), isAnnouncement: Boolean(groupDetail?.group.announcementOnly) }),
      });
      setMsgBody('');
      await onSelectGroup(selectedGroupId);
      await onRefreshGroups();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to send group message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '12px', flexWrap: 'wrap' }}>
        <InlineNotice tone="info">
          Official ERP class groups (e.g., BCA Sem 1) replace informal WhatsApp groups with verified student/teacher membership and zero phone-number exposure.
        </InlineNotice>
        {canCreate && (
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            Create Class Group
          </button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 340px) minmax(0, 1fr)', gap: '16px', alignItems: 'start' }}>
        <SectionBlock title={`Official Groups (${groups.length})`}>
          {groups.length === 0 ? (
            <EmptyState message="No groups yet" detail="Official class groups for your department will appear here." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {groups.map((grp) => {
                const selected = grp.id === selectedGroupId;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => void onSelectGroup(grp.id)}
                    style={{
                      textAlign: 'left',
                      padding: '12px',
                      border: selected ? '1px solid var(--accent-academic, #B83232)' : '1px solid var(--border-grid, #D9D8D2)',
                      background: selected ? 'var(--bg-paper, #F6F5F0)' : 'var(--bg-surface, #FFFFFF)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px', marginBottom: '4px' }}>
                      <strong style={{ fontSize: '13px' }}>{grp.name}</strong>
                      <StatusBadge status={grp.announcementOnly ? 'Broadcast' : 'Open'} tone={grp.announcementOnly ? 'warning' : 'success'} />
                    </div>
                    <div style={{ fontSize: '11px', opacity: 0.72, marginBottom: '4px' }}>
                      {grp.department?.code ?? 'DEPT'} {grp.classLabel ? `• ${grp.classLabel}` : ''} • {grp.memberCount} members
                    </div>
                    <div style={{ fontSize: '12px', opacity: 0.8 }}>{grp.lastMessagePreview || 'No messages yet.'}</div>
                  </button>
                );
              })}
            </div>
          )}
        </SectionBlock>

        <SectionBlock title={groupDetail ? `${groupDetail.group.name} (${groupDetail.group.groupCode})` : 'Group Channel'}>
          {!groupDetail ? (
            <EmptyState message="Select a class group" detail="Choose an official group to view announcements or participate in discussion." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingBottom: '10px', borderBottom: '1px solid var(--border-grid, #D9D8D2)' }}>
                <StatusBadge status={`${groupDetail.group.memberCount} members`} tone="neutral" />
                <StatusBadge status={groupDetail.group.announcementOnly ? 'Teacher Broadcast Only' : 'Open Academic Chat'} tone={groupDetail.group.announcementOnly ? 'warning' : 'success'} />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '380px', overflowY: 'auto' }}>
                {groupDetail.messages.length === 0 ? (
                  <EmptyState message="No messages yet" detail="Send the first official update to this class group." />
                ) : (
                  groupDetail.messages.map((m) => (
                    <div
                      key={m.id}
                      style={{
                        padding: '10px 12px',
                        border: '1px solid var(--border-grid, #D9D8D2)',
                        borderLeft: m.isAnnouncement ? '3px solid var(--accent-academic, #B83232)' : '3px solid var(--ink-black, #171717)',
                        background: m.isAnnouncement ? 'var(--bg-paper, #F6F5F0)' : '#FFFFFF',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginBottom: '4px' }}>
                        <strong>
                          {m.senderName} ({m.senderRole}) {m.isAnnouncement ? '• OFFICIAL' : ''}
                        </strong>
                        <span style={{ opacity: 0.7 }}>{formatTime(m.createdAt)}</span>
                      </div>
                      <div style={{ fontSize: '13px', whiteSpace: 'pre-wrap' }}>{m.body}</div>
                    </div>
                  ))
                )}
              </div>

              {groupDetail.group.canPost ? (
                <form onSubmit={handleSend} style={{ display: 'flex', gap: '8px' }}>
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    value={msgBody}
                    onChange={(e) => setMsgBody(e.target.value)}
                    placeholder="Post an official group message…"
                    maxLength={2000}
                    required
                  />
                  <button type="submit" className="btn btn-primary" disabled={sending || !msgBody.trim()}>
                    {sending ? 'Posting…' : 'Post'}
                  </button>
                </form>
              ) : (
                <InlineNotice tone="info">This group is configured for teacher/HOD announcements only.</InlineNotice>
              )}
            </div>
          )}
        </SectionBlock>
      </div>

      {createOpen && (
        <DialogModal title="Create Official Class Group" onClose={() => setCreateOpen(false)}>
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <FormField label="Group Name">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., BCA Sem 1 Official" required />
            </FormField>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <FormField label="Class / Batch Label">
                <input className="input" value={classLabel} onChange={(e) => setClassLabel(e.target.value)} placeholder="BCA-SEM1" />
              </FormField>
              <FormField label="Department">
                <select className="input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required>
                  {meta.departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
                  ))}
                </select>
              </FormField>
            </div>
            <FormField label="Description">
              <textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Official class updates, notes, and schedules" />
            </FormField>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
              <input type="checkbox" checked={announcementOnly} onChange={(e) => setAnnouncementOnly(e.target.checked)} />
              Announcement-only mode (only teachers, HOD &amp; Dean can post)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
              <input type="checkbox" checked={autoInclude} onChange={(e) => setAutoInclude(e.target.checked)} />
              Auto-include active students &amp; faculty from this department
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={creating}>{creating ? 'Creating…' : 'Create Group'}</button>
            </div>
          </form>
        </DialogModal>
      )}
    </>
  );
}

/**
 * Purpose: Render HOD-Approved Official Notices / Datesheets / High-Priority Alerts (with acknowledgement tracking and external SMS/WhatsApp queue badge).
 * Inputs: Meta, CSRF token, broadcasts list, groups list, fetch helper, and refresh callbacks.
 * Outputs: Notice board view with approval controls and submission modal.
 * Side Effects: Calls /api/comm/broadcasts endpoints on create/review/acknowledge.
 */
export function HodBroadcastsView({
  meta,
  csrf,
  broadcasts,
  groups,
  apiFetch,
  onRefresh,
  onError,
  onNotice,
}: {
  meta: CommMetaResponse;
  csrf: string;
  broadcasts: CommBroadcastItem[];
  groups: CommGroupSummary[];
  apiFetch: <T>(path: string, token: string, init?: RequestInit) => Promise<T>;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<BroadcastCategory>('DATESHEET');
  const [priority, setPriority] = useState<'NORMAL' | 'HIGH' | 'URGENT'>('HIGH');
  const [departmentId, setDepartmentId] = useState(
    meta.actor.hodDepartmentIds[0] ?? meta.actor.facultyDepartmentIds[0] ?? meta.departments[0]?.id ?? '',
  );
  const [targetAudience, setTargetAudience] = useState<'ALL_DEPT' | 'STUDENTS' | 'FACULTY' | 'GROUP'>('STUDENTS');
  const [targetGroupId, setTargetGroupId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canDraft = !meta.actor.studentPrincipalRequestOnly;

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    onError('');
    try {
      const res = await apiFetch<{ broadcastCode: string; status: string }>('/comm/broadcasts', csrf, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          body: body.trim(),
          category,
          priority,
          departmentId,
          targetAudience,
          targetGroupId: targetAudience === 'GROUP' && targetGroupId ? targetGroupId : null,
        }),
      });
      setCreateOpen(false);
      setTitle('');
      setBody('');
      onNotice(
        res.status === 'APPROVED'
          ? `Official notice ${res.broadcastCode} published live to recipients.`
          : `Notice ${res.broadcastCode} submitted for HOD approval before broadcasting.`,
      );
      await onRefresh();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to submit notice.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (id: string, status: 'APPROVED' | 'REJECTED') => {
    onError('');
    try {
      await apiFetch(`/comm/broadcasts/${id}/review`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ status, reviewNote: status === 'APPROVED' ? 'Approved for official broadcast.' : 'Rejected by reviewer.' }),
      });
      onNotice(`Notice marked ${status}.`);
      await onRefresh();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to review notice.');
    }
  };

  const handleAck = async (id: string) => {
    onError('');
    try {
      await apiFetch(`/comm/broadcasts/${id}/ack`, csrf, { method: 'POST' });
      onNotice('Acknowledgement recorded.');
      await onRefresh();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to acknowledge notice.');
    }
  };

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '12px', flexWrap: 'wrap' }}>
        <InlineNotice tone="info">
          Students only receive official notices, datesheets, low-attendance warnings, and fine alerts after HOD approval. HIGH/URGENT alerts are also queued for official domain WhatsApp/SMS dispatch once provider credentials are configured.
        </InlineNotice>
        {canDraft && (
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            Publish / Submit Notice
          </button>
        )}
      </div>

      <SectionBlock title={`Official Notices & Datesheets (${broadcasts.length})`}>
        {broadcasts.length === 0 ? (
          <EmptyState message="No notices yet" detail="Approved datesheets, exam notices, and urgent circulars will appear here." />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {broadcasts.map((item) => (
              <article
                key={item.id}
                style={{
                  padding: '14px',
                  border: '1px solid var(--border-grid, #D9D8D2)',
                  borderLeft: item.priority === 'URGENT' ? '4px solid var(--accent-academic, #B83232)' : '3px solid var(--ink-black, #171717)',
                  background: 'var(--bg-surface, #FFFFFF)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <strong style={{ fontSize: '12px' }}>{item.broadcastCode}</strong>
                    <StatusBadge status={item.status} tone={item.status === 'APPROVED' ? 'success' : item.status === 'REJECTED' ? 'danger' : 'warning'} />
                    <StatusBadge status={item.category} tone="neutral" />
                    <StatusBadge status={item.priority} tone={item.priority === 'URGENT' ? 'danger' : item.priority === 'HIGH' ? 'warning' : 'neutral'} />
                    {item.externalDispatchStatus === 'QUEUED_PROVIDER' && (
                      <StatusBadge status="SMS/WA Queued" tone="warning" />
                    )}
                  </div>
                  <span style={{ fontSize: '11px', opacity: 0.7 }}>{formatTime(item.publishedAt ?? item.createdAt)}</span>
                </div>
                <h3 style={{ margin: '0 0 6px', fontSize: '15px' }}>{item.title}</h3>
                <p style={{ margin: '0 0 10px', fontSize: '13px', whiteSpace: 'pre-wrap' }}>{item.body}</p>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '12px', opacity: 0.8 }}>
                  <span>
                    {item.department?.code ?? 'DEPT'} • {item.targetAudience} • By {item.createdByName} ({item.createdByRole})
                    {item.reviewedByName ? ` • Approved by ${item.reviewedByName}` : ''}
                  </span>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {item.canReview && (
                      <>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleReview(item.id, 'APPROVED')}>
                          Approve &amp; Broadcast
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => void handleReview(item.id, 'REJECTED')}>
                          Reject
                        </button>
                      </>
                    )}
                    {item.status === 'APPROVED' && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={item.acknowledgedByMe}
                        onClick={() => void handleAck(item.id)}
                      >
                        {item.acknowledgedByMe ? `Read (${item.acknowledgedCount})` : `Mark as Read (${item.acknowledgedCount})`}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </SectionBlock>

      {createOpen && (
        <DialogModal title="Publish / Submit Official Notice" onClose={() => setCreateOpen(false)}>
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <FormField label="Notice Title">
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g., BCA Sem 1 Final Exam Datesheet" required />
            </FormField>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <FormField label="Category">
                <select className="input" value={category} onChange={(e) => setCategory(e.target.value as BroadcastCategory)}>
                  <option value="DATESHEET">Datesheet</option>
                  <option value="EXAM_NOTICE">Exam Notice</option>
                  <option value="LOW_ATTENDANCE">Low Attendance Alert</option>
                  <option value="FINE_ALERT">Fine Alert</option>
                  <option value="GENERAL_NOTICE">General Notice</option>
                  <option value="URGENT_CIRCULAR">Urgent Circular</option>
                </select>
              </FormField>
              <FormField label="Priority">
                <select className="input" value={priority} onChange={(e) => setPriority(e.target.value as 'NORMAL' | 'HIGH' | 'URGENT')}>
                  <option value="NORMAL">Normal (In-App)</option>
                  <option value="HIGH">High (Queues Official SMS/WA)</option>
                  <option value="URGENT">Urgent (Queues Official SMS/WA)</option>
                </select>
              </FormField>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <FormField label="Department">
                <select className="input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} required>
                  {meta.departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Target Audience">
                <select className="input" value={targetAudience} onChange={(e) => setTargetAudience(e.target.value as 'ALL_DEPT' | 'STUDENTS' | 'FACULTY' | 'GROUP')}>
                  <option value="STUDENTS">Department Students</option>
                  <option value="ALL_DEPT">All Department Members</option>
                  <option value="FACULTY">Department Faculty Only</option>
                  <option value="GROUP">Specific Class Group</option>
                </select>
              </FormField>
            </div>
            {targetAudience === 'GROUP' && (
              <FormField label="Target Class Group">
                <select className="input" value={targetGroupId} onChange={(e) => setTargetGroupId(e.target.value)} required>
                  <option value="">Select group…</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name} ({g.groupCode})</option>
                  ))}
                </select>
              </FormField>
            )}
            <FormField label="Notice Content">
              <textarea className="input" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write the official notice, datesheet summary, or alert details…" required />
            </FormField>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit Notice'}</button>
            </div>
          </form>
        </DialogModal>
      )}
    </>
  );
}
