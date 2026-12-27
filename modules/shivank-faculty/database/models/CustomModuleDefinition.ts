import { model, Schema, type InferSchemaType } from 'mongoose';

export const CUSTOM_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'checkbox',
  'student_ref',
  'url',
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_MODULE_VISIBILITIES = [
  'own_records_only',
  'assigned_users_shared',
  'department_wide_read',
] as const;
export type CustomModuleVisibility = (typeof CUSTOM_MODULE_VISIBILITIES)[number];

export const CUSTOM_MODULE_STATUSES = ['active', 'paused', 'archived'] as const;
export type CustomModuleStatus = (typeof CUSTOM_MODULE_STATUSES)[number];

const customFieldSchema = new Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 40 },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    type: { type: String, enum: CUSTOM_FIELD_TYPES, required: true },
    required: { type: Boolean, default: false },
    showInTable: { type: Boolean, default: true },
    options: { type: [String], default: [] },
    maxLength: { type: Number, min: 1, max: 2000, default: 300 },
  },
  { _id: false },
);

/**
 * Purpose: Declarative JSON schema for HOD-designed custom no-code modules inside the Faculty/Coordinator/Staff portal.
 * Inputs: Module metadata, typed field definitions, action permissions, assigned user IDs, and optional expiry date.
 * Outputs: Mongoose CustomModuleDefinition model.
 * Side Effects: Registers schema and compound lookup indexes in MongoDB.
 */
const customModuleDefinitionSchema = new Schema(
  {
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    moduleKey: { type: String, required: true, trim: true, uppercase: true, maxlength: 48 },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    fields: { type: [customFieldSchema], required: true, default: [] },
    permissions: {
      canCreate: { type: Boolean, default: true },
      canEdit: { type: Boolean, default: true },
      canDelete: { type: Boolean, default: false },
      canExportCsv: { type: Boolean, default: true },
      requireHodApproval: { type: Boolean, default: false },
    },
    visibility: {
      type: String,
      enum: CUSTOM_MODULE_VISIBILITIES,
      default: 'assigned_users_shared',
    },
    assignedUserIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [], index: true },
    expiresAt: { type: Date, default: null },
    status: { type: String, enum: CUSTOM_MODULE_STATUSES, default: 'active', index: true },
    createdByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByLoginId: { type: String, required: true, trim: true, maxlength: 60 },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

customModuleDefinitionSchema.index(
  { departmentId: 1, moduleKey: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);
customModuleDefinitionSchema.index({ assignedUserIds: 1, status: 1, deletedAt: 1 });

export type CustomModuleDefinitionRecord = InferSchemaType<typeof customModuleDefinitionSchema>;
export const CustomModuleDefinition = model('CustomModuleDefinition', customModuleDefinitionSchema);
