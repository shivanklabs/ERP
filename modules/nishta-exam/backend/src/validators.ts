import { z } from 'zod';
import { EXAM_STATUSES, EXAM_TYPES } from '../../database/models/Examination.js';
import { ELIGIBILITY_STATUSES, REGISTRATION_STATUSES } from '../../database/models/ExamRegistration.js';
import { FACULTY_EXAM_ROLES } from '../../database/models/ExamFacultyAssignment.js';
import { NOTIFICATION_CATEGORIES } from '../../database/models/ExamNotification.js';
import { REVALUATION_STATUSES, REVALUATION_TYPES } from '../../database/models/RevaluationRequest.js';
import { SEMESTER_STATUSES } from '../../database/models/AcademicSemester.js';

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier format.');

export const semesterCreateSchema = z.object({
  code: z.string().trim().toUpperCase().min(2).max(32),
  title: z.string().trim().min(2).max(100),
  semesterNumber: z.coerce.number().int().min(1).max(12),
  academicYear: z.string().trim().min(4).max(20),
  departmentId: objectIdSchema.optional().nullable(),
  startDate: z.string().trim().optional().nullable(),
  endDate: z.string().trim().optional().nullable(),
  status: z.enum(SEMESTER_STATUSES).default('ACTIVE'),
});

export const subjectCreateSchema = z.object({
  subjectCode: z.string().trim().toUpperCase().min(2).max(24),
  title: z.string().trim().min(2).max(160),
  departmentId: objectIdSchema,
  semester: z.coerce.number().int().min(1).max(12),
  credits: z.coerce.number().int().min(1).max(10).default(4),
  maxInternalMarks: z.coerce.number().min(0).max(200).default(30),
  maxExternalMarks: z.coerce.number().min(0).max(200).default(70),
  maxPracticalMarks: z.coerce.number().min(0).max(200).default(0),
  passingPercentage: z.coerce.number().min(1).max(100).default(40),
  hasPractical: z.boolean().default(false),
});

export const facultyAssignmentSchema = z.object({
  facultyUserId: objectIdSchema,
  subjectId: objectIdSchema,
  academicYear: z.string().trim().min(4).max(20),
  roleType: z.enum(FACULTY_EXAM_ROLES).default('EXAMINER'),
});

export const examCreateSchema = z.object({
  examCode: z.string().trim().toUpperCase().min(3).max(32),
  title: z.string().trim().min(3).max(160),
  academicYear: z.string().trim().min(4).max(20),
  semester: z.coerce.number().int().min(1).max(12),
  semesterId: objectIdSchema.optional().nullable(),
  departmentId: objectIdSchema.optional().nullable(),
  examType: z.enum(EXAM_TYPES),
  subjectIds: z.array(objectIdSchema).min(1, 'Select at least one subject.'),
  startDate: z.string().trim().min(1),
  endDate: z.string().trim().min(1),
  durationMinutes: z.coerce.number().int().min(15).max(480).default(180),
  instructions: z.string().trim().max(600).optional(),
  status: z.enum(EXAM_STATUSES).default('SCHEDULED'),
});

export const examUpdateSchema = examCreateSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'Provide at least one field to update.',
);

export const examCancelSchema = z.object({
  cancelReason: z.string().trim().min(3).max(300),
});

export const registerStudentsSchema = z.object({
  examinationId: objectIdSchema,
  studentIds: z.array(z.string().trim().toUpperCase().min(2).max(80)).min(1).max(300),
  subjectIds: z.array(objectIdSchema).optional(),
  eligibilityStatus: z.enum(ELIGIBILITY_STATUSES).default('ELIGIBLE'),
  eligibilityRemarks: z.string().trim().max(300).optional(),
});

export const registrationUpdateSchema = z.object({
  eligibilityStatus: z.enum(ELIGIBILITY_STATUSES).optional(),
  eligibilityRemarks: z.string().trim().max(300).optional(),
  registrationStatus: z.enum(REGISTRATION_STATUSES).optional(),
  subjectIds: z.array(objectIdSchema).optional(),
}).refine((value) => Object.keys(value).length > 0, 'Provide at least one update field.');

export const timetableUpsertSchema = z.object({
  examinationId: objectIdSchema,
  subjectId: objectIdSchema,
  examDate: z.string().trim().min(1),
  startTime: z.string().trim().regex(/^\d{2}:\d{2}$/, 'Use HH:MM 24-hour format.'),
  endTime: z.string().trim().regex(/^\d{2}:\d{2}$/, 'Use HH:MM 24-hour format.'),
  durationMinutes: z.coerce.number().int().min(15).max(480),
  roomNumber: z.string().trim().toUpperCase().min(1).max(40),
  seatCapacity: z.coerce.number().int().min(1).max(500).default(60),
  invigilatorName: z.string().trim().max(120).optional(),
});

export const generateAdmitCardsSchema = z.object({
  examinationId: objectIdSchema,
  examCenter: z.string().trim().min(2).max(160).default('Main Examination Block'),
  studentIds: z.array(z.string().trim().toUpperCase()).optional(),
});

export const revokeAdmitCardSchema = z.object({
  revokeReason: z.string().trim().min(3).max(300),
});

export const markEntryItemSchema = z.object({
  studentId: z.string().trim().toUpperCase().min(2).max(80),
  internalMarks: z.coerce.number().min(0).max(200),
  externalMarks: z.coerce.number().min(0).max(200),
  practicalMarks: z.coerce.number().min(0).max(200).default(0),
  isAbsent: z.boolean().default(false),
  marksheetFileName: z.string().trim().max(200).optional(),
  marksheetNote: z.string().trim().max(300).optional(),
});

export const marksBatchSchema = z.object({
  examinationId: objectIdSchema,
  subjectId: objectIdSchema,
  entries: z.array(markEntryItemSchema).min(1).max(300),
  submitForApproval: z.boolean().default(false),
});

export const hodReviewMarksSchema = z.object({
  examinationId: objectIdSchema,
  subjectId: objectIdSchema,
  decision: z.enum(['APPROVE', 'RETURN']),
  hodRemarks: z.string().trim().max(300).optional(),
});

export const computeResultsSchema = z.object({
  examinationId: objectIdSchema,
  publishImmediately: z.boolean().default(false),
});

export const revaluationCreateSchema = z.object({
  resultId: objectIdSchema,
  subjectId: objectIdSchema,
  requestType: z.enum(REVALUATION_TYPES).default('REVALUATION'),
  reason: z.string().trim().min(10, 'Provide a clear reason (at least 10 characters).').max(600),
});

export const revaluationReviewSchema = z.object({
  status: z.enum(REVALUATION_STATUSES),
  revisedInternalMarks: z.coerce.number().min(0).max(200).optional().nullable(),
  revisedExternalMarks: z.coerce.number().min(0).max(200).optional().nullable(),
  revisedPracticalMarks: z.coerce.number().min(0).max(200).optional().nullable(),
  adminRemarks: z.string().trim().max(500).optional(),
});

export const notificationCreateSchema = z.object({
  title: z.string().trim().min(3).max(160),
  message: z.string().trim().min(5).max(1000),
  category: z.enum(NOTIFICATION_CATEGORIES).default('NOTICE'),
  examinationId: objectIdSchema.optional().nullable(),
  targetRoles: z.array(z.enum(['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'])).min(1).default(['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT']),
  departmentId: objectIdSchema.optional().nullable(),
  semester: z.coerce.number().int().min(1).max(12).optional().nullable(),
  isPinned: z.boolean().default(false),
});
