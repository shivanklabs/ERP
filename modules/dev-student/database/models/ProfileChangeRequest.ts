import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: Store student-submitted requests to change official StudentProfile contact, guardian, or address fields.
 * Approved requests are applied to canonical shared/academics-core StudentProfile by Admin/Department roles with AuditLog.
 */
const profileChangeRequestSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  requestedPhone: { type: String, trim: true, maxlength: 20, default: '' },
  requestedAlternateEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  requestedGuardianContactName: { type: String, trim: true, maxlength: 120, default: '' },
  requestedGuardianPhone: { type: String, trim: true, maxlength: 20, default: '' },
  requestedCurrentAddress: { type: String, trim: true, maxlength: 300, default: '' },
  reason: { type: String, required: true, trim: true, maxlength: 400 },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  reviewNote: { type: String, trim: true, maxlength: 300, default: '' },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false, collection: 'profilechangerequests' });

export type ProfileChangeRequestRecord = InferSchemaType<typeof profileChangeRequestSchema>;
export const ProfileChangeRequest = (mongoose.models.ProfileChangeRequest as mongoose.Model<ProfileChangeRequestRecord>)
  || model('ProfileChangeRequest', profileChangeRequestSchema);
