import { model, Schema, type InferSchemaType } from 'mongoose';

const profileChangeRequestSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  requestedPhone: { type: String, trim: true, maxlength: 20, default: '' },
  requestedAlternateEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  reason: { type: String, required: true, trim: true, maxlength: 400 },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  reviewNote: { type: String, trim: true, maxlength: 300, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

export type ProfileChangeRequestRecord = InferSchemaType<typeof profileChangeRequestSchema>;
export const ProfileChangeRequest = model('ProfileChangeRequest', profileChangeRequestSchema);
