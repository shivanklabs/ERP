import { model, Schema, type InferSchemaType } from 'mongoose';

const studentAnnouncementSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  message: { type: String, required: true, trim: true, maxlength: 800 },
  category: { type: String, enum: ['academic', 'exam', 'campus', 'general'], default: 'general' },
  tone: { type: String, enum: ['info', 'warning'], default: 'info' },
  audienceScope: { type: String, enum: ['all', 'department', 'class'], default: 'all' },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
  classId: { type: String, trim: true, uppercase: true, maxlength: 80, default: null },
  publishedAt: { type: Date, default: () => new Date(), index: true },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

export type StudentAnnouncementRecord = InferSchemaType<typeof studentAnnouncementSchema>;
export const StudentAnnouncement = model('StudentAnnouncement', studentAnnouncementSchema);
