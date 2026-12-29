'use client';

import { useState } from 'react';
import Link from 'next/link';
import { apiPost } from '@/lib/api';

type Step = 'request' | 'sent';

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<Step>('request');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleRequest(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiPost('/api/auth/forgot-password', { email: email.trim().toLowerCase() });
      setStep('sent');
    } catch (err) {
      // Never reveal whether email exists: "can't send email" is the same for every address.
      setError((err as { code?: string })?.code === 'EMAIL_SERVICE_DOWN'
        ? 'We can’t send email right now. If you joined with Google or LinkedIn, go back and use that button.'
        : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  if (step === 'sent') {
    return (
      <div className="auth-stack">
        <div className="auth-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h8"/>
            <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>
            <path d="M16 19h6M19 16v6"/>
          </svg>
        </div>
        <div>
          <h1 className="auth-title">Check your email</h1>
          <p className="auth-intro">
            If <span>{email}</span> is registered, you&apos;ll receive a 6-digit reset code shortly. It expires in 10 minutes.
          </p>
        </div>
        <Link
          href={`/reset-password?email=${encodeURIComponent(email)}`}
          className="auth-submit"
        >
          Enter reset code
        </Link>
        <p className="auth-switch">
          Didn&apos;t receive it? Check spam or{' '}
          <button onClick={() => setStep('request')}>
            try again
          </button>
        </p>
      </div>
    );
  }

  return (
    <div className="auth-stack">
      <div>
        <h1 className="auth-title">Forgot password?</h1>
        <p className="auth-intro">Enter your email and we&apos;ll send you a reset code.</p>
      </div>

      {error && (
        <p className="auth-error" role="alert">{error}</p>
      )}

      <form onSubmit={handleRequest}>
        <div className="auth-field">
          <label htmlFor="forgot-password-email-address">Email address</label>
          <input
            id="forgot-password-email-address"
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            required
            autoFocus
            placeholder="you@example.com"
          />
        </div>
        <button type="submit" disabled={loading} aria-busy={loading} className="auth-submit">Send reset code</button>
      </form>

      <p className="auth-switch">
        <Link href="/login">Back to sign in</Link>
      </p>
    </div>
  );
}
