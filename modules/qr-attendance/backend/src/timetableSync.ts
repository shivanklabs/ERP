import { WEEK_DAYS } from '../../../dev-student/database/models/TimetableSlot.js';
import type { CampusBuildingDto } from '../../shared/types.js';

export type TimetableSlotLike = {
  _id: unknown;
  classId: string;
  semester: number;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  courseCode: string;
  courseTitle: string;
  room: string;
  slotType: 'lecture' | 'lab' | 'tutorial';
};

export type ResolvedScheduleStatus = 'LIVE_NOW' | 'UPCOMING' | 'ENDED' | 'NO_SLOT';

export interface ResolvedTimetableMatch {
  status: ResolvedScheduleStatus;
  dayOfWeek: string;
  currentTimeLabel: string;
  slot: TimetableSlotLike | null;
  suggestedScanMode: 'SINGLE_SCAN' | 'DUAL_SCAN';
}

const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
const EARLY_GRACE_MINUTES = 5;
const LATE_GRACE_MINUTES = 10;

/**
 * Purpose: Convert a Date/epoch ms into IST (or specified TZ) weekday code and minutes since midnight without server-local TZ bugs.
 * Inputs: Epoch ms (or Date) and optional IANA timezone (default 'Asia/Kolkata').
 * Outputs: { dayOfWeek: 'SUN'|'MON'|...|'SAT', minutes, timeLabel }.
 * Side Effects: None.
 */
export function getClockInTimeZone(
  now: Date | number,
  timeZone = DEFAULT_TIME_ZONE,
): { dayOfWeek: string; minutes: number; timeLabel: string } {
  const date = now instanceof Date ? now : new Date(now);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const dayOfWeek = (parts.find((p) => p.type === 'weekday')?.value ?? 'MON').toUpperCase().slice(0, 3);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return {
    dayOfWeek,
    minutes: hour * 60 + minute,
    timeLabel: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

/**
 * Purpose: Parse an HH:MM 24-hour clock string into total minutes since midnight.
 * Inputs: Clock string (e.g., '09:30' or '14:15').
 * Outputs: Integer minutes or null when invalid.
 * Side Effects: None.
 */
export function parseClockToMinutes(raw: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Purpose: Resolve the currently active, upcoming, or latest timetable slot for a given day & time (pure, zero DB calls).
 * Automatically adapts whenever HOD/Admin modifies TimetableSlot times or adds multiple slots (e.g. lecture + lab) on the same day.
 * Inputs: Same-day candidate slots, reference timestamp ms, optional timezone and grace minutes.
 * Outputs: ResolvedTimetableMatch with status, chosen slot, and suggested scan mode ('DUAL_SCAN' for labs).
 * Side Effects: None.
 */
export function resolveTimetableSlotForNow(
  slots: TimetableSlotLike[],
  now: Date | number,
  options?: { timeZone?: string; earlyGraceMinutes?: number; lateGraceMinutes?: number },
): ResolvedTimetableMatch {
  const tz = options?.timeZone ?? DEFAULT_TIME_ZONE;
  const earlyGrace = options?.earlyGraceMinutes ?? EARLY_GRACE_MINUTES;
  const lateGrace = options?.lateGraceMinutes ?? LATE_GRACE_MINUTES;
  const { dayOfWeek, minutes, timeLabel } = getClockInTimeZone(now, tz);

  if (!WEEK_DAYS.includes(dayOfWeek as (typeof WEEK_DAYS)[number])) {
    return { status: 'NO_SLOT', dayOfWeek, currentTimeLabel: timeLabel, slot: null, suggestedScanMode: 'SINGLE_SCAN' };
  }

  const daySlots = slots
    .filter((s) => s.dayOfWeek.toUpperCase() === dayOfWeek)
    .map((slot) => ({
      slot,
      startMin: parseClockToMinutes(slot.startTime),
      endMin: parseClockToMinutes(slot.endTime),
    }))
    .filter((item): item is { slot: TimetableSlotLike; startMin: number; endMin: number } =>
      item.startMin !== null && item.endMin !== null,
    )
    .sort((a, b) => a.startMin - b.startMin);

  if (daySlots.length === 0) {
    return { status: 'NO_SLOT', dayOfWeek, currentTimeLabel: timeLabel, slot: null, suggestedScanMode: 'SINGLE_SCAN' };
  }

  const live = daySlots.find((s) => minutes >= s.startMin - earlyGrace && minutes <= s.endMin + lateGrace);
  if (live) {
    return {
      status: 'LIVE_NOW',
      dayOfWeek,
      currentTimeLabel: timeLabel,
      slot: live.slot,
      suggestedScanMode: live.slot.slotType === 'lab' ? 'DUAL_SCAN' : 'SINGLE_SCAN',
    };
  }

  const upcoming = daySlots.find((s) => s.startMin > minutes);
  if (upcoming) {
    return {
      status: 'UPCOMING',
      dayOfWeek,
      currentTimeLabel: timeLabel,
      slot: upcoming.slot,
      suggestedScanMode: upcoming.slot.slotType === 'lab' ? 'DUAL_SCAN' : 'SINGLE_SCAN',
    };
  }

  const latest = daySlots[daySlots.length - 1];
  return {
    status: 'ENDED',
    dayOfWeek,
    currentTimeLabel: timeLabel,
    slot: latest.slot,
    suggestedScanMode: latest.slot.slotType === 'lab' ? 'DUAL_SCAN' : 'SINGLE_SCAN',
  };
}

/**
 * Purpose: Auto-match a TimetableSlot room string (e.g., 'CS-204') to a CampusBuilding using roomPrefixes first, then departmentId fallback.
 * Inputs: Room string, active CampusBuildingDto list, optional course departmentId.
 * Outputs: Matching CampusBuildingDto or null.
 * Side Effects: None.
 */
export function matchBuildingForRoom(
  room: string,
  buildings: CampusBuildingDto[],
  departmentId?: string | null,
): CampusBuildingDto | null {
  const cleanRoom = room.trim().toUpperCase();
  if (cleanRoom) {
    let best: { building: CampusBuildingDto; len: number } | null = null;
    for (const b of buildings) {
      if (b.status !== 'active') continue;
      for (const rawPrefix of b.roomPrefixes ?? []) {
        const prefix = rawPrefix.trim().toUpperCase();
        if (prefix && cleanRoom.startsWith(prefix)) {
          if (!best || prefix.length > best.len) {
            best = { building: b, len: prefix.length };
          }
        }
      }
    }
    if (best) return best.building;
  }
  if (departmentId) {
    return buildings.find((b) => b.status === 'active' && b.departmentId === departmentId) ?? null;
  }
  return null;
}
