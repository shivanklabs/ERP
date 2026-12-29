import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { buildSessionInvalidationPlan } from '../../../../shared/auth/backend/userSessionIndex.ts';
import {
  computeRiskScore,
  currentPinSlot,
  currentQrSlot,
  getSyncedNowMs,
  haversineMeters,
  parseOpaqueToken,
  parseTwoFrameChunk,
  reassembleTwoFrames,
  resolveLocationRefSource,
  selectRandomSpotCheck,
  splitIntoTwoFrames,
  updateServerTimeAnchor,
} from '../../shared/qrCrypto.ts';
import {
  buildQrToken,
  deriveSessionPin,
  generateSessionSecret,
  verifyQrToken,
  verifySessionPin,
} from '../src/cryptoService.ts';
import {
  getClockInTimeZone,
  matchBuildingForRoom,
  resolveTimetableSlotForNow,
} from '../src/timetableSync.ts';

const SAMPLE_SESSION_ID = '507f1f77bcf86cd799439011';

describe('Smart QR Attendance — Layer 1: Opaque Dynamic QR, 2-Frame & 20s PIN', () => {
  it('generates opaque erp1 token with no readable metadata and verifies current & previous slot only', () => {
    const secret = generateSessionSecret();
    assert.equal(secret.length, 64);

    const nowMs = 1_760_000_000_000;
    const slot = currentQrSlot(nowMs);
    const token = buildQrToken(SAMPLE_SESSION_ID, slot, secret);
    assert.match(token, /^erp1\.[a-f0-9]{24}\.\d+\.[a-f0-9]{12}$/);

    const parsed = parseOpaqueToken(token);
    assert.ok(parsed);
    assert.equal(parsed.sessionId, SAMPLE_SESSION_ID);
    assert.equal(parsed.slot, slot);

    // Current slot passes
    assert.equal(verifyQrToken(token, SAMPLE_SESSION_ID, secret, nowMs).valid, true);
    // Previous slot (slot - 1) passes
    const prevToken = buildQrToken(SAMPLE_SESSION_ID, slot - 1, secret);
    assert.equal(verifyQrToken(prevToken, SAMPLE_SESSION_ID, secret, nowMs).valid, true);
    // Older slot (slot - 2) rejected
    const expiredToken = buildQrToken(SAMPLE_SESSION_ID, slot - 2, secret);
    assert.equal(verifyQrToken(expiredToken, SAMPLE_SESSION_ID, secret, nowMs).valid, false);
    // Future slot rejected
    const futureToken = buildQrToken(SAMPLE_SESSION_ID, slot + 1, secret);
    assert.equal(verifyQrToken(futureToken, SAMPLE_SESSION_ID, secret, nowMs).valid, false);
    // Tampered signature rejected
    const tampered = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
    assert.equal(verifyQrToken(tampered, SAMPLE_SESSION_ID, secret, nowMs).valid, false);
    // Wrong sessionId rejected
    const OTHER_SESSION_ID = '000000000000000000000002';
    assert.equal(verifyQrToken(token, OTHER_SESSION_ID, secret, nowMs).valid, false);
  });

  it('splits token into Strict 2-Frame A/B chunks and rejects mismatched slots', () => {
    const secret = generateSessionSecret();
    const slot = currentQrSlot(1_760_000_000_000);
    const token = buildQrToken(SAMPLE_SESSION_ID, slot, secret);
    const { frameA, frameB } = splitIntoTwoFrames(token, slot);
    const chunkA = parseTwoFrameChunk(frameA);
    const chunkB = parseTwoFrameChunk(frameB);
    assert.ok(chunkA && chunkB);
    assert.equal(reassembleTwoFrames(chunkA, chunkB), token);

    const otherToken = buildQrToken(SAMPLE_SESSION_ID, slot - 1, secret);
    const otherB = parseTwoFrameChunk(splitIntoTwoFrames(otherToken, slot - 1).frameB);
    assert.ok(otherB);
    assert.equal(reassembleTwoFrames(chunkA, otherB), null);
  });

  it('derives zero-padded 6-digit PIN rotating every 20s and verifies current & previous window', () => {
    const secret = generateSessionSecret();
    const nowMs = 1_760_000_000_000;
    const pinSlot = currentPinSlot(nowMs);
    const pin = deriveSessionPin(SAMPLE_SESSION_ID, pinSlot, secret);
    const prevPin = deriveSessionPin(SAMPLE_SESSION_ID, pinSlot - 1, secret);
    const oldPin = deriveSessionPin(SAMPLE_SESSION_ID, pinSlot - 2, secret);

    assert.match(pin, /^\d{6}$/);
    assert.equal(verifySessionPin(pin, SAMPLE_SESSION_ID, secret, nowMs).valid, true);
    assert.equal(verifySessionPin(prevPin, SAMPLE_SESSION_ID, secret, nowMs).valid, true);
    if (oldPin !== pin && oldPin !== prevPin) {
      assert.equal(verifySessionPin(oldPin, SAMPLE_SESSION_ID, secret, nowMs).valid, false);
    }
    assert.equal(verifySessionPin('12ab56', SAMPLE_SESSION_ID, secret, nowMs).valid, false);
  });
});

describe('Smart QR Attendance — Layer 2: Hybrid Geofencing', () => {
  it('calculates accurate Haversine distance and applies 25m TEACHER_GPS threshold', () => {
    const distSame = haversineMeters(28.4595, 77.0266, 28.4595, 77.0266);
    assert.equal(distSame, 0);

    // ~111m north per 0.001 degree latitude
    const distNorth = haversineMeters(28.4595, 77.0266, 28.4605, 77.0266);
    assert.ok(distNorth > 105 && distNorth < 118, `expected ~111m, got ${distNorth}`);

    assert.equal(resolveLocationRefSource(18, true, true), 'TEACHER_GPS');
    assert.equal(resolveLocationRefSource(25, true, true), 'TEACHER_GPS');
    assert.equal(resolveLocationRefSource(30, true, true), 'BUILDING_FIXED');
    assert.equal(resolveLocationRefSource(null, false, true), 'BUILDING_FIXED');
    assert.equal(resolveLocationRefSource(40, true, false), 'NONE');
  });
});

describe('Smart QR Attendance — Layer 4: Risk Scoring & Random-3 Spot-Check', () => {
  it('scores risk factors accurately and selects up to 3 unique prioritized students', () => {
    const high = computeRiskScore({ flags: ['OUTSIDE_RADIUS'], scannedInLast10s: true, poorAccuracy: true, jitter: 0 });
    assert.equal(high, 80);

    const lockedAt = 1_760_000_100_000;
    const candidates = [
      { id: 'r1', studentId: 'S1', flags: [], checkInAt: new Date(lockedAt - 60_000), accuracyMeters: 10 },
      { id: 'r2', studentId: 'S2', flags: ['OUTSIDE_RADIUS'], checkInAt: new Date(lockedAt - 5_000), accuracyMeters: 60 },
      { id: 'r3', studentId: 'S3', flags: [], checkInAt: new Date(lockedAt - 4_000), accuracyMeters: 15 },
      { id: 'r4', studentId: 'S4', flags: [], checkInAt: new Date(lockedAt - 50_000), accuracyMeters: 12 },
      { id: 'r5', studentId: 'S5', flags: [], checkInAt: new Date(lockedAt - 40_000), accuracyMeters: 12 },
    ];

    const { selected } = selectRandomSpotCheck(candidates, lockedAt, 3, () => 0.1);
    assert.equal(selected.length, 3);
    assert.equal(new Set(selected.map((s) => s.id)).size, 3);
    assert.equal(selected[0].id, 'r2');
    assert.equal(selected[1].id, 'r3');

    // Fewer than 3 students returns all without error
    const small = selectRandomSpotCheck(candidates.slice(0, 2), lockedAt, 3, () => 0.5);
    assert.equal(small.selected.length, 2);
  });
});

describe('Smart QR Attendance — Clock Skew Sync (Cristian Monotonic Anchor)', () => {
  it('compensates +30s fast and -45s slow teacher clocks using RTT midpoint', () => {
    const serverTime = 1_767_000_000_000;
    const fastWall = serverTime + 30_000;
    const fastAnchor = updateServerTimeAnchor(null, serverTime, 1000, 1040, fastWall);
    // Midpoint adds 20ms RTT/2 -> estimatedServerNow = serverTime + 20
    assert.equal(getSyncedNowMs(fastAnchor, 1040, fastWall), serverTime + 20);
    assert.equal(Math.round(fastAnchor.offsetMs / 1000), -30);

    const slowWall = serverTime - 45_000;
    const slowAnchor = updateServerTimeAnchor(null, serverTime, 2000, 2100, slowWall);
    assert.equal(getSyncedNowMs(slowAnchor, 2100, slowWall), serverTime + 50);
    assert.equal(Math.round(slowAnchor.offsetMs / 1000), 45);
  });

  it('keeps lower-RTT anchor against noisy 2G spike and replaces expired (>10m) anchor', () => {
    const serverTime = 1_767_000_000_000;
    const clean = updateServerTimeAnchor(null, serverTime, 1000, 1040, serverTime); // 40ms RTT
    const noisy = updateServerTimeAnchor(clean, serverTime + 5000, 2000, 4500, serverTime + 5000); // 2500ms RTT
    assert.equal(noisy, clean);

    const afterExpiry = updateServerTimeAnchor(clean, serverTime + 620_000, 620_000, 620_500, serverTime + 620_000);
    assert.notEqual(afterExpiry, clean);
    assert.equal(afterExpiry.rttMs, 500);
  });

  it('advances monotonically via performance.now even if local Date.now jumps backwards', () => {
    const serverTime = 1_767_000_000_000;
    const anchor = updateServerTimeAnchor(null, serverTime, 500, 520, serverTime + 10_000);
    // Local wall clock jumped backwards by 60s, monotonic perf advanced 1000ms.
    const synced = getSyncedNowMs(anchor, 1520, serverTime - 60_000);
    assert.equal(synced, serverTime + 10 + 1000);
  });

  it('allows a +30s skewed teacher clock to produce valid server-accepted QR tokens after sync', () => {
    const secret = generateSessionSecret();
    const trueServerNow = 1_767_000_000_000;
    const skewedTeacherWall = trueServerNow + 30_000;
    const anchor = updateServerTimeAnchor(null, trueServerNow, 100, 160, skewedTeacherWall);
    const syncedNow = getSyncedNowMs(anchor, 160, skewedTeacherWall);
    const token = buildQrToken(SAMPLE_SESSION_ID, currentQrSlot(syncedNow), secret);
    assert.equal(verifyQrToken(token, SAMPLE_SESSION_ID, secret, trueServerNow).valid, true);
  });
});

describe('Smart QR Attendance — Automatic Timetable Sync (IST)', () => {
  it('uses IST weekday rather than UTC day at midnight crossover', () => {
    // 2026-12-29T20:00:00Z is Tuesday UTC, Wednesday 01:30 IST.
    const clock = getClockInTimeZone(new Date('2026-12-29T20:00:00Z'));
    assert.equal(clock.dayOfWeek, 'WED');
    assert.equal(clock.timeLabel, '01:30');
  });

  it('tracks live lecture + afternoon lab slots and reacts immediately to schedule changes', () => {
    const slots = [
      { _id: '1', classId: 'CSE-4A', semester: 4, dayOfWeek: 'WED', startTime: '10:00', endTime: '11:00', courseCode: 'CS301', courseTitle: 'DBMS', room: 'CS-204', slotType: 'lecture' },
      { _id: '2', classId: 'CSE-4A', semester: 4, dayOfWeek: 'WED', startTime: '14:00', endTime: '16:00', courseCode: 'CS301', courseTitle: 'DBMS Lab', room: 'LAB-102', slotType: 'lab' },
    ];
    // 10:15 IST (04:45 UTC) -> morning lecture LIVE_NOW, SINGLE_SCAN
    const morning = resolveTimetableSlotForNow(slots, new Date('2026-12-30T04:45:00Z'));
    assert.equal(morning.status, 'LIVE_NOW');
    assert.equal(morning.slot?.startTime, '10:00');
    assert.equal(morning.suggestedScanMode, 'SINGLE_SCAN');

    // 12:00 IST (06:30 UTC) -> afternoon lab UPCOMING, suggests DUAL_SCAN
    const midday = resolveTimetableSlotForNow(slots, new Date('2026-12-30T06:30:00Z'));
    assert.equal(midday.status, 'UPCOMING');
    assert.equal(midday.slot?.startTime, '14:00');
    assert.equal(midday.suggestedScanMode, 'DUAL_SCAN');

    // Simulate HOD rescheduling morning lecture to 11:30–12:30 -> instantly LIVE_NOW at 12:00 IST
    const rescheduled = [
      { ...slots[0], startTime: '11:30', endTime: '12:30' },
      slots[1],
    ];
    const afterChange = resolveTimetableSlotForNow(rescheduled, new Date('2026-12-30T06:30:00Z'));
    assert.equal(afterChange.status, 'LIVE_NOW');
    assert.equal(afterChange.slot?.startTime, '11:30');
  });

  it('auto-matches CampusBuilding from TimetableSlot roomPrefixes before falling back to department', () => {
    const buildings = [
      { id: 'b1', code: 'MAIN', name: 'Main Block', departmentId: 'd1', lat: 28.45, lng: 77.02, defaultRadiusMeters: 60, roomPrefixes: ['M-'], status: 'active' },
      { id: 'b2', code: 'CS-LAB', name: 'CS Lab Wing', departmentId: 'd1', lat: 28.46, lng: 77.03, defaultRadiusMeters: 40, roomPrefixes: ['LAB-'], status: 'active' },
    ];
    assert.equal(matchBuildingForRoom('LAB-204', buildings, 'd1')?.id, 'b2');
    assert.equal(matchBuildingForRoom('UNKNOWN-9', buildings, 'd1')?.id, 'b1');
    assert.equal(matchBuildingForRoom('UNKNOWN-9', buildings, 'd99'), null);
  });
});

describe('Batch 3 Regression — Guard, Session Index & Submit Idempotency', () => {
  it('mounts /api/attendance behind portalAvailabilityGuard(attendance) and uses pure indexed session invalidation', () => {
    const serverSrc = readFileSync(new URL('../../../../apps/api/src/server.ts', import.meta.url), 'utf8');
    const sessionAuthSrc = readFileSync(new URL('../../../../shared/auth/backend/sessionAuth.ts', import.meta.url), 'utf8');
    const wsHubSrc = readFileSync(new URL('../../../communication/backend/src/wsHub.ts', import.meta.url), 'utf8');
    assert.match(serverSrc, /app\.use\('\/api\/attendance',\s*portalAvailabilityGuard\('attendance'\),\s*createQrAttendanceRouter/);
    assert.match(serverSrc, /closeCommunicationWs\(\)/);
    assert.match(serverSrc, /db\.admin\(\)\.ping\(\)/);
    assert.match(serverSrc, /req\.session\?\.userId/);
    assert.doesNotMatch(sessionAuthSrc, /\$regex/);
    assert.match(wsHubSrc, /export function disconnectUserSockets\(/);
  });

  it('computes indexed session invalidation plan sparing the caller session', () => {
    const toDelete = buildSessionInvalidationPlan(['sid-1', 'sid-2', 'sid-2', 'sid-3', ''], 'sid-2');
    assert.deepEqual(toDelete, ['sid-1', 'sid-3']);
    const revokeAll = buildSessionInvalidationPlan(['sid-1', 'sid-2']);
    assert.deepEqual(revokeAll, ['sid-1', 'sid-2']);
  });

  it('guards submitQrSession with atomic LOCKED->SUBMITTED transition and withTransaction', () => {
    const svcSrc = readFileSync(new URL('../src/attendanceService.ts', import.meta.url), 'utf8');
    assert.match(svcSrc, /withTransaction\(/);
    assert.match(svcSrc, /findOneAndUpdate\(\s*\{\s*_id:\s*session\._id,\s*status:\s*'LOCKED'/);
  });
});
