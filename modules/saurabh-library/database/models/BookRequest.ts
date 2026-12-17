import { model, Schema, type InferSchemaType } from 'mongoose';

export const REQUEST_STATUSES = ['pending', 'fulfilled', 'rejected', 'cancelled'] as const;
export const REQUEST_TYPES = ['borrow', 'waitlist'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type RequestType = (typeof REQUEST_TYPES)[number];

const bookRequestSchema = new Schema({
  requestCode: { type: String, required: true, unique: true, trim: true, uppercase: true, maxlength: 40 },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  bookId: { type: Schema.Types.ObjectId, ref: 'LibraryBook', required: true, index: true },
  borrowerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  borrowerLoginId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  borrowerStudentId: { type: String, trim: true, maxlength: 80, default: null },
  requestType: { type: String, enum: REQUEST_TYPES, required: true, default: 'borrow', index: true },
  requestedDays: { type: Number, required: true, default: 14, min: 1, max: 30 },
  status: { type: String, enum: REQUEST_STATUSES, default: 'pending', index: true },
  handledByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  handledAt: { type: Date, default: null },
  notifiedAt: { type: Date, default: null },
  issueId: { type: Schema.Types.ObjectId, ref: 'BookIssue', default: null },
  remarks: { type: String, trim: true, maxlength: 240, default: '' },
  deletedAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

bookRequestSchema.index({ departmentId: 1, status: 1, deletedAt: 1 });
bookRequestSchema.index({ borrowerUserId: 1, status: 1, deletedAt: 1 });

export type BookRequestRecord = InferSchemaType<typeof bookRequestSchema>;
export const BookRequest = model('BookRequest', bookRequestSchema);
