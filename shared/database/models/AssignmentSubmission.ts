import { model, Schema, type InferSchemaType } from 'mongoose';

const assignmentSubmissionSchema = new Schema({
  assignmentId: { type: Schema.Types.ObjectId, ref: 'StudentAssignment', required: true, index: true },
  studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  status: { type: String, enum: ['pending', 'submitted', 'graded', 'late'], default: 'pending' },
  submittedAt: { type: Date, default: null },
  submissionText: { type: String, trim: true, maxlength: 2000, default: '' },
  attachmentUrl: { type: String, trim: true, maxlength: 500, default: '' },
  marksObtained: { type: Number, min: 0, max: 500, default: null },
  feedback: { type: String, trim: true, maxlength: 500, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

assignmentSubmissionSchema.index({ assignmentId: 1, studentId: 1 }, { unique: true });

export type AssignmentSubmissionRecord = InferSchemaType<typeof assignmentSubmissionSchema>;
export const AssignmentSubmission = model('AssignmentSubmission', assignmentSubmissionSchema);
