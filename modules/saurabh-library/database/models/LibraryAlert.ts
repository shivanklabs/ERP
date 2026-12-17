import { model, Schema, type InferSchemaType } from 'mongoose';

export const ALERT_TYPES = ['due_soon', 'overdue', 'waitlist_available', 'manual_reminder'] as const;
export const ALERT_CHANNELS = ['in_app', 'sms', 'whatsapp'] as const;
export const ALERT_DELIVERY_STATUSES = ['delivered', 'provider_not_configured', 'failed'] as const;

export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertChannel = (typeof ALERT_CHANNELS)[number];
export type AlertDeliveryStatus = (typeof ALERT_DELIVERY_STATUSES)[number];

const libraryAlertSchema = new Schema({
  recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  relatedIssueId: { type: Schema.Types.ObjectId, ref: 'BookIssue', default: null },
  relatedRequestId: { type: Schema.Types.ObjectId, ref: 'BookRequest', default: null },
  alertType: { type: String, enum: ALERT_TYPES, required: true, index: true },
  channel: { type: String, enum: ALERT_CHANNELS, required: true, default: 'in_app' },
  deliveryStatus: { type: String, enum: ALERT_DELIVERY_STATUSES, required: true, default: 'delivered' },
  providerMessageId: { type: String, trim: true, maxlength: 120, default: null },
  errorDetail: { type: String, trim: true, maxlength: 240, default: null },
  title: { type: String, required: true, trim: true, maxlength: 140 },
  message: { type: String, required: true, trim: true, maxlength: 400 },
  isRead: { type: Boolean, required: true, default: false, index: true },
  readAt: { type: Date, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

libraryAlertSchema.index({ recipientUserId: 1, isRead: 1, createdAt: -1 });
libraryAlertSchema.index({ departmentId: 1, createdAt: -1 });

export type LibraryAlertRecord = InferSchemaType<typeof libraryAlertSchema>;
export const LibraryAlert = model('LibraryAlert', libraryAlertSchema);
