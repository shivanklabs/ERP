import { model, Schema, type InferSchemaType } from 'mongoose';

export const OVERRIDE_REQUEST_STATUSES = ['pending', 'executed', 'rejected'] as const;
export type OverrideRequestStatus = (typeof OVERRIDE_REQUEST_STATUSES)[number];

/**
 * Purpose: Track staff/HOD/Dean emergency override requests executed by IT_CELL_ADMIN via module adminContract handlers.
 * Inputs: Target moduleId, actionKey, targetId, optional payload/expectedUpdatedAt, mandatory reason, and requester/executor metadata.
 * Outputs: Mongoose AdminOverrideRequest model.
 * Side Effects: Registers schema and lookup indexes in MongoDB.
 */
const adminOverrideRequestSchema = new Schema(
  {
    moduleId: { type: String, required: true, trim: true, lowercase: true, maxlength: 48, index: true },
    actionKey: { type: String, required: true, trim: true, maxlength: 64 },
    targetId: { type: String, required: true, trim: true, maxlength: 120 },
    payload: { type: Schema.Types.Mixed, default: {} },
    expectedUpdatedAt: { type: String, trim: true, maxlength: 64, default: null },
    reason: { type: String, required: true, trim: true, maxlength: 300 },
    status: { type: String, enum: OVERRIDE_REQUEST_STATUSES, default: 'pending', index: true },
    requestedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByLoginId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    requestedByName: { type: String, required: true, trim: true, maxlength: 120 },
    executedByLoginId: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
    executedAt: { type: Date, default: null },
    beforeSnapshot: { type: Schema.Types.Mixed, default: null },
    afterSnapshot: { type: Schema.Types.Mixed, default: null },
    errorMessage: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { timestamps: true, versionKey: false },
);

adminOverrideRequestSchema.index({ status: 1, createdAt: -1 });
adminOverrideRequestSchema.index({ moduleId: 1, status: 1 });

export type AdminOverrideRequestRecord = InferSchemaType<typeof adminOverrideRequestSchema>;
export const AdminOverrideRequest = model('AdminOverrideRequest', adminOverrideRequestSchema);
