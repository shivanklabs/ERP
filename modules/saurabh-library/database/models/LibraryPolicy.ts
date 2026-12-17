import { model, Schema, type InferSchemaType } from 'mongoose';

const libraryPolicySchema = new Schema({
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
  studentMaxIssues: { type: Number, required: true, default: 5, min: 1, max: 15 },
  facultyMaxIssues: { type: Number, required: true, default: 8, min: 1, max: 25 },
  staffMaxIssues: { type: Number, required: true, default: 5, min: 1, max: 15 },
  defaultLoanDays: { type: Number, required: true, default: 14, min: 1, max: 30 },
  fineRatePerDay: { type: Number, required: true, default: 5, min: 0, max: 100 },
  graceDays: { type: Number, required: true, default: 0, min: 0, max: 7 },
  holidayDates: { type: [String], default: [] },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, versionKey: false });

libraryPolicySchema.index({ departmentId: 1 }, { unique: true });

export type LibraryPolicyRecord = InferSchemaType<typeof libraryPolicySchema>;
export const LibraryPolicy = model('LibraryPolicy', libraryPolicySchema);
