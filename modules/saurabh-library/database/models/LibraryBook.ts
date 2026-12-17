import { model, Schema, type InferSchemaType } from 'mongoose';

const libraryBookSchema = new Schema({
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  accessionCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  isbn: { type: String, trim: true, uppercase: true, maxlength: 32, default: '' },
  title: { type: String, required: true, trim: true, maxlength: 180 },
  author: { type: String, required: true, trim: true, maxlength: 140 },
  category: { type: String, required: true, trim: true, maxlength: 80, index: true },
  publisher: { type: String, trim: true, maxlength: 120, default: '' },
  edition: { type: String, trim: true, maxlength: 40, default: '' },
  shelfCode: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  totalCopies: { type: Number, required: true, min: 1, max: 5000 },
  availableCopies: { type: Number, required: true, min: 0, max: 5000 },
  status: { type: String, enum: ['active', 'archived'], default: 'active', index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  deletedAt: { type: Date, default: null, index: true },
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  deletionReason: { type: String, trim: true, maxlength: 300, default: null },
}, { timestamps: true, versionKey: false });

libraryBookSchema.index(
  { departmentId: 1, accessionCode: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);
libraryBookSchema.index({ departmentId: 1, status: 1, deletedAt: 1 });
libraryBookSchema.index({ title: 1, author: 1 });

export type LibraryBookRecord = InferSchemaType<typeof libraryBookSchema>;
export const LibraryBook = model('LibraryBook', libraryBookSchema);
