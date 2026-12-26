'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { apiPost } from '@/lib/api';
import { safeNext, withNext } from '@/lib/authRedirect';

// Mandatory step after a magic-link signup, before onboarding continues —
// magic link is scoped to signup only; every login after this uses the
// real password set here (OTP remains available as a fallback on that
// login, unchanged). Reached only when the authenticated user's
// password_set is false (see AuthContext-driven redirect on /verify-magic);
// not linked from anywhere else, and /api/auth/set-password itself refuses
// to run again once password_set is true.
function SetPasswordInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get('next');
  const { user, setUser } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) { setError('Password min 8 chars'); return; }
    if (password !== confirm) { setError('Passwords don’t match'); return; }
    setError(''); setLoading(true);
    try {
      await apiPost('/api/auth/set-password', { password });
      if (user) setUser({ ...user, password_set: true });
      if (user?.onboarding_stage === 'complete') router.replace(safeNext(next));
      else router.replace(withNext('/onboarding', next));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to set password');
    } finally { setLoading(false); }
  }

  return (
            <div className="auth-stack">
          <div>
            <h1 className="auth-title">Set a password</h1>
            <p className="auth-intro">
              You signed up with an email link. Set a password now so you can sign in directly next time.
            </p>
          </div>

          {error && (
            <p className="auth-error" role="alert">{error}</p>
          )}

          <form onSubmit={handleSubmit}>
            <div className="auth-field">
              <label htmlFor="set-password-new">New password</label>
              <input
                id="set-password-new"
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                autoComplete="new-password"
                minLength={8}
                required
              />
            </div>
            <div className="auth-field">
              <label htmlFor="set-password-confirm">Confirm password</label>
              <input
                id="set-password-confirm"
                type="password"
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
                    autoComplete="new-password"
                minLength={8}
                required
              />
            </div>
            <button type="submit" disabled={loading} aria-busy={loading} className="auth-submit">Continue</button>
          </form>
        </div>
  );
}

export default function SetPasswordPage() {
  return (
    <Suspense fallback={
      <div className="auth-loading" role="status" aria-label="Loading"><span /></div>
    }>
      <SetPasswordInner />
    </Suspense>
  );
}
