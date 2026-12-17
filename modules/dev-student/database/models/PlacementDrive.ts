import { model, Schema, type InferSchemaType } from 'mongoose';

const placementDriveSchema = new Schema({
  companyName: { type: String, required: true, trim: true, maxlength: 140 },
  role: { type: String, required: true, trim: true, maxlength: 140 },
  ctc: { type: String, required: true, trim: true, maxlength: 60 },
  location: { type: String, required: true, trim: true, maxlength: 120 },
  driveDate: { type: Date, required: true },
  deadline: { type: Date, required: true },
  minCgpa: { type: Number, required: true, min: 0, max: 10 },
  eligibleBranches: { type: [String], default: ['CSE'] },
  applyLink: { type: String, required: true, trim: true, maxlength: 500 },
  description: { type: String, trim: true, maxlength: 600, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

export type PlacementDriveRecord = InferSchemaType<typeof placementDriveSchema>;
export const PlacementDrive = model('PlacementDrive', placementDriveSchema);
