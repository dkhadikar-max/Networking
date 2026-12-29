// Signing in with GitHub or connecting it: the protocol half (no database, no Express). server.js "CONNECTED ACCOUNTS"
// holds the routes and rules. GitHub's web application flow for OAuth apps, with PKCE:
// https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
//
// Connecting asks for no scope, so GitHub shares only what is public on the profile. Signing in also asks for
// `user:email`, to learn the account's main address and whether GitHub has confirmed it. Never any code.
// The access token is used once, to read these, and is never stored or logged.

import crypto from 'crypto';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL     = 'https://github.com/login/oauth/access_token';
const USER_URL      = 'https://api.github.com/user';
const EMAILS_URL    = 'https://api.github.com/user/emails';
const TIMEOUT_MS    = 10_000;

export function githubAuthorizeUrl({ clientId, redirectUri, state, verifier, withEmail = false }) {
  const q = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    prompt: 'select_account', ...(withEmail ? { scope: 'user:email' } : {}),
  });
  return `${AUTHORIZE_URL}?${q}`;
}

// Exchanges the one-time code for the member's GitHub identity: { sub, name, fullName, email, emailVerified,
// picture, createdAt }. The email is null unless `withEmail`, or if the person didn't allow it, and
// createdAt is a timestamp in milliseconds (NaN if GitHub gave none). Null when GitHub says no; throws only when
// GitHub can't be reached or answers with a server error.
export async function fetchGithubIdentity({ code, clientId, clientSecret, redirectUri, verifier, withEmail = false }) {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri, code_verifier: verifier }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (r.status >= 500) throw new Error(`token request failed: ${r.status}`);
  const token = await r.json().catch(() => null);
  // GitHub reports a refused code with status 200 and an `error` name.
  if (!r.ok || !token?.access_token) {
    console.warn(`[github] token request refused: ${r.status} ${String(token?.error || '').replace(/[^a-z_]/gi, '').slice(0, 40)}`);
    return null;
  }
  const get = url => fetch(url, {
    // GitHub refuses API requests without a User-Agent.
    headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'oauth-client' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const u = await get(USER_URL);
  if (!u.ok) throw new Error(`user request failed: ${u.status}`);
  const info = await u.json();
  if (!Number.isSafeInteger(info?.id) || info.type !== 'User') return null;
  let picture = null;
  try { if (new URL(info.avatar_url).protocol === 'https:') picture = String(info.avatar_url).slice(0, 2000); } catch { /* no photo */ }
  let main = null;
  if (withEmail) {
    const e = await get(EMAILS_URL);
    if (e.status >= 500) throw new Error(`emails request failed: ${e.status}`);
    // 403 or 404: the person took the email permission away on GitHub's page.
    const list = e.ok ? await e.json() : [];
    main = (Array.isArray(list) && list.find(x => x?.primary === true && typeof x.email === 'string')) || null;
  }
  // The numeric id is permanent; a username can be changed and then taken by someone else.
  return { sub: String(info.id), name: String(info.login || '').slice(0, 100) || null, fullName: String(info.name || '').trim().slice(0, 200) || null,
    email: main ? main.email.trim().toLowerCase().slice(0, 320) : null, emailVerified: main?.verified === true, picture, createdAt: Date.parse(info.created_at) };
}
