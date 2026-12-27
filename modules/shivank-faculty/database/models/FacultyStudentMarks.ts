import { model, Schema, type InferSchemaType } from 'mongoose';

/**
 * Purpose: Store student internal assessment marks bound to course/class/section/semester so records remain constant
 * across teacher reassignments. Attendance marks are computed server-side from AttendanceRecord percentages.
 */
const facultyStudentMarksSchema = new Schema(
  {
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    section: { type: String, required: true, trim: true, uppercase: true, maxlength: 16, default: 'A' },
    semester: { type: Number, required: true, min: 1, max: 12 },
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
    assignmentMarks: { type: Number, min: 0, max: 200, default: 0 },
    sessional1Marks: { type: Number, min: 0, max: 200, default: 0 },
    sessional2Marks: { type: Number, min: 0, max: 200, default: 0 },
    pptMarks: { type: Number, min: 0, max: 200, default: 0 },
    attendancePercent: { type: Number, min: 0, max: 100, default: 0 },
    attendanceMarks: { type: Number, min: 0, max: 100, default: 0 },
    grandTotal: { type: Number, min: 0, max: 700, default: 0 },
    grandMax: { type: Number, min: 0, max: 700, default: 70 },
    updatedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

facultyStudentMarksSchema.index(
  { courseOfferingId: 1, classId: 1, section: 1, semester: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type FacultyStudentMarksRecord = InferSchemaType<typeof facultyStudentMarksSchema>;
export const FacultyStudentMarks = model('FacultyStudentMarks', facultyStudentMarksSchema);
