import { model, Schema, type InferSchemaType } from 'mongoose';

export const COMM_MESSAGE_KINDS = ['TEXT', 'STATUS_CHANGE', 'SYSTEM'] as const;
export type CommMessageKind = (typeof COMM_MESSAGE_KINDS)[number];

const commMessageSchema = new Schema(
  {
    threadId: { type: Schema.Types.ObjectId, ref: 'CommThread', required: true, index: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    senderLoginId: { type: String, required: true, trim: true, maxlength: 40 },
    senderName: { type: String, required: true, trim: true, maxlength: 120 },
    senderRole: { type: String, required: true, trim: true, maxlength: 40 },
    senderDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
    kind: { type: String, enum: COMM_MESSAGE_KINDS, default: 'TEXT' },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    statusFrom: { type: String, trim: true, maxlength: 24, default: null },
    statusTo: { type: String, trim: true, maxlength: 24, default: null },
    deletedAt: { type: Date, default: null, index: true },
    deletedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedByName: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

commMessageSchema.index({ threadId: 1, deletedAt: 1, createdAt: 1 });

export type CommMessageRecord = InferSchemaType<typeof commMessageSchema>;
export const CommMessage = model('CommMessage', commMessageSchema);
