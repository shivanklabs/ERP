export type NotificationChannel = 'email' | 'whatsapp' | 'sms' | 'in_app';

export type DispatchChannelResult = {
  channel: NotificationChannel;
  status: 'SENT' | 'NOT_CONFIGURED' | 'FAILED' | 'SKIPPED_IN_APP_ONLY';
  detail?: string;
};

export type DispatchCredentialsPayload = {
  recipientName: string;
  email?: string;
  phone?: string;
  subject: string;
  message: string;
  /** Sends strictly to this single user-preferred channel (never blasts all channels simultaneously). */
  preferredChannel?: NotificationChannel;
};

const DISPATCH_TIMEOUT_MS = 8_000;

/**
 * Purpose: Send an env-configured webhook notification (Email, WhatsApp, or SMS) with a strict timeout and zero secret hardcoding.
 * Inputs: Webhook URL, optional bearer token, channel label, and JSON payload.
 * Outputs: DispatchChannelResult indicating SENT, NOT_CONFIGURED, or FAILED without throwing.
 * Side Effects: Performs outbound HTTP POST request only when the corresponding env URL is configured.
 */
async function postWebhook(
  url: string | undefined,
  token: string | undefined,
  channel: Exclude<NotificationChannel, 'in_app'>,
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
      const bodyText = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 120);
      return {
        channel,
        status: 'FAILED',
        detail: bodyText ? `Provider returned HTTP ${res.status} (${bodyText})` : `Provider returned HTTP ${res.status}`,
      };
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
 * Purpose: Send transactional email directly via Brevo HTTPS API (v3/smtp/email) with zero third-party automation middlemen.
 * Inputs: Recipient email, recipient name, subject, and plain-text message body.
 * Outputs: DispatchChannelResult indicating SENT, NOT_CONFIGURED, or FAILED without throwing.
 * Side Effects: Performs outbound HTTPS POST request to api.brevo.com using BREVO_API_KEY and EMAIL_FROM env vars.
 */
async function sendViaBrevo(
  toEmail: string,
  recipientName: string,
  subject: string,
  text: string,
): Promise<DispatchChannelResult> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const fromEmail = process.env.EMAIL_FROM?.trim();
  const fromName = process.env.EMAIL_FROM_NAME?.trim() || 'CampusOS ERP';

  if (!apiKey) {
    return { channel: 'email', status: 'NOT_CONFIGURED', detail: 'BREVO_API_KEY not set' };
  }
  if (!fromEmail) {
    return { channel: 'email', status: 'NOT_CONFIGURED', detail: 'EMAIL_FROM not set (add your verified Brevo sender email)' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify({
        sender: { name: fromName, email: fromEmail },
        to: [{ email: toEmail, name: recipientName || toEmail }],
        subject,
        textContent: text,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const bodyText = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 140);
      return {
        channel: 'email',
        status: 'FAILED',
        detail: bodyText ? `Brevo HTTP ${res.status} (${bodyText})` : `Brevo HTTP ${res.status}`,
      };
    }
    return { channel: 'email', status: 'SENT' };
  } catch (error) {
    return {
      channel: 'email',
      status: 'FAILED',
      detail: error instanceof Error ? error.message.slice(0, 120) : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Purpose: Normalize a phone number to digits-only international format (defaults to India +91 for 10-digit numbers).
 * Inputs: Raw phone string.
 * Outputs: Digits-only string suitable for WhatsApp Cloud API.
 * Side Effects: None.
 */
function normalizeWhatsAppNumber(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  const cc = (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE ?? '91').replace(/\D/g, '') || '91';
  if (digits.length === 10) return `${cc}${digits}`;
  return digits;
}

/**
 * Purpose: Send a WhatsApp text message directly via Meta WhatsApp Cloud API (free official Graph API).
 * Inputs: Recipient phone string and message body.
 * Outputs: DispatchChannelResult indicating SENT, NOT_CONFIGURED, or FAILED without throwing.
 * Side Effects: Performs outbound HTTPS POST to graph.facebook.com using WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.
 */
async function sendViaMetaWhatsApp(rawPhone: string, message: string): Promise<DispatchChannelResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token) {
    return { channel: 'whatsapp', status: 'NOT_CONFIGURED', detail: 'WHATSAPP_ACCESS_TOKEN not set' };
  }
  if (!phoneNumberId) {
    return { channel: 'whatsapp', status: 'NOT_CONFIGURED', detail: 'WHATSAPP_PHONE_NUMBER_ID not set' };
  }
  const to = normalizeWhatsAppNumber(rawPhone);
  if (to.length < 10) {
    return { channel: 'whatsapp', status: 'FAILED', detail: 'Invalid recipient WhatsApp number.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: message.slice(0, 4096) },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const bodyText = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 140);
      return {
        channel: 'whatsapp',
        status: 'FAILED',
        detail: bodyText ? `WhatsApp API HTTP ${res.status} (${bodyText})` : `WhatsApp API HTTP ${res.status}`,
      };
    }
    return { channel: 'whatsapp', status: 'SENT' };
  } catch (error) {
    return {
      channel: 'whatsapp',
      status: 'FAILED',
      detail: error instanceof Error ? error.message.slice(0, 120) : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Purpose: Send an SMS directly via Fast2SMS HTTPS API (India 10-digit numbers, quick route).
 * Inputs: Recipient phone string and plain-text message body.
 * Outputs: DispatchChannelResult indicating SENT, NOT_CONFIGURED, or FAILED without throwing.
 * Side Effects: Performs outbound HTTPS POST to www.fast2sms.com using FAST2SMS_API_KEY.
 */
async function sendViaFast2Sms(rawPhone: string, message: string): Promise<DispatchChannelResult> {
  const apiKey = process.env.FAST2SMS_API_KEY?.trim();
  if (!apiKey) {
    return { channel: 'sms', status: 'NOT_CONFIGURED', detail: 'FAST2SMS_API_KEY not set' };
  }
  const digits = rawPhone.replace(/\D/g, '');
  const numbers = digits.length >= 10 ? digits.slice(-10) : '';
  if (!numbers) {
    return { channel: 'sms', status: 'FAILED', detail: 'Invalid 10-digit Indian mobile number.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authorization: apiKey,
      },
      body: JSON.stringify({
        route: 'q',
        message: message.slice(0, 600),
        language: 'english',
        numbers,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const bodyText = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 140);
      return {
        channel: 'sms',
        status: 'FAILED',
        detail: bodyText ? `Fast2SMS HTTP ${res.status} (${bodyText})` : `Fast2SMS HTTP ${res.status}`,
      };
    }
    return { channel: 'sms', status: 'SENT' };
  } catch (error) {
    return {
      channel: 'sms',
      status: 'FAILED',
      detail: error instanceof Error ? error.message.slice(0, 120) : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Purpose: Dispatch a notification to exactly ONE user-preferred channel (Email, WhatsApp, SMS, or In-App only).
 * Inputs: Recipient contact metadata, subject, message body, and optional preferredChannel (defaults to email if available, else whatsapp/sms).
 * Outputs: Single-element DispatchChannelResult array confirming the chosen channel result.
 * Side Effects: Invokes at most ONE outbound webhook with an 8s timeout; never throws.
 */
export async function dispatchAccountNotification(
  input: DispatchCredentialsPayload,
): Promise<DispatchChannelResult[]> {
  const chosen: NotificationChannel =
    input.preferredChannel ??
    (input.email ? 'email' : input.phone ? 'whatsapp' : 'in_app');

  if (chosen === 'in_app') {
    return [{ channel: 'in_app', status: 'SKIPPED_IN_APP_ONLY' }];
  }

  if (chosen === 'email') {
    if (!input.email) {
      return [{ channel: 'email', status: 'FAILED', detail: 'No email address on file.' }];
    }
    if (process.env.BREVO_API_KEY?.trim()) {
      return [await sendViaBrevo(input.email, input.recipientName, input.subject, input.message)];
    }
    return [
      await postWebhook(process.env.EMAIL_WEBHOOK_URL, process.env.EMAIL_WEBHOOK_TOKEN, 'email', {
        to: input.email,
        recipientName: input.recipientName,
        subject: input.subject,
        text: input.message,
      }),
    ];
  }

  if (chosen === 'sms') {
    if (!input.phone) {
      return [{ channel: 'sms', status: 'FAILED', detail: 'No phone number on file.' }];
    }
    if (process.env.FAST2SMS_API_KEY?.trim()) {
      return [await sendViaFast2Sms(input.phone, input.message)];
    }
    if (!process.env.SMS_WEBHOOK_URL?.trim()) {
      return [
        {
          channel: 'sms',
          status: 'NOT_CONFIGURED',
          detail: 'SMS service is currently unavailable. Please use Email or WhatsApp.',
        },
      ];
    }
    return [
      await postWebhook(process.env.SMS_WEBHOOK_URL, process.env.SMS_WEBHOOK_TOKEN, 'sms', {
        to: input.phone,
        recipientName: input.recipientName,
        message: input.message,
      }),
    ];
  }

  if (!input.phone) {
    return [{ channel: 'whatsapp', status: 'FAILED', detail: 'No phone number on file.' }];
  }
  if (process.env.WHATSAPP_ACCESS_TOKEN?.trim() || process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()) {
    return [await sendViaMetaWhatsApp(input.phone, input.message)];
  }
  return [
    await postWebhook(process.env.WHATSAPP_WEBHOOK_URL, process.env.WHATSAPP_WEBHOOK_TOKEN, 'whatsapp', {
      to: input.phone,
      recipientName: input.recipientName,
      message: input.message,
    }),
  ];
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
