// Test: sending email (email.js) and the limits that protect the daily allowance (server.js emailBudgetLeft()).
//
// Invariants enforced here:
//   * With BREVO_API_KEY set, email goes to Brevo in its format, and Resend is not used.
//   * A refused request (too soon, too many) never uses up the shared allowance; a sent email always does.
//   * When the allowance for sign-in emails is spent, nothing more is sent.
//   * An address whose domain doesn't exist is never sent to. A name can't carry a link or markup.
//
// Runs like test-sign-in-codes.mjs: the REAL server.js, a throwaway PostgreSQL, no outside connections.
// Requires (test-only): npm install --no-save embedded-postgres pg

import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { greetingName } from './email.js';
import { makeTranslator } from './postgrest-test-translator.mjs';

let EmbeddedPostgres, pg;
try { EmbeddedPostgres = (await import('embedded-postgres')).default; pg = (await import('pg')).default; }
catch { console.error('This test needs: npm install --no-save embedded-postgres pg'); process.exit(2); }

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js');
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
  id text PRIMARY KEY, email text UNIQUE, password text, name text NOT NULL DEFAULT '', role text DEFAULT 'user', premium boolean DEFAULT false, premium_expires_at timestamptz,
  banned boolean DEFAULT false, deleted_at timestamptz, deletion_scheduled_at timestamptz, email_verified boolean DEFAULT false, onboarding_stage text, password_changed_at timestamptz,
  otp_code text, otp_expires_at timestamptz, otp_last_sent_at timestamptz, otp_hour_count int DEFAULT 0, otp_hour_window_start timestamptz, otp_day_count int DEFAULT 0, otp_day_window_start timestamptz,
  email_suppressed boolean DEFAULT false, email_suppressed_reason text, email_suppressed_at timestamptz,
  last_active timestamptz DEFAULT now(), created_at timestamptz DEFAULT now());`;

let child, epg, pool, out = '';
async function main() {
  console.log('\n--- names in emails ---');
  const plain = ['Asha Rao', "Zoë O'Neil", 'J. R. Smith', '李小龙'];
  check('an ordinary name is kept', plain.every(n => greetingName(n) === n), plain.map(greetingName));
  check('a name with a link or markup is not', ['Win at evil.com', 'http://x', 'www.x', '<b>hi</b>', 'a@b.co', 'x'.repeat(61), '', null].every(n => greetingName(n) === 'there'));

  const pgPort = await freePort();
  epg = new EmbeddedPostgres({ databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), 'byn-mail-pg-')), user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn');
  pool = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database: 'byn', max: 8 }); pool.on('error', () => {});
  await pool.query(DDL);
  const T = makeTranslator(pool); await new Promise(r => T.server.listen(0, '127.0.0.1', r));

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-mail-')), mailFile = path.join(cwd, 'mail'), stub = path.join(cwd, 'stub.cjs');
  fs.writeFileSync(stub, `const fs = require('fs'), Module = require('module'), orig = Module._load;
Module._load = function (request) {
  if (request === 'resend') return { Resend: class { constructor() { throw new Error('Resend must not be used'); } } };
  return orig.apply(this, arguments); };
const failing = code => { throw Object.assign(new Error(code), { code }); };
require('dns').promises.resolveMx = async d => d === 'no-such.test' ? failing('ENOTFOUND') : d === 'slow.test' ? failing('ETIMEOUT') : [{ exchange: 'mx', priority: 1 }];
const real = globalThis.fetch, reply = (status, body) => new Response(JSON.stringify(body), { status });
globalThis.fetch = async (u, o) => { const s = String(u && u.url || u);
  if (s === 'https://api.brevo.com/v3/smtp/email') {
    const m = JSON.parse(o.body); fs.appendFileSync(${JSON.stringify(mailFile)}, JSON.stringify({ ...m, key: o.headers['api-key'] }) + '\\n');
    if (/^bad/.test(m.to[0].email)) return reply(400, { code: 'invalid_parameter', message: 'email is not valid in to' });
    if (/^off/.test(m.to[0].email)) return reply(401, { code: 'unauthorized', message: 'Key not found' });
    return reply(201, { messageId: '<1>' }); }
  if (new URL(s).hostname !== '127.0.0.1') throw new Error('test netguard: blocked'); return real(u, o); };`);
  const port = await freePort();
  child = spawn(process.execPath, ['-r', stub, APP], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${T.server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', ADMIN_EMAILS: 'boss@example.test',
    BREVO_API_KEY: 'brevo-stub', RESEND_API_KEY: 'old-stub', OTP_GLOBAL_HOURLY_BUDGET: '6', PORT: String(port) } });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  let exited = false; child.on('exit', () => { exited = true; });
  await waitFor(() => /Server on port/.test(out) || exited, 300000); // generous: a cold start on a busy disk is slow
  check('server booted with Brevo and not Resend', !exited && /Server on port/.test(out), out.slice(-400));

  let ip = 0;
  const ask = async (id, from = `10.7.0.${++ip}`) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/auth/send-otp`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from,
      Authorization: `Bearer ${jwt.sign({ id, email: 'x@example.test', name: 'T' }, JWT_SECRET, { expiresIn: '1h' })}` } });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const mk = async (email, name = 'Asha Rao') => { const id = crypto.randomUUID(); await pool.query('INSERT INTO users (id,email,name,password) VALUES ($1,$2,$3,$4)', [id, email, name, 'h']); return id; };
  const suppressed = async id => (await pool.query('SELECT email_suppressed FROM users WHERE id=$1', [id])).rows[0].email_suppressed;
  const sent = () => (fs.existsSync(mailFile) ? fs.readFileSync(mailFile, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []);

  console.log('\n--- what is sent ---'); // the number is how many of the six allowed emails are used
  const asha = await mk('asha@example.test'); let r = await ask(asha); const m = sent()[0]; // 1
  check('it goes out in Brevo\'s format', r.status === 200 && m?.key === 'brevo-stub' && m.to[0].email === 'asha@example.test' && m.sender.email === 'noreply@buildyournetwork.online'
    && m.sender.name === 'Build Your Network' && /^\d{6} is your/.test(m.subject) && /Hi Asha Rao,/.test(m.htmlContent), [r, m]);
  const bad = await mk('bad@example.test'); r = await ask(bad); // 2
  check('an address Brevo rejects is remembered', r.status !== 200 && await suppressed(bad), r);
  const off = await mk('off@example.test'); r = await ask(off); // 3
  check('a problem with our own account is not blamed on the member', r.status === 503 && !(await suppressed(off)), r);
  r = await ask(await mk('a@slow.test')); // 4
  check('a domain lookup that merely fails doesn\'t stop anyone', r.status === 200, r);
  const none = await mk('a@no-such.test'), before = sent().length; r = await ask(none); // 5
  check('a domain that doesn\'t exist is never sent to', r.status !== 200 && sent().length === before && await suppressed(none), r);

  console.log('\n--- the shared allowance ---');
  for (let i = 0; i < 4; i++) r = await ask(asha);
  check('asking again too soon is refused', r.status === 429 && sent().length === before, r);
  r = await ask(await mk('ben@example.test')); // 6
  check('...and didn\'t use up anyone else\'s email', r.status === 200 && sent().length === before + 1, r);
  r = await ask(await mk('cy@example.test'));
  check('once it is spent, nothing more is sent', r.status === 503 && sent().length === before + 1, r);
  const same = []; for (let i = 0; i < 7; i++) same.push((await ask(await mk(`n${i}@example.test`), '10.8.0.1')).status);
  check('one network gets six requests an hour', same.slice(0, 6).every(s => s === 503) && same[6] === 429, same);

  T.server.close();
}

main().catch(e => { fail++; console.error('TEST CRASHED', e, out.slice(-800)); }).finally(async () => {
  child?.kill(); await pool?.end().catch(() => {}); await Promise.race([epg?.stop().catch(() => {}), sleep(8000)]);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
