export type AttendanceEntryInput = {
  studentId: string;
  status: 'present' | 'absent' | 'late';
};

export type MarksConfigValues = {
  assignmentMax: number;
  sessional1Max: number;
  sessional2Max: number;
  pptMax: number;
  attendanceMax: number;
};

export type AttendanceWindowResult = {
  isOpen: boolean;
  isSundayMaintenance: boolean;
  reason: string;
  currentTimeLabel: string;
  lectureStartTime: string;
  collegeOffTime: string;
  dayOfWeek: string;
};

/**
 * Purpose: Convert a 24-hour HH:MM string into minutes since midnight.
 * Inputs: Clock string formatted as HH:MM.
 * Outputs: Integer minutes [0, 1439] or null if invalid.
 * Side Effects: None.
 */
export function parseClockMinutes(clock: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Purpose: Extract day-of-week and HH:MM clock time in Indian Standard Time (Asia/Kolkata) or a specified IANA timezone.
 * Inputs: Reference Date and optional IANA timezone string.
 * Outputs: Object with dayOfWeek ('SUN'..'SAT'), minutesSinceMidnight, and formatted HH:MM string.
 * Side Effects: None.
 */
export function getLocalClock(now: Date, timeZone = 'Asia/Kolkata'): {
  dayOfWeek: string;
  minutes: number;
  timeLabel: string;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekday = (parts.find((p) => p.type === 'weekday')?.value ?? 'MON').toUpperCase().slice(0, 3);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const timeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return {
    dayOfWeek: weekday,
    minutes: hour * 60 + minute,
    timeLabel,
  };
}

/**
 * Purpose: Enforce the daily attendance window rule:
 * - Mon–Sat: live starting at lectureStartTime until collegeOffTime (default 17:00).
 * - Sunday: open all day for weekly maintenance & backlog updates.
 * Inputs: Reference Date, lectureStartTime (HH:MM), collegeOffTime (HH:MM), sundayMaintenanceEnabled flag, and optional timeZone.
 * Outputs: AttendanceWindowResult describing whether attendance marking is currently allowed.
 * Side Effects: None.
 */
export function evaluateAttendanceWindow(options: {
  now: Date;
  lectureStartTime: string;
  collegeOffTime?: string;
  sundayMaintenanceEnabled?: boolean;
  timeZone?: string;
}): AttendanceWindowResult {
  const collegeOffTime = options.collegeOffTime ?? '17:00';
  const sundayEnabled = options.sundayMaintenanceEnabled ?? true;
  const { dayOfWeek, minutes, timeLabel } = getLocalClock(options.now, options.timeZone ?? 'Asia/Kolkata');

  if (dayOfWeek === 'SUN') {
    return {
      isOpen: sundayEnabled,
      isSundayMaintenance: sundayEnabled,
      reason: sundayEnabled
        ? 'Sunday weekly maintenance window is open for attendance updates and corrections.'
        : 'Sunday maintenance window is currently disabled by Admin.',
      currentTimeLabel: timeLabel,
      lectureStartTime: options.lectureStartTime,
      collegeOffTime,
      dayOfWeek,
    };
  }

  const startMin = parseClockMinutes(options.lectureStartTime) ?? 9 * 60;
  const offMin = parseClockMinutes(collegeOffTime) ?? 17 * 60;

  if (minutes < startMin) {
    return {
      isOpen: false,
      isSundayMaintenance: false,
      reason: `Attendance opens at lecture start time (${options.lectureStartTime}).`,
      currentTimeLabel: timeLabel,
      lectureStartTime: options.lectureStartTime,
      collegeOffTime,
      dayOfWeek,
    };
  }

  if (minutes > offMin) {
    return {
      isOpen: false,
      isSundayMaintenance: false,
      reason: `Attendance window closed after college off time (${collegeOffTime}). Use Sunday maintenance for corrections.`,
      currentTimeLabel: timeLabel,
      lectureStartTime: options.lectureStartTime,
      collegeOffTime,
      dayOfWeek,
    };
  }

  return {
    isOpen: true,
    isSundayMaintenance: false,
    reason: `Daily attendance is live until college off time (${collegeOffTime}).`,
    currentTimeLabel: timeLabel,
    lectureStartTime: options.lectureStartTime,
    collegeOffTime,
    dayOfWeek,
  };
}

/**
 * Purpose: Compute percent-based attendance marks rounded to 2 decimals. 100% attendance awards full attendanceMax.
 * Inputs: attendedClasses count, totalClasses count, and configured attendanceMax weight.
 * Outputs: Object with attendancePercent and attendanceMarks clamped cleanly to valid bounds.
 * Side Effects: None.
 */
export function computeAttendanceMarks(
  attendedClasses: number,
  totalClasses: number,
  attendanceMax: number,
): { attendancePercent: number; attendanceMarks: number } {
  if (totalClasses <= 0 || attendanceMax <= 0) {
    return { attendancePercent: 0, attendanceMarks: 0 };
  }
  const ratio = Math.min(1, Math.max(0, attendedClasses / totalClasses));
  const attendancePercent = Math.round(ratio * 10000) / 100;
  const attendanceMarks = Math.round(ratio * attendanceMax * 100) / 100;
  return {
    attendancePercent,
    attendanceMarks: Math.min(attendanceMax, Math.max(0, attendanceMarks)),
  };
}

/**
 * Purpose: Validate entered assessment scores against configured max marks and compute grand total with automatic attendance marks.
 * Inputs: Entered scores, MarksConfigValues, attendedClasses, and totalClasses.
 * Outputs: Validated totals object or throws Error message on out-of-range score.
 * Side Effects: None.
 */
export function computeAssessmentTotals(
  scores: {
    assignmentMarks: number;
    sessional1Marks: number;
    sessional2Marks: number;
    pptMarks: number;
  },
  config: MarksConfigValues,
  attendedClasses: number,
  totalClasses: number,
): {
  attendancePercent: number;
  attendanceMarks: number;
  grandTotal: number;
  grandMax: number;
} {
  const checks: Array<[string, number, number]> = [
    ['Assignment', scores.assignmentMarks, config.assignmentMax],
    ['Sessional 1', scores.sessional1Marks, config.sessional1Max],
    ['Sessional 2', scores.sessional2Marks, config.sessional2Max],
    ['PPT', scores.pptMarks, config.pptMax],
  ];
  for (const [label, value, max] of checks) {
    if (value < 0 || value > max) {
      throw new Error(`${label} marks must be between 0 and ${max}.`);
    }
  }

  const { attendancePercent, attendanceMarks } = computeAttendanceMarks(
    attendedClasses,
    totalClasses,
    config.attendanceMax,
  );
  const grandTotal =
    Math.round(
      (scores.assignmentMarks +
        scores.sessional1Marks +
        scores.sessional2Marks +
        scores.pptMarks +
        attendanceMarks) *
        100,
    ) / 100;
  const grandMax =
    Math.round(
      (config.assignmentMax +
        config.sessional1Max +
        config.sessional2Max +
        config.pptMax +
        config.attendanceMax) *
        100,
    ) / 100;

  return { attendancePercent, attendanceMarks, grandTotal, grandMax };
}

/**
 * Purpose: Compute idempotent AttendanceRecord counter deltas when creating or updating a daily attendance session.
 * Inputs: Previous entries array (empty if new session) and next entries array.
 * Outputs: Map of studentId -> { totalDelta, attendedDelta }.
 * Side Effects: None.
 */
export function computeSessionAttendanceDeltas(
  previousEntries: AttendanceEntryInput[],
  nextEntries: AttendanceEntryInput[],
): Map<string, { totalDelta: number; attendedDelta: number }> {
  const prevMap = new Map(previousEntries.map((e) => [e.studentId.toUpperCase(), e.status]));
  const nextMap = new Map(nextEntries.map((e) => [e.studentId.toUpperCase(), e.status]));
  const allIds = new Set([...prevMap.keys(), ...nextMap.keys()]);
  const deltas = new Map<string, { totalDelta: number; attendedDelta: number }>();

  for (const studentId of allIds) {
    const prev = prevMap.get(studentId);
    const next = nextMap.get(studentId);
    const prevAttended = prev === 'present' || prev === 'late' ? 1 : 0;
    const nextAttended = next === 'present' || next === 'late' ? 1 : 0;
    const totalDelta = (next ? 1 : 0) - (prev ? 1 : 0);
    const attendedDelta = nextAttended - prevAttended;
    if (totalDelta !== 0 || attendedDelta !== 0) {
      deltas.set(studentId, { totalDelta, attendedDelta });
    }
  }
  return deltas;
}
