'use client';

import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import { startLinkedIn } from '@/lib/connect';
import { IconLinkedIn } from '@/components/ui/BynIcons';

// "Continue with LinkedIn" on login and signup. Renders nothing while LinkedIn is switched off on the server.
export default function LinkedInButton({ mode, consentGiven = true, onConsentMissing, refCode, next, onError }: {
  mode: 'signup' | 'login';
  // signup: the age + Terms boxes.
  consentGiven?: boolean;
  onConsentMissing?: () => void;
  refCode?: string | null;
  next?: string | null;
  onError: (message: string) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGet<{ enabled: boolean }>('/api/auth/linkedin/config')
      .then(r => { if (alive) setEnabled(r.enabled === true); })
      .catch(() => { /* off or backend down: no button */ });
    // The browser's Back button can restore this page mid-"Opening LinkedIn…".
    const restored = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener('pageshow', restored);
    return () => { alive = false; window.removeEventListener('pageshow', restored); };
  }, []);

  if (!enabled) return null;

  async function go() {
    if (mode === 'signup' && !consentGiven) { onConsentMissing?.(); return; }
    onError('');
    setBusy(true);
    try {
      await startLinkedIn({ mode, ageConfirmed: mode === 'signup', refCode, next });
    } catch (err) {
      onError(err instanceof Error && err.message ? err.message : 'LinkedIn sign-in failed. Please try again.');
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
        width: '100%', maxWidth: 400, minHeight: 44, margin: '0 auto 10px',
        background: '#fff', color: '#0F172A', border: '1px solid #DADCE0', borderRadius: 22,
        fontSize: 14, fontWeight: 600, fontFamily: 'inherit',
        cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1,
      }}
    >
      <IconLinkedIn size={18} style={{ color: '#0A66C2' }} />
      {busy ? 'Opening LinkedIn…' : 'Continue with LinkedIn'}
    </button>
  );
}
