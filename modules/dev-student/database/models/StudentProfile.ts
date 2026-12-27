import { model, Schema, type InferSchemaType } from 'mongoose';

const studentProfileSchema = new Schema({
  studentId: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 80 },
  userId: { type: Schema.Types.ObjectId, ref: 'User', unique: true, sparse: true },
  rollNumber: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 40 },
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  departmentCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
  departmentName: { type: String, required: true, trim: true, maxlength: 120 },
  classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  semester: { type: Number, required: true, min: 1, max: 12 },
  academicYear: { type: String, required: true, trim: true, maxlength: 20 },
  admissionBatch: { type: String, required: true, trim: true, maxlength: 30 },
  program: { type: String, trim: true, maxlength: 80, default: 'B.Tech' },
  avatarUrl: { type: String, trim: true, maxlength: 280000, default: '' },
  mentorName: { type: String, trim: true, maxlength: 120, default: 'Assigned Class Mentor' },
  collegeEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  phone: { type: String, trim: true, maxlength: 20, default: '' },
  alternateEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  guardianContactName: { type: String, trim: true, maxlength: 120, default: '' },
  guardianPhone: { type: String, trim: true, maxlength: 20, default: '' },
  currentAddress: { type: String, trim: true, maxlength: 300, default: '' },
  status: { type: String, enum: ['active', 'inactive', 'graduated'], default: 'active', index: true },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

studentProfileSchema.index({ classId: 1, semester: 1, deletedAt: 1 });
studentProfileSchema.index({ departmentId: 1, status: 1, deletedAt: 1 });

export type StudentProfileRecord = InferSchemaType<typeof studentProfileSchema>;
export const StudentProfile = model('StudentProfile', studentProfileSchema);
