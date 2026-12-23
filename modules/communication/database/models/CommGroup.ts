import { model, Schema, type InferSchemaType } from 'mongoose';

const commGroupSchema = new Schema(
  {
    groupCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    classLabel: { type: String, trim: true, maxlength: 60, default: '' },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    createdById: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByName: { type: String, required: true, trim: true, maxlength: 120 },
    announcementOnly: { type: Boolean, default: true },
    adminIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    memberIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [], index: true },
    lastMessagePreview: { type: String, trim: true, maxlength: 180, default: '' },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    messageCount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['active', 'archived'], default: 'active', index: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

commGroupSchema.index({ deletedAt: 1, departmentId: 1, lastMessageAt: -1 });
commGroupSchema.index({ deletedAt: 1, memberIds: 1, lastMessageAt: -1 });

export type CommGroupRecord = InferSchemaType<typeof commGroupSchema>;
export const CommGroup = model('CommGroup', commGroupSchema);
