import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

const departmentSchema = new Schema({
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 12 },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, trim: true, maxlength: 400, default: '' },
  hodUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true, versionKey: false });

departmentSchema.index({ code: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } });
export type DepartmentRecord = InferSchemaType<typeof departmentSchema>;
export const Department = (mongoose.models.Department as mongoose.Model<DepartmentRecord>) || model('Department', departmentSchema);
