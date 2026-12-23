import { model, Schema, type InferSchemaType } from 'mongoose';

export const NOTIFICATION_CATEGORIES = ['UPCOMING_EXAM', 'TIMETABLE', 'ADMIT_CARD', 'RESULT', 'NOTICE'] as const;

const examNotificationSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    category: { type: String, enum: NOTIFICATION_CATEGORIES, default: 'NOTICE', index: true },
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', default: null },
    targetRoles: { type: [String], default: ['EXAM_ADMIN', 'HOD', 'FACULTY', 'STUDENT'] },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    semester: { type: Number, min: 1, max: 12, default: null },
    isPinned: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true, trim: true, maxlength: 120 },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examNotificationSchema.index({ createdAt: -1 });

export type ExamNotificationRecord = InferSchemaType<typeof examNotificationSchema>;
export const ExamNotification = model('ExamNotification', examNotificationSchema);
