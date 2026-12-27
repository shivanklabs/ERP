import { model, Schema, type InferSchemaType } from 'mongoose';

const handoverEntrySchema = new Schema(
  {
    previousFacultyUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    newFacultyUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    changedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    changedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

/**
 * Purpose: Bind persistent academic data (attendance, assignments, marks) to a stable Course + Department + Class + Section key
 * so reassigning a portal/course to a new teacher preserves all historical records unchanged.
 */
const courseTeachingBindingSchema = new Schema(
  {
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    section: { type: String, required: true, trim: true, uppercase: true, maxlength: 16, default: 'A' },
    semester: { type: Number, required: true, min: 1, max: 12 },
    academicYear: { type: String, required: true, trim: true, maxlength: 32, default: '2026-27' },
    currentFacultyUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    handoverHistory: { type: [handoverEntrySchema], default: [] },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

courseTeachingBindingSchema.index(
  { courseOfferingId: 1, classId: 1, section: 1, semester: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type CourseTeachingBindingRecord = InferSchemaType<typeof courseTeachingBindingSchema>;
export const CourseTeachingBinding = model('CourseTeachingBinding', courseTeachingBindingSchema);
