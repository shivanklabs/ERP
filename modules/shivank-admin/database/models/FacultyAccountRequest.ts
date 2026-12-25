import { model, Schema, type InferSchemaType } from 'mongoose';

export const FACULTY_REQUEST_ROLES = ['FACULTY', 'CLASS_MENTOR', 'STAFF'] as const;
export const FACULTY_REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;

const facultyAccountRequestSchema = new Schema({
  displayName: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, index: true },
  phone: { type: String, required: true, trim: true, maxlength: 30 },
  alternateEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
  requestedRole: { type: String, enum: FACULTY_REQUEST_ROLES, default: 'FACULTY', required: true },
  isSubjectTeacher: { type: Boolean, default: false },
  subjectsTaught: { type: String, trim: true, maxlength: 240, default: '' },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  departmentCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
  departmentName: { type: String, required: true, trim: true, maxlength: 120 },
  employeeCode: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  designation: { type: String, required: true, trim: true, maxlength: 100 },
  qualification: { type: String, required: true, trim: true, maxlength: 160 },
  specialization: { type: String, trim: true, maxlength: 160, default: '' },
  experienceYears: { type: Number, min: 0, max: 60, default: 0 },
  joiningDate: { type: String, trim: true, maxlength: 20, default: '' },
  assignedClassSection: { type: String, trim: true, maxlength: 80, default: '' },
  employmentType: { type: String, enum: ['permanent', 'contractual', 'visiting', 'guest', ''], default: '' },
  gender: { type: String, enum: ['male', 'female', 'other', ''], default: '' },
  dateOfBirth: { type: String, trim: true, maxlength: 20, default: '' },
  emergencyContact: { type: String, trim: true, maxlength: 30, default: '' },
  cabinRoom: { type: String, trim: true, maxlength: 80, default: '' },
  highestDegreeUniversity: { type: String, trim: true, maxlength: 160, default: '' },
  passingYear: { type: String, trim: true, maxlength: 10, default: '' },
  currentAddress: { type: String, trim: true, maxlength: 300, default: '' },
  remarks: { type: String, trim: true, maxlength: 400, default: '' },
  status: { type: String, enum: FACULTY_REQUEST_STATUSES, default: 'pending', index: true },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedByLoginId: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  reviewedAt: { type: Date, default: null },
  reviewRemarks: { type: String, trim: true, maxlength: 300, default: '' },
  createdUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  createdLoginId: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

facultyAccountRequestSchema.index({ status: 1, departmentId: 1, createdAt: -1 });

export type FacultyAccountRequestRecord = InferSchemaType<typeof facultyAccountRequestSchema>;
export const FacultyAccountRequest = model('FacultyAccountRequest', facultyAccountRequestSchema);
