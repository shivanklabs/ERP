import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';

const seatingRoomSchema = new Schema(
  {
    roomNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    rows: { type: Number, required: true, min: 1, max: 40 },
    cols: { type: Number, required: true, min: 1, max: 30 },
    seatsPerBench: { type: Number, required: true, min: 1, max: 4, default: 2 },
  },
  { _id: false },
);

const seatingAllocationSchema = new Schema(
  {
    studentId: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
    rollNo: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    courseCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 24 },
    roomNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    row: { type: Number, required: true, min: 1 },
    col: { type: Number, required: true, min: 1 },
    seatLabel: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
  },
  { _id: false },
);

/**
 * Purpose: Store bench-wise exam seating plans supporting subject-interleaving and transactional AdmitCard sync.
 */
const examSeatingPlanSchema = new Schema(
  {
    examinationId: { type: Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    timetableSlotId: { type: Schema.Types.ObjectId, ref: 'ExamTimetable', default: null, index: true },
    examDate: { type: Date, required: true, index: true },
    shift: { type: String, enum: ['MORNING', 'AFTERNOON', 'EVENING'], default: 'MORNING' },
    interleaveBySubject: { type: Boolean, default: true },
    rooms: { type: [seatingRoomSchema], required: true, default: [] },
    allocations: { type: [seatingAllocationSchema], default: [] },
    status: { type: String, enum: ['DRAFT', 'PUBLISHED'], default: 'DRAFT', index: true },
    publishedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deletedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true, versionKey: false, collection: 'examseatingplans' },
);

export type ExamSeatingPlanRecord = InferSchemaType<typeof examSeatingPlanSchema>;
export const ExamSeatingPlan = (mongoose.models.ExamSeatingPlan as mongoose.Model<ExamSeatingPlanRecord>)
  || model('ExamSeatingPlan', examSeatingPlanSchema);
