import { model, Schema, type InferSchemaType } from 'mongoose';

export const EXAM_TYPES = ['INTERNAL', 'EXTERNAL', 'PRACTICAL', 'MID_TERM', 'END_TERM'] as const;
export const EXAM_STATUSES = ['DRAFT', 'SCHEDULED', 'ONGOING', 'COMPLETED', 'CANCELLED'] as const;

const examinationSchema = new Schema(
  {
    examCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    academicYear: { type: String, required: true, trim: true, maxlength: 20, index: true },
    semester: { type: Number, required: true, min: 1, max: 12, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    examType: { type: String, enum: EXAM_TYPES, required: true, index: true },
    subjectIds: { type: [{ type: Schema.Types.ObjectId, ref: 'ExamSubject' }], default: [] },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    durationMinutes: { type: Number, required: true, min: 15, max: 480, default: 180 },
    instructions: { type: String, trim: true, maxlength: 600, default: '' },
    expectedResultDate: { type: Date, default: null },
    resultAnnouncementNote: { type: String, trim: true, maxlength: 400, default: '' },
    status: { type: String, enum: EXAM_STATUSES, default: 'SCHEDULED', index: true },
    cancelReason: { type: String, trim: true, maxlength: 300, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examinationSchema.index(
  { examCode: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ExaminationRecord = InferSchemaType<typeof examinationSchema>;
export const Examination = model('Examination', examinationSchema);
