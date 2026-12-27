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
  channel: z.enum(['STUDENT', 'STAFF', 'CELL']).optional(),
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

import {
  BROADCAST_CATEGORIES,
  BROADCAST_PRIORITIES,
  BROADCAST_STATUSES,
} from '../../database/models/CommBroadcast.js';

export const communicatorPingBodySchema = z.object({
  recipientId: objectIdSchema,
  location: z.string().trim().min(2, 'Location or meeting point is required.').max(80),
  reason: z.string().trim().min(3, 'Please enter a brief reason.').max(200),
  urgency: z.enum(['NORMAL', 'URGENT']).default('NORMAL'),
});

import { COMM_GROUP_TYPES } from '../../database/models/CommGroup.js';

export const listGroupsQuerySchema = z.object({
  groupType: z.enum(COMM_GROUP_TYPES).optional(),
});

export const createGroupBodySchema = z.object({
  groupType: z.enum(COMM_GROUP_TYPES).default('STUDENT_CHAT'),
  name: z.string().trim().min(2, 'Group name must be at least 2 characters.').max(100),
  classLabel: z.string().trim().max(60).default(''),
  description: z.string().trim().max(300).default(''),
  departmentId: objectIdSchema,
  announcementOnly: z.boolean().default(false),
  autoIncludeDepartmentStudents: z.boolean().default(true),
  memberIds: z.array(objectIdSchema).max(200).default([]),
});

export const sendGroupMessageBodySchema = z.object({
  body: z.string().trim().min(1, 'Message cannot be empty.').max(2000),
  isAnnouncement: z.boolean().default(false),
});

export const groupJoinRequestBodySchema = z.object({
  note: z.string().trim().max(240).default(''),
});

export const groupJoinRequestParamsSchema = z.object({
  id: objectIdSchema,
  userId: objectIdSchema,
});

export const reviewGroupJoinRequestBodySchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
});

export const createBroadcastBodySchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(160),
  body: z.string().trim().min(5, 'Notice content is required.').max(2500),
  category: z.enum(BROADCAST_CATEGORIES),
  priority: z.enum(BROADCAST_PRIORITIES).default('NORMAL'),
  departmentId: objectIdSchema,
  targetAudience: z.enum(['ALL_DEPT', 'STUDENTS', 'FACULTY', 'GROUP']).default('ALL_DEPT'),
  targetGroupId: objectIdSchema.optional().nullable(),
});

export const reviewBroadcastBodySchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().trim().max(400).default(''),
});

export const listBroadcastsQuerySchema = z.object({
  status: z.enum(BROADCAST_STATUSES).optional(),
  category: z.enum(BROADCAST_CATEGORIES).optional(),
});
