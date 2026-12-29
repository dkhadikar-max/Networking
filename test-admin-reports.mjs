// Test: GET /api/admin/reports, the list behind the admin page's Reports tab.
//
// Invariants enforced here:
//   * Only a signed-in administrator can read reports; everyone else gets no report data at all.
//   * Member, illegal-content and Circle post reports all appear, newest first, naming both sides.
//   * A deleted account or post still leaves its report readable, without the placeholder address.
//   * A failed query answers 500. It never looks like "no reports".
//   * A ban made from the list shows on the list.
//
// How it runs (nothing can touch production): the REAL server.js against a PostgREST-compatible translator over
// a REAL PostgreSQL (embedded-postgres); empty cwd (no .env), whitelisted env, outside addresses refused.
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

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js');
const JWT_SECRET = 'test-only-jwt-secret';
let pass = 0, fail = 0;
const check = (label, cond, detail) => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : `  ${JSON.stringify(detail)?.slice(0, 500)}`}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const DDL = `
CREATE TABLE users (id text PRIMARY KEY, email text, name text, role text DEFAULT 'user', banned boolean DEFAULT false, deleted_at timestamptz,
  premium boolean DEFAULT false, premium_expires_at timestamptz, password_changed_at timestamptz, onboarding_stage text DEFAULT 'complete', email_verified boolean DEFAULT true,
  last_active timestamptz, created_at timestamptz DEFAULT now());
CREATE TABLE reports (id text PRIMARY KEY, from_user text NOT NULL, target_id text NOT NULL, reason text NOT NULL, type text, created_at timestamptz DEFAULT now());
CREATE TABLE circle_posts (id text PRIMARY KEY, user_id text NOT NULL, text text, created_at timestamptz DEFAULT now());
CREATE TABLE circle_post_reports (id text PRIMARY KEY, post_id text NOT NULL, from_user text NOT NULL, reason text, created_at timestamptz DEFAULT now());
CREATE TABLE audit_logs (id bigserial PRIMARY KEY, admin_id text NOT NULL, action text NOT NULL, target_id text, created_at timestamptz DEFAULT now());
`;

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-reports-')); // empty: no .env to load
const pgPort = await freePort(), port = await freePort();
const epg = new EmbeddedPostgres({ databaseDir: path.join(cwd, 'pg'), user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
let child, pool, T, out = '';
try {
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn');
  pool = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database: 'byn' }); pool.on('error', () => {});
  await pool.query(DDL);
  T = makeTranslator(pool); await new Promise(r => T.server.listen(0, '127.0.0.1', r));

  const stub = path.join(cwd, 'stub.cjs');
  fs.writeFileSync(stub, `const real = globalThis.fetch; globalThis.fetch = (u, o) => { const s = String(u && u.url || u);
    if (new URL(s).hostname !== '127.0.0.1') throw new Error('test netguard: blocked ' + s); return real(u, o); };`);
  child = spawn(process.execPath, ['-r', stub, APP], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${T.server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', BASE_URL: 'https://byn.test', PORT: String(port) } });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  // Generous: a cold start on a busy computer is slow.
  for (const end = Date.now() + 300000;!/Server on port/.test(out) && child.exitCode === null && Date.now() < end;) await sleep(150);
  check('server started', /Server on port/.test(out), out.slice(-400));

  const mk = async (name, extra = {}) => { const row = { id: crypto.randomUUID(), name, email: `${name.toLowerCase()}@example.test`, ...extra }, k = Object.keys(row); await pool.query(`INSERT INTO users (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)})`, Object.values(row)); return row.id; };
  const call = async (id, p = '/api/admin/reports', method = 'GET', body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'Content-Type': 'application/json', ...(id ? { Authorization: `Bearer ${jwt.sign({ id }, JWT_SECRET)}` } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ago = m => new Date(Date.now() - m * 60000).toISOString();
  const boss = await mk('Boss', { role: 'admin' }), exBoss = await mk('Exboss', { role: 'admin', banned: true });
  const ann = await mk('Ann'), bob = await mk('Bob'), gone = await mk('Deleted User', { email: 'deleted-x@deleted.example.test', deleted_at: ago(1) });

  const empty = await call(boss);
  check('no reports: an empty list', empty.status === 200 && empty.body.reports.length === 0 && empty.body.truncated === false, empty);

  await pool.query(`INSERT INTO circle_posts (id,user_id,text) VALUES ('p1',$1,'Buy now')`, [bob]);
  const evil = '<img src=x onerror=alert(1)>';
  await pool.query(`INSERT INTO reports VALUES ('r1',$1,$2,$3,NULL,$4), ('r2',$1,$2,'[DSA:Fraud] scam','illegal_content',$5), ('r3',$6,$2,'Spam or scam',NULL,$7)`, [ann, bob, evil, ago(40), ago(10), gone, ago(30)]);
  await pool.query(`INSERT INTO circle_post_reports VALUES ('c1','p1',$1,NULL,$2), ('c2','missing',$1,'Spam or scam',$3)`, [ann, ago(20), ago(50)]);

  for (const [who, id, status] of [['signed out', null, 401], ['an ordinary member', ann, 403], ['a banned administrator', exBoss, 403]]) {
    const r = await call(id); check(`${who} is refused (${status}) and gets no data`, r.status === status && !('reports' in (r.body || {})), r);
  }

  let { status, body } = await call(boss);
  const by = Object.fromEntries((body?.reports || []).map(r => [r.id, r]));
  check('every kind is listed, newest first', status === 200 && body.reports.map(r => r.id).join() === 'r2,c1,r3,r1,c2', body);
  check('kinds are told apart', by.r1.kind === 'member' && by.r2.kind === 'illegal_content' && by.c1.kind === 'post', by);
  check('both sides are named', by.r1.reporter.name === 'Ann' && by.r1.reported.id === bob && by.r1.reported.email === 'bob@example.test', by.r1);
  check('a post report shows the post and its author', by.c1.post_text === 'Buy now' && by.c1.reported.id === bob && by.c1.reason === null, by.c1);
  check('a report on a missing post stays readable', by.c2.post_text === null && by.c2.reported === null && by.c2.reporter.name === 'Ann', by.c2);
  check('a deleted reporter is marked, without an address', by.r3.reporter.deleted === true && by.r3.reporter.email === null, by.r3);
  check('report text is returned as written (the page escapes it)', by.r1.reason === evil, by.r1);
  check('only the needed fields about people are sent', Object.keys(by.r1.reported).sort().join() === 'banned,deleted,email,id,is_admin,name', by.r1.reported);

  // A post report is also filed in `reports`: one line while both exist, and the copy once the post is deleted.
  await pool.query(`INSERT INTO reports VALUES ('copy1',$1,$2,'Circles post p1 (no reason given): "Buy now"',NULL,$3), ('copy2',$4,$2,'Circles post p0 (Spam): "Old"',NULL,$3)`, [ann, bob, ago(20), boss]);
  ({ body } = await call(boss));
  const ids = body.reports.map(r => r.id);
  check('a post report is listed once, and stays listed after its post is deleted', ids.includes('c1') && !ids.includes('copy1') && ids.includes('copy2'), ids);
  await pool.query(`DELETE FROM reports WHERE id LIKE 'copy%'`);

  const ban = await call(boss, '/api/admin/ban', 'POST', { targetId: bob, banned: true });
  ({ body } = await call(boss));
  check('a ban shows on the list', ban.status === 200 && body.reports.find(r => r.id === 'r1').reported.banned === true, ban);

  for (const table of ['reports', 'circle_post_reports', 'circle_posts']) {
    T.failNext.add(`GET ${table}`); const r = await call(boss); T.failNext.delete(`GET ${table}`);
    check(`${table} unreadable: 500, not an empty list`, r.status === 500 && !('reports' in (r.body || {})), r);
  }

  await pool.query(`INSERT INTO reports SELECT 'x'||n, $1, $2, 'many', NULL, now() - interval '1 day' FROM generate_series(1,250) n`, [ann, bob]);
  ({ status, body } = await call(boss));
  check('a long list is capped and says so', status === 200 && body.truncated === true && body.reports.length === 202 && body.reports[0].id === 'r2', [status, body?.reports?.length]);
} catch (e) { check('test ran to the end', false, e.stack); console.log(out.slice(-600)); }
finally {
  if (child && child.exitCode === null) { const gone = new Promise(r => child.once('exit', r)); child.kill(); await Promise.race([gone, sleep(5000)]); }
  T?.server.closeAllConnections(); T?.server.close();
  await pool?.end().catch(() => {}); await epg.stop().catch(() => {});
  try { fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* temp only */ }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
