import { model, Schema, type InferSchemaType } from 'mongoose';

const attendanceLogSchema = new Schema({
  date: { type: Date, required: true },
  status: { type: String, enum: ['present', 'absent', 'late'], required: true },
  topic: { type: String, trim: true, maxlength: 160, default: '' },
}, { _id: false });

const monthlyAttendanceSchema = new Schema({
  month: { type: String, required: true, trim: true, maxlength: 7 },
  label: { type: String, required: true, trim: true, maxlength: 24 },
  totalClasses: { type: Number, required: true, min: 0 },
  attendedClasses: { type: Number, required: true, min: 0 },
}, { _id: false });

const attendanceRecordSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  courseTitle: { type: String, required: true, trim: true, maxlength: 160 },
  semester: { type: Number, required: true, min: 1, max: 12 },
  academicYear: { type: String, trim: true, maxlength: 20, default: '2026-27' },
  totalClasses: { type: Number, required: true, min: 0 },
  attendedClasses: { type: Number, required: true, min: 0 },
  monthlyStats: { type: [monthlyAttendanceSchema], default: [] },
  recentLogs: { type: [attendanceLogSchema], default: [] },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

attendanceRecordSchema.index({ studentId: 1, courseCode: 1, semester: 1 }, { unique: true });

export type AttendanceRecordDoc = InferSchemaType<typeof attendanceRecordSchema>;
export const AttendanceRecord = model('AttendanceRecord', attendanceRecordSchema);
