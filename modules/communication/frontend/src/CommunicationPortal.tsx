import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FilterToolbar,
  FormField,
  InlineNotice,
  PageHeader,
  PortalShell,
  SectionBlock,
  StatStrip,
  StatusBadge,
  SwissAuthCard,
  type NavGroupSpec,
  type PortalSwitchOption,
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
 * Outputs: Parsed `data` payload of type T.
 * Side Effects: Performs network fetch; throws Error with clean server message on failure.
 */
async function apiFetch<T>(path: string, csrf: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
  const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  const payload = (await res.json().catch(() => ({}))) as { data?: T; error?: string; requestId?: string };
  if (!res.ok) {
    const baseMsg = payload.error || `Request failed (HTTP ${res.status}).`;
    throw new Error(payload.requestId ? `${baseMsg} [Ref: ${payload.requestId}]` : baseMsg);
  }
  return payload.data as T;
}

/**
 * Purpose: Map communication workflow status to Swiss Academic StatusBadge tone.
 * Inputs: CommStatus string.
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
 * Purpose: Format ISO timestamps concisely for message threads and inbox rows.
 * Inputs: ISO timestamp string.
 * Outputs: Localized short date-time label.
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
 * Purpose: Render the unified live department-isolated official communication portal powered by WebSockets and Swiss Academic Design System.
 * Inputs: Optional portalSwitcher options from root App.
 * Outputs: Full PortalShell workspace with inbox, live thread desk, new request modal, and scoped directory.
 * Side Effects: Loads /api/auth/csrf, /api/comm/meta, threads, directory, and maintains authenticated WebSocket at /api/comm/ws.
 */
export default function CommunicationPortal({ portalSwitcher }: { portalSwitcher?: PortalSwitchOption[] }) {
  const [csrf, setCsrf] = useState('');
  const [meta, setMeta] = useState<CommMetaResponse | null>(null);
  const [activeNav, setActiveNav] = useState<'inbox' | 'groups' | 'notices' | 'directory'>('inbox');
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
  const [wsState, setWsState] = useState<'connecting' | 'live' | 'offline'>('connecting');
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
  const [composeCategory, setComposeCategory] = useState<CommCategory>('DEPT_ISSUE');
  const [composePriority, setComposePriority] = useState<CommPriority>('NORMAL');
  const [composeTargetCell, setComposeTargetCell] = useState<CommTargetCell>('HOD');
  const [composeTargetDeptId, setComposeTargetDeptId] = useState('');
  const [composeRecipientIds, setComposeRecipientIds] = useState<string[]>([]);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [submittingCompose, setSubmittingCompose] = useState(false);

  const [incomingPing, setIncomingPing] = useState<IncomingCommPing | null>(null);
  const [pingTarget, setPingTarget] = useState<DirectoryContact | null>(null);
  const [pingLocation, setPingLocation] = useState('');
  const [pingReason, setPingReason] = useState('');
  const [pingUrgency, setPingUrgency] = useState<'NORMAL' | 'URGENT'>('NORMAL');
  const [sendingPing, setSendingPing] = useState(false);
  const [notifyPerm, setNotifyPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported',
  );

  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

  const selectedGroupIdRef = useRef<string | null>(null);
  selectedGroupIdRef.current = selectedGroupId;

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadThreads = useCallback(async (token: string, statusVal: string, searchVal: string) => {
    const params = new URLSearchParams();
    if (statusVal) params.set('status', statusVal);
    if (searchVal.trim()) params.set('search', searchVal.trim());
    const qs = params.toString();
    const res = await apiFetch<CommListResponse>(`/comm/threads${qs ? `?${qs}` : ''}`, token);
    setThreads(res.items);
    setSummary(res.summary);
  }, []);

  const loadDetail = useCallback(async (token: string, threadId: string) => {
    const res = await apiFetch<CommThreadDetail>(`/comm/threads/${threadId}`, token);
    setDetail(res);
    setStatusDraft(res.thread.status);
  }, []);

  const loadDirectory = useCallback(async (token: string) => {
    const res = await apiFetch<DirectoryContact[]>('/comm/directory', token);
    setDirectory(res);
  }, []);

  const loadGroups = useCallback(async (token: string) => {
    const res = await apiFetch<CommGroupSummary[]>('/comm/groups', token);
    setGroups(res);
  }, []);

  const loadGroupDetail = useCallback(async (token: string, groupId: string) => {
    const res = await apiFetch<CommGroupDetail>(`/comm/groups/${groupId}`, token);
    setGroupDetail(res);
    setSelectedGroupId(groupId);
  }, []);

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
        const defaultTarget = metaRes.actor.allowedTargets[0] ?? 'HOD';
        setComposeTargetCell(defaultTarget);
        const defaultDept =
          metaRes.actor.studentDepartmentIds[0] ??
          metaRes.actor.facultyDepartmentIds[0] ??
          metaRes.actor.hodDepartmentIds[0] ??
          metaRes.actor.deanDepartmentIds[0] ??
          metaRes.departments[0]?.id ??
          '';
        setComposeTargetDeptId(defaultDept);
        await Promise.all([
          loadThreads(csrfRes.token, '', ''),
          loadDirectory(csrfRes.token),
          loadGroups(csrfRes.token),
          loadBroadcasts(csrfRes.token),
        ]);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Unable to initialize Communication Desk.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadBroadcasts, loadDirectory, loadGroups, loadThreads]);

  useEffect(() => {
    if (!csrf) return;
    const handle = window.setTimeout(() => {
      void loadThreads(csrf, statusFilter, searchFilter).catch(() => undefined);
    }, 180);
    return () => window.clearTimeout(handle);
  }, [csrf, statusFilter, searchFilter, loadThreads]);

  // Authenticated low-latency WebSocket connection with automatic reconnect and heartbeat ping.
  useEffect(() => {
    if (!csrf || !meta) return;
    let closedByUnmount = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let retryDelay = 1200;

    const connect = () => {
      if (closedByUnmount) return;
      setWsState('connecting');
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${protocol}://${window.location.host}/api/comm/ws`);

      ws.onopen = () => {
        retryDelay = 1200;
        setWsState('live');
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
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
                body: data.message.body.slice(0, 140),
              });
            }
            void loadThreads(csrf, statusFilter, searchFilter).catch(() => undefined);
          } else if (data.event === 'communicator:ping') {
            setIncomingPing({
              pingId: data.pingId,
              fromName: data.fromName,
              fromRole: data.fromRole,
              location: data.location,
              reason: data.reason,
              urgency: data.urgency,
              timestamp: data.timestamp,
            });
            if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
              new window.Notification(`${data.urgency === 'URGENT' ? 'URGENT CALL' : 'Quick Ping'} — ${data.fromName}`, {
                body: `${data.location}: ${data.reason}`,
              });
            }
          } else if (data.event === 'group:message') {
            if (selectedGroupIdRef.current === data.groupId) {
              setGroupDetail((prev) => {
                if (!prev || prev.group.id !== data.groupId) return prev;
                if (prev.messages.some((m) => m.id === data.message.id)) return prev;
                return { ...prev, messages: [...prev.messages, data.message as CommGroupMessageItem] };
              });
            }
            void loadGroups(csrf).catch(() => undefined);
          } else if (data.event === 'group:created') {
            void loadGroups(csrf).catch(() => undefined);
          } else if (data.event === 'broadcast:pending') {
            setNotice(`Pending HOD approval: ${data.title}`);
            void loadBroadcasts(csrf).catch(() => undefined);
          } else if (data.event === 'broadcast:published') {
            setNotice(`Official Notice (${data.category}): ${data.title}`);
            if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
              new window.Notification(`Official Notice — ${data.category}`, { body: data.title });
            }
            void loadBroadcasts(csrf).catch(() => undefined);
          } else if (data.event === 'thread:created') {
            void loadThreads(csrf, statusFilter, searchFilter).catch(() => undefined);
          } else if (data.event === 'thread:status') {
            if (selectedIdRef.current === data.threadId) {
              setDetail((prev) =>
                prev && prev.thread.id === data.threadId
                  ? {
                      ...prev,
                      thread: {
                        ...prev.thread,
                        status: data.status,
                        resolutionNote: data.resolutionNote,
                      },
                    }
                  : prev,
              );
            }
            void loadThreads(csrf, statusFilter, searchFilter).catch(() => undefined);
          }
        } catch {
          // Ignore malformed WS payloads.
        }
      };

      ws.onclose = () => {
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        setWsState('offline');
        if (!closedByUnmount) {
          retryTimer = window.setTimeout(connect, retryDelay);
          retryDelay = Math.min(retryDelay * 1.8, 12_000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByUnmount = true;
      if (pingTimer) window.clearInterval(pingTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [csrf, meta, loadBroadcasts, loadGroups, loadThreads, statusFilter, searchFilter]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detail?.messages.length]);

  const facultyForcedRequest = Boolean(
    meta?.actor.facultyCrossDeptRequestOnly &&
      ['PRINCIPAL', 'IT_CELL', 'DEAN'].includes(composeTargetCell),
  );

  const studentForcedRequest = Boolean(
    meta?.actor.studentPrincipalRequestOnly && composeTargetCell === 'PRINCIPAL',
  );

  const forceRequestMode = facultyForcedRequest || studentForcedRequest;

  useEffect(() => {
    if (forceRequestMode && composeType !== 'REQUEST') {
      setComposeType('REQUEST');
    }
  }, [forceRequestMode, composeType]);

  const handleSelectThread = useCallback(
    async (threadId: string) => {
      setSelectedId(threadId);
      setError('');
      try {
        await loadDetail(csrf, threadId);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to load thread.');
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
    setNotice('');
    try {
      await apiFetch(`/comm/threads/${selectedId}/status`, csrf, {
        method: 'PATCH',
        body: JSON.stringify({ status: statusDraft, note: statusNote.trim() }),
      });
      setStatusNote('');
      setNotice(`Thread status updated to ${statusDraft}.`);
      await Promise.all([loadDetail(csrf, selectedId), loadThreads(csrf, statusFilter, searchFilter)]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleCreateThread = async (event: FormEvent) => {
    event.preventDefault();
    setSubmittingCompose(true);
    setError('');
    setNotice('');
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
      setNotice(`Official thread ${created.threadCode} opened.`);
      await loadThreads(csrf, statusFilter, searchFilter);
      await handleSelectThread(created.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create thread.');
    } finally {
      setSubmittingCompose(false);
    }
  };

  const handleSendPing = async (event: FormEvent) => {
    event.preventDefault();
    if (!pingTarget) return;
    setSendingPing(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ recipientName: string; recipientOnline: boolean }>('/comm/communicator/ping', csrf, {
        method: 'POST',
        body: JSON.stringify({
          recipientId: pingTarget.id,
          location: pingLocation.trim(),
          reason: pingReason.trim(),
          urgency: pingUrgency,
        }),
      });
      setNotice(
        res.recipientOnline
          ? `Live ping delivered immediately to ${res.recipientName}.`
          : `Ping logged for ${res.recipientName} (currently offline).`,
      );
      setPingTarget(null);
      setPingLocation('');
      setPingReason('');
      setPingUrgency('NORMAL');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to send live ping.');
    } finally {
      setSendingPing(false);
    }
  };

  const handleEnableAlerts = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const result = await window.Notification.requestPermission();
    setNotifyPerm(result);
    if (result === 'granted') {
      setNotice('Live desktop/mobile browser alerts enabled.');
    }
  };

  const canUseCommunicator = Boolean(meta && !meta.actor.studentPrincipalRequestOnly);

  const pendingNoticesCount = broadcasts.filter((b) => b.status === 'PENDING_HOD').length;

  const navGroups: NavGroupSpec[] = useMemo(
    () => [
      {
        label: 'Communication Desk',
        items: [
          {
            id: 'inbox',
            label: 'Department Inbox',
            icon: 'bell',
            badge: summary.open > 0 ? summary.open : undefined,
          },
          {
            id: 'groups',
            label: 'Class Groups',
            icon: 'student',
            badge: groups.length > 0 ? groups.length : undefined,
          },
          {
            id: 'notices',
            label: 'HOD Notices',
            icon: 'exam',
            badge: pendingNoticesCount > 0 ? pendingNoticesCount : undefined,
          },
          {
            id: 'directory',
            label: 'Scoped Directory',
            icon: 'users',
          },
        ],
      },
    ],
    [groups.length, pendingNoticesCount, summary.open],
  );

  const liveStatusLabel = wsState === 'live' ? 'Live WS' : wsState === 'connecting' ? 'Connecting' : 'Offline';

  if (loading) {
    return (
      <SwissAuthCard portalLabel="Official Communication">
        <p>Checking your secure session…</p>
      </SwissAuthCard>
    );
  }

  if (!meta) {
    return (
      <SwissAuthCard portalLabel="Official Communication">
        <h1>Sign in required</h1>
        <p>{error || 'Sign in with your college ERP account to open the Official Communication Desk.'}</p>
        <div style={{ marginTop: 16 }}>
          <a href="/erp" className="btn btn-primary" style={{ display: 'inline-block', textAlign: 'center', width: '100%' }}>
            Go to ERP Sign In
          </a>
        </div>
      </SwissAuthCard>
    );
  }

  return (
    <PortalShell
      portalLabel="Official Communication"
      brandMark="C"
      breadcrumbRoot="ERP"
      breadcrumbCurrent={
        activeNav === 'inbox'
          ? 'Communication Inbox'
          : activeNav === 'groups'
            ? 'Class Groups'
            : activeNav === 'notices'
              ? 'HOD Notices'
              : 'Scoped Directory'
      }
      navGroups={navGroups}
      activeNavId={activeNav}
      onSelectNav={(id) => setActiveNav(id as 'inbox' | 'groups' | 'notices' | 'directory')}
      footerTitle="Department-Isolated"
      footerCaption={`WebSocket: ${liveStatusLabel}`}
      portalSwitcher={portalSwitcher}
      userName={meta?.actor.displayName ?? 'ERP Member'}
      userRole={meta?.actor.primaryRole ?? 'USER'}
      toast={notice || undefined}
      onSignOut={() => {
        void apiFetch('/auth/logout', csrf, { method: 'POST' })
          .catch(() => undefined)
          .finally(() => {
            window.location.href = '/erp';
          });
      }}
    >
      <PageHeader
        eyebrow="Department-Isolated Official Channel"
        title={activeNav === 'inbox' ? 'Department Communication Desk' : 'Authorized Contact Directory'}
        subtitle={
          meta?.actor.isDean
            ? 'Direct real-time coordination with HODs across assigned departments, Exam Cell, Finance Cell, and Librarian.'
            : meta?.actor.isHod
              ? 'Read, reply, and process Student & Faculty issues or requests within your department in real time.'
              : meta?.actor.facultyCrossDeptRequestOnly
                ? 'Department-isolated academic channel. Principal, IT Cell, and Dean contacts use formal REQUEST mode.'
                : 'Official real-time messaging scoped strictly by your role and department.'
        }
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <StatusBadge
              status={liveStatusLabel}
              tone={wsState === 'live' ? 'success' : wsState === 'connecting' ? 'warning' : 'danger'}
            />
            {notifyPerm === 'default' && (
              <button type="button" className="btn btn-sm" onClick={() => void handleEnableAlerts()}>
                Enable Alerts
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setComposeOpen(true)}
              disabled={!meta}
            >
              New Thread / Request
            </button>
          </div>
        }
      />

      {incomingPing && (
        <InlineNotice tone={incomingPing.urgency === 'URGENT' ? 'error' : 'warning'}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <span>
              <strong>
                {incomingPing.urgency === 'URGENT' ? 'URGENT SUMMON' : 'Live Ping'} from {incomingPing.fromName} ({incomingPing.fromRole})
              </strong>{' '}
              — {incomingPing.location}: {incomingPing.reason}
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
          { label: 'In Review', value: String(summary.inReview), note: 'Being processed' },
          { label: 'Resolved', value: String(summary.resolved), note: 'Approved or resolved' },
          { label: 'Urgent', value: String(summary.urgent), note: 'Priority attention' },
        ]}
      />

      {loading ? (
        <SectionBlock title="Loading">
          <p>Connecting to department-isolated communication desk…</p>
        </SectionBlock>
      ) : activeNav === 'groups' && meta ? (
        <ClassGroupsView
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
      ) : activeNav === 'notices' && meta ? (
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
      ) : activeNav === 'directory' ? (
        <SectionBlock title="Authorized Recipients">
          {directory.length === 0 ? (
            <EmptyState
              message="No contacts in scope"
              detail="No authorized ERP members are currently listed for your department scope."
            />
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
                  {directory.map((person) => (
                    <tr key={person.id}>
                      <td>{person.displayName}</td>
                      <td>{person.loginId}</td>
                      <td>
                        {[
                          ...person.roles,
                          ...(person.isFinanceStaff ? ['FINANCE_CELL'] : []),
                          ...(person.isLibrarian ? ['LIBRARIAN'] : []),
                        ].join(', ')}
                      </td>
                      <td>{person.departmentCodes.join(', ') || 'Institutional'}</td>
                      <td style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setComposeRecipientIds([person.id]);
                            setComposeTargetCell(
                              person.isFinanceStaff
                                ? 'FINANCE_CELL'
                                : person.isLibrarian
                                  ? 'LIBRARY'
                                  : person.roles.includes('EXAM_ADMIN')
                                    ? 'EXAM_CELL'
                                    : person.roles.includes('PRINCIPAL')
                                      ? 'PRINCIPAL'
                                      : person.roles.includes('IT_CELL_ADMIN')
                                        ? 'IT_CELL'
                                        : person.roles.includes('DEAN')
                                          ? 'DEAN'
                                          : person.roles.includes('HOD')
                                            ? 'HOD'
                                            : 'NONE',
                            );
                            setComposeOpen(true);
                          }}
                        >
                          Message
                        </button>
                        {canUseCommunicator && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setPingTarget(person)}
                          >
                            Live Ping
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      ) : (
        <>
          <FilterToolbar
            left={
              <input
                className="input"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Search by subject or thread code…"
                aria-label="Search threads"
              />
            }
            right={
              <select
                className="input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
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

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(280px, 360px) minmax(0, 1fr)',
              gap: '16px',
              alignItems: 'start',
            }}
          >
            <SectionBlock title={`Threads (${threads.length})`}>
              {threads.length === 0 ? (
                <EmptyState
                  message="No threads yet"
                  detail="Start a department issue, formal work request, or cell coordination thread."
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {threads.map((item) => {
                    const isSelected = item.id === selectedId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => void handleSelectThread(item.id)}
                        style={{
                          textAlign: 'left',
                          padding: '12px',
                          border: isSelected ? '1px solid var(--accent-academic, #B83232)' : '1px solid var(--border-grid, #D9D8D2)',
                          background: isSelected ? 'var(--bg-paper, #F6F5F0)' : 'var(--bg-surface, #FFFFFF)',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.04em' }}>
                            {item.threadCode}
                          </span>
                          <StatusBadge status={item.status} tone={statusTone(item.status)} />
                        </div>
                        <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '4px' }}>{item.subject}</div>
                        <div style={{ fontSize: '12px', opacity: 0.78, marginBottom: '6px' }}>
                          {item.lastMessagePreview || 'No messages yet.'}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', opacity: 0.7 }}>
                          <span>
                            {item.originDepartment?.code ?? item.targetCell} • {item.type}
                          </span>
                          <span>{formatStamp(item.lastMessageAt)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </SectionBlock>

            <SectionBlock title={detail ? `${detail.thread.threadCode} — ${detail.thread.subject}` : 'Conversation View'}>
              {!detail ? (
                <EmptyState
                  message="Select a thread"
                  detail="Choose a thread from the left list to read live messages and process requests."
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '8px',
                      alignItems: 'center',
                      paddingBottom: '12px',
                      borderBottom: '1px solid var(--border-grid, #D9D8D2)',
                    }}
                  >
                    <StatusBadge status={detail.thread.status} tone={statusTone(detail.thread.status)} />
                    <StatusBadge status={detail.thread.type} tone="neutral" />
                    <StatusBadge
                      status={detail.thread.priority}
                      tone={detail.thread.priority === 'URGENT' ? 'danger' : 'neutral'}
                    />
                    <span style={{ fontSize: '12px', opacity: 0.78 }}>
                      Target: {TARGET_LABELS[detail.thread.targetCell]}
                      {detail.thread.targetDepartment ? ` (${detail.thread.targetDepartment.code})` : ''}
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                      maxHeight: '420px',
                      overflowY: 'auto',
                      paddingRight: '4px',
                    }}
                  >
                    {detail.messages.map((msg) => {
                      const isMine = msg.senderId === meta?.actor.id;
                      const isStatus = msg.kind === 'STATUS_CHANGE';
                      return (
                        <div
                          key={msg.id}
                          style={{
                            padding: '10px 12px',
                            border: '1px solid var(--border-grid, #D9D8D2)',
                            background: isStatus
                              ? 'var(--bg-paper, #F6F5F0)'
                              : isMine
                                ? '#FFFFFF'
                                : 'var(--bg-paper, #F6F5F0)',
                            borderLeft: isMine ? '3px solid var(--accent-academic, #B83232)' : '3px solid var(--ink-black, #171717)',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginBottom: '4px' }}>
                            <strong>
                              {msg.senderName} ({msg.senderRole})
                            </strong>
                            <span style={{ opacity: 0.7 }}>{formatStamp(msg.createdAt)}</span>
                          </div>
                          <div style={{ fontSize: '13px', whiteSpace: 'pre-wrap' }}>{msg.body}</div>
                        </div>
                      );
                    })}
                    <div ref={messagesEndRef} />
                  </div>

                  <form onSubmit={handleSendReply} style={{ display: 'flex', gap: '8px' }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Write an official live reply…"
                      maxLength={2000}
                      required
                    />
                    <button type="submit" className="btn btn-primary" disabled={sendingReply || !replyText.trim()}>
                      {sendingReply ? 'Sending…' : 'Send'}
                    </button>
                  </form>

                  {detail.thread.canUpdateStatus && (
                    <form
                      onSubmit={handleUpdateStatus}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '180px minmax(0, 1fr) auto',
                        gap: '8px',
                        paddingTop: '12px',
                        borderTop: '1px solid var(--border-grid, #D9D8D2)',
                      }}
                    >
                      <select
                        className="input"
                        value={statusDraft}
                        onChange={(e) => setStatusDraft(e.target.value as CommStatus)}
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
                        onChange={(e) => setStatusNote(e.target.value)}
                        placeholder="Optional decision / resolution note"
                        maxLength={500}
                      />
                      <button type="submit" className="btn" disabled={updatingStatus}>
                        {updatingStatus ? 'Updating…' : 'Process Status'}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </SectionBlock>
          </div>
        </>
      )}

      {composeOpen && meta && (
        <DialogModal title="New Official Thread / Request" onClose={() => setComposeOpen(false)}>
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

            {facultyForcedRequest && (
              <InlineNotice tone="info">
                Faculty cross-department communication with Principal, IT Cell, or Dean is restricted to formal REQUEST mode.
              </InlineNotice>
            )}

            {studentForcedRequest && (
              <InlineNotice tone="info">
                Direct student communication with the Principal is restricted to formal REQUEST mode.
              </InlineNotice>
            )}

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
                placeholder="Describe the issue, work basis, or official request clearly…"
                maxLength={2000}
                required
              />
            </FormField>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn" onClick={() => setComposeOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submittingCompose}>
                {submittingCompose ? 'Submitting…' : 'Open Live Thread'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}

      {pingTarget && (
        <DialogModal title={`Live Ping — ${pingTarget.displayName}`} onClose={() => setPingTarget(null)}>
          <form onSubmit={handleSendPing} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <FormField label="Location / Meeting Point">
              <input
                className="input"
                value={pingLocation}
                onChange={(e) => setPingLocation(e.target.value)}
                placeholder="e.g., HOD Cabin 204 / Exam Cell / Phone Call"
                minLength={2}
                maxLength={80}
                required
              />
            </FormField>
            <FormField label="Reason">
              <input
                className="input"
                value={pingReason}
                onChange={(e) => setPingReason(e.target.value)}
                placeholder="Brief purpose of urgent discussion or call"
                minLength={3}
                maxLength={200}
                required
              />
            </FormField>
            <FormField label="Urgency">
              <select
                className="input"
                value={pingUrgency}
                onChange={(e) => setPingUrgency(e.target.value as 'NORMAL' | 'URGENT')}
              >
                <option value="NORMAL">Normal</option>
                <option value="URGENT">Urgent (Audit Logged)</option>
              </select>
            </FormField>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn" onClick={() => setPingTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={sendingPing}>
                {sendingPing ? 'Pinging…' : 'Send Live Ping'}
              </button>
            </div>
          </form>
        </DialogModal>
      )}
    </PortalShell>
  );
}
