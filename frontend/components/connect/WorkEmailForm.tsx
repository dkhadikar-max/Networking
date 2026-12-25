'use client';

import '@/app/onboarding/onboarding.css';
import { useState, type FormEvent } from 'react';
import { apiPost } from '@/lib/api';

// Two steps: the address, then the 6-digit code sent to it. Used in onboarding and on the member's own profile.
export default function WorkEmailForm({ ownEmail, onConnected }: {
  // Their sign-in address, when it counts as a work email: connects without a code.
  ownEmail?: string | null;
  onConnected: () => void;
}) {
  const [email, setEmail] = useState(ownEmail ?? '');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  }

  const sendCode = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await apiPost<{ connected?: boolean }>('/api/work-email/start', { email });
      if (r.connected) return onConnected();
      setSentTo(email.trim()); setCode('');
    });
  };
  const confirm = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { await apiPost('/api/work-email/confirm', { code }); onConnected(); });
  };

  return (
    <form onSubmit={sentTo ? confirm : sendCode} noValidate>
      {sentTo ? (
        <>
          <label className="ob-label" htmlFor="work-code">6-digit code</label>
          <p className="ob-help">Sent to {sentTo}. It works for 10 minutes. Check your spam folder too.</p>
          <input id="work-code" className="ob-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
            onChange={e => setCode(e.target.value.replace(/\D/g, ''))} aria-describedby={error ? 'work-error' : undefined} />
        </>
      ) : (
        <>
          <label className="ob-label" htmlFor="work-email">Company or university email</label>
          <p className="ob-help">Personal addresses like Gmail or Outlook don’t count.</p>
          <input id="work-email" className="ob-input" type="email" autoComplete="email" placeholder="name@company.com" value={email}
            onChange={e => setEmail(e.target.value)} aria-describedby={error ? 'work-error' : undefined} />
        </>
      )}
      {error && <div id="work-error" className="ob-error" role="alert" style={{ margin: '10px 0 0' }}>{error}</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12 }}>
        <button type="submit" className="ob-btn ob-btn-secondary ob-btn-sm" disabled={busy || (sentTo ? code.length !== 6 : !email.trim())}>
          {busy ? 'Working…' : sentTo ? 'Confirm' : 'Continue'}
        </button>
        {sentTo && <button type="button" className="ob-link" disabled={busy} onClick={() => { setSentTo(''); setError(''); }}>Change address or resend</button>}
      </div>
    </form>
  );
}
