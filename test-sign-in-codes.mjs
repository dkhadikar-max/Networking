// Test: the 6-digit codes used to sign in, confirm an email and reset a password (server.js checkOtp()).
//
// Invariants enforced here:
//   * The database never holds a code itself, only a keyed hash that is tied to one account.
//   * Each code allows five tries, also when guesses arrive at the same time or from different networks.
//   * A code works once. A new code starts with fresh tries.
//   * Without a session, "no such account", "wrong", "expired" and "out of tries" all get the same answer.
//   * If the try can't be counted, the code is not accepted.
//
// How it runs (nothing can touch production): the REAL server.js against a PostgREST-compatible translator over a
// REAL PostgreSQL (embedded-postgres); empty cwd (no .env), whitelisted env, email goes to a file, outside
// addresses are refused.
// Requires (test-only): npm install --no-save embedded-postgres pg
// Standalone script (repo convention); exit code 1 if any check failed.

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
const APP = path.join(here, 'server.js');
const JWT_SECRET = 'test-only-jwt-secret';
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(typeof detail === 'string' ? detail : JSON.stringify(detail) ?? '').slice(0, 500)}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); s.on('error', reject); });
async function waitFor(fn, ms = 10000, step = 50) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(step); } }

const DDL = `
CREATE TABLE users (
  id text PRIMARY KEY, email text UNIQUE, password text, name text NOT NULL DEFAULT '', bio text DEFAULT '', headline text DEFAULT '', profession text, photos jsonb DEFAULT '[]', linkedin text DEFAULT '',
  location text DEFAULT '', skills jsonb DEFAULT '[]', interests jsonb DEFAULT '[]', intent text, role text DEFAULT 'user',
  premium boolean DEFAULT false, premium_expires_at timestamptz, trust_score int DEFAULT 10, profile_score int DEFAULT 30, referred_by text,
  is_profile_complete boolean DEFAULT false, banned boolean DEFAULT false, deleted_at timestamptz, deletion_scheduled_at timestamptz,
  failed_login_attempts int DEFAULT 0, lockout_until timestamptz, email_verified boolean DEFAULT false, onboarding_stage text, password_changed_at timestamptz, push_token text,
  otp_code text, otp_expires_at timestamptz, otp_last_sent_at timestamptz, otp_hour_count int DEFAULT 0, otp_hour_window_start timestamptz, otp_day_count int DEFAULT 0, otp_day_window_start timestamptz,
  email_suppressed boolean DEFAULT false, email_suppressed_reason text, email_suppressed_at timestamptz, magic_link_token_hash text, magic_link_used_at timestamptz,
  last_active timestamptz DEFAULT now(), created_at timestamptz DEFAULT now());`;

let child, epg, pool, out = '';
async function main() {
  const pgPort = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), 'byn-otp-pg-')), user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn');
  pool = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database: 'byn', max: 8 }); pool.on('error', () => {});
  await pool.query(DDL);
  const T = makeTranslator(pool); await new Promise(r => T.server.listen(0, '127.0.0.1', r));

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-otp-')), mailFile = path.join(cwd, 'mail'), stub = path.join(cwd, 'stub.cjs');
  fs.writeFileSync(stub, `const Module = require('module'), orig = Module._load;
Module._load = function (request) {
  if (request === 'resend') return { Resend: class { constructor() { this.emails = { send: async m => { require('fs').appendFileSync(${JSON.stringify(mailFile)}, JSON.stringify(m) + '\\n'); return { data: { id: 'stub' }, error: null }; } }; } } };
  return orig.apply(this, arguments); };
const real = globalThis.fetch;
globalThis.fetch = (u, o) => { if (new URL(String(u && u.url || u)).hostname !== '127.0.0.1') throw new Error('test netguard: blocked'); return real(u, o); };`);
  const port = await freePort();
  child = spawn(process.execPath, ['-r', stub, APP], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${T.server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', ADMIN_EMAILS: 'boss@example.test', RESEND_API_KEY: 'stub', PORT: String(port) } });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  let exited = false; child.on('exit', () => { exited = true; });
  await waitFor(() => /Server on port/.test(out) || exited, 300000); // generous: a cold start on a busy disk is slow
  check('server booted', !exited && /Server on port/.test(out), out.slice(-400));

  let ip = 0; // every request comes from its own address, so only the per-code limit can stop it
  const post = async (p, body, id) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.6.${Math.floor(++ip / 250)}.${ip % 250 + 1}`,
      ...(id ? { Authorization: `Bearer ${jwt.sign({ id, email: 'x@example.test', name: 'T' }, JWT_SECRET, { expiresIn: '1h' })}` } : {}) } });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const row = async id => (await pool.query('SELECT * FROM users WHERE id=$1', [id])).rows[0];
  const mk = async name => { const id = crypto.randomUUID(); await pool.query('INSERT INTO users (id,email,name,password,onboarding_stage) VALUES ($1,$2,$3,$4,$5)', [id, `${name}@example.test`, name, 'old-hash', 'complete']); return { id, email: `${name}@example.test` }; };
  const mails = to => (fs.existsSync(mailFile) ? fs.readFileSync(mailFile, 'utf8').split('\n').slice(0, -1).map(l => JSON.parse(l)) : []).filter(m => m.to === to);
  const send = async (u, p = '/api/auth/passwordless/otp/request') => {
    const n = mails(u.email).length; await pool.query('UPDATE users SET otp_last_sent_at=NULL WHERE id=$1', [u.id]); // skip the one-minute wait
    await post(p, { email: u.email }, p.endsWith('send-otp') ? u.id : undefined);
    await waitFor(() => mails(u.email).length > n);
    return /\d{6}/.exec(mails(u.email).at(-1)?.subject)?.[0];
  };
  const other = code => String((Number(code) - 100000 + 1) % 900000 + 100000);
  const VERIFY = '/api/auth/passwordless/otp/verify', verify = (u, code) => post(VERIFY, { email: u.email, code });

  console.log('\n--- signing in with a code ---');
  const asha = await mk('asha'); let code = await send(asha), db = await row(asha.id);
  check('the code arrives by email', /^\d{6}$/.test(code || ''), out.slice(-400));
  check('the database holds only a hash of it', /^0:[0-9a-f]{64}$/.test(db.otp_code) && !db.otp_code.includes(code), db.otp_code);
  check('...not a plain hash anyone could look up', !db.otp_code.includes(crypto.createHash('sha256').update(code).digest('hex')));
  check('the server log doesn\'t have it either', !out.includes(code));
  const wrong = await verify(asha, other(code));
  check('a wrong code is refused and counted', wrong.status === 400 && (await row(asha.id)).otp_code.startsWith('1:'), wrong);
  let r = await verify(asha, ` ${code} `);
  check('the right one signs in and confirms the email', r.status === 200 && jwt.decode(r.body.token)?.id === asha.id && (await row(asha.id)).email_verified === true, r);
  check('no code or hash is sent back', !JSON.stringify(r.body).includes('otp'), r.body);
  check('it works only once', (await verify(asha, code)).status === 400 && (await row(asha.id)).otp_code === null);

  console.log('\n--- five tries ---');
  const ben = await mk('ben'); code = await send(ben);
  for (let i = 0; i < 5; i++) await verify(ben, other(code));
  const spent = await verify(ben, code);
  check('after five wrong tries even the right code is refused', spent.status === 400 && !(await row(ben.id)).email_verified, spent);
  const code2 = await send(ben);
  check('a new code works', (await verify(ben, code2)).status === 200);
  const cy = await mk('cy'); code = await send(cy);
  await Promise.all(Array.from({ length: 30 }, () => verify(cy, other(code))));
  const tries = Number((await row(cy.id)).otp_code.split(':')[0]);
  check('30 guesses at once count as at most five tries', tries >= 1 && tries <= 5, tries);
  const [a, b] = [await mk('dee'), await mk('eli')]; await send(a); await send(b);
  await pool.query('UPDATE users SET otp_code=(SELECT otp_code FROM users WHERE id=$1) WHERE id=$2', [a.id, b.id]);
  check('a stored hash is useless on another account', (await verify(b, /\d{6}/.exec(mails(a.email).at(-1).subject)[0])).status === 400);

  console.log('\n--- one answer for every failure ---');
  const fay = await mk('fay'); code = await send(fay); await pool.query('UPDATE users SET otp_expires_at=now() - interval \'1 second\' WHERE id=$1', [fay.id]);
  const expired = await verify(fay, code), nobody = await verify({ email: 'nobody@example.test' }, '123456');
  check('an expired code is refused', expired.status === 400);
  check('wrong, spent, expired and no account look the same', [wrong, spent, expired, nobody].every(x => x.status === 400 && JSON.stringify(x.body) === JSON.stringify(nobody.body)), [wrong, spent, expired, nobody]);
  const gus = await mk('gus'); await pool.query('UPDATE users SET otp_code=\'123456\', otp_expires_at=now() + interval \'5 minutes\' WHERE id=$1', [gus.id]);
  check('a code stored the old way is not accepted', (await verify(gus, '123456')).status === 400);
  code = await send(gus); T.failNext.add('PATCH users'); r = await verify(gus, code); T.failNext.clear();
  check('if the try can\'t be counted, nobody gets in', r.status === 503 && !(await row(gus.id)).email_verified, r);

  console.log('\n--- confirming an email while signed in ---');
  const hal = await mk('hal'); code = await send(hal, '/api/auth/send-otp');
  r = await post('/api/auth/verify-otp', { code: other(code) }, hal.id);
  check('a wrong code says so', r.status === 400 && r.body.error === 'Incorrect code', r);
  r = await post('/api/auth/verify-otp', { code }, hal.id);
  check('the right one confirms the email', r.status === 200 && (await row(hal.id)).email_verified === true && (await row(hal.id)).otp_code === null, r);
  r = await post('/api/auth/verify-otp', { code }, hal.id);
  check('a used one asks for a new code', r.status === 400 && /Request a new one/.test(r.body.error), r);

  console.log('\n--- resetting a password ---');
  const ida = await mk('ida'), reset = c => post('/api/auth/reset-password', { email: ida.email, code: c, newPassword: 'a-new-password' }); code = await send(ida, '/api/auth/forgot-password');
  for (let i = 0; i < 5; i++) await reset(other(code));
  r = await reset(code);
  check('five wrong tries block the reset', r.status === 400 && (await row(ida.id)).password === 'old-hash', r);
  r = await reset(await send(ida, '/api/auth/forgot-password'));
  check('a new code resets it', r.status === 200 && (await row(ida.id)).password !== 'old-hash' && (await row(ida.id)).otp_code === null, r);

  console.log('\n--- how long a sign-in lasts (the phone app, 2026-12-30) ---');
  const call = async (p, { body, headers = {} }) => { const res = await fetch(`http://127.0.0.1:${port}${p}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.7.0.${++ip % 250 + 1}`, ...headers } }); return { status: res.status, body: await res.json().catch(() => null), renewed: res.headers.get('x-session-token') }; };
  const days = t => { const c = jwt.verify(t, JWT_SECRET); return (c.exp - c.iat) / 86400; }, app = { 'X-BYN-App': '1' };
  const signIn = async (u, headers) => (await call(VERIFY, { body: { email: u.email, code: await send(u) }, headers })).body?.token;
  const jo = await mk('jo'), boss = await mk('boss'), kim = await mk('kim'); await pool.query("UPDATE users SET role='admin' WHERE id=$1", [kim.id]);
  const web = await signIn(jo, {}), phone = await signIn(jo, app);
  check('website 24 hours, app 30 days', days(web) === 1 && days(phone) === 30, [days(web), days(phone)]);
  check('an admin gets 24 hours in the app too, by role or by address', days(await signIn(kim, app)) === 1 && days(await signIn(boss, app)) === 1);
  r = await call('/api/me', { headers: { ...app, Authorization: `Bearer ${phone}` } });
  check('opening the app renews it', r.status === 200 && !!r.renewed && days(r.renewed) === 30 && !JSON.stringify(r.body).includes(r.renewed), r);
  r = await call('/api/me', { headers: { ...app, Cookie: `byn_token=${web}` } });
  check('a script on the website can\'t read its cookie\'s session by posing as the app', r.status === 200 && r.renewed === null, r);
  r = await call('/api/me', { headers: { ...app, Cookie: `byn_token=${web}`, Authorization: 'Bearer ' } });
  check('...nor with an empty token', r.renewed === null, r);
  check('the website is told nothing new', (await call('/api/me', { headers: { Authorization: `Bearer ${web}` } })).renewed === null);
  const lia = await mk('lia'), old = await signIn(lia, app); await pool.query('UPDATE users SET deleted_at=now() WHERE id=$1', [lia.id]);
  check('a deleted account\'s app sign-in stops working', (await call('/api/me', { headers: { ...app, Authorization: `Bearer ${old}` } })).status === 401);
  const max = await mk('max'), long = await signIn(max, app); await pool.query('UPDATE users SET password_changed_at=now() + interval \'2 seconds\' WHERE id=$1', [max.id]);
  check('changing the password ends it', (await call('/api/me', { headers: { ...app, Authorization: `Bearer ${long}` } })).status === 401);

  T.server.close();
}

main().catch(e => { fail++; console.error('TEST CRASHED', e, out.slice(-800)); }).finally(async () => {
  child?.kill(); await pool?.end().catch(() => {}); await Promise.race([epg?.stop().catch(() => {}), sleep(8000)]);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
