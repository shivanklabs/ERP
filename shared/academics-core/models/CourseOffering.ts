import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

const materialSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  url: { type: String, required: true, trim: true, maxlength: 500 },
  kind: { type: String, enum: ['notes', 'slides', 'lab', 'reference'], default: 'notes' },
}, { _id: false });

/**
 * Purpose: Canonical Department-first CourseOffering model shared across Admin, Faculty, QR, Student, Library, and Parent modules.
 * Inputs: Course offering metadata linked to Department (required), Program (optional), and AcademicTerm (optional).
 * Outputs: CourseOffering Mongoose model using the existing `courseofferings` collection.
 * Side Effects: Enforces unique index on { courseCode, classId, semester }.
 */
const courseOfferingSchema = new Schema({
  courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  credits: { type: Number, required: true, min: 1, max: 10 },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
  programId: { type: Schema.Types.ObjectId, ref: 'Program', default: null, index: true },
  academicTermId: { type: Schema.Types.ObjectId, ref: 'AcademicTerm', default: null, index: true },
  classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
  section: { type: String, trim: true, uppercase: true, maxlength: 16, default: 'A' },
  semester: { type: Number, required: true, min: 1, max: 12 },
  facultyName: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  highlights: { type: [String], default: [] },
  syllabusUrl: { type: String, trim: true, maxlength: 500, default: '' },
  materials: { type: [materialSchema], default: [] },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false, collection: 'courseofferings' });

courseOfferingSchema.index({ courseCode: 1, classId: 1, semester: 1 }, { unique: true });

export type CourseOfferingRecord = InferSchemaType<typeof courseOfferingSchema>;
export const CourseOffering = (mongoose.models.CourseOffering as mongoose.Model<CourseOfferingRecord>) || model('CourseOffering', courseOfferingSchema);
