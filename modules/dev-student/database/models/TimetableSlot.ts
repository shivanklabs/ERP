import { model, Schema, type InferSchemaType } from 'mongoose';

export const WEEK_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;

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
}, { timestamps: true, versionKey: false });

timetableSlotSchema.index({ classId: 1, semester: 1, dayOfWeek: 1, startTime: 1 });

export type TimetableSlotRecord = InferSchemaType<typeof timetableSlotSchema>;
export const TimetableSlot = model('TimetableSlot', timetableSlotSchema);
