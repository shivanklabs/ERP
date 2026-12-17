import { model, Schema, type InferSchemaType } from 'mongoose';

export const RESOURCE_TYPES = ['ebook', 'pdf_notes', 'reference_link', 'question_bank', 'lab_manual'] as const;
export const RESOURCE_SCOPES = ['targeted', 'department', 'all_college'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];
export type ResourceScope = (typeof RESOURCE_SCOPES)[number];

const onlineResourceSchema = new Schema({
  resourceCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 40 },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 180 },
  authorOrPublisher: { type: String, trim: true, maxlength: 140, default: '' },
  resourceType: { type: String, enum: RESOURCE_TYPES, required: true, index: true },
  resourceUrl: { type: String, required: true, trim: true, maxlength: 600 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  visibilityScope: { type: String, enum: RESOURCE_SCOPES, required: true, default: 'targeted', index: true },
  targetDepartmentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Department' }], default: [], index: true },
  targetClassIds: { type: [String], default: [], index: true },
  targetCourseCodes: { type: [String], default: [], index: true },
  semester: { type: String, trim: true, maxlength: 40, default: '' },
  viewCount: { type: Number, required: true, default: 0, min: 0 },
  lastViewedAt: { type: Date, default: null },
  status: { type: String, enum: ['active', 'archived'], default: 'active', index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  deletionReason: { type: String, trim: true, maxlength: 300, default: null },
}, { timestamps: true, versionKey: false });

onlineResourceSchema.index({ departmentId: 1, status: 1, deletedAt: 1 });
onlineResourceSchema.index({ visibilityScope: 1, status: 1, deletedAt: 1 });

export type OnlineResourceRecord = InferSchemaType<typeof onlineResourceSchema>;
export const OnlineResource = model('OnlineResource', onlineResourceSchema);
