import { model, Schema, type InferSchemaType } from 'mongoose';

export const QR_RECORD_FLAGS = [
  'OUTSIDE_RADIUS',
  'GEO_UNAVAILABLE',
  'POOR_GPS_ACCURACY',
  'LAST_10S_SCAN',
  'FLAGGED_PROXY',
  'SPOT_CHECK_VERIFIED',
  'MISSING_CHECKOUT',
  'MANUAL_ADDED',
] as const;

const scanMetaSchema = new Schema(
  {
    slot: { type: Number, default: null },
    mode: { type: String, enum: ['STANDARD', 'TWO_FRAME', 'PIN', 'MANUAL', 'SYSTEM'], default: 'STANDARD' },
    twoFrameVerified: { type: Boolean, default: false },
    distanceMeters: { type: Number, default: null, min: 0 },
    accuracyMeters: { type: Number, default: null, min: 0 },
    lat: { type: Number, default: null, min: -90, max: 90 },
    lng: { type: Number, default: null, min: -180, max: 180 },
    checkOutDistanceMeters: { type: Number, default: null, min: 0 },
    checkOutAccuracyMeters: { type: Number, default: null, min: 0 },
  },
  { _id: false },
);

const auditEntrySchema = new Schema(
  {
    action: { type: String, required: true, trim: true, maxlength: 64 },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    byLabel: { type: String, required: true, trim: true, maxlength: 60 },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    timestamp: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

/**
 * Purpose: Store per-session QR attendance records with DB-level duplicate prevention and one-device lock via partial unique index.
 * Distinct model name from dev-student's aggregate AttendanceRecord to avoid Mongoose naming collision.
 * Inputs: Created on student scan/PIN entry, teacher manual override, or session finalize.
 * Outputs: QrAttendanceRecord Mongoose model.
 * Side Effects: Enforces unique (sessionId, studentId) and unique partial (sessionId, deviceHash) indexes.
 */
const qrAttendanceRecordSchema = new Schema(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: 'QrAttendanceSession', required: true, index: true },
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true, index: true },
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    rollNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    studentName: { type: String, required: true, trim: true, maxlength: 120 },
    status: { type: String, enum: ['PRESENT', 'ABSENT', 'PENDING_CHECKOUT'], required: true, default: 'PRESENT' },
    source: {
      type: String,
      enum: ['QR_SCAN', 'PIN_ENTRY', 'MANUAL_OVERRIDE', 'SYSTEM_FINALIZE'],
      required: true,
    },
    // Intentionally omitted (undefined) on manual overrides and system finalize rows so the partial unique index excludes them.
    deviceHash: { type: String, trim: true, maxlength: 128 },
    checkInAt: { type: Date, default: null },
    checkOutAt: { type: Date, default: null },
    scanMeta: { type: scanMetaSchema, default: () => ({}) },
    flags: { type: [String], enum: QR_RECORD_FLAGS, default: [] },
    riskScore: { type: Number, required: true, default: 0, min: 0 },
    spotCheckStatus: {
      type: String,
      enum: ['NONE', 'SELECTED', 'VERIFIED', 'FLAGGED_PROXY'],
      required: true,
      default: 'NONE',
    },
    auditLog: { type: [auditEntrySchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);

qrAttendanceRecordSchema.index({ sessionId: 1, studentId: 1 }, { unique: true });
qrAttendanceRecordSchema.index(
  { sessionId: 1, deviceHash: 1 },
  { unique: true, partialFilterExpression: { deviceHash: { $type: 'string', $gt: '' } } },
);
qrAttendanceRecordSchema.index({ courseOfferingId: 1, studentId: 1, createdAt: -1 });
qrAttendanceRecordSchema.index({ sessionId: 1, status: 1 });
qrAttendanceRecordSchema.index({ sessionId: 1, flags: 1 });

export type QrAttendanceRecordDoc = InferSchemaType<typeof qrAttendanceRecordSchema>;
export const QrAttendanceRecord = model('QrAttendanceRecord', qrAttendanceRecordSchema);
