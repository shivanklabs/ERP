import { useMemo, useState, type FormEvent } from 'react';
import {
  EmptyState,
  FilterToolbar,
  InlineNotice,
  SearchSuggestInput,
  StatusBadge,
  type SearchSuggestionItem,
} from '../../../../shared/components/src';
import type {
  CommMetaResponse,
  CommStatus,
  CommTargetCell,
  CommThreadDetail,
  CommThreadListItem,
} from './types';

type MailFolder = 'inbox' | 'sent' | 'urgent' | 'resolved';

const TARGET_LABELS: Record<CommTargetCell, string> = {
  NONE: 'Direct Department Member',
  HOD: 'Department HOD',
  DEAN: 'Dean Office',
  PRINCIPAL: 'Principal Office',
  IT_CELL: 'IT Cell',
  EXAM_CELL: 'Exam Cell',
  FINANCE_CELL: 'Finance Cell',
  LIBRARY: 'Department Librarian',
};

/**
 * Purpose: Map communication workflow status to Swiss Academic StatusBadge tone.
 * Inputs: CommStatus literal.
 * Outputs: StatusBadge tone literal.
 * Side Effects: None.
 */
function statusTone(status: CommStatus): 'neutral' | 'success' | 'warning' | 'danger' {
  if (status === 'APPROVED' || status === 'RESOLVED') return 'success';
  if (status === 'REJECTED') return 'danger';
  if (status === 'OPEN' || status === 'IN_REVIEW') return 'warning';
  return 'neutral';
}

/**
 * Purpose: Format ISO timestamps concisely for email rows and message headers.
 * Inputs: ISO timestamp string.
 * Outputs: Localized date-time string.
 * Side Effects: None.
 */
function formatStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Purpose: Generate 2-letter uppercase initials for formal email sender avatars.
 * Inputs: Display name string.
 * Outputs: 1-2 uppercase characters.
 * Side Effects: None.
 */
function senderInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ER';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

/**
 * Purpose: Render the formal Email-style communication desk for both Faculty Official Mail and Student High-Authority Mail.
 * Inputs: Meta, threads, selected thread detail, filter/reply/status states, and callbacks.
 * Outputs: Three-pane email client (folders rail, mail list, reading pane with formal reply box).
 * Side Effects: Invokes parent handlers for thread selection, reply submission, status updates, and compose modal.
 */
export function EmailDeskView({
  meta,
  isStudentMode,
  threads,
  selectedId,
  detail,
  searchFilter,
  statusFilter,
  replyText,
  sendingReply,
  statusDraft,
  statusNote,
  updatingStatus,
  onSearchChange,
  onStatusFilterChange,
  onSelectThread,
  onReplyTextChange,
  onSendReply,
  onStatusDraftChange,
  onStatusNoteChange,
  onUpdateStatus,
  onOpenCompose,
}: {
  meta: CommMetaResponse;
  isStudentMode: boolean;
  threads: CommThreadListItem[];
  selectedId: string | null;
  detail: CommThreadDetail | null;
  searchFilter: string;
  statusFilter: string;
  replyText: string;
  sendingReply: boolean;
  statusDraft: CommStatus;
  statusNote: string;
  updatingStatus: boolean;
  onSearchChange: (val: string) => void;
  onStatusFilterChange: (val: string) => void;
  onSelectThread: (id: string) => Promise<void>;
  onReplyTextChange: (val: string) => void;
  onSendReply: (event: FormEvent) => Promise<void>;
  onStatusDraftChange: (val: CommStatus) => void;
  onStatusNoteChange: (val: string) => void;
  onUpdateStatus: (event: FormEvent) => Promise<void>;
  onOpenCompose: () => void;
}) {
  const [folder, setFolder] = useState<MailFolder>('inbox');

  const counts = useMemo(() => {
    const actorId = meta.actor.id;
    return {
      inbox: threads.length,
      sent: threads.filter((t) => t.createdById === actorId).length,
      urgent: threads.filter((t) => t.priority === 'HIGH' || t.priority === 'URGENT').length,
      resolved: threads.filter((t) => t.status === 'RESOLVED' || t.status === 'APPROVED' || t.status === 'CLOSED').length,
    };
  }, [threads, meta.actor.id]);

  const filteredThreads = useMemo(() => {
    const actorId = meta.actor.id;
    return threads.filter((t) => {
      if (folder === 'sent') return t.createdById === actorId;
      if (folder === 'urgent') return t.priority === 'HIGH' || t.priority === 'URGENT';
      if (folder === 'resolved') return t.status === 'RESOLVED' || t.status === 'APPROVED' || t.status === 'CLOSED';
      return true;
    });
  }, [threads, folder, meta.actor.id]);

  const mailSuggestions: SearchSuggestionItem[] = useMemo(
    () =>
      threads.map((t) => ({
        id: t.id,
        label: t.subject,
        code: t.threadCode,
        meta: `${t.createdByName} (${t.createdByRole}) → ${TARGET_LABELS[t.targetCell]}`,
        searchValue: t.threadCode,
      })),
    [threads],
  );

  const folderItems: Array<{ id: MailFolder; label: string; count: number }> = [
    { id: 'inbox', label: 'All Mail', count: counts.inbox },
    { id: 'sent', label: 'Sent', count: counts.sent },
    { id: 'urgent', label: 'High Priority', count: counts.urgent },
    { id: 'resolved', label: 'Resolved', count: counts.resolved },
  ];

  return (
    <>
      <div style={{ marginBottom: '12px' }}>
        <InlineNotice tone="info">
          {isStudentMode
            ? 'Authority Mail is your formal email channel for contacting HOD, Principal, Dean, Exam Cell, Finance, Library, or IT Cell. For casual class chit-chat, use Student Group Chat.'
            : 'Official Mail keeps faculty, HOD, Dean, Principal, and cell correspondence structured like formal email with full audit history and status tracking.'}
        </InlineNotice>
      </div>

      <FilterToolbar
        left={
          <SearchSuggestInput
            value={searchFilter}
            onChange={onSearchChange}
            suggestions={mailSuggestions}
            onSelect={(item) => void onSelectThread(item.id)}
            placeholder="Search by sender name, subject, or unique ID…"
            ariaLabel="Search mail"
            showOnFocusEmpty={false}
          />
        }
        right={
          <select
            className="input"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            aria-label="Filter mail by status"
          >
            <option value="">All Statuses</option>
            <option value="OPEN">Open</option>
            <option value="IN_REVIEW">In Review</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="RESOLVED">Resolved</option>
            <option value="CLOSED">Closed</option>
          </select>
        }
      />

      <div className="comm-mail-shell">
        <aside className="comm-mail-folders">
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', marginBottom: '8px' }}
            onClick={onOpenCompose}
          >
            {isStudentMode ? 'Compose to Authority' : 'Compose Mail'}
          </button>

          {folderItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFolder(item.id)}
              className={`comm-mail-folder-btn${folder === item.id ? ' is-active' : ''}`}
            >
              <span>{item.label}</span>
              <span className="comm-mail-folder-count">{item.count}</span>
            </button>
          ))}
        </aside>

        <div className="comm-mail-list-col">
          <div className="comm-mail-list-head">
            <span>{folderItems.find((f) => f.id === folder)?.label}</span>
            <span>{filteredThreads.length}</span>
          </div>

          <div className="comm-mail-list">
            {filteredThreads.length === 0 ? (
              <div style={{ padding: '20px 14px' }}>
                <EmptyState
                  message="No emails here"
                  detail={
                    isStudentMode
                      ? 'Send a formal request or email to your HOD, Principal, or Exam Cell.'
                      : 'Compose an official email to coordinate with your department or cells.'
                  }
                />
              </div>
            ) : (
              filteredThreads.map((item) => {
                const isSelected = item.id === selectedId;
                const isMine = item.createdById === meta.actor.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void onSelectThread(item.id)}
                    className={`comm-mail-row${isSelected ? ' is-selected' : ''}`}
                  >
                    <div className="comm-mail-row-top">
                      <span className="comm-mail-row-from">
                        {isMine ? `To: ${TARGET_LABELS[item.targetCell]}` : item.createdByName}
                      </span>
                      <span className="comm-mail-row-date">{formatStamp(item.lastMessageAt)}</span>
                    </div>
                    <div className="comm-mail-row-subject">{item.subject}</div>
                    <div className="comm-mail-row-snippet">{item.lastMessagePreview || 'No message content.'}</div>
                    <div className="comm-mail-row-tags">
                      <StatusBadge status={item.status} tone={statusTone(item.status)} />
                      {item.priority !== 'NORMAL' && (
                        <StatusBadge
                          status={item.priority}
                          tone={item.priority === 'URGENT' ? 'danger' : 'warning'}
                        />
                      )}
                      <span style={{ fontSize: '10px', color: '#6B6A63', marginLeft: 'auto' }}>
                        {item.threadCode}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <section className="comm-mail-reader">
          {!detail ? (
            <div className="comm-chat-empty">
              <EmptyState
                message="Select an email to read"
                detail="Choose any thread from the list to inspect full correspondence and send a formal reply."
              />
            </div>
          ) : (
            <>
              <header className="comm-mail-reader-head">
                <h2 className="comm-mail-subject">{detail.thread.subject}</h2>
                <div className="comm-mail-meta-grid">
                  <span className="comm-mail-meta-label">From:</span>
                  <span>
                    <strong>{detail.thread.createdByName}</strong> ({detail.thread.createdByRole})
                    {detail.thread.originDepartment ? ` — ${detail.thread.originDepartment.code}` : ''}
                  </span>
                  <span className="comm-mail-meta-label">To:</span>
                  <span>
                    {TARGET_LABELS[detail.thread.targetCell]}
                    {detail.thread.targetDepartment ? ` (${detail.thread.targetDepartment.code} — ${detail.thread.targetDepartment.name})` : ''}
                  </span>
                  <span className="comm-mail-meta-label">Ref ID:</span>
                  <span>{detail.thread.threadCode}</span>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <StatusBadge status={detail.thread.status} tone={statusTone(detail.thread.status)} />
                  <StatusBadge status={detail.thread.type} tone="neutral" />
                  <StatusBadge
                    status={detail.thread.priority}
                    tone={detail.thread.priority === 'URGENT' ? 'danger' : detail.thread.priority === 'HIGH' ? 'warning' : 'neutral'}
                  />
                </div>
              </header>

              <div className="comm-mail-thread-body">
                {detail.messages.map((msg) => {
                  const isStatus = msg.kind === 'STATUS_CHANGE';
                  if (isStatus) {
                    return (
                      <div key={msg.id} className="comm-mail-card is-status">
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginBottom: '4px', color: '#52514B' }}>
                          <strong>Status Update by {msg.senderName} ({msg.senderRole})</strong>
                          <span>{formatStamp(msg.createdAt)}</span>
                        </div>
                        <div className="comm-mail-card-text">{msg.body}</div>
                      </div>
                    );
                  }
                  return (
                    <article key={msg.id} className="comm-mail-card">
                      <div className="comm-mail-card-head">
                        <div className="comm-mail-card-sender">
                          <span className="comm-avatar is-official">{senderInitials(msg.senderName)}</span>
                          <div>
                            <div style={{ fontSize: '13px', fontWeight: 700 }}>{msg.senderName}</div>
                            <div style={{ fontSize: '11px', color: '#6B6A63' }}>
                              {msg.senderRole} • {msg.senderLoginId}
                            </div>
                          </div>
                        </div>
                        <span style={{ fontSize: '11px', color: '#6B6A63' }}>{formatStamp(msg.createdAt)}</span>
                      </div>
                      <div className="comm-mail-card-text">{msg.body}</div>
                    </article>
                  );
                })}
              </div>

              <div className="comm-mail-reply-box">
                <form onSubmit={onSendReply} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <textarea
                    className="input"
                    rows={3}
                    value={replyText}
                    onChange={(e) => onReplyTextChange(e.target.value)}
                    placeholder="Write your formal reply…"
                    maxLength={2000}
                    required
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn btn-primary" disabled={sendingReply || !replyText.trim()}>
                      {sendingReply ? 'Sending Reply…' : 'Send Reply'}
                    </button>
                  </div>
                </form>

                {detail.thread.canUpdateStatus && (
                  <form
                    onSubmit={onUpdateStatus}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '160px minmax(0, 1fr) auto',
                      gap: '8px',
                      paddingTop: '10px',
                      borderTop: '1px solid var(--border-grid, #D9D8D2)',
                    }}
                  >
                    <select
                      className="input"
                      value={statusDraft}
                      onChange={(e) => onStatusDraftChange(e.target.value as CommStatus)}
                      aria-label="Update status"
                    >
                      <option value="OPEN">OPEN</option>
                      <option value="IN_REVIEW">IN_REVIEW</option>
                      <option value="APPROVED">APPROVED</option>
                      <option value="REJECTED">REJECTED</option>
                      <option value="RESOLVED">RESOLVED</option>
                      <option value="CLOSED">CLOSED</option>
                    </select>
                    <input
                      className="input"
                      value={statusNote}
                      onChange={(e) => onStatusNoteChange(e.target.value)}
                      placeholder="Optional official decision / resolution note"
                      maxLength={500}
                    />
                    <button type="submit" className="btn" disabled={updatingStatus}>
                      {updatingStatus ? 'Updating…' : 'Update Status'}
                    </button>
                  </form>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
