import { model, Schema, type InferSchemaType } from 'mongoose';

const academicHolidaySchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 140 },
  date: { type: Date, required: true, index: true },
  holidayType: { type: String, enum: ['national', 'academic', 'festival'], default: 'academic' },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

export type AcademicHolidayRecord = InferSchemaType<typeof academicHolidaySchema>;
export const AcademicHoliday = model('AcademicHoliday', academicHolidaySchema);
