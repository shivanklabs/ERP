import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: Canonical Department-anchored StudentEnrollment model mapping students to CourseOfferings.
 * Inputs: studentId, courseOfferingId, optional Department/Program/AcademicTerm refs, courseCode, semester, status.
 * Outputs: StudentEnrollment Mongoose model preserving the exact existing `studentenrollments` collection and unique index.
 * Side Effects: Enforces unique index on { studentId, courseOfferingId } and indexes departmentId.
 */
const studentEnrollmentSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
  programId: { type: Schema.Types.ObjectId, ref: 'Program', default: null, index: true },
  academicTermId: { type: Schema.Types.ObjectId, ref: 'AcademicTerm', default: null, index: true },
  courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  semester: { type: Number, required: true, min: 1, max: 12 },
  status: { type: String, enum: ['enrolled', 'completed', 'dropped'], default: 'enrolled' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false, collection: 'studentenrollments' });

studentEnrollmentSchema.index({ studentId: 1, courseOfferingId: 1 }, { unique: true });

export type StudentEnrollmentRecord = InferSchemaType<typeof studentEnrollmentSchema>;
export const StudentEnrollment = (mongoose.models.StudentEnrollment as mongoose.Model<StudentEnrollmentRecord>)
  || model('StudentEnrollment', studentEnrollmentSchema);
