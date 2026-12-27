import { model, Schema, type InferSchemaType } from 'mongoose';

export const RESULT_STATUSES = ['PASS', 'FAIL', 'SUPPLEMENTARY', 'WITHHELD'] as const;

const resultSubjectSchema = new Schema(
  {
    subjectId: { type: Schema.Types.ObjectId, ref: 'ExamSubject', required: true },
    subjectCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    subjectTitle: { type: String, required: true, trim: true, maxlength: 160 },
    credits: { type: Number, required: true, min: 1, max: 10 },
    internalMarks: { type: Number, required: true, min: 0 },
    externalMarks: { type: Number, required: true, min: 0 },
    practicalMarks: { type: Number, required: true, min: 0 },
    totalMarks: { type: Number, required: true, min: 0 },
    maxMarks: { type: Number, required: true, min: 1 },
    percentage: { type: Number, required: true, min: 0, max: 100 },
    grade: { type: String, required: true, trim: true, maxlength: 5 },
    gradePoints: { type: Number, required: true, min: 0, max: 10 },
    status: { type: String, enum: ['PASS', 'FAIL', 'ABSENT'], required: true },
  },
  { _id: false },
);

const examResultSchema = new Schema(
  {
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    rollNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    studentName: { type: String, required: true, trim: true, maxlength: 120 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    semester: { type: Number, required: true, min: 1, max: 12, index: true },
    academicYear: { type: String, required: true, trim: true, maxlength: 20 },
    subjectResults: { type: [resultSubjectSchema], default: [] },
    totalObtained: { type: Number, required: true, min: 0 },
    totalMax: { type: Number, required: true, min: 1 },
    percentage: { type: Number, required: true, min: 0, max: 100 },
    sgpa: { type: Number, required: true, min: 0, max: 10 },
    cgpa: { type: Number, required: true, min: 0, max: 10 },
    resultStatus: { type: String, enum: RESULT_STATUSES, required: true, index: true },
    isPublished: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date, default: null },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examResultSchema.index(
  { examinationId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ExamResultRecord = InferSchemaType<typeof examResultSchema>;
export const ExamResult = model('ExamResult', examResultSchema);
