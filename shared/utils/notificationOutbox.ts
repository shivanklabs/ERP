import mongoose, { model, Schema, type InferSchemaType } from 'mongoose';
import { dispatchAccountNotification, type DispatchChannelResult, type NotificationChannel } from './dispatchNotification.js';

export type OutboxStatus = 'PENDING' | 'PROCESSING' | 'SENT' | 'DEAD_LETTER' | 'CANCELLED';

const notificationOutboxSchema = new Schema({
  recipientName: { type: String, required: true, trim: true, maxlength: 160 },
  email: { type: String, trim: true, maxlength: 254, default: '' },
  phone: { type: String, trim: true, maxlength: 40, default: '' },
  subject: { type: String, required: true, trim: true, maxlength: 200 },
  message: { type: String, required: true, maxlength: 4000 },
  preferredChannel: { type: String, enum: ['email', 'whatsapp', 'sms', 'in_app'], default: 'email' },
  broadcastId: { type: Schema.Types.ObjectId, ref: 'CommBroadcast', default: null, index: true },
  status: { type: String, enum: ['PENDING', 'PROCESSING', 'SENT', 'DEAD_LETTER', 'CANCELLED'], default: 'PENDING', index: true },
  attempts: { type: Number, default: 0, min: 0 },
  maxAttempts: { type: Number, default: 4, min: 1, max: 10 },
  nextRetryAt: { type: Date, default: () => new Date(), index: true },
  lastError: { type: String, default: '', maxlength: 400 },
  sentAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false, collection: 'notificationoutbox' });

notificationOutboxSchema.index({ status: 1, nextRetryAt: 1 });

export type NotificationOutboxDoc = InferSchemaType<typeof notificationOutboxSchema>;
export const NotificationOutbox = (mongoose.models.NotificationOutbox as mongoose.Model<NotificationOutboxDoc>)
  || model('NotificationOutbox', notificationOutboxSchema);

/**
 * Purpose: Calculate exponential retry backoff in milliseconds for a failed outbox attempt (capped at 15 minutes).
 * Inputs: 1-based attempt number.
 * Outputs: Backoff delay in milliseconds.
 * Side Effects: None (pure function).
 */
export function computeOutboxBackoffMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(10, Math.floor(attempt)));
  return Math.min(15 * 60 * 1000, 5_000 * Math.pow(3, safeAttempt - 1));
}

/**
 * Purpose: Enqueue an outgoing Email/WhatsApp/SMS notification into MongoDB NotificationOutbox so HTTP requests never block on external providers.
 * Inputs: Outgoing notification payload.
 * Outputs: Saved outbox record id and status.
 * Side Effects: Inserts a PENDING document into `notificationoutbox`.
 */
export async function enqueueNotificationOutbox(payload: {
  recipientName: string;
  email?: string;
  phone?: string;
  subject: string;
  message: string;
  preferredChannel?: NotificationChannel;
  maxAttempts?: number;
  broadcastId?: string;
  nextRunAt?: Date;
}): Promise<{ id: string; status: 'PENDING' }> {
  const validBroadcastId = payload.broadcastId && mongoose.isValidObjectId(payload.broadcastId)
    ? new mongoose.Types.ObjectId(payload.broadcastId)
    : null;
  const created = await NotificationOutbox.create({
    recipientName: payload.recipientName,
    email: payload.email ?? '',
    phone: payload.phone ?? '',
    subject: payload.subject,
    message: payload.message,
    preferredChannel: payload.preferredChannel ?? 'email',
    broadcastId: validBroadcastId,
    status: 'PENDING',
    attempts: 0,
    maxAttempts: payload.maxAttempts ?? 4,
    nextRetryAt: payload.nextRunAt instanceof Date ? payload.nextRunAt : new Date(),
  });
  return { id: String(created._id), status: 'PENDING' };
}

/**
 * Purpose: Cancel all pending outbound NotificationOutbox jobs linked to a broadcast (used by 15s Undo and Recall).
 * Inputs: broadcastId string (valid ObjectId).
 * Outputs: Number of PENDING outbox jobs marked CANCELLED.
 * Side Effects: Updates matching `notificationoutbox` records to status 'CANCELLED'.
 */
export async function cancelOutboxByBroadcast(broadcastId: string): Promise<number> {
  if (!mongoose.isValidObjectId(broadcastId)) return 0;
  const result = await NotificationOutbox.updateMany(
    { broadcastId: new mongoose.Types.ObjectId(broadcastId), status: 'PENDING' },
    { $set: { status: 'CANCELLED', cancelledAt: new Date() } },
  );
  return result.modifiedCount ?? 0;
}

type OutboxSender = (payload: {
  recipientName: string;
  email?: string;
  phone?: string;
  subject: string;
  message: string;
  preferredChannel?: NotificationChannel;
}) => Promise<DispatchChannelResult[]>;

/**
 * Purpose: Claim and process a bounded batch of due NotificationOutbox rows with atomic status transitions and DEAD_LETTER escalation.
 * Inputs: Optional batch size (default 10) and injectable sender function (defaults to dispatchAccountNotification).
 * Outputs: Counts of sent, retried, and deadLetter items processed.
 * Side Effects: Updates `notificationoutbox` rows and triggers outbound notification provider calls.
 */
export async function processDueOutboxBatch(
  limit = 10,
  sender: OutboxSender = dispatchAccountNotification,
): Promise<{ sent: number; retried: number; deadLetter: number }> {
  let sent = 0;
  let retried = 0;
  let deadLetter = 0;
  const maxBatch = Math.max(1, Math.min(50, limit));

  for (let i = 0; i < maxBatch; i += 1) {
    const claimed = await NotificationOutbox.findOneAndUpdate(
      { status: 'PENDING', nextRetryAt: { $lte: new Date() } },
      { $set: { status: 'PROCESSING' }, $inc: { attempts: 1 } },
      { sort: { nextRetryAt: 1 }, new: true },
    );
    if (!claimed) break;

    try {
      const results = await sender({
        recipientName: claimed.recipientName,
        email: claimed.email || undefined,
        phone: claimed.phone || undefined,
        subject: claimed.subject,
        message: claimed.message,
        preferredChannel: (claimed.preferredChannel as NotificationChannel) ?? 'email',
      });
      const failed = results.find((r) => r.status === 'FAILED');
      if (!failed) {
        claimed.status = 'SENT';
        claimed.sentAt = new Date();
        claimed.lastError = '';
        await claimed.save();
        sent += 1;
      } else {
        const exhaust = claimed.attempts >= claimed.maxAttempts;
        claimed.status = exhaust ? 'DEAD_LETTER' : 'PENDING';
        claimed.lastError = (failed.detail ?? 'Delivery failed').slice(0, 400);
        if (!exhaust) claimed.nextRetryAt = new Date(Date.now() + computeOutboxBackoffMs(claimed.attempts));
        await claimed.save();
        if (exhaust) deadLetter += 1;
        else retried += 1;
      }
    } catch (error) {
      const exhaust = claimed.attempts >= claimed.maxAttempts;
      claimed.status = exhaust ? 'DEAD_LETTER' : 'PENDING';
      claimed.lastError = (error instanceof Error ? error.message : 'Unexpected dispatch error').slice(0, 400);
      if (!exhaust) claimed.nextRetryAt = new Date(Date.now() + computeOutboxBackoffMs(claimed.attempts));
      await claimed.save();
      if (exhaust) deadLetter += 1;
      else retried += 1;
    }
  }

  return { sent, retried, deadLetter };
}

let outboxTimer: NodeJS.Timeout | null = null;
let outboxRunning = false;

/**
 * Purpose: Start the lightweight 5-second in-process NotificationOutbox poller (single instance safe, unref'd timer).
 * Inputs: Optional poll interval in ms (defaults to 5000).
 * Outputs: None.
 * Side Effects: Schedules recurring MongoDB poll; safe to call multiple times (idempotent).
 */
export function startNotificationOutboxWorker(intervalMs = 5_000): void {
  if (outboxTimer) return;
  outboxTimer = setInterval(() => {
    if (outboxRunning || mongoose.connection.readyState !== 1) return;
    outboxRunning = true;
    void processDueOutboxBatch(10)
      .catch(() => undefined)
      .finally(() => {
        outboxRunning = false;
      });
  }, intervalMs);
  outboxTimer.unref?.();
}

/**
 * Purpose: Cleanly stop the NotificationOutbox poller during graceful server shutdown.
 * Inputs: None.
 * Outputs: None.
 * Side Effects: Clears the active interval timer.
 */
export function stopNotificationOutboxWorker(): void {
  if (!outboxTimer) return;
  clearInterval(outboxTimer);
  outboxTimer = null;
}
