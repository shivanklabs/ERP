import { model, Schema, type InferSchemaType } from 'mongoose';

export const COMM_THREAD_TYPES = ['ISSUE', 'REQUEST', 'COORDINATION', 'NOTICE'] as const;
export type CommThreadType = (typeof COMM_THREAD_TYPES)[number];

export const COMM_CATEGORIES = [
  'DEPT_ISSUE',
  'ACADEMIC_WORK',
  'IT_SUPPORT',
  'PRINCIPAL_REQUEST',
  'INTER_DEPT_WORK',
  'EXAM_CELL',
  'FINANCE_CELL',
  'LIBRARY',
] as const;
export type CommCategory = (typeof COMM_CATEGORIES)[number];

export const COMM_TARGETS = [
  'NONE',
  'HOD',
  'DEAN',
  'PRINCIPAL',
  'IT_CELL',
  'EXAM_CELL',
  'FINANCE_CELL',
  'LIBRARY',
] as const;
export type CommTargetCell = (typeof COMM_TARGETS)[number];

export const COMM_PRIORITIES = ['NORMAL', 'HIGH', 'URGENT'] as const;
export type CommPriority = (typeof COMM_PRIORITIES)[number];

export const COMM_STATUSES = [
  'OPEN',
  'IN_REVIEW',
  'APPROVED',
  'REJECTED',
  'RESOLVED',
  'CLOSED',
] as const;
export type CommStatus = (typeof COMM_STATUSES)[number];

const participantSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    loginId: { type: String, required: true, trim: true, maxlength: 40 },
    displayName: { type: String, required: true, trim: true, maxlength: 120 },
    role: { type: String, required: true, trim: true, maxlength: 40 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    lastReadAt: { type: Date, default: null },
  },
  { _id: false },
);

const commThreadSchema = new Schema(
  {
    threadCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    type: { type: String, enum: COMM_THREAD_TYPES, required: true, index: true },
    category: { type: String, enum: COMM_CATEGORIES, required: true, index: true },
    priority: { type: String, enum: COMM_PRIORITIES, default: 'NORMAL', index: true },
    status: { type: String, enum: COMM_STATUSES, default: 'OPEN', index: true },
    subject: { type: String, required: true, trim: true, maxlength: 160 },
    originDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    targetDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    targetCell: { type: String, enum: COMM_TARGETS, default: 'NONE', index: true },
    createdById: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByRole: { type: String, required: true, trim: true, maxlength: 40 },
    createdByName: { type: String, required: true, trim: true, maxlength: 120 },
    participants: { type: [participantSchema], default: [] },
    participantIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [], index: true },
    lastMessagePreview: { type: String, trim: true, maxlength: 180, default: '' },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastMessageById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolutionNote: { type: String, trim: true, maxlength: 500, default: '' },
    resolvedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    messageCount: { type: Number, default: 0, min: 0 },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

commThreadSchema.index({ deletedAt: 1, participantIds: 1, lastMessageAt: -1 });
commThreadSchema.index({ deletedAt: 1, originDepartmentId: 1, status: 1, lastMessageAt: -1 });
commThreadSchema.index({ deletedAt: 1, targetDepartmentId: 1, status: 1, lastMessageAt: -1 });
commThreadSchema.index({ deletedAt: 1, targetCell: 1, status: 1, lastMessageAt: -1 });

export type CommThreadRecord = InferSchemaType<typeof commThreadSchema>;
export const CommThread = model('CommThread', commThreadSchema);
