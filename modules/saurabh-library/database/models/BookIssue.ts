import { model, Schema, type InferSchemaType } from 'mongoose';

export const ISSUE_STATUSES = ['issued', 'returned', 'lost'] as const;
export const FINE_STATUSES = ['none', 'pending', 'paid_offline', 'waived'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export type FineStatus = (typeof FINE_STATUSES)[number];

const bookIssueSchema = new Schema({
  issueCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 40 },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  bookId: { type: Schema.Types.ObjectId, ref: 'LibraryBook', required: true, index: true },
  borrowerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  borrowerLoginId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  borrowerStudentId: { type: String, trim: true, maxlength: 80, default: null },
  borrowerDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
  issuedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  returnedToUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  issuedAt: { type: Date, required: true, default: Date.now },
  dueAt: { type: Date, required: true, index: true },
  returnedAt: { type: Date, default: null },
  renewCount: { type: Number, required: true, default: 0, min: 0, max: 3 },
  status: { type: String, enum: ISSUE_STATUSES, default: 'issued', index: true },
  fineRatePerDay: { type: Number, required: true, default: 5, min: 0 },
  overdueDays: { type: Number, required: true, default: 0, min: 0 },
  fineAmount: { type: Number, required: true, default: 0, min: 0 },
  fineStatus: { type: String, enum: FINE_STATUSES, default: 'none', index: true },
  fineNote: { type: String, trim: true, maxlength: 240, default: '' },
  notes: { type: String, trim: true, maxlength: 300, default: '' },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  deletionReason: { type: String, trim: true, maxlength: 300, default: null },
}, { timestamps: true, versionKey: false });

bookIssueSchema.index({ departmentId: 1, status: 1, dueAt: 1, deletedAt: 1 });
bookIssueSchema.index({ borrowerUserId: 1, status: 1, deletedAt: 1 });
bookIssueSchema.index({ bookId: 1, borrowerUserId: 1, status: 1, deletedAt: 1 });

export type BookIssueRecord = InferSchemaType<typeof bookIssueSchema>;
export const BookIssue = model('BookIssue', bookIssueSchema);
