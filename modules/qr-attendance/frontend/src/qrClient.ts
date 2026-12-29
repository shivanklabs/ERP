import {
  formatOpaqueToken,
  getSyncedNowMs,
  QR_SIG_HEX_LENGTH,
  updateServerTimeAnchor,
  type ServerTimeAnchor,
} from '../../shared/qrCrypto';

export interface GpsSnapshot {
  lat: number;
  lng: number;
  accuracy: number;
}

const DEVICE_TOKEN_KEY = 'campusos:qr-device-token';
const GPS_CACHE_TTL_MS = 25_000;

let cachedCsrfToken = '';
let cachedDeviceHashPromise: Promise<string> | null = null;
let cachedGps: { value: GpsSnapshot | null; capturedAt: number } | null = null;
let inFlightGpsPromise: Promise<GpsSnapshot | null> | null = null;
const cachedCryptoKeys = new Map<string, CryptoKey>();
let serverTimeAnchor: ServerTimeAnchor | null = null;

/**
 * Purpose: Return estimated server epoch ms anchored to monotonic performance.now() so teacher clock skew never invalidates QR/PIN slots.
 * Inputs: None.
 * Outputs: Epoch milliseconds synced to server.
 * Side Effects: None.
 */
export function getSyncedServerNowMs(): number {
  return getSyncedNowMs(serverTimeAnchor, performance.now(), Date.now());
}

/**
 * Purpose: Return the measured teacher-to-server clock offset in ms (estimatedServerNow - localWallClockMs).
 * Inputs: None.
 * Outputs: Rounded offset in ms (0 when not yet anchored).
 * Side Effects: None.
 */
export function getClockOffsetMs(): number {
  return serverTimeAnchor?.offsetMs ?? 0;
}

/**
 * Purpose: Convert a hex string to Uint8Array for Web Crypto HMAC key import.
 * Inputs: Even-length hex string.
 * Outputs: Uint8Array byte buffer.
 * Side Effects: None.
 */
function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const buffer = new ArrayBuffer(Math.floor(clean.length / 2));
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Purpose: Convert an ArrayBuffer to lowercase hexadecimal string.
 * Inputs: ArrayBuffer.
 * Outputs: Hex string.
 * Side Effects: None.
 */
function bytesToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Purpose: Return a cached Web Crypto HMAC CryptoKey for the session secret so 150ms QR ticks never re-import the key.
 * Inputs: 64-char hex sessionSecret.
 * Outputs: Promise<CryptoKey>.
 * Side Effects: Populates cachedCryptoKeys map (capped to last 4 keys).
 */
async function getOrImportHmacKey(secretHex: string): Promise<CryptoKey> {
  const existing = cachedCryptoKeys.get(secretHex);
  if (existing) return existing;
  const key = await crypto.subtle.importKey(
    'raw',
    hexToBytes(secretHex),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  if (cachedCryptoKeys.size >= 4) {
    const firstKey = cachedCryptoKeys.keys().next().value;
    if (firstKey) cachedCryptoKeys.delete(firstKey);
  }
  cachedCryptoKeys.set(secretHex, key);
  return key;
}

/**
 * Purpose: Compute HMAC-SHA256 locally in the teacher browser using cached Web Crypto key (zero server polling).
 * Inputs: 64-char hex sessionSecret and UTF-8 message string.
 * Outputs: Promise<ArrayBuffer> digest bytes.
 * Side Effects: None.
 */
async function hmacSha256(secretHex: string, message: string): Promise<ArrayBuffer> {
  const key = await getOrImportHmacKey(secretHex);
  return crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
}

/**
 * Purpose: Generate the rotating opaque QR token locally (`erp1.<sessionId>.<slot>.<sig12>`).
 * Inputs: sessionId, 5s slot integer, and ephemeral sessionSecret hex.
 * Outputs: Promise<string> opaque QR token.
 * Side Effects: None.
 */
export async function generateLocalQrToken(
  sessionId: string,
  slot: number,
  secretHex: string,
): Promise<string> {
  const digest = await hmacSha256(secretHex, `${sessionId.toLowerCase()}:${slot}`);
  const sig = bytesToHex(digest).slice(0, QR_SIG_HEX_LENGTH);
  return formatOpaqueToken(sessionId.toLowerCase(), slot, sig);
}

/**
 * Purpose: Derive the rotating 20-second 6-digit fallback PIN locally on the teacher device.
 * Inputs: sessionId, 20s pinSlot integer, and sessionSecret hex.
 * Outputs: Promise<string> 6-digit zero-padded numeric PIN.
 * Side Effects: None.
 */
export async function generateLocalPin(
  sessionId: string,
  pinSlot: number,
  secretHex: string,
): Promise<string> {
  const digest = await hmacSha256(secretHex, `${sessionId.toLowerCase()}:pin:${pinSlot}`);
  const view = new DataView(digest);
  const numeric = view.getUint32(0, false) % 1_000_000;
  return String(numeric).padStart(6, '0');
}

/**
 * Purpose: Build and cache a stable non-PII client device fingerprint (SHA-256 of persistent device UUID + browser signals) for one-device lock.
 * Inputs: None.
 * Outputs: Promise<string> 64-char hex SHA-256 hash.
 * Side Effects: Persists a random UUID in localStorage on first run and caches the promise in memory.
 */
export function getStableDeviceHash(): Promise<string> {
  if (cachedDeviceHashPromise) return cachedDeviceHashPromise;
  cachedDeviceHashPromise = (async () => {
    let deviceToken = '';
    try {
      deviceToken = window.localStorage.getItem(DEVICE_TOKEN_KEY) ?? '';
      if (!deviceToken) {
        deviceToken = typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        window.localStorage.setItem(DEVICE_TOKEN_KEY, deviceToken);
      }
    } catch {
      deviceToken = `ephemeral-${navigator.userAgent.length}-${screen.width}x${screen.height}`;
    }

    const screenBucket = `${Math.round(screen.width / 100) * 100}x${Math.round(screen.height / 100) * 100}`;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const raw = `${deviceToken}|${navigator.language || 'en'}|${screenBucket}|${tz}|${navigator.hardwareConcurrency || 0}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return bytesToHex(digest);
  })();
  return cachedDeviceHashPromise;
}

/**
 * Purpose: Request a best-effort high-accuracy geolocation reading and store it in the short-lived cache.
 * Inputs: Optional timeoutMs (default 5000ms).
 * Outputs: Promise<GpsSnapshot | null>.
 * Side Effects: Triggers browser geolocation permission prompt and updates cachedGps.
 */
export function captureBrowserGps(timeoutMs = 5000): Promise<GpsSnapshot | null> {
  if (inFlightGpsPromise) return inFlightGpsPromise;
  inFlightGpsPromise = new Promise<GpsSnapshot | null>((resolve) => {
    if (!('geolocation' in navigator)) {
      cachedGps = { value: null, capturedAt: Date.now() };
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const snap: GpsSnapshot = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        cachedGps = { value: snap, capturedAt: Date.now() };
        resolve(snap);
      },
      () => {
        cachedGps = { value: null, capturedAt: Date.now() };
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 15_000 },
    );
  }).finally(() => {
    inFlightGpsPromise = null;
  });
  return inFlightGpsPromise;
}

/**
 * Purpose: Pre-warm GPS coordinates in the background when the scanner modal or teacher setup screen opens so submissions fire immediately.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Starts a non-blocking captureBrowserGps call if cache is missing or stale.
 */
export function prewarmBrowserGps(): void {
  if (cachedGps && Date.now() - cachedGps.capturedAt < GPS_CACHE_TTL_MS) return;
  void captureBrowserGps(6000);
}

/**
 * Purpose: Return cached GPS immediately (<1ms) when fresh; otherwise wait at most maxWaitMs so 5s QR tokens never expire waiting on indoor GPS.
 * Inputs: Optional maxWaitMs (default 600ms).
 * Outputs: Promise<GpsSnapshot | null>.
 * Side Effects: May trigger a background GPS capture if stale.
 */
export async function getFastGpsSnapshot(maxWaitMs = 600): Promise<GpsSnapshot | null> {
  if (cachedGps && Date.now() - cachedGps.capturedAt < GPS_CACHE_TTL_MS) {
    return cachedGps.value;
  }
  const gpsPromise = captureBrowserGps(5000);
  const timeoutPromise = new Promise<GpsSnapshot | null>((resolve) => {
    window.setTimeout(() => resolve(cachedGps?.value ?? null), maxWaitMs);
  });
  return Promise.race([gpsPromise, timeoutPromise]);
}

async function fetchCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedCsrfToken) return cachedCsrfToken;
  const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' });
  const csrfBody = (await csrfRes.json().catch(() => ({}))) as { data?: { token?: string } };
  cachedCsrfToken = csrfBody.data?.token ?? '';
  return cachedCsrfToken;
}

/**
 * Purpose: Perform a CSRF-protected JSON request against /api/attendance/* caching CSRF in memory to cut slow-network mutation latency in half (auto-refreshes once on stale token).
 * Inputs: API path (starting with /attendance/...), RequestInit, and optional explicit CSRF token.
 * Outputs: Promise<T>.
 * Side Effects: Performs fetch() against the backend API and updates cachedCsrfToken.
 */
export async function qrApiRequest<T>(path: string, init: RequestInit = {}, explicitCsrf?: string): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (explicitCsrf) cachedCsrfToken = explicitCsrf;

  const execute = async (forceRefreshCsrf: boolean): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (isMutation) {
      const token = explicitCsrf && !forceRefreshCsrf ? explicitCsrf : await fetchCsrfToken(forceRefreshCsrf);
      if (token) headers.set('X-CSRF-Token', token);
    }
    const t0 = performance.now();
    const response = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
    const t1 = performance.now();
    const serverHeader = response.headers.get('X-Server-Time-Ms');
    if (serverHeader) {
      const serverTimeMs = Number(serverHeader);
      if (Number.isFinite(serverTimeMs) && serverTimeMs > 0) {
        serverTimeAnchor = updateServerTimeAnchor(serverTimeAnchor, serverTimeMs, t0, t1, Date.now());
      }
    }
    return response;
  };

  let res = await execute(false);
  let body = (await res.json().catch(() => ({}))) as { data?: T; error?: string; requestId?: string };

  // Retry exactly once if server reports an expired CSRF token.
  if (isMutation && res.status === 403 && (body.error ?? '').toLowerCase().includes('security token')) {
    res = await execute(true);
    body = (await res.json().catch(() => ({}))) as { data?: T; error?: string; requestId?: string };
  }

  if (!res.ok) {
    const msg = body.error || `Request failed (HTTP ${res.status}).`;
    throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
  }
  return body.data as T;
}

/**
 * Purpose: Render an appropriate human-readable label for a QR attendance flag code.
 * Inputs: Flag string.
 * Outputs: Concise label string.
 * Side Effects: None.
 */
export function formatQrFlag(flag: string): string {
  switch (flag) {
    case 'OUTSIDE_RADIUS': return 'Outside Radius';
    case 'GEO_UNAVAILABLE': return 'No GPS';
    case 'POOR_GPS_ACCURACY': return 'Low GPS Accuracy';
    case 'LAST_10S_SCAN': return 'Last 10s Scan';
    case 'FLAGGED_PROXY': return 'Proxy Flagged';
    case 'SPOT_CHECK_VERIFIED': return 'Spot-Check Verified';
    case 'MISSING_CHECKOUT': return 'Missing Check-Out';
    case 'MANUAL_ADDED': return 'Manual Add';
    default: return flag;
  }
}

export function todayDateIso(): string {
  return new Date().toISOString().slice(0, 10);
}
