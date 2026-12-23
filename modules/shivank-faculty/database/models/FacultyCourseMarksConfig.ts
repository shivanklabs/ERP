import { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: Store teacher-configurable maximum marks per course/class/section/semester so attendance marks
 * and internal assessment weights can vary cleanly from semester to semester while staying bound to the course.
 */
const facultyCourseMarksConfigSchema = new Schema(
  {
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    section: { type: String, required: true, trim: true, uppercase: true, maxlength: 16, default: 'A' },
    semester: { type: Number, required: true, min: 1, max: 12 },
    assignmentMax: { type: Number, required: true, min: 0, max: 200, default: 10 },
    sessional1Max: { type: Number, required: true, min: 0, max: 200, default: 20 },
    sessional2Max: { type: Number, required: true, min: 0, max: 200, default: 20 },
    pptMax: { type: Number, required: true, min: 0, max: 200, default: 10 },
    attendanceMax: { type: Number, required: true, min: 0, max: 100, default: 10 },
    updatedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

facultyCourseMarksConfigSchema.index(
  { courseOfferingId: 1, classId: 1, section: 1, semester: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type FacultyCourseMarksConfigRecord = InferSchemaType<typeof facultyCourseMarksConfigSchema>;
export const FacultyCourseMarksConfig = model('FacultyCourseMarksConfig', facultyCourseMarksConfigSchema);
