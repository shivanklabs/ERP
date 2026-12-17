import { model, Schema, type InferSchemaType } from 'mongoose';

export const ELIGIBILITY_STATUSES = ['ELIGIBLE', 'DETAINED', 'PENDING'] as const;
export const REGISTRATION_STATUSES = ['REGISTERED', 'CANCELLED'] as const;

const examRegistrationSchema = new Schema(
  {
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    rollNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40, index: true },
    studentName: { type: String, required: true, trim: true, maxlength: 120 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    semester: { type: Number, required: true, min: 1, max: 12 },
    subjectIds: { type: [{ type: Schema.Types.ObjectId, ref: 'ExamSubject' }], default: [] },
    eligibilityStatus: { type: String, enum: ELIGIBILITY_STATUSES, default: 'ELIGIBLE', index: true },
    eligibilityRemarks: { type: String, trim: true, maxlength: 300, default: '' },
    registrationStatus: { type: String, enum: REGISTRATION_STATUSES, default: 'REGISTERED', index: true },
    registeredBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examRegistrationSchema.index(
  { examinationId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ExamRegistrationRecord = InferSchemaType<typeof examRegistrationSchema>;
export const ExamRegistration = model('ExamRegistration', examRegistrationSchema);
