import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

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
  'DRAFT',
  'PENDING_HOD',
  'APPROVED',
  'REJECTED',
  'RECALLED',
] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];

export const BROADCAST_PRIORITIES = ['NORMAL', 'HIGH', 'URGENT'] as const;
export type BroadcastPriority = (typeof BROADCAST_PRIORITIES)[number];

export const NOTICE_FORMAT_MODES = ['FORMAL', 'INFORMAL'] as const;
export type NoticeFormatMode = (typeof NOTICE_FORMAT_MODES)[number];

export const NOTICE_SCOPE_TYPES = [
  'ASSIGNED_CLASS',
  'MENTOR_CLASS',
  'DEPARTMENT',
  'EXAM_CELL',
  'FINANCE_CELL',
  'COLLEGE',
  'CUSTOM_IDS',
] as const;
export type NoticeScopeType = (typeof NOTICE_SCOPE_TYPES)[number];

export const NOTICE_RESOLUTION_MODES = ['AUTO_DETECTED', 'MANUAL_EDITED', 'ERP_GENERATED'] as const;
export type NoticeResolutionMode = (typeof NOTICE_RESOLUTION_MODES)[number];

export const NOTICE_CONFIDENCE_LEVELS = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type NoticeConfidenceLevel = (typeof NOTICE_CONFIDENCE_LEVELS)[number];

const formattedBodySchema = new Schema(
  {
    header: { type: String, trim: true, maxlength: 200, default: '' },
    subject: { type: String, trim: true, maxlength: 200, default: '' },
    body: { type: String, trim: true, maxlength: 4000, default: '' },
    issuedByName: { type: String, trim: true, maxlength: 120, default: '' },
    issuedByDesignation: { type: String, trim: true, maxlength: 120, default: '' },
    issuedAt: { type: Date, default: null },
  },
  { _id: false },
);

const targetScopeSchema = new Schema(
  {
    scopeType: { type: String, enum: NOTICE_SCOPE_TYPES, default: 'DEPARTMENT' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
    programId: { type: Schema.Types.ObjectId, ref: 'Program', default: null },
    courseOfferingIds: { type: [Schema.Types.ObjectId], ref: 'CourseOffering', default: [] },
    section: { type: String, trim: true, uppercase: true, maxlength: 16, default: '' },
    semester: { type: Number, min: 1, max: 12, default: null },
    resolvedUserIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    includeParents: { type: Boolean, default: false },
  },
  { _id: false },
);

const resolutionMetaSchema = new Schema(
  {
    mode: { type: String, enum: NOTICE_RESOLUTION_MODES, default: 'AUTO_DETECTED' },
    confidence: { type: String, enum: NOTICE_CONFIDENCE_LEVELS, default: 'MEDIUM' },
    matchedSignals: { type: [String], default: [] },
    excludedOutOfScopeCount: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const attachmentSchema = new Schema(
  {
    fileId: { type: String, required: true, trim: true, maxlength: 120 },
    filename: { type: String, required: true, trim: true, maxlength: 180 },
    mimeType: { type: String, required: true, trim: true, maxlength: 100 },
    sizeBytes: { type: Number, required: true, min: 1, max: 10_000_000 },
    kind: { type: String, enum: ['IMAGE', 'PDF'], required: true },
  },
  { _id: false },
);

/**
 * Purpose: Store official college notices, circulars, class updates, and datesheets with backward-compatible
 * Phase 1 Smart Notice fields (formatMode, refNumber, formattedBody, targetScope, resolutionMeta, attachments).
 */
const commBroadcastSchema = new Schema(
  {
    broadcastCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    refNumber: { type: String, trim: true, uppercase: true, maxlength: 64, default: '', index: true },
    formatMode: { type: String, enum: NOTICE_FORMAT_MODES, default: 'FORMAL' },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 2500 },
    formattedBody: { type: formattedBodySchema, default: undefined },
    category: { type: String, enum: BROADCAST_CATEGORIES, required: true, index: true },
    priority: { type: String, enum: BROADCAST_PRIORITIES, default: 'NORMAL', index: true },
    status: { type: String, enum: BROADCAST_STATUSES, default: 'PENDING_HOD', index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    targetGroupId: { type: Schema.Types.ObjectId, ref: 'CommGroup', default: null, index: true },
    targetAudience: { type: String, enum: ['ALL_DEPT', 'STUDENTS', 'FACULTY', 'GROUP'], default: 'ALL_DEPT' },
    targetScope: { type: targetScopeSchema, default: undefined },
    resolutionMeta: { type: resolutionMetaSchema, default: undefined },
    attachments: { type: [attachmentSchema], default: [] },
    createdById: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByName: { type: String, required: true, trim: true, maxlength: 120 },
    createdByRole: { type: String, required: true, trim: true, maxlength: 40 },
    reviewedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedByName: { type: String, trim: true, maxlength: 120, default: '' },
    reviewNote: { type: String, trim: true, maxlength: 400, default: '' },
    publishedAt: { type: Date, default: null, index: true },
    undoWindowUntil: { type: Date, default: null, index: true },
    undoneAt: { type: Date, default: null },
    recalledAt: { type: Date, default: null },
    recalledById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    recalledByName: { type: String, trim: true, maxlength: 120, default: '' },
    recallReason: { type: String, trim: true, maxlength: 300, default: '' },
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
commBroadcastSchema.index({ deletedAt: 1, status: 1, 'targetScope.resolvedUserIds': 1, publishedAt: -1 });

export type CommBroadcastRecord = InferSchemaType<typeof commBroadcastSchema>;
export const CommBroadcast = (mongoose.models.CommBroadcast as mongoose.Model<CommBroadcastRecord>)
  || model('CommBroadcast', commBroadcastSchema);
