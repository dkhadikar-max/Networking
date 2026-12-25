// Regression test for contact sharing (migrations/028_contact_sharing.sql, server.js "CONTACT SHARING").
//
// Invariants enforced here:
//   * Ask to Share is the default and never discloses anything before approval; only approved fields are
//     disclosed (phone and email independently).
//   * Auto-share is opt-in, discloses only fields that were both requested and enabled; any other requested
//     field waits for approval. Switching back to Ask to Share affects the next request.
//   * Only a match can request: a member of a connection that has not expired (the 24h pending window
//     counts). Outsiders, expired connections, blocks (either way) and banned/deleted accounts are refused.
//   * A declined field cannot be re-requested in the same conversation for 7 days; one pending request per
//     requester per conversation, also under concurrency; two concurrent answers -> exactly one applies.
//   * No contact value ever appears in a profile / connection / connection-list response; values are read
//     live, so removing one withdraws it; block and account deletion remove the contact-sharing rows.
//
// How it runs (nothing can touch production): the REAL server.js (or $SERVER_JS) against a PostgREST-compatible
// translator over a REAL PostgreSQL (embedded-postgres, UTF-8); empty cwd (no .env), whitelisted env.
// Requires (test-only): npm install --no-save embedded-postgres pg
// Standalone script (repo convention); exit code = number of failed checks.

import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

let EmbeddedPostgres, pg;
try { EmbeddedPostgres = (await import('embedded-postgres')).default; pg = (await import('pg')).default; }
catch { console.error('This test needs: npm install --no-save embedded-postgres pg'); process.exit(2); }

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = process.env.SERVER_JS ? path.resolve(process.env.SERVER_JS) : path.join(here, 'server.js');
const JWT_SECRET = 'test-only-jwt-secret';

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(detail ?? '').slice(0, 300)}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); s.on('error', reject); });
async function waitFor(fn, ms = 15000, step = 250) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(step); } }

const DDL = `
CREATE TABLE users (
  id text PRIMARY KEY, email text, password text, name text NOT NULL DEFAULT '', bio text, headline text, photos jsonb DEFAULT '[]', instagram text DEFAULT '', linkedin text DEFAULT '',
  website text DEFAULT '', location text DEFAULT '', lat numeric, lng numeric, remote boolean DEFAULT false, skills jsonb DEFAULT '[]', interests jsonb DEFAULT '[]',
  currently_exploring text DEFAULT '', working_on text DEFAULT '', interested_in text DEFAULT '', intent text, role text DEFAULT 'user',
  premium boolean DEFAULT false, premium_expires_at timestamptz, premium_plan text, premium_since timestamptz, trust_score int DEFAULT 10, profile_score int DEFAULT 30,
  is_profile_complete boolean DEFAULT false, verification jsonb DEFAULT '{"status":"none","confidence":0}', banned boolean DEFAULT false, deleted_at timestamptz,
  email_verified boolean, onboarding_stage text, password_set boolean DEFAULT true, password_changed_at timestamptz, push_token text,
  last_active timestamptz, created_at timestamptz DEFAULT now());
CREATE TABLE swipes (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, direction text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE connections (id text PRIMARY KEY, user1 text NOT NULL, user2 text NOT NULL, created_at timestamptz DEFAULT now(), expires_at timestamptz, first_response_deadline timestamptz,
  user1_responded boolean DEFAULT false, user2_responded boolean DEFAULT false, active boolean DEFAULT false, status text, user1_last_read_at timestamptz, user2_last_read_at timestamptz);
CREATE TABLE messages (id text PRIMARY KEY, connection_id text NOT NULL, sender_id text NOT NULL, text text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE blocks (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE priority_msgs (id text PRIMARY KEY, from_user text NOT NULL, to_user text NOT NULL, text text, month text, read boolean DEFAULT false, created_at timestamptz DEFAULT now());
CREATE TABLE push_subscriptions (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, user_id text NOT NULL, endpoint text NOT NULL, subscription jsonb NOT NULL, created_at timestamptz DEFAULT now());
`;

// ---- PostgREST-compatible translator over the real Postgres (select= lists, and(...) inside or(...)) ----
let pool;
// Test-only interleaving control: connection_id -> async hook run by the translator right BEFORE it executes
// an INSERT into contact_requests for that connection (i.e. after the server's gate, before its insert).
// A hook may mutate the database (simulating a concurrent request) and may return {status, body} to answer
// in place of the insert.
const insertHooks = new Map();
// Test-only fault injection: user ids for which every DELETE on the two contact tables fails (500), as a
// database/network failure would - to exercise cleanup failure and the reconciliation sweep's recovery.
// '*' fails every contact-table DELETE (needed where the delete filters by row id, not user id).
const failContactDeletesFor = new Set();
// Test-only interleaving control: user id -> async hook run when the server READS that user's
// contact_sharing_settings (i.e. after the conversation gate, before the disclosure-time status check).
const settingsReadHooks = new Map();
// Test-only one-shot fault: user ids whose NEXT users read selecting exactly id,banned,deleted_at fails (500).
// That column set is the disclosure-time status read (sharerSettingsForDisclosure); the gate reads
// id,name,banned,deleted_at and the post-write deletion check reads id,deleted_at, so neither is affected.
const failStatusReadFor = new Set();
// Test-only one-shot fault: connection ids whose NEXT contact_requests UPDATE (PATCH) fails (500) - to exercise the
// consent-revert failure path (the server must then remove the request rather than leave a withdrawn grant).
const failRequestPatchFor = new Set();
class PgLike extends Error { constructor(status, code, message) { super(message); this.status = status; this.pgCode = code; } }
const NON_FILTER = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict']);
async function tableCols(table) {
  const r = await pool.query(`SELECT column_name, udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table]);
  return r.rows.length ? new Map(r.rows.map(x => [x.column_name, x.udt_name])) : null;
}
function cond(table, cols, args, col, notFlag, op, val) {
  if (!cols.has(col)) throw new PgLike(400, '42703', `column ${table}.${col} does not exist`);
  const udt = cols.get(col); const q = `"${col}"`; let sql;
  if (op === 'is') sql = `${q} IS ${val === 'null' ? 'NULL' : val === 'true' ? 'TRUE' : 'FALSE'}`;
  else if (op === 'in') { args.push(val.replace(/^\(|\)$/g, '').split(',').map(s => s.replace(/^"|"$/g, ''))); sql = `${q} = ANY($${args.length}::${udt}[])`; }
  else if (['eq', 'neq', 'gt', 'gte', 'lt', 'lte'].includes(op)) { args.push(val); sql = `${q} ${{ eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]} $${args.length}::${udt}`; }
  else throw new PgLike(400, 'PGRST100', `unsupported operator ${op}`);
  return notFlag ? `NOT (${sql})` : sql;
}
function splitTop(s) { const out = []; let depth = 0, cur = ''; for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; } if (cur) out.push(cur); return out; }
function orItem(table, cols, args, item) {
  const g = /^and\((.*)\)$/.exec(item);
  if (g) return '(' + splitTop(g[1]).map(c => orItem(table, cols, args, c)).join(' AND ') + ')';
  const m = /^([a-z_0-9]+)\.(not\.)?([a-z]+)\.(.*)$/.exec(item); if (!m) throw new PgLike(400, 'PGRST100', `bad or() condition ${item}`);
  return cond(table, cols, args, m[1], !!m[2], m[3], m[4]);
}
function where(table, cols, params, args) {
  const parts = [];
  for (const [k, v] of params) {
    if (NON_FILTER.has(k)) continue;
    if (k === 'or') { parts.push('(' + splitTop(v.replace(/^\(|\)$/g, '')).map(c => orItem(table, cols, args, c)).join(' OR ') + ')'); continue; }
    const m = /^(not\.)?([a-z]+)\.(.*)$/.exec(v); if (!m) throw new PgLike(400, 'PGRST100', `bad filter ${k}=${v}`);
    parts.push(cond(table, cols, args, k, !!m[1], m[2], m[3]));
  }
  return parts.length ? 'WHERE ' + parts.join(' AND ') : '';
}
function orderBy(cols, params) {
  const o = params.get('order'); if (!o) return '';
  return 'ORDER BY ' + o.split(',').map(s => { const [c, d] = s.split('.'); if (!cols.has(c)) throw new PgLike(400, '42703', `column ${c} does not exist`); return `"${c}" ${d === 'desc' ? 'DESC' : 'ASC'}`; }).join(', ');
}
function pick(row, selectParam, cols, table) {
  if (!selectParam || selectParam === '*' || selectParam.includes('(')) return row;
  const out = {}; for (const c of selectParam.split(',').map(s => s.trim()).filter(Boolean)) { if (!cols.has(c)) throw new PgLike(400, '42703', `column ${table}.${c} does not exist`); out[c] = row[c]; }
  return out;
}
const translator = http.createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    // One connection per request. The server's fetch (undici) otherwise reuses keep-alive sockets, and on a
    // slow or busy machine a reused socket can be closed under it (ECONNRESET), which the server correctly
    // reports as a database fault - a harness artifact, not a result.
    res.setHeader('Connection', 'close');
    const url = new URL(req.url, 'http://mock'); const table = url.pathname.replace(/^\/rest\/v1\//, '');
    const raw = Buffer.concat(chunks).toString('utf8'); let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    const wantObject = (req.headers.accept || '').includes('vnd.pgrst.object+json'); const prefer = req.headers.prefer || '';
    const send = (status, payload, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(payload === undefined ? undefined : JSON.stringify(payload)); };
    const objectOr406 = list => list.length === 1 ? send(200, list[0]) : send(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: null, hint: null });
    const rpcMatch = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (rpcMatch) {
      const argNames = Object.keys(body || {});
      const placeholders = argNames.map((k, i) => `${k} := $${i + 1}${typeof body[k] === 'number' ? '::int' : typeof body[k] === 'boolean' ? '::boolean' : '::text'}`).join(', ');
      const args = argNames.map(k => body[k]);
      try {
        const result = await pool.query(`SELECT ${rpcMatch[1]}(${placeholders}) AS r`, args);
        return send(200, result.rows[0].r);
      } catch (e) {
        return send(400, { code: e.code || 'XX000', message: e.message, details: e.detail ?? null, hint: e.hint ?? null });
      }
    }
    try {
      const cols = await tableCols(table);
      if (!cols) return req.method === 'GET' || req.method === 'HEAD' ? send(200, [], { 'Content-Range': '*/0' }) : (res.writeHead(req.method === 'POST' ? 201 : 204), res.end());
      const knownCols = payload => { for (const c of Object.keys(payload)) if (!cols.has(c)) throw new PgLike(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`); };
      const cast = (c, v) => cols.get(c) === 'jsonb' ? JSON.stringify(v) : v;
      if (req.method === 'PATCH' && table === 'contact_requests' && failRequestPatchFor.size) {
        const rowId = (/id=eq\.([^&]+)/.exec(decodeURIComponent(url.search)) || [])[1];
        const owner = rowId ? (await pool.query('SELECT connection_id FROM contact_requests WHERE id = $1', [rowId])).rows[0]?.connection_id : null;
        if (owner && failRequestPatchFor.has(owner)) { failRequestPatchFor.delete(owner); return send(500, { code: 'XX000', message: 'injected test failure: request update unavailable', details: null, hint: null }); }
      }
      if (req.method === 'GET' && table === 'users' && url.searchParams.get('select') === 'id,banned,deleted_at') {
        const hit = [...failStatusReadFor].find(id => decodeURIComponent(url.search).includes(id));
        if (hit) { failStatusReadFor.delete(hit); return send(500, { code: 'XX000', message: 'injected test failure: status read unavailable', details: null, hint: null }); }
      }
      if (req.method === 'GET' && table === 'contact_sharing_settings') {
        for (const [id, h] of settingsReadHooks) if (decodeURIComponent(url.search).includes(id)) await h();
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        const args = []; const w = where(table, cols, url.searchParams, args); const ob = orderBy(cols, url.searchParams); const lim = `LIMIT ${Math.min(1000, url.searchParams.get('limit') ? parseInt(url.searchParams.get('limit'), 10) : 1000)}`; // PostgREST db-max-rows cap, as on Supabase
        const rows = (await pool.query(`SELECT to_jsonb(t) AS r FROM "${table}" t ${w} ${ob} ${lim}`, args)).rows.map(r => pick(r.r, url.searchParams.get('select'), cols, table));
        let range = `*/${rows.length}`;
        if (/count=exact/.test(prefer)) range = `*/${Number((await pool.query(`SELECT count(*) c FROM "${table}" t ${w}`, args)).rows[0].c)}`;
        if (wantObject) return objectOr406(rows);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Range': range }); return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(rows));
      }
      if (req.method === 'DELETE' && (table === 'contact_sharing_settings' || table === 'contact_requests')
          && (failContactDeletesFor.has('*') || [...failContactDeletesFor].some(id => decodeURIComponent(url.search).includes(id)))) {
        return send(500, { code: 'XX000', message: 'injected test failure: contact delete unavailable', details: null, hint: null });
      }
      const hook = req.method === 'POST' && table === 'contact_requests' && body && !Array.isArray(body) && insertHooks.get(body.connection_id);
      if (hook) { const answer = await hook(); if (answer) return send(answer.status, answer.body); }
      if (req.method === 'POST' && body && typeof body === 'object') {
        const list = Array.isArray(body) ? body : [body]; list.forEach(knownCols);
        const keys = Object.keys(list[0]); const args = []; const values = list.map(row => `(${keys.map(k => { args.push(cast(k, row[k])); return `$${args.length}${cols.get(k) === 'jsonb' ? '::jsonb' : ''}`; }).join(',')})`).join(',');
        const rows = (await pool.query(`INSERT INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES ${values} RETURNING to_jsonb("${table}") AS r`, args)).rows.map(r => r.r);
        return /return=representation/.test(prefer) ? send(201, rows) : send(201, undefined);
      }
      if (req.method === 'PATCH' && body && typeof body === 'object') {
        knownCols(body); const args = []; const sets = Object.entries(body).map(([k, v]) => { args.push(cast(k, v)); return `"${k}" = $${args.length}${cols.get(k) === 'jsonb' ? '::jsonb' : ''}`; });
        const rows = (await pool.query(`UPDATE "${table}" SET ${sets.join(', ')} ${where(table, cols, url.searchParams, args)} RETURNING to_jsonb("${table}") AS r`, args)).rows.map(r => r.r);
        if (/return=representation/.test(prefer)) return wantObject ? objectOr406(rows) : send(200, rows, { 'Content-Range': `*/${rows.length}` });
        return send(204, undefined, { 'Content-Range': `*/${rows.length}` });
      }
      if (req.method === 'DELETE') { const args = []; await pool.query(`DELETE FROM "${table}" ${where(table, cols, url.searchParams, args)}`, args); return send(204); }
      res.writeHead(204); res.end();
    } catch (e) {
      if (e instanceof PgLike) return send(e.status, { code: e.pgCode, message: e.message, details: null, hint: null });
      send(400, { code: e.code || 'XX000', message: e.message, details: e.detail ?? null, hint: e.hint ?? null });
    }
  });
});

async function main() {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-cs-pg-'));
  const pgPort = await freePort();
  const epg = new EmbeddedPostgres({ databaseDir: dbDir, user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn');
  pool = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database: 'byn', max: 10 });
  const q = (sql, args) => pool.query(sql, args); const one = async (sql, args) => (await q(sql, args)).rows[0];
  await q(DDL);
  await q(fs.readFileSync(path.join(here, 'migrations', '028_contact_sharing.sql'), 'utf8'));
  // and it is idempotent
  await q(fs.readFileSync(path.join(here, 'migrations', '028_contact_sharing.sql'), 'utf8'));

  const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-cs-shared-'));
  const stub = path.join(shared, 'stub-resend.cjs');
  fs.writeFileSync(stub, `const Module = require('module'); const orig = Module._load;
const fs = require('fs'); const LOG = process.env.PUSH_LOG; const rec = o => fs.appendFileSync(LOG, JSON.stringify(o) + '\\n');
Module._load = function (request) {
  if (request === 'resend') { return { Resend: class { constructor() { this.emails = { send: async () => ({ data: { id: 'stub' }, error: null }) }; } } }; }
  // push libraries: recorded to PUSH_LOG, never sent anywhere
  if (request === 'expo-server-sdk') { return { Expo: class { static isExpoPushToken(t) { return typeof t === 'string' && t.startsWith('ExponentPushToken['); } chunkPushNotifications(m) { return [m]; } async sendPushNotificationsAsync(c) { for (const m of c) rec({ kind: 'expo', to: m.to, title: m.title, body: m.body, data: m.data }); return []; } } }; }
  if (request === 'web-push') { return { setVapidDetails() {}, async sendNotification(sub, payload) { rec({ kind: 'web', endpoint: sub.endpoint, ...JSON.parse(payload) }); } }; }
  return orig.apply(this, arguments); };`);
  const pushLog = path.join(shared, 'push.log'); fs.writeFileSync(pushLog, '');
  const pushes = () => fs.readFileSync(pushLog, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  await new Promise(r => translator.listen(0, '127.0.0.1', r)); const dbPort = translator.address().port;
  const port = await freePort(); const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-cs-'));
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${dbPort}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', PORT: String(port), RESEND_API_KEY: 'test-only-resend-key',
    VAPID_PUBLIC_KEY: 'test-only-vapid-public', VAPID_PRIVATE_KEY: 'test-only-vapid-private', PUSH_LOG: pushLog,
    CONTACT_RECONCILE_INTERVAL_MS: '1500' };
  let out = ''; const child = spawn(process.execPath, ['-r', stub, SERVER_JS], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  let exited = null; child.on('exit', c => { exited = c; });
  await waitFor(() => /Server on port/.test(out) || exited !== null, 180000, 200); // slow machines: boot can take minutes
  const base = `http://127.0.0.1:${port}`;
  // Test -> server calls: retry only when the request provably never reached the server (ECONNREFUSED), or
  // for an idempotent GET that was reset. Never re-sends a write that may have been applied.
  const retryFetch = async (method, url, init) => {
    for (let attempt = 0; ; attempt++) {
      try { return await fetch(url, init); }
      catch (e) {
        const code = e?.cause?.code;
        const safe = code === 'ECONNREFUSED' || (method === 'GET' && code === 'ECONNRESET');
        if (!safe || attempt >= 3) throw e;
        await sleep(300 * (attempt + 1));
      }
    }
  };
  const tok = id => jwt.sign({ id, email: `${id}@example.test`, name: 'T' }, JWT_SECRET, { expiresIn: '1h' });
  let ipN = 0;
  const call = async (method, p, as, body) => { const r = await retryFetch(method, base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(as ? { Authorization: `Bearer ${tok(as)}` } : {}), 'X-Forwarded-For': `10.4.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}` }, body: body !== undefined ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };

  const complete = { bio: 'A complete biography text', location: 'Pune', intent: 'explore-network', interests: ['ai', 'design', 'music'], skills: ['react'], linkedin: 'https://linkedin.com/in/x' };
  const mk = async (name) => { const id = crypto.randomUUID(); await q(`INSERT INTO users (id,email,name,bio,location,intent,photos,interests,skills,linkedin,email_verified,onboarding_stage,banned,last_active) VALUES ($1,$2,$3,$4,$5,$6,'[]'::jsonb,$7::jsonb,$8::jsonb,$9,true,'complete',false,now())`,
    [id, `${id}@example.test`, name, complete.bio, complete.location, complete.intent, JSON.stringify(complete.interests), JSON.stringify(complete.skills), complete.linkedin]); return id; };
  let connN = 0;
  // active: both replied (never expires); pending: inside the 24h window; expired: window passed, never active
  const connect = async (a, b, kind = 'active') => { const id = `c-${++connN}`;
    const exp = kind === 'expired' ? `now() - interval '1 hour'` : `now() + interval '24 hours'`;
    await q(`INSERT INTO connections (id,user1,user2,expires_at,active,status) VALUES ($1,$2,$3,${exp},$4,$5)`, [id, a, b, kind === 'active', kind === 'active' ? 'active' : 'pending']); return id; };
  const ask = (as, conn, fields) => call('POST', `/api/contact-requests/${conn}`, as, { fields });
  const list = (as, conn) => call('GET', `/api/contact-requests/${conn}`, as);
  const respond = (as, id, action, fields) => call('POST', `/api/contact-requests/${id}/respond`, as, fields ? { action, fields } : { action });
  const settings = (as, body) => call('PUT', '/api/contact-sharing/settings', as, body);
  const cnt = async (sql, args) => Number((await one(sql, args)).c);

  const PHONE = '+91 98765-43210', PHONE_N = '+919876543210', MAIL = 'Bob.Contact@Example.org', MAIL_N = 'bob.contact@example.org';

  try {
    const booted = /Server on port/.test(out) && exited === null;
    check('server booted', booted, `exit=${exited} log tail: ${out.slice(-300)}`);
    if (!booted) { console.log(`SERVER LOG (boot failed, exit=${exited}):\n${out.slice(-2000) || '(empty)'}`); throw new Error('server.js did not boot - nothing else can run'); }
    const A = await mk('Asker Ana'), B = await mk('Sharer Bob'), C = await mk('Outsider Cy');
    const AB = await connect(A, B);
    // Ana and Bob each have both the mobile app (Expo token) and a web push subscription
    for (const u of [A, B]) {
      await q(`UPDATE users SET push_token=$2 WHERE id=$1`, [u, `ExponentPushToken[${u}]`]);
      await q(`INSERT INTO push_subscriptions (user_id, endpoint, subscription) VALUES ($1, $2, $3::jsonb)`, [u, `https://push.example.test/${u}`, JSON.stringify({ endpoint: `https://push.example.test/${u}`, keys: {} })]);
    }
    const pushFor = (u, kind) => pushes().filter(p => p.kind === kind && (kind === 'web' ? p.endpoint.endsWith(u) : p.to.includes(u)));

    console.log('\n--- settings: defaults, validation, own-only ---');
    let r = await call('GET', '/api/contact-sharing/settings', B);
    check('default is Ask to Share with nothing stored and auto-share off for both fields',
      r.status === 200 && r.body?.mode === 'ask' && r.body.auto_share_phone === false && r.body.auto_share_email === false && r.body.phone === null && r.body.contact_email === null, JSON.stringify(r));
    check('...and the login email is offered only as a pre-fill (contact_email stays null)', r.body?.login_email === `${B}@example.test` && r.body?.contact_email === null, JSON.stringify(r.body));
    check('bad phone -> 400', (await settings(B, { phone: 'call me maybe' })).status === 400);
    check('too-short phone -> 400', (await settings(B, { phone: '12345' })).status === 400);
    check('bad email -> 400', (await settings(B, { contact_email: 'not-an-email' })).status === 400);
    check('bad mode -> 400', (await settings(B, { mode: 'always' })).status === 400);
    check('auto-share phone without a phone -> 400', (await settings(B, { mode: 'auto', auto_share_phone: true })).status === 400);
    check('...and a rejected save stores nothing', (await cnt(`SELECT count(*) c FROM contact_sharing_settings WHERE user_id=$1`, [B])) === 0);
    r = await settings(B, { phone: PHONE, contact_email: MAIL });
    check('saving phone + contact email normalizes both', r.status === 200 && r.body?.phone === PHONE_N && r.body?.contact_email === MAIL_N && r.body?.mode === 'ask', JSON.stringify(r));
    check('phone is stored unverified (phone_verified_at reserved for later)', (await one(`SELECT phone_verified_at v FROM contact_sharing_settings WHERE user_id=$1`, [B])).v === null);

    console.log('\n--- no contact value leaks through any profile / connection response ---');
    const leak = j => { const s = JSON.stringify(j ?? ''); return s.includes(PHONE_N) || s.includes(MAIL_N); };
    const views = [await call('GET', `/api/profiles/${B}`, A), await call('GET', `/api/connections/${AB}`, A), await call('GET', '/api/connections', A)];
    check('profile view, connection detail and connection list all answer 200', views.every(v => v.status === 200), JSON.stringify(views.map(v => v.status)));
    check('...and none of them contains the phone or contact email', views.every(v => !leak(v.body)));

    console.log('\n--- Ask to Share: nothing before approval, only approved fields after ---');
    r = await ask(A, AB, ['phone', 'email']);
    check('request phone + email -> pending, nothing granted', r.status === 200 && r.body?.status === 'pending' && !r.body.granted_phone && !r.body.granted_email, JSON.stringify(r));
    const req1 = r.body?.id;
    await waitFor(() => pushFor(B, 'web').length > 0 && pushFor(B, 'expo').length > 0, 5000, 100);
    let w = pushFor(B, 'web').at(-1), x = pushFor(B, 'expo').at(-1);
    check('recipient gets a WEB push that opens this conversation', w?.data?.screen === 'ChatDetail' && w?.data?.connectionId === AB && /asked for your phone number and email/.test(w?.body || ''), JSON.stringify(w));
    check('...and a MOBILE push with no screen (no dead-end Chat tab) that points to the web',
      x && Object.keys(x.data || {}).length === 0 && /Respond at buildyournetwork\.online/.test(x.body || ''), JSON.stringify(x));
    check('...and no push contains a contact value', !pushes().some(p => leak(p)));
    r = await list(A, AB);
    check('requester sees the pending request with NO values', r.status === 200 && r.body?.length === 1 && !leak(r.body), JSON.stringify(r));
    r = await list(B, AB);
    check('recipient sees it as incoming, with no shared block', r.status === 200 && r.body?.[0]?.direction === 'incoming' && r.body[0].shared === undefined, JSON.stringify(r));
    check('a second request while one is pending -> 409', (await ask(A, AB, ['email'])).status === 409);
    check('the requester cannot answer their own request -> 404', (await respond(A, req1, 'approve')).status === 404);
    check('an outsider cannot answer it -> 404', (await respond(C, req1, 'approve')).status === 404);
    check('malformed approval fields -> 400', (await respond(B, req1, 'approve', ['phone', 'phone', 'email'])).status === 400);
    r = await respond(B, req1, 'approve', ['email']);
    check('recipient approves EMAIL only -> approved, email granted, phone not', r.status === 200 && r.body?.status === 'approved' && r.body.granted_email && !r.body.granted_phone, JSON.stringify(r));
    await waitFor(() => pushFor(A, 'web').length > 0 && pushFor(A, 'expo').length > 0, 5000, 100);
    w = pushFor(A, 'web').at(-1); x = pushFor(A, 'expo').at(-1);
    check('approval notifies the requester: web push opens the conversation, mobile push has no screen and points to the web',
      w?.data?.connectionId === AB && w?.data?.screen === 'ChatDetail' && x && Object.keys(x.data || {}).length === 0 && /View them at buildyournetwork\.online/.test(x.body || ''), JSON.stringify({ w, x }));
    check('...and still carries no contact value', !pushes().some(p => leak(p)));
    r = await list(A, AB);
    check('requester now sees the email and NOT the phone', r.body?.[0]?.shared?.email === MAIL_N && r.body[0].shared.phone === undefined && !JSON.stringify(r.body).includes(PHONE_N), JSON.stringify(r.body));
    check('answering again -> 409', (await respond(B, req1, 'decline')).status === 409);
    check('the phone (left out of the approval) cannot be re-requested right away -> 429', (await ask(A, AB, ['phone'])).status === 429);
    check('the email (already shared) is not asked again -> 409', (await ask(A, AB, ['email'])).status === 409);

    console.log('\n--- decline discloses nothing and is not answered by repeat requests ---');
    const D = await mk('Decliner Dee'); const AD = await connect(A, D);
    await settings(D, { phone: '+1 415 555 0100', contact_email: 'dee@example.org' });
    r = await ask(A, AD, ['phone']);
    r = await respond(D, r.body?.id, 'decline');
    check('decline -> declined', r.status === 200 && r.body?.status === 'declined', JSON.stringify(r));
    r = await list(A, AD);
    check('...and nothing was disclosed', r.body?.[0]?.status === 'declined' && !JSON.stringify(r.body).includes('4155550100'), JSON.stringify(r.body));
    check('re-requesting the declined phone -> 429', (await ask(A, AD, ['phone'])).status === 429);
    r = await ask(A, AD, ['phone', 'email']);
    check('asking phone + email after the decline asks only for the email', r.status === 200 && r.body?.want_email && !r.body.want_phone, JSON.stringify(r));
    await q(`UPDATE contact_requests SET responded_at = now() - interval '8 days' WHERE connection_id=$1 AND status='declined'`, [AD]);
    await respond(D, r.body?.id, 'decline');
    await q(`UPDATE contact_requests SET responded_at = now() - interval '8 days' WHERE connection_id=$1`, [AD]);
    check('after the 7-day cooldown the phone can be asked again', (await ask(A, AD, ['phone'])).status === 200);

    console.log('\n--- approving needs a saved value ---');
    const E = await mk('Empty Eve'); const AE = await connect(A, E);
    r = await ask(A, AE, ['phone']);
    check('approving a field that was not requested (email on a phone-only request) -> 400', (await respond(E, r.body?.id, 'approve', ['email'])).status === 400);
    const r2 = await respond(E, r.body?.id, 'approve');
    check('approve with no phone saved -> 400 naming the missing field, still pending', r2.status === 400 && r2.body?.missing === 'phone' && (await one(`SELECT status FROM contact_requests WHERE id=$1`, [r.body?.id])).status === 'pending', JSON.stringify(r2));

    console.log('\n--- Auto-share: only fields requested AND enabled, the rest wait ---');
    const F = await mk('Auto Fay'); const AF = await connect(A, F);
    r = await settings(F, { mode: 'auto', phone: '+44 20 7946 0958', contact_email: 'fay@example.org', auto_share_phone: true });
    check('Fay opts into Auto-share for phone only', r.status === 200 && r.body?.mode === 'auto' && r.body.auto_share_phone && !r.body.auto_share_email, JSON.stringify(r));
    r = await ask(A, AF, ['phone', 'email']);
    check('request phone + email -> phone granted at once, email awaits approval', r.status === 200 && r.body?.status === 'pending' && r.body.granted_phone && !r.body.granted_email && r.body.shared?.phone === '+442079460958' && r.body.shared.email === undefined, JSON.stringify(r));
    check('...and the email value appears nowhere', !JSON.stringify(r.body).includes('fay@example.org'));
    r = await respond(F, r.body?.id, 'decline');
    r = await list(A, AF);
    check('declining the waiting email keeps the auto-shared phone and still hides the email', r.body?.[0]?.status === 'declined' && r.body[0].shared?.phone === '+442079460958' && !JSON.stringify(r.body).includes('fay@example.org'), JSON.stringify(r.body));
    const G = await mk('Auto Gus'); const AG = await connect(A, G);
    await settings(G, { mode: 'auto', contact_email: 'gus@example.org', auto_share_email: true });
    r = await ask(A, AG, ['email']);
    check('fully covered request -> auto_shared immediately', r.status === 200 && r.body?.status === 'auto_shared' && r.body.shared?.email === 'gus@example.org', JSON.stringify(r));
    const H = await mk('Hal Late'); const HG = await connect(H, G);
    await settings(G, { mode: 'ask' });
    r = await ask(H, HG, ['email']);
    check('after Gus switches back to Ask to Share, the next request waits for approval', r.status === 200 && r.body?.status === 'pending' && !r.body.granted_email && !JSON.stringify(r.body).includes('gus@example.org'), JSON.stringify(r));
    await settings(G, { mode: 'auto', auto_share_email: false });
    const I = await mk('Ivy'); const IG = await connect(I, G);
    r = await ask(I, IG, ['email']);
    check('auto mode with the field disabled -> pending, not shared', r.body?.status === 'pending' && !r.body.granted_email, JSON.stringify(r));

    console.log('\n--- values are live: removing one withdraws it ---');
    await settings(G, { contact_email: '' });
    r = await list(A, AG);
    check('Gus removes his contact email -> Ana\'s card shows it as no longer available (null)', r.body?.[0]?.granted_email && r.body[0].shared?.email === null, JSON.stringify(r.body));
    check('...and removing it turned email auto-share off', (await call('GET', '/api/contact-sharing/settings', G)).body?.auto_share_email === false);

    console.log('\n--- who counts as a match ---');
    check('outsider: list -> 403', (await list(C, AB)).status === 403);
    check('outsider: request -> 403', (await ask(C, AB, ['phone'])).status === 403);
    const J = await mk('Pending Jo'); const AJ = await connect(A, J, 'pending');
    check('a connection still inside its 24h window may request', (await ask(A, AJ, ['email'])).status === 200);
    const K = await mk('Expired Kit'); const AK = await connect(A, K, 'expired');
    check('an expired connection -> 400 Connection expired', (await ask(A, AK, ['email'])).body?.error === 'Connection expired');
    check('...list on it too', (await list(A, AK)).status === 400);
    check('bad fields -> 400', (await ask(A, AJ, ['address'])).status === 400 && (await ask(A, AJ, [])).status === 400 && (await ask(A, AJ, 'phone')).status === 400);
    const L = await mk('Banned Lou'); const AL = await connect(A, L);
    await q(`UPDATE users SET banned=true WHERE id=$1`, [L]);
    check('a banned recipient -> 404', (await ask(A, AL, ['email'])).status === 404);

    console.log('\n--- concurrency ---');
    const M = await mk('Race Mo'); const AM = await connect(A, M);
    await settings(M, { phone: '+61 2 9374 4000', contact_email: 'mo@example.org' });
    const burst = await Promise.all([1, 2, 3, 4, 5].map(() => ask(A, AM, ['phone'])));
    check('5 concurrent requests -> exactly one created, the rest 409', burst.filter(x => x.status === 200).length === 1 && burst.filter(x => x.status === 409).length === 4, JSON.stringify(burst.map(x => x.status)));
    check('...one pending row in the database', (await cnt(`SELECT count(*) c FROM contact_requests WHERE connection_id=$1`, [AM])) === 1);
    const rid = burst.find(x => x.status === 200).body.id;
    const answers = await Promise.all([respond(M, rid, 'approve'), respond(M, rid, 'decline'), respond(M, rid, 'approve')]);
    check('3 concurrent answers -> exactly one applies, the others 409', answers.filter(x => x.status === 200).length === 1 && answers.filter(x => x.status === 409).length === 2, JSON.stringify(answers.map(x => x.status)));

    console.log('\n--- participant validation: a malformed row is never shown or answerable ---');
    const P = await mk('Pat Member'), Qm = await mk('Quinn Member'), O = await mk('Oscar Outsider');
    const PQ = await connect(P, Qm);
    await settings(Qm, { contact_email: 'quinn@example.org' });
    // written straight to the database, as another service-role path could: requester is NOT a member of PQ
    await q(`INSERT INTO contact_requests (id, connection_id, requester_id, recipient_id, want_email, status) VALUES ('forged-1', $1, $2, $3, true, 'pending')`, [PQ, O, Qm]);
    r = await list(Qm, PQ);
    check('the recipient\'s conversation list does not include the forged row', r.status === 200 && !(r.body || []).some(x => x.id === 'forged-1'), JSON.stringify(r));
    r = await list(P, PQ);
    check('...nor does the other member\'s', r.status === 200 && !(r.body || []).some(x => x.id === 'forged-1'), JSON.stringify(r));
    r = await respond(Qm, 'forged-1', 'approve');
    check('answering the forged row -> 404, same as a nonexistent request', r.status === 404 && r.body?.error === 'Request not found', JSON.stringify(r));
    check('...and nothing was granted on it', (await one(`SELECT granted_email g, status s FROM contact_requests WHERE id='forged-1'`)).g === false);
    r = await ask(P, PQ, ['email']);
    check('the forged pending row does not count as P\'s own pending request (P can still ask)', r.status === 200 && r.body?.status === 'pending', JSON.stringify(r));

    console.log('\n--- race guard: an account deleted mid-write never keeps contact rows ---');
    // The auth cache (30 s) still admits a caller whose deleted_at was JUST set; the gate only checks the
    // OTHER account. So the write happens, and only the post-write liveness re-check can catch it - the exact
    // "write landed after the deletion cleanup" interleaving.
    const R1 = await mk('Racing Rae'), R2 = await mk('Steady Sam'); const RR = await connect(R1, R2);
    await settings(R2, { contact_email: 'sam@example.org' });
    check('warm the auth cache for R1 (an ordinary authenticated call)', (await call('GET', '/api/contact-sharing/settings', R1)).status === 200);
    await q(`UPDATE users SET deleted_at = now() WHERE id = $1`, [R1]);
    r = await ask(R1, RR, ['email']);
    check('request by an account deleted mid-flight -> 404', r.status === 404, JSON.stringify(r));
    check('...and the inserted row was taken back out (no request rows for R1)', (await cnt(`SELECT count(*) c FROM contact_requests WHERE requester_id=$1 OR recipient_id=$1`, [R1])) === 0);
    r = await settings(R1, { phone: '+91 90000 00001' });
    check('settings save by an account deleted mid-flight -> 401', r.status === 401, JSON.stringify(r));
    check('...and no settings row (no phone) survives for it', (await cnt(`SELECT count(*) c FROM contact_sharing_settings WHERE user_id=$1`, [R1])) === 0);

    console.log('\n--- race: the conversation is deleted between the gate and the insert (migration 028 FK) ---');
    const X1 = await mk('Xena Gate'), X2 = await mk('Xavi Gate'); const XX = await connect(X1, X2);
    // the connection disappears AFTER the server's gate passed and BEFORE its insert reaches the database
    insertHooks.set(XX, async () => { await q(`DELETE FROM connections WHERE id=$1`, [XX]); return null; });
    r = await ask(X1, XX, ['email']);
    insertHooks.delete(XX);
    check('insert hits the real contact_requests_connection_id_fkey violation -> 404 "User not found" (not 500)', r.status === 404 && r.body?.error === 'User not found', JSON.stringify(r));
    check('...the connection really is gone and no request row exists for it',
      (await cnt(`SELECT count(*) c FROM connections WHERE id=$1`, [XX])) === 0 && (await cnt(`SELECT count(*) c FROM contact_requests WHERE connection_id=$1`, [XX])) === 0);
    // the 404 mapping is NARROW: a 23503 naming any other constraint is unexpected -> logged 500, not 404
    const Y1 = await mk('Yuri Narrow'), Y2 = await mk('Yara Narrow'); const YY = await connect(Y1, Y2);
    insertHooks.set(YY, async () => ({ status: 409, body: { code: '23503', message: 'insert or update on table "contact_requests" violates foreign key constraint "some_unrelated_fkey"', details: null, hint: null } }));
    r = await ask(Y1, YY, ['email']);
    insertHooks.delete(YY);
    check('a 23503 naming an UNRELATED constraint -> 500 (not mistaken for a missing conversation)', r.status === 500, JSON.stringify(r));
    check('...logged as an unexpected create error', /Contact request create error[\s\S]*some_unrelated_fkey/.test(out));
    check('...and no request row was written', (await cnt(`SELECT count(*) c FROM contact_requests WHERE connection_id=$1`, [YY])) === 0);

    console.log('\n--- recovery: a FAILED cleanup is retried by the reconciliation sweep until it succeeds ---');
    const F1 = await mk('Failing Fran'), F2 = await mk('Patient Pia'); const FF = await connect(F1, F2);
    await settings(F1, { phone: '+91 91111 11111', contact_email: 'fran@example.org' });
    await settings(F2, { contact_email: 'pia@example.org' });
    check('setup: F1 has a request in flight', (await ask(F1, FF, ['email'])).status === 200);
    const owed = async id => (await cnt(`SELECT count(*) c FROM contact_sharing_settings WHERE user_id=$1`, [id])) + (await cnt(`SELECT count(*) c FROM contact_requests WHERE requester_id=$1 OR recipient_id=$1`, [id]));
    failContactDeletesFor.add(F1);
    const logMark = out.length;
    r = await call('DELETE', '/api/me', F1);
    check('account deletion still succeeds when the contact cleanup fails (non-fatal, as designed)', r.status === 200, JSON.stringify(r));
    check('...the account IS deleted (deleted_at set)', (await one(`SELECT deleted_at d FROM users WHERE id=$1`, [F1])).d !== null);
    check('...its contact rows are still there (the injected failure) - this is the gap being recovered', (await owed(F1)) === 2, String(await owed(F1)));
    check('...and the failure is logged as owed to the sweep', /contact_sharing_settings cleanup FAILED for [\s\S]*reconciliation sweep will retry/.test(out.slice(logMark)));
    await waitFor(() => /\[ContactReconcile\][^\n]*still failing: 1/.test(out.slice(logMark)), 8000, 200);
    check('while the failure persists, the sweep keeps retrying and reports it as still failing', /\[ContactReconcile\][^\n]*still failing: 1/.test(out.slice(logMark)), out.slice(logMark).slice(-300));
    check('...and the rows are still present (nothing claimed done that is not done)', (await owed(F1)) === 2);
    failContactDeletesFor.delete(F1);
    const recovered = await waitFor(async () => (await owed(F1)) === 0, 8000, 200);
    check('once the failure clears, the sweep removes ALL of the deleted account\'s contact data', recovered && (await owed(F1)) === 0, String(await owed(F1)));
    check('...and leaves the live counterpart\'s own settings alone', (await cnt(`SELECT count(*) c FROM contact_sharing_settings WHERE user_id=$1`, [F2])) === 1);

    console.log('\n--- recovery: the race guard\'s compensating delete fails too, and the sweep still cleans up ---');
    const G1 = await mk('Glitchy Gil'), G2 = await mk('Calm Cy'); const GG = await connect(G1, G2);
    await settings(G2, { contact_email: 'cy@example.org' });
    check('warm the auth cache for G1', (await call('GET', '/api/contact-sharing/settings', G1)).status === 200);
    await q(`UPDATE users SET deleted_at = now() WHERE id = $1`, [G1]);
    failContactDeletesFor.add('*'); // the compensating delete filters by the new row's id, so fail every contact delete
    r = await ask(G1, GG, ['email']);
    check('request by an account deleted mid-flight still answers 404', r.status === 404, JSON.stringify(r));
    check('...but with its compensating delete failing, the row survives for now', (await cnt(`SELECT count(*) c FROM contact_requests WHERE requester_id=$1`, [G1])) === 1);
    failContactDeletesFor.delete('*');
    check('the sweep then removes it', await waitFor(async () => (await cnt(`SELECT count(*) c FROM contact_requests WHERE requester_id=$1`, [G1])) === 0, 8000, 200));

    console.log('\n--- policy: a BAN racing a write keeps the data (hidden while banned), unlike a deletion ---');
    const B1 = await mk('Banrace Bea'), B2 = await mk('Banrace Ben'); const BB = await connect(B1, B2);
    await settings(B2, { contact_email: 'ben@example.org' });
    // the recipient is banned AFTER the server's gate passed and BEFORE its insert
    insertHooks.set(BB, async () => { await q(`UPDATE users SET banned = true WHERE id = $1`, [B2]); return null; });
    r = await ask(B1, BB, ['email']);
    insertHooks.delete(BB);
    check('a request racing the recipient\'s ban is kept, not rolled back (200)', r.status === 200 && r.body?.status === 'pending', JSON.stringify(r));
    const bbRow = r.body?.id;
    check('...the row exists', (await cnt(`SELECT count(*) c FROM contact_requests WHERE id=$1`, [bbRow])) === 1);
    r = await list(B1, BB);
    check('...but is hidden while the ban lasts (the conversation gate refuses a banned counterpart -> 404)', r.status === 404, JSON.stringify(r));
    await sleep(3500); // > 2 sweep intervals (1500 ms)
    check('...and the sweep does NOT remove it (a ban is not an erasure; the sweep covers deleted accounts only)', (await cnt(`SELECT count(*) c FROM contact_requests WHERE id=$1`, [bbRow])) === 1);
    await q(`UPDATE users SET banned = false WHERE id = $1`, [B2]);
    r = await list(B1, BB);
    check('once the ban is lifted, the request is visible again, unchanged', r.status === 200 && (r.body || []).some(x => x.id === bbRow && x.status === 'pending'), JSON.stringify(r));
    // the caller banned mid-save (the 30 s auth cache still admits them): their own settings are kept too
    const B3 = await mk('Banrace Bo');
    check('warm the auth cache for B3', (await call('GET', '/api/contact-sharing/settings', B3)).status === 200);
    await q(`UPDATE users SET banned = true WHERE id = $1`, [B3]);
    r = await settings(B3, { contact_email: 'bo@example.org' });
    check('a settings save racing the caller\'s own ban is kept (200)', r.status === 200, JSON.stringify(r));
    await sleep(3500);
    check('...and survives the sweep (kept, not erased)', (await cnt(`SELECT count(*) c FROM contact_sharing_settings WHERE user_id=$1`, [B3])) === 1);
    await q(`UPDATE users SET banned = false WHERE id = $1`, [B3]);

    console.log('\n--- disclosure-time check: a ban landing after the gate suppresses values in THAT response ---');
    const leaks = (body, v) => JSON.stringify(body ?? '').includes(v);
    // (1) the auto-share response: sharer banned between the gate and the insert
    const D1 = await mk('Disc Dana'), D2 = await mk('Disc Dev'); const DD = await connect(D1, D2);
    await settings(D2, { mode: 'auto', contact_email: 'dev@example.org', auto_share_email: true });
    insertHooks.set(DD, async () => { await q(`UPDATE users SET banned = true WHERE id = $1`, [D2]); return null; });
    r = await ask(D1, DD, ['email']);
    insertHooks.delete(DD);
    check('auto-share racing the sharer\'s ban: the response carries NO contact value', r.status === 200 && !leaks(r.body, 'dev@example.org') && r.body?.shared === undefined, JSON.stringify(r));
    check('...the request itself is kept (auto_shared, granted) - suppressed, not rolled back', r.body?.status === 'auto_shared' && r.body?.granted_email === true && (await cnt(`SELECT count(*) c FROM contact_requests WHERE id=$1`, [r.body?.id])) === 1, JSON.stringify(r));
    await q(`UPDATE users SET banned = false WHERE id = $1`, [D2]);
    r = await list(D1, DD);
    check('...and after the ban is lifted the value is disclosed normally', r.status === 200 && (r.body || []).some(x => x.shared?.email === 'dev@example.org'), JSON.stringify(r));
    // control: the same flow, never banned, discloses at once
    const D3 = await mk('Disc Dot'), D4 = await mk('Disc Dax'); const DD2 = await connect(D3, D4);
    await settings(D4, { mode: 'auto', contact_email: 'dax@example.org', auto_share_email: true });
    r = await ask(D3, DD2, ['email']);
    check('CONTROL: an unbanned sharer\'s authorized auto-share still discloses in the response', r.status === 200 && r.body?.shared?.email === 'dax@example.org', JSON.stringify(r));

    // (2) the conversation list: sharer banned while the server reads their settings (after the gate)
    settingsReadHooks.set(D4, async () => { await q(`UPDATE users SET banned = true WHERE id = $1`, [D4]); });
    r = await list(D3, DD2);
    settingsReadHooks.delete(D4);
    check('conversation list racing the sharer\'s ban: passes the gate (200) but carries NO contact value', r.status === 200 && !leaks(r.body, 'dax@example.org'), JSON.stringify(r));
    await q(`UPDATE users SET banned = false WHERE id = $1`, [D4]);
    r = await list(D3, DD2);
    check('CONTROL: the same list, unbanned, discloses the value', r.status === 200 && (r.body || []).some(x => x.shared?.email === 'dax@example.org'), JSON.stringify(r));

    // (3) the 409 "already pending" response: a pending request with an auto-shared part
    const D5 = await mk('Disc Del'), D6 = await mk('Disc Dee'); const DD3 = await connect(D5, D6);
    await settings(D6, { mode: 'auto', phone: '+44 7700 900123', contact_email: 'dee@example.org', auto_share_email: true });
    r = await ask(D5, DD3, ['phone', 'email']);
    check('setup: pending request with the email auto-shared', r.status === 200 && r.body?.status === 'pending' && r.body?.shared?.email === 'dee@example.org', JSON.stringify(r));
    r = await ask(D5, DD3, ['phone']);
    check('CONTROL: the 409 "already pending" response discloses the granted email while unbanned', r.status === 409 && r.body?.request?.shared?.email === 'dee@example.org', JSON.stringify(r));
    settingsReadHooks.set(D6, async () => { await q(`UPDATE users SET banned = true WHERE id = $1`, [D6]); });
    r = await ask(D5, DD3, ['phone']);
    settingsReadHooks.delete(D6);
    check('409 response racing the sharer\'s ban: carries NO contact value', r.status === 409 && !leaks(r.body, 'dee@example.org') && !leaks(r.body, '447700900123'), JSON.stringify(r));
    await q(`UPDATE users SET banned = false WHERE id = $1`, [D6]);

    console.log('\n--- disclosure reads values AFRESH: a detail changed/removed after the grant read is not shown in its old form ---');
    // (a) CHANGED between the grant decision's settings read and the disclosure (insert hook = after the grant read)
    const V1 = await mk('Fresh Vic'), V2 = await mk('Fresh Val'); const VV = await connect(V1, V2);
    await settings(V2, { mode: 'auto', contact_email: 'val.old@example.org', auto_share_email: true });
    insertHooks.set(VV, async () => { await q(`UPDATE contact_sharing_settings SET contact_email='val.new@example.org' WHERE user_id=$1`, [V2]); return null; });
    r = await ask(V1, VV, ['email']);
    insertHooks.delete(VV);
    check('value CHANGED mid-request: the response shows the NEW value', r.status === 200 && r.body?.status === 'auto_shared' && r.body?.shared?.email === 'val.new@example.org', JSON.stringify(r));
    check('...and never the old one', !leaks(r.body, 'val.old@example.org'));
    // (b) REMOVED in the same window
    const V3 = await mk('Fresh Vin'), V4 = await mk('Fresh Vera'); const VV2 = await connect(V3, V4);
    await settings(V4, { mode: 'auto', contact_email: 'vera@example.org', auto_share_email: true });
    // only the VALUE is removed; auto-share consent stays on (consent withdrawal is its own case, below)
    insertHooks.set(VV2, async () => { await q(`UPDATE contact_sharing_settings SET contact_email=NULL WHERE user_id=$1`, [V4]); return null; });
    r = await ask(V3, VV2, ['email']);
    insertHooks.delete(VV2);
    check('value REMOVED mid-request: the response does NOT contain the removed value', r.status === 200 && !leaks(r.body, 'vera@example.org'), JSON.stringify(r));
    check('...the grant is still recorded and shows the field as no longer available (null)', r.body?.granted_email === true && r.body?.shared?.email === null, JSON.stringify(r));

    console.log('\n--- consent: auto-share WITHDRAWN before the automatic grant is disclosed is honoured ---');
    // policy: an automatic grant must still be consented to when disclosed; a withdrawn field goes back to
    // awaiting the sharer's decision (as in Ask to Share) and nothing for it is disclosed
    const rowOf = async id => (await one(`SELECT status, granted_phone gp, granted_email ge, responded_at ra FROM contact_requests WHERE id=$1`, [id]));
    // (a) the field's auto-share flag turned OFF between the grant decision and the insert (value kept)
    const W1 = await mk('Consent Wes'), W2 = await mk('Consent Wyn'); const WW = await connect(W1, W2);
    await settings(W2, { mode: 'auto', contact_email: 'wyn@example.org', auto_share_email: true });
    insertHooks.set(WW, async () => { await q(`UPDATE contact_sharing_settings SET auto_share_email=false WHERE user_id=$1`, [W2]); return null; });
    r = await ask(W1, WW, ['email']);
    insertHooks.delete(WW);
    check('auto-share flag withdrawn mid-request: the response has NO value', r.status === 200 && !leaks(r.body, 'wyn@example.org'), JSON.stringify(r));
    check('...and the request is back to awaiting the sharer\'s decision (pending, not granted)', r.body?.status === 'pending' && r.body?.granted_email === false, JSON.stringify(r));
    const wwRow = await rowOf(r.body?.id);
    check('...the stored row agrees: pending, granted_email false, no responded_at', wwRow?.status === 'pending' && wwRow.ge === false && wwRow.ra === null, JSON.stringify(wwRow));
    r = await list(W1, WW);
    check('...a later read discloses nothing either', r.status === 200 && !leaks(r.body, 'wyn@example.org'), JSON.stringify(r));
    r = await list(W2, WW);
    check('...and the sharer sees it as an incoming request to answer', r.status === 200 && (r.body || []).some(x => x.direction === 'incoming' && x.status === 'pending' && x.want_email && !x.granted_email), JSON.stringify(r));
    // (b) the sharer switched the MODE back to Ask in the same window
    const W3 = await mk('Consent Wil'), W4 = await mk('Consent Wren'); const WW2 = await connect(W3, W4);
    await settings(W4, { mode: 'auto', contact_email: 'wren@example.org', auto_share_email: true });
    insertHooks.set(WW2, async () => { await q(`UPDATE contact_sharing_settings SET mode='ask' WHERE user_id=$1`, [W4]); return null; });
    r = await ask(W3, WW2, ['email']);
    insertHooks.delete(WW2);
    check('mode switched to Ask mid-request: NO value, request pending', r.status === 200 && !leaks(r.body, 'wren@example.org') && r.body?.status === 'pending' && r.body?.granted_email === false, JSON.stringify(r));
    // (c) PARTIAL: both fields auto-shared at decision time, only the phone's consent withdrawn
    const W5 = await mk('Consent Wade'), W6 = await mk('Consent Wilma'); const WW3 = await connect(W5, W6);
    await settings(W6, { mode: 'auto', phone: '+61 400 000 111', contact_email: 'wilma@example.org', auto_share_phone: true, auto_share_email: true });
    insertHooks.set(WW3, async () => { await q(`UPDATE contact_sharing_settings SET auto_share_phone=false WHERE user_id=$1`, [W6]); return null; });
    r = await ask(W5, WW3, ['phone', 'email']);
    insertHooks.delete(WW3);
    check('partial withdrawal: the still-consented email IS disclosed', r.status === 200 && r.body?.shared?.email === 'wilma@example.org' && r.body?.granted_email === true, JSON.stringify(r));
    check('...the withdrawn phone is NOT disclosed and awaits a decision', !leaks(r.body, '61400000111') && r.body?.granted_phone === false && r.body?.status === 'pending', JSON.stringify(r));
    const ww3Id = r.body?.id;
    r = await respond(W6, ww3Id, 'approve', ['phone']);
    check('...the sharer can then approve the phone explicitly', r.status === 200 && r.body?.granted_phone === true && r.body?.status === 'approved', JSON.stringify(r));
    // (d) control: consent unchanged -> the automatic grant stands and is disclosed
    const W7 = await mk('Consent Wynn'), W8 = await mk('Consent Wolf'); const WW4 = await connect(W7, W8);
    await settings(W8, { mode: 'auto', contact_email: 'wolf@example.org', auto_share_email: true });
    r = await ask(W7, WW4, ['email']);
    check('CONTROL: consent unchanged -> auto_shared and disclosed', r.status === 200 && r.body?.status === 'auto_shared' && r.body?.shared?.email === 'wolf@example.org', JSON.stringify(r));
    // (e) the revert itself FAILS -> the request is removed, never left as a withdrawn grant
    const W9 = await mk('Consent Wit'), W10 = await mk('Consent Wan'); const WW5 = await connect(W9, W10);
    await settings(W10, { mode: 'auto', contact_email: 'wan@example.org', auto_share_email: true });
    insertHooks.set(WW5, async () => { await q(`UPDATE contact_sharing_settings SET auto_share_email=false WHERE user_id=$1`, [W10]); failRequestPatchFor.add(WW5); return null; });
    const revMark = out.length;
    r = await ask(W9, WW5, ['email']);
    insertHooks.delete(WW5);
    check('revert failure: 500 with NO value', r.status === 500 && !leaks(r.body, 'wan@example.org'), JSON.stringify(r));
    check('...the injected update failure was actually consumed', !failRequestPatchFor.has(WW5));
    check('...and the request was removed (no withdrawn automatic grant left behind)', (await cnt(`SELECT count(*) c FROM contact_requests WHERE connection_id=$1`, [WW5])) === 0);
    check('...logged as a consent revert failure', /consent revert FAILED for request/.test(out.slice(revMark)));

    console.log('\n--- disclosure-time check FAILS CLOSED: a status-read error withholds values ---');
    // (a) the conversation list: D3 -> D4 has an auto-shared email (dax@example.org) from above
    let fcMark = out.length;
    settingsReadHooks.set(D4, async () => { failStatusReadFor.add(D4); });
    r = await list(D3, DD2);
    settingsReadHooks.delete(D4);
    check('list: the sharer\'s status read errors -> 200 but NO contact value (fail closed)', r.status === 200 && !leaks(r.body, 'dax@example.org') && (r.body || []).length > 0, JSON.stringify(r));
    check('...the injected fault was actually consumed (the status read really failed)', !failStatusReadFor.has(D4));
    check('...and is logged as values withheld', /disclosure-time status check failed \(values withheld\)/.test(out.slice(fcMark)));
    r = await list(D3, DD2);
    check('CONTROL: with the status read working again, the same list discloses the value', r.status === 200 && (r.body || []).some(x => x.shared?.email === 'dax@example.org'), JSON.stringify(r));
    // (b) the auto-share response
    const D7 = await mk('Disc Dre'), D8 = await mk('Disc Dun'); const DD4 = await connect(D7, D8);
    await settings(D8, { mode: 'auto', contact_email: 'dun@example.org', auto_share_email: true });
    insertHooks.set(DD4, async () => { failStatusReadFor.add(D8); return null; });
    r = await ask(D7, DD4, ['email']);
    insertHooks.delete(DD4);
    check('auto-share: the sharer\'s status read errors -> request recorded but the response has NO value (fail closed)',
      r.status === 200 && r.body?.status === 'auto_shared' && !leaks(r.body, 'dun@example.org') && !failStatusReadFor.has(D8), JSON.stringify(r));

    console.log('\n--- sweep pagination: owed rows beyond the first 1000 are found (keyset paging) ---');
    const L1 = await mk('Bulk Lee'), L2 = await mk('Bulk Lou'); const LL = await connect(L1, L2);
    await q(`INSERT INTO contact_requests (id, connection_id, requester_id, recipient_id, want_email, status, responded_at)
             SELECT 'bulk-' || lpad(g::text, 4, '0'), $1, $2, $3, true, 'declined', now() FROM generate_series(0, 1099) g`, [LL, L1, L2]);
    const Z1 = await mk('Tail Zed'), Z2 = await mk('Tail Zoe'); const ZZ = await connect(Z1, Z2);
    // the deleted account's ONLY row sorts after all 1100 bulk rows, so it is reachable only on page 2
    await q(`INSERT INTO contact_requests (id, connection_id, requester_id, recipient_id, want_email, status, responded_at) VALUES ('zzzz-tail', $1, $2, $3, true, 'declined', now())`, [ZZ, Z1, Z2]);
    await q(`UPDATE users SET deleted_at = now() WHERE id = $1`, [Z1]);
    check('setup: 1101 request rows, the owed one last in key order', (await cnt(`SELECT count(*) c FROM contact_requests WHERE id LIKE 'bulk-%' OR id = 'zzzz-tail'`)) === 1101);
    check('the sweep finds and removes the owed row that only page 2 contains', await waitFor(async () => (await cnt(`SELECT count(*) c FROM contact_requests WHERE id='zzzz-tail'`)) === 0, 8000, 200));
    check('...and leaves all 1100 live rows alone', (await cnt(`SELECT count(*) c FROM contact_requests WHERE id LIKE 'bulk-%'`)) === 1100);
    await q(`DELETE FROM contact_requests WHERE id LIKE 'bulk-%'`);

    console.log('\n--- sweep isolation: one failing account does not stop the others ---');
    const I1 = await mk('Stuck Ida'), I2 = await mk('Free Ian'), I3 = await mk('Free Ivy'), I4 = await mk('Free Ike'), IP = await mk('Partner Ina');
    for (const u of [I1, I2, I3, I4]) {
      await q(`INSERT INTO contact_sharing_settings (user_id, phone) VALUES ($1, '+910000000000')`, [u]);
      const c = await connect(u, IP);
      await q(`INSERT INTO contact_requests (id, connection_id, requester_id, recipient_id, want_email, status, responded_at) VALUES ($1, $2, $3, $4, true, 'declined', now())`, [`iso-${u}`, c, u, IP]);
    }
    failContactDeletesFor.add(I1); // created first, so it is first in the users lookup order
    const isoMark = out.length;
    await q(`UPDATE users SET deleted_at = now() WHERE id = ANY($1::text[])`, [[I1, I2, I3, I4]]);
    const isoOwed = async id => (await cnt(`SELECT count(*) c FROM contact_sharing_settings WHERE user_id=$1`, [id])) + (await cnt(`SELECT count(*) c FROM contact_requests WHERE requester_id=$1 OR recipient_id=$1`, [id]));
    const isoDone = await waitFor(async () => (await isoOwed(I2)) + (await isoOwed(I3)) + (await isoOwed(I4)) === 0, 8000, 200);
    check('the three healthy deleted accounts are fully cleaned while the fourth keeps failing', isoDone, `${await isoOwed(I2)}/${await isoOwed(I3)}/${await isoOwed(I4)}`);
    check('...the failing account still owes its rows (nothing claimed done)', (await isoOwed(I1)) === 2, String(await isoOwed(I1)));
    check('...and the run reports it as still failing', /\[ContactReconcile\][^\n]*still failing: 1/.test(out.slice(isoMark)), out.slice(isoMark).slice(-300));
    failContactDeletesFor.delete(I1);
    check('...then recovered once its fault clears', await waitFor(async () => (await isoOwed(I1)) === 0, 8000, 200));

    console.log('\n--- block and deletion remove contact sharing ---');
    r = await call('POST', '/api/block', B, { targetId: A });
    check('Bob blocks Ana -> 200', r.status === 200, JSON.stringify(r));
    check('...their contact requests are gone with the conversation', (await cnt(`SELECT count(*) c FROM contact_requests WHERE connection_id=$1`, [AB])) === 0);
    check('...and Ana can no longer read anything there', (await list(A, AB)).status === 403);
    const N = await mk('Leaving Nia'); const AN = await connect(A, N);
    await settings(N, { contact_email: 'nia@example.org' });
    await ask(A, AN, ['email']);
    r = await call('DELETE', '/api/me', N);
    check('self-delete -> 200', r.status === 200, JSON.stringify(r));
    check('...removes the settings row and every request involving the account',
      (await cnt(`SELECT count(*) c FROM contact_sharing_settings WHERE user_id=$1`, [N])) === 0 && (await cnt(`SELECT count(*) c FROM contact_requests WHERE requester_id=$1 OR recipient_id=$1`, [N])) === 0);
    r = await call('GET', '/api/me/export', F);
    check('data export includes the user\'s own contact settings and requests', r.status === 200 && r.body?.contact_sharing?.phone === '+442079460958' && Array.isArray(r.body?.contact_requests) && r.body.contact_requests.length === 1, JSON.stringify(r.body?.contact_sharing));
    check('...but never the other side\'s values', !JSON.stringify(r.body?.contact_requests).includes('@'));
  } finally {
    const gone = new Promise(res => { if (exited !== null) res(); else child.once('exit', res); }); child.kill(); await Promise.race([gone, sleep(5000)]);
    try { await pool.end(); } catch {}
    await new Promise(r => translator.close(r));
    try { await epg.stop(); } catch {}
    await sleep(500);
    for (const d of [dbDir, shared, cwd]) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* temp only */ } }
  }
  console.log(`\n=== RESULTS: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
