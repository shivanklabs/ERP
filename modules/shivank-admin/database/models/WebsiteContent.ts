import { model, Schema, type InferSchemaType } from 'mongoose';

const websiteContentSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'public-site', maxlength: 40 },
    content: { type: Schema.Types.Mixed, required: true },
    revision: { type: Number, required: true, min: 1, default: 1 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

export type WebsiteContentRecord = InferSchemaType<typeof websiteContentSchema>;
export const WebsiteContentModel = model('WebsiteContent', websiteContentSchema);
