import { model, Schema, type InferSchemaType } from 'mongoose';

export const REVALUATION_TYPES = ['RECHECKING', 'REVALUATION'] as const;
export const REVALUATION_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'] as const;

const revaluationRequestSchema = new Schema(
  {
    requestNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    resultId: { type: Schema.Types.ObjectId, ref: 'ExamResult', required: true },
    markId: { type: Schema.Types.ObjectId, ref: 'ExamMark', required: true },
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'ExamSubject', required: true },
    subjectCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    subjectTitle: { type: String, required: true, trim: true, maxlength: 160 },
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    rollNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    studentName: { type: String, required: true, trim: true, maxlength: 120 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    requestType: { type: String, enum: REVALUATION_TYPES, default: 'REVALUATION' },
    reason: { type: String, required: true, trim: true, maxlength: 600 },
    originalInternalMarks: { type: Number, required: true, min: 0 },
    originalExternalMarks: { type: Number, required: true, min: 0 },
    originalPracticalMarks: { type: Number, required: true, min: 0 },
    originalTotalMarks: { type: Number, required: true, min: 0 },
    revisedInternalMarks: { type: Number, min: 0, default: null },
    revisedExternalMarks: { type: Number, min: 0, default: null },
    revisedPracticalMarks: { type: Number, min: 0, default: null },
    revisedTotalMarks: { type: Number, min: 0, default: null },
    status: { type: String, enum: REVALUATION_STATUSES, default: 'SUBMITTED', index: true },
    adminRemarks: { type: String, trim: true, maxlength: 500, default: '' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

revaluationRequestSchema.index(
  { requestNumber: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type RevaluationRequestRecord = InferSchemaType<typeof revaluationRequestSchema>;
export const RevaluationRequest = model('RevaluationRequest', revaluationRequestSchema);
