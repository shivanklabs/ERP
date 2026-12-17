import { z } from 'zod';
import { FINE_STATUSES, ISSUE_STATUSES } from '../../database/models/BookIssue.js';
import { REQUEST_STATUSES } from '../../database/models/BookRequest.js';
import { ALERT_CHANNELS } from '../../database/models/LibraryAlert.js';
import { RESOURCE_SCOPES, RESOURCE_TYPES } from '../../database/models/OnlineResource.js';

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier format.');

export const paginationQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const catalogQuerySchema = paginationQuerySchema.extend({
  departmentId: objectIdSchema.optional(),
  category: z.string().trim().max(80).optional(),
  availableOnly: z.enum(['true', 'false']).optional(),
});

export const manageBooksQuerySchema = paginationQuerySchema.extend({
  departmentId: objectIdSchema,
  status: z.enum(['active', 'archived']).optional(),
  category: z.string().trim().max(80).optional(),
});

export const manageIssuesQuerySchema = paginationQuerySchema.extend({
  departmentId: objectIdSchema,
  status: z.enum(ISSUE_STATUSES).optional(),
  fineStatus: z.enum(FINE_STATUSES).optional(),
  overdueOnly: z.enum(['true', 'false']).optional(),
});

export const manageRequestsQuerySchema = paginationQuerySchema.extend({
  departmentId: objectIdSchema,
  status: z.enum(REQUEST_STATUSES).optional(),
});

export const borrowerLookupQuerySchema = z.object({
  q: z.string().trim().min(1).max(80),
});

export const assignLibrarianSchema = z.object({
  loginId: z.string().trim().min(2).max(40).transform((value) => value.toUpperCase()),
});

export const removeLibrarianSchema = z.object({
  reason: z.string().trim().min(2).max(300).optional(),
});

export const createBookSchema = z.object({
  departmentId: objectIdSchema,
  accessionCode: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/).transform((value) => value.toUpperCase()),
  isbn: z.string().trim().max(32).optional().default(''),
  title: z.string().trim().min(2).max(180),
  author: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(80),
  publisher: z.string().trim().max(120).optional().default(''),
  edition: z.string().trim().max(40).optional().default(''),
  shelfCode: z.string().trim().max(40).optional().default('').transform((value) => value.toUpperCase()),
  totalCopies: z.coerce.number().int().min(1).max(5000),
});

export const updateBookSchema = z.object({
  accessionCode: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/).transform((value) => value.toUpperCase()).optional(),
  isbn: z.string().trim().max(32).optional(),
  title: z.string().trim().min(2).max(180).optional(),
  author: z.string().trim().min(2).max(140).optional(),
  category: z.string().trim().min(2).max(80).optional(),
  publisher: z.string().trim().max(120).optional(),
  edition: z.string().trim().max(40).optional(),
  shelfCode: z.string().trim().max(40).transform((value) => value.toUpperCase()).optional(),
  totalCopies: z.coerce.number().int().min(1).max(5000).optional(),
  status: z.enum(['active', 'archived']).optional(),
}).refine((body) => Object.keys(body).length > 0, 'At least one field is required.');

export const deleteBookSchema = z.object({
  reason: z.string().trim().min(2).max(300).optional(),
});

export const issueBookSchema = z.object({
  departmentId: objectIdSchema,
  bookId: objectIdSchema,
  borrowerIdentifier: z.string().trim().min(2).max(80),
  loanDays: z.coerce.number().int().min(1).max(30).default(14),
  notes: z.string().trim().max(300).optional().default(''),
});

export const renewIssueSchema = z.object({
  extraDays: z.coerce.number().int().min(1).max(14).default(7),
});

export const returnIssueSchema = z.object({
  notes: z.string().trim().max(300).optional(),
});

export const markLostSchema = z.object({
  notes: z.string().trim().max(300).optional(),
});

export const settleFineSchema = z.object({
  fineStatus: z.enum(['paid_offline', 'waived']),
  fineNote: z.string().trim().max(240).optional().default(''),
});

export const createBorrowRequestSchema = z.object({
  bookId: objectIdSchema,
  requestedDays: z.coerce.number().int().min(1).max(30).default(14),
  remarks: z.string().trim().max(240).optional().default(''),
});

export const fulfillRequestSchema = z.object({
  loanDays: z.coerce.number().int().min(1).max(30).optional(),
  notes: z.string().trim().max(300).optional().default(''),
});

export const rejectRequestSchema = z.object({
  remarks: z.string().trim().min(2).max(240),
});

const safeHttpUrlSchema = z
  .string()
  .trim()
  .url('Enter a valid http:// or https:// resource URL.')
  .max(600)
  .refine((value) => /^https?:\/\//i.test(value), 'Resource URL must start with http:// or https://.');

const upperTokenArraySchema = z
  .array(z.string().trim().min(1).max(80).transform((value) => value.toUpperCase()))
  .max(30)
  .default([])
  .transform((items) => [...new Set(items)]);

export const createCourseMappingSchema = z.object({
  departmentId: objectIdSchema,
  classId: z.string().trim().min(2).max(80).transform((value) => value.toUpperCase()),
  courseCode: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/).transform((value) => value.toUpperCase()),
  courseName: z.string().trim().min(2).max(140),
  semester: z.string().trim().max(40).optional().default(''),
});

export const manageMappingsQuerySchema = z.object({
  departmentId: objectIdSchema,
  classId: z.string().trim().max(80).optional(),
});

export const resourcesQuerySchema = paginationQuerySchema.extend({
  departmentId: objectIdSchema.optional(),
  classId: z.string().trim().max(80).optional(),
  courseCode: z.string().trim().max(40).optional(),
  resourceType: z.enum(RESOURCE_TYPES).optional(),
  targetedOnly: z.enum(['true', 'false']).optional(),
  bookmarkedOnly: z.enum(['true', 'false']).optional(),
});

export const manageResourcesQuerySchema = paginationQuerySchema.extend({
  departmentId: objectIdSchema,
  status: z.enum(['active', 'archived']).optional(),
  resourceType: z.enum(RESOURCE_TYPES).optional(),
  classId: z.string().trim().max(80).optional(),
  courseCode: z.string().trim().max(40).optional(),
});

export const createOnlineResourceSchema = z
  .object({
    departmentId: objectIdSchema,
    title: z.string().trim().min(2).max(180),
    authorOrPublisher: z.string().trim().max(140).optional().default(''),
    resourceType: z.enum(RESOURCE_TYPES),
    resourceUrl: safeHttpUrlSchema,
    description: z.string().trim().max(500).optional().default(''),
    visibilityScope: z.enum(RESOURCE_SCOPES).default('targeted'),
    targetDepartmentIds: z.array(objectIdSchema).max(20).optional(),
    targetClassIds: upperTokenArraySchema.optional(),
    targetCourseCodes: upperTokenArraySchema.optional(),
    semester: z.string().trim().max(40).optional().default(''),
  })
  .refine(
    (body) => {
      if (body.visibilityScope !== 'targeted') return true;
      return (
        (body.targetDepartmentIds?.length ?? 0) > 0 ||
        (body.targetClassIds?.length ?? 0) > 0 ||
        (body.targetCourseCodes?.length ?? 0) > 0
      );
    },
    'Targeted resources must specify at least one target department, class, or course.',
  );

export const updateOnlineResourceSchema = z
  .object({
    title: z.string().trim().min(2).max(180).optional(),
    authorOrPublisher: z.string().trim().max(140).optional(),
    resourceType: z.enum(RESOURCE_TYPES).optional(),
    resourceUrl: safeHttpUrlSchema.optional(),
    description: z.string().trim().max(500).optional(),
    visibilityScope: z.enum(RESOURCE_SCOPES).optional(),
    targetDepartmentIds: z.array(objectIdSchema).max(20).optional(),
    targetClassIds: z.array(z.string().trim().min(1).max(80).transform((value) => value.toUpperCase())).max(30).optional(),
    targetCourseCodes: z.array(z.string().trim().min(1).max(40).transform((value) => value.toUpperCase())).max(30).optional(),
    semester: z.string().trim().max(40).optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'At least one field is required.');

export const departmentOnlyQuerySchema = z.object({
  departmentId: objectIdSchema,
});

export const clearanceLookupQuerySchema = z.object({
  departmentId: objectIdSchema,
  identifier: z.string().trim().min(2).max(80),
});

export const updateLibraryPolicySchema = z.object({
  departmentId: objectIdSchema,
  studentMaxIssues: z.coerce.number().int().min(1).max(15),
  facultyMaxIssues: z.coerce.number().int().min(1).max(25),
  staffMaxIssues: z.coerce.number().int().min(1).max(15),
  defaultLoanDays: z.coerce.number().int().min(1).max(30),
  fineRatePerDay: z.coerce.number().int().min(0).max(100),
  graceDays: z.coerce.number().int().min(0).max(7),
  holidayDates: z
    .array(z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Holidays must use YYYY-MM-DD format.'))
    .max(60)
    .default([]),
});

export const bulkCsvImportSchema = z.object({
  departmentId: objectIdSchema,
  csvText: z.string().trim().min(5).max(120_000),
});

export const toggleBookmarkSchema = z.object({
  note: z.string().trim().max(200).optional().default(''),
});

export const sendAlertSchema = z.object({
  channel: z.enum(ALERT_CHANNELS).default('in_app'),
  message: z.string().trim().max(400).optional(),
});
