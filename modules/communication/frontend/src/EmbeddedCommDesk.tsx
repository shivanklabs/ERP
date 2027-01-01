import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  SearchSuggestInput,
  SectionBlock,
  StatStrip,
  StatusBadge,
  type SearchSuggestionItem,
} from '../../../../shared/components/src';
import type {
  CommBroadcastItem,
  CommCategory,
  CommGroupDetail,
  CommGroupMessageItem,
  CommGroupSummary,
  CommListResponse,
  CommMessageItem,
  CommMetaResponse,
  CommPriority,
  CommStatus,
  CommTargetCell,
  CommThreadDetail,
  CommThreadListItem,
  CommThreadType,
  CommWsIncoming,
  DirectoryContact,
  IncomingCommPing,
} from './types';
import { ClassGroupsView, HodBroadcastsView } from './GroupsAndNoticesViews';
import { SmartNoticeComposer } from './SmartNoticeComposer';
import { EmailDeskView } from './EmailDeskView';
import './communication.css';

export type EmbeddedCommMode = 'student' | 'faculty' | 'cell' | 'admin';

type EmbeddedTab = 'mail' | 'student-mail' | 'faculty-groups' | 'groups' | 'notices' | 'directory';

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

const CATEGORY_LABELS: Record<CommCategory, string> = {
  DEPT_ISSUE: 'Department Issue',
  ACADEMIC_WORK: 'Academic Work',
  IT_SUPPORT: 'IT Support',
  PRINCIPAL_REQUEST: 'Principal Request',
  INTER_DEPT_WORK: 'Inter-Dept Work',
  EXAM_CELL: 'Exam Cell',
  FINANCE_CELL: 'Finance Cell',
  LIBRARY: 'Library Desk',
};

/**
 * Purpose: Execute typed JSON requests against /api with session cookies and CSRF header.
 * Inputs: API path, CSRF token, and RequestInit options.
 * Outputs: Parsed data payload of type T.
 * Side Effects: Performs network fetch; throws clean Error on failure.
 */
async function apiFetch<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const payload = (await res.json().catch(() => ({}))) as { data?: T; error?: string };
  if (!res.ok) throw new Error(payload.error || `Request failed (${res.status})`);
  return payload.data as T;
}

/**
 * Purpose: Build the server-side thread query parameters guaranteeing strict Faculty vs Student vs Cell separation.
 * Inputs: mode, optional cellTarget, active tab, statusFilter, searchFilter.
 * Outputs: URLSearchParams query string.
 * Side Effects: None.
 */
function buildThreadParams(
  mode: EmbeddedCommMode,
  cellTarget: CommTargetCell | undefined,
  tab: EmbeddedTab,
  statusVal: string,
  searchVal: string,
): string {
  const params = new URLSearchParams();
  if (statusVal) params.set('status', statusVal);
  if (searchVal.trim()) params.set('search', searchVal.trim());

  if (mode === 'student' || tab === 'student-mail') {
    params.set('channel', 'STUDENT');
  } else if (mode === 'cell') {
    params.set('channel', 'CELL');
    if (cellTarget) params.set('targetCell', cellTarget);
  } else {
    params.set('channel', 'STAFF');
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Purpose: Render a self-contained, mode-isolated Communication Desk embeddable inside ANY ERP portal (no PortalShell wrapper).
 * Inputs: mode ('student' | 'faculty' | 'cell' | 'admin') and optional cellTarget ('LIBRARY' | 'EXAM_CELL' | 'FINANCE_CELL').
 * Outputs: Live WebSocket-backed communication workspace with strict separation between Student and Faculty channels.
 * Side Effects: Connects to /api/comm endpoints and /api/comm/ws.
 */
export function EmbeddedCommDesk({
  mode,
  cellTarget,
  title,
}: {
  mode: EmbeddedCommMode;
  cellTarget?: 'LIBRARY' | 'EXAM_CELL' | 'FINANCE_CELL';
  title?: string;
}) {
  const isStudentMode = mode === 'student';
  const defaultTab: EmbeddedTab = mode === 'student' ? 'groups' : 'mail';

  const [csrf, setCsrf] = useState('');
  const [meta, setMeta] = useState<CommMetaResponse | null>(null);
  const [activeTab, setActiveTab] = useState<EmbeddedTab>(defaultTab);
  const [threads, setThreads] = useState<CommThreadListItem[]>([]);
  const [groups, setGroups] = useState<CommGroupSummary[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [groupDetail, setGroupDetail] = useState<CommGroupDetail | null>(null);
  const [broadcasts, setBroadcasts] = useState<CommBroadcastItem[]>([]);
  const [summary, setSummary] = useState({ open: 0, inReview: 0, resolved: 0, urgent: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommThreadDetail | null>(null);
  const [directory, setDirectory] = useState<DirectoryContact[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [directorySearch, setDirectorySearch] = useState('');
  const [wsState, setWsState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [notifyPerm, setNotifyPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported',
  );

  /**
   * Purpose: Request browser/mobile notification permission for live conversation, group, ping, and notice alerts.
   * Inputs: None.
   * Outputs: Promise<void>.
   * Side Effects: Triggers native browser Notification permission prompt.
   */
  async function handleEnableAlerts(): Promise<void> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setError('Browser notifications are not supported on this device/browser.');
      return;
    }
    try {
      const perm = await window.Notification.requestPermission();
      setNotifyPerm(perm);
      if (perm === 'granted') {
        setNotice('Mobile & browser alerts enabled for live messages and notices.');
      } else if (perm === 'denied') {
        setError('Notifications are blocked in browser settings. Allow notifications to receive live alerts.');
      } else {
        setNotice('Notification prompt dismissed — tap Enable Mobile Alerts anytime to allow.');
      }
    } catch {
      setError('Could not request notification permission.');
    }
  }
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [statusDraft, setStatusDraft] = useState<CommStatus>('IN_REVIEW');
  const [statusNote, setStatusNote] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const [composeOpen, setComposeOpen] = useState(false);
  const [composeType, setComposeType] = useState<CommThreadType>('ISSUE');
  const [composeCategory, setComposeCategory] = useState<CommCategory>(
    cellTarget === 'EXAM_CELL'
      ? 'EXAM_CELL'
      : cellTarget === 'FINANCE_CELL'
        ? 'FINANCE_CELL'
        : cellTarget === 'LIBRARY'
          ? 'LIBRARY'
          : 'DEPT_ISSUE',
  );
  const [composePriority, setComposePriority] = useState<CommPriority>('NORMAL');
  const [composeTargetCell, setComposeTargetCell] = useState<CommTargetCell>(cellTarget ?? 'HOD');
  const [composeTargetDeptId, setComposeTargetDeptId] = useState('');
  const [composeRecipientIds, setComposeRecipientIds] = useState<string[]>([]);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [submittingCompose, setSubmittingCompose] = useState(false);

  const [incomingPing, setIncomingPing] = useState<IncomingCommPing | null>(null);

  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const selectedGroupIdRef = useRef<string | null>(null);
  selectedGroupIdRef.current = selectedGroupId;

  const loadThreads = useCallback(
    async (token: string, tabVal: EmbeddedTab, statusVal: string, searchVal: string) => {
      const qs = buildThreadParams(mode, cellTarget, tabVal, statusVal, searchVal);
      const res = await apiFetch<CommListResponse>(`/comm/threads${qs}`, token);
      setThreads(res.items);
      setSummary(res.summary);
    },
    [cellTarget, mode],
  );

  const loadDetail = useCallback(async (token: string, threadId: string) => {
    const res = await apiFetch<CommThreadDetail>(`/comm/threads/${threadId}`, token);
    setDetail(res);
    setStatusDraft(res.thread.status);
  }, []);

  const loadDirectory = useCallback(async (token: string) => {
    const res = await apiFetch<DirectoryContact[]>('/comm/directory', token);
    setDirectory(res);
  }, []);

  const loadGroups = useCallback(
    async (token: string) => {
      const qs = mode === 'student' ? '?groupType=STUDENT_CHAT' : mode === 'cell' ? '?groupType=FACULTY_OFFICIAL' : '';
      const res = await apiFetch<CommGroupSummary[]>(`/comm/groups${qs}`, token);
      setGroups(res);
    },
    [mode],
  );

  const loadGroupDetail = useCallback(async (token: string, groupId: string) => {
    setSelectedGroupId(groupId);
    const target = groups.find((g) => g.id === groupId);
    if (target && target.isMember === false) {
      setGroupDetail(null);
      return;
    }
    const res = await apiFetch<CommGroupDetail>(`/comm/groups/${groupId}`, token);
    setGroupDetail(res);
  }, [groups]);

  const loadBroadcasts = useCallback(async (token: string) => {
    const res = await apiFetch<CommBroadcastItem[]>('/comm/broadcasts', token);
    setBroadcasts(res);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const csrfRes = await apiFetch<{ token: string }>('/auth/csrf', '');
        if (!active) return;
        setCsrf(csrfRes.token);
        const metaRes = await apiFetch<CommMetaResponse>('/comm/meta', csrfRes.token);
        if (!active) return;
        setMeta(metaRes);
        setComposeTargetCell(cellTarget ?? metaRes.actor.allowedTargets[0] ?? 'HOD');
        const defaultDept =
          metaRes.actor.studentDepartmentIds[0] ??
          metaRes.actor.facultyDepartmentIds[0] ??
          metaRes.actor.hodDepartmentIds[0] ??
          metaRes.actor.deanDepartmentIds[0] ??
          metaRes.departments[0]?.id ??
          '';
        setComposeTargetDeptId(defaultDept);
        await Promise.all([
          loadThreads(csrfRes.token, defaultTab, '', ''),
          loadDirectory(csrfRes.token),
          loadGroups(csrfRes.token),
          loadBroadcasts(csrfRes.token),
        ]);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to load Communication Desk.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [cellTarget, defaultTab, loadBroadcasts, loadDirectory, loadGroups, loadThreads]);

  useEffect(() => {
    if (!csrf) return;
    const handle = window.setTimeout(() => {
      void loadThreads(csrf, activeTab, statusFilter, searchFilter).catch(() => undefined);
    }, 180);
    return () => window.clearTimeout(handle);
  }, [activeTab, csrf, statusFilter, searchFilter, loadThreads]);

  useEffect(() => {
    if (!csrf || !meta) return;
    let closedByUnmount = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let retryDelay = 1500;

    const connect = () => {
      if (closedByUnmount) return;
      setWsState('connecting');
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${protocol}://${window.location.host}/api/comm/ws`);
      ws.onopen = () => {
        retryDelay = 1500;
        setWsState('live');
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }));
        }, 20_000);
      };
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as CommWsIncoming;
          if (data.event === 'message:created') {
            if (selectedIdRef.current === data.threadId) {
              setDetail((prev) => {
                if (!prev || prev.thread.id !== data.threadId) return prev;
                if (prev.messages.some((m) => m.id === data.message.id)) return prev;
                return { ...prev, messages: [...prev.messages, data.message as CommMessageItem] };
              });
            }
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              window.Notification.permission === 'granted' &&
              data.message.senderId !== meta.actor.id
            ) {
              new window.Notification(`${data.message.senderName} (${data.message.senderRole})`, {
                body: data.message.body.slice(0, 120),
              });
            }
            void loadThreads(csrf, activeTab, statusFilter, searchFilter).catch(() => undefined);
          } else if (data.event === 'group:message') {
            if (selectedGroupIdRef.current === data.groupId) {
              setGroupDetail((prev) => {
                if (!prev || prev.group.id !== data.groupId) return prev;
                if (prev.messages.some((m) => m.id === data.message.id)) return prev;
                return { ...prev, messages: [...prev.messages, data.message as CommGroupMessageItem] };
              });
            }
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              window.Notification.permission === 'granted' &&
              data.message.senderId !== meta.actor.id
            ) {
              new window.Notification(`Group message — ${data.message.senderName}`, {
                body: data.message.body.slice(0, 120),
              });
            }
            void loadGroups(csrf).catch(() => undefined);
          } else if (data.event === 'group:created') {
            void loadGroups(csrf).catch(() => undefined);
          } else if (data.event === 'broadcast:pending' || data.event === 'broadcast:published') {
            setNotice(`Notice update: ${data.title}`);
            if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
              new window.Notification(`Official Notice — ${data.category}`, { body: data.title });
            }
            void loadBroadcasts(csrf).catch(() => undefined);
          } else if (data.event === 'broadcast:recalled') {
            setBroadcasts((prev) => prev.filter((b) => b.id !== data.broadcastId));
            void loadBroadcasts(csrf).catch(() => undefined);
          } else if (data.event === 'message:recalled') {
            if (selectedIdRef.current === data.threadId) {
              setDetail((prev) =>
                prev && prev.thread.id === data.threadId
                  ? {
                      ...prev,
                      messages: prev.messages.map((m) =>
                        m.id === data.messageId ? { ...m, body: 'Message withdrawn by sender', isWithdrawn: true } : m,
                      ),
                    }
                  : prev,
              );
            }
          } else if (data.event === 'group:message_recalled') {
            if (selectedGroupIdRef.current === data.groupId) {
              setGroupDetail((prev) =>
                prev && prev.group.id === data.groupId
                  ? {
                      ...prev,
                      messages: prev.messages.map((m) =>
                        m.id === data.messageId ? { ...m, body: 'Message withdrawn by sender', isWithdrawn: true } : m,
                      ),
                    }
                  : prev,
              );
            }
          } else if (data.event === 'thread:created' || data.event === 'thread:status') {
            void loadThreads(csrf, activeTab, statusFilter, searchFilter).catch(() => undefined);
          } else if (data.event === 'communicator:ping' && !isStudentMode) {
            if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
              new window.Notification(`${data.urgency === 'URGENT' ? 'URGENT CALL' : 'Quick Ping'} — ${data.fromName}`, {
                body: `${data.location}: ${data.reason}`,
              });
            }
            setIncomingPing({
              pingId: data.pingId,
              fromName: data.fromName,
              fromRole: data.fromRole,
              location: data.location,
              reason: data.reason,
              urgency: data.urgency,
              timestamp: data.timestamp,
            });
          }
        } catch {
          // Ignore malformed WS events.
        }
      };
      ws.onclose = () => {
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        setWsState('offline');
        if (!closedByUnmount) {
          const jitteredDelay = Math.round(retryDelay * (0.75 + Math.random() * 0.5));
          retryTimer = window.setTimeout(connect, jitteredDelay);
          retryDelay = Math.min(retryDelay * 1.8, 12_000);
        }
      };
      ws.onerror = () => ws?.close();
    };
    connect();
    return () => {
      closedByUnmount = true;
      if (pingTimer) window.clearInterval(pingTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [activeTab, csrf, isStudentMode, loadBroadcasts, loadGroups, loadThreads, meta, searchFilter, statusFilter]);

  const handleSelectThread = useCallback(
    async (threadId: string) => {
      setSelectedId(threadId);
      setError('');
      try {
        await loadDetail(csrf, threadId);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to load email thread.');
      }
    },
    [csrf, loadDetail],
  );

  const handleSendReply = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    setSendingReply(true);
    setError('');
    try {
      const msg = await apiFetch<CommMessageItem>(`/comm/threads/${selectedId}/messages`, csrf, {
        method: 'POST',
        body: JSON.stringify({ body: replyText.trim() }),
      });
      setReplyText('');
      setDetail((prev) => {
        if (!prev || prev.thread.id !== selectedId) return prev;
        if (prev.messages.some((m) => m.id === msg.id)) return prev;
        return { ...prev, messages: [...prev.messages, msg] };
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send reply.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleUpdateStatus = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedId) return;
    setUpdatingStatus(true);
    setError('');
    try {
      await apiFetch(`/comm/threads/${selectedId}/status`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ status: statusDraft, note: statusNote.trim() }),
      });
      setStatusNote('');
      setNotice(`Status updated to ${statusDraft}.`);
      await Promise.all([loadDetail(csrf, selectedId), loadThreads(csrf, activeTab, statusFilter, searchFilter)]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const forceRequestMode = Boolean(
    (meta?.actor.facultyCrossDeptRequestOnly && ['PRINCIPAL', 'IT_CELL', 'DEAN'].includes(composeTargetCell)) ||
      (meta?.actor.studentPrincipalRequestOnly && composeTargetCell === 'PRINCIPAL'),
  );

  const handleCreateThread = async (event: FormEvent) => {
    event.preventDefault();
    setSubmittingCompose(true);
    setError('');
    try {
      const created = await apiFetch<{ id: string; threadCode: string }>('/comm/threads', csrf, {
        method: 'POST',
        body: JSON.stringify({
          type: forceRequestMode ? 'REQUEST' : composeType,
          category: composeCategory,
          priority: composePriority,
          targetCell: composeTargetCell,
          targetDepartmentId: composeTargetDeptId || null,
          recipientIds: composeRecipientIds,
          subject: composeSubject.trim(),
          body: composeBody.trim(),
        }),
      });
      setComposeOpen(false);
      setComposeSubject('');
      setComposeBody('');
      setComposeRecipientIds([]);
      setNotice(`Official mail ${created.threadCode} sent.`);
      await loadThreads(csrf, activeTab, statusFilter, searchFilter);
      await handleSelectThread(created.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send email.');
    } finally {
      setSubmittingCompose(false);
    }
  };

  const directorySuggestions: SearchSuggestionItem[] = directory.map((p) => ({
    id: p.id,
    label: p.displayName,
    code: p.loginId,
    meta: `${p.roles.join(', ')}${p.departmentCodes.length ? ` • ${p.departmentCodes.join(', ')}` : ' • Institutional'}`,
    searchValue: p.loginId,
  }));

  const filteredDirectory = directory.filter((p) => {
    const q = directorySearch.trim().toLowerCase();
    if (!q) return true;
    const tokens = q.split(/\s+/).filter(Boolean);
    const haystack = `${p.displayName} ${p.loginId} ${p.roles.join(' ')} ${p.departmentCodes.join(' ')}`.toLowerCase();
    return tokens.every((t) => haystack.includes(t));
  });

  const tabs: Array<{ id: EmbeddedTab; label: string }> =
    mode === 'student'
      ? [
          { id: 'groups', label: 'Student Group Chat' },
          { id: 'mail', label: 'Authority Mail' },
          { id: 'notices', label: 'HOD Notices' },
          { id: 'directory', label: 'Directory' },
        ]
      : mode === 'cell'
        ? [
            { id: 'mail', label: `${cellTarget ? TARGET_LABELS[cellTarget] : 'Cell'} Mail` },
            { id: 'faculty-groups', label: 'Staff Group Chat' },
            { id: 'notices', label: 'Official Notices' },
            { id: 'directory', label: 'Directory' },
          ]
        : mode === 'admin'
          ? [
              { id: 'mail', label: 'Official Mail (Staff)' },
              { id: 'student-mail', label: 'Student Authority Mail' },
              { id: 'faculty-groups', label: 'Faculty Official Groups' },
              { id: 'groups', label: 'Student Class Groups' },
              { id: 'notices', label: 'HOD Notices' },
              { id: 'directory', label: 'Directory' },
            ]
          : [
              { id: 'mail', label: 'Official Mail (Staff)' },
              { id: 'faculty-groups', label: 'Faculty Group Chat' },
              { id: 'groups', label: 'Student Class Groups' },
              { id: 'notices', label: 'HOD Notices' },
              { id: 'directory', label: 'Directory' },
            ];

  const liveTone = wsState === 'live' ? 'success' : wsState === 'connecting' ? 'warning' : 'danger';
  const liveLabel = wsState === 'live' ? 'Live WS' : wsState === 'connecting' ? 'Connecting' : 'Offline';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '18px' }}>
            {title ??
              (mode === 'student'
                ? 'Student Communication'
                : mode === 'cell'
                  ? `${cellTarget ? TARGET_LABELS[cellTarget] : 'Cell'} Communication`
                  : mode === 'admin'
                    ? 'Institutional Communication Oversight'
                    : 'Faculty Communication Desk')}
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: '12px', opacity: 0.72 }}>
            {mode === 'student'
              ? 'Separate Student Group Chat (WhatsApp-style) and formal Authority Mail — strictly isolated from staff channels.'
              : 'Faculty/Staff and Student channels are strictly separated on the server.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <StatusBadge status={liveLabel} tone={liveTone} />
          {notifyPerm === 'granted' ? (
            <StatusBadge status="Alerts On" tone="success" />
          ) : notifyPerm === 'denied' ? (
            <StatusBadge status="Alerts Blocked" tone="warning" />
          ) : notifyPerm === 'default' ? (
            <button type="button" className="btn btn-sm" onClick={() => void handleEnableAlerts()}>
              Enable Mobile Alerts
            </button>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setComposeOpen(true)} disabled={!meta}>
            {isStudentMode ? 'Compose to Authority' : 'Compose Mail'}
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', borderBottom: '1px solid var(--border-grid, #D9D8D2)', paddingBottom: '8px' }}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`btn btn-sm${activeTab === tab.id ? ' btn-primary' : ''}`}
            onClick={() => {
              setActiveTab(tab.id);
              setSelectedId(null);
              setDetail(null);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {incomingPing && (
        <InlineNotice tone={incomingPing.urgency === 'URGENT' ? 'error' : 'warning'}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <span>
              <strong>{incomingPing.fromName}</strong> ({incomingPing.fromRole}) — {incomingPing.location}: {incomingPing.reason}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setIncomingPing(null)}>
              Acknowledge
            </button>
          </div>
        </InlineNotice>
      )}

      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {notice && <InlineNotice tone="info">{notice}</InlineNotice>}

      <StatStrip
        items={[
          { label: 'Open', value: String(summary.open), note: 'Awaiting response' },
          { label: 'In Review', value: String(summary.inReview), note: 'In progress' },
          { label: 'Resolved', value: String(summary.resolved), note: 'Completed' },
          { label: 'Urgent', value: String(summary.urgent), note: 'Priority' },
        ]}
      />

      {loading ? (
        <SectionBlock title="Loading">
          <p>Connecting to live communication channel…</p>
        </SectionBlock>
      ) : activeTab === 'groups' && meta ? (
        <ClassGroupsView
          mode="STUDENT_CHAT"
          meta={meta}
          csrf={csrf}
          groups={groups}
          selectedGroupId={selectedGroupId}
          groupDetail={groupDetail}
          apiFetch={apiFetch}
          onSelectGroup={(id) => loadGroupDetail(csrf, id)}
          onRefreshGroups={() => loadGroups(csrf)}
          onError={setError}
          onNotice={setNotice}
        />
      ) : activeTab === 'faculty-groups' && meta && !isStudentMode ? (
        <ClassGroupsView
          mode="FACULTY_OFFICIAL"
          meta={meta}
          csrf={csrf}
          groups={groups}
          selectedGroupId={selectedGroupId}
          groupDetail={groupDetail}
          apiFetch={apiFetch}
          onSelectGroup={(id) => loadGroupDetail(csrf, id)}
          onRefreshGroups={() => loadGroups(csrf)}
          onError={setError}
          onNotice={setNotice}
        />
      ) : activeTab === 'notices' && meta ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {!isStudentMode && (
            <SmartNoticeComposer
              csrf={csrf}
              apiFetch={apiFetch}
              actorMeta={meta.actor}
              canDirectCollegePush={
                meta.actor.isAdmin ||
                meta.actor.isPrincipal ||
                meta.actor.isDean ||
                meta.actor.isHod ||
                meta.actor.isExamAdmin
              }
              onCreated={() => void loadBroadcasts(csrf)}
              onError={setError}
              onNotice={setNotice}
            />
          )}
          <HodBroadcastsView
            meta={meta}
            csrf={csrf}
            broadcasts={broadcasts}
            groups={groups}
            apiFetch={apiFetch}
            onRefresh={() => loadBroadcasts(csrf)}
            onError={setError}
            onNotice={setNotice}
          />
        </div>
      ) : activeTab === 'directory' ? (
        <SectionBlock title={`Authorized Directory (${filteredDirectory.length})`}>
          <div style={{ marginBottom: '12px', maxWidth: '420px' }}>
            <SearchSuggestInput
              value={directorySearch}
              onChange={setDirectorySearch}
              suggestions={directorySuggestions}
              placeholder="Search contact by first/last name or unique ID…"
              ariaLabel="Search communication directory"
            />
          </div>
          {filteredDirectory.length === 0 ? (
            <EmptyState message="No contacts found" detail="Try a different name or login ID." />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Login ID</th>
                    <th>Roles</th>
                    <th>Departments</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDirectory.map((person) => (
                    <tr key={person.id}>
                      <td>{person.displayName}</td>
                      <td>{person.loginId}</td>
                      <td>{person.roles.join(', ')}</td>
                      <td>{person.departmentCodes.join(', ') || 'Institutional'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setComposeRecipientIds([person.id]);
                            setComposeOpen(true);
                          }}
                        >
                          Email
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      ) : meta ? (
        <EmailDeskView
          meta={meta}
          isStudentMode={isStudentMode || activeTab === 'student-mail'}
          threads={threads}
          selectedId={selectedId}
          detail={detail}
          searchFilter={searchFilter}
          statusFilter={statusFilter}
          replyText={replyText}
          sendingReply={sendingReply}
          statusDraft={statusDraft}
          statusNote={statusNote}
          updatingStatus={updatingStatus}
          onSearchChange={setSearchFilter}
          onStatusFilterChange={setStatusFilter}
          onSelectThread={handleSelectThread}
          onReplyTextChange={setReplyText}
          onSendReply={handleSendReply}
          onStatusDraftChange={setStatusDraft}
          onStatusNoteChange={setStatusNote}
          onUpdateStatus={handleUpdateStatus}
          onOpenCompose={() => setComposeOpen(true)}
        />
      ) : null}

      {composeOpen && meta && (
        <DialogModal
          title={isStudentMode ? 'Compose Authority Mail (Formal Request)' : 'Compose Official Email'}
          onClose={() => setComposeOpen(false)}
        >
          <form onSubmit={handleCreateThread} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <FormField label="Target Office / Role">
              <select
                className="input"
                value={composeTargetCell}
                onChange={(e) => setComposeTargetCell(e.target.value as CommTargetCell)}
              >
                {meta.actor.allowedTargets.map((target) => (
                  <option key={target} value={target}>
                    {TARGET_LABELS[target]}
                  </option>
                ))}
              </select>
            </FormField>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <FormField label="Thread Type">
                <select
                  className="input"
                  value={forceRequestMode ? 'REQUEST' : composeType}
                  disabled={forceRequestMode}
                  onChange={(e) => setComposeType(e.target.value as CommThreadType)}
                >
                  <option value="ISSUE">Issue</option>
                  <option value="REQUEST">Formal Request</option>
                  <option value="COORDINATION">Coordination</option>
                  <option value="NOTICE">Official Notice</option>
                </select>
              </FormField>
              <FormField label="Priority">
                <select
                  className="input"
                  value={composePriority}
                  onChange={(e) => setComposePriority(e.target.value as CommPriority)}
                >
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </select>
              </FormField>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <FormField label="Category">
                <select
                  className="input"
                  value={composeCategory}
                  onChange={(e) => setComposeCategory(e.target.value as CommCategory)}
                >
                  {(Object.keys(CATEGORY_LABELS) as CommCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Target Department">
                <select
                  className="input"
                  value={composeTargetDeptId}
                  onChange={(e) => setComposeTargetDeptId(e.target.value)}
                >
                  <option value="">Institutional / Default</option>
                  {meta.departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.code} — {dept.name}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
            <FormField label="Subject">
              <input
                className="input"
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder="Brief official subject"
                minLength={3}
                maxLength={160}
                required
              />
            </FormField>
            <FormField label="Message">
              <textarea
                className="input"
                rows={4}
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Write your official message or request clearly…"
                maxLength={2000}
                required
              />
            </FormField>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn" onClick={() => setComposeOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submittingCompose}>
                {submittingCompose ? 'Sending…' : 'Send Mail'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}
    </div>
  );
}
