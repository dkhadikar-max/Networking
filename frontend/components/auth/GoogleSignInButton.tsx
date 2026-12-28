'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { safeNext, withNext } from '@/lib/authRedirect';
import { track } from '@/lib/analytics';
import type { User } from '@/lib/types';

// "Sign in with Google" via Google Identity Services. Google returns a signed
// ID token to the browser; POST /api/auth/google verifies it server-side and
// signs in (or creates) the account for that verified email. The client id
// comes from the backend at runtime, so the button simply doesn't render
// until GOOGLE_CLIENT_ID is configured there.

type GoogleCredentialResponse = { credential?: string };
type GoogleIdApi = {
  initialize: (opts: { client_id: string; callback: (r: GoogleCredentialResponse) => void; ux_mode?: 'popup'; auto_select?: boolean; cancel_on_tap_outside?: boolean }) => void;
  renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
};
declare global {
  interface Window { google?: { accounts?: { id?: GoogleIdApi } } }
}

const GSI_SRC = 'https://accounts.google.com/gsi/client';
let gsiLoading: Promise<void> | null = null;
function loadGsi(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gsiLoading) {
    gsiLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = GSI_SRC; s.async = true; s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => { gsiLoading = null; reject(new Error('Google sign-in failed to load')); };
      document.head.appendChild(s);
    });
  }
  return gsiLoading;
}

function errorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code;
  switch (code) {
    case 'AGE_REQUIRED': return 'Please confirm you are 18 or older and accept the Terms first.';
    case 'GOOGLE_EMAIL_UNVERIFIED': return 'Your Google account email is not verified.';
    case 'SERVICE_UNAVAILABLE':
    case 'GOOGLE_NOT_CONFIGURED': return 'Google sign-in is temporarily unavailable. Please use email instead.';
    default: return err instanceof Error && err.message ? err.message : 'Google sign-in failed. Please try again.';
  }
}

export default function GoogleSignInButton({
  mode, consentGiven = true, onConsentMissing, refCode, next, onError, text, withDivider = false,
}: {
  mode: 'signup' | 'login';
  // signup: the age + Terms boxes. The button only works once both are ticked.
  consentGiven?: boolean;
  onConsentMissing?: () => void;
  refCode?: string | null;
  next?: string | null;
  onError: (message: string) => void;
  text?: 'signup_with' | 'signin_with' | 'continue_with';
  // An "or" line under the button, shown only when the button itself is.
  withDivider?: boolean;
}) {
  const router = useRouter();
  const { setUser } = useAuth();
  const holder = useRef<HTMLDivElement | null>(null);
  const [clientId, setClientId] = useState<string | null | undefined>(undefined); // undefined: still asking
  const [busy, setBusy] = useState(false);
  // The GSI callback is registered once; read the latest props through refs.
  const latest = useRef({ consentGiven, refCode, next, mode, onError, onConsentMissing });
  useEffect(() => {
    latest.current = { consentGiven, refCode, next, mode, onError, onConsentMissing };
  });

  useEffect(() => {
    let alive = true;
    apiGet<{ clientId: string | null }>('/api/auth/google/config')
      .then(r => { if (alive) setClientId(r.clientId || null); })
      .catch(() => { if (alive) setClientId(null); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!clientId || !holder.current) return;
    let cancelled = false;
    loadGsi().then(() => {
      const gid = window.google?.accounts?.id;
      if (cancelled || !gid || !holder.current) return;
      gid.initialize({
        client_id: clientId,
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
        callback: async (resp) => {
          const p = latest.current;
          if (!resp.credential) { p.onError('Google sign-in was cancelled.'); return; }
          setBusy(true);
          try {
            const r = await apiPost<{ user: User; is_new?: boolean }>('/api/auth/google', {
              credential: resp.credential,
              age_confirmed: p.mode === 'signup' ? p.consentGiven : false,
              ref_code: p.refCode || undefined,
            });
            setUser(r.user);
            track(r.is_new ? 'sign_up' : 'login', { method: 'google' });
            if (r.user.onboarding_stage === 'complete') router.replace(safeNext(p.next ?? null));
            else router.replace(withNext('/onboarding', p.next ?? null));
          } catch (err) {
            const code = (err as { code?: string })?.code;
            if (code === 'AGE_REQUIRED' && p.mode === 'login') {
              // No account yet: send them to signup, where the consent boxes are.
              router.replace(withNext('/signup?google=1', p.next ?? null));
              return;
            }
            p.onError(errorMessage(err));
          } finally { setBusy(false); }
        },
      });
      holder.current.innerHTML = '';
      gid.renderButton(holder.current, {
        type: 'standard', theme: 'outline', size: 'large', shape: 'pill',
        text: text || (mode === 'signup' ? 'signup_with' : 'signin_with'),
        logo_alignment: 'left', width: Math.min(holder.current.offsetWidth || 320, 400),
      });
    }).catch(() => { /* script blocked or offline: leave email options */ });
    return () => { cancelled = true; };
  }, [clientId, mode, text, router, setUser]);

  // Holds the button's place, so nothing below it jumps under a finger when it appears.
  if (clientId === undefined) return <div aria-hidden="true" style={{ height: 44 }} />;
  if (!clientId) return null;

  return (
    <div style={{ position: 'relative', width: '100%' }} aria-busy={busy}>
      <div ref={holder} style={{ display: 'flex', justifyContent: 'center', minHeight: 44, opacity: busy ? 0.5 : 1 }} />
      {mode === 'signup' && !consentGiven && (
        // Google's button lives in an iframe we can't intercept, so until the
        // consent boxes are ticked a transparent overlay catches the click.
        <button
          type="button"
          aria-label="Sign up with Google (confirm age and accept Terms first)"
          onClick={() => onConsentMissing?.()}
          style={{ position: 'absolute', inset: 0, background: 'transparent', border: 0, cursor: 'pointer' }}
        />
      )}
      {withDivider && (
        <div aria-hidden="true" style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '18px 0', color: '#94A3B8', fontSize: 12, fontWeight: 600, letterSpacing: '0.7px', textTransform: 'uppercase' }}>
          <span style={{ flex: 1, height: 1, background: '#E2E8F0' }} />or<span style={{ flex: 1, height: 1, background: '#E2E8F0' }} />
        </div>
      )}
    </div>
  );
}
