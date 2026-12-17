import { model, Schema, type InferSchemaType } from 'mongoose';

const studentEnrollmentSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  semester: { type: Number, required: true, min: 1, max: 12 },
  status: { type: String, enum: ['enrolled', 'completed', 'dropped'], default: 'enrolled' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

studentEnrollmentSchema.index({ studentId: 1, courseOfferingId: 1 }, { unique: true });

export type StudentEnrollmentRecord = InferSchemaType<typeof studentEnrollmentSchema>;
export const StudentEnrollment = model('StudentEnrollment', studentEnrollmentSchema);
