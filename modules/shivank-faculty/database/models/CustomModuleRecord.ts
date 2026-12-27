import { model, Schema, type InferSchemaType } from 'mongoose';

export const CUSTOM_RECORD_APPROVAL_STATUSES = [
  'not_required',
  'pending',
  'approved',
  'rejected',
] as const;
export type CustomRecordApprovalStatus = (typeof CUSTOM_RECORD_APPROVAL_STATUSES)[number];

/**
 * Purpose: Store validated data entries submitted inside HOD-designed CustomModuleDefinition apps.
 * Inputs: Module reference, department scope, Zod-validated dynamic data object, optional student reference, and approval metadata.
 * Outputs: Mongoose CustomModuleRecord model.
 * Side Effects: Registers schema and compound lookup indexes in MongoDB.
 */
const customModuleRecordSchema = new Schema(
  {
    moduleId: { type: Schema.Types.ObjectId, ref: 'CustomModuleDefinition', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    data: { type: Schema.Types.Mixed, required: true, default: {} },
    linkedStudentId: { type: String, trim: true, uppercase: true, maxlength: 80, default: '', index: true },
    approvalStatus: {
      type: String,
      enum: CUSTOM_RECORD_APPROVAL_STATUSES,
      default: 'not_required',
      index: true,
    },
    approvalRemarks: { type: String, trim: true, maxlength: 300, default: '' },
    reviewedByLoginId: { type: String, trim: true, maxlength: 60, default: '' },
    reviewedAt: { type: Date, default: null },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    createdByName: { type: String, required: true, trim: true, maxlength: 120 },
    createdByLoginId: { type: String, required: true, trim: true, maxlength: 60 },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

customModuleRecordSchema.index({ moduleId: 1, deletedAt: 1, createdAt: -1 });
customModuleRecordSchema.index({ moduleId: 1, approvalStatus: 1, deletedAt: 1 });

export type CustomModuleRecordDoc = InferSchemaType<typeof customModuleRecordSchema>;
export const CustomModuleRecord = model('CustomModuleRecord', customModuleRecordSchema);
