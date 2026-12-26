import { model, Schema, type InferSchemaType } from 'mongoose';

export const SEMESTER_STATUSES = ['ACTIVE', 'UPCOMING', 'CLOSED'] as const;

const academicSemesterSchema = new Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    semesterNumber: { type: Number, required: true, min: 1, max: 12 },
    academicYear: { type: String, required: true, trim: true, maxlength: 20 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    status: { type: String, enum: SEMESTER_STATUSES, default: 'ACTIVE', index: true },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

academicSemesterSchema.index(
  { code: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type AcademicSemesterRecord = InferSchemaType<typeof academicSemesterSchema>;
export const AcademicSemester = model('AcademicSemester', academicSemesterSchema);
