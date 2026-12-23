import { z } from 'zod';
import {
  COMM_CATEGORIES,
  COMM_PRIORITIES,
  COMM_STATUSES,
  COMM_TARGETS,
  COMM_THREAD_TYPES,
} from '../../database/models/CommThread.js';

export const objectIdSchema = z.string().trim().regex(/^[a-fA-F0-9]{24}$/, 'Invalid identifier.');

export const listThreadsQuerySchema = z.object({
  status: z.enum(COMM_STATUSES).optional(),
  type: z.enum(COMM_THREAD_TYPES).optional(),
  targetCell: z.enum(COMM_TARGETS).optional(),
  departmentId: objectIdSchema.optional(),
  search: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export const threadIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const createThreadBodySchema = z.object({
  type: z.enum(COMM_THREAD_TYPES),
  category: z.enum(COMM_CATEGORIES),
  priority: z.enum(COMM_PRIORITIES).default('NORMAL'),
  targetCell: z.enum(COMM_TARGETS).default('NONE'),
  targetDepartmentId: objectIdSchema.optional().nullable(),
  recipientIds: z.array(objectIdSchema).max(25).default([]),
  subject: z.string().trim().min(3, 'Subject must be at least 3 characters.').max(160),
  body: z.string().trim().min(1, 'Message body is required.').max(2000),
});

export const sendMessageBodySchema = z.object({
  body: z.string().trim().min(1, 'Message cannot be empty.').max(2000),
});

export const updateStatusBodySchema = z.object({
  status: z.enum(COMM_STATUSES),
  note: z.string().trim().max(500).default(''),
});

export const directoryQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  departmentId: objectIdSchema.optional(),
  role: z.string().trim().max(40).optional(),
});

export const communicatorPingBodySchema = z.object({
  recipientId: objectIdSchema,
  location: z.string().trim().min(2, 'Location or meeting point is required.').max(80),
  reason: z.string().trim().min(3, 'Please enter a brief reason.').max(200),
  urgency: z.enum(['NORMAL', 'URGENT']).default('NORMAL'),
});
