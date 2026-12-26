'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiPost } from '@/lib/api';

function ResetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await apiPost('/api/auth/reset-password', {
        email: email.trim().toLowerCase(),
        code: code.trim(),
        newPassword: password,
      });
      setDone(true);
      setTimeout(() => router.replace('/login'), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired reset code.');
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="auth-stack">
        <div className="auth-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6 9 17l-5-5"/>
          </svg>
        </div>
        <h1 className="auth-title">Password reset</h1>
        <p className="auth-intro">Your password has been updated. Redirecting you to sign in…</p>
      </div>
    );
  }

  return (
    <div className="auth-stack">
      <div>
        <h1 className="auth-title">Reset your password</h1>
        <p className="auth-intro">Enter the 6-digit code from your email and choose a new password.</p>
      </div>

      {error && (
        <p className="auth-error" role="alert">{error}</p>
      )}

      <form onSubmit={handleSubmit}>
        <div className="auth-field">
          <label htmlFor="reset-password-email-address">Email address</label>
          <input
            id="reset-password-email-address"
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            required
            placeholder="you@example.com"
          />
        </div>

        <div className="auth-field">
          <label htmlFor="reset-password-reset-code">Reset code</label>
          <input
            id="reset-password-reset-code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
            required
            autoFocus={!!params.get('email')}
            placeholder="123456"
            className="auth-code"
          />
        </div>

        <div className="auth-field">
          <label htmlFor="reset-password-new-password">New password</label>
          <input
            id="reset-password-new-password"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            required
            minLength={8}
            placeholder="At least 8 characters"
          />
        </div>

        <div className="auth-field">
          <label htmlFor="reset-password-confirm-new-password">Confirm new password</label>
          <input
            id="reset-password-confirm-new-password"
            type="password"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
            required
            placeholder="Repeat your new password"
          />
        </div>

        <button type="submit" disabled={loading} aria-busy={loading} className="auth-submit">Reset password</button>
      </form>

      <p className="auth-switch">
        <Link href="/forgot-password">Request a new code</Link>
        {' · '}
        <Link href="/login">Back to sign in</Link>
      </p>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={
                <div className="auth-loading" role="status" aria-label="Loading"><span /></div>
    }>
      <ResetPasswordForm />
    </Suspense>
  );
}
