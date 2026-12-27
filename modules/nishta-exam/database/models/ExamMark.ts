import { model, Schema, type InferSchemaType } from 'mongoose';

export const MARK_APPROVAL_STATUSES = ['DRAFT', 'SUBMITTED', 'RETURNED', 'HOD_APPROVED', 'PUBLISHED'] as const;

const examMarkSchema = new Schema(
  {
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'ExamSubject', required: true, index: true },
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    rollNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    studentName: { type: String, required: true, trim: true, maxlength: 120 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    semester: { type: Number, required: true, min: 1, max: 12 },
    facultyUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    internalMarks: { type: Number, required: true, min: 0, max: 200, default: 0 },
    externalMarks: { type: Number, required: true, min: 0, max: 200, default: 0 },
    practicalMarks: { type: Number, required: true, min: 0, max: 200, default: 0 },
    totalMarks: { type: Number, required: true, min: 0, max: 600, default: 0 },
    maxTotalMarks: { type: Number, required: true, min: 1, max: 600, default: 100 },
    percentage: { type: Number, required: true, min: 0, max: 100, default: 0 },
    grade: { type: String, required: true, trim: true, maxlength: 5 },
    gradePoints: { type: Number, required: true, min: 0, max: 10 },
    passed: { type: Boolean, required: true, default: false },
    isAbsent: { type: Boolean, default: false },
    marksheetFileName: { type: String, trim: true, maxlength: 200, default: '' },
    marksheetNote: { type: String, trim: true, maxlength: 300, default: '' },
    approvalStatus: { type: String, enum: MARK_APPROVAL_STATUSES, default: 'DRAFT', index: true },
    submittedAt: { type: Date, default: null },
    hodRemarks: { type: String, trim: true, maxlength: 300, default: '' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examMarkSchema.index(
  { examinationId: 1, subjectId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ExamMarkRecord = InferSchemaType<typeof examMarkSchema>;
export const ExamMark = model('ExamMark', examMarkSchema);
