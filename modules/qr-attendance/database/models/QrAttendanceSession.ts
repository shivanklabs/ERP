import { model, Schema, type InferSchemaType } from 'mongoose';

const scheduleRefSchema = new Schema(
  {
    timetableSlotId: { type: Schema.Types.ObjectId, ref: 'TimetableSlot', default: null },
    dayOfWeek: { type: String, trim: true, maxlength: 8, default: '' },
    scheduledStartTime: { type: String, trim: true, maxlength: 10, default: '' },
    scheduledEndTime: { type: String, trim: true, maxlength: 10, default: '' },
    room: { type: String, trim: true, maxlength: 40, default: '' },
    slotType: { type: String, enum: ['lecture', 'lab', 'tutorial', ''], default: '' },
  },
  { _id: false },
);

const locationRefSchema = new Schema(
  {
    source: { type: String, enum: ['TEACHER_GPS', 'BUILDING_FIXED', 'NONE'], required: true, default: 'NONE' },
    lat: { type: Number, default: null, min: -90, max: 90 },
    lng: { type: Number, default: null, min: -180, max: 180 },
    accuracy: { type: Number, default: null, min: 0 },
    buildingId: { type: Schema.Types.ObjectId, ref: 'CampusBuilding', default: null },
    buildingName: { type: String, trim: true, maxlength: 120, default: '' },
    radiusMeters: { type: Number, required: true, default: 50, min: 10, max: 500 },
  },
  { _id: false },
);

/**
 * Purpose: Store a single live anti-proxy QR attendance session tied to a CourseOffering + Class/Section, keeping sessionSecret hidden from default projections.
 * Inputs: Created by teacher/admin via POST /api/attendance/sessions/start.
 * Outputs: QrAttendanceSession Mongoose model.
 * Side Effects: Indexes teacher active lookup, course/date lookup, and top-down department drill-down.
 */
const qrAttendanceSessionSchema = new Schema(
  {
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    section: { type: String, required: true, trim: true, uppercase: true, maxlength: 16, default: 'A' },
    semester: { type: Number, required: true, min: 1, max: 12 },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    topic: { type: String, trim: true, maxlength: 160, default: '' },
    teacherUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sessionSecret: { type: String, required: true, select: false, minlength: 64, maxlength: 64 },
    status: {
      type: String,
      enum: ['ACTIVE', 'LOCKED', 'SUBMITTED', 'CANCELLED'],
      required: true,
      default: 'ACTIVE',
      index: true,
    },
    scanMode: { type: String, enum: ['SINGLE_SCAN', 'DUAL_SCAN'], required: true, default: 'SINGLE_SCAN' },
    phase: { type: String, enum: ['CHECK_IN', 'CHECK_OUT'], required: true, default: 'CHECK_IN' },
    strictTwoFrame: { type: Boolean, required: true, default: false },
    pinEnabled: { type: Boolean, required: true, default: false },
    locationRef: { type: locationRefSchema, required: true },
    scheduleRef: { type: scheduleRefSchema, default: () => ({}) },
    startedAt: { type: Date, required: true, default: () => new Date() },
    lockedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    enrolledCount: { type: Number, required: true, min: 0, default: 0 },
    spotCheckStudentIds: { type: [String], default: [] },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

qrAttendanceSessionSchema.index({ teacherUserId: 1, status: 1, createdAt: -1 });
qrAttendanceSessionSchema.index({ courseOfferingId: 1, classId: 1, section: 1, date: 1, status: 1 });
qrAttendanceSessionSchema.index({ departmentId: 1, courseOfferingId: 1, date: -1 });

export type QrAttendanceSessionDoc = InferSchemaType<typeof qrAttendanceSessionSchema>;
export const QrAttendanceSession = model('QrAttendanceSession', qrAttendanceSessionSchema);
