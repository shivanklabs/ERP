export type AttendanceMarkStatus = 'present' | 'absent' | 'late';

export type MonthlyAttendanceEntry = {
  month: string;
  label: string;
  totalClasses: number;
  attendedClasses: number;
};

const CLOCK_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Purpose: Validate whether a string represents a valid 24-hour clock time in HH:MM format.
 * Inputs: Candidate clock string.
 * Outputs: Boolean true when formatted as 00:00..23:59.
 * Side Effects: None.
 */
export function isValidClockTime(value: string): boolean {
  return CLOCK_TIME_RE.test(value.trim());
}

/**
 * Purpose: Verify that a timetable slot starts strictly before it ends.
 * Inputs: startTime and endTime strings in HH:MM format.
 * Outputs: Boolean true when both are valid HH:MM strings and startTime precedes endTime.
 * Side Effects: None.
 */
export function isStartBeforeEnd(startTime: string, endTime: string): boolean {
  const s = startTime.trim();
  const e = endTime.trim();
  if (!isValidClockTime(s) || !isValidClockTime(e)) return false;
  return s < e;
}

/**
 * Purpose: Validate an optional syllabus URL so only empty strings or safe HTTPS URLs are stored.
 * Inputs: Candidate syllabusUrl string.
 * Outputs: Boolean true when empty or HTTPS URL.
 * Side Effects: None.
 */
export function isSafeOptionalHttpsUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Purpose: Compute net total and attended class deltas when marking or updating a student's session attendance.
 * Inputs: Optional previous AttendanceMarkStatus (when re-marking same date) and next AttendanceMarkStatus.
 * Outputs: Object containing deltaTotal and deltaAttended integers.
 * Side Effects: None.
 */
export function computeAttendanceDelta(
  previousStatus: AttendanceMarkStatus | null | undefined,
  nextStatus: AttendanceMarkStatus,
): { deltaTotal: number; deltaAttended: number } {
  const nextAttended = nextStatus === 'present' || nextStatus === 'late' ? 1 : 0;
  if (!previousStatus) {
    return { deltaTotal: 1, deltaAttended: nextAttended };
  }
  const prevAttended = previousStatus === 'present' || previousStatus === 'late' ? 1 : 0;
  return { deltaTotal: 0, deltaAttended: nextAttended - prevAttended };
}

/**
 * Purpose: Update or insert a month summary bucket inside an AttendanceRecord monthlyStats array.
 * Inputs: Existing monthlyStats array, monthKey (YYYY-MM), display label, deltaTotal, and deltaAttended.
 * Outputs: Sorted copy of monthlyStats with non-negative counts.
 * Side Effects: None.
 */
export function computeMonthlyAttendanceUpdate(
  existing: readonly MonthlyAttendanceEntry[],
  monthKey: string,
  monthLabel: string,
  deltaTotal: number,
  deltaAttended: number,
): MonthlyAttendanceEntry[] {
  const cloned = existing.map((item) => ({ ...item }));
  const idx = cloned.findIndex((item) => item.month === monthKey);
  if (idx >= 0) {
    const nextTotal = Math.max(0, cloned[idx].totalClasses + deltaTotal);
    const nextAttended = Math.min(nextTotal, Math.max(0, cloned[idx].attendedClasses + deltaAttended));
    cloned[idx] = {
      month: cloned[idx].month,
      label: cloned[idx].label || monthLabel,
      totalClasses: nextTotal,
      attendedClasses: nextAttended,
    };
  } else {
    const totalClasses = Math.max(0, deltaTotal);
    const attendedClasses = Math.min(totalClasses, Math.max(0, deltaAttended));
    cloned.push({ month: monthKey, label: monthLabel, totalClasses, attendedClasses });
  }
  return cloned.sort((a, b) => a.month.localeCompare(b.month));
}
