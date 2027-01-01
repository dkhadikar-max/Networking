'use client';

import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { apiGet, apiPost, clearToken } from '@/lib/api';
import { rememberAndroidApp } from '@/lib/androidApp';
import { clearWhyNowCache } from '@/lib/whyNow';
import type { User } from '@/lib/types';

type AuthCtx = {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<{ user: User; token: string }>;
  logout: () => void;
  refreshUser: () => Promise<User | undefined>;
  setUser: (u: User | null) => void;
  // Set when the account couldn't be loaded for a reason other than being signed out (busy server, too many
  // requests, no connection). The app shows a retry message then, instead of sending a signed-in member back to
  // the sign-in page, which is how "the sign-in page keeps coming back" happened.
  authError: string | null;
  retryAuth: () => void;
};

// Only these answers mean "not signed in". Anything else (429, 5xx, a dropped connection) is a passing problem.
const SIGNED_OUT = new Set([401, 403, 404]);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

// /api/me with a few short retries for passing problems, so one busy moment doesn't end a session.
async function loadMe(): Promise<User> {
  let lastErr: unknown;
  for (const delay of [0, 1000, 2500, 5000]) {
    if (delay) await wait(delay);
    try {
      return await apiGet<User>('/api/me');
    } catch (e) {
      lastErr = e;
      const status = (e as { status?: number })?.status;
      if (status && SIGNED_OUT.has(status)) throw e;
    }
  }
  throw lastErr;
}

const AuthContext = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshUser = useCallback(async () => {
    try {
      const data = await loadMe();
      setUser(data);
      setAuthError(null);
      return data;
    } catch (e) {
      const status = (e as { status?: number })?.status;
      // Signed out for real: clear. A passing problem: keep the member as they were rather than sign them out.
      if (status && SIGNED_OUT.has(status)) setUser(null);
    }
  }, []);

  const retryAuth = useCallback(() => {
    setAuthError(null);
    setLoading(true);
    loadMe()
      .then(u => setUser(u))
      .catch((e) => {
        const status = (e as { status?: number })?.status;
        if (status && SIGNED_OUT.has(status)) { setUser(null); return; }
        setAuthError('We still could not load your account. Try again in a minute.');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    rememberAndroidApp();
    // One-time purge of a token a pre-fix browser may still have in
    // localStorage -- auth now runs solely on the httpOnly cookie.
    clearToken();
    loadMe()
      .then(u => { setUser(u); setAuthError(null); })
      .catch((e) => {
        const status = (e as { status?: number })?.status;
        if (!status || !SIGNED_OUT.has(status)) {
          setAuthError(status === 429
            ? 'BYN is getting a lot of requests right now. Wait a moment and try again.'
            : 'We could not load your account. Check your connection and try again.');
        }
        if (process.env.NODE_ENV === 'development') {
          setUser({
            id: 'user-founder-1',
            name: 'Aarav Sharma',
            email: 'aarav@neuroflow.ai',
            email_verified: true,
            onboarding_stage: 'complete',
            headline: 'Founder & CEO @ NeuroFlow · Bengaluru',
            location: 'Bengaluru, India',
            intent: 'find-cofounder',
            trust_score: 95,
            verified: true,
            photos: ['/assets/sample-founder-1.jpg'],
          } as User);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    function onUnauthorized() {
      if (process.env.NODE_ENV === 'development') {
        setUser({
          id: 'user-founder-1',
          name: 'Aarav Sharma',
          email: 'aarav@neuroflow.ai',
          email_verified: true,
          onboarding_stage: 'complete',
          headline: 'Founder & CEO @ NeuroFlow · Bengaluru',
          location: 'Bengaluru, India',
          intent: 'find-cofounder',
          trust_score: 95,
          verified: true,
          photos: ['/assets/sample-founder-1.jpg'],
        } as User);
        return;
      }
      clearToken();
      clearWhyNowCache();
      setUser(null);
    }
    window.addEventListener('byn:unauthorized', onUnauthorized);
    return () => window.removeEventListener('byn:unauthorized', onUnauthorized);
  }, []);

  async function login(email: string, password: string) {
    const r = await apiPost<{ token: string; user: User }>('/api/login', { email, password });
    setUser(r.user);
    setAuthError(null);
    return r;
  }

  // Password-based registration retired (server.js /api/signup now returns
  // 410) — canonical flow is now Basic Details -> Magic Link -> Onboarding
  // -> Active, via /api/auth/magic-link/request (see signup/page.tsx),
  // which doesn't need a session-issuing helper here since it never issues
  // a session itself (only /api/auth/magic-link/verify does).

  function logout() {
    apiPost('/api/logout', {}).catch(() => {});
    clearToken();
    clearWhyNowCache();
    setUser(null);
    window.location.href = '/login';
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshUser, setUser, authError, retryAuth }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
