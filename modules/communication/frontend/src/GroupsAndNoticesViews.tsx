import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  SearchSuggestInput,
  SectionBlock,
  StatusBadge,
  type SearchSuggestionItem,
} from '../../../../shared/components/src';
import type {
  BroadcastCategory,
  CommBroadcastItem,
  CommGroupDetail,
  CommGroupSummary,
  CommGroupType,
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
 * Purpose: Format ISO timestamp as short HH:MM clock string for chat bubbles.
 * Inputs: ISO timestamp string.
 * Outputs: Localized HH:MM string.
 * Side Effects: None.
 */
function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Purpose: Return a readable WhatsApp-style day divider label for a timestamp.
 * Inputs: ISO timestamp string.
 * Outputs: 'Today', 'Yesterday', or formatted date string.
 * Side Effects: None.
 */
function formatDayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const todayKey = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === todayKey) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Purpose: Generate 2-letter uppercase monogram initials for group avatars.
 * Inputs: Group name string.
 * Outputs: 1-2 uppercase characters.
 * Side Effects: None.
 */
function groupInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'GR';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/**
 * Purpose: Render crisp double-tick monochrome SVG icon for sent chat messages.
 * Inputs: None.
 * Outputs: Inline SVG element.
 * Side Effects: None.
 */
function DoubleTickIcon() {
  return (
    <svg width="13" height="10" viewBox="0 0 16 11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 5.5l3.2 3.2L10.5 2" />
      <path d="M5.5 5.5l3.2 3.2L15 2" />
    </svg>
  );
}

/**
 * Purpose: Render crisp monochrome paper-plane send icon.
 * Inputs: None.
 * Outputs: Inline SVG element.
 * Side Effects: None.
 */
function SendIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M22 2L11 13" />
      <path d="M22 2l-7 20-4-9-9-4 20-7z" />
    </svg>
  );
}

/**
 * Purpose: Render the WhatsApp-like live Group Chat workspace supporting both Student Chit-Chat and Official Faculty-Only Group Chat.
 * Inputs: Meta, CSRF token, mode (STUDENT_CHAT or FACULTY_OFFICIAL), groups list, selected group detail, fetch helper, and callbacks.
 * Outputs: Two-column Swiss Academic live chat shell with bubbles, avatars, day dividers, Enter-to-send composer, and creation modal.
 * Side Effects: Calls /api/comm/groups endpoints on create/select/send.
 */
export function ClassGroupsView({
  mode,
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
  mode: CommGroupType;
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
  const isOfficialFaculty = mode === 'FACULTY_OFFICIAL';

  const [search, setSearch] = useState('');
  const [membersOpen, setMembersOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [classLabel, setClassLabel] = useState('');
  const [description, setDescription] = useState('');
  const [departmentId, setDepartmentId] = useState(
    meta.actor.hodDepartmentIds[0] ?? meta.actor.facultyDepartmentIds[0] ?? meta.departments[0]?.id ?? '',
  );
  const [announcementOnly, setAnnouncementOnly] = useState(false);
  const [autoInclude, setAutoInclude] = useState(true);
  const [creating, setCreating] = useState(false);

  const [msgBody, setMsgBody] = useState('');
  const [markOfficial, setMarkOfficial] = useState(false);
  const [sending, setSending] = useState(false);
  const [joinNote, setJoinNote] = useState('');
  const [requestingJoin, setRequestingJoin] = useState(false);
  const [reviewingUserId, setReviewingUserId] = useState<string | null>(null);
  const [withdrawingMsgId, setWithdrawingMsgId] = useState<string | null>(null);

  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const groupSuggestions: SearchSuggestionItem[] = useMemo(
    () =>
      groups
        .filter((g) => (g.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT') === mode)
        .map((g) => ({
          id: g.id,
          label: g.name,
          code: g.groupCode,
          meta: `${g.department?.code ?? 'DEPT'} • ${g.memberCount} members`,
          searchValue: g.name,
        })),
    [groups, mode],
  );

  const visibleGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    return groups.filter((g) => {
      const grpType: CommGroupType = g.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT';
      if (grpType !== mode) return false;
      if (tokens.length === 0) return true;
      const haystack = `${g.name} ${g.groupCode} ${g.classLabel} ${g.department?.code ?? ''}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [groups, mode, search]);

  const selectedSummary = useMemo(
    () => visibleGroups.find((g) => g.id === selectedGroupId) ?? null,
    [visibleGroups, selectedGroupId],
  );

  const activeDetail =
    selectedSummary?.isMember !== false &&
    groupDetail &&
    (groupDetail.group.groupType === 'FACULTY_OFFICIAL' ? 'FACULTY_OFFICIAL' : 'STUDENT_CHAT') === mode
      ? groupDetail
      : null;

  /**
   * Purpose: Submit a request to join a department faculty group for HOD approval.
   * Inputs: Target groupId string.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /comm/groups/:id/join-request and refreshes the group list.
   */
  const handleRequestJoin = async (groupId: string) => {
    setRequestingJoin(true);
    onError('');
    try {
      const res = await apiFetch<{ status: string }>(`/comm/groups/${groupId}/join-request`, csrf, {
        method: 'POST',
        body: JSON.stringify({ note: joinNote.trim() }),
      });
      setJoinNote('');
      onNotice(
        res.status === 'ALREADY_MEMBER'
          ? 'You are already a member of this group.'
          : 'Join request sent to HOD for approval.',
      );
      await onRefreshGroups();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to send join request.');
    } finally {
      setRequestingJoin(false);
    }
  };

  /**
   * Purpose: Approve or reject a pending group join request as HOD/Group Admin.
   * Inputs: groupId, targetUserId, and decision ('APPROVE' | 'REJECT').
   * Outputs: Promise<void>.
   * Side Effects: Calls PATCH /comm/groups/:id/join-requests/:userId and refreshes group list & detail.
   */
  const handleReviewJoinRequest = async (groupId: string, userId: string, decision: 'APPROVE' | 'REJECT') => {
    setReviewingUserId(userId);
    onError('');
    try {
      await apiFetch(`/comm/groups/${groupId}/join-requests/${userId}`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      });
      onNotice(decision === 'APPROVE' ? 'Join request approved — member added.' : 'Join request rejected.');
      await onRefreshGroups();
      await onSelectGroup(groupId);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to review join request.');
    } finally {
      setReviewingUserId(null);
    }
  };

  const memberSuggestions: SearchSuggestionItem[] = useMemo(
    () =>
      (activeDetail?.group.members ?? []).map((m) => ({
        id: m.id,
        label: m.displayName,
        code: m.loginId,
        meta: `${m.roles.join(', ')}${m.departmentCodes.length ? ` • ${m.departmentCodes.join(', ')}` : ''}`,
        searchValue: m.loginId,
      })),
    [activeDetail?.group.members],
  );

  const filteredMembers = useMemo(() => {
    const list = activeDetail?.group.members ?? [];
    const q = memberSearch.trim().toLowerCase();
    if (!q) return list;
    const tokens = q.split(/\s+/).filter(Boolean);
    return list.filter((m) => {
      const haystack = `${m.displayName} ${m.loginId} ${m.roles.join(' ')} ${m.departmentCodes.join(' ')}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [activeDetail?.group.members, memberSearch]);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeDetail?.messages.length, activeDetail?.group.id]);

  const canCreate = !meta.actor.studentPrincipalRequestOnly;

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    onError('');
    try {
      const created = await apiFetch<{ id: string; groupCode: string }>('/comm/groups', csrf, {
        method: 'POST',
        body: JSON.stringify({
          groupType: mode,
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
      setAnnouncementOnly(false);
      onNotice(
        isOfficialFaculty
          ? `Official faculty group ${created.groupCode} created.`
          : `Student chat group ${created.groupCode} created.`,
      );
      await onRefreshGroups();
      await onSelectGroup(created.id);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to create group.');
    } finally {
      setCreating(false);
    }
  };

  const submitMessage = async () => {
    if (!activeDetail || !msgBody.trim() || sending) return;
    setSending(true);
    onError('');
    try {
      await apiFetch(`/comm/groups/${activeDetail.group.id}/messages`, csrf, {
        method: 'POST',
        body: JSON.stringify({
          body: msgBody.trim(),
          isAnnouncement: activeDetail.group.isGroupAdmin && (markOfficial || activeDetail.group.announcementOnly),
        }),
      });
      setMsgBody('');
      setMarkOfficial(false);
      await onSelectGroup(activeDetail.group.id);
      await onRefreshGroups();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (event: FormEvent) => {
    event.preventDefault();
    await submitMessage();
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitMessage();
    }
  };

  /**
   * Purpose: Withdraw a group message while preserving conversation order ("Message withdrawn by sender").
   * Inputs: Target messageId string.
   * Outputs: Promise<void>.
   * Side Effects: Calls DELETE /comm/groups/:id/messages/:messageId and refreshes the active group thread.
   */
  const handleWithdrawMessage = async (messageId: string) => {
    if (!activeDetail || withdrawingMsgId) return;
    setWithdrawingMsgId(messageId);
    onError('');
    try {
      await apiFetch(`/comm/groups/${activeDetail.group.id}/messages/${messageId}`, csrf, { method: 'DELETE' });
      onNotice('Message withdrawn.');
      await onSelectGroup(activeDetail.group.id);
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to withdraw message.');
    } finally {
      setWithdrawingMsgId(null);
    }
  };

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '12px', flexWrap: 'wrap' }}>
        <InlineNotice tone="info">
          {isOfficialFaculty
            ? 'Official Staff-Only Group Chat: strictly reserved for Faculty, HOD, Dean, Principal, and institutional staff. Students cannot view or join these groups.'
            : 'Student Group Chit-Chat: real-time WhatsApp-style group messaging for classmates and teachers with zero phone-number exposure.'}
        </InlineNotice>
        {canCreate && (
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            {isOfficialFaculty ? 'New Faculty Group' : 'New Student Group'}
          </button>
        )}
      </div>

      <div className="comm-chat-shell">
        <aside className="comm-chat-sidebar">
          <div className="comm-chat-sidebar-head">
            <div className="comm-chat-sidebar-row">
              <span className="comm-chat-sidebar-title">
                {isOfficialFaculty ? 'Faculty Chats' : 'Student Groups'} ({visibleGroups.length})
              </span>
              <StatusBadge
                status={isOfficialFaculty ? 'Staff Only' : 'Live Chat'}
                tone={isOfficialFaculty ? 'neutral' : 'success'}
              />
            </div>
            <SearchSuggestInput
              value={search}
              onChange={setSearch}
              suggestions={groupSuggestions}
              onSelect={(item) => void onSelectGroup(item.id)}
              placeholder={isOfficialFaculty ? 'Search faculty name or code…' : 'Search class group or code…'}
              ariaLabel="Search groups"
              showOnFocusEmpty={false}
            />
          </div>

          <div className="comm-chat-list">
            {visibleGroups.length === 0 ? (
              <div style={{ padding: '20px 14px' }}>
                <EmptyState
                  message={isOfficialFaculty ? 'No faculty groups yet' : 'No student groups yet'}
                  detail={
                    isOfficialFaculty
                      ? 'Create an official staff-only group for quick department coordination.'
                      : 'Class and batch chit-chat groups for your department will appear here.'
                  }
                />
              </div>
            ) : (
              visibleGroups.map((grp) => {
                const selected = grp.id === selectedGroupId;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => void onSelectGroup(grp.id)}
                    className={`comm-chat-item${selected ? ' is-selected' : ''}${isOfficialFaculty ? ' is-official' : ''}`}
                  >
                    <span className={`comm-avatar${isOfficialFaculty ? ' is-official' : ' is-accent'}`}>
                      {groupInitials(grp.name)}
                    </span>
                    <div className="comm-chat-item-body">
                      <div className="comm-chat-item-top">
                        <span className="comm-chat-item-name">{grp.name}</span>
                        <span className="comm-chat-item-time">{formatClock(grp.lastMessageAt)}</span>
                      </div>
                      <div className="comm-chat-item-preview">{grp.lastMessagePreview || 'No messages yet.'}</div>
                      <div className="comm-chat-item-meta">
                        <span>{grp.department?.code ?? 'DEPT'}</span>
                        <span>•</span>
                        <span>{grp.memberCount} members</span>
                        {grp.isMember === false && (
                          <>
                            <span>•</span>
                            <span style={{ color: '#B83232', fontWeight: 600 }}>
                              {grp.joinRequestStatus === 'PENDING' ? 'Pending HOD' : 'Request to join'}
                            </span>
                          </>
                        )}
                        {grp.isGroupAdmin && (grp.pendingJoinRequestCount ?? 0) > 0 && (
                          <>
                            <span>•</span>
                            <span style={{ color: '#B83232', fontWeight: 600 }}>
                              {grp.pendingJoinRequestCount} join req
                            </span>
                          </>
                        )}
                        {grp.announcementOnly && (
                          <>
                            <span>•</span>
                            <span>Broadcast</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className="comm-chat-pane">
          {selectedSummary && selectedSummary.isMember === false ? (
            <div className="comm-chat-empty" style={{ padding: '24px' }}>
              <div style={{ maxWidth: '420px', width: '100%', background: '#FFFFFF', border: '1px solid var(--border-grid, #D9D8D2)', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <strong style={{ fontSize: '16px' }}>{selectedSummary.name}</strong>
                  <StatusBadge
                    status={selectedSummary.joinRequestStatus === 'PENDING' ? 'Pending HOD' : 'Not joined'}
                    tone={selectedSummary.joinRequestStatus === 'PENDING' ? 'warning' : 'neutral'}
                  />
                </div>
                <div style={{ fontSize: '12px', color: '#52514B' }}>
                  {selectedSummary.department?.code ?? 'DEPT'} • {selectedSummary.memberCount} members • {selectedSummary.groupCode}
                </div>
                {selectedSummary.description && (
                  <p style={{ margin: 0, fontSize: '13px', color: '#171717' }}>{selectedSummary.description}</p>
                )}
                {selectedSummary.joinRequestStatus === 'PENDING' ? (
                  <InlineNotice tone="info">
                    Your join request has been sent to the department HOD. You will get access as soon as it is approved.
                  </InlineNotice>
                ) : (
                  <>
                    <FormField label="Short note for HOD (optional)">
                      <input
                        className="input"
                        value={joinNote}
                        onChange={(e) => setJoinNote(e.target.value)}
                        placeholder="e.g., Joined as BCA subject teacher"
                        maxLength={240}
                      />
                    </FormField>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={requestingJoin}
                      onClick={() => void handleRequestJoin(selectedSummary.id)}
                    >
                      {requestingJoin ? 'Sending request…' : 'Request to join this group'}
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : !activeDetail ? (
            <div className="comm-chat-empty">
              <EmptyState
                message={isOfficialFaculty ? 'Select a faculty group' : 'Select a student chat group'}
                detail="Pick a group on the left to start live real-time conversation."
              />
            </div>
          ) : (
            <>
              <header className="comm-chat-header">
                <div className="comm-chat-header-left">
                  <span className={`comm-avatar${isOfficialFaculty ? ' is-official' : ' is-accent'}`}>
                    {groupInitials(activeDetail.group.name)}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="comm-chat-header-title">{activeDetail.group.name}</div>
                    <div className="comm-chat-header-sub">
                      {activeDetail.group.department?.code ?? 'DEPT'}
                      {activeDetail.group.classLabel ? ` • ${activeDetail.group.classLabel}` : ''} •{' '}
                      {activeDetail.group.memberCount} members • {activeDetail.group.groupCode}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setMemberSearch('');
                      setMembersOpen(true);
                    }}
                  >
                    Members ({activeDetail.group.members?.length ?? activeDetail.group.memberCount})
                    {(selectedSummary?.pendingJoinRequestCount ?? 0) > 0
                      ? ` • ${selectedSummary?.pendingJoinRequestCount} req`
                      : ''}
                  </button>
                  <StatusBadge
                    status={isOfficialFaculty ? 'OFFICIAL STAFF' : 'STUDENT CHAT'}
                    tone={isOfficialFaculty ? 'neutral' : 'success'}
                  />
                  {activeDetail.group.announcementOnly && <StatusBadge status="Announcement Only" tone="warning" />}
                </div>
              </header>

              <div className="comm-chat-stream">
                {activeDetail.messages.length === 0 ? (
                  <div className="comm-chat-empty">
                    <EmptyState
                      message="Start the conversation"
                      detail={
                        isOfficialFaculty
                          ? 'Post the first official update in this staff group.'
                          : 'Say hello to your class group — messages arrive live!'
                      }
                    />
                  </div>
                ) : (
                  activeDetail.messages.map((m, index) => {
                    const isMine = m.senderId === meta.actor.id;
                    const dayLabel = formatDayLabel(m.createdAt);
                    const prevDayLabel = index > 0 ? formatDayLabel(activeDetail.messages[index - 1].createdAt) : '';
                    const showDay = dayLabel && dayLabel !== prevDayLabel;
                    return (
                      <div key={m.id}>
                        {showDay && (
                          <div className="comm-chat-day-divider">
                            <span>{dayLabel}</span>
                          </div>
                        )}
                        <div className={`comm-bubble-row ${isMine ? 'is-mine' : 'is-theirs'}`}>
                          <div
                            className={`comm-bubble ${isMine ? 'is-mine' : 'is-theirs'}${!isOfficialFaculty && isMine ? ' is-student-mode' : ''}${m.isAnnouncement ? ' is-official-note' : ''}`}
                          >
                            {!isMine && (
                              <div className="comm-bubble-sender">
                                <span>{m.senderName}</span>
                                <span className="role-tag">{m.senderRole}</span>
                                {m.isAnnouncement && <span className="comm-bubble-official-tag">Official</span>}
                              </div>
                            )}
                            {isMine && m.isAnnouncement && (
                              <div style={{ marginBottom: '3px' }}>
                                <span className="comm-bubble-official-tag">Official</span>
                              </div>
                            )}
                            <div
                              className="comm-bubble-text"
                              style={m.isWithdrawn ? { fontStyle: 'italic', opacity: 0.7 } : undefined}
                            >
                              {m.body}
                            </div>
                            <div className="comm-bubble-meta">
                              <span>{formatClock(m.createdAt)}</span>
                              {!m.isWithdrawn && (isMine || activeDetail.group.isGroupAdmin) && (
                                <button
                                  type="button"
                                  disabled={withdrawingMsgId === m.id}
                                  onClick={() => void handleWithdrawMessage(m.id)}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'inherit',
                                    opacity: 0.72,
                                    fontSize: '10px',
                                    textDecoration: 'underline',
                                    cursor: 'pointer',
                                    padding: '0 4px',
                                  }}
                                >
                                  {withdrawingMsgId === m.id ? 'Removing…' : 'Withdraw'}
                                </button>
                              )}
                              {isMine && <DoubleTickIcon />}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={streamEndRef} />
              </div>

              {activeDetail.group.canPost ? (
                <form onSubmit={handleSend} className="comm-chat-composer">
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {activeDetail.group.isGroupAdmin && !activeDetail.group.announcementOnly && (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: '#52514B' }}>
                        <input
                          type="checkbox"
                          checked={markOfficial}
                          onChange={(e) => setMarkOfficial(e.target.checked)}
                        />
                        Mark as Official message
                      </label>
                    )}
                    <textarea
                      className="comm-chat-textarea"
                      rows={1}
                      value={msgBody}
                      onChange={(e) => setMsgBody(e.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      placeholder={
                        isOfficialFaculty
                          ? 'Type an official staff message… (Enter to send)'
                          : 'Type a message… (Enter to send, Shift+Enter for newline)'
                      }
                      maxLength={2000}
                    />
                  </div>
                  <button
                    type="submit"
                    className={`comm-chat-send-btn${isOfficialFaculty ? '' : ' is-accent'}`}
                    disabled={sending || !msgBody.trim()}
                    aria-label="Send message"
                    title="Send message"
                  >
                    <SendIcon />
                  </button>
                </form>
              ) : (
                <div style={{ padding: '10px 14px', borderTop: '1px solid var(--border-grid, #D9D8D2)', background: '#FFFFFF' }}>
                  <InlineNotice tone="info">This group is configured for teacher/HOD announcements only.</InlineNotice>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {membersOpen && activeDetail && (
        <DialogModal
          title={`${activeDetail.group.name} — Members (${activeDetail.group.members?.length ?? activeDetail.group.memberCount})`}
          onClose={() => setMembersOpen(false)}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {activeDetail.group.isGroupAdmin && (selectedSummary?.joinRequests?.length ?? 0) > 0 && (
              <div style={{ border: '1px solid #B83232', background: '#FDF8F8', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <strong style={{ fontSize: '12px', color: '#B83232', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Pending Join Requests ({selectedSummary?.joinRequests?.length ?? 0})
                </strong>
                {(selectedSummary?.joinRequests ?? []).map((req) => (
                  <div key={req.userId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', borderTop: '1px solid #EBD7D7', paddingTop: '8px' }}>
                    <div style={{ fontSize: '12px' }}>
                      <strong>{req.displayName}</strong> <span style={{ color: '#52514B' }}>({req.loginId} • {req.role})</span>
                      {req.note && <div style={{ color: '#52514B', marginTop: '2px' }}>{req.note}</div>}
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={reviewingUserId === req.userId}
                        onClick={() => void handleReviewJoinRequest(activeDetail.group.id, req.userId, 'APPROVE')}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={reviewingUserId === req.userId}
                        onClick={() => void handleReviewJoinRequest(activeDetail.group.id, req.userId, 'REJECT')}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <SearchSuggestInput
              value={memberSearch}
              onChange={setMemberSearch}
              suggestions={memberSuggestions}
              placeholder="Search member by first/last name or unique ID…"
              ariaLabel="Search group members"
            />
            <div style={{ maxHeight: '360px', overflowY: 'auto', border: '1px solid var(--border-grid, #D9D8D2)' }}>
              {filteredMembers.length === 0 ? (
                <div style={{ padding: '16px' }}>
                  <EmptyState message="No matching members" detail="Try a different first/last name or login ID." />
                </div>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Unique ID</th>
                      <th>Role</th>
                      <th>Dept</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMembers.map((member) => (
                      <tr key={member.id}>
                        <td>
                          <strong>{member.displayName}</strong>
                          {member.isGroupAdmin && (
                            <span style={{ marginLeft: '6px' }}>
                              <StatusBadge status="Admin" tone="warning" />
                            </span>
                          )}
                        </td>
                        <td>{member.loginId}</td>
                        <td>{member.roles.join(', ')}</td>
                        <td>{member.departmentCodes.join(', ') || 'Institutional'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setMembersOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </DialogModal>
      )}

      {createOpen && (
        <DialogModal
          title={isOfficialFaculty ? 'Create Official Faculty Group' : 'Create Student Chit-Chat Group'}
          onClose={() => setCreateOpen(false)}
        >
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <FormField label="Group Name">
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isOfficialFaculty ? 'e.g., CS Faculty Official' : 'e.g., BCA Sem 1 Hangout'}
                required
              />
            </FormField>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <FormField label={isOfficialFaculty ? 'Team / Committee Label' : 'Class / Batch Label'}>
                <input
                  className="input"
                  value={classLabel}
                  onChange={(e) => setClassLabel(e.target.value)}
                  placeholder={isOfficialFaculty ? 'FACULTY-CS' : 'BCA-SEM1'}
                />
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
              <textarea
                className="input"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  isOfficialFaculty
                    ? 'Official department coordination for faculty & HOD'
                    : 'Friendly class discussion, notes, doubts, and updates'
                }
              />
            </FormField>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
              <input type="checkbox" checked={announcementOnly} onChange={(e) => setAnnouncementOnly(e.target.checked)} />
              Announcement-only mode (unchecked = open group chit-chat for all members)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
              <input type="checkbox" checked={autoInclude} onChange={(e) => setAutoInclude(e.target.checked)} />
              {isOfficialFaculty
                ? 'Auto-include active faculty, class mentors, HOD & Dean of this department'
                : 'Auto-include active students & faculty from this department'}
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                {creating ? 'Creating…' : 'Create Group'}
              </button>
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
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [confirmRecallId, setConfirmRecallId] = useState<string | null>(null);
  const [recallingId, setRecallingId] = useState<string | null>(null);

  /**
   * Purpose: Withdraw/recall a published notice after inline 2-tap confirmation.
   * Inputs: Target broadcast id.
   * Outputs: Promise<void>.
   * Side Effects: Calls POST /comm/broadcasts/:id/recall and refreshes the notice feed.
   */
  const handleRecall = async (id: string) => {
    setRecallingId(id);
    onError('');
    try {
      await apiFetch(`/comm/broadcasts/${id}/recall`, csrf, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Withdrawn by sender' }),
      });
      setConfirmRecallId(null);
      onNotice('Notice withdrawn from Student & Parent feeds.');
      await onRefresh();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : 'Unable to withdraw notice.');
    } finally {
      setRecallingId(null);
    }
  };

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
    if (reviewingId) return;
    setReviewingId(id);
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
    } finally {
      setReviewingId(null);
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
                    <strong style={{ fontSize: '12px' }}>{item.refNumber || item.broadcastCode}</strong>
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
                {Array.isArray(item.attachments) && item.attachments.length > 0 && (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
                    {item.attachments.map((att) => (
                      <a
                        key={att.fileId}
                        href={`/api/comm/notices/attachments/${att.fileId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-sm"
                      >
                        View {att.kind}: {att.filename}
                      </a>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '12px', opacity: 0.8 }}>
                  <span>
                    {item.department?.code ?? 'DEPT'} • {item.targetAudience} • By {item.createdByName} ({item.createdByRole})
                    {item.reviewedByName ? ` • Approved by ${item.reviewedByName}` : ''}
                  </span>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {item.canReview && (
                      <>
                        <button type="button" className="btn btn-primary btn-sm" disabled={reviewingId === item.id} onClick={() => void handleReview(item.id, 'APPROVED')}>
                          {reviewingId === item.id ? 'Processing…' : 'Approve & Broadcast'}
                        </button>
                        <button type="button" className="btn btn-sm" disabled={reviewingId === item.id} onClick={() => void handleReview(item.id, 'REJECTED')}>
                          Reject
                        </button>
                      </>
                    )}
                    {item.canRecall && item.status === 'APPROVED' && (
                      confirmRecallId === item.id ? (
                        <>
                          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent-red)' }}>Withdraw notice?</span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ background: 'var(--accent-red)', color: '#fff', borderColor: 'var(--accent-red)' }}
                            disabled={recallingId === item.id}
                            onClick={() => void handleRecall(item.id)}
                          >
                            {recallingId === item.id ? 'Withdrawing…' : 'Confirm'}
                          </button>
                          <button type="button" className="btn btn-sm" disabled={recallingId === item.id} onClick={() => setConfirmRecallId(null)}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ color: 'var(--accent-red)', borderColor: 'rgba(178, 58, 58, 0.35)' }}
                          onClick={() => setConfirmRecallId(item.id)}
                        >
                          Withdraw / Recall
                        </button>
                      )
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
