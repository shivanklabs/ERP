import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: First-class academic Program/Degree entity (e.g., B.Tech CSE, BCA, M.Tech) linked to Department.
 * Keeps existing string fields on StudentProfile/CourseOffering backward compatible.
 * Inputs: Managed via /api/admin/programs.
 * Outputs: Program Mongoose model.
 * Side Effects: Enforces partial unique index on active program code.
 */
const programSchema = new Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    degreeType: {
      type: String,
      enum: ['UG', 'PG', 'DIPLOMA', 'PHD', 'CERTIFICATE'],
      required: true,
      default: 'UG',
    },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    durationSemesters: { type: Number, required: true, min: 1, max: 16, default: 8 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    highlights: { type: [String], default: [] },
    eligibility: { type: String, trim: true, maxlength: 300, default: '' },
    totalSeats: { type: Number, min: 0, max: 10000, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

programSchema.index({ code: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } });

export type ProgramDoc = InferSchemaType<typeof programSchema>;
export const Program = (mongoose.models.Program as mongoose.Model<ProgramDoc>) || model('Program', programSchema);
