import { model, Schema, type InferSchemaType } from 'mongoose';

export const ADMIT_CARD_STATUSES = ['ISSUED', 'REVOKED'] as const;

const admitCardEntrySchema = new Schema(
  {
    subjectCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    subjectTitle: { type: String, required: true, trim: true, maxlength: 160 },
    examDate: { type: Date, required: true },
    startTime: { type: String, required: true, trim: true, maxlength: 10 },
    endTime: { type: String, required: true, trim: true, maxlength: 10 },
    roomNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    seatLabel: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  },
  { _id: false },
);

const admitCardSchema = new Schema(
  {
    admitCardNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    registrationId: { type: Schema.Types.ObjectId, ref: 'ExamRegistration', required: true },
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    rollNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    studentName: { type: String, required: true, trim: true, maxlength: 120 },
    photoUrl: { type: String, trim: true, maxlength: 500, default: '' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
    departmentName: { type: String, required: true, trim: true, maxlength: 120 },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    semester: { type: Number, required: true, min: 1, max: 12 },
    examCenter: { type: String, required: true, trim: true, maxlength: 160, default: 'Main Examination Block' },
    entries: { type: [admitCardEntrySchema], default: [] },
    status: { type: String, enum: ADMIT_CARD_STATUSES, default: 'ISSUED', index: true },
    revokeReason: { type: String, trim: true, maxlength: 300, default: '' },
    issuedAt: { type: Date, default: () => new Date() },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

admitCardSchema.index(
  { admitCardNumber: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);
admitCardSchema.index(
  { examinationId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type AdmitCardRecord = InferSchemaType<typeof admitCardSchema>;
export const AdmitCard = model('AdmitCard', admitCardSchema);
