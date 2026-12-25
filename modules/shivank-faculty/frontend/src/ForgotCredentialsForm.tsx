import { useState, type FormEvent } from 'react';
import { SwissAuthCard } from '../../../../shared/components/src';

/**
 * Purpose: Render the 2-step email/WhatsApp OTP recovery screen for recovering a forgotten Login ID and optionally creating a new password.
 * Inputs: onBack callback to return to the sign-in screen.
 * Outputs: SwissAuthCard recovery flow with step 1 (send code) and step 2 (verify code & recover ID / set password).
 * Side Effects: Calls POST /api/auth/forgot/request and POST /api/auth/forgot/reset.
 */
export default function ForgotCredentialsForm({ onBack }: { onBack: () => void }) {
  const [step, setStep] = useState<'request' | 'verify' | 'done'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [recoveredLoginId, setRecoveredLoginId] = useState('');
  const [passwordUpdated, setPasswordUpdated] = useState(false);

  async function handleRequestCode(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/forgot/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { message?: string; dispatch?: Array<{ channel: string; status: string }> };
        error?: string;
        requestId?: string;
      };
      if (!res.ok) {
        const msg = body.error || `Request failed (HTTP ${res.status}).`;
        throw new Error(body.requestId ? `${msg} [Ref: ${body.requestId}]` : msg);
      }
      const dispatchSummary = body.data?.dispatch?.length
        ? ` (${body.data.dispatch.map((d) => `${d.channel}: ${d.status}`).join(', ')})`
        : '';
      setNotice((body.data?.message ?? 'Recovery code sent.') + dispatchSummary);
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
      const res = await fetch('/api/auth/forgot/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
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
        <p>Enter the 6-digit code sent to <strong>{email}</strong> to see your Login ID and optionally set a new password.</p>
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
            Resend / Change Email
          </button>
        </form>
      </SwissAuthCard>
    );
  }

  return (
    <SwissAuthCard portalLabel="Account Recovery">
      <h1>Forgot Login ID or Password?</h1>
      <p>Enter your registered email address. We will send a 6-digit recovery code along with your Login ID.</p>
      <form className="login-form" onSubmit={(e) => { void handleRequestCode(e); }}>
        <div className="field">
          <label htmlFor="forgot-email">Registered Email *</label>
          <input
            id="forgot-email"
            className="input"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@college.edu"
            autoComplete="email"
          />
        </div>
        {error && <div className="login-error" role="alert">{error}</div>}
        <button type="submit" className="btn btn-primary" disabled={submitting} style={{ width: '100%' }}>
          {submitting ? 'Sending code…' : 'Send 6-Digit Recovery Code'}
        </button>
        <button type="button" className="btn btn-sm" onClick={onBack}>
          Back to Sign In
        </button>
      </form>
    </SwissAuthCard>
  );
}
