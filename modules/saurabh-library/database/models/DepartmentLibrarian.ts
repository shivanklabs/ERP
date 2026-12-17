import { model, Schema, type InferSchemaType } from 'mongoose';

const departmentLibrarianSchema = new Schema({
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  deletionReason: { type: String, trim: true, maxlength: 300, default: null },
}, { timestamps: true, versionKey: false });

departmentLibrarianSchema.index(
  { departmentId: 1 },
  { unique: true, partialFilterExpression: { status: 'active', deletedAt: null } },
);
departmentLibrarianSchema.index({ userId: 1, status: 1, deletedAt: 1 });

export type DepartmentLibrarianRecord = InferSchemaType<typeof departmentLibrarianSchema>;
export const DepartmentLibrarian = model('DepartmentLibrarian', departmentLibrarianSchema);
