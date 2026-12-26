export type ExternalDispatchPayload = {
  broadcastId: string;
  broadcastCode: string;
  title: string;
  body: string;
  category: string;
  priority: 'NORMAL' | 'HIGH' | 'URGENT';
  departmentCode: string;
  targetAudience: string;
};

export type ExternalDispatchResult = {
  status: 'NOT_REQUIRED' | 'QUEUED_PROVIDER' | 'SENT';
  channels: {
    whatsapp: 'disabled' | 'sent' | 'failed';
    sms: 'disabled' | 'sent' | 'failed';
  };
  senderDomain: string;
};

const DISPATCH_TIMEOUT_MS = 5000;

/**
 * Purpose: Send a single JSON payload to an env-configured webhook endpoint with a strict timeout.
 * Inputs: webhookUrl, optional apiKey, and JSON body object.
 * Outputs: Boolean true on HTTP 2xx response, false otherwise.
 * Side Effects: Performs outbound HTTP POST request using global fetch with AbortController timeout.
 */
async function postWebhook(
  webhookUrl: string,
  apiKey: string | undefined,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey?.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const res = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Purpose: Dispatch high-priority official notices (Datesheet, Low Attendance, Fine Alert, Urgent Circular) through env-driven WhatsApp/SMS webhooks under the college's official sender domain.
 * Inputs: ExternalDispatchPayload and optional custom fetch implementation for unit testing.
 * Outputs: ExternalDispatchResult indicating NOT_REQUIRED, QUEUED_PROVIDER (keys absent/failed), or SENT.
 * Side Effects: Calls configured external webhook URLs only when env vars are set; never throws or logs secrets.
 */
export async function dispatchHighPriorityNotice(
  payload: ExternalDispatchPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<ExternalDispatchResult> {
  const senderDomain = process.env.COMM_EMAIL_DOMAIN?.trim() || 'college.edu.in';
  const eligibleCategories = ['DATESHEET', 'LOW_ATTENDANCE', 'FINE_ALERT', 'URGENT_CIRCULAR'];
  const needsExternal =
    (payload.priority === 'HIGH' || payload.priority === 'URGENT') &&
    eligibleCategories.includes(payload.category);

  if (!needsExternal) {
    return {
      status: 'NOT_REQUIRED',
      channels: { whatsapp: 'disabled', sms: 'disabled' },
      senderDomain,
    };
  }

  const whatsappUrl = process.env.COMM_WHATSAPP_WEBHOOK_URL?.trim();
  const whatsappKey = process.env.COMM_WHATSAPP_API_KEY?.trim();
  const smsUrl = process.env.COMM_SMS_WEBHOOK_URL?.trim();
  const smsKey = process.env.COMM_SMS_API_KEY?.trim();

  if (!whatsappUrl && !smsUrl) {
    return {
      status: 'QUEUED_PROVIDER',
      channels: { whatsapp: 'disabled', sms: 'disabled' },
      senderDomain,
    };
  }

  const outboundBody = {
    broadcastCode: payload.broadcastCode,
    title: payload.title,
    message: payload.body.slice(0, 800),
    category: payload.category,
    priority: payload.priority,
    departmentCode: payload.departmentCode,
    targetAudience: payload.targetAudience,
    senderDomain,
    timestamp: new Date().toISOString(),
  };

  let whatsapp: 'disabled' | 'sent' | 'failed' = 'disabled';
  let sms: 'disabled' | 'sent' | 'failed' = 'disabled';

  if (whatsappUrl) {
    const ok = await postWebhook(whatsappUrl, whatsappKey, { ...outboundBody, channel: 'WHATSAPP' }, fetchImpl);
    whatsapp = ok ? 'sent' : 'failed';
  }
  if (smsUrl) {
    const ok = await postWebhook(smsUrl, smsKey, { ...outboundBody, channel: 'SMS' }, fetchImpl);
    sms = ok ? 'sent' : 'failed';
  }

  const anySent = whatsapp === 'sent' || sms === 'sent';
  return {
    status: anySent ? 'SENT' : 'QUEUED_PROVIDER',
    channels: { whatsapp, sms },
    senderDomain,
  };
}
