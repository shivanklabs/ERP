import { model, Schema, type InferSchemaType } from 'mongoose';

const resourceBookmarkSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  resourceId: { type: Schema.Types.ObjectId, ref: 'OnlineResource', required: true, index: true },
  note: { type: String, trim: true, maxlength: 200, default: '' },
}, { timestamps: true, versionKey: false });

resourceBookmarkSchema.index({ userId: 1, resourceId: 1 }, { unique: true });

export type ResourceBookmarkRecord = InferSchemaType<typeof resourceBookmarkSchema>;
export const ResourceBookmark = model('ResourceBookmark', resourceBookmarkSchema);
