import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import jsQR from 'jsqr';
import {
  DialogModal,
  FormField,
  InlineNotice,
  StatusBadge,
} from '../../../../shared/components/src';
import {
  parseOpaqueToken,
  parseTwoFrameChunk,
  reassembleTwoFrames,
  type ParsedTwoFrameChunk,
} from '../../shared/qrCrypto';
import type { MarkAttendanceResultDto, StudentActiveSessionDto } from '../../shared/types';
import {
  formatQrFlag,
  getFastGpsSnapshot,
  getStableDeviceHash,
  prewarmBrowserGps,
  qrApiRequest,
} from './qrClient';
import './qrAttendance.css';

const MAX_DECODE_DIM = 360;
const QR_HINT_SEEN_KEY = 'campusos:qr-feature-hint-seen:v1';

/**
 * Purpose: Read whether the one-time Student QR/PIN feature hint has already been seen or dismissed.
 */
function hasSeenQrFeatureHint(): boolean {
  try {
    return window.localStorage.getItem(QR_HINT_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Purpose: Persist dismissal of the one-time Student QR/PIN feature hint so it never nags after first view/login.
 */
function markQrFeatureHintSeen(): void {
  try {
    window.localStorage.setItem(QR_HINT_SEEN_KEY, '1');
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

/**
 * Purpose: Student live-camera-only QR attendance banner, Strict 2-Frame A/B scanner modal, optional 6-digit PIN fallback, and instant confirmation card.
 * Optimized for low-latency / indoor classrooms: pre-warms GPS & deviceHash, downsamples jsQR decode canvas to 360px, pauses polling in background tabs, and safely resumes camera scan loop after transient errors.
 * Shows the "New Feature" empty-state hint only once (auto-dismisses after 15s, on "Got it", on "Check Now", or on subsequent visits/logins). Live session banners always appear when active.
 * Strictly forbids gallery/image file upload (no <input type="file">).
 * Inputs: csrf token, optional onMarked callback, and optional openRequestTick counter to open the live Camera/PIN modal directly.
 * Outputs: Active session banners + always-openable camera/PIN scanner modal + confirmation card.
 * Side Effects: Accesses navigator.mediaDevices.getUserMedia, geolocation, localStorage device/hint tokens, and /api/attendance/* endpoints.
 */
export function StudentQrAttendanceView({
  csrf,
  onMarked,
  openRequestTick,
}: {
  csrf: string;
  onMarked?: () => void;
  openRequestTick?: number;
}) {
  const [sessions, setSessions] = useState<StudentActiveSessionDto[]>([]);
  const [showFeatureHint, setShowFeatureHint] = useState<boolean>(() => !hasSeenQrFeatureHint());
  const [checkingNow, setCheckingNow] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanTarget, setScanTarget] = useState<StudentActiveSessionDto | null>(null);
  const [selectedPinSessionId, setSelectedPinSessionId] = useState('');
  const [mode, setMode] = useState<'camera' | 'pin'>('camera');
  const [pinInput, setPinInput] = useState('');
  const [frameA, setFrameA] = useState<ParsedTwoFrameChunk | null>(null);
  const [frameB, setFrameB] = useState<ParsedTwoFrameChunk | null>(null);
  const [cameraError, setCameraError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<MarkAttendanceResultDto | null>(null);
  const [scanRetryTick, setScanRetryTick] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const submittedOnceRef = useRef(false);
  const frameARef = useRef<ParsedTwoFrameChunk | null>(null);
  const frameBRef = useRef<ParsedTwoFrameChunk | null>(null);

  const loadActive = useCallback(async (): Promise<StudentActiveSessionDto[] | null> => {
    if (document.hidden) return null;
    try {
      const res = await qrApiRequest<{ items: StudentActiveSessionDto[] }>('/attendance/student/active');
      setSessions(res.items);
      return res.items;
    } catch {
      // Keep last known sessions during temporary network blip instead of flashing empty banner.
      return null;
    }
  }, []);

  // Mark one-time feature hint as seen once shown & auto-hide it after 15s so it never nags across sessions.
  useEffect(() => {
    if (!showFeatureHint) return;
    markQrFeatureHintSeen();
    const timer = window.setTimeout(() => {
      setShowFeatureHint(false);
    }, 15_000);
    return () => window.clearTimeout(timer);
  }, [showFeatureHint]);

  const dismissFeatureHint = useCallback(() => {
    markQrFeatureHintSeen();
    setShowFeatureHint(false);
  }, []);

  const openScanner = useCallback((target: StudentActiveSessionDto | null, initialMode: 'camera' | 'pin' = 'camera') => {
    submittedOnceRef.current = false;
    frameARef.current = null;
    frameBRef.current = null;
    setFrameA(null);
    setFrameB(null);
    setSubmitError('');
    setCameraError('');
    setPinInput('');
    setScanTarget(target);
    if (target) setSelectedPinSessionId(target.id);
    setMode(initialMode);
    setScannerOpen(true);
  }, []);

  const handleCheckNow = useCallback(async () => {
    markQrFeatureHintSeen();
    setShowFeatureHint(false);
    setCheckingNow(true);
    const items = await loadActive();
    setCheckingNow(false);
    const nextSession = items?.find(
      (s) => !(s.myRecord?.status === 'PRESENT' && (s.scanMode !== 'DUAL_SCAN' || Boolean(s.myRecord.checkOutAt))),
    ) ?? items?.[0] ?? null;
    openScanner(nextSession, 'camera');
  }, [loadActive, openScanner]);

  // Open the Camera/PIN modal immediately whenever a parent button increments openRequestTick.
  useEffect(() => {
    if (!openRequestTick) return;
    const nextSession = sessions.find(
      (s) => !(s.myRecord?.status === 'PRESENT' && (s.scanMode !== 'DUAL_SCAN' || Boolean(s.myRecord.checkOutAt))),
    ) ?? sessions[0] ?? null;
    openScanner(nextSession, 'camera');
    void loadActive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequestTick]);

  useEffect(() => {
    void loadActive();
    const timer = window.setInterval(() => {
      void loadActive();
    }, 15_000);
    const onVis = () => {
      if (!document.hidden) void loadActive();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [loadActive]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const resetFrames = useCallback(() => {
    frameARef.current = null;
    frameBRef.current = null;
    setFrameA(null);
    setFrameB(null);
  }, []);

  const closeScanner = useCallback(() => {
    stopCamera();
    setScannerOpen(false);
    setScanTarget(null);
    setPinInput('');
    resetFrames();
    setCameraError('');
    setSubmitError('');
    submittedOnceRef.current = false;
  }, [stopCamera, resetFrames]);

  const submitMark = useCallback(async (payload: {
    sessionId?: string;
    token?: string;
    pin?: string;
    twoFrameVerified?: boolean;
  }) => {
    if (submittedOnceRef.current) return;
    submittedOnceRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      // Use cached GPS immediately (max 600ms wait) so 5s rotating QR tokens never expire waiting on indoor GPS.
      const [deviceHash, gps] = await Promise.all([
        getStableDeviceHash(),
        getFastGpsSnapshot(600),
      ]);
      const result = await qrApiRequest<MarkAttendanceResultDto>('/attendance/mark', {
        method: 'POST',
        body: JSON.stringify({ ...payload, deviceHash, gps }),
      }, csrf);
      setConfirmation(result);
      closeScanner();
      void loadActive();
      onMarked?.();
    } catch (cause) {
      submittedOnceRef.current = false;
      resetFrames();
      setSubmitError(cause instanceof Error ? cause.message : 'Could not mark attendance.');
      // Resume live camera scan loop cleanly after a brief cooldown instead of freezing.
      if (payload.token) {
        window.setTimeout(() => setScanRetryTick((n) => n + 1), 400);
      }
    } finally {
      setSubmitting(false);
    }
  }, [csrf, closeScanner, loadActive, onMarked, resetFrames]);

  // Pre-warm GPS & deviceHash as soon as the scanner modal opens.
  useEffect(() => {
    if (!scannerOpen) return;
    prewarmBrowserGps();
    void getStableDeviceHash();
  }, [scannerOpen]);

  // Start rear camera strictly via getUserMedia and decode downsampled frames using jsQR (NO file upload!).
  useEffect(() => {
    if (!scannerOpen || mode !== 'camera') {
      stopCamera();
      return undefined;
    }
    let cancelled = false;
    let rafTimer: number | null = null;

    const scheduleNext = (delayMs = 90) => {
      if (!cancelled && !submittedOnceRef.current) {
        rafTimer = window.setTimeout(scanLoop, delayMs);
      }
    };

    const scanLoop = () => {
      if (cancelled || submittedOnceRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
        const scale = Math.min(1, MAX_DECODE_DIM / Math.max(video.videoWidth, video.videoHeight));
        const w = Math.max(1, Math.round(video.videoWidth * scale));
        const h = Math.max(1, Math.round(video.videoHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const decoded = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
          if (decoded?.data) {
            const raw = decoded.data.trim();
            const chunk = parseTwoFrameChunk(raw);
            if (chunk) {
              if (chunk.frame === 'A') {
                frameARef.current = chunk;
                setFrameA(chunk);
                if (frameBRef.current && frameBRef.current.slot !== chunk.slot) {
                  frameBRef.current = null;
                  setFrameB(null);
                }
              } else {
                frameBRef.current = chunk;
                setFrameB(chunk);
                if (frameARef.current && frameARef.current.slot !== chunk.slot) {
                  frameARef.current = null;
                  setFrameA(null);
                }
              }
              if (frameARef.current && frameBRef.current && frameARef.current.slot === frameBRef.current.slot) {
                const token = reassembleTwoFrames(frameARef.current, frameBRef.current);
                if (token) {
                  void submitMark({ token, twoFrameVerified: true });
                  return;
                }
              }
            } else {
              const full = parseOpaqueToken(raw);
              if (full) {
                void submitMark({ token: raw, twoFrameVerified: false });
                return;
              }
            }
          }
        }
      }
      scheduleNext(90);
    };

    const start = async () => {
      setCameraError('');
      if (streamRef.current && videoRef.current) {
        scheduleNext(120);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera is unavailable on this browser/connection. Use HTTPS or localhost, or enter the 6-digit PIN if enabled.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 640 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        scheduleNext(150);
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('No camera detected on this device. Use the 6-digit PIN option instead.');
        } else if (name === 'NotReadableError') {
          setCameraError('Camera is busy in another app. Close it and retry, or use the 6-digit PIN.');
        } else {
          setCameraError('Camera permission denied. Allow camera access to scan live classroom QR codes.');
        }
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (rafTimer !== null) window.clearTimeout(rafTimer);
    };
  }, [scannerOpen, mode, scanRetryTick, stopCamera, submitMark]);

  // Stop camera tracks strictly on unmount / modal close.
  useEffect(() => () => stopCamera(), [stopCamera]);

  const pinEnabledSessions = sessions.filter((s) => s.pinEnabled);
  const activePinSessionId =
    pinEnabledSessions.find((s) => s.id === selectedPinSessionId)?.id ??
    (scanTarget?.pinEnabled ? scanTarget.id : '') ??
    pinEnabledSessions[0]?.id ??
    '';

  async function handlePinSubmit(event: FormEvent) {
    event.preventDefault();
    const targetId = activePinSessionId || pinEnabledSessions[0]?.id || '';
    if (!targetId) {
      setSubmitError('No active PIN lecture found right now. Refresh live sessions or scan the QR code.');
      return;
    }
    await submitMark({ sessionId: targetId, pin: pinInput.trim() });
  }

  return (
    <div>
      {confirmation && (
        <div className="qr-confirm-card" role="status">
          <div className="qr-confirm-title">
            {confirmation.status === 'PENDING_CHECKOUT' ? 'Check-In Recorded — Check-Out Required' : 'Attendance Marked PRESENT'}
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.55 }}>
            <strong>{confirmation.courseCode}</strong> — {confirmation.courseTitle} · {confirmation.date} ·{' '}
            {new Date(confirmation.markedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            {confirmation.updatedPercentage !== null && (
              <> · Updated attendance: <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{confirmation.updatedPercentage}%</strong> ({confirmation.attendedClasses}/{confirmation.totalClasses})</>
            )}
          </div>
          {confirmation.flags.length > 0 && (
            <div className="qr-flag-row" style={{ marginTop: 8 }}>
              {confirmation.flags.map((f) => (
                <span key={f} className="qr-flag-tag warn">{formatQrFlag(f)}</span>
              ))}
            </div>
          )}
          <button type="button" className="btn btn-light" style={{ marginTop: 10 }} onClick={() => setConfirmation(null)}>
            Dismiss
          </button>
        </div>
      )}

      {sessions.length === 0 && !confirmation && showFeatureHint && (
        <div className="qr-student-banner done" style={{ marginBottom: 0 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#52524E' }}>
              New Feature · Live QR / PIN Attendance
            </div>
            <div style={{ fontSize: 13, color: '#52524E', marginTop: 2 }}>
              Tap <strong>Open Scanner</strong> anytime to scan the live QR code or enter the 6-digit PIN from the classroom smart screen.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm btn-primary" disabled={checkingNow} onClick={() => void handleCheckNow()}>
              {checkingNow ? 'Opening…' : 'Check Now'}
            </button>
            <button type="button" className="btn btn-sm" onClick={dismissFeatureHint}>
              Got it
            </button>
          </div>
        </div>
      )}

      {sessions.map((s) => {
        const isDone =
          s.myRecord?.status === 'PRESENT' && (s.scanMode !== 'DUAL_SCAN' || Boolean(s.myRecord.checkOutAt));
        const needsCheckout =
          s.scanMode === 'DUAL_SCAN' && s.phase === 'CHECK_OUT' && s.myRecord?.status === 'PENDING_CHECKOUT';
        const awaitingCheckoutPhase =
          s.scanMode === 'DUAL_SCAN' && s.phase === 'CHECK_IN' && s.myRecord?.status === 'PENDING_CHECKOUT';

        return (
          <div key={s.id} className={`qr-student-banner ${isDone ? 'done' : ''}`}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: isDone ? '#1F6B4E' : '#B83232' }}>
                {isDone ? 'Marked Present' : needsCheckout ? 'Dual-Scan Check-Out Open' : 'Live Attendance Open'}
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                {s.courseCode} — {s.courseTitle}
              </div>
              <div style={{ fontSize: 12, color: '#52524E', marginTop: 2 }}>
                {s.teacherName} · {s.classId}-{s.section}{s.topic ? ` · ${s.topic}` : ''}
                {s.strictTwoFrame ? ' · Strict 2-Frame' : ''}
              </div>
            </div>
            <div>
              {isDone ? (
                <StatusBadge tone="success">Present</StatusBadge>
              ) : awaitingCheckoutPhase ? (
                <StatusBadge tone="warning">Checked In (Wait for Check-Out)</StatusBadge>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => openScanner(s, 'camera')}
                >
                  {needsCheckout ? 'Scan Check-Out QR' : 'Mark Attendance'}
                </button>
              )}
            </div>
          </div>
        );
      })}

      {scannerOpen && (
        <DialogModal
          variant="fast"
          title={scanTarget ? `${scanTarget.courseCode} — Mark Attendance` : 'Scan QR / Enter 6-Digit PIN'}
          subtitle="Live camera scanner or rotating classroom PIN. Gallery uploads are disabled."
          onClose={closeScanner}
        >
          <div className="qr-mode-bar" style={{ marginBottom: 12 }}>
            <button type="button" className={`qr-mode-btn ${mode === 'camera' ? 'active' : ''}`} onClick={() => setMode('camera')}>
              Live Camera QR
            </button>
            <button type="button" className={`qr-mode-btn ${mode === 'pin' ? 'active' : ''}`} onClick={() => setMode('pin')}>
              6-Digit PIN
            </button>
          </div>

          {submitError && <InlineNotice tone="error">{submitError}</InlineNotice>}

          {mode === 'camera' ? (
            <div>
              {cameraError ? (
                <InlineNotice tone="warning">{cameraError}</InlineNotice>
              ) : (
                <>
                  <div className="qr-scanner-box">
                    <video ref={videoRef} className="qr-scanner-video" muted playsInline />
                    <div className="qr-scanner-reticle" />
                    <canvas ref={canvasRef} hidden />
                  </div>
                  {scanTarget?.strictTwoFrame && (
                    <div className="qr-twoframe-status">
                      <StatusBadge tone={frameA ? 'success' : 'neutral'}>Frame A {frameA ? 'OK' : 'Waiting'}</StatusBadge>
                      <StatusBadge tone={frameB ? 'success' : 'neutral'}>Frame B {frameB ? 'OK' : 'Waiting'}</StatusBadge>
                    </div>
                  )}
                  <div style={{ textAlign: 'center', fontSize: 12, color: '#52524E', marginTop: 10 }}>
                    {submitting
                      ? 'Verifying token & location…'
                      : scanTarget?.strictTwoFrame
                        ? 'Hold camera steady on the classroom screen until both Frame A and Frame B lock.'
                        : 'Point your phone camera directly at the live rotating QR code on the smart screen.'}
                  </div>
                </>
              )}
            </div>
          ) : (
            <form onSubmit={handlePinSubmit} style={{ display: 'grid', gap: 12 }}>
              {pinEnabledSessions.length === 0 ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  <InlineNotice tone="info">
                    No active PIN session detected for your class right now. If your teacher just enabled the 6-digit PIN, tap Refresh below — or switch to <strong>Live Camera QR</strong>.
                  </InlineNotice>
                  <button type="button" className="btn btn-sm" onClick={() => void loadActive()}>
                    Refresh Live Sessions
                  </button>
                </div>
              ) : (
                <>
                  {pinEnabledSessions.length > 1 && (
                    <FormField label="Select Lecture">
                      <select
                        className="input"
                        value={activePinSessionId}
                        onChange={(e) => setSelectedPinSessionId(e.target.value)}
                      >
                        {pinEnabledSessions.map((ps) => (
                          <option key={ps.id} value={ps.id}>
                            {ps.courseCode} — {ps.courseTitle} ({ps.classId})
                          </option>
                        ))}
                      </select>
                    </FormField>
                  )}
                  <FormField label="6-Digit Rotating Classroom PIN">
                    <input
                      className="input"
                      inputMode="numeric"
                      maxLength={6}
                      pattern="\d{6}"
                      placeholder="000000"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      style={{ fontSize: 22, letterSpacing: '0.25em', fontVariantNumeric: 'tabular-nums', textAlign: 'center' }}
                      required
                    />
                  </FormField>
                  <button type="submit" className="btn btn-primary" disabled={submitting || pinInput.length !== 6}>
                    {submitting ? 'Verifying PIN…' : 'Submit PIN Attendance'}
                  </button>
                </>
              )}
            </form>
          )}
        </DialogModal>
      )}
    </div>
  );
}
