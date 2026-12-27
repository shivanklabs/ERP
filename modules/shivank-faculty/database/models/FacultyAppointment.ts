import { model, Schema, type InferSchemaType } from 'mongoose';

export const APPOINTMENT_TYPES = [
  'SUBJECT_TEACHER',
  'CLASS_COORDINATOR',
  'FUNCTIONAL_COORDINATOR',
  'CUSTOM_MODULE',
] as const;
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number];

export const FUNCTIONAL_COORDINATOR_PRESETS = [
  'Exam Coordinator',
  'Placement Coordinator',
  'NAAC / IQAC Coordinator',
  'Lab In-Charge',
  'Attendance Coordinator',
  'Timetable Coordinator',
  'Library Liaison',
  'Sports & Cultural Coordinator',
] as const;

/**
 * Purpose: Unified appointment record letting HOD/Dean/Principal/Admin appoint a FACULTY member
 * as a Subject Teacher, Class Coordinator, Functional Coordinator, or Custom Module lead
 * without changing their core role or deploying code.
 */
const facultyAppointmentSchema = new Schema(
  {
    facultyUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    appointmentType: { type: String, enum: APPOINTMENT_TYPES, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    customModuleKey: { type: String, trim: true, uppercase: true, maxlength: 48, default: '' },
    classId: { type: String, trim: true, uppercase: true, maxlength: 80, default: '' },
    section: { type: String, trim: true, uppercase: true, maxlength: 16, default: '' },
    semester: { type: Number, min: 1, max: 12, default: null },
    courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', default: null },
    courseCode: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
    subjectLabel: { type: String, trim: true, maxlength: 120, default: '' },
    academicYear: { type: String, trim: true, maxlength: 32, default: '2026-27' },
    notes: { type: String, trim: true, maxlength: 400, default: '' },
    appointedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    appointedByLoginId: { type: String, required: true, trim: true, maxlength: 60 },
    status: { type: String, enum: ['active', 'revoked'], default: 'active', index: true },
    revokedAt: { type: Date, default: null },
    revokedByLoginId: { type: String, trim: true, maxlength: 60, default: '' },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false },
);

facultyAppointmentSchema.index({ departmentId: 1, status: 1, deletedAt: 1 });
facultyAppointmentSchema.index({ facultyUserId: 1, status: 1, deletedAt: 1 });
facultyAppointmentSchema.index({ classId: 1, appointmentType: 1, status: 1, deletedAt: 1 });

export type FacultyAppointmentRecord = InferSchemaType<typeof facultyAppointmentSchema>;
export const FacultyAppointment = model('FacultyAppointment', facultyAppointmentSchema);
