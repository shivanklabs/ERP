import { model, Schema, type InferSchemaType } from 'mongoose';

const assignmentMaterialSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  url: { type: String, required: true, trim: true, maxlength: 500 },
  kind: { type: String, enum: ['template', 'dataset', 'rubric', 'reference'], default: 'reference' },
}, { _id: false });

const studentAssignmentSchema = new Schema({
  courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  courseTitle: { type: String, required: true, trim: true, maxlength: 160 },
  classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  semester: { type: Number, required: true, min: 1, max: 12 },
  title: { type: String, required: true, trim: true, maxlength: 180 },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  dueDate: { type: Date, required: true },
  maxMarks: { type: Number, required: true, min: 1, max: 500, default: 20 },
  resourceUrl: { type: String, trim: true, maxlength: 500, default: '' },
  materials: { type: [assignmentMaterialSchema], default: [] },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

studentAssignmentSchema.index({ classId: 1, semester: 1, dueDate: 1 });

export type StudentAssignmentRecord = InferSchemaType<typeof studentAssignmentSchema>;
export const StudentAssignment = model('StudentAssignment', studentAssignmentSchema);
