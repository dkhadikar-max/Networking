// Google and LinkedIn. Google uses the phone's own account chooser; LinkedIn opens in the phone's browser and comes back.
// Each answers with what the server said, or null when the person closed it, or throws something with a `message`
// to show. `noAccount` on the error means: there is no account yet, so they need to join.
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from './google';
import api, { messageOf } from './api';

const problem = (message, more) => Object.assign(new Error(message), { words: message }, more);
export const wordsOf = e => e?.words ?? messageOf(e);

export async function withGoogle({ joining }) {
  const { data: { clientId } } = await api.get('/api/auth/google/config');
  if (!clientId) throw problem('Google sign-in isn’t available right now. Please use another way.');
  let credential;
  try {
    GoogleSignin.configure({ webClientId: clientId });
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    await GoogleSignin.signOut().catch(() => {}); // so the person always gets to choose which account
    const answer = await GoogleSignin.signIn();
    if (!isSuccessResponse(answer)) return null;
    credential = answer.data.idToken;
  } catch (e) {
    if (isErrorWithCode(e) && [statusCodes.SIGN_IN_CANCELLED, statusCodes.IN_PROGRESS].includes(e.code)) return null;
    if (isErrorWithCode(e) && e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw problem('This phone needs Google Play services for that. Please use another way.');
    console.warn('[google]', e?.code);
    throw problem('Google sign-in didn’t work. Please try again, or use another way.');
  }
  if (!credential) throw problem('Google sign-in didn’t work. Please try again, or use another way.');
  try {
    return (await api.post('/api/auth/google', { credential, age_confirmed: !!joining })).data;
  } catch (e) {
    if (e.response?.data?.code === 'AGE_REQUIRED') throw problem('There’s no account for that Google address yet. Join below, it’s free.', { noAccount: true });
    throw e;
  }
}

// The website's words for the same problems (frontend/lib/connect.ts).
const LINKEDIN = {
  expired: 'That LinkedIn attempt expired. Please try again.',
  unavailable: 'LinkedIn is temporarily unavailable. Please try again later.',
  no_email: 'LinkedIn didn’t share your email address. Please use another way to sign in.',
  email_unverified: 'Your email isn’t confirmed on LinkedIn. Confirm it there, or use another way to sign in.',
  connect_first: 'Sign in the way you usually do, then connect LinkedIn from your profile.',
  account: 'This account is no longer available.',
  in_use: 'That LinkedIn account is already connected to another BYN account.',
  other_account: 'This BYN account is connected to a different LinkedIn account. Disconnect that one first.',
  session: 'You were signed out before LinkedIn finished. Sign in and try again.',
  no_account: 'There’s no account for that LinkedIn yet. Join below, it’s free.',
};
const linkedinProblem = code => problem(LINKEDIN[code] ?? 'LinkedIn didn’t work. Please try again.', { noAccount: code === 'no_account' });

// mode: login, signup or connect.
export async function withLinkedIn(mode) {
  const secret = Array.from(await Crypto.getRandomBytesAsync(32), b => b.toString(16).padStart(2, '0')).join('');
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, secret, { encoding: Crypto.CryptoEncoding.BASE64 });
  const challenge = hash.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const { data } = await api.post('/api/auth/linkedin/start', { mode, challenge, age_confirmed: mode === 'signup' || undefined });
  const back = await WebBrowser.openAuthSessionAsync(data.url, 'byn://signed-in');
  if (back.type !== 'success') return null;
  const answer = new URLSearchParams(back.url.split('?')[1]?.split('#')[0]);
  if (answer.get('problem') === 'cancelled') return null;
  if (!answer.get('code')) throw linkedinProblem(answer.get('problem'));
  try {
    return (await api.post('/api/auth/linkedin/finish', { code: answer.get('code'), secret })).data;
  } catch (e) {
    if (e.response?.data?.problem) throw linkedinProblem(e.response.data.problem);
    throw e;
  }
}

export const linkedInOn = () => api.get('/api/auth/linkedin/config').then(r => r.data.enabled === true, () => true);
