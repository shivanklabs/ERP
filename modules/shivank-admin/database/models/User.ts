import { model, Schema, type InferSchemaType } from 'mongoose';

export const USER_ROLES = ['IT_CELL_ADMIN', 'PRINCIPAL', 'DEAN', 'HOD', 'EXAM_ADMIN', 'FACULTY', 'CLASS_MENTOR', 'STUDENT', 'PARENT', 'STAFF'] as const;
export type UserRole = (typeof USER_ROLES)[number];
const assignmentSchema = new Schema({
  role: { type: String, enum: USER_ROLES, required: true },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
  classId: { type: String, trim: true, maxlength: 80 },
  permissions: { type: [String], default: [] },
}, { _id: false });

const staffDetailsSchema = new Schema({
  employeeCode: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  designation: { type: String, trim: true, maxlength: 100, default: '' },
  qualification: { type: String, trim: true, maxlength: 160, default: '' },
  specialization: { type: String, trim: true, maxlength: 160, default: '' },
  experienceYears: { type: Number, min: 0, max: 60, default: 0 },
  joiningDate: { type: String, trim: true, maxlength: 20, default: '' },
  phone: { type: String, trim: true, maxlength: 30, default: '' },
  alternateEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  currentAddress: { type: String, trim: true, maxlength: 300, default: '' },
}, { _id: false });

const userSchema = new Schema({
  loginId: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 40 },
  displayName: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, trim: true, lowercase: true, maxlength: 254, sparse: true },
  avatarUrl: { type: String, trim: true, maxlength: 280000, default: '' },
  staffDetails: { type: staffDetailsSchema, default: () => ({}) },
  passwordHash: { type: String, required: true, select: false },
  assignments: { type: [assignmentSchema], default: [] },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
  mustChangePassword: { type: Boolean, default: true },
  preferredNotificationChannel: { type: String, enum: ['email', 'whatsapp', 'sms', 'in_app'], default: 'email' },
  studentId: { type: String, trim: true, maxlength: 80, sparse: true, unique: true },
  parentProfileId: { type: String, trim: true, maxlength: 80, sparse: true, unique: true },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  deletionReason: { type: String, trim: true, maxlength: 300, default: null },
}, { timestamps: true, versionKey: false });

userSchema.index({ 'assignments.role': 1, status: 1, deletedAt: 1 });
userSchema.index({ 'assignments.departmentId': 1, 'assignments.role': 1, status: 1, deletedAt: 1 });
userSchema.index({ email: 1, deletedAt: 1 });
export type UserRecord = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);
