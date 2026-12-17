import { model, Schema, type InferSchemaType } from 'mongoose';

const gatepassRequestSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  passType: { type: String, enum: ['day_out', 'weekend', 'medical', 'home'], default: 'day_out' },
  destination: { type: String, required: true, trim: true, maxlength: 160 },
  reason: { type: String, required: true, trim: true, maxlength: 400 },
  outDate: { type: Date, required: true },
  returnDate: { type: Date, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  remarks: { type: String, trim: true, maxlength: 300, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

export type GatepassRequestRecord = InferSchemaType<typeof gatepassRequestSchema>;
export const GatepassRequest = model('GatepassRequest', gatepassRequestSchema);
