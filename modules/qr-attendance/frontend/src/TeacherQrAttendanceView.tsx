import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  SectionBlock,
  StatusBadge,
} from '../../../../shared/components/src';
import {
  currentPinSlot,
  currentQrSlot,
  PIN_SLOT_MS,
  QR_SLOT_MS,
  splitIntoTwoFrames,
  TWO_FRAME_MS,
} from '../../shared/qrCrypto';
import type {
  CampusBuildingDto,
  QrRecordDto,
  QrScanMode,
  QrSessionSummaryDto,
  TeacherSessionDetailDto,
  TeacherTodayScheduleItemDto,
} from '../../shared/types';
import {
  formatQrFlag,
  generateLocalPin,
  generateLocalQrToken,
  getClockOffsetMs,
  getFastGpsSnapshot,
  getSyncedServerNowMs,
  prewarmBrowserGps,
  qrApiRequest,
  todayDateIso,
} from './qrClient';
import './qrAttendance.css';

interface CourseOption {
  id: string;
  courseCode: string;
  title: string;
  classId: string;
  semester: number;
}

const MANUAL_REASONS = [
  'Dead phone battery',
  'Camera / lens issue',
  'Network issue in classroom',
  'Late entry — verified in person',
];

function flagTone(flag: string): string {
  if (flag === 'FLAGGED_PROXY' || flag === 'MISSING_CHECKOUT') return 'danger';
  if (flag === 'OUTSIDE_RADIUS' || flag === 'LAST_10S_SCAN' || flag === 'GEO_UNAVAILABLE' || flag === 'POOR_GPS_ACCURACY') return 'warn';
  if (flag === 'SPOT_CHECK_VERIFIED' || flag === 'MANUAL_ADDED') return 'ok';
  return '';
}

/**
 * Purpose: Teacher single-screen live anti-proxy QR attendance controller & Review Mode UI (Swiss Academic Design System).
 * Zero server polling for QR rotation: computes HMAC-SHA256 tokens locally via Web Crypto API and receives live headcount via /api/comm/ws (with 10s fallback polling).
 * Inputs: Assigned courses array, optional section, and onToast callback.
 * Outputs: Setup / Active QR / Review / History JSX.
 * Side Effects: Manages /api/attendance/sessions/* calls, WebSocket listener, canvas QR renderer, and browser geolocation.
 */
export function TeacherQrAttendanceView({
  courses,
  defaultCourseId,
  defaultSection = 'A',
  onToast,
}: {
  courses: CourseOption[];
  defaultCourseId?: string;
  defaultSection?: string;
  onToast: (msg: string) => void;
}) {
  const [subTab, setSubTab] = useState<'live' | 'history'>('live');
  const [courseId, setCourseId] = useState(defaultCourseId ?? '');
  const [section, setSection] = useState(defaultSection);
  const [topic, setTopic] = useState('');
  const [scanMode, setScanMode] = useState<QrScanMode>('SINGLE_SCAN');
  const [strictTwoFrame, setStrictTwoFrame] = useState(false);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [buildingId, setBuildingId] = useState('');
  const [radiusMeters, setRadiusMeters] = useState('50');
  const [buildings, setBuildings] = useState<CampusBuildingDto[]>([]);

  const [detail, setDetail] = useState<TeacherSessionDetailDto | null>(null);
  const [todaySchedule, setTodaySchedule] = useState<{ dayOfWeek: string; currentTimeLabel: string; items: TeacherTodayScheduleItemDto[] } | null>(null);
  const [history, setHistory] = useState<QrSessionSummaryDto[]>([]);
  const [reviewTab, setReviewTab] = useState<'flagged' | 'scanned' | 'unscanned'>('unscanned');
  const [manualReason, setManualReason] = useState(MANUAL_REASONS[0]);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);

  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [qrProgressPct, setQrProgressPct] = useState(100);
  const [activeFrameLabel, setActiveFrameLabel] = useState<'SINGLE' | 'A' | 'B'>('SINGLE');
  const [currentPin, setCurrentPin] = useState('------');
  const [pinRemainingSec, setPinRemainingSec] = useState(20);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastRenderedRef = useRef<string>('');
  const lastTokenRef = useRef<{ slot: number; token: string } | null>(null);
  const lastPinRef = useRef<{ pinSlot: number; pin: string } | null>(null);

  // Helper to apply a single updated/added QrRecordDto locally without refetching the entire session.
  const applyRecordLocally = useCallback((prev: TeacherSessionDetailDto, updated: QrRecordDto): TeacherSessionDetailDto => {
    const exists = prev.records.some((r) => r.id === updated.id || r.studentId === updated.studentId);
    const nextRecords = exists
      ? prev.records.map((r) => (r.id === updated.id || r.studentId === updated.studentId ? updated : r))
      : [updated, ...prev.records];
    const spotSet = new Set(prev.session.spotCheckStudentIds);
    const nextPresent = nextRecords.filter((r) => r.status === 'PRESENT').length;
    const nextPending = nextRecords.filter((r) => r.status === 'PENDING_CHECKOUT').length;
    const nextAbsent = nextRecords.filter((r) => r.status === 'ABSENT').length;
    const nextFlagged = nextRecords.filter((r) =>
      r.flags.some((f) => f === 'OUTSIDE_RADIUS' || f === 'FLAGGED_PROXY' || f === 'GEO_UNAVAILABLE'),
    ).length;
    const nextProxy = nextRecords.filter((r) => r.flags.includes('FLAGGED_PROXY')).length;

    return {
      ...prev,
      session: {
        ...prev.session,
        presentCount: nextPresent,
        pendingCheckoutCount: nextPending,
        absentCount: nextAbsent,
        flaggedCount: nextFlagged,
        proxyCount: nextProxy,
      },
      records: nextRecords,
      spotCheckRecords: nextRecords.filter((r) => spotSet.has(r.studentId) || r.spotCheckStatus !== 'NONE'),
      flaggedRecords: nextRecords.filter((r) =>
        r.flags.some((f) => f === 'OUTSIDE_RADIUS' || f === 'FLAGGED_PROXY' || f === 'GEO_UNAVAILABLE' || f === 'MISSING_CHECKOUT'),
      ),
      unscannedStudents: prev.unscannedStudents.filter((s) => s.studentId !== updated.studentId),
    };
  }, []);

  // Pre-warm GPS on setup view so Start Live QR Session responds instantly.
  useEffect(() => {
    if (!detail) prewarmBrowserGps();
  }, [detail]);

  useEffect(() => {
    if (!courseId && (defaultCourseId || courses[0]?.id)) {
      setCourseId(defaultCourseId || courses[0].id);
    }
  }, [courseId, defaultCourseId, courses]);

  const applyScheduleSlot = useCallback((slot: TeacherTodayScheduleItemDto) => {
    setCourseId(slot.courseOfferingId);
    setSection(slot.section);
    setScanMode(slot.suggestedScanMode);
    if (slot.autoBuildingId) setBuildingId(slot.autoBuildingId);
    setRadiusMeters(String(slot.autoRadiusMeters));
  }, []);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [activeSession, bData, rep, sched] = await Promise.all([
        qrApiRequest<TeacherSessionDetailDto | null>('/attendance/sessions/active'),
        qrApiRequest<{ items: CampusBuildingDto[] }>('/attendance/buildings'),
        qrApiRequest<{ items: QrSessionSummaryDto[] }>('/attendance/reports/sessions?limit=25'),
        qrApiRequest<{ dayOfWeek: string; currentTimeLabel: string; items: TeacherTodayScheduleItemDto[] }>('/attendance/teacher/schedule').catch(() => null),
      ]);
      setDetail(activeSession);
      setBuildings(bData.items);
      if (bData.items.length > 0) setBuildingId((prev) => prev || bData.items[0].id);
      setHistory(rep.items);
      if (sched) {
        setTodaySchedule(sched);
        if (!activeSession && sched.items.length > 0) {
          const preferred = sched.items.find((s) => s.status === 'LIVE_NOW') ?? sched.items.find((s) => s.status === 'UPCOMING') ?? sched.items[0];
          if (preferred) applyScheduleSlot(preferred);
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load QR attendance state.');
    } finally {
      setLoading(false);
    }
  }, [applyScheduleSlot]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const refreshSession = useCallback(async (sessionId: string) => {
    try {
      const updated = await qrApiRequest<TeacherSessionDetailDto>(`/attendance/sessions/${sessionId}`);
      setDetail((prev) => ({
        ...updated,
        sessionSecret: updated.sessionSecret ?? prev?.sessionSecret,
      }));
    } catch {
      // Keep current snapshot on transient polling hiccup.
    }
  }, []);

  // Connect to existing authenticated WebSocket hub with exponential backoff reconnect and zero-refetch live updates.
  const activeSessionId = detail?.session.id ?? '';
  const activeSessionStatus = detail?.session.status ?? '';

  useEffect(() => {
    if (!activeSessionId || activeSessionStatus === 'SUBMITTED') return undefined;
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let retryDelay = 2000;
    let hadConnectedOnce = false;

    const connect = () => {
      if (closed) return;
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        ws = new WebSocket(`${protocol}://${window.location.host}/api/comm/ws`);
        ws.onopen = () => {
          if (closed) return;
          retryDelay = 2000;
          setWsConnected(true);
          if (hadConnectedOnce) {
            // Catch up on any scans missed during a temporary Wi-Fi drop.
            void refreshSession(activeSessionId);
          }
          hadConnectedOnce = true;
        };
        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(String(event.data)) as {
              event?: string;
              sessionId?: string;
              presentCount?: number;
              flaggedCount?: number;
              enrolledCount?: number;
              latestRecord?: {
                studentId: string;
                rollNumber: string;
                studentName: string;
                status: 'PRESENT' | 'ABSENT' | 'PENDING_CHECKOUT';
                flags: string[];
                distanceMeters: number | null;
              };
            };
            if (payload.sessionId !== activeSessionId) return;

            if (payload.event === 'attendance:scan' && payload.latestRecord) {
              // Incremental in-place update avoids a thundering herd of REST refetches during mass scans.
              const lr = payload.latestRecord;
              setDetail((prev) => {
                if (!prev || prev.session.id !== activeSessionId) return prev;
                const synthetic: QrRecordDto = {
                  id: `live-${lr.studentId}`,
                  sessionId: activeSessionId,
                  studentId: lr.studentId,
                  rollNumber: lr.rollNumber,
                  studentName: lr.studentName,
                  status: lr.status,
                  source: 'QR_SCAN',
                  checkInAt: new Date().toISOString(),
                  checkOutAt: null,
                  distanceMeters: lr.distanceMeters,
                  accuracyMeters: null,
                  mode: prev.session.strictTwoFrame ? 'TWO_FRAME' : 'STANDARD',
                  flags: lr.flags,
                  riskScore: lr.flags.includes('OUTSIDE_RADIUS') ? 50 : 0,
                  spotCheckStatus: 'NONE',
                  auditLog: [],
                };
                const existingIdx = prev.records.findIndex((r) => r.studentId === lr.studentId);
                const nextRecords = existingIdx >= 0
                  ? prev.records.map((r, i) => (i === existingIdx ? { ...r, status: lr.status, flags: lr.flags, distanceMeters: lr.distanceMeters } : r))
                  : [synthetic, ...prev.records];
                return {
                  ...prev,
                  session: {
                    ...prev.session,
                    presentCount: typeof payload.presentCount === 'number' ? payload.presentCount : nextRecords.length,
                    flaggedCount: typeof payload.flaggedCount === 'number' ? payload.flaggedCount : prev.session.flaggedCount,
                    enrolledCount: typeof payload.enrolledCount === 'number' ? payload.enrolledCount : prev.session.enrolledCount,
                  },
                  records: nextRecords,
                  unscannedStudents: prev.unscannedStudents.filter((s) => s.studentId !== lr.studentId),
                };
              });
            } else if (payload.event === 'attendance:locked' || payload.event === 'attendance:override') {
              void refreshSession(activeSessionId);
            }
          } catch {
            // Ignore non-JSON frames.
          }
        };
        ws.onclose = () => {
          if (closed) return;
          setWsConnected(false);
          const jitteredDelay = Math.round(retryDelay * (0.75 + Math.random() * 0.5));
          reconnectTimer = window.setTimeout(connect, jitteredDelay);
          retryDelay = Math.min(15_000, retryDelay * 2);
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();

    const fallbackTimer = window.setInterval(() => {
      if (!document.hidden && (!ws || ws.readyState !== WebSocket.OPEN)) {
        void refreshSession(activeSessionId);
      }
    }, 10_000);

    // Re-sync server time anchor & missed scans after laptop sleep/tab resume.
    let hiddenAtMs: number | null = null;
    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAtMs = Date.now();
      } else if (hiddenAtMs && Date.now() - hiddenAtMs > 30_000) {
        hiddenAtMs = null;
        void refreshSession(activeSessionId);
      } else {
        hiddenAtMs = null;
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      closed = true;
      window.clearInterval(fallbackTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [activeSessionId, activeSessionStatus, refreshSession]);

  // Client-side rotating QR & 6-digit PIN renderer (zero server polling).
  // Resets lastRenderedRef whenever returning to Live tab so the canvas never renders blank after switching tabs.
  const sessionSecret = detail?.sessionSecret ?? '';
  const isStrictTwoFrame = detail?.session.strictTwoFrame ?? false;
  const isPinEnabled = detail?.session.pinEnabled ?? false;

  useEffect(() => {
    if (subTab !== 'live' || activeSessionStatus !== 'ACTIVE' || !activeSessionId || !sessionSecret) return undefined;
    let cancelled = false;
    lastRenderedRef.current = '';

    const tick = async () => {
      const now = getSyncedServerNowMs();
      const offset = getClockOffsetMs();
      setClockOffsetMs((prev) => (prev === offset ? prev : offset));
      const slot = currentQrSlot(now);
      const elapsedInSlot = now % QR_SLOT_MS;
      setQrProgressPct(Math.max(0, Math.min(100, ((QR_SLOT_MS - elapsedInSlot) / QR_SLOT_MS) * 100)));

      let token = lastTokenRef.current?.slot === slot ? lastTokenRef.current.token : '';
      if (!token) {
        try {
          token = await generateLocalQrToken(activeSessionId, slot, sessionSecret);
          if (cancelled) return;
          lastTokenRef.current = { slot, token };
        } catch {
          return;
        }
      }

      let qrPayload = token;
      if (isStrictTwoFrame) {
        const frameIdx = Math.floor(now / TWO_FRAME_MS) % 2;
        const { frameA, frameB } = splitIntoTwoFrames(token, slot);
        qrPayload = frameIdx === 0 ? frameA : frameB;
        setActiveFrameLabel(frameIdx === 0 ? 'A' : 'B');
      } else {
        setActiveFrameLabel('SINGLE');
      }

      if (qrCanvasRef.current && lastRenderedRef.current !== qrPayload) {
        lastRenderedRef.current = qrPayload;
        void QRCode.toCanvas(qrCanvasRef.current, qrPayload, {
          width: 280,
          margin: 2,
          errorCorrectionLevel: 'M',
          color: { dark: '#171717', light: '#FFFFFF' },
        });
      }

      if (isPinEnabled) {
        const pinSlot = currentPinSlot(now);
        const pinElapsed = now % PIN_SLOT_MS;
        setPinRemainingSec(Math.ceil((PIN_SLOT_MS - pinElapsed) / 1000));
        if (lastPinRef.current?.pinSlot !== pinSlot) {
          const pin = await generateLocalPin(activeSessionId, pinSlot, sessionSecret);
          if (!cancelled) {
            lastPinRef.current = { pinSlot, pin };
            setCurrentPin(pin);
          }
        }
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 150);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [subTab, activeSessionStatus, activeSessionId, sessionSecret, isStrictTwoFrame, isPinEnabled]);

  const selectedCourse = courses.find((c) => c.id === courseId) ?? courses[0];

  async function handleStart(event: FormEvent) {
    event.preventDefault();
    if (!selectedCourse) return;
    setBusy(true);
    setError('');
    try {
      const gps = await getFastGpsSnapshot(1200);
      const started = await qrApiRequest<TeacherSessionDetailDto>('/attendance/sessions/start', {
        method: 'POST',
        body: JSON.stringify({
          courseOfferingId: selectedCourse.id,
          classId: selectedCourse.classId,
          section: section.trim().toUpperCase() || 'A',
          date: todayDateIso(),
          topic: topic.trim(),
          scanMode,
          strictTwoFrame,
          pinEnabled,
          buildingId: buildingId || undefined,
          radiusMeters: Number(radiusMeters) || 50,
          gps,
        }),
      });
      setDetail(started);
      lastRenderedRef.current = '';
      lastTokenRef.current = null;
      lastPinRef.current = null;
      onToast(
        started.session.locationRef.source === 'TEACHER_GPS'
          ? 'Live QR started with Teacher GPS locked.'
          : started.session.locationRef.source === 'BUILDING_FIXED'
            ? 'Live QR started using Building Fixed GPS fallback.'
            : 'Live QR started (no geofence coordinates configured).',
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to start QR session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLiveControl(patch: { strictTwoFrame?: boolean; pinEnabled?: boolean; phase?: 'CHECK_IN' | 'CHECK_OUT' }) {
    if (!detail) return;
    setBusy(true);
    setError('');
    try {
      const updated = await qrApiRequest<TeacherSessionDetailDto>(
        `/attendance/sessions/${detail.session.id}/controls`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      setDetail((prev) => ({ ...updated, sessionSecret: updated.sessionSecret ?? prev?.sessionSecret }));
      lastRenderedRef.current = '';
      onToast('Live session settings updated.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update session controls.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLock() {
    if (!detail) return;
    setBusy(true);
    setError('');
    try {
      const locked = await qrApiRequest<TeacherSessionDetailDto>(
        `/attendance/sessions/${detail.session.id}/lock`,
        { method: 'POST' },
      );
      setDetail(locked);
      onToast('QR invalidated. Review Random-3 spot-check & unscanned list before submitting.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to lock session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOverride(rec: QrRecordDto, action: 'VERIFY_SPOT_CHECK' | 'FLAG_PROXY' | 'MARK_PRESENT' | 'MARK_ABSENT', reason: string) {
    if (!detail) return;
    setBusy(true);
    setError('');
    try {
      const updated = await qrApiRequest<QrRecordDto>(`/attendance/records/${rec.id}/override`, {
        method: 'PATCH',
        body: JSON.stringify({ action, reason }),
      });
      setDetail((prev) => (prev ? applyRecordLocally(prev, updated) : prev));
      onToast(`${rec.studentName}: ${action.replaceAll('_', ' ')}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Override failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleManualAdd(studentId: string, fullName: string) {
    if (!detail) return;
    setBusy(true);
    setError('');
    try {
      const created = await qrApiRequest<QrRecordDto>(`/attendance/sessions/${detail.session.id}/manual-override`, {
        method: 'POST',
        body: JSON.stringify({ studentId, reason: manualReason }),
      });
      setDetail((prev) => (prev ? applyRecordLocally(prev, created) : prev));
      onToast(`Marked ${fullName} PRESENT (${manualReason}).`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Manual override failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalSubmit() {
    if (!detail) return;
    setBusy(true);
    setError('');
    try {
      const submitted = await qrApiRequest<TeacherSessionDetailDto>(
        `/attendance/sessions/${detail.session.id}/submit`,
        { method: 'POST' },
      );
      setDetail(submitted);
      setConfirmSubmitOpen(false);
      onToast('Attendance finalized & synced to Student Portal summaries.');
      const rep = await qrApiRequest<{ items: QrSessionSummaryDto[] }>('/attendance/reports/sessions?limit=25');
      setHistory(rep.items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Final submit failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="qr-mode-bar" role="tablist" aria-label="QR attendance views">
        <button
          type="button"
          className={`qr-mode-btn ${subTab === 'live' ? 'active' : ''}`}
          onClick={() => setSubTab('live')}
        >
          Live Session &amp; Review
        </button>
        <button
          type="button"
          className={`qr-mode-btn ${subTab === 'history' ? 'active' : ''}`}
          onClick={() => setSubTab('history')}
        >
          QR Session History ({history.length})
        </button>
      </div>

      {error && <InlineNotice tone="warning">{error}</InlineNotice>}

      {subTab === 'history' ? (
        <SectionBlock title="Recent QR Attendance Sessions" caption="Audit summary with outside-radius and proxy flag counts.">
          {history.length === 0 ? (
            <EmptyState title="No QR sessions yet" description="Start your first live QR attendance session from the Live tab." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Course</th>
                    <th>Class</th>
                    <th>Status</th>
                    <th>GPS Mode</th>
                    <th>Present / Total</th>
                    <th>Flags / Proxy</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {history.map((s) => (
                    <tr key={s.id}>
                      <td style={{ fontVariantNumeric: 'tabular-nums' }}>{s.date}</td>
                      <td><strong>{s.courseCode}</strong> · {s.courseTitle}</td>
                      <td>{s.classId}-{s.section}</td>
                      <td><StatusBadge tone={s.status === 'SUBMITTED' ? 'success' : s.status === 'ACTIVE' ? 'warning' : 'neutral'}>{s.status}</StatusBadge></td>
                      <td>{s.locationRef.source}</td>
                      <td style={{ fontVariantNumeric: 'tabular-nums' }}>{s.presentCount} / {s.enrolledCount}</td>
                      <td style={{ fontVariantNumeric: 'tabular-nums' }}>{s.flaggedCount} flag · {s.proxyCount} proxy</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-light"
                          onClick={() => {
                            void refreshSession(s.id);
                            setSubTab('live');
                          }}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      ) : loading ? (
        <SectionBlock title="Smart QR Attendance"><p style={{ fontSize: 13 }}>Loading session state…</p></SectionBlock>
      ) : !detail ? (
        <SectionBlock
          title="Start Live Anti-Proxy QR Session"
          caption="Select your course and class directly — QR codes rotate locally every 5 seconds with zero server polling."
        >
          {courses.length === 0 ? (
            <EmptyState title="No assigned courses" description="Course offerings assigned to you will appear here." />
          ) : (
            <form onSubmit={handleStart}>
              {todaySchedule && todaySchedule.items.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#76756F', marginBottom: 8 }}>
                    Today&apos;s Timetable ({todaySchedule.dayOfWeek} · {todaySchedule.currentTimeLabel} IST) — Auto-Synced
                  </div>
                  <div className="qr-spot-grid" style={{ marginBottom: 0 }}>
                    {todaySchedule.items.map((slot) => (
                      <button
                        key={slot.timetableSlotId}
                        type="button"
                        onClick={() => applyScheduleSlot(slot)}
                        className="qr-spot-card"
                        style={{
                          textAlign: 'left',
                          cursor: 'pointer',
                          borderLeftColor: slot.status === 'LIVE_NOW' ? '#B83232' : slot.status === 'UPCOMING' ? '#171717' : '#D9D8D2',
                          background: courseId === slot.courseOfferingId ? '#F6F5F0' : '#FFFFFF',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                          <strong style={{ fontSize: 13 }}>{slot.courseCode} · {slot.classId}</strong>
                          <StatusBadge tone={slot.status === 'LIVE_NOW' ? 'danger' : slot.status === 'UPCOMING' ? 'warning' : 'neutral'}>
                            {slot.status === 'LIVE_NOW' ? 'Live Now' : slot.status === 'UPCOMING' ? 'Upcoming' : 'Ended'}
                          </StatusBadge>
                        </div>
                        <div style={{ fontSize: 12, color: '#52524E', fontVariantNumeric: 'tabular-nums' }}>
                          {slot.startTime}–{slot.endTime} · Room {slot.room} · {slot.slotType.toUpperCase()}
                        </div>
                        {slot.autoBuildingName && (
                          <div style={{ fontSize: 11, color: '#76756F', marginTop: 2 }}>
                            Building fallback: {slot.autoBuildingName} ({slot.autoRadiusMeters}m)
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="qr-setup-grid">
                <div className="qr-col-6">
                  <FormField label="Course & Class">
                    <select className="input" value={courseId} onChange={(e) => setCourseId(e.target.value)} required>
                      {courses.map((c) => (
                        <option key={c.id} value={c.id}>{c.courseCode} — {c.title} ({c.classId})</option>
                      ))}
                    </select>
                  </FormField>
                </div>
                <div className="qr-col-4">
                  <FormField label="Topic / Lecture Note">
                    <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Unit 3 — B-Trees" />
                  </FormField>
                </div>
                <div className="qr-col-4">
                  <FormField label="Section">
                    <input className="input" value={section} onChange={(e) => setSection(e.target.value)} maxLength={16} />
                  </FormField>
                </div>
                <div className="qr-col-4">
                  <FormField label="Building Fallback (if GPS > 25m)">
                    <select className="input" value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                      <option value="">Auto-match department building</option>
                      {buildings.map((b) => (
                        <option key={b.id} value={b.id}>{b.code} — {b.name} ({b.defaultRadiusMeters}m)</option>
                      ))}
                    </select>
                  </FormField>
                </div>
                <div className="qr-col-4">
                  <FormField label="Geofence Radius (m)">
                    <input className="input" type="number" min={10} max={500} value={radiusMeters} onChange={(e) => setRadiusMeters(e.target.value)} />
                  </FormField>
                </div>
              </div>

              <div className="qr-toggle-list">
                <label className="qr-toggle-card">
                  <input type="checkbox" checked={strictTwoFrame} onChange={(e) => setStrictTwoFrame(e.target.checked)} />
                  <div>
                    <div className="qr-toggle-title">Strict 2-Frame Mode</div>
                    <div className="qr-toggle-desc">Splits QR into A/B halves flipping every 500ms. Single forwarded photos fail.</div>
                  </div>
                </label>
                <label className="qr-toggle-card">
                  <input type="checkbox" checked={pinEnabled} onChange={(e) => setPinEnabled(e.target.checked)} />
                  <div>
                    <div className="qr-toggle-title">6-Digit PIN Fallback</div>
                    <div className="qr-toggle-desc">Shows a rotating 20-second PIN for classrooms without projectors.</div>
                  </div>
                </label>
                <label className="qr-toggle-card">
                  <input
                    type="checkbox"
                    checked={scanMode === 'DUAL_SCAN'}
                    onChange={(e) => setScanMode(e.target.checked ? 'DUAL_SCAN' : 'SINGLE_SCAN')}
                  />
                  <div>
                    <div className="qr-toggle-title">Dual-Scan Lab Mode</div>
                    <div className="qr-toggle-desc">Requires both Check-In and Check-Out scans. Missing checkout auto-marks ABSENT.</div>
                  </div>
                </label>
              </div>

              <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Capturing GPS & Starting…' : 'Start Live QR Session'}
                </button>
              </div>
            </form>
          )}
        </SectionBlock>
      ) : detail.session.status === 'ACTIVE' ? (
        <SectionBlock
          title={`${detail.session.courseCode} — ${detail.session.courseTitle}`}
          caption={`${detail.session.classId}-${detail.session.section} · ${detail.session.date}${detail.session.scheduleRef?.scheduledStartTime ? ` · ${detail.session.scheduleRef.scheduledStartTime}–${detail.session.scheduleRef.scheduledEndTime}` : ''}${detail.session.scheduleRef?.room ? ` · Room ${detail.session.scheduleRef.room}` : ''}${detail.session.topic ? ` · ${detail.session.topic}` : ''}`}
          action={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                <span className={`qr-live-dot ${wsConnected ? '' : 'polling'}`} />
                {wsConnected ? 'Live WS' : 'Polling (10s)'}
              </span>
              <button type="button" className="btn btn-primary" onClick={() => void handleLock()} disabled={busy}>
                Lock Attendance
              </button>
            </div>
          }
        >
          <div className="qr-live-layout">
            <div className="qr-canvas-panel">
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 10, color: '#76756F' }}>
                {detail.session.scanMode === 'DUAL_SCAN'
                  ? `Phase: ${detail.session.phase === 'CHECK_OUT' ? 'CHECK-OUT SCAN' : 'CHECK-IN SCAN'}`
                  : 'Scan With CampusOS Camera'}
              </div>
              <div className="qr-canvas-frame">
                <canvas ref={qrCanvasRef} width={280} height={280} aria-label="Dynamic anti-proxy attendance QR code" />
              </div>
              {detail.session.strictTwoFrame && (
                <div>
                  <span className="qr-frame-pill">Strict 2-Frame · Frame {activeFrameLabel}</span>
                </div>
              )}
              <div className="qr-progress-track" aria-label="QR rotation timer">
                <div className="qr-progress-fill" style={{ width: `${qrProgressPct}%` }} />
              </div>
              <div style={{ fontSize: 11, color: '#76756F', marginTop: 6 }}>
                Opaque token rotates every 5 seconds locally
              </div>
              {Math.abs(clockOffsetMs) >= 3000 && (
                <div style={{ fontSize: 11, color: '#9A5B13', marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
                  Clock auto-synced to server (adjusted {clockOffsetMs > 0 ? '+' : ''}{(clockOffsetMs / 1000).toFixed(1)}s)
                </div>
              )}

              {detail.session.pinEnabled && (
                <div className="qr-pin-display">
                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#76756F' }}>
                    Fallback PIN · Rotates in {pinRemainingSec}s
                  </div>
                  <div className="qr-pin-code">{currentPin}</div>
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gap: 16 }}>
              <div className="stat-strip">
                <article className="stat-cell">
                  <div className="stat-label">Present / Enrolled</div>
                  <div className="stat-value tabular-nums">
                    {detail.session.presentCount + detail.session.pendingCheckoutCount} / {detail.session.enrolledCount}
                  </div>
                  <div className="stat-note">Live headcount</div>
                </article>
                <article className="stat-cell">
                  <div className="stat-label">Flagged Scans</div>
                  <div className="stat-value tabular-nums" style={{ color: detail.session.flaggedCount > 0 ? '#9A5B13' : undefined }}>
                    {detail.session.flaggedCount}
                  </div>
                  <div className="stat-note">Outside radius / No GPS</div>
                </article>
                <article className="stat-cell">
                  <div className="stat-label">Geofence Source</div>
                  <div className="stat-value" style={{ fontSize: 15 }}>
                    {detail.session.locationRef.source === 'TEACHER_GPS'
                      ? 'Teacher GPS Locked'
                      : detail.session.locationRef.source === 'BUILDING_FIXED'
                        ? 'Building Fallback'
                        : 'No Geofence'}
                  </div>
                  <div className="stat-note">
                    {detail.session.locationRef.radiusMeters}m soft-flag radius
                    {detail.session.locationRef.buildingName ? ` · ${detail.session.locationRef.buildingName}` : ''}
                  </div>
                </article>
              </div>

              <div className="qr-toggle-list">
                <label className="qr-toggle-card">
                  <input
                    type="checkbox"
                    checked={detail.session.strictTwoFrame}
                    disabled={busy}
                    onChange={(e) => void handleLiveControl({ strictTwoFrame: e.target.checked })}
                  />
                  <div>
                    <div className="qr-toggle-title">Strict 2-Frame (500ms A/B)</div>
                    <div className="qr-toggle-desc">Toggle on anytime to block single photos.</div>
                  </div>
                </label>
                <label className="qr-toggle-card">
                  <input
                    type="checkbox"
                    checked={detail.session.pinEnabled}
                    disabled={busy}
                    onChange={(e) => void handleLiveControl({ pinEnabled: e.target.checked })}
                  />
                  <div>
                    <div className="qr-toggle-title">6-Digit PIN Fallback (20s)</div>
                    <div className="qr-toggle-desc">Read aloud if projector isn&apos;t visible.</div>
                  </div>
                </label>
              </div>

              {detail.session.scanMode === 'DUAL_SCAN' && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>Lab Scan Phase:</span>
                  <button
                    type="button"
                    className={`btn ${detail.session.phase === 'CHECK_IN' ? 'btn-primary' : 'btn-light'}`}
                    disabled={busy}
                    onClick={() => void handleLiveControl({ phase: 'CHECK_IN' })}
                  >
                    Check-In
                  </button>
                  <button
                    type="button"
                    className={`btn ${detail.session.phase === 'CHECK_OUT' ? 'btn-primary' : 'btn-light'}`}
                    disabled={busy}
                    onClick={() => void handleLiveControl({ phase: 'CHECK_OUT' })}
                  >
                    Switch to Check-Out
                  </button>
                </div>
              )}

              <div>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#76756F', marginBottom: 8 }}>
                  Recent Live Scans ({detail.records.length})
                </div>
                {detail.records.length === 0 ? (
                  <EmptyState title="Waiting for students to scan…" description="Scanned students appear here in real time." />
                ) : (
                  <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto' }}>
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Roll No</th>
                          <th>Student</th>
                          <th>Status</th>
                          <th>Distance</th>
                          <th>Flags</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.records.slice(0, 20).map((r) => (
                          <tr key={r.id}>
                            <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.rollNumber}</td>
                            <td>{r.studentName}</td>
                            <td><StatusBadge tone={r.status === 'PRESENT' ? 'success' : 'warning'}>{r.status}</StatusBadge></td>
                            <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                              {r.distanceMeters !== null ? `${r.distanceMeters} m` : '—'}
                            </td>
                            <td>
                              <div className="qr-flag-row">
                                {r.flags.length === 0 ? <span style={{ fontSize: 11, color: '#76756F' }}>Clean</span> : r.flags.map((f) => (
                                  <span key={f} className={`qr-flag-tag ${flagTone(f)}`}>{formatQrFlag(f)}</span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </SectionBlock>
      ) : (
        <SectionBlock
          title={`Review: ${detail.session.courseCode} — ${detail.session.classId}-${detail.session.section}`}
          caption={`Status: ${detail.session.status} · ${detail.session.date} · Present ${detail.session.presentCount} · Absent ${detail.session.absentCount} · Flagged ${detail.session.flaggedCount}`}
          action={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {detail.session.status === 'LOCKED' && (
                <button type="button" className="btn btn-primary" onClick={() => setConfirmSubmitOpen(true)} disabled={busy}>
                  Final Submit Attendance
                </button>
              )}
              {detail.session.status === 'SUBMITTED' && (
                <button type="button" className="btn btn-light" onClick={() => setDetail(null)}>
                  Start New Session
                </button>
              )}
            </div>
          }
        >
          {/* Random-3 Spot-Check Cards */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#76756F', marginBottom: 8 }}>
              Random-3 Risk-Based Spot-Check (Call Out in Class)
            </div>
            {detail.spotCheckRecords.length === 0 ? (
              <InlineNotice tone="info">No scanned students to spot-check.</InlineNotice>
            ) : (
              <div className="qr-spot-grid">
                {detail.spotCheckRecords.map((r) => (
                  <div key={r.id} className={`qr-spot-card ${r.spotCheckStatus === 'VERIFIED' ? 'verified' : ''}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <strong style={{ fontSize: 14 }}>{r.studentName}</strong>
                      <StatusBadge tone={r.spotCheckStatus === 'VERIFIED' ? 'success' : r.spotCheckStatus === 'FLAGGED_PROXY' ? 'danger' : 'warning'}>
                        {r.spotCheckStatus}
                      </StatusBadge>
                    </div>
                    <div style={{ fontSize: 12, color: '#52524E', fontVariantNumeric: 'tabular-nums', marginBottom: 8 }}>
                      {r.rollNumber} · Risk {r.riskScore} · {r.distanceMeters !== null ? `${r.distanceMeters}m` : 'No GPS'}
                    </div>
                    <div className="qr-flag-row" style={{ marginBottom: 10 }}>
                      {r.flags.map((f) => (
                        <span key={f} className={`qr-flag-tag ${flagTone(f)}`}>{formatQrFlag(f)}</span>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-light"
                        disabled={busy}
                        onClick={() => void handleOverride(r, 'VERIFY_SPOT_CHECK', 'Verified physically during spot-check')}
                      >
                        Verified
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ color: '#B83232', borderColor: '#B83232' }}
                        disabled={busy}
                        onClick={() => void handleOverride(r, 'FLAG_PROXY', 'Not physically present during spot-check')}
                      >
                        Mark Proxy
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="qr-mode-bar">
            <button type="button" className={`qr-mode-btn ${reviewTab === 'unscanned' ? 'active' : ''}`} onClick={() => setReviewTab('unscanned')}>
              Not Scanned ({detail.unscannedStudents.length})
            </button>
            <button type="button" className={`qr-mode-btn ${reviewTab === 'flagged' ? 'active' : ''}`} onClick={() => setReviewTab('flagged')}>
              GPS Flagged ({detail.flaggedRecords.length})
            </button>
            <button type="button" className={`qr-mode-btn ${reviewTab === 'scanned' ? 'active' : ''}`} onClick={() => setReviewTab('scanned')}>
              All Records ({detail.records.length})
            </button>
          </div>

          {reviewTab === 'unscanned' && (
            <div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Quick Reason:</span>
                <select className="input" style={{ maxWidth: 280 }} value={manualReason} onChange={(e) => setManualReason(e.target.value)}>
                  {MANUAL_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              {detail.unscannedStudents.length === 0 ? (
                <EmptyState title="All enrolled students accounted for" description="Every student has a record in this session." />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th>Roll No</th><th>Student ID</th><th>Name</th><th style={{ textAlign: 'right' }}>Manual Override</th></tr>
                    </thead>
                    <tbody>
                      {detail.unscannedStudents.map((s) => (
                        <tr key={s.studentId}>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>{s.rollNumber}</td>
                          <td>{s.studentId}</td>
                          <td>{s.fullName}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn btn-light"
                              disabled={busy}
                              onClick={() => void handleManualAdd(s.studentId, s.fullName)}
                            >
                              + Mark Present
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {reviewTab === 'flagged' && (
            detail.flaggedRecords.length === 0 ? (
              <EmptyState title="No flagged scans" description="All scans passed geofence and timing checks cleanly." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Roll No</th><th>Student</th><th>Status</th><th>Distance</th><th>Flags</th><th style={{ textAlign: 'right' }}>Action</th></tr>
                  </thead>
                  <tbody>
                    {detail.flaggedRecords.map((r) => (
                      <tr key={r.id}>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.rollNumber}</td>
                        <td>{r.studentName}</td>
                        <td><StatusBadge tone={r.status === 'PRESENT' ? 'success' : 'danger'}>{r.status}</StatusBadge></td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.distanceMeters !== null ? `${r.distanceMeters} m` : 'No GPS'}</td>
                        <td>
                          <div className="qr-flag-row">
                            {r.flags.map((f) => <span key={f} className={`qr-flag-tag ${flagTone(f)}`}>{formatQrFlag(f)}</span>)}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button type="button" className="btn btn-light" disabled={busy} onClick={() => void handleOverride(r, 'MARK_PRESENT', 'Confirmed present in class')} style={{ marginRight: 6 }}>Keep Present</button>
                          <button type="button" className="btn" style={{ color: '#B83232' }} disabled={busy} onClick={() => void handleOverride(r, 'FLAG_PROXY', 'Confirmed proxy / absent')}>Mark Proxy</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {reviewTab === 'scanned' && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Roll No</th><th>Student</th><th>Source</th><th>Status</th><th>Flags</th><th>Audit Count</th><th style={{ textAlign: 'right' }}>Toggle</th></tr>
                </thead>
                <tbody>
                  {detail.records.map((r) => (
                    <tr key={r.id}>
                      <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.rollNumber}</td>
                      <td>{r.studentName}</td>
                      <td>{r.source}</td>
                      <td><StatusBadge tone={r.status === 'PRESENT' ? 'success' : r.status === 'PENDING_CHECKOUT' ? 'warning' : 'danger'}>{r.status}</StatusBadge></td>
                      <td>
                        <div className="qr-flag-row">
                          {r.flags.map((f) => <span key={f} className={`qr-flag-tag ${flagTone(f)}`}>{formatQrFlag(f)}</span>)}
                        </div>
                      </td>
                      <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.auditLog.length}</td>
                      <td style={{ textAlign: 'right' }}>
                        {r.status === 'PRESENT' ? (
                          <button type="button" className="btn" disabled={busy} onClick={() => void handleOverride(r, 'MARK_ABSENT', 'Teacher correction')}>Set Absent</button>
                        ) : (
                          <button type="button" className="btn btn-light" disabled={busy} onClick={() => void handleOverride(r, 'MARK_PRESENT', 'Teacher correction')}>Set Present</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionBlock>
      )}

      {confirmSubmitOpen && detail && (
        <DialogModal
          variant="fast"
          title="Final Submit Attendance"
          subtitle={`${detail.session.courseCode} · ${detail.session.classId}-${detail.session.section} · ${detail.session.date}`}
          onClose={() => setConfirmSubmitOpen(false)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => setConfirmSubmitOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleFinalSubmit()}>
                {busy ? 'Submitting…' : 'Confirm & Sync Summaries'}
              </button>
            </>
          }
        >
          <p style={{ fontSize: 13, lineHeight: 1.5 }}>
            Final submission will mark <strong>{detail.unscannedStudents.length}</strong> unscanned students as <strong>ABSENT</strong>,
            convert any incomplete Dual-Scan check-ins to <strong>ABSENT (MISSING_CHECKOUT)</strong>, and sync totals to Student &amp; Parent portals.
          </p>
        </DialogModal>
      )}
    </div>
  );
}
