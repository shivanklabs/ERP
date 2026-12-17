import { model, Schema, type InferSchemaType } from 'mongoose';

const studentComplaintSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  category: { type: String, enum: ['academic', 'hostel', 'facility', 'transport', 'other'], default: 'academic' },
  subject: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, required: true, trim: true, maxlength: 1000 },
  priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
  status: { type: String, enum: ['open', 'in_review', 'resolved'], default: 'open', index: true },
  resolutionNote: { type: String, trim: true, maxlength: 400, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

export type StudentComplaintRecord = InferSchemaType<typeof studentComplaintSchema>;
export const StudentComplaint = model('StudentComplaint', studentComplaintSchema);
