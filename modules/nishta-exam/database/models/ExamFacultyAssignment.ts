import { model, Schema, type InferSchemaType } from 'mongoose';

export const FACULTY_EXAM_ROLES = ['EXAMINER', 'INVIGILATOR'] as const;

const examFacultyAssignmentSchema = new Schema(
  {
    facultyUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    facultyLoginId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    facultyName: { type: String, required: true, trim: true, maxlength: 120 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'ExamSubject', required: true, index: true },
    academicYear: { type: String, required: true, trim: true, maxlength: 20 },
    semester: { type: Number, required: true, min: 1, max: 12 },
    roleType: { type: String, enum: FACULTY_EXAM_ROLES, default: 'EXAMINER' },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examFacultyAssignmentSchema.index(
  { facultyUserId: 1, subjectId: 1, academicYear: 1, roleType: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ExamFacultyAssignmentRecord = InferSchemaType<typeof examFacultyAssignmentSchema>;
export const ExamFacultyAssignment = model('ExamFacultyAssignment', examFacultyAssignmentSchema);
