export type AttendanceLogStatus = 'present' | 'absent' | 'late';

export type SessionAttendanceEntry = {
  date: string;
  status: AttendanceLogStatus;
  topic?: string;
};

export type CanonicalAttendanceSummary = {
  totalClasses: number;
  attendedClasses: number;
  percentage: number | null;
  recentLogs: Array<{ date: Date; status: AttendanceLogStatus; topic: string }>;
};

/**
 * Purpose: Deterministically recompute a student's canonical attendance counters and recent logs from session entries
 * so QR, Faculty, and Admin portals always report identical totals and percentages (zero 3-way drift).
 * Matches academicAdminPolicy semantics: 'present' and 'late' count as attended.
 * Inputs: Array of session attendance entries (may be unsorted or contain duplicate same-day rows).
 * Outputs: CanonicalAttendanceSummary with deduplicated per-date counts, percentage, and latest 60 logs.
 * Side Effects: None (pure function).
 */
export function computeCanonicalAttendanceSummary(entries: SessionAttendanceEntry[]): CanonicalAttendanceSummary {
  const byDate = new Map<string, { status: AttendanceLogStatus; topic: string }>();
  for (const entry of entries) {
    const dateKey = entry.date.trim().slice(0, 10);
    if (!dateKey) continue;
    const normalizedStatus: AttendanceLogStatus =
      entry.status === 'present' || entry.status === 'late' ? entry.status : 'absent';
    byDate.set(dateKey, {
      status: normalizedStatus,
      topic: (entry.topic ?? '').trim(),
    });
  }

  const ordered = [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  const totalClasses = ordered.length;
  const attendedClasses = ordered.reduce(
    (sum, [, val]) => sum + (val.status === 'present' || val.status === 'late' ? 1 : 0),
    0,
  );
  const percentage = totalClasses > 0 ? Math.round((attendedClasses / totalClasses) * 1000) / 10 : null;
  const recentLogs = ordered.slice(0, 60).map(([dateStr, val]) => ({
    date: new Date(`${dateStr}T09:00:00Z`),
    status: val.status,
    topic: val.topic,
  }));

  return { totalClasses, attendedClasses, percentage, recentLogs };
}
