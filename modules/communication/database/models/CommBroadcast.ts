import { model, Schema, type InferSchemaType } from 'mongoose';

export const BROADCAST_CATEGORIES = [
  'DATESHEET',
  'EXAM_NOTICE',
  'LOW_ATTENDANCE',
  'FINE_ALERT',
  'GENERAL_NOTICE',
  'URGENT_CIRCULAR',
] as const;
export type BroadcastCategory = (typeof BROADCAST_CATEGORIES)[number];

export const BROADCAST_STATUSES = [
  'PENDING_HOD',
  'APPROVED',
  'REJECTED',
] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];

export const BROADCAST_PRIORITIES = ['NORMAL', 'HIGH', 'URGENT'] as const;
export type BroadcastPriority = (typeof BROADCAST_PRIORITIES)[number];

const commBroadcastSchema = new Schema(
  {
    broadcastCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 2500 },
    category: { type: String, enum: BROADCAST_CATEGORIES, required: true, index: true },
    priority: { type: String, enum: BROADCAST_PRIORITIES, default: 'NORMAL', index: true },
    status: { type: String, enum: BROADCAST_STATUSES, default: 'PENDING_HOD', index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    targetGroupId: { type: Schema.Types.ObjectId, ref: 'CommGroup', default: null, index: true },
    targetAudience: { type: String, enum: ['ALL_DEPT', 'STUDENTS', 'FACULTY', 'GROUP'], default: 'ALL_DEPT' },
    createdById: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByName: { type: String, required: true, trim: true, maxlength: 120 },
    createdByRole: { type: String, required: true, trim: true, maxlength: 40 },
    reviewedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedByName: { type: String, trim: true, maxlength: 120, default: '' },
    reviewNote: { type: String, trim: true, maxlength: 400, default: '' },
    publishedAt: { type: Date, default: null, index: true },
    externalDispatchStatus: {
      type: String,
      enum: ['NOT_REQUIRED', 'QUEUED_PROVIDER', 'SENT'],
      default: 'NOT_REQUIRED',
    },
    acknowledgedByIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

commBroadcastSchema.index({ deletedAt: 1, departmentId: 1, status: 1, createdAt: -1 });

export type CommBroadcastRecord = InferSchemaType<typeof commBroadcastSchema>;
export const CommBroadcast = model('CommBroadcast', commBroadcastSchema);
