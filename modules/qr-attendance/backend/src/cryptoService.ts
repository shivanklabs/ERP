import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  currentPinSlot,
  currentQrSlot,
  formatOpaqueToken,
  parseOpaqueToken,
  QR_SIG_HEX_LENGTH,
} from '../../shared/qrCrypto.js';

/**
 * Purpose: Generate a cryptographically random 32-byte hex secret unique to one attendance session.
 * Inputs: None.
 * Outputs: 64-character lowercase hexadecimal string.
 * Side Effects: None.
 */
export function generateSessionSecret(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Purpose: Compute the truncated 12-hex-char HMAC-SHA256 signature for a session/slot pair.
 * Inputs: sessionId (24-char hex), integer 5s slot, and 64-char hex sessionSecret.
 * Outputs: 12-character lowercase hex signature.
 * Side Effects: None.
 */
export function signQrSlot(sessionId: string, slot: number, secretHex: string): string {
  const key = Buffer.from(secretHex, 'hex');
  return createHmac('sha256', key)
    .update(`${sessionId.toLowerCase()}:${slot}`)
    .digest('hex')
    .slice(0, QR_SIG_HEX_LENGTH);
}

/**
 * Purpose: Build a full opaque QR payload for a session and 5-second slot.
 * Inputs: sessionId, slot, secretHex.
 * Outputs: Opaque token `erp1.<sessionId>.<slot>.<sig12>`.
 * Side Effects: None.
 */
export function buildQrToken(sessionId: string, slot: number, secretHex: string): string {
  return formatOpaqueToken(sessionId.toLowerCase(), slot, signQrSlot(sessionId, slot, secretHex));
}

/**
 * Purpose: Constant-time string comparison guarding against HMAC timing attacks.
 * Inputs: Two ASCII hex strings.
 * Outputs: True if identical length and content.
 * Side Effects: None.
 */
function safeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Purpose: Validate an incoming opaque QR token against currentSlot and currentSlot - 1 using constant-time HMAC comparison.
 * Inputs: Raw token string, expected sessionId, sessionSecret hex, and optional epoch ms.
 * Outputs: Validation result with accepted slot or failure reason.
 * Side Effects: None.
 */
export function verifyQrToken(
  rawToken: string,
  expectedSessionId: string,
  secretHex: string,
  nowMs = Date.now(),
): { valid: boolean; slot: number | null; reason?: string } {
  const parsed = parseOpaqueToken(rawToken);
  if (!parsed) return { valid: false, slot: null, reason: 'Invalid QR token format.' };
  if (parsed.sessionId !== expectedSessionId.toLowerCase()) {
    return { valid: false, slot: null, reason: 'QR token does not belong to this session.' };
  }
  const activeSlot = currentQrSlot(nowMs);
  if (parsed.slot !== activeSlot && parsed.slot !== activeSlot - 1) {
    return { valid: false, slot: null, reason: 'QR code expired. Scan the latest code on screen.' };
  }
  const expectedSig = signQrSlot(parsed.sessionId, parsed.slot, secretHex);
  if (!safeHexEqual(parsed.sig, expectedSig)) {
    return { valid: false, slot: null, reason: 'QR token signature verification failed.' };
  }
  return { valid: true, slot: parsed.slot };
}

/**
 * Purpose: Derive a rotating 6-digit numeric fallback PIN from HMAC-SHA256(sessionId + ":pin:" + pinSlot, sessionSecret).
 * Inputs: sessionId, 20-second pinSlot integer, and sessionSecret hex.
 * Outputs: Zero-padded 6-digit numeric string.
 * Side Effects: None.
 */
export function deriveSessionPin(sessionId: string, pinSlot: number, secretHex: string): string {
  const key = Buffer.from(secretHex, 'hex');
  const digest = createHmac('sha256', key)
    .update(`${sessionId.toLowerCase()}:pin:${pinSlot}`)
    .digest();
  const numeric = digest.readUInt32BE(0) % 1_000_000;
  return String(numeric).padStart(6, '0');
}

/**
 * Purpose: Validate a student-submitted 6-digit fallback PIN against currentPinSlot and currentPinSlot - 1.
 * Inputs: Raw PIN string, sessionId, sessionSecret hex, optional epoch ms.
 * Outputs: Validation result with accepted pinSlot or reason.
 * Side Effects: None.
 */
export function verifySessionPin(
  rawPin: string,
  sessionId: string,
  secretHex: string,
  nowMs = Date.now(),
): { valid: boolean; pinSlot: number | null; reason?: string } {
  const pin = rawPin.trim();
  if (!/^\d{6}$/.test(pin)) {
    return { valid: false, pinSlot: null, reason: 'Enter a valid 6-digit numeric PIN.' };
  }
  const activeSlot = currentPinSlot(nowMs);
  for (const candidateSlot of [activeSlot, activeSlot - 1]) {
    const expected = deriveSessionPin(sessionId, candidateSlot, secretHex);
    if (safeHexEqual(pin, expected)) {
      return { valid: true, pinSlot: candidateSlot };
    }
  }
  return { valid: false, pinSlot: null, reason: 'PIN expired or incorrect. Check the current PIN on screen.' };
}
