// Test: POST /api/auth/google (Sign in with Google).
//
// The route must accept only a genuine, current Google ID token for this app (RS256 signature from
// Google's published keys, issuer accounts.google.com, audience == GOOGLE_CLIENT_ID, not expired,
// email_verified true), then sign in the account with that email or create one (consent required).
//
// How it runs (nothing can touch production or Google): the REAL server.js (or $SERVER_JS) in an empty
// temp cwd (no .env), whitelisted env, SUPABASE_URL pointed at an in-memory PostgREST stub on
// 127.0.0.1, and a -r preload that answers fetch() for Google's JWKS URL with a key pair generated
// here, so the test can mint "Google" tokens. Standalone script; exit code = number of failed checks.

import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = process.env.SERVER_JS ? path.resolve(process.env.SERVER_JS) : path.join(here, 'server.js');
const AUD = 'test-app-id.apps.googleusercontent.com';

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(detail ?? '').slice(0, 300)}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); s.on('error', reject); });
async function waitFor(fn, ms = 15000, step = 200) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(step); } }

// "Google" signing key, and an attacker's key that is NOT published.
const google = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const attacker = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-kid-1';
const jwk = { ...google.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
const now = () => Math.floor(Date.now() / 1000);
function mint(claims = {}, { key = google.privateKey, kid = KID, alg = 'RS256' } = {}) {
  const base = { iss: 'https://accounts.google.com', aud: AUD, sub: 'g-' + crypto.randomUUID(), email_verified: true, iat: now(), exp: now() + 600 };
  return jwt.sign({ ...base, ...claims }, key, { algorithm: alg, keyid: kid });
}

// ---- in-memory PostgREST stub (users, user_acquisition) ----
const users = new Map();
const acquisitions = [];
const db = http.createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://stub');
    const table = url.pathname.replace(/^\/rest\/v1\//, '');
    const wantObject = (req.headers.accept || '').includes('vnd.pgrst.object+json');
    let body = null; try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { body = null; }
    const send = (status, payload, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...extra }); res.end(payload === undefined ? '' : JSON.stringify(payload)); };
    const list = arr => wantObject ? (arr.length === 1 ? send(200, arr[0]) : send(406, { code: 'PGRST116', message: 'no rows' })) : send(200, arr);
    const eq = k => { const v = url.searchParams.get(k); return v && v.startsWith('eq.') ? v.slice(3) : null; };
    if (req.method === 'HEAD' || (req.headers.prefer || '').includes('count=exact')) return send(200, req.method === 'HEAD' ? undefined : [], { 'Content-Range': '*/0' });
    if (table === 'users') {
      const byEmail = eq('email'), byId = eq('id');
      const match = [...users.values()].filter(u => (byEmail ? u.email === byEmail : true) && (byId ? u.id === byId : true));
      if (req.method === 'GET') {
        const ilike = url.searchParams.get('id');
        if (ilike && ilike.startsWith('ilike.')) { const p = ilike.slice(6).replace(/%$/, ''); return list([...users.values()].filter(u => u.id.startsWith(p)).slice(0, 1)); }
        return list(byEmail || byId ? match : []);
      }
      if (req.method === 'POST') {
        const r = Array.isArray(body) ? body[0] : body;
        if ([...users.values()].some(u => u.email === r.email)) return send(409, { code: '23505', message: 'duplicate key' });
        users.set(r.id, { onboarding_stage: null, ...r }); return list([users.get(r.id)]);
      }
      if (req.method === 'PATCH') { for (const u of match) Object.assign(u, body); return list(match); }
    }
    if (table === 'user_acquisition' && req.method === 'POST') { acquisitions.push(Array.isArray(body) ? body[0] : body); return list([]); }
    return list([]);
  });
});

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-google-'));
  const jwksFile = path.join(tmp, 'jwks.json');
  const jwksHits = path.join(tmp, 'jwks-hits.log');
  fs.writeFileSync(jwksFile, JSON.stringify({ keys: [jwk] }));
  const stub = path.join(tmp, 'stub.cjs');
  fs.writeFileSync(stub, `const fs = require('fs'); const Module = require('module'); const orig = Module._load;
Module._load = function (request) { if (request === 'resend') { return { Resend: class { constructor() { this.emails = { send: async () => ({ data: { id: 'stub' }, error: null }) }; } } }; } return orig.apply(this, arguments); };
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  if (String(u) === 'https://www.googleapis.com/oauth2/v3/certs') {
    fs.appendFileSync(${JSON.stringify(jwksHits)}, 'hit\\n');
    return new Response(fs.readFileSync(${JSON.stringify(jwksFile)}, 'utf8'), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
  }
  const host = new URL(String(u)).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('test netguard: blocked ' + host);
  return realFetch(u, o);
};`);

  await new Promise(r => db.listen(0, '127.0.0.1', r));
  const port = await freePort();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-google-cwd-'));
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${db.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET: 'test-only-jwt-secret', ADMIN_SECRET: 'test-only-admin-secret',
    PORT: String(port), RESEND_API_KEY: 'test-only-resend-key', ADMIN_EMAILS: 'admin-test@example.test', GOOGLE_CLIENT_ID: AUD };
  let out = ''; const child = spawn(process.execPath, ['-r', stub, SERVER_JS], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  let exited = null; child.on('exit', c => { exited = c; });
  await waitFor(() => /Server on port/.test(out) || exited !== null, 60000);
  const base = `http://127.0.0.1:${port}`;
  let ipN = 0;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Forwarded-For': `10.88.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}` }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j, cookie: r.headers.get('set-cookie') || '' };
  };
  const g = (credential, extra = {}) => call('POST', '/api/auth/google', { credential, ...extra });
  const byEmail = e => [...users.values()].find(u => u.email === e);

  try {
    check('server booted', /Server on port/.test(out) && exited === null, out.slice(-400));

    console.log('\n--- config ---');
    let r = await call('GET', '/api/auth/google/config');
    check('config exposes the public client id', r.status === 200 && r.body?.clientId === AUD, JSON.stringify(r.body));

    console.log('\n--- new account ---');
    r = await g(mint({ email: 'New.Person@Example.test', name: 'New Person' }));
    check('new Google user without age confirmation is refused (AGE_REQUIRED), nothing created', r.status === 400 && r.body?.code === 'AGE_REQUIRED' && !byEmail('new.person@example.test'), JSON.stringify(r.body));
    r = await g(mint({ email: 'New.Person@Example.test', name: 'New Person' }), { age_confirmed: true });
    const created = byEmail('new.person@example.test');
    check('with consent: 200, is_new, session cookie set', r.status === 200 && r.body?.is_new === true && /byn_token=/.test(r.cookie), JSON.stringify(r.body).slice(0, 200));
    check('account created with lowercased email, verified, Google name, password_set true, consent time', !!created && created.email_verified === true && created.name === 'New Person' && created.password_set === true && !!created.consent_given_at, JSON.stringify(created && { ev: created.email_verified, n: created.name, ps: created.password_set }));
    check('placeholder password is a bcrypt hash, never returned', !!created && /^\$2/.test(created.password) && !('password' in (r.body?.user || {})), '');
    check('role is user (not admin)', created?.role === 'user', created?.role);
    r = await g(mint({ email: 'new.person@example.test' }));
    check('same email again: signs in, not new, no duplicate', r.status === 200 && r.body?.is_new === false && [...users.values()].filter(u => u.email === 'new.person@example.test').length === 1, JSON.stringify(r.body).slice(0, 120));

    console.log('\n--- existing accounts ---');
    users.set('u-unverified', { id: 'u-unverified', email: 'pending@example.test', name: 'Pending', email_verified: false, password_set: false, banned: false, role: 'user', password: '$2a$12$x' });
    r = await g(mint({ email: 'pending@example.test' }));
    check('existing unverified account: signs in and becomes verified', r.status === 200 && users.get('u-unverified').email_verified === true, JSON.stringify(r.body).slice(0, 120));
    users.set('u-banned', { id: 'u-banned', email: 'banned@example.test', name: 'B', email_verified: true, banned: true, role: 'user', password: '$2a$12$x' });
    r = await g(mint({ email: 'banned@example.test' }));
    check('banned account refused (403), no cookie', r.status === 403 && !/byn_token=/.test(r.cookie), JSON.stringify(r));
    users.set('u-deleted', { id: 'u-deleted', email: 'gone@example.test', name: 'G', email_verified: true, banned: false, deleted_at: new Date().toISOString(), role: 'user', password: '$2a$12$x' });
    r = await g(mint({ email: 'gone@example.test' }));
    check('deleted account refused (403), no cookie', r.status === 403 && !/byn_token=/.test(r.cookie), JSON.stringify(r));

    console.log('\n--- forged / invalid tokens (all 401, nothing created) ---');
    const before = users.size;
    r = await g(mint({ email: 'evil1@example.test' }, { key: attacker.privateKey }), { age_confirmed: true });
    check('signed with an unpublished key', r.status === 401 && r.body?.code === 'GOOGLE_INVALID', JSON.stringify(r.body));
    r = await g(mint({ email: 'evil2@example.test', aud: 'someone-else.apps.googleusercontent.com' }), { age_confirmed: true });
    check('wrong audience (another app\'s token)', r.status === 401, JSON.stringify(r.body));
    r = await g(mint({ email: 'evil3@example.test', iss: 'https://evil.example' }), { age_confirmed: true });
    check('wrong issuer', r.status === 401, JSON.stringify(r.body));
    r = await g(mint({ email: 'evil4@example.test', iat: now() - 7200, exp: now() - 3600 }), { age_confirmed: true });
    check('expired token', r.status === 401, JSON.stringify(r.body));
    r = await g(mint({ email: 'evil5@example.test', email_verified: false }), { age_confirmed: true });
    check('unverified Google email', r.status === 401 && r.body?.code === 'GOOGLE_EMAIL_UNVERIFIED', JSON.stringify(r.body));
    r = await g(jwt.sign({ iss: 'https://accounts.google.com', aud: AUD, email: 'evil6@example.test', email_verified: true, exp: now() + 600 }, 'shared-secret', { algorithm: 'HS256', keyid: KID }), { age_confirmed: true });
    check('HS256 token (algorithm confusion)', r.status === 401, JSON.stringify(r.body));
    r = await g(mint({ email: 'evil7@example.test' }, { kid: 'unknown-kid' }), { age_confirmed: true });
    check('unknown key id', r.status === 401, JSON.stringify(r.body));
    r = await g('not-a-jwt', { age_confirmed: true });
    check('garbage credential', r.status === 401 || r.status === 400, JSON.stringify(r.body));
    r = await call('POST', '/api/auth/google', { age_confirmed: true });
    check('missing credential is 400', r.status === 400, JSON.stringify(r.body));
    check('no account was created by any invalid token', users.size === before, `${before} -> ${users.size}`);
    const hits = fs.existsSync(jwksHits) ? fs.readFileSync(jwksHits, 'utf8').trim().split('\n').length : 0;
    check('Google keys are cached (unknown kid refetches at most once a minute)', hits >= 1 && hits <= 2, `${hits} fetches`);

    console.log('\n--- referral ---');
    const refId = 'abcdef12-0000-4000-8000-000000000001';
    users.set(refId, { id: refId, email: 'referrer@example.test', name: 'R', email_verified: true, banned: false, role: 'user', password: '$2a$12$x' });
    r = await g(mint({ email: 'referred@example.test', name: 'Ref Erred' }), { age_confirmed: true, ref_code: 'abcdef12' });
    const referred = byEmail('referred@example.test');
    check('ref_code attributes the new account to the referrer', r.status === 200 && referred?.referred_by === refId && acquisitions.some(a => a.user_id === referred.id && a.referral === refId), JSON.stringify(referred?.referred_by));
  } finally {
    child.kill();
    await new Promise(r => db.close(r));
    await sleep(300);
    for (const d of [tmp, cwd]) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* temp only */ } }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail);
}
main().catch(e => { console.error(e); process.exit(99); });
