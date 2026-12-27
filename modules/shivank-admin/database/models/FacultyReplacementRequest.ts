import { model, Schema, type InferSchemaType } from 'mongoose';

const replacementFacultySchema = new Schema(
  {
    displayName: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    role: { type: String, enum: ['FACULTY', 'CLASS_MENTOR'], required: true, default: 'FACULTY' },
    classId: { type: String, trim: true, uppercase: true, maxlength: 80, default: '' },
    avatarUrl: { type: String, trim: true, maxlength: 280000, default: '' },
    employeeCode: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
    designation: { type: String, trim: true, maxlength: 100, default: '' },
    qualification: { type: String, trim: true, maxlength: 160, default: '' },
    specialization: { type: String, trim: true, maxlength: 160, default: '' },
    experienceYears: { type: Number, min: 0, max: 60, default: 0 },
    joiningDate: { type: String, trim: true, maxlength: 20, default: '' },
    phone: { type: String, trim: true, maxlength: 30, default: '' },
    alternateEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    currentAddress: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { _id: false },
);

/**
 * Purpose: Store HOD/Dean requests to Admin for replacing a faculty member with full replacement faculty details.
 * Inputs: Requesting supervisor metadata, outgoing faculty user ID, department scope, reason, and replacement profile.
 * Outputs: Mongoose model FacultyReplacementRequest.
 * Side Effects: Persists replacement workflow state and approval audit trail in MongoDB.
 */
const facultyReplacementRequestSchema = new Schema(
  {
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByLoginId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    requestedByName: { type: String, required: true, trim: true, maxlength: 120 },
    requestedByRole: { type: String, enum: ['HOD', 'DEAN', 'PRINCIPAL', 'IT_CELL_ADMIN'], required: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    departmentCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
    departmentName: { type: String, required: true, trim: true, maxlength: 120 },
    outgoingUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    outgoingLoginId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    outgoingName: { type: String, required: true, trim: true, maxlength: 120 },
    outgoingRole: { type: String, required: true, trim: true, maxlength: 40 },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    effectiveDate: { type: String, trim: true, maxlength: 20, default: '' },
    deactivateOutgoing: { type: Boolean, default: true },
    replacement: { type: replacementFacultySchema, required: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedByLoginId: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
    reviewedAt: { type: Date, default: null },
    reviewRemarks: { type: String, trim: true, maxlength: 300, default: '' },
    createdUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdLoginId: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  },
  { timestamps: true, versionKey: false },
);

facultyReplacementRequestSchema.index({ departmentId: 1, status: 1, createdAt: -1 });

export type FacultyReplacementRequestRecord = InferSchemaType<typeof facultyReplacementRequestSchema>;
export const FacultyReplacementRequest = model('FacultyReplacementRequest', facultyReplacementRequestSchema);
