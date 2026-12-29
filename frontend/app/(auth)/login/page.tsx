'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import GoogleSignInButton from '@/components/auth/GoogleSignInButton';
import ContinueWithButton from '@/components/auth/ContinueWithButton';
import { signInTripMessage } from '@/lib/connect';
import { safeNext, withNext } from '@/lib/authRedirect';

function LoginInner() {
  const { login } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get('next');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailOpen, setEmailOpen] = useState(false); // email comes second, as on the signup page
  // ?linkedin=<code> or ?github=<code>: that service sent them back here without signing them in.
  const [error, setError] = useState(() => signInTripMessage(searchParams));
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      const { user } = await login(email, password);
      track('login', { method: 'password' });
      if (!user.email_verified) {
        apiPost('/api/auth/send-otp', {}).catch(() => {});
        router.replace(withNext('/verify?email=' + encodeURIComponent(email), next));
        return;
      }
      if (user.onboarding_stage !== 'complete') { router.replace(withNext('/onboarding', next)); return; }
      router.replace(safeNext(next));
    } catch (err) {
      // Someone who joined with a button never chose a password. Said to everyone, so it gives nothing away.
      setError((err as { status?: number })?.status === 401
        ? 'Wrong email or password. If you joined with Google or LinkedIn, use that button above instead.'
        : err instanceof Error ? err.message : 'Login failed');
    } finally { setLoading(false); }
  }

  return (
    <>
      <h1 className="auth-title">{searchParams.get('deleted') === '1' ? 'Account deleted' : 'Welcome back'}</h1>
      {searchParams.get('deleted') === '1'
        ? <p className="auth-intro" role="status">Your account has been deleted and you are signed out.</p>
        : <p className="auth-intro">Log in to pick up where you left off.</p>}

      {/* First, because they work without us sending an email. Each hides itself while switched off. */}
      <div className="auth-social">
        <GoogleSignInButton mode="login" next={next} onError={setError} text="continue_with" />
        <ContinueWithButton provider="linkedin" mode="login" next={next} onError={setError} />
        <ContinueWithButton provider="github" mode="login" next={next} onError={setError} />
      </div>
      {error && <p className="auth-error" role="alert">{error}</p>}

      {!emailOpen && (
        <button type="button" className="auth-submit auth-quiet" onClick={() => setEmailOpen(true)}>Use email instead</button>
      )}
      {emailOpen && <form onSubmit={handleSubmit} noValidate>
        <div className="auth-field">
          <label htmlFor="email">Email</label>
          <input type="email" id="email" name="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required />
        </div>
        <div className="auth-field">
          <label htmlFor="login-pw">Password</label>
          <input type="password" id="login-pw" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
        </div>
        <Link href={withNext('/forgot-password', next)} className="auth-forgot">Forgot password?</Link>
        <button type="submit" disabled={loading} className="auth-submit">{loading ? 'Logging in…' : 'Log in'}</button>
      </form>}

      <p className="auth-switch">New here? <Link href={withNext('/signup', next)}>Join free</Link></p>
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="auth-loading" role="status" aria-label="Loading"><span /></div>}>
      <LoginInner />
    </Suspense>
  );
}
