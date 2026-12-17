import { z } from 'zod';
import type { AlertChannel, AlertDeliveryStatus } from '../../database/models/LibraryAlert.js';

export type ExternalAlertPayload = {
  channel: Exclude<AlertChannel, 'in_app'>;
  recipientLoginId: string;
  recipientName: string;
  recipientEmail: string | null;
  departmentId: string;
  issueCode: string;
  title: string;
  message: string;
};

export type ExternalDispatchResult = {
  deliveryStatus: AlertDeliveryStatus;
  providerMessageId: string | null;
  errorDetail: string | null;
  note: string;
};

const webhookResponseSchema = z.object({
  messageId: z.string().trim().max(120).optional(),
  id: z.string().trim().max(120).optional(),
  accepted: z.boolean().optional(),
}).passthrough();

/**
 * Purpose: Read configured external webhook endpoint and auth secret for SMS or WhatsApp from environment variables.
 * Inputs: channel 'sms' | 'whatsapp'.
 * Outputs: Validated http(s) endpoint URL and optional bearer secret, or null if not configured.
 * Side Effects: Reads process.env only.
 */
export function resolveNotificationWebhookConfig(
  channel: Exclude<AlertChannel, 'in_app'>,
): { url: string; secret: string | null } | null {
  const rawUrl = channel === 'sms'
    ? process.env.LIBRARY_SMS_WEBHOOK_URL?.trim()
    : process.env.LIBRARY_WHATSAPP_WEBHOOK_URL?.trim();
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return null;
  }
  const secret = process.env.LIBRARY_ALERT_WEBHOOK_SECRET?.trim() || null;
  return { url: rawUrl, secret };
}

/**
 * Purpose: Return current environment configuration flags for SMS and WhatsApp providers without exposing secrets.
 * Inputs: None.
 * Outputs: { sms: boolean, whatsapp: boolean }.
 * Side Effects: Reads process.env.
 */
export function getExternalProviderStatus(): { sms: boolean; whatsapp: boolean } {
  return {
    sms: resolveNotificationWebhookConfig('sms') !== null,
    whatsapp: resolveNotificationWebhookConfig('whatsapp') !== null,
  };
}

/**
 * Purpose: Dispatch an SMS or WhatsApp library alert to an approved configured webhook with strict timeout, retry, and JSON schema validation.
 * Inputs: payload ExternalAlertPayload.
 * Outputs: ExternalDispatchResult with deliveryStatus ('delivered' | 'provider_not_configured' | 'failed').
 * Side Effects: Performs outbound HTTPS POST when webhook URL is configured in environment variables.
 */
export async function dispatchExternalNotification(
  payload: ExternalAlertPayload,
): Promise<ExternalDispatchResult> {
  const config = resolveNotificationWebhookConfig(payload.channel);
  if (!config) {
    return {
      deliveryStatus: 'provider_not_configured',
      providerMessageId: null,
      errorDetail: null,
      note: `${payload.channel.toUpperCase()} provider webhook is not configured in environment variables; saved in outbox and delivered in-app.`,
    };
  }

  let lastError = 'External notification provider did not accept the request.';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.secret) {
        headers.Authorization = `Bearer ${config.secret}`;
      }
      const response = await fetch(config.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });

      if (response.ok) {
        const rawJson: unknown = await response.json().catch(() => ({}));
        const parsed = webhookResponseSchema.safeParse(rawJson);
        const providerMessageId = parsed.success ? (parsed.data.messageId ?? parsed.data.id ?? null) : null;
        return {
          deliveryStatus: 'delivered',
          providerMessageId,
          errorDetail: null,
          note: `${payload.channel.toUpperCase()} alert dispatched via configured webhook.`,
        };
      }

      lastError = `Provider returned HTTP ${response.status}.`;
      if (response.status < 500) break;
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 200) : 'Network timeout.';
    }
  }

  return {
    deliveryStatus: 'failed',
    providerMessageId: null,
    errorDetail: lastError,
    note: `${payload.channel.toUpperCase()} dispatch failed (${lastError}); delivered in-app and saved for retry.`,
  };
}
