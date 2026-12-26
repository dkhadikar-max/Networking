'use client';

import { Suspense, useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { apiPost } from '@/lib/api';
import { safeNext, withNext } from '@/lib/authRedirect';

const RESEND_COOLDOWN_S = 60;

// Server error codes (server.js, /api/auth/send-otp) mapped to the exact
// user-facing copy specified in docs/email-verification-audit-2026-08-15.md.
// Falls back to the server's own message for anything unmapped.
function resendErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code;
  switch (code) {
    case 'COOLDOWN':          return 'Please wait before requesting another';
    case 'TOO_MANY_ATTEMPTS': return 'Too many attempts';
    case 'EMAIL_UNREACHABLE': return 'This email could not receive mail';
    case 'EMAIL_SERVICE_DOWN':return 'Email service temporarily unavailable';
    default:                  return err instanceof Error ? err.message : 'Failed to send code';
  }
}

function VerifyForm() {
  const { refreshUser, user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailParam = searchParams.get('email');
  const targetEmail = emailParam || user?.email;
  const next = searchParams.get('next');

  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (cooldownRef.current) clearInterval(cooldownRef.current); }, []);

  function startCooldown() {
    setCooldown(RESEND_COOLDOWN_S);
    if (cooldownRef.current) clearInterval(cooldownRef.current);
    cooldownRef.current = setInterval(() => {
      setCooldown(s => {
        if (s <= 1) { if (cooldownRef.current) clearInterval(cooldownRef.current); return 0; }
        return s - 1;
      });
    }, 1000);
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      await apiPost('/api/auth/verify-otp', { code: otp });
      const updated = await refreshUser();
      if (updated?.onboarding_stage === 'complete') {
        router.replace(safeNext(next));
      } else {
        router.replace(withNext('/onboarding', next));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid code');
    } finally { setLoading(false); }
  }

  async function handleResend() {
    if (cooldown > 0 || resending) return;
    setResending(true); setResent(false); setResendError('');
    try {
      await apiPost('/api/auth/send-otp', {});
      setResent(true);
      // Client-side cooldown mirrors the server's — this is a UX affordance
      // (instant feedback, no wasted round-trip) layered on top of the real
      // enforcement, which is server-side and DB-backed (issueAndSendOtp in
      // server.js) since a client-side-only cooldown is trivially bypassed
      // by a second tab, a fresh page load, or a direct API call.
      startCooldown();
    } catch (err) {
      setResendError(resendErrorMessage(err));
      // A blocked attempt still tells the user roughly how long to wait,
      // even though the server (not this timer) is the actual enforcement.
      const code = (err as { code?: string })?.code;
      if (code === 'COOLDOWN') startCooldown();
    } finally { setResending(false); }
  }

  // Web has no device-trust concept (unlike the mobile apps, which
  // legitimately re-trigger OTP on a new device even when email_verified is
  // already true server-side — see the NOTE in server.js's send-otp route).
  // A verified web session landing here has nothing left to do; resending
  // would just be a wasted send. Only applies once AuthContext has actually
  // loaded a verified user — a fresh signup redirect (user briefly null/
  // unverified while the context settles) falls through to the normal form.
  if (user?.email_verified) {
    return (
      <div className="auth-stack">
        <h1 className="auth-title">Your email is already verified</h1>
        <p className="auth-intro">There&apos;s nothing left to confirm here.</p>
        <button type="button" onClick={() => router.replace(safeNext(next))} className="auth-submit">Continue</button>
      </div>
    );
  }

  return (
    <div className="auth-stack">
      <div>
        <h1 className="auth-title">Verify your email</h1>
        <p className="auth-intro">
          We sent a 6-digit code to{' '}
          {targetEmail ? (
            <strong>{targetEmail}</strong>
          ) : (
            'your email'
          )}
          . Enter it below.
        </p>
      </div>

      {error && (
        <p className="auth-error" role="alert">{error}</p>
      )}
      {resent && (
        <p className="auth-notice" role="status">Email sent — check your inbox.</p>
      )}
      {resendError && (
        <p className="auth-error" role="alert">{resendError}</p>
      )}

      <form onSubmit={handleVerify}>
        <div className="auth-field">
          <label htmlFor="verify-verification-code">Verification code</label>
          <input
            id="verify-verification-code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            value={otp}
            onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}
            required
            placeholder="123456"
            className="auth-code"
          />
        </div>
        <button type="submit" disabled={loading} aria-busy={loading} className="auth-submit">Verify email</button>
      </form>

      <p className="auth-switch">
        Didn&apos;t get the code?{' '}
        <button
          onClick={handleResend}
          disabled={resending || cooldown > 0}
         
        >
          {resending ? 'Sending…' : cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend'}
        </button>
      </p>
    </div>
  );
}

export default function VerifyPage() {
  return (
            <Suspense fallback={
          <div className="auth-loading" role="status" aria-label="Loading"><span /></div>
        }>
          <VerifyForm />
        </Suspense>
  );
}
