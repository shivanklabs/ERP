/**
 * Purpose: Pure isomorphic constants, opaque QR token formatters/parsers, Strict 2-Frame split/reassembly,
 * Haversine distance calculation, and Random-3 risk-based spot-check selection.
 */

export const QR_SLOT_MS = 5000;
export const PIN_SLOT_MS = 20000;
export const TWO_FRAME_MS = 500;
export const DEFAULT_RADIUS_METERS = 50;
export const TEACHER_GPS_MAX_ACCURACY_METERS = 25;
export const POOR_GPS_ACCURACY_METERS = 50;
export const LAST_SECONDS_WINDOW_MS = 10_000;
export const QR_TOKEN_PREFIX = 'erp1';
export const QR_SIG_HEX_LENGTH = 12;

export type QrFlag =
  | 'OUTSIDE_RADIUS'
  | 'GEO_UNAVAILABLE'
  | 'POOR_GPS_ACCURACY'
  | 'LAST_10S_SCAN'
  | 'FLAGGED_PROXY'
  | 'SPOT_CHECK_VERIFIED'
  | 'MISSING_CHECKOUT'
  | 'MANUAL_ADDED';

export interface ParsedOpaqueToken {
  sessionId: string;
  slot: number;
  sig: string;
}

export interface ParsedTwoFrameChunk {
  frame: 'A' | 'B';
  slot: number;
  part: string;
}

export interface SpotCheckCandidate {
  id: string;
  studentId: string;
  flags: string[];
  checkInAt: Date | string | null;
  accuracyMeters: number | null;
}

export interface ScoredSpotCheckCandidate {
  id: string;
  studentId: string;
  riskScore: number;
  scannedInLast10s: boolean;
  poorAccuracy: boolean;
}

/**
 * Purpose: Compute the current 5-second QR rotation slot index from epoch milliseconds.
 * Inputs: Optional epoch ms (defaults to Date.now()).
 * Outputs: Integer slot index.
 * Side Effects: None.
 */
export function currentQrSlot(nowMs = Date.now()): number {
  return Math.floor(nowMs / QR_SLOT_MS);
}

/**
 * Purpose: Compute the current 20-second PIN rotation slot index from epoch milliseconds.
 * Inputs: Optional epoch ms (defaults to Date.now()).
 * Outputs: Integer PIN slot index.
 * Side Effects: None.
 */
export function currentPinSlot(nowMs = Date.now()): number {
  return Math.floor(nowMs / PIN_SLOT_MS);
}

/**
 * Purpose: Format an opaque QR token string with no readable subject, URL, or JSON.
 * Inputs: sessionId (24-char hex), slot integer, and 12-char HMAC hex signature.
 * Outputs: Formatted opaque token string `erp1.<sessionId>.<slot>.<sig>`.
 * Side Effects: None.
 */
export function formatOpaqueToken(sessionId: string, slot: number, sig: string): string {
  return `${QR_TOKEN_PREFIX}.${sessionId}.${slot}.${sig.toLowerCase()}`;
}

/**
 * Purpose: Strictly parse an opaque QR token back into sessionId, slot, and signature.
 * Inputs: Raw scanned string.
 * Outputs: ParsedOpaqueToken or null when malformed.
 * Side Effects: None.
 */
export function parseOpaqueToken(raw: string): ParsedOpaqueToken | null {
  const parts = raw.trim().split('.');
  if (parts.length !== 4 || parts[0] !== QR_TOKEN_PREFIX) return null;
  const [, sessionId, slotStr, sig] = parts;
  if (!/^[a-f\d]{24}$/i.test(sessionId)) return null;
  if (!/^\d+$/.test(slotStr)) return null;
  if (!/^[a-f\d]{12}$/i.test(sig)) return null;
  const slot = Number(slotStr);
  if (!Number.isSafeInteger(slot) || slot < 0) return null;
  return { sessionId: sessionId.toLowerCase(), slot, sig: sig.toLowerCase() };
}

/**
 * Purpose: Split an opaque token into two alternating Strict 2-Frame chunks (`A:<slot>:<firstHalf>` and `B:<slot>:<secondHalf>`).
 * Inputs: Full opaque token and its slot number.
 * Outputs: Object containing frameA and frameB strings.
 * Side Effects: None.
 */
export function splitIntoTwoFrames(token: string, slot: number): { frameA: string; frameB: string } {
  const mid = Math.ceil(token.length / 2);
  return {
    frameA: `A:${slot}:${token.slice(0, mid)}`,
    frameB: `B:${slot}:${token.slice(mid)}`,
  };
}

/**
 * Purpose: Parse a single scanned Strict 2-Frame QR chunk.
 * Inputs: Raw scanned chunk string.
 * Outputs: ParsedTwoFrameChunk or null if not a valid A/B frame chunk.
 * Side Effects: None.
 */
export function parseTwoFrameChunk(raw: string): ParsedTwoFrameChunk | null {
  const trimmed = raw.trim();
  const match = /^([AB]):(\d+):(.+)$/.exec(trimmed);
  if (!match) return null;
  const frame = match[1] as 'A' | 'B';
  const slot = Number(match[2]);
  if (!Number.isSafeInteger(slot) || slot < 0) return null;
  return { frame, slot, part: match[3] };
}

/**
 * Purpose: Reassemble matching A and B frame chunks for the exact same time slot into the original opaque token.
 * Inputs: Frame A chunk and Frame B chunk.
 * Outputs: Reassembled opaque token string, or null if slots mismatch or result is invalid.
 * Side Effects: None.
 */
export function reassembleTwoFrames(
  chunkA: ParsedTwoFrameChunk,
  chunkB: ParsedTwoFrameChunk,
): string | null {
  if (chunkA.frame !== 'A' || chunkB.frame !== 'B') return null;
  if (chunkA.slot !== chunkB.slot) return null;
  const token = `${chunkA.part}${chunkB.part}`;
  const parsed = parseOpaqueToken(token);
  if (!parsed || parsed.slot !== chunkA.slot) return null;
  return token;
}

/**
 * Purpose: Compute great-circle Haversine distance in meters between two WGS-84 coordinates.
 * Inputs: lat1, lng1, lat2, lng2 in decimal degrees.
 * Outputs: Distance rounded to 1 decimal meter.
 * Side Effects: None.
 */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusMeters = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadiusMeters * c * 10) / 10;
}

/**
 * Purpose: Decide whether the session geofence uses TEACHER_GPS (accuracy <= 25m) or BUILDING_FIXED fallback.
 * Inputs: Optional teacher GPS accuracy in meters and optional fallback building flag.
 * Outputs: 'TEACHER_GPS' | 'BUILDING_FIXED' | 'NONE'.
 * Side Effects: None.
 */
export function resolveLocationRefSource(
  teacherAccuracyMeters: number | null | undefined,
  hasValidTeacherCoords: boolean,
  hasFallbackBuilding: boolean,
): 'TEACHER_GPS' | 'BUILDING_FIXED' | 'NONE' {
  if (
    hasValidTeacherCoords &&
    typeof teacherAccuracyMeters === 'number' &&
    Number.isFinite(teacherAccuracyMeters) &&
    teacherAccuracyMeters >= 0 &&
    teacherAccuracyMeters <= TEACHER_GPS_MAX_ACCURACY_METERS
  ) {
    return 'TEACHER_GPS';
  }
  if (hasFallbackBuilding) return 'BUILDING_FIXED';
  return 'NONE';
}

/**
 * Purpose: Compute risk score for a scanned attendance record at lock time.
 * Scoring: OUTSIDE_RADIUS (+50), scanned in last 10s before lock (+20), poor GPS accuracy > 50m (+10), plus small random jitter (0..5).
 * Inputs: Flags array, scannedInLast10s boolean, poorAccuracy boolean, optional jitter override for deterministic tests.
 * Outputs: Non-negative numeric score.
 * Side Effects: Uses Math.random() when jitter is not provided.
 */
export function computeRiskScore(input: {
  flags: string[];
  scannedInLast10s: boolean;
  poorAccuracy: boolean;
  jitter?: number;
}): number {
  let score = 0;
  if (input.flags.includes('OUTSIDE_RADIUS')) score += 50;
  if (input.scannedInLast10s) score += 20;
  if (input.poorAccuracy) score += 10;
  const jitter = typeof input.jitter === 'number' ? input.jitter : Math.random() * 5;
  return Math.round((score + Math.max(0, Math.min(5, jitter))) * 100) / 100;
}

/**
 * Purpose: Score all scanned students and auto-select up to `count` (default 3) Spot-Check students prioritizing highest risk scores plus random coverage.
 * Inputs: Array of scanned candidates, lock timestamp ms, desired count, and optional RNG function for deterministic testing.
 * Outputs: Object with all scored records and the selected subset (no duplicates).
 * Side Effects: None (pure when rng is supplied).
 */
export function selectRandomSpotCheck(
  candidates: SpotCheckCandidate[],
  lockedAtMs: number,
  count = 3,
  rng: () => number = Math.random,
): { scored: ScoredSpotCheckCandidate[]; selected: ScoredSpotCheckCandidate[] } {
  const scored: ScoredSpotCheckCandidate[] = candidates.map((c) => {
    const scanMs = c.checkInAt ? new Date(c.checkInAt).getTime() : 0;
    const scannedInLast10s = scanMs > 0 && lockedAtMs - scanMs >= 0 && lockedAtMs - scanMs <= LAST_SECONDS_WINDOW_MS;
    const poorAccuracy = typeof c.accuracyMeters === 'number' && c.accuracyMeters > POOR_GPS_ACCURACY_METERS;
    const riskScore = computeRiskScore({
      flags: c.flags,
      scannedInLast10s,
      poorAccuracy,
      jitter: rng() * 5,
    });
    return { id: c.id, studentId: c.studentId, riskScore, scannedInLast10s, poorAccuracy };
  });

  const ordered = [...scored].sort((a, b) => b.riskScore - a.riskScore);
  const selected: ScoredSpotCheckCandidate[] = [];
  const usedIds = new Set<string>();
  const target = Math.min(Math.max(0, count), ordered.length);

  // Pick up to 2 highest-risk students first, then fill remaining slot(s) randomly from the rest (or all top-risk if high risk).
  const guaranteedTop = Math.min(2, target);
  for (let i = 0; i < guaranteedTop; i += 1) {
    selected.push(ordered[i]);
    usedIds.add(ordered[i].id);
  }

  const remaining = ordered.filter((item) => !usedIds.has(item.id));
  while (selected.length < target && remaining.length > 0) {
    const pickIdx = Math.floor(rng() * remaining.length);
    const [picked] = remaining.splice(pickIdx, 1);
    if (picked) {
      selected.push(picked);
      usedIds.add(picked.id);
    }
  }

  return { scored, selected };
}

export interface ServerTimeAnchor {
  serverTimeMs: number;
  perfNowMs: number;
  rttMs: number;
  offsetMs: number;
}

const ANCHOR_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Purpose: Update a monotonic server-time anchor using RTT-midpoint compensation (Cristian's algorithm),
 * keeping lower-RTT samples to stay accurate across jittery or high-latency networks.
 * Inputs: Previous anchor (or null), serverTimeMs header value, request start/end monotonic ms, and local Date.now().
 * Outputs: Winning ServerTimeAnchor.
 * Side Effects: None.
 */
export function updateServerTimeAnchor(
  prev: ServerTimeAnchor | null,
  serverTimeMs: number,
  t0PerfMs: number,
  t1PerfMs: number,
  localWallNowMs: number,
): ServerTimeAnchor {
  const rttMs = Math.max(0, t1PerfMs - t0PerfMs);
  const estimatedServerNow = serverTimeMs + rttMs / 2;
  const candidate: ServerTimeAnchor = {
    serverTimeMs: estimatedServerNow,
    perfNowMs: t1PerfMs,
    rttMs,
    offsetMs: Math.round(estimatedServerNow - localWallNowMs),
  };

  if (!prev) return candidate;
  const anchorAgeMs = t1PerfMs - prev.perfNowMs;
  if (anchorAgeMs < 0 || anchorAgeMs > ANCHOR_MAX_AGE_MS) return candidate;
  if (rttMs <= prev.rttMs) return candidate;
  return prev;
}

/**
 * Purpose: Compute current estimated server epoch ms from the monotonic anchor (immune to OS wall-clock jumps mid-lecture).
 * Inputs: Active ServerTimeAnchor (or null), current performance.now(), and fallback Date.now().
 * Outputs: Estimated server epoch ms.
 * Side Effects: None.
 */
export function getSyncedNowMs(
  anchor: ServerTimeAnchor | null,
  currentPerfMs: number,
  fallbackWallNowMs: number,
): number {
  if (!anchor || currentPerfMs < anchor.perfNowMs) return fallbackWallNowMs;
  return anchor.serverTimeMs + (currentPerfMs - anchor.perfNowMs);
}
