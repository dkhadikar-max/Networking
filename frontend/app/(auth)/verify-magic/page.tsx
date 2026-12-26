'use client';

import { Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import type { User } from '@/lib/types';
import { safeNext, withNext } from '@/lib/authRedirect';

const OTP_COOLDOWN_S = 60;

// Server error codes -> exact required user-facing states.
function linkErrorMessage(code: string | undefined): string {
  switch (code) {
    case 'EXPIRED':           return 'Link expired';
    case 'ALREADY_USED':      return 'Link already used';
    case 'EMAIL_SERVICE_DOWN':return 'Email service temporarily unavailable';
    default:                  return 'Invalid link';
  }
}
function otpErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code;
  switch (code) {
    case 'COOLDOWN':           return 'Please wait before requesting another';
    case 'TOO_MANY_ATTEMPTS':  return 'Too many attempts';
    case 'IP_BLOCKED':         return err instanceof Error ? err.message : 'Too many attempts';
    case 'EMAIL_SERVICE_DOWN': return 'Email service temporarily unavailable';
    default:                   return err instanceof Error ? err.message : 'Failed to send code';
  }
}

function routeAfterAuth(router: ReturnType<typeof useRouter>, user: User, next: string | null) {
  // Magic-link signups must set a real password before continuing — takes
  // priority over the normal onboarding/discover split. `next` is forwarded
  // at every branch so the CTA that brought this visitor in (e.g. a Circles
  // post) survives set-password and onboarding too, not just a direct login.
  if (user.password_set === false) { router.replace(withNext('/set-password', next)); return; }
  if (user.onboarding_stage === 'complete') router.replace(safeNext(next));
  else router.replace(withNext('/onboarding', next));
}

function VerifyMagicInner() {
  const router = useRouter();
  const { setUser } = useAuth();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const fallbackParam = searchParams.get('fallback') === '1';
  const emailParam = searchParams.get('email') || '';
  // Embedded server-side in the token link itself (see server.js
  // issueAndSendMagicLink) for the email path, or carried client-side via
  // this page's own URL for the OTP-fallback path — either way it's just
  // read from here, once.
  const next = searchParams.get('next');

  // Link-verification state (only relevant when a token is present).
  const [linkStatus, setLinkStatus] = useState<'checking' | 'error' | 'idle'>(token ? 'checking' : 'idle');
  const [linkError, setLinkError] = useState('');

  // OTP-fallback state — shown when there's no token, ?fallback=1 was
  // passed, or the link failed to verify.
  const [showFallback, setShowFallback] = useState(fallbackParam || !token);
  const [fbEmail, setFbEmail] = useState(emailParam);
  const [fbCode, setFbCode] = useState('');
  const [fbStage, setFbStage] = useState<'email' | 'code'>(emailParam ? 'code' : 'email');
  const [fbSending, setFbSending] = useState(false);
  const [fbVerifying, setFbVerifying] = useState(false);
  const [fbError, setFbError] = useState('');
  const [fbSent, setFbSent] = useState(false);
  const [fbCooldown, setFbCooldown] = useState(0);
  const fbCooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (fbCooldownRef.current) clearInterval(fbCooldownRef.current); }, []);

  function startFbCooldown() {
    setFbCooldown(OTP_COOLDOWN_S);
    if (fbCooldownRef.current) clearInterval(fbCooldownRef.current);
    fbCooldownRef.current = setInterval(() => {
      setFbCooldown(s => {
        if (s <= 1) { if (fbCooldownRef.current) clearInterval(fbCooldownRef.current); return 0; }
        return s - 1;
      });
    }, 1000);
  }

  const verifyLink = useCallback(async (rawToken: string) => {
    try {
      const res = await apiPost<{ user: User }>('/api/auth/magic-link/verify', { token: rawToken });
      setUser(res.user);
      // password_set === false only for an account created by magic-link
      // signup that hasn't chosen a password yet, i.e. a new signup.
      track(res.user.password_set === false ? 'sign_up' : 'login', { method: 'magic_link' });
      // Strip the token from the URL/history immediately on success too —
      // it's single-use and now spent either way. `next` is kept (not just
      // dropped with the token) since routeAfterAuth below, and a later
      // fallback attempt on this same page, both still need it.
      router.replace(withNext('/verify-magic', next));
      routeAfterAuth(router, res.user, next);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setLinkError(linkErrorMessage(code));
      setLinkStatus('error');
      setShowFallback(true);
      // Remove the token from the visible URL/history even on failure —
      // no reason a spent or invalid token should linger there. `next`
      // survives the same way as the success path above.
      router.replace(withNext('/verify-magic', next));
    }
  }, [router, setUser, next]);

  useEffect(() => {
    if (!token) return;
    // Deferred to a timer so no state is set synchronously in the effect body; the cleanup also keeps
    // the single-use token from being verified twice when React re-runs effects in development.
    const t = setTimeout(() => { verifyLink(token); }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleFbSendCode(e: React.FormEvent) {
    e.preventDefault();
    if (fbCooldown > 0 || fbSending) return;
    setFbError(''); setFbSending(true);
    try {
      await apiPost('/api/auth/passwordless/otp/request', { email: fbEmail });
      setFbSent(true);
      setFbStage('code');
      startFbCooldown();
    } catch (err) {
      setFbError(otpErrorMessage(err));
      const code = (err as { code?: string })?.code;
      if (code === 'COOLDOWN') startFbCooldown();
    } finally { setFbSending(false); }
  }

  async function handleFbResend() {
    if (fbCooldown > 0 || fbSending) return;
    setFbError(''); setFbSending(true);
    try {
      await apiPost('/api/auth/passwordless/otp/request', { email: fbEmail });
      setFbSent(true);
      startFbCooldown();
    } catch (err) {
      setFbError(otpErrorMessage(err));
      const code = (err as { code?: string })?.code;
      if (code === 'COOLDOWN') startFbCooldown();
    } finally { setFbSending(false); }
  }

  async function handleFbVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    setFbError(''); setFbVerifying(true);
    try {
      const res = await apiPost<{ user: User }>('/api/auth/passwordless/otp/verify', { email: fbEmail, code: fbCode });
      setUser(res.user);
      routeAfterAuth(router, res.user, next);
    } catch (err) {
      setFbError(err instanceof Error ? err.message : 'Invalid code');
    } finally { setFbVerifying(false); }
  }

  if (linkStatus === 'checking') {
    return (
      <div className="auth-stack">
        <div className="auth-loading"><span /></div>
        <p className="auth-intro">Signing you in…</p>
      </div>
    );
  }

  if (!showFallback) {
    // Shouldn't normally be reached (checking/error always sets
    // showFallback), but keep a safe default rather than render nothing.
    return null;
  }

  return (
    <div className="auth-stack">
      <div>
        <h1 className="auth-title">
          {fbStage === 'code' ? 'Enter your code' : 'Use a verification code'}
        </h1>
        <p className="auth-intro">
          {linkStatus === 'error'
            ? `${linkError} — you can request a fresh sign-in code below instead.`
            : fbStage === 'code'
              ? <>We sent a 6-digit code to <strong>{fbEmail}</strong>.</>
              : 'Enter your email and we\'ll send you a 6-digit code.'}
        </p>
      </div>

      {fbError && (
        <p className="auth-error" role="alert">{fbError}</p>
      )}
      {fbSent && !fbError && fbStage === 'code' && (
        <p className="auth-notice" role="status">Email sent — check your inbox.</p>
      )}

      {fbStage === 'email' ? (
        <form onSubmit={handleFbSendCode}>
          <div className="auth-field">
            <label htmlFor="magic-email">Email</label>
            <input
              id="magic-email"
              type="email"
              value={fbEmail}
              onChange={e => setFbEmail(e.target.value)}
              required
              placeholder="you@example.com"
            />
          </div>
          <button type="submit" disabled={fbSending} aria-busy={fbSending} className="auth-submit">Send code</button>
        </form>
      ) : (
        <form onSubmit={handleFbVerifyCode}>
          <div className="auth-field">
            <label htmlFor="magic-code">Verification code</label>
            <input
              id="magic-code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={fbCode}
              onChange={e => setFbCode(e.target.value.replace(/\D/g, ''))}
              required
              placeholder="123456"
              className="auth-code"
            />
          </div>
          <button type="submit" disabled={fbVerifying} aria-busy={fbVerifying} className="auth-submit">Verify</button>
          <p className="auth-switch">
            Didn&apos;t get the code?{' '}
            <button
              type="button"
              onClick={handleFbResend}
              disabled={fbSending || fbCooldown > 0}
             
            >
              {fbSending ? 'Sending…' : fbCooldown > 0 ? `Resend in ${fbCooldown}s` : 'Resend'}
            </button>
          </p>
        </form>
      )}
    </div>
  );
}

export default function VerifyMagicPage() {
  return (
            <Suspense fallback={
          <div className="auth-loading" role="status" aria-label="Loading"><span /></div>
        }>
          <VerifyMagicInner />
        </Suspense>
  );
}
