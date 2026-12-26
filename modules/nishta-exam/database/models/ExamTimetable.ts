import { model, Schema, type InferSchemaType } from 'mongoose';

const examTimetableSchema = new Schema(
  {
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'ExamSubject', required: true, index: true },
    subjectCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    subjectTitle: { type: String, required: true, trim: true, maxlength: 160 },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    semester: { type: Number, required: true, min: 1, max: 12 },
    examDate: { type: Date, required: true, index: true },
    startTime: { type: String, required: true, trim: true, maxlength: 10 },
    endTime: { type: String, required: true, trim: true, maxlength: 10 },
    durationMinutes: { type: Number, required: true, min: 15, max: 480 },
    roomNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    seatCapacity: { type: Number, min: 1, max: 500, default: 60 },
    invigilatorName: { type: String, trim: true, maxlength: 120, default: '' },
    isPublished: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date, default: null },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, versionKey: false },
);

examTimetableSchema.index(
  { examinationId: 1, subjectId: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);

export type ExamTimetableRecord = InferSchemaType<typeof examTimetableSchema>;
export const ExamTimetable = model('ExamTimetable', examTimetableSchema);
