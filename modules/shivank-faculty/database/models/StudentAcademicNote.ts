import { model, Schema, type InferSchemaType } from 'mongoose';

export const ACADEMIC_NOTE_CATEGORIES = [
  'academic',
  'attendance',
  'behavior',
  'achievement',
  'mentoring',
] as const;
export type AcademicNoteCategory = (typeof ACADEMIC_NOTE_CATEGORIES)[number];

/**
 * Purpose: Store teacher/HOD academic remarks separately from Admin-registered StudentProfile personal/govt fields.
 * Inputs: Scoped studentId, departmentId, classId, category, title, body, visibility flags, and author metadata.
 * Outputs: Mongoose StudentAcademicNote model.
 * Side Effects: Registers schema and compound lookup indexes in MongoDB.
 */
const studentAcademicNoteSchema = new Schema(
  {
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    courseCode: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
    category: { type: String, enum: ACADEMIC_NOTE_CATEGORIES, default: 'academic', index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 1000 },
    visibleToStudent: { type: Boolean, default: false },
    visibleToParent: { type: Boolean, default: false },
    authorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    authorName: { type: String, required: true, trim: true, maxlength: 120 },
    authorLoginId: { type: String, required: true, trim: true, maxlength: 60 },
    authorRole: { type: String, required: true, trim: true, maxlength: 40 },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

studentAcademicNoteSchema.index({ studentId: 1, deletedAt: 1, createdAt: -1 });

export type StudentAcademicNoteRecord = InferSchemaType<typeof studentAcademicNoteSchema>;
export const StudentAcademicNote = model('StudentAcademicNote', studentAcademicNoteSchema);
