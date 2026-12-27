import { useState, type FormEvent } from 'react';
import { SwissAuthCard } from '../../../../shared/components/src';

type RecoveryChannel = 'email' | 'whatsapp' | 'sms';

/**
 * Purpose: Render the 2-step account recovery flow letting users choose Email, WhatsApp, or SMS to receive a 6-digit OTP, recover their Login ID, and optionally set a new password.
 * Inputs: onBack callback to return to the sign-in screen.
 * Outputs: SwissAuthCard recovery flow with channel toggle, verification step, and completion card.
 * Side Effects: Calls POST /api/auth/forgot/request and POST /api/auth/forgot/reset.
 */
export default function ForgotCredentialsForm({ onBack }: { onBack: () => void }) {
  const [step, setStep] = useState<'request' | 'verify' | 'done'>('request');
  const [channel, setChannel] = useState<RecoveryChannel>('email');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [recoveredLoginId, setRecoveredLoginId] = useState('');
  const [passwordUpdated, setPasswordUpdated] = useState(false);

  const isPhone = channel === 'whatsapp' || channel === 'sms';

  /**
   * Purpose: Fetch a fresh CSRF token so public recovery POST requests pass server-side CSRF validation.
   * Inputs: None.
   * Outputs: CSRF token string or empty string on failure.
   * Side Effects: Calls GET /api/auth/csrf with credentials included.
   */
  async function fetchFreshCsrf(): Promise<string> {
    const res = await fetch('/api/auth/csrf', { credentials: 'include' });
    const body = (await res.json().catch(() => ({}))) as { data?: { token?: string } };
    return res.ok && body.data?.token ? body.data.token : '';
  }

  async function handleRequestCode(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const csrfToken = await fetchFreshCsrf();
      const res = await fetch('/api/auth/forgot/request', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
        body: JSON.stringify({
          channel,
          ...(isPhone ? { phone } : { email }),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { message?: string; channel?: string };
        error?: string;
        requestId?: string;
      };
      if (!res.ok) {
        const msg = body.error || `Request failed (HTTP ${res.status}).`;
        throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
      }
      setNotice(body.data?.message ?? `Verification code sent via ${channel.toUpperCase()}.`);
      setStep('verify');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send recovery code.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyReset(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const csrfToken = await fetchFreshCsrf();
      const res = await fetch('/api/auth/forgot/reset', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
        body: JSON.stringify({
          ...(isPhone ? { phone } : { email }),
          code,
          newPassword: newPassword.trim() || undefined,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { loginId: string; passwordUpdated: boolean; message?: string };
        error?: string;
        requestId?: string;
      };
      if (!res.ok) {
        const msg = body.error || `Verification failed (HTTP ${res.status}).`;
        throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
      }
      setRecoveredLoginId(body.data?.loginId ?? '');
      setPasswordUpdated(Boolean(body.data?.passwordUpdated));
      setStep('done');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  }

  if (step === 'done') {
    return (
      <SwissAuthCard portalLabel="Account Recovery">
        <h1>Account recovered</h1>
        <div className="notice-banner" style={{ marginTop: 12 }}>
          <div>Your Login ID: <code className="tabular-nums"><strong>{recoveredLoginId}</strong></code></div>
          {passwordUpdated && <div style={{ marginTop: 4 }}>Your new password has been saved.</div>}
        </div>
        <button type="button" className="btn btn-primary" style={{ width: '100%', marginTop: 14 }} onClick={onBack}>
          Back to Sign In
        </button>
      </SwissAuthCard>
    );
  }

  if (step === 'verify') {
    return (
      <SwissAuthCard portalLabel="Account Recovery">
        <h1>Verify recovery code</h1>
        <p>
          Enter the 6-digit code sent via <strong>{channel.toUpperCase()}</strong> to{' '}
          <strong>{isPhone ? phone : email}</strong> to see your Login ID and optionally set a new password.
        </p>
        {notice && <div className="notice-banner" style={{ marginBottom: 10 }}>{notice}</div>}
        <form className="login-form" onSubmit={(e) => { void handleVerifyReset(e); }}>
          <div className="field">
            <label htmlFor="forgot-code">6-Digit Verification Code *</label>
            <input
              id="forgot-code"
              className="input tabular-nums"
              required
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="123456"
            />
          </div>
          <div className="field">
            <label htmlFor="forgot-new-pass">New Password (optional, min 6 chars)</label>
            <input
              id="forgot-new-pass"
              className="input"
              type="password"
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Leave blank to only recover Login ID"
            />
          </div>
          {error && <div className="login-error" role="alert">{error}</div>}
          <button type="submit" className="btn btn-primary" disabled={submitting} style={{ width: '100%' }}>
            {submitting ? 'Verifying…' : 'Verify & Recover'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => { setStep('request'); setError(''); }}>
            Change Channel / Retry
          </button>
        </form>
      </SwissAuthCard>
    );
  }

  return (
    <SwissAuthCard portalLabel="Account Recovery">
      <h1>Forgot Login ID or Password?</h1>
      <p>Choose how you want to receive your 6-digit verification code and recover your Login ID.</p>
      <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
        {(['email', 'whatsapp', 'sms'] as const).map((opt) => (
          <button
            key={opt}
            type="button"
            className={`btn btn-sm ${channel === opt ? 'btn-primary' : ''}`}
            style={{ flex: 1 }}
            onClick={() => {
              setChannel(opt);
              setError('');
            }}
          >
            {opt === 'email' ? 'Email' : opt === 'whatsapp' ? 'WhatsApp (Unavailable)' : 'SMS (Unavailable)'}
          </button>
        ))}
      </div>
      <form className="login-form" onSubmit={(e) => { void handleRequestCode(e); }}>
        {isPhone ? (
          <div className="field">
            <label htmlFor="forgot-phone">Registered Mobile Number *</label>
            <input
              id="forgot-phone"
              className="input tabular-nums"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98XXXXXXXX"
              autoComplete="tel"
            />
          </div>
        ) : (
          <div className="field">
            <label htmlFor="forgot-email">Registered Email *</label>
            <input
              id="forgot-email"
              className="input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@gmail.com or college email"
              autoComplete="email"
            />
          </div>
        )}
        {(channel === 'sms' || channel === 'whatsapp') && (
          <div className="login-error" role="status">
            {channel.toUpperCase()} service is currently unavailable. Please use <strong>Email</strong>.
          </div>
        )}
        {error && <div className="login-error" role="alert">{error}</div>}
        <button type="submit" className="btn btn-primary" disabled={submitting || channel === 'sms' || channel === 'whatsapp'} style={{ width: '100%' }}>
          {channel === 'sms' || channel === 'whatsapp'
            ? `${channel.toUpperCase()} Service Unavailable`
            : submitting
              ? 'Verifying & sending…'
              : `Send 6-Digit Code via ${channel.toUpperCase()}`}
        </button>
        <button type="button" className="btn btn-sm" onClick={onBack}>
          Back to Sign In
        </button>
      </form>
    </SwissAuthCard>
  );
}
