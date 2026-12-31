// Test: LinkedIn sign-in, connecting LinkedIn / GitHub / a work email, and the joining rule (server.js "CONNECTED ACCOUNTS", migrations/030_connected_accounts.sql).
//
// Invariants enforced here:
//   * Only the browser that started a trip to LinkedIn can finish it, once, and only as the same member.
//   * An email from LinkedIn opens or creates an account only when LinkedIn says it is confirmed; creating one
//     needs the 18+ confirmation; administrators must connect from their profile first.
//   * One LinkedIn account belongs to at most one BYN account, also when two members race for it.
//   * Other members see only whether LinkedIn is connected. Export has the data; every deletion path removes it.
//   * GitHub signs people in under the same rules as LinkedIn. Its account must be 30 days old when connected; a work email needs the code sent to it, with few tries and few emails.
//   * With the rule on, nobody joins without connecting one, by any route, and joined members keep one.
//     Members who joined before are untouched.
//   * Switched off, or before migration 030, everything else works and accounts can still be deleted.
//
// How it runs (nothing can touch production or LinkedIn): the REAL server.js against a PostgREST-compatible
// translator over a REAL PostgreSQL (embedded-postgres); empty cwd (no .env), whitelisted env, no real email;
// requests to LinkedIn and GitHub go to a stand-in here and any other outside address is refused.
// Requires (test-only): npm install --no-save embedded-postgres pg
// Standalone script (repo convention); exit code 1 if any check failed.

import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { makeTranslator } from './postgrest-test-translator.mjs';

let EmbeddedPostgres, pg;
try { EmbeddedPostgres = (await import('embedded-postgres')).default; pg = (await import('pg')).default; }
catch { console.error('This test needs: npm install --no-save embedded-postgres pg'); process.exit(2); }

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = process.env.SERVER_JS ? path.resolve(process.env.SERVER_JS) : path.join(here, 'server.js');
const JWT_SECRET = 'test-only-jwt-secret', CLIENT_ID = 'test-client', CLIENT_SECRET = 'test-client-secret', SITE = 'https://byn.test';
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(typeof detail === 'string' ? detail : JSON.stringify(detail) ?? '').slice(0, 500)}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); s.on('error', reject); });
async function waitFor(fn, ms = 8000, step = 100) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(step); } }

const DDL = `
CREATE TABLE users (
  id text PRIMARY KEY, email text UNIQUE, password text, name text NOT NULL DEFAULT '', bio text DEFAULT '', headline text DEFAULT '', profession text, photos text[] DEFAULT '{}', instagram text DEFAULT '', linkedin text DEFAULT '',
  website text DEFAULT '', location text DEFAULT '', lat numeric, lng numeric, remote boolean DEFAULT false, skills text[] DEFAULT '{}', interests text[] DEFAULT '{}',
  currently_exploring text DEFAULT '', working_on text DEFAULT '', interested_in text DEFAULT '', intent text, role text DEFAULT 'user',
  premium boolean DEFAULT false, premium_expires_at timestamptz, trust_score int DEFAULT 10, profile_score int DEFAULT 30, referred_by text,
  is_profile_complete boolean DEFAULT false, verification jsonb DEFAULT '{"status":"none","confidence":0}', banned boolean DEFAULT false, deleted_at timestamptz, deletion_scheduled_at timestamptz,
  consent_given_at timestamptz, consent_version text, do_not_sell boolean DEFAULT false, failed_login_attempts int DEFAULT 0, lockout_until timestamptz,
  email_verified boolean DEFAULT true, onboarding_stage text, password_set boolean DEFAULT true, password_changed_at timestamptz, push_token text, onboarding_completed_at timestamptz,
  last_active timestamptz DEFAULT now(), created_at timestamptz DEFAULT now());
CREATE TABLE connections (id text PRIMARY KEY, user1 text NOT NULL, user2 text NOT NULL, created_at timestamptz DEFAULT now(), expires_at timestamptz, active boolean DEFAULT false, status text);
CREATE TABLE blocks (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE user_acquisition (user_id text PRIMARY KEY, source text, referral text, created_at timestamptz DEFAULT now());
CREATE TABLE user_reviews (id text PRIMARY KEY, reviewer_id text NOT NULL, reviewed_id text NOT NULL, rating int, tags jsonb DEFAULT '[]', created_at timestamptz DEFAULT now());
CREATE TABLE works (id text PRIMARY KEY, user_id text NOT NULL, title text, description text, url text, created_at timestamptz DEFAULT now());
CREATE TABLE messages (id text PRIMARY KEY, connection_id text NOT NULL, sender_id text NOT NULL, text text NOT NULL, image text, created_at timestamptz DEFAULT now());
CREATE TABLE audit_logs (id bigserial PRIMARY KEY, admin_id text NOT NULL, action text NOT NULL, target_id text, created_at timestamptz DEFAULT now());
`;

// ---- stand-in LinkedIn: hands out one-time codes for the identities the test makes up ----
const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const codes = new Map(), usedCodes = [];
let linkedinDown = false;
const linkedin = http.createServer((req, res) => {
  let raw = ''; req.on('data', c => { raw += c; }); req.on('end', () => {
    const send = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (linkedinDown) return send(503, {});
    if (req.url === '/gh/token') {
      const b = new URLSearchParams(raw), code = b.get('code'), who = codes.get(code); codes.delete(code);
      const challenge = crypto.createHash('sha256').update(b.get('code_verifier') || '').digest('base64url');
      if (!who || b.get('client_secret') !== 'gh-secret' || b.get('redirect_uri') !== `${SITE}/api/auth/github/callback` || challenge !== who.challenge) return send(200, { error: 'bad_verification_code' });
      return send(200, { access_token: Buffer.from(JSON.stringify(who)).toString('base64url') });
    }
    if (req.url === '/gh/emails') {
      const who = JSON.parse(Buffer.from(req.headers.authorization.slice(7), 'base64url'));
      return who.emails ? send(200, who.emails) : send(404, {});
    }
    if (req.url === '/keys') return send(200, { keys: [{ ...key.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] });
    if (req.url === '/token') {
      const b = new URLSearchParams(raw), code = b.get('code'), who = codes.get(code); codes.delete(code); usedCodes.push(code);
      if (!who || b.get('client_secret') !== CLIENT_SECRET || b.get('redirect_uri') !== `${SITE}/api/auth/linkedin/callback`) return send(400, { error: 'invalid_request' });
      return send(200, { access_token: Buffer.from(JSON.stringify(who)).toString('base64url'), id_token: jwt.sign({ sub: who.sub, iss: 'https://www.linkedin.com', aud: CLIENT_ID }, key.privateKey, { algorithm: 'RS256', keyid: 'k1', expiresIn: 600 }) });
    }
    send(200, JSON.parse(Buffer.from(req.headers.authorization.slice(7), 'base64url')));
  });
});
const codeFor = who => { const c = crypto.randomUUID(); codes.set(c, who); return c; };
const person = (n, extra = {}) => ({ sub: `li-${n}`, name: `${n} Rao`, email: `${n.toLowerCase()}@example.test`, email_verified: true, picture: 'https://media.licdn.com/p.jpg', ...extra });
const dev = (id, days = 400, extra = {}) => ({ id, login: `dev${id}`, type: 'User', avatar_url: 'https://avatars.githubusercontent.com/u/1', email: 'gh-private@example.test', created_at: new Date(Date.now() - days * 864e5).toISOString(), ...extra });
const signedIn = id => ({ byn_token: jwt.sign({ id, email: 'x@example.test', name: 'T' }, JWT_SECRET, { expiresIn: '1h' }) });

const children = [], outs = [];
async function startServer(translatorPort, linkedinPort, extraEnv) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-li-')); // empty: no .env to load
  const stub = path.join(cwd, 'stub.cjs');
  fs.writeFileSync(stub, `const Module = require('module'); const orig = Module._load;
Module._load = function (request) {
  if (request === 'resend') return { Resend: class { constructor() { this.emails = { send: async m => { require('fs').appendFileSync(${JSON.stringify(path.join(cwd, 'mail'))}, JSON.stringify(m) + '\\n'); return process.env.MAIL_FAILS && /broken/.test(m.to) ? { data: null, error: { message: 'suppressed' } } : { data: { id: 'stub' }, error: null }; } }; } } };
  return orig.apply(this, arguments); };
const real = globalThis.fetch, to = { 'https://www.linkedin.com/oauth/v2/accessToken': '/token', 'https://api.linkedin.com/v2/userinfo': '/me', 'https://www.linkedin.com/oauth/openid/jwks': '/keys', 'https://github.com/login/oauth/access_token': '/gh/token', 'https://api.github.com/user': '/me', 'https://api.github.com/user/emails': '/gh/emails' };
globalThis.fetch = (u, o) => { const s = String(u && u.url || u); if (to[s]) return real('http://127.0.0.1:${linkedinPort}' + to[s], o);
  if (new URL(s).hostname !== '127.0.0.1') throw new Error('test netguard: blocked ' + s); return real(u, o); };`);
  const port = await freePort();
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${translatorPort}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', ADMIN_EMAILS: 'boss@example.test', BASE_URL: SITE, PORT: String(port), ...extraEnv };
  const s = { out: '', exited: null, mail: () => (fs.existsSync(path.join(cwd, 'mail')) ? fs.readFileSync(path.join(cwd, 'mail'), 'utf8').trim().split('\n').map(JSON.parse) : []) };
  const child = spawn(process.execPath, ['-r', stub, APP], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child); outs.push(s);
  child.stdout.on('data', d => { s.out += d; }); child.stderr.on('data', d => { s.out += d; }); child.on('exit', c => { s.exited = c; });
  await waitFor(() => /Server on port/.test(s.out) || s.exited !== null, 300000); // generous: a cold start on a busy disk is slow
  let ipN = 0;
  // `cookies` is a browser's cookie jar; Set-Cookie answers update it.
  s.call = async (method, p, cookies = {}, body, more = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, redirect: 'manual', headers: { ...more, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      Cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '), 'X-Forwarded-For': `10.5.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = r.headers.getSetCookie();
    for (const c of set) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); if (v && !/Expires=Thu, 01 Jan 1970/.test(c)) cookies[k] = v; else delete cookies[k]; }
    let j = null; try { j = await r.json(); } catch { /* not JSON */ }
    return { status: r.status, body: j, to: r.headers.get('location'), set };
  };
  s.start = async (cookies, body) => { const r = await s.call('POST', '/api/auth/linkedin/start', cookies, body); return { ...r, state: r.body?.url && new URL(r.body.url).searchParams.get('state') }; };
  s.back = (cookies, state, params) => s.call('GET', `/api/auth/linkedin/callback?${new URLSearchParams({ state, ...params })}`, cookies);
  // A whole trip: start, approve at LinkedIn as `who`, come back.
  s.trip = async (cookies, body, who) => { const { state } = await s.start(cookies, body); return s.back(cookies, state, { code: codeFor(who) }); };
  s.github = async (cookies, who, body = {}) => {
    const st = await s.call('POST', '/api/auth/github/start', cookies, body), u = st.body?.url && new URL(st.body.url);
    if (!u) return st;
    return s.call('GET', `/api/auth/github/callback?${new URLSearchParams({ state: u.searchParams.get('state'), code: codeFor({ ...who, challenge: u.searchParams.get('code_challenge') }) })}`, cookies);
  };
  return s;
}

async function main() {
  const pgPort = await freePort();
  const epg = new EmbeddedPostgres({ databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), 'byn-li-pg-')), user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn'); await epg.createDatabase('byn_before');
  const mkPool = database => { const p = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database, max: 8 }); p.on('error', () => {}); return p; };
  const pool = mkPool('byn'), before = mkPool('byn_before');
  const q = async (sql, args) => (await pool.query(sql, args)).rows;
  const one = async (sql, args) => (await q(sql, args))[0];
  const mk = async (name, fields = {}, p = pool) => {
    const id = crypto.randomUUID(); const row = { id, email: `${name.toLowerCase().replace(/ /g, '.')}@example.test`, name, password: 'old-hash', onboarding_stage: 'complete', ...fields };
    const keys = Object.keys(row); await p.query(`INSERT INTO users (${keys.join(',')}) VALUES (${keys.map((_, n) => `$${n + 1}`).join(',')})`, keys.map(k => row[k])); return row.id;
  };
  const link = (id, sub) => q(`INSERT INTO connected_accounts (user_id,provider,provider_user_id,name,email) VALUES ($1,'linkedin',$2,'N','private@example.test')`, [id, sub]);
  const linkOf = id => one('SELECT * FROM connected_accounts WHERE user_id=$1', [id]);
  const user = id => one('SELECT * FROM users WHERE id=$1', [id]);
  const byEmail = e => one('SELECT * FROM users WHERE email=$1', [e]);
  const count = async () => Number((await one('SELECT count(*) c FROM users')).c);
  const sentTo = (r, page) => r.status === 303 && r.to === SITE + page;
  const servers = [];
  try {
    await pool.query(DDL); await before.query(DDL);
    const migration = fs.readFileSync(path.join(here, 'migrations', '030_connected_accounts.sql'), 'utf8');
    await pool.query(migration); await pool.query(migration); // and it is safe to re-run
    // Work waiting for the jobs that run at server start: an inactive account due for deletion, and a
    // connection whose clean-up failed when its account was deleted.
    const idle = await mk('Idle', { deletion_scheduled_at: new Date(Date.now() - 1000).toISOString() }); await link(idle, 'li-idle');
    const leftover = await mk('Leftover', { deleted_at: new Date().toISOString() }); await link(leftover, 'li-leftover');

    const T = makeTranslator(pool), T0 = makeTranslator(before); servers.push(T.server, T0.server, linkedin);
    for (const t of servers) await new Promise(r => t.listen(0, '127.0.0.1', r));
    const port = x => x.address().port, KEYS = { LINKEDIN_CLIENT_ID: CLIENT_ID, LINKEDIN_CLIENT_SECRET: CLIENT_SECRET };
    const [on, off, rule] = await Promise.all([
      startServer(port(T.server), port(linkedin), { ...KEYS, LINKEDIN_ENABLED: 'true' }),
      startServer(port(T0.server), port(linkedin), KEYS),
      startServer(port(T.server), port(linkedin), { ...KEYS, LINKEDIN_ENABLED: 'true', GITHUB_ENABLED: 'true', GITHUB_CLIENT_ID: 'gh', GITHUB_CLIENT_SECRET: 'gh-secret', WORK_EMAIL_ENABLED: 'true', RESEND_API_KEY: 'stub', MAIL_FAILS: '1', JOIN_PROOF_REQUIRED: 'true' }),
    ]);
    check('all servers booted', [on, off, rule].every(x => x.exited === null && /Server on port/.test(x.out)), [on, off, rule].map(x => x.out.slice(-300)).join('\n---\n'));

    console.log('\n--- starting ---');
    let jar = {}, r = await on.start(jar, { mode: 'login' });
    const flowCookie = r.set.find(c => c.startsWith('byn_linkedin_flow=')) || '';
    check('start answers with LinkedIn\'s address and a private, short-lived cookie', r.body?.url?.startsWith('https://www.linkedin.com/oauth/v2/authorization?') && /HttpOnly/.test(flowCookie) && /Secure/.test(flowCookie) && /SameSite=Lax/.test(flowCookie) && /Max-Age=600/.test(flowCookie), flowCookie);
    check('the secret is never sent to the browser', !JSON.stringify(r).includes(CLIENT_SECRET));
    check('signing up needs the 18+ confirmation', (await on.start({}, { mode: 'signup' })).body?.code === 'AGE_REQUIRED');
    check('connecting needs a signed-in member', (await on.start({}, { mode: 'connect' })).status === 401);
    check('an unknown mode is refused', (await on.start({}, { mode: 'admin' })).status === 400);

    console.log('\n--- a new member ---');
    r = await on.trip(jar = {}, { mode: 'login' }, person('Maya'));
    check('signing in without an account goes to signup and creates nothing', sentTo(r, '/signup?linkedin=no_account') && !jar.byn_token && !(await byEmail('maya@example.test')), r);
    r = await on.trip(jar = {}, { mode: 'signup', age_confirmed: true, next: '/circles?post=1' }, person('Maya', { email: 'Maya@Example.test' }));
    const maya = await byEmail('maya@example.test');
    check('signing up creates a confirmed account and goes to onboarding, keeping the destination', sentTo(r, '/onboarding?next=%2Fcircles%3Fpost%3D1') && !!jar.byn_token && maya?.email_verified && maya.name === 'Maya Rao' && maya.role === 'user' && !!maya.consent_given_at, r);
    const l = await linkOf(maya?.id);
    check('only the ID, name, email and photo are kept', l?.provider_user_id === 'li-Maya' && l.name === 'Maya Rao' && l.email === 'maya@example.test' && l.picture_url === 'https://media.licdn.com/p.jpg' && Object.keys(l).length === 8, l);
    check('nothing about it is on the account itself, and nobody is marked verified', !maya.linkedin && maya.verification.status === 'none', maya);
    check('the session works', (await on.call('GET', '/api/me', jar)).body?.id === maya.id);
    await q('UPDATE users SET onboarding_stage=\'complete\', email=\'moved@example.test\' WHERE id=$1', [maya.id]);
    r = await on.trip(jar = {}, { mode: 'login' }, person('Maya'));
    check('signing in again finds them by LinkedIn ID, even after an email change', sentTo(r, '/discover') && jwt.decode(jar.byn_token)?.id === maya.id, r);
    check('an outside destination is dropped', sentTo(await on.trip({}, { mode: 'login', next: '//evil.test' }, person('Maya')), '/discover'));
    const ref = await mk('Referrer', { id: 'abcdef12-0000-4000-8000-000000000001' });
    await on.trip({}, { mode: 'signup', age_confirmed: true, ref_code: 'abcdef12' }, person('Friend'));
    check('a referral is credited', (await byEmail('friend@example.test'))?.referred_by === ref);

  {
    console.log('\n--- the phone app ---');
    // `phone` is the app (no cookies, a header, maybe a session); `browser` is the cookie jar of the phone's browser.
    const secret = 'a-secret-only-the-app-has', challenge = crypto.createHash('sha256').update(secret).digest('base64url');
    const phone = (p, body, session) => on.call('POST', p, {}, body, { 'X-BYN-App': '1', ...(session ? { Authorization: `Bearer ${session}` } : {}) });
    const appPart = to => (/^intent:\/\/signed-in\?([^#]*)#Intent;scheme=byn;package=com\.buildyournetwork\.app;end$/.exec(to || '') || [])[1];
    const inBrowser = async (url, who, browser = {}) => {
      const opened = await on.call('GET', url.replace(SITE, ''), browser), state = opened.to?.startsWith('https://www.linkedin.com/') && new URL(opened.to).searchParams.get('state');
      if (!state) return { opened, params: new URLSearchParams(appPart(opened.to)) };
      const r = await on.back(browser, state, who.error ? who : { code: codeFor(who) });
      return { r, browser, params: new URLSearchParams(appPart(r.to)) };
    };
    const appTrip = async (body, who, { session, tell = secret } = {}) => {
      const st = await phone('/api/auth/linkedin/start', { challenge, ...body }, session);
      if (!st.body?.url) return { st };
      const b = await inBrowser(st.body.url, who);
      return { st, ...b, end: b.params.get('code') ? await phone('/api/auth/linkedin/finish', { code: b.params.get('code'), secret: tell }, session) : null };
    };
    check('the app must send its proof when it starts', (await phone('/api/auth/linkedin/start', { mode: 'login' })).status === 400 && (await phone('/api/auth/linkedin/start', { mode: 'login', challenge: 'short' })).status === 400);
    check('18+ is needed here too', (await phone('/api/auth/linkedin/start', { mode: 'signup', challenge })).body?.code === 'AGE_REQUIRED');
    let before1 = await count(), a = await appTrip({ mode: 'login' }, person('Nadia'));
    check('no account yet: the app is told, and nothing is created', a.end?.status === 400 && a.end.body.problem === 'no_account' && (await count()) === before1, a.end);
    a = await appTrip({ mode: 'signup', age_confirmed: true }, person('Nadia'), { tell: 'somebody-elses-secret' });
    check('a code without the right secret gets nothing, and creates nothing', a.end?.body?.problem === 'expired' && !a.end.body.token && (await count()) === before1, a.end);
    check('and it is spent, even with the right secret afterwards', (await phone('/api/auth/linkedin/finish', { code: a.params.get('code'), secret })).body?.problem === 'expired');
    a = await appTrip({ mode: 'signup', age_confirmed: true }, person('Nadia'));
    const nadia = await byEmail('nadia@example.test'), life = t => { const d = jwt.decode(t); return (d.exp - d.iat) / 86400; };
    check('joining from the app works, with a 30-day sign-in', a.end?.body?.user?.id === nadia?.id && a.end.body.is_new === true && life(a.end.body.token) === 30 && nadia.email_verified, a.end);
    check('the browser is never signed in, and sees no session', !a.browser.byn_token && !/token|eyJ/.test(a.r.to), a.r);
    check('a code works once', (await phone('/api/auth/linkedin/finish', { code: a.params.get('code'), secret })).body?.problem === 'expired');
    a = await appTrip({ mode: 'login' }, person('Nadia')); const session = a.end.body.token;
    check('signing in again finds the same account', a.end.body.user?.id === nadia.id && a.end.body.is_new === false && (await on.call('GET', '/api/me', {}, undefined, { Authorization: `Bearer ${session}` })).body?.id === nadia.id, a.end);
    check('nothing private is sent along', !('password' in a.end.body.user) && !('otp_code' in a.end.body.user));
    a = await appTrip({ mode: 'login' }, { error: 'user_cancelled_login' });
    check('cancelling comes back to the app', a.params.get('problem') === 'cancelled', a.r);
    const plain = await on.start({}, { mode: 'login' });
    check('a made-up or website trip can\'t be opened as an app trip', new URLSearchParams(appPart((await on.call('GET', '/api/auth/linkedin/open?trip=made-up')).to)).get('problem') === 'expired' && !!plain.state);
    const omar = await mk('Omar'), omarSession = jwt.sign({ id: omar }, JWT_SECRET);
    check('connecting needs a signed-in member', (await phone('/api/auth/linkedin/start', { mode: 'connect', challenge })).status === 401);
    // Omar starts, then sends the link to Vera, who approves it with her own LinkedIn.
    const lure = await phone('/api/auth/linkedin/start', { mode: 'connect', challenge }, omarSession), caught = await inBrowser(lure.body.url, person('Vera'));
    check('a trip link sent to somebody else connects nothing by itself', !!caught.params.get('code') && !(await linkOf(omar)));
    check('and Vera\'s phone can\'t finish it', (await phone('/api/auth/linkedin/finish', { code: caught.params.get('code'), secret: 'vera' }, session)).body?.problem === 'expired' && !(await linkOf(omar)));
    const st3 = await phone('/api/auth/linkedin/start', { mode: 'connect', challenge }, omarSession), own = await inBrowser(st3.body.url, person('Omar'));
    check('only the member who started can finish', (await phone('/api/auth/linkedin/finish', { code: own.params.get('code'), secret }, session)).body?.problem === 'session' && !(await linkOf(omar)));
    a = await appTrip({ mode: 'connect' }, person('Omar'), { session: omarSession });
    check('connecting from the app works', a.end?.body?.connected === true && (await linkOf(omar))?.provider_user_id === 'li-Omar', a.end);
    check('a LinkedIn that belongs to somebody else is refused', (await appTrip({ mode: 'connect' }, person('Nadia'), { session: jwt.sign({ id: await mk('Petra') }, JWT_SECRET) })).end?.body?.problem === 'in_use');
    check('switched off says so', (await off.call('POST', '/api/auth/linkedin/start', {}, { mode: 'login', challenge }, { 'X-BYN-App': '1' })).status === 503);

  }
    console.log('\n--- an existing member, matched by email ---');
    const arjun = await mk('Arjun');
    r = await on.trip(jar = {}, { mode: 'login' }, person('Arjun'));
    check('a confirmed email signs in and connects', sentTo(r, '/discover') && jwt.decode(jar.byn_token)?.id === arjun && (await linkOf(arjun))?.provider_user_id === 'li-Arjun', r);
    check('their password is untouched', (await user(arjun)).password === 'old-hash');
    const lena = await mk('Lena'), n0 = await count();
    for (const [label, who, code] of [['unconfirmed', person('Lena', { email_verified: false }), 'email_unverified'], ['missing', person('Lena', { email: undefined }), 'no_email']]) {
      r = await on.trip(jar = {}, { mode: 'signup', age_confirmed: true }, who);
      check(`an ${label} email neither signs in nor creates`, sentTo(r, `/signup?linkedin=${code}`) && !jar.byn_token && !(await linkOf(lena)) && (await count()) === n0, r);
    }
    r = await on.trip(jar = {}, { mode: 'login' }, person('Arjun2', { email: 'arjun@example.test' }));
    check('a second LinkedIn account with the same email can\'t enter', sentTo(r, '/login?linkedin=other_account') && !jar.byn_token, r);
    const squat = await mk('Squat', { email_verified: false }), squatter = signedIn(squat);
    check('(someone holds an unconfirmed account)', (await on.call('GET', '/api/me', { ...squatter })).status === 200);
    await sleep(1100); // sessions are timed in whole seconds
    r = await on.trip(jar = {}, { mode: 'login' }, person('Squat'));
    const s2 = await user(squat);
    check('the real owner of the email gets in, and the old password and session stop working', sentTo(r, '/discover') && s2.email_verified && s2.password !== 'old-hash' && (await on.call('GET', '/api/me', jar)).status === 200 && (await on.call('GET', '/api/me', { ...squatter })).status === 401, r);

    console.log('\n--- administrators and restricted accounts ---');
    const boss = await mk('Boss', { role: 'admin' });
    r = await on.trip(jar = {}, { mode: 'login' }, person('Boss'));
    check('an administrator can\'t be entered by email match', sentTo(r, '/login?linkedin=connect_first') && !jar.byn_token && !(await linkOf(boss)), r);
    await q('DELETE FROM users WHERE id=$1', [boss]);
    r = await on.trip(jar = {}, { mode: 'signup', age_confirmed: true }, person('Boss'));
    check('nor created', sentTo(r, '/signup?linkedin=connect_first') && !(await byEmail('boss@example.test')), r);
    const banned = await mk('Banned', { banned: true }); await link(banned, 'li-Banned');
    r = await on.trip(jar = {}, { mode: 'login' }, person('Banned'));
    check('a restricted account can\'t sign in', sentTo(r, '/login?linkedin=account') && !jar.byn_token, r);

    console.log('\n--- connecting from the profile ---');
    const jo = await mk('Jo'), jojar = signedIn(jo);
    r = await on.trip(jojar, { mode: 'connect' }, person('Jo', { email: undefined }));
    check('connects without needing an email', sentTo(r, '/profile?linkedin=connected') && (await linkOf(jo))?.provider_user_id === 'li-Jo', r);
    r = await on.call('GET', '/api/connected-accounts', jojar);
    check('their own page shows it, without the LinkedIn ID', r.body?.accounts?.linkedin.connected === true && r.body.accounts.linkedin.name === 'Jo Rao' && !JSON.stringify(r.body).includes('li-Jo'), r.body);
    check('connecting the same one again is fine', sentTo(await on.trip(jojar, { mode: 'connect' }, person('Jo')), '/profile?linkedin=connected'));
    check('a different one needs a disconnect first', sentTo(await on.trip(jojar, { mode: 'connect' }, person('JoOther')), '/profile?linkedin=other_account') && (await linkOf(jo)).provider_user_id === 'li-Jo');
    check('someone else\'s LinkedIn is refused', sentTo(await on.trip(signedIn(lena), { mode: 'connect' }, person('Jo')), '/profile?linkedin=in_use') && !(await linkOf(lena)));
    const ra = await mk('Race A'), rb = await mk('Race B');
    const race = await Promise.all([ra, rb].map(id => on.trip(signedIn(id), { mode: 'connect' }, person('Race'))));
    check('two members racing for one LinkedIn account: exactly one gets it', (await q('SELECT 1 FROM connected_accounts WHERE provider_user_id=\'li-Race\'')).length === 1 && race.map(x => x.to.split('=')[1]).sort().join() === 'connected,in_use', race.map(x => x.to));
    r = await on.call('GET', `/api/profiles/${jo}`, signedIn(lena));
    check('other members see only that it is connected', r.body?.connected_accounts?.join() === 'linkedin' && !/li-Jo|Jo Rao|provider|picture_url|licdn/.test(JSON.stringify(r.body)), r.body);
    check('and that it isn\'t', (await on.call('GET', `/api/profiles/${lena}`, jojar)).body?.connected_accounts?.length === 0);

    console.log('\n--- trips that must not finish ---');
    const refused = async (label, code, fn) => { const c = {}; const x = await fn(c); check(label, sentTo(x, `/login?linkedin=${code}`) && !c.byn_token, x); };
    await refused('a link made in another browser', 'expired', async c => { const { state } = await on.start({}, { mode: 'login' }); return on.back(c, state, { code: codeFor(person('Arjun')) }); });
    await refused('a changed state', 'expired', async c => { await on.start(c, { mode: 'login' }); return on.back(c, 'x', { code: codeFor(person('Arjun')) }); });
    await refused('the same link used twice', 'expired', async c => { const { state } = await on.start(c, { mode: 'login' }), code = codeFor(person('Arjun')); await on.back(c, state, { code }); delete c.byn_token; return on.back(c, state, { code }); });
    await refused('cancelled at LinkedIn', 'cancelled', async c => { const { state } = await on.start(c, { mode: 'login' }); return on.back(c, state, { error: 'user_cancelled_authorize' }); });
    await refused('a made-up code', 'failed', async c => { const { state } = await on.start(c, { mode: 'login' }); return on.back(c, state, { code: 'made-up' }); });
    await refused('LinkedIn down', 'unavailable', async c => { linkedinDown = true; try { return await on.trip(c, { mode: 'login' }, person('Arjun')); } finally { linkedinDown = false; } });
    await refused('our database down', 'unavailable', async c => { T.failNext.add('GET connected_accounts'); try { return await on.trip(c, { mode: 'login' }, person('Arjun')); } finally { T.failNext.clear(); } });
    const invited = {}, inv = await on.start(invited, { mode: 'signup', age_confirmed: true, ref_code: 'abcdef12' });
    check('cancelling keeps the referral for another try', sentTo(await on.back(invited, inv.state, { error: 'user_cancelled_login' }), '/signup?linkedin=cancelled&ref=abcdef12'));
    const away = signedIn(lena), st = (await on.start(away, { mode: 'connect' })).state;
    const swapped = { ...signedIn(ra), byn_linkedin_flow: away.byn_linkedin_flow };
    check('another member signing in half-way: nothing is connected', sentTo(await on.back(swapped, st, { code: codeFor(person('Lena')) }), '/profile?linkedin=session') && !(await linkOf(lena)));

    console.log('\n--- export, disconnect, deletion ---');
    r = await on.call('GET', '/api/me/export', jojar);
    check('export has it', r.body?.connected_accounts?.length === 1 && r.body.connected_accounts[0].provider_user_id === 'li-Jo', r.body?.connected_accounts);
    r = await on.call('DELETE', '/api/connected-accounts/linkedin', jojar);
    check('disconnecting removes it all', r.status === 200 && !(await linkOf(jo)) && (await on.call('GET', '/api/connected-accounts', jojar)).body?.accounts.linkedin.connected === false, r);
    check('...and the freed LinkedIn account can be used again', sentTo(await on.trip(jojar, { mode: 'connect' }, person('Jo')), '/profile?linkedin=connected'));
    check('deleting your account removes it', (await on.call('DELETE', '/api/me', jojar)).status === 200 && !(await linkOf(jo)));
    const admin = await mk('Admin', { role: 'admin' });
    check('so does deletion by an admin', (await on.call('DELETE', `/api/admin/users/${arjun}`, signedIn(admin))).status === 200 && !(await linkOf(arjun)));
    check('and the inactivity clean-up', await waitFor(async () => (await user(idle)).deleted_at && !(await linkOf(idle)), 60000), on.out.slice(-400));
    check('a clean-up that failed earlier is retried', await waitFor(async () => !(await linkOf(leftover)), 60000), on.out.slice(-400));
    T.failNext.add('DELETE connected_accounts');
    check('a failing clean-up doesn\'t stop a deletion, and is logged', (await on.call('DELETE', '/api/me', signedIn(maya.id))).status === 200 && /connected_accounts cleanup FAILED/.test(on.out) && !!(await linkOf(maya.id)));
    T.failNext.clear();
    r = await on.trip(jar = {}, { mode: 'signup', age_confirmed: true }, person('Maya'));
    check('what it left behind doesn\'t block that person from joining again', !!jar.byn_token && jwt.decode(jar.byn_token).id !== maya.id && !(await linkOf(maya.id)), r);
    check('no code, token, secret or LinkedIn email reached the log', usedCodes.length > 20 && !usedCodes.some(c => c !== 'made-up' && on.out.includes(c)) && !new RegExp(`${CLIENT_SECRET}|eyJ|maya@example`).test(on.out));

    console.log('\n--- GitHub ---');
    const code = r2 => r2.to && new URL(r2.to).searchParams.get('github');
    const connOf = (id, p) => one('SELECT * FROM connected_accounts WHERE user_id=$1 AND provider=$2', [id, p]);
    const g1 = await mk('Git One'), g2 = await mk('Git Two'), g1jar = signedIn(g1);
    r = await rule.call('POST', '/api/auth/github/start', { ...g1jar }, {});
    const ghUrl = new URL(r.body.url);
    check('asks GitHub for no extra access, with PKCE', ghUrl.origin === 'https://github.com' && !ghUrl.searchParams.has('scope') && ghUrl.searchParams.get('code_challenge_method') === 'S256' && !JSON.stringify(r.body).includes('gh-secret'), r.body);
    check('needs a signed-in member', (await rule.call('POST', '/api/auth/github/start', {}, {})).status === 401);
    r = await rule.github(g1jar, dev(501));
    const gh = await connOf(g1, 'github');
    check('connects, keeping the ID, username and photo but no email', sentTo(r, '/profile?github=connected') && gh?.provider_user_id === '501' && gh.name === 'dev501' && gh.email === null, gh || r);
    check('someone else\'s GitHub is refused', code(await rule.github(signedIn(g2), dev(501))) === 'in_use');
    check('an account under 30 days old is refused', code(await rule.github(signedIn(g2), dev(502, 29))) === 'too_new');
    check('so is one without a date', code(await rule.github(signedIn(g2), dev(503, 400, { created_at: undefined }))) === 'too_new');
    check('nothing was saved for them', !(await connOf(g2, 'github')));
    check('a finished trip can\'t be used by another member', await (async () => { const j = signedIn(g2), st2 = await rule.call('POST', '/api/auth/github/start', j, {}), u = new URL(st2.body.url);
      return code(await rule.call('GET', `/api/auth/github/callback?${new URLSearchParams({ state: u.searchParams.get('state'), code: codeFor({ ...dev(504), challenge: u.searchParams.get('code_challenge') }) })}`, { ...signedIn(g1), byn_github_flow: j.byn_github_flow })) === 'session'; })());
    check('a LinkedIn trip can\'t be finished as a GitHub one', await (async () => { const j = signedIn(g2), st2 = await rule.start(j, { mode: 'connect' });
      return code(await rule.call('GET', `/api/auth/github/callback?${new URLSearchParams({ state: st2.state, code: codeFor(dev(505)) })}`, { ...j, byn_github_flow: j.byn_linkedin_flow })) === 'expired'; })());
    check('a member from before the rule can disconnect everything', (await rule.call('DELETE', '/api/connected-accounts/github', g1jar)).status === 200 && !(await connOf(g1, 'github')));

    console.log('\n--- work email ---');
    console.log('\n--- signing in with GitHub ---');
    const inbox = (email, verified = true) => ({ emails: [{ email: 'spare@example.test', primary: false, verified: true }, { email, primary: true, verified }] });
    check('its button shows', (await rule.call('GET', '/api/auth/github/config')).body?.enabled === true && (await on.call('GET', '/api/auth/github/config')).body?.enabled === false);
    r = await rule.call('POST', '/api/auth/github/start', {}, { mode: 'login' });
    check('asks for the email and nothing more, without a session', new URL(r.body.url).searchParams.get('scope') === 'user:email', r.body);
    check('signing up needs the 18+ confirmation', (await rule.call('POST', '/api/auth/github/start', {}, { mode: 'signup' })).body?.code === 'AGE_REQUIRED');
    r = await rule.github(jar = {}, dev(701, 400, inbox('gia@example.test')), { mode: 'login' });
    check('without an account it goes to signup and creates nothing', sentTo(r, '/signup?github=no_account') && !jar.byn_token && !(await byEmail('gia@example.test')), r);
    r = await rule.github(jar = {}, dev(701, 400, { name: 'Gia Sen', ...inbox('Gia@Example.test') }), { mode: 'signup', age_confirmed: true, next: '/circles' });
    const gia = await byEmail('gia@example.test');
    check('signing up creates a confirmed account under the main address and their real name', sentTo(r, '/onboarding?next=%2Fcircles') && !!jar.byn_token && gia?.email_verified && gia.name === 'Gia Sen' && gia.role === 'user', r);
    const giaLink = await connOf(gia?.id, 'github');
    check('it is connected, without a second copy of the email', giaLink?.provider_user_id === '701' && giaLink.email === null, giaLink);
    await q('UPDATE users SET email=\'gia2@example.test\', onboarding_stage=\'complete\' WHERE id=$1', [gia.id]);
    r = await rule.github(jar = {}, dev(701, 400), { mode: 'login' });
    check('signing in again finds them by GitHub ID, even without an email', sentTo(r, '/discover') && jwt.decode(jar.byn_token)?.id === gia.id, r);
    const hari = await mk('Hari');
    for (const [label, extra, want] of [['unconfirmed', inbox('hari@example.test', false), 'email_unverified'], ['withheld', {}, 'no_email']]) {
      r = await rule.github(jar = {}, dev(702, 400, extra), { mode: 'login' });
      check(`an ${label} email doesn't sign in`, sentTo(r, `/login?github=${want}`) && !jar.byn_token && !(await connOf(hari, 'github')), r);
    }
    r = await rule.github(jar = {}, dev(703, 29, inbox('hari@example.test')), { mode: 'login' });
    check('nor does an account under 30 days old', sentTo(r, '/login?github=too_new') && !jar.byn_token, r);
    r = await rule.github(jar = {}, dev(704, 400, inbox('hari@example.test')), { mode: 'login' });
    check('a confirmed one signs in and connects', sentTo(r, '/discover') && jwt.decode(jar.byn_token)?.id === hari && (await connOf(hari, 'github'))?.provider_user_id === '704', r);
    r = await rule.github(jar = {}, dev(705, 400, inbox('hari@example.test')), { mode: 'login' });
    check('a second GitHub account with the same email can\'t enter', sentTo(r, '/login?github=other_account') && !jar.byn_token, r);
    const chief = await mk('Chief', { role: 'admin' });
    r = await rule.github(jar = {}, dev(706, 400, inbox('chief@example.test')), { mode: 'login' });
    check('an administrator can\'t be entered by email match', sentTo(r, '/login?github=connect_first') && !jar.byn_token && !(await connOf(chief, 'github')), r);
    const barred = await mk('Barred', { banned: true });
    r = await rule.github(jar = {}, dev(707, 400, inbox('barred@example.test')), { mode: 'login' });
    check('a restricted account can\'t sign in', sentTo(r, '/login?github=account') && !jar.byn_token && !(await connOf(barred, 'github')), r);

    const w1 = await mk('Work One'), w1jar = signedIn(w1), w2 = await mk('Work Two'), w2jar = signedIn(w2);
    const begin = (jar2, email) => rule.call('POST', '/api/work-email/start', jar2, { email });
    const confirm = (jar2, c) => rule.call('POST', '/api/work-email/confirm', jar2, { code: c });
    const lastCode = () => /\d{6}/.exec(rule.mail().at(-1).subject)[0];
    const wrong = c => (c === '111111' ? '222222' : '111111');
    const personal = await Promise.all(['a@gmail.com', 'a@yahoo.co.uk', 'a@outlook.com', 'a@mail.proton.me', 'A@Hotmail.FR'].map(e => begin(w1jar, e)));
    check('personal addresses don\'t count', personal.every(x => x.body?.code === 'PERSONAL_EMAIL'), personal.map(x => x.body));
    const bad = await Promise.all(['nope', 'a@b', 'a b@acme.com', 'a@acme.com\nBcc: x@acme.com', '<b>@acme.com', { a: 1 }].map(e => begin(w1jar, e)));
    check('nor do things that aren\'t addresses', bad.every(x => x.body?.code === 'INVALID_EMAIL') && rule.mail().length === 0, bad.map(x => x.body));
    r = await begin(w1jar, 'Ada+byn@Acme.com');
    check('a code is sent, without the sender\'s name in it', r.body?.sent === true && rule.mail().at(-1).to === 'ada+byn@acme.com' && !rule.mail().at(-1).html.includes('Work One'), r);
    let c = lastCode();
    check('it isn\'t stored readable or logged', !JSON.stringify(await one('SELECT * FROM work_email_codes WHERE user_id=$1', [w1])).includes(c) && !rule.out.includes(c));
    check('asking again at once is refused', (await begin(w1jar, 'ada@acme.com')).body?.code === 'COOLDOWN' && rule.mail().length === 1);
    check('a wrong code is refused', (await confirm(w1jar, wrong(c))).body?.code === 'INCORRECT_CODE' && !(await connOf(w1, 'work_email')));
    check('someone else can\'t use the code', (await confirm(w2jar, c)).body?.code === 'CODE_EXPIRED');
    r = await confirm(w1jar, c);
    check('the right one connects it', r.body?.connected === true && (await connOf(w1, 'work_email'))?.provider_user_id === 'ada@acme.com', r);
    check('a code works once', (await confirm(w1jar, c)).body?.code === 'CODE_EXPIRED');
    await begin(w2jar, 'ada@acme.com');
    check('the same person\'s address can\'t be used on a second account', (await confirm(w2jar, lastCode())).body?.code === 'IN_USE' && !(await connOf(w2, 'work_email')));
    const rewind = id => q('UPDATE work_email_codes SET last_sent_at = last_sent_at - interval \'2 minutes\' WHERE user_id=$1', [id]);
    const w3 = await mk('Work Three'), w3jar = signedIn(w3);
    await begin(w3jar, 'bo@acme.com'); c = lastCode();
    const burst = await Promise.all(Array.from({ length: 5 }, () => confirm(signedIn(w3), wrong(c))));
    check('guesses sent together don\'t get extra tries', (await one('SELECT attempts FROM work_email_codes WHERE user_id=$1', [w3])).attempts === burst.filter(x => x.body?.code === 'INCORRECT_CODE').length, burst.map(x => x.body));
    const w4 = await mk('Work Four'), w4jar = signedIn(w4);
    await begin(w4jar, 'cy@acme.com'); c = lastCode(); await q('UPDATE work_email_codes SET attempts=5 WHERE user_id=$1', [w4]);
    check('after 5 tries even the right code is dead', (await confirm(w4jar, c)).body?.code === 'CODE_EXPIRED');
    await rewind(w4); await begin(w4jar, 'cy@acme.com'); await rewind(w4); await begin(w4jar, 'cy@acme.com'); await rewind(w4);
    check('only 3 codes an hour', (await begin(w4jar, 'cy@acme.com')).body?.code === 'TOO_MANY_ATTEMPTS');
    await q('UPDATE work_email_codes SET expires_at = now() - interval \'1 second\' WHERE user_id=$1', [w4]);
    check('an old code is refused', (await confirm(w4jar, lastCode())).body?.code === 'CODE_EXPIRED');
    const w5 = await mk('Work Five'), mails = rule.mail().length;
    const two = await Promise.all([begin(signedIn(w5), 'di@acme.com'), begin(signedIn(w5), 'di@acme.com')]);
    check('two requests at once send one email', rule.mail().length === mails + 1 && two.map(x => x.status).sort().join() === '200,429', two.map(x => x.body));
    r = await begin(signedIn(await mk('Work Six')), 'broken@acme.com');
    check('a bounced address is said plainly', r.body?.code === 'EMAIL_UNREACHABLE', r);
    const own = await mk('Own Mail', { email: 'eve@initech.com' }), n1 = rule.mail().length;
    check('their own confirmed sign-in address needs no code', (await rule.call('GET', '/api/connected-accounts', signedIn(own))).body?.own_work_email === 'eve@initech.com' && (await begin(signedIn(own), 'eve@initech.com')).body?.connected === true && rule.mail().length === n1);
    const unproven = await mk('Unproven', { email: 'ed@initech.com', email_verified: false });
    check('but an unconfirmed one gets nowhere', (await begin(signedIn(unproven), 'ed@initech.com')).body?.code === 'EMAIL_NOT_VERIFIED' && !(await connOf(unproven, 'work_email')));
    r = await rule.call('GET', `/api/profiles/${w1}`, w2jar);
    check('others see that it is confirmed, not the company or address', r.body?.connected_accounts?.join() === 'work_email' && r.body.work_email_domain === null && !/acme/.test(JSON.stringify(r.body)), r.body);
    await rule.call('PUT', '/api/work-email/visibility', w1jar, { show_domain: true });
    r = await rule.call('GET', `/api/profiles/${w1}`, w2jar);
    check('the company shows once they allow it, still not the address', r.body?.work_email_domain === 'acme.com' && !/ada@/.test(JSON.stringify(r.body)), r.body);
    await q('DELETE FROM connected_accounts WHERE user_id=$1', [w3]);
    check('deleting an account removes a waiting code', (await rule.call('DELETE', '/api/me', w3jar)).status === 200 && !(await one('SELECT 1 FROM work_email_codes WHERE user_id=$1', [w3])));

    console.log('\n--- the joining rule ---');
    const fresh = (name, f) => mk(name, { onboarding_stage: 'profile', photos: ['/p.jpg'], trust_score: 60, profile_score: 90, ...f });
    const joined = async id => (await user(id)).onboarding_stage === 'complete';
    const finish = (s2, jar2) => s2.call('POST', '/api/onboarding/profile', jar2, { location: 'Pune', profession: 'Founder', working_on: 'A stock app', currently_exploring: 'a sales partner', bio: 'Eight years in restaurant tech' });
    const j1 = await fresh('Join One'), j1jar = signedIn(j1);
    r = await rule.call('GET', '/api/onboarding/stage', j1jar);
    check('onboarding says something must be connected', r.body?.proof_required === true && r.body.proof_missing === true, r.body);
    r = await finish(rule, j1jar);
    check('finishing without one is refused', r.status === 403 && r.body?.code === 'JOIN_PROOF_REQUIRED' && !(await joined(j1)), r);
    const doors = await Promise.all([['GET', '/api/discover'], ['GET', '/api/search?q=a'], ['POST', '/api/swipe', { targetId: g1, direction: 'right' }], ['POST', '/api/connect', { targetId: g1 }], ['POST', '/api/circles/posts', { text: 'hi' }], ['POST', '/api/circle-groups', { name: 'x' }]].map(([m, p, b]) => rule.call(m, p, { ...j1jar }, b)));
    check('nor can they browse, search, connect or post another way', doors.every(x => x.status === 403 && x.body?.code === 'ONBOARDING_INCOMPLETE'), doors.map(x => [x.status, x.body]));
    T.failNext.add('GET connected_accounts');
    check('if we can\'t check, nobody slips through', (await finish(rule, j1jar)).status === 503 && !(await joined(j1))); T.failNext.clear();
    r = await rule.github(j1jar, dev(601), { from: 'onboarding', next: '/circles' });
    check('a trip from onboarding comes back to onboarding, keeping the destination', sentTo(r, '/onboarding?github=connected&next=%2Fcircles'), r);
    check('the step is then done', (await rule.call('GET', '/api/onboarding/stage', j1jar)).body?.proof_missing === false);
    check('and they can join', (await finish(rule, j1jar)).status === 200 && (await joined(j1)) && (await user(j1)).joined_with_proof);
    r = await rule.call('DELETE', '/api/connected-accounts/github', j1jar);
    check('the last one can\'t be disconnected', r.status === 409 && r.body?.code === 'KEEP_ONE' && !!(await connOf(j1, 'github')) && (await rule.call('GET', '/api/connected-accounts', j1jar)).body?.keep_one === true, r);
    check('LinkedIn from onboarding returns there too', sentTo(await rule.trip(j1jar, { mode: 'connect', from: 'onboarding' }, person('Join')), '/onboarding?linkedin=connected'));
    const both = await Promise.all(['github', 'linkedin'].map(p => rule.call('DELETE', `/api/connected-accounts/${p}`, { ...j1jar })));
    check('disconnecting both at the same moment still leaves one', Number((await one('SELECT count(*) c FROM connected_accounts WHERE user_id=$1', [j1])).c) >= 1 && both.some(x => x.status === 409), both.map(x => x.body));
    const li = {}; await rule.trip(li, { mode: 'signup', age_confirmed: true }, person('Lina'));
    check('joining with LinkedIn already counts', (await q('UPDATE users SET onboarding_stage=\'profile\' WHERE email=\'lina@example.test\'')) && (await rule.call('GET', '/api/onboarding/stage', li)).body?.proof_missing === false);
    const oldMember = await mk('Old Member', { photos: ['/p.jpg'], trust_score: 60, profile_score: 90 });
    r = await rule.call('GET', '/api/discover', signedIn(oldMember));
    check('a member from before the rule keeps their access', r.body?.code !== 'ONBOARDING_INCOMPLETE' && (await rule.call('GET', '/api/onboarding/stage', signedIn(oldMember))).body?.stage === 'complete', r);
    const j2 = await fresh('Join Two');
    r = await on.call('GET', '/api/onboarding/stage', signedIn(j2));
    check('with the rule off, joining asks for nothing', r.body?.proof_required === undefined && (await finish(on, signedIn(j2))).status === 200 && (await joined(j2)) && !(await user(j2)).joined_with_proof, r);
    check('no secret reached the log', !/gh-secret|gh-private|eyJ/.test(rule.out));

    console.log('\n--- the trust score follows real proof (trust.js) ---');
    const full = { photos: ['/p.jpg'], intent: 'collaborate', bio: 'Building things', interests: ['AI'], location: 'Pune' };
    const typed = await mk('Trust One', { ...full, trust_score: 70, linkedin: 'https://linkedin.com/in/x' }), tjar = signedIn(typed);
    const score = async id => (await user(id)).trust_score;
    r = await rule.call('GET', '/api/me', tjar);
    check('opening BYN brings an old score up to date; a typed-in link is worth nothing', r.body?.trust_score === 40 && (await score(typed)) === 40, r.body?.trust_score);
    check('the list says what is missing, with the accounts that can be connected', r.body?.trust_steps?.find(s => s.key === 'connected')?.label === 'Connect LinkedIn, GitHub or a work email' && r.body.trust_steps.filter(s => !s.done).length === 2, r.body?.trust_steps);
    await rule.github(tjar, dev(640)); check('connecting GitHub adds 30 at once', (await score(typed)) === 70, await score(typed));
    await rule.trip(tjar, { mode: 'connect' }, person('Trusty')); check('a second account adds 10', (await score(typed)) === 80);
    r = await rule.call('DELETE', '/api/connected-accounts/linkedin', tjar); check('disconnecting takes it away again', r.status === 200 && (await score(typed)) === 70);
    for (const n of [1, 2, 3]) await q('INSERT INTO user_reviews (id,reviewer_id,reviewed_id,rating) VALUES ($1,$2,$3,5)', [`rv${n}`, `someone-${n}`, typed]);
    r = await rule.call('PUT', '/api/me', tjar, { bio: 'Building better things' });
    check('good reviews add 10 and survive a profile edit', r.status === 200 && r.body?.trust_score === 80 && (await score(typed)) === 80, r.body);
    T.failNext.add('GET connected_accounts');
    r = await rule.call('PUT', '/api/me', tjar, { bio: 'Building even better things' }); T.failNext.clear();
    check('a failed lookup never costs anyone points', r.status === 200 && (await score(typed)) === 80 && !r.body?.trust_steps, r.body);
    const absent = await mk('Trust Away', { ...full, trust_score: 70 }), erased = await mk('Trust Gone', { trust_score: 3, deleted_at: new Date().toISOString() });
    const daily = await startServer(port(T.server), port(linkedin), { TRUST_REFRESH_DELAY_MS: '300' });
    await waitFor(async () => (await score(absent)) === 40, 20000);
    check('the daily refresh scores someone who never came back, and leaves the rest right', (await score(absent)) === 40 && (await score(typed)) === 80 && (await score(erased)) === 3, [await score(absent), await score(typed), await score(erased), daily.out.slice(-300)]);
    check('nobody with a confirmed email falls below what Discover needs', Number((await one('SELECT count(*) c FROM users WHERE email_verified AND deleted_at IS NULL AND trust_score < 10')).c) === 0);

    console.log('\n--- switched off, migration 030 not applied ---');
    const o1 = await mk('Off One', {}, before), o2 = await mk('Off Two', {}, before), ojar = signedIn(o1);
    check('no buttons', (await off.call('GET', '/api/auth/linkedin/config')).body?.enabled === false && (await off.call('GET', '/api/connected-accounts', ojar)).body?.enabled === false);
    check('starting and returning are refused', (await off.start({}, { mode: 'login' })).status === 503 && sentTo(await off.back({}, 'x', { code: 'y' }), '/login?linkedin=unavailable'));
    r = await off.call('GET', `/api/profiles/${o2}`, ojar);
    check('profiles still open', r.status === 200 && r.body?.connected_accounts?.length === 0, r);
    const o3 = await mk('Off Three', { onboarding_stage: 'profile', photos: ['/p.jpg'] }, before);
    check('joining still works', (await off.call('POST', '/api/onboarding/profile', signedIn(o3), { profession: 'Founder', working_on: 'A stock app', currently_exploring: 'a sales partner', bio: 'Eight years in restaurant tech' })).status === 200);
    check('GitHub and work email are refused', (await off.call('POST', '/api/auth/github/start', signedIn(o2), {})).status === 503 && (await off.call('POST', '/api/work-email/start', signedIn(o2), { email: 'a@acme.com' })).status === 503);
    check('export still works', (await off.call('GET', '/api/me/export', ojar)).body?.connected_accounts?.length === 0);
    check('accounts can still be deleted', (await off.call('DELETE', '/api/me', ojar)).status === 200 && !!(await before.query('SELECT deleted_at FROM users WHERE id=$1', [o1])).rows[0].deleted_at);
  } finally {
    if (children.some(c => c.exitCode)) console.log('SERVER CRASHED', outs.map(s => s.exited && s.out.slice(-1500)).filter(Boolean).join());
    children.forEach(c => c.kill());
    for (const s of servers) { s.closeAllConnections?.(); s.close(); }
    await pool.end().catch(() => {}); await before.end().catch(() => {}); await epg.stop().catch(() => {});
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e, children.map(c => c.exitCode)); children.forEach(c => c.kill()); process.exit(1); });
