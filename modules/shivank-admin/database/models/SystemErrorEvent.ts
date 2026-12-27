import { model, Schema, type InferSchemaType } from 'mongoose';

export const SYSTEM_ERROR_MODULES = ['admin', 'faculty', 'student', 'library', 'parent', 'exam', 'finance', 'comm', 'auth', 'other'] as const;
export type SystemErrorModule = (typeof SYSTEM_ERROR_MODULES)[number];

const systemErrorEventSchema = new Schema({
  requestId: { type: String, required: true, maxlength: 40, index: true },
  module: { type: String, enum: SYSTEM_ERROR_MODULES, required: true, index: true },
  method: { type: String, required: true, maxlength: 12 },
  path: { type: String, required: true, maxlength: 200 },
  statusCode: { type: Number, required: true, index: true },
  errorType: { type: String, required: true, maxlength: 80 },
  messageSummary: { type: String, required: true, maxlength: 240 },
  actorLoginId: { type: String, maxlength: 40, default: null },
  resolved: { type: Boolean, default: false, index: true },
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  resolvedAt: { type: Date, default: null },
  resolutionNote: { type: String, trim: true, maxlength: 300, default: '' },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

// Auto-expire incident records after 30 days so the collection remains bounded.
systemErrorEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });
systemErrorEventSchema.index({ resolved: 1, createdAt: -1 });

export type SystemErrorEventRecord = InferSchemaType<typeof systemErrorEventSchema>;
export const SystemErrorEvent = model('SystemErrorEvent', systemErrorEventSchema);
