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
// comes from the backend at runtime; without GOOGLE_CLIENT_ID there, the
// button goes away. Google draws the real button late, so a look-alike holds
// its place from the first paint and sits underneath it afterwards.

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

const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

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
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [waiting, setWaiting] = useState(false); // pressed before Google's button was there
  // The GSI callback is registered once; read the latest props through refs.
  const latest = useRef({ consentGiven, refCode, next, mode, onError, onConsentMissing });
  useEffect(() => {
    latest.current = { consentGiven, refCode, next, mode, onError, onConsentMissing };
  });

  useEffect(() => {
    let alive = true;
    loadGsi().catch(() => {}); // at the same time as the id below, not after it
    apiGet<{ clientId: string | null }>('/api/auth/google/config')
      .then(r => { if (alive) setClientId(r.clientId || null); })
      .catch(() => { if (alive) setState('failed'); });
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
        logo_alignment: 'center', width: Math.min(holder.current.offsetWidth || 320, 400),
      });
      setState('ready');
    }).catch(() => { if (!cancelled) setState('failed'); });
    return () => { cancelled = true; };
  }, [clientId, mode, text, router, setUser]);

  if (clientId === null) return null;

  const ready = state === 'ready';
  function early() {
    if (mode === 'signup' && !consentGiven) { onConsentMissing?.(); return; }
    if (state === 'failed') { onError('Google sign-in didn’t load. Refresh the page, or use another way below.'); return; }
    setWaiting(true);
  }

  return (
    <div style={{ position: 'relative', width: '100%' }} aria-busy={busy}>
      <button
        type="button"
        onClick={early}
        aria-hidden={ready}
        tabIndex={ready ? -1 : undefined}
        style={{
          position: 'absolute', top: 0, left: 0, right: 0, margin: '0 auto', width: '100%', maxWidth: 400, height: 40,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
          background: '#fff', color: '#0F172A', border: '1px solid #DADCE0', borderRadius: 20,
          fontSize: 14, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
        }}
      >
        <GoogleMark />
        {waiting && state === 'loading' ? 'Loading Google…' : 'Continue with Google'}
      </button>
      <div ref={holder} style={{ position: 'relative', display: 'flex', justifyContent: 'center', minHeight: 44, opacity: busy ? 0.5 : 1, pointerEvents: ready ? 'auto' : 'none' }} />
      {ready && mode === 'signup' && !consentGiven && (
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
