import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

export const WEEK_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

/**
 * Purpose: Canonical institutional TimetableSlot model shared across Admin, Faculty, QR Attendance, Student, and Parent modules.
 * Inputs: Class, semester, weekday, time range, course code, faculty name, room, and slot type.
 * Outputs: TimetableSlot Mongoose model using the existing `timetableslots` collection.
 * Side Effects: Maintains compound index on { classId, semester, dayOfWeek, startTime }.
 */
const timetableSlotSchema = new Schema({
  classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  semester: { type: Number, required: true, min: 1, max: 12 },
  dayOfWeek: { type: String, enum: WEEK_DAYS, required: true },
  startTime: { type: String, required: true, trim: true, maxlength: 10 },
  endTime: { type: String, required: true, trim: true, maxlength: 10 },
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  courseTitle: { type: String, required: true, trim: true, maxlength: 160 },
  facultyName: { type: String, required: true, trim: true, maxlength: 120 },
  room: { type: String, required: true, trim: true, maxlength: 40 },
  slotType: { type: String, enum: ['lecture', 'lab', 'tutorial'], default: 'lecture' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false, collection: 'timetableslots' });

timetableSlotSchema.index({ classId: 1, semester: 1, dayOfWeek: 1, startTime: 1 });

export type TimetableSlotRecord = InferSchemaType<typeof timetableSlotSchema>;
export const TimetableSlot = (mongoose.models.TimetableSlot as mongoose.Model<TimetableSlotRecord>) || model('TimetableSlot', timetableSlotSchema);
