export type DispatchChannelResult = {
  channel: 'email' | 'whatsapp';
  status: 'SENT' | 'NOT_CONFIGURED' | 'FAILED';
  detail?: string;
};

export type DispatchCredentialsPayload = {
  recipientName: string;
  email?: string;
  phone?: string;
  subject: string;
  message: string;
};

const DISPATCH_TIMEOUT_MS = 8_000;

/**
 * Purpose: Send an env-configured webhook notification (Email or WhatsApp) with a strict timeout and zero secret hardcoding.
 * Inputs: Webhook URL, optional bearer token, JSON payload, and channel label.
 * Outputs: DispatchChannelResult indicating SENT, NOT_CONFIGURED, or FAILED without throwing.
 * Side Effects: Performs outbound HTTP POST request only when the corresponding env URL is configured.
 */
async function postWebhook(
  url: string | undefined,
  token: string | undefined,
  channel: 'email' | 'whatsapp',
  payload: Record<string, unknown>,
): Promise<DispatchChannelResult> {
  const trimmedUrl = url?.trim();
  if (!trimmedUrl) {
    return { channel, status: 'NOT_CONFIGURED', detail: `${channel.toUpperCase()}_WEBHOOK_URL not set` };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    const res = await fetch(trimmedUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token?.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { channel, status: 'FAILED', detail: `Provider returned HTTP ${res.status}` };
    }
    return { channel, status: 'SENT' };
  } catch (error) {
    return {
      channel,
      status: 'FAILED',
      detail: error instanceof Error ? error.message.slice(0, 120) : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Purpose: Dispatch credential or OTP notifications across configured Email and WhatsApp webhooks in parallel.
 * Inputs: Recipient contact metadata, subject, and message body.
 * Outputs: Array of DispatchChannelResult items for Email and WhatsApp.
 * Side Effects: Invokes configured outbound webhooks with an 8s timeout; never throws.
 */
export async function dispatchAccountNotification(
  input: DispatchCredentialsPayload,
): Promise<DispatchChannelResult[]> {
  const tasks: Promise<DispatchChannelResult>[] = [];
  if (input.email) {
    tasks.push(
      postWebhook(process.env.EMAIL_WEBHOOK_URL, process.env.EMAIL_WEBHOOK_TOKEN, 'email', {
        to: input.email,
        recipientName: input.recipientName,
        subject: input.subject,
        text: input.message,
      }),
    );
  }
  if (input.phone) {
    tasks.push(
      postWebhook(process.env.WHATSAPP_WEBHOOK_URL, process.env.WHATSAPP_WEBHOOK_TOKEN, 'whatsapp', {
        to: input.phone,
        recipientName: input.recipientName,
        message: input.message,
      }),
    );
  }
  return Promise.all(tasks);
}

/**
 * Purpose: Resolve the canonical public ERP login URL from environment variables.
 * Inputs: None.
 * Outputs: Base ERP URL string without trailing slash.
 * Side Effects: None.
 */
export function resolveErpPublicUrl(): string {
  const raw =
    process.env.ERP_PUBLIC_URL?.trim() ||
    process.env.WEB_ORIGIN?.split(',')[0]?.trim() ||
    process.env.RENDER_EXTERNAL_URL?.trim() ||
    'https://college-erp-oagb.onrender.com';
  return raw.replace(/\/+$/, '');
}
