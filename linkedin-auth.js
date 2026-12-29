// Sign In with LinkedIn using OpenID Connect: the protocol half (no database, no Express).
// server.js "LINKEDIN" holds the routes and account rules.
//
// Server-side authorization-code flow. The browser only ever carries a one-time code; the client secret,
// the access token and the ID token stay on this server, and none of them is stored or logged.
// Addresses and claims are the ones in LinkedIn's documentation and discovery document
// (https://www.linkedin.com/oauth/.well-known/openid-configuration).

import crypto from 'crypto';
import jwt from 'jsonwebtoken';

const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL     = 'https://www.linkedin.com/oauth/v2/accessToken';
const USERINFO_URL  = 'https://api.linkedin.com/v2/userinfo';
const JWKS_URL      = 'https://www.linkedin.com/oauth/openid/jwks';
// LinkedIn's discovery document names the second one (seen 2026-12-29); tokens used to carry the first.
const ISSUERS       = ['https://www.linkedin.com', 'https://www.linkedin.com/oauth'];
const TIMEOUT_MS    = 10_000;

// The member can come back to a stale tab; LinkedIn's own codes expire on their side as well.
export const FLOW_TTL_S = 10 * 60;

// ── The flow cookie: ties the callback to the browser that started it ──
// Signed with a key derived from JWT_SECRET, so a flow token can never be accepted as a session token
// (or the reverse).
// `purpose` separates providers too: a LinkedIn trip can't be finished at GitHub's callback.
const flowKey = (secret, purpose) => crypto.createHmac('sha256', String(secret)).update(`byn-${purpose}-flow`).digest();

export function createFlow(secret, data, purpose = 'linkedin') {
  const state = crypto.randomBytes(32).toString('base64url');
  return { state, cookie: jwt.sign({ ...data, state }, flowKey(secret, purpose), { algorithm: 'HS256', expiresIn: FLOW_TTL_S }) };
}

// The flow this browser started, or null unless `state` is exactly the one it was given.
export function readFlow(secret, cookie, state, purpose = 'linkedin') {
  if (typeof cookie !== 'string' || typeof state !== 'string' || !state) return null;
  let flow;
  try { flow = jwt.verify(cookie, flowKey(secret, purpose), { algorithms: ['HS256'] }); } catch { return null; }
  const a = Buffer.from(String(flow.state)), b = Buffer.from(state);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? flow : null;
}

export function authorizeUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state, scope: 'openid profile email' });
  return `${AUTHORIZE_URL}?${q}`;
}

// ── Signing keys ──
let jwks = { keys: new Map(), expiresAt: 0, fetchedAt: 0 };
async function signingKey(kid) {
  const now = Date.now();
  // An unknown key id can mean a rotation, but refetch at most once a minute for it.
  if (now >= jwks.expiresAt || (!jwks.keys.has(kid) && now - jwks.fetchedAt > 60_000)) {
    const r = await fetch(JWKS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new Error(`keys request failed: ${r.status}`);
    const keys = new Map();
    for (const k of (await r.json())?.keys || []) {
      if (k?.kid && k.kty === 'RSA') keys.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }));
    }
    jwks = { keys, fetchedAt: now, expiresAt: now + 60 * 60 * 1000 };
  }
  return jwks.keys.get(kid) || null;
}

async function verifyIdToken(idToken, clientId) {
  const decoded = typeof idToken === 'string' ? jwt.decode(idToken, { complete: true }) : null;
  if (decoded?.header?.alg !== 'RS256' || !decoded.header.kid) return null;
  const key = await signingKey(decoded.header.kid);
  if (!key) return null;
  try { return jwt.verify(idToken, key, { algorithms: ['RS256'], audience: clientId, issuer: ISSUERS }); }
  catch (e) { console.warn(`[linkedin] ID token refused: ${e.message}`); return null; } // the reason only, never the token
}

const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const httpsUrl = v => { try { return new URL(v).protocol === 'https:' ? String(v).slice(0, 2000) : null; } catch { return null; } };

// Exchanges the one-time code for the member's LinkedIn identity.
// Returns { sub, name, email, emailVerified, picture }, or null when LinkedIn or the token says no.
// Throws only when LinkedIn can't be reached or answers with a server error (an outage, not a refusal).
export async function fetchIdentity({ code, clientId, clientSecret, redirectUri }) {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (r.status >= 500) throw new Error(`token request failed: ${r.status}`);
  const token = await r.json().catch(() => null);
  if (!r.ok || !token?.access_token) {
    // The short error name only (e.g. invalid_client = wrong secret); never the code or a token.
    console.warn(`[linkedin] token request refused: ${r.status} ${String(token?.error || '').replace(/[^a-z_]/gi, '').slice(0, 40)}`);
    return null;
  }
  const claims = await verifyIdToken(token.id_token, clientId);
  if (!claims?.sub) return null;

  const u = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!u.ok) throw new Error(`userinfo request failed: ${u.status}`);
  const info = await u.json();
  if (info?.sub !== claims.sub) return null; // the details must be about the person the token names

  return {
    sub: String(claims.sub),
    name: text(info.name, 200) || text([info.given_name, info.family_name].filter(Boolean).join(' '), 200),
    email: text(info.email, 320)?.toLowerCase() || null,
    // LinkedIn documents a boolean; the string form is accepted too. Anything else counts as unverified.
    emailVerified: info.email_verified === true || info.email_verified === 'true',
    picture: httpsUrl(info.picture),
  };
}
