import { model, Schema, type InferSchemaType } from 'mongoose';
import {
  FACULTY_PORTAL_ROLES,
  FACULTY_TASK_CATEGORIES,
  FACULTY_TASK_PRIORITIES,
  FACULTY_TASK_STATUSES,
} from '../../shared/contracts.js';

const taskUpdateSchema = new Schema(
  {
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, required: true, trim: true, maxlength: 120 },
    authorRole: { type: String, enum: FACULTY_PORTAL_ROLES, required: true },
    message: { type: String, required: true, trim: true, maxlength: 800 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const facultyTaskSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 1500, default: '' },
    priority: { type: String, enum: FACULTY_TASK_PRIORITIES, default: 'medium', index: true },
    category: { type: String, enum: FACULTY_TASK_CATEGORIES, default: 'general' },
    status: { type: String, enum: FACULTY_TASK_STATUSES, default: 'pending', index: true },
    assignedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    assignedByName: { type: String, required: true, trim: true, maxlength: 120 },
    assignedByRole: { type: String, enum: FACULTY_PORTAL_ROLES, required: true },
    assignedByRank: { type: Number, required: true, min: 10, max: 100 },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    assignedToName: { type: String, required: true, trim: true, maxlength: 120 },
    assignedToRole: { type: String, enum: FACULTY_PORTAL_ROLES, required: true },
    assignedToRank: { type: Number, required: true, min: 10, max: 100 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    classId: { type: String, trim: true, uppercase: true, maxlength: 80, default: null },
    dueDate: { type: Date, default: null },
    submissionNote: { type: String, trim: true, maxlength: 1000, default: '' },
    reviewNote: { type: String, trim: true, maxlength: 1000, default: '' },
    completedAt: { type: Date, default: null },
    updates: { type: [taskUpdateSchema], default: [] },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

facultyTaskSchema.index({ assignedToUserId: 1, status: 1, deletedAt: 1 });
facultyTaskSchema.index({ assignedByUserId: 1, status: 1, deletedAt: 1 });
facultyTaskSchema.index({ departmentId: 1, status: 1, deletedAt: 1 });

export type FacultyTaskRecord = InferSchemaType<typeof facultyTaskSchema>;
export const FacultyTask = model('FacultyTask', facultyTaskSchema);
