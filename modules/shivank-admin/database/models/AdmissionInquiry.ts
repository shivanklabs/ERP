import { model, Schema, type InferSchemaType } from 'mongoose';

const admissionInquirySchema = new Schema(
  {
    referenceCode: { type: String, trim: true, uppercase: true, maxlength: 32, sparse: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, trim: true, maxlength: 24 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    programme: { type: String, required: true, trim: true, maxlength: 160 },
    fatherOrGuardianName: { type: String, trim: true, maxlength: 120, default: '' },
    dateOfBirth: { type: String, trim: true, maxlength: 20, default: '' },
    gender: { type: String, trim: true, maxlength: 20, default: '' },
    category: { type: String, trim: true, maxlength: 30, default: '' },
    lastQualification: { type: String, trim: true, maxlength: 120, default: '' },
    boardOrUniversity: { type: String, trim: true, maxlength: 120, default: '' },
    percentageOrCgpa: { type: String, trim: true, maxlength: 24, default: '' },
    passingYear: { type: String, trim: true, maxlength: 10, default: '' },
    cityState: { type: String, trim: true, maxlength: 120, default: '' },
    preferredMode: {
      type: String,
      enum: ['Phone Call', 'Online Counselling', 'Campus Visit'],
      default: 'Phone Call',
    },
    applicantQuery: { type: String, trim: true, maxlength: 600, default: '' },
    status: { type: String, enum: ['new', 'contacted', 'resolved'], default: 'new', index: true },
    counsellorName: { type: String, trim: true, maxlength: 120, default: '' },
    counsellorResponse: { type: String, trim: true, maxlength: 800, default: '' },
    followUpDate: { type: String, trim: true, maxlength: 20, default: '' },
    respondedAt: { type: Date, default: null },
    statusUpdatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    statusUpdatedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

admissionInquirySchema.index({ createdAt: -1 });

export type AdmissionInquiryRecord = InferSchemaType<typeof admissionInquirySchema>;
export const AdmissionInquiry = model('AdmissionInquiry', admissionInquirySchema);
