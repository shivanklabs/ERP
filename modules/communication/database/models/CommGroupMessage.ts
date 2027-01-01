import { model, Schema, type InferSchemaType } from 'mongoose';

const commGroupMessageSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'CommGroup', required: true, index: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    senderLoginId: { type: String, required: true, trim: true, maxlength: 40 },
    senderName: { type: String, required: true, trim: true, maxlength: 120 },
    senderRole: { type: String, required: true, trim: true, maxlength: 40 },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    isAnnouncement: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null, index: true },
    deletedById: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedByName: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

commGroupMessageSchema.index({ groupId: 1, deletedAt: 1, createdAt: 1 });

export type CommGroupMessageRecord = InferSchemaType<typeof commGroupMessageSchema>;
export const CommGroupMessage = model('CommGroupMessage', commGroupMessageSchema);
