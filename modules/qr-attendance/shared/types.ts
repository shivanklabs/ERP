export type QrSessionStatus = 'ACTIVE' | 'LOCKED' | 'SUBMITTED' | 'CANCELLED';
export type QrScanMode = 'SINGLE_SCAN' | 'DUAL_SCAN';
export type QrScanPhase = 'CHECK_IN' | 'CHECK_OUT';
export type QrLocationSource = 'TEACHER_GPS' | 'BUILDING_FIXED' | 'NONE';
export type QrRecordStatus = 'PRESENT' | 'ABSENT' | 'PENDING_CHECKOUT';
export type QrRecordSource = 'QR_SCAN' | 'PIN_ENTRY' | 'MANUAL_OVERRIDE' | 'SYSTEM_FINALIZE';
export type QrSpotCheckStatus = 'NONE' | 'SELECTED' | 'VERIFIED' | 'FLAGGED_PROXY';

export interface CampusBuildingDto {
  id: string;
  code: string;
  name: string;
  departmentId: string | null;
  lat: number;
  lng: number;
  defaultRadiusMeters: number;
  roomPrefixes: string[];
  status: 'active' | 'inactive';
}

export interface QrLocationRefDto {
  source: QrLocationSource;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  buildingId: string | null;
  buildingName: string;
  radiusMeters: number;
}

export interface QrScheduleRefDto {
  timetableSlotId: string | null;
  dayOfWeek: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  room: string;
  slotType: 'lecture' | 'lab' | 'tutorial' | '';
}

export interface TeacherTodayScheduleItemDto {
  timetableSlotId: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  classId: string;
  section: string;
  semester: number;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  room: string;
  slotType: 'lecture' | 'lab' | 'tutorial';
  status: 'LIVE_NOW' | 'UPCOMING' | 'ENDED';
  suggestedScanMode: QrScanMode;
  autoBuildingId: string | null;
  autoBuildingName: string;
  autoRadiusMeters: number;
  existingSessionId: string | null;
  existingSessionStatus: QrSessionStatus | null;
}

export interface QrAuditEntryDto {
  action: string;
  byUserId: string;
  byLabel: string;
  reason: string;
  timestamp: string;
}

export interface QrRecordDto {
  id: string;
  sessionId: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  status: QrRecordStatus;
  source: QrRecordSource;
  checkInAt: string | null;
  checkOutAt: string | null;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  mode: string;
  flags: string[];
  riskScore: number;
  spotCheckStatus: QrSpotCheckStatus;
  auditLog: QrAuditEntryDto[];
}

export interface UnscannedStudentDto {
  studentId: string;
  rollNumber: string;
  fullName: string;
}

export interface QrSessionSummaryDto {
  id: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  classId: string;
  section: string;
  semester: number;
  date: string;
  topic: string;
  teacherUserId: string;
  teacherName: string;
  status: QrSessionStatus;
  scanMode: QrScanMode;
  phase: QrScanPhase;
  strictTwoFrame: boolean;
  pinEnabled: boolean;
  locationRef: QrLocationRefDto;
  scheduleRef?: QrScheduleRefDto;
  startedAt: string;
  lockedAt: string | null;
  submittedAt: string | null;
  enrolledCount: number;
  presentCount: number;
  pendingCheckoutCount: number;
  absentCount: number;
  flaggedCount: number;
  proxyCount: number;
  spotCheckStudentIds: string[];
}

export interface TeacherSessionDetailDto {
  session: QrSessionSummaryDto;
  sessionSecret?: string;
  records: QrRecordDto[];
  spotCheckRecords: QrRecordDto[];
  flaggedRecords: QrRecordDto[];
  unscannedStudents: UnscannedStudentDto[];
}

export interface StudentActiveSessionDto {
  id: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  classId: string;
  section: string;
  date: string;
  topic: string;
  teacherName: string;
  scanMode: QrScanMode;
  phase: QrScanPhase;
  strictTwoFrame: boolean;
  pinEnabled: boolean;
  radiusMeters: number;
  locationSource: QrLocationSource;
  myRecord: {
    status: QrRecordStatus;
    checkInAt: string | null;
    checkOutAt: string | null;
    flags: string[];
  } | null;
}

export interface MarkAttendanceResultDto {
  recordId: string;
  sessionId: string;
  courseCode: string;
  courseTitle: string;
  date: string;
  markedAt: string;
  status: QrRecordStatus;
  flags: string[];
  distanceMeters: number | null;
  updatedPercentage: number | null;
  attendedClasses: number;
  totalClasses: number;
}
