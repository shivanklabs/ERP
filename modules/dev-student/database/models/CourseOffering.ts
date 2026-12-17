import { model, Schema, type InferSchemaType } from 'mongoose';

const materialSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  url: { type: String, required: true, trim: true, maxlength: 500 },
  kind: { type: String, enum: ['notes', 'slides', 'lab', 'reference'], default: 'notes' },
}, { _id: false });

const courseOfferingSchema = new Schema({
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  credits: { type: Number, required: true, min: 1, max: 10 },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
  classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
  semester: { type: Number, required: true, min: 1, max: 12 },
  facultyName: { type: String, required: true, trim: true, maxlength: 120 },
  syllabusUrl: { type: String, trim: true, maxlength: 500, default: '' },
  materials: { type: [materialSchema], default: [] },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

courseOfferingSchema.index({ courseCode: 1, classId: 1, semester: 1 }, { unique: true });

export type CourseOfferingRecord = InferSchemaType<typeof courseOfferingSchema>;
export const CourseOffering = model('CourseOffering', courseOfferingSchema);
