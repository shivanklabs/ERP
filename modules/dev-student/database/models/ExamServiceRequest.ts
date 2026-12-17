import { model, Schema, type InferSchemaType } from 'mongoose';

const examServiceRequestSchema = new Schema({
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  requestType: { type: String, enum: ['revaluation', 'rechecking', 'exam_form'], required: true, index: true },
  semester: { type: Number, required: true, min: 1, max: 12 },
  courseCode: { type: String, trim: true, uppercase: true, maxlength: 24, default: '' },
  subjects: { type: [String], default: [] },
  reason: { type: String, required: true, trim: true, maxlength: 600 },
  status: { type: String, enum: ['submitted', 'under_review', 'completed'], default: 'submitted' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

export type ExamServiceRequestRecord = InferSchemaType<typeof examServiceRequestSchema>;
export const ExamServiceRequest = model('ExamServiceRequest', examServiceRequestSchema);
