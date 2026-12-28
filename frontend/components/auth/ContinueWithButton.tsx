'use client';

import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import { NAMES, startSignIn, type Trip } from '@/lib/connect';
import { IconGitHub, IconLinkedIn } from '@/components/ui/BynIcons';

// "Continue with LinkedIn" or "Continue with GitHub" on login and signup. Renders nothing while that one is
// switched off on the server.
export default function ContinueWithButton({ provider, mode, consentGiven = true, onConsentMissing, refCode, next, onError }: {
  provider: Trip;
  mode: 'signup' | 'login';
  // signup: the age + Terms boxes.
  consentGiven?: boolean;
  onConsentMissing?: () => void;
  refCode?: string | null;
  next?: string | null;
  onError: (message: string) => void;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null); // null: still asking
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGet<{ enabled: boolean }>(`/api/auth/${provider}/config`)
      .then(r => { if (alive) setEnabled(r.enabled === true); })
      .catch(() => { if (alive) setEnabled(false); });
    // The browser's Back button can restore this page mid-"Opening…".
    const restored = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener('pageshow', restored);
    return () => { alive = false; window.removeEventListener('pageshow', restored); };
  }, [provider]);

  // Holds the button's place, so nothing below it jumps under a finger when it appears.
  if (enabled === null) return <div aria-hidden="true" style={{ height: 44, marginTop: 10 }} />;
  if (!enabled) return null;

  async function go() {
    if (mode === 'signup' && !consentGiven) { onConsentMissing?.(); return; }
    onError('');
    setBusy(true);
    try {
      await startSignIn(provider, { mode, ageConfirmed: mode === 'signup', refCode, next });
    } catch (err) {
      onError(err instanceof Error && err.message ? err.message : `${NAMES[provider]} sign-in failed. Please try again.`);
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={go}
      disabled={busy}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
        width: '100%', maxWidth: 400, minHeight: 44, margin: '10px auto 0',
        background: '#fff', color: '#0F172A', border: '1px solid #DADCE0', borderRadius: 22,
        fontSize: 14, fontWeight: 600, fontFamily: 'inherit',
        cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1,
      }}
    >
      {provider === 'linkedin' ? <IconLinkedIn size={18} style={{ color: '#0A66C2' }} /> : <IconGitHub size={18} />}
      {busy ? `Opening ${NAMES[provider]}…` : `Continue with ${NAMES[provider]}`}
    </button>
  );
}
