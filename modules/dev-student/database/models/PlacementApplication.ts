import { model, Schema, type InferSchemaType } from 'mongoose';

const placementApplicationSchema = new Schema({
  driveId: { type: Schema.Types.ObjectId, ref: 'PlacementDrive', required: true, index: true },
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  resumeUrl: { type: String, required: true, trim: true, maxlength: 500 },
  skills: { type: String, required: true, trim: true, maxlength: 300 },
  coverNote: { type: String, trim: true, maxlength: 800, default: '' },
  status: { type: String, enum: ['applied', 'shortlisted', 'selected', 'rejected'], default: 'applied' },
  appliedAt: { type: Date, default: () => new Date() },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

placementApplicationSchema.index({ driveId: 1, studentId: 1 }, { unique: true });

export type PlacementApplicationRecord = InferSchemaType<typeof placementApplicationSchema>;
export const PlacementApplication = model('PlacementApplication', placementApplicationSchema);
