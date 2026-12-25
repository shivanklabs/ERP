import { model, Schema, type InferSchemaType } from 'mongoose';

const passwordResetCodeSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, index: true },
  codeHash: { type: String, required: true, select: false },
  attempts: { type: Number, default: 0, max: 10 },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

passwordResetCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type PasswordResetCodeRecord = InferSchemaType<typeof passwordResetCodeSchema>;
export const PasswordResetCode = model('PasswordResetCode', passwordResetCodeSchema);
