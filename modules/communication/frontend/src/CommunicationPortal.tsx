import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  KeepAliveTab,
  PageHeader,
  PortalShell,
  SearchSuggestInput,
  SectionBlock,
  StatStrip,
  StatusBadge,
  SwissAuthCard,
  clearErpNavState,
  usePersistedPortalNav,
  type NavGroupSpec,
  type PortalSwitchOption,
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
import { EmailDeskView } from './EmailDeskView';
import './communication.css';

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
 * Purpose: Render the unified live department-isolated official communication portal powered by WebSockets and Swiss Academic Design System.
 * Inputs: Optional portalSwitcher options from root App.
 * Outputs: Full PortalShell workspace with inbox, live thread desk, new request modal, and scoped directory.
 * Side Effects: Loads /api/auth/csrf, /api/comm/meta, threads, directory, and maintains authenticated WebSocket at /api/comm/ws.
 */
type CommNav = 'inbox' | 'groups' | 'faculty-groups' | 'notices' | 'directory';
const ALL_COMM_NAVS: readonly CommNav[] = ['inbox', 'groups', 'faculty-groups', 'notices', 'directory'];

export default function CommunicationPortal({ portalSwitcher }: { portalSwitcher?: PortalSwitchOption[] }) {
  const [csrf, setCsrf] = useState('');
  const [meta, setMeta] = useState<CommMetaResponse | null>(null);
  const {
    activeTab: activeNav,
    setActiveTab: setActiveNav,
    isVisited: isNavVisited,
    resetNav: resetCommNav,
  } = usePersistedPortalNav<CommNav>('official-communication', 'inbox', ALL_COMM_NAVS, 6);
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
          const jitteredDelay = Math.round(retryDelay * (0.75 + Math.random() * 0.5));
          retryTimer = window.setTimeout(connect, jitteredDelay);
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
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setError('Browser notifications are not supported on this device/browser.');
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setNotifyPerm(result);
      if (result === 'granted') {
        setNotice('Live desktop/mobile browser alerts enabled.');
      } else if (result === 'denied') {
        setError('Notifications are blocked in browser settings. Enable them to receive live alerts.');
      } else {
        setNotice('Notification prompt dismissed — tap Enable Alerts anytime to allow.');
      }
    } catch {
      setError('Could not request notification permission.');
    }
  };

  const canUseCommunicator = Boolean(meta && !meta.actor.studentPrincipalRequestOnly);
  const isStudentMode = Boolean(meta?.actor.studentPrincipalRequestOnly);

  const directorySuggestions: SearchSuggestionItem[] = useMemo(
    () =>
      directory.map((p) => ({
        id: p.id,
        label: p.displayName,
        code: p.loginId,
        meta: `${p.roles.join(', ')}${p.departmentCodes.length ? ` • ${p.departmentCodes.join(', ')}` : ' • Institutional'}`,
        searchValue: p.loginId,
      })),
    [directory],
  );

  const filteredDirectory = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    if (!q) return directory;
    const tokens = q.split(/\s+/).filter(Boolean);
    return directory.filter((p) => {
      const haystack = `${p.displayName} ${p.loginId} ${p.roles.join(' ')} ${p.departmentCodes.join(' ')}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [directory, directorySearch]);

  const pendingNoticesCount = broadcasts.filter((b) => b.status === 'PENDING_HOD').length;
  const studentGroupsCount = groups.filter((g) => g.groupType !== 'FACULTY_OFFICIAL').length;
  const facultyGroupsCount = groups.filter((g) => g.groupType === 'FACULTY_OFFICIAL').length;

  const navGroups: NavGroupSpec[] = useMemo(() => {
    if (isStudentMode) {
      return [
        {
          label: 'Student Communication',
          items: [
            {
              id: 'groups',
              label: 'Student Group Chat',
              icon: 'student',
              badge: studentGroupsCount > 0 ? studentGroupsCount : undefined,
            },
            {
              id: 'inbox',
              label: 'Authority Mail',
              icon: 'bell',
              badge: summary.open > 0 ? summary.open : undefined,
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
      ];
    }

    return [
      {
        label: 'Faculty & Staff Desk',
        items: [
          {
            id: 'inbox',
            label: 'Official Mail',
            icon: 'bell',
            badge: summary.open > 0 ? summary.open : undefined,
          },
          {
            id: 'faculty-groups',
            label: 'Faculty Group Chat',
            icon: 'users',
            badge: facultyGroupsCount > 0 ? facultyGroupsCount : undefined,
          },
          {
            id: 'groups',
            label: 'Student Group Chat',
            icon: 'student',
            badge: studentGroupsCount > 0 ? studentGroupsCount : undefined,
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
    ];
  }, [facultyGroupsCount, isStudentMode, pendingNoticesCount, studentGroupsCount, summary.open]);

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
          ? isStudentMode
            ? 'Authority Mail'
            : 'Official Mail'
          : activeNav === 'faculty-groups'
            ? 'Faculty Group Chat'
            : activeNav === 'groups'
              ? 'Student Group Chat'
              : activeNav === 'notices'
                ? 'HOD Notices'
                : 'Scoped Directory'
      }
      navGroups={navGroups}
      activeNavId={activeNav}
      onSelectNav={(id) => setActiveNav(id as 'inbox' | 'groups' | 'faculty-groups' | 'notices' | 'directory')}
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
            try {
              window.sessionStorage.removeItem('campusos:admin-user-hint');
              window.sessionStorage.removeItem('campusos:last-portal-hint');
            } catch {
              // Ignore storage errors.
            }
            resetCommNav();
            clearErpNavState();
            window.location.replace('/erp');
          });
      }}
    >
      <PageHeader
        eyebrow="Department-Isolated Official Channel"
        title={
          activeNav === 'inbox'
            ? isStudentMode
              ? 'Authority Mail'
              : 'Official Mail'
            : activeNav === 'faculty-groups'
              ? 'Official Faculty Group Chat'
              : activeNav === 'groups'
                ? 'Student Group Chat'
                : activeNav === 'notices'
                  ? 'HOD Notices & Datesheets'
                  : 'Authorized Contact Directory'
        }
        subtitle={
          activeNav === 'groups'
            ? 'WhatsApp-style live chit-chat for student batches and class teachers — zero phone-number exposure.'
            : activeNav === 'faculty-groups'
              ? 'Staff-only official live group chat for Faculty, HOD, Dean, and Principal coordination.'
              : isStudentMode
                ? 'Formal email communication for high-authority requests to HOD, Principal, Dean, Exam Cell, Finance, and Library.'
                : meta?.actor.isDean
                  ? 'Formal email coordination with HODs across assigned departments, Exam Cell, Finance Cell, and Librarian.'
                  : meta?.actor.isHod
                    ? 'Process formal emails, issues, and approvals from students and faculty within your department.'
                    : 'Formal department-isolated email desk paired with official staff group chat.'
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
              {isStudentMode ? 'Compose to Authority' : 'Compose Mail'}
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
      ) : meta ? (
        <>
          <KeepAliveTab active={activeNav === 'groups'} visited={isNavVisited('groups')}>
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
          </KeepAliveTab>
          {!isStudentMode && (
            <KeepAliveTab active={activeNav === 'faculty-groups'} visited={isNavVisited('faculty-groups')}>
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
            </KeepAliveTab>
          )}
          <KeepAliveTab active={activeNav === 'notices'} visited={isNavVisited('notices')}>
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
          </KeepAliveTab>
          <KeepAliveTab active={activeNav === 'directory'} visited={isNavVisited('directory')}>
            <SectionBlock title={`Authorized Recipients (${filteredDirectory.length})`}>
          <div style={{ marginBottom: '12px', maxWidth: '420px' }}>
            <SearchSuggestInput
              value={directorySearch}
              onChange={setDirectorySearch}
              suggestions={directorySuggestions}
              placeholder="Search contact by first/last name or unique ID…"
              ariaLabel="Search scoped directory"
            />
          </div>
          {filteredDirectory.length === 0 ? (
            <EmptyState
              message="No contacts in scope"
              detail="No authorized ERP members match your search or department scope."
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
                  {filteredDirectory.map((person) => (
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
          </KeepAliveTab>
          <KeepAliveTab active={activeNav === 'inbox'} visited={isNavVisited('inbox')}>
        <EmailDeskView
          meta={meta}
          isStudentMode={isStudentMode}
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
          </KeepAliveTab>
        </>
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
