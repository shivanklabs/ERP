import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: First-class AcademicTerm entity separating historical attendance, exam, and finance records cleanly across semester promotions.
 * Inputs: Managed via /api/admin/academic-terms.
 * Outputs: AcademicTerm Mongoose model.
 * Side Effects: Enforces partial unique index on active termCode.
 */
const academicTermSchema = new Schema(
  {
    academicYear: { type: String, required: true, trim: true, maxlength: 20 },
    termCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    semesterType: { type: String, enum: ['ODD', 'EVEN', 'SUMMER'], required: true, default: 'ODD' },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isCurrent: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

academicTermSchema.index({ termCode: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } });

export type AcademicTermDoc = InferSchemaType<typeof academicTermSchema>;
export const AcademicTerm = (mongoose.models.AcademicTerm as mongoose.Model<AcademicTermDoc>) || model('AcademicTerm', academicTermSchema);
