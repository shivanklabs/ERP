import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: Canonical institutional AcademicHoliday model shared across portals.
 * Inputs: Holiday title, date, type, and optional description.
 * Outputs: AcademicHoliday Mongoose model using the existing `academicholidays` collection.
 * Side Effects: Indexes date and deletedAt.
 */
const academicHolidaySchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 140 },
  date: { type: Date, required: true, index: true },
  holidayType: { type: String, enum: ['national', 'academic', 'festival'], default: 'academic' },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false, collection: 'academicholidays' });

export type AcademicHolidayRecord = InferSchemaType<typeof academicHolidaySchema>;
export const AcademicHoliday = (mongoose.models.AcademicHoliday as mongoose.Model<AcademicHolidayRecord>) || model('AcademicHoliday', academicHolidaySchema);
