import { model, Schema, type InferSchemaType } from 'mongoose';

const admissionInquirySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, trim: true, maxlength: 24 },
    programme: { type: String, required: true, trim: true, maxlength: 160 },
    status: { type: String, enum: ['new', 'contacted', 'resolved'], default: 'new', index: true },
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
