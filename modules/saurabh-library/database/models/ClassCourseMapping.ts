import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

const classCourseMappingSchema = new Schema({
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  programId: { type: Schema.Types.ObjectId, ref: 'Program', default: null, index: true },
  academicTermId: { type: Schema.Types.ObjectId, ref: 'AcademicTerm', default: null, index: true },
  classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 40, index: true },
  courseName: { type: String, required: true, trim: true, maxlength: 140 },
  semester: { type: String, trim: true, maxlength: 40, default: '' },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  deletionReason: { type: String, trim: true, maxlength: 300, default: null },
}, { timestamps: true, versionKey: false });

classCourseMappingSchema.index(
  { departmentId: 1, classId: 1, courseCode: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ClassCourseMappingRecord = InferSchemaType<typeof classCourseMappingSchema>;
export const ClassCourseMapping = (mongoose.models.ClassCourseMapping as mongoose.Model<ClassCourseMappingRecord>) || model('ClassCourseMapping', classCourseMappingSchema);
