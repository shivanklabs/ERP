import { model, Schema, type InferSchemaType } from 'mongoose';

export const COMM_GROUP_TYPES = ['STUDENT_CHAT', 'FACULTY_OFFICIAL'] as const;
export type CommGroupType = (typeof COMM_GROUP_TYPES)[number];

const commGroupJoinRequestSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    loginId: { type: String, required: true, trim: true, maxlength: 60 },
    displayName: { type: String, required: true, trim: true, maxlength: 120 },
    role: { type: String, required: true, trim: true, maxlength: 40 },
    note: { type: String, trim: true, maxlength: 240, default: '' },
    requestedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const commGroupSchema = new Schema(
  {
    groupCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 32 },
    groupType: { type: String, enum: COMM_GROUP_TYPES, default: 'STUDENT_CHAT', index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    classLabel: { type: String, trim: true, maxlength: 60, default: '' },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    createdById: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByName: { type: String, required: true, trim: true, maxlength: 120 },
    announcementOnly: { type: Boolean, default: false },
    adminIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    memberIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [], index: true },
    joinRequests: { type: [commGroupJoinRequestSchema], default: [] },
    lastMessagePreview: { type: String, trim: true, maxlength: 180, default: '' },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    messageCount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['active', 'archived'], default: 'active', index: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

commGroupSchema.index({ deletedAt: 1, groupType: 1, departmentId: 1, lastMessageAt: -1 });
commGroupSchema.index({ deletedAt: 1, departmentId: 1, lastMessageAt: -1 });
commGroupSchema.index({ deletedAt: 1, memberIds: 1, lastMessageAt: -1 });

export type CommGroupRecord = InferSchemaType<typeof commGroupSchema>;
export const CommGroup = model('CommGroup', commGroupSchema);
