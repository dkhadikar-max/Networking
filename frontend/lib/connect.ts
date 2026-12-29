import { apiPost } from '@/lib/api';

// LinkedIn and GitHub (sign in or connect) and work email. The exchange with LinkedIn and GitHub happens on the
// server (server.js "CONNECTED ACCOUNTS"): the browser goes there and comes back to /login, /signup, /profile,
// /onboarding or onward, with ?linkedin=<code> or ?github=<code> when there is something to say.

export type Provider = 'linkedin' | 'github' | 'work_email';
export type Trip = 'linkedin' | 'github'; // the ones that leave BYN

type Account = { enabled: boolean; connected: boolean; name?: string | null; email?: string | null; picture_url?: string | null; show_domain?: boolean };
export type ConnectedStatus =
  | { enabled: false }
  | { enabled: true; accounts: Record<Provider, Account>; keep_one: boolean; own_work_email: string | null };

type StartOptions = {
  mode: 'login' | 'signup';
  ageConfirmed?: boolean;
  refCode?: string | null;
  next?: string | null;
};

export async function startSignIn(provider: Trip, { mode, ageConfirmed, refCode, next }: StartOptions): Promise<void> {
  const { url } = await apiPost<{ url: string }>(`/api/auth/${provider}/start`, {
    mode,
    age_confirmed: ageConfirmed || undefined,
    ref_code: refCode || undefined,
    next: next || undefined,
  });
  window.location.assign(url);
}

// `next` survives the trip, so onboarding still knows where the member was headed.
export async function startConnect(provider: Trip, from: 'profile' | 'onboarding', next?: string | null): Promise<void> {
  const { url } = await apiPost<{ url: string }>(`/api/auth/${provider}/start`, { mode: 'connect', from, next: next || undefined });
  window.location.assign(url);
}

export const NAMES: Record<Trip, string> = { linkedin: 'LinkedIn', github: 'GitHub' };
const MESSAGES = new Map<string, (name: string) => string>([
  ['cancelled', n => `${n} was cancelled. Nothing was changed.`],
  ['expired', n => `That ${n} attempt expired. Please try again.`],
  ['unavailable', n => `${n} is temporarily unavailable. Please try again later.`],
  ['no_email', n => `${n} didn’t share your email address. Please use another way to sign in.`],
  ['email_unverified', n => `Your email isn’t confirmed on ${n}. Confirm it there, or use another way to sign in.`],
  ['connect_first', n => `Sign in the way you usually do, then connect ${n} from your profile.`],
  ['account', () => 'This account is no longer available.'],
  ['in_use', n => `That ${n} account is already connected to another BYN account.`],
  ['other_account', n => `This BYN account is connected to a different ${n} account. Disconnect that one first.`],
  ['session', n => `You were signed out before ${n} finished. Sign in and try again.`],
  ['too_new', n => `That ${n} account is less than 30 days old. Please use another option.`],
]);

// The message for a result code. Unknown codes get the general one: the value comes from the address bar.
export function connectMessage(provider: Trip, code: string | null): string {
  if (!code) return '';
  return MESSAGES.get(code)?.(NAMES[provider]) ?? `${NAMES[provider]} didn’t work. Please try again.`;
}

// The message on /login and /signup after a trip that didn't sign the person in.
export const signInTripMessage = (params: { get(name: string): string | null }): string =>
  connectMessage('linkedin', params.get('linkedin')) || connectMessage('github', params.get('github'));

// Reads the result of a trip and takes it out of the address, so it is said only once.
export function takeTripResult(): { ok: boolean; message: string } | null {
  const url = new URL(window.location.href);
  for (const provider of ['linkedin', 'github'] as const) {
    const code = url.searchParams.get(provider);
    if (!code) continue;
    url.searchParams.delete(provider);
    window.history.replaceState(window.history.state, '', url);
    return code === 'connected'
      ? { ok: true, message: `${NAMES[provider]} connected` }
      : { ok: false, message: connectMessage(provider, code) };
  }
  return null;
}
