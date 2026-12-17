import { model, Schema, type InferSchemaType } from 'mongoose';

const examSubjectSchema = new Schema(
  {
    subjectCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', default: null },
    semester: { type: Number, required: true, min: 1, max: 12, index: true },
    credits: { type: Number, required: true, min: 1, max: 10, default: 4 },
    maxInternalMarks: { type: Number, required: true, min: 0, max: 200, default: 30 },
    maxExternalMarks: { type: Number, required: true, min: 0, max: 200, default: 70 },
    maxPracticalMarks: { type: Number, required: true, min: 0, max: 200, default: 0 },
    passingPercentage: { type: Number, required: true, min: 1, max: 100, default: 40 },
    hasPractical: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examSubjectSchema.index(
  { subjectCode: 1, departmentId: 1, semester: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ExamSubjectRecord = InferSchemaType<typeof examSubjectSchema>;
export const ExamSubject = model('ExamSubject', examSubjectSchema);
