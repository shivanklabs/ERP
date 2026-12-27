import { model, Schema, type InferSchemaType } from 'mongoose';

const attendanceEntrySchema = new Schema(
  {
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    status: { type: String, enum: ['present', 'absent', 'late'], required: true },
  },
  { _id: false },
);

/**
 * Purpose: Store one idempotent daily attendance sheet per course/class/section/date so corrections never double-count
 * and history survives teacher handover.
 */
const facultyAttendanceSessionSchema = new Schema(
  {
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    classId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    section: { type: String, required: true, trim: true, uppercase: true, maxlength: 16, default: 'A' },
    semester: { type: Number, required: true, min: 1, max: 12 },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    topic: { type: String, trim: true, maxlength: 160, default: '' },
    entries: { type: [attendanceEntrySchema], default: [] },
    markedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    isSundayMaintenance: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

facultyAttendanceSessionSchema.index(
  { courseOfferingId: 1, classId: 1, section: 1, date: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type FacultyAttendanceSessionRecord = InferSchemaType<typeof facultyAttendanceSessionSchema>;
export const FacultyAttendanceSession = model('FacultyAttendanceSession', facultyAttendanceSessionSchema);
