import { randomInt } from 'node:crypto';

/**
 * Purpose: Pure deterministic ID formatters + shared 10-char temp password generator for CampusOS.
 * Generates readable username Login IDs (<FIRSTNAME><101+>), sequential Student/Staff IDs,
 * and standardized Class IDs (<PROGRAM_CODE>-S<SEM>-<SECTION>).
 */

const CHAR_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CHAR_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const CHAR_DIGITS = '23456789';
const UNMB_CHARSET = `${CHAR_UPPER}${CHAR_LOWER}${CHAR_DIGITS}`;

/**
 * Purpose: Generate a consistent 10-character unambiguous temporary password across all account creation and reset flows.
 * Inputs: None.
 * Outputs: 10-character alphanumeric password string (excludes lookalikes 0/O/1/l/I).
 * Side Effects: None.
 */
export function generateTempPassword(): string {
  let result = '';
  for (let i = 0; i < 10; i += 1) {
    result += UNMB_CHARSET[randomInt(UNMB_CHARSET.length)];
  }
  return result;
}

/**
 * Purpose: Strip non-alphanumeric characters and uppercase a code token for compact deterministic IDs.
 * Inputs: Raw code string (e.g. 'BCA-FSD', 'cse').
 * Outputs: Compact uppercase alphanumeric string (e.g. 'BCAFSD', 'CSE').
 * Side Effects: None.
 */
export function compactCodeToken(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Purpose: Build a standardized institutional Class ID from program code, semester, and section.
 * Inputs: programCode (e.g. 'BCA-FSD'), semester (1-12), optional section (default 'A').
 * Outputs: Class ID string (e.g. 'BCA-FSD-S4-A').
 * Side Effects: None.
 */
export function formatClassId(programCode: string, semester: number, section = 'A'): string {
  const prog = programCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const sem = Math.max(1, Math.min(12, Math.floor(semester)));
  const sec = compactCodeToken(section) || 'A';
  return `${prog}-S${sem}-${sec}`;
}

/**
 * Purpose: Compute the next sequential student ID matching <YY><COMPACT_PROGRAM><3-digit-seq> from existing DB IDs.
 * Inputs: Admission year (2025 or 25), programCode (e.g. 'BCA-FSD'), and array of existing loginIds/rollNumbers.
 * Outputs: Next deterministic student ID (e.g. '25BCAFSD006').
 * Side Effects: None.
 */
export function formatNextStudentId(
  admissionYear: number,
  programCode: string,
  existingIds: string[],
): string {
  const yy = String(admissionYear).slice(-2).padStart(2, '0');
  const prog = compactCodeToken(programCode) || 'GEN';
  const prefix = `${yy}${prog}`;
  let maxSeq = 0;
  for (const raw of existingIds) {
    const id = raw.trim().toUpperCase();
    if (!id.startsWith(prefix)) continue;
    const tail = id.slice(prefix.length);
    if (/^\d+$/.test(tail)) {
      const n = Number(tail);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

/**
 * Purpose: Compute the next sequential staff/faculty ID matching <ROLE_PREFIX>-<DEPT_CODE>-<2-digit-seq> from existing DB IDs.
 * Inputs: Role prefix (e.g. 'FAC', 'HOD', 'DEAN', 'MNT'), department code (e.g. 'CSE'), and array of existing loginIds.
 * Outputs: Next deterministic staff ID (e.g. 'FAC-CSE-04').
 * Side Effects: None.
 */
export function formatNextStaffId(
  rolePrefix: string,
  deptCode: string | null | undefined,
  existingIds: string[],
): string {
  const role = compactCodeToken(rolePrefix) || 'STF';
  const dept = deptCode ? compactCodeToken(deptCode) : '';
  const prefix = dept ? `${role}-${dept}-` : `${role}-`;
  const pad = dept ? 2 : 3;
  let maxSeq = 0;
  for (const raw of existingIds) {
    const id = raw.trim().toUpperCase();
    if (!id.startsWith(prefix)) continue;
    const tail = id.slice(prefix.length);
    if (/^\d+$/.test(tail)) {
      const n = Number(tail);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(pad, '0')}`;
}

const HONORIFIC_PREFIXES = new Set(['DR', 'PROF', 'MR', 'MRS', 'MS', 'MISS', 'SHRI', 'SMT', 'ER']);

/**
 * Purpose: Extract a clean uppercase username stem from a display name (skipping titles like Dr./Prof./Mr.).
 * Inputs: Raw displayName string and optional fallbackPrefix (default 'USER').
 * Outputs: Uppercase alphanumeric stem (2..14 chars).
 * Side Effects: None.
 */
function extractUsernameStem(displayName?: string | null, fallbackPrefix = 'USER'): string {
  const words = (displayName ?? '')
    .trim()
    .split(/\s+/)
    .map((word) => word.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    .filter(Boolean);
  const meaningful = words.find((word) => !HONORIFIC_PREFIXES.has(word)) ?? words[0];
  const fallback = compactCodeToken(fallbackPrefix) || 'USER';
  const chosen = meaningful && meaningful.length >= 2 ? meaningful : fallback;
  return chosen.slice(0, 14);
}

/**
 * Purpose: Compute a readable username-style loginId like SAURABH101 (sequential 3-digit suffix starting at 101, zero randomness).
 * Inputs: displayName (e.g. 'Saurabh Sharma', 'Dr. Rajesh Kumar'), existing loginIds array, and optional fallbackPrefix.
 * Outputs: Next deterministic uppercase username loginId (e.g. 'SAURABH101', 'SAURABH102', 'RAJESH101').
 * Side Effects: None.
 */
export function formatUsernameLoginId(
  displayName: string | null | undefined,
  existingIds: string[],
  fallbackPrefix = 'USER',
): string {
  const stem = extractUsernameStem(displayName, fallbackPrefix);
  let maxSeq = 100;
  for (const raw of existingIds) {
    const id = raw.trim().toUpperCase();
    if (!id.startsWith(stem)) continue;
    const tail = id.slice(stem.length);
    if (/^\d+$/.test(tail)) {
      const n = Number(tail);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${stem}${maxSeq + 1}`;
}
