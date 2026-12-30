// Regression test for the Why Now match insight (migrations/029_why_now.sql, server.js "WHY NOW").
//
// Invariants enforced here:
//   * Only the two members of a live match can read its insight; not outsiders, not after a block, not once
//     either account is banned or deleted, and not after seven days.
//   * Each member gets their own version, under 5 KB. The new profile fields appear nowhere else.
//   * Making a match does no Why Now work at all.
//   * Totals are daily numbers with no user id. Reports are deduplicated, private, and gone after 30 days.
//   * Export and account deletion cover the new data. With the flag off - and even before migration 029 is
//     applied - nothing changes, and accounts can still be deleted.
//
// How it runs (nothing can touch production): the REAL server.js against a PostgREST-compatible translator
// over a REAL PostgreSQL (embedded-postgres); empty cwd (no .env), whitelisted env, no real email or push.
// Requires (test-only): npm install --no-save embedded-postgres pg
// Standalone script (repo convention); exit code 1 if any check failed.
// KEEP_RUNNING=1 leaves the server up on port 4555 with seeded members, for a browser check.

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
const JWT_SECRET = 'test-only-jwt-secret';
const KEEP = process.env.KEEP_RUNNING === '1';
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
  id text PRIMARY KEY, email text, password text, name text NOT NULL DEFAULT '', bio text DEFAULT '', headline text DEFAULT '', profession text, industry text, experience_level text, twitter text, github text, portfolio text, photos text[] DEFAULT '{}', instagram text DEFAULT '', linkedin text DEFAULT '',
  website text DEFAULT '', location text DEFAULT '', lat numeric, lng numeric, remote boolean DEFAULT false, skills text[] DEFAULT '{}', interests text[] DEFAULT '{}',
  currently_exploring text DEFAULT '', working_on text DEFAULT '', interested_in text DEFAULT '', intent text, role text DEFAULT 'user',
  premium boolean DEFAULT false, premium_expires_at timestamptz, trust_score int DEFAULT 10, profile_score int DEFAULT 30,
  is_profile_complete boolean DEFAULT false, verification jsonb DEFAULT '{"status":"none","confidence":0}', banned boolean DEFAULT false, deleted_at timestamptz, deletion_scheduled_at timestamptz,
  email_verified boolean DEFAULT true, onboarding_stage text DEFAULT 'complete', onboarding_completed_at timestamptz, password_set boolean DEFAULT true, password_changed_at timestamptz, push_token text,
  last_active timestamptz DEFAULT now(), created_at timestamptz DEFAULT now());
CREATE TABLE swipes (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, direction text NOT NULL, created_at timestamptz DEFAULT now(), UNIQUE (from_user, to_user));
CREATE TABLE connections (id text PRIMARY KEY, user1 text NOT NULL, user2 text NOT NULL, created_at timestamptz DEFAULT now(), expires_at timestamptz, first_response_deadline timestamptz,
  user1_responded boolean DEFAULT false, user2_responded boolean DEFAULT false, active boolean DEFAULT false, status text, user1_last_read_at timestamptz, user2_last_read_at timestamptz);
CREATE TABLE messages (id text PRIMARY KEY, connection_id text NOT NULL, sender_id text NOT NULL, text text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE blocks (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE priority_msgs (id text PRIMARY KEY, from_user text NOT NULL, to_user text NOT NULL, text text, month text, read boolean DEFAULT false, created_at timestamptz DEFAULT now());
CREATE TABLE user_intents (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, intent text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, intent));
CREATE TABLE user_reviews (id text PRIMARY KEY, reviewer_id text NOT NULL, reviewed_id text NOT NULL, rating int, tags jsonb DEFAULT '[]', created_at timestamptz DEFAULT now());
CREATE TABLE audit_logs (id bigserial PRIMARY KEY, admin_id text NOT NULL, action text NOT NULL, target_id text, created_at timestamptz DEFAULT now());
`;

// ---- PostgREST-compatible translator over the real Postgres ----
class PgLike extends Error { constructor(status, code, message) { super(message); this.status = status; this.pgCode = code; } }
const NON_FILTER = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict']);
function makeTranslator(pool) {
  const log = [];           // every request the server makes: "METHOD table"
  const failNext = new Set(); // "METHOD table" entries answered with 500 while present
  const colCache = new Map();
  async function tableCols(table) {
    if (colCache.has(table)) return colCache.get(table);
    const r = await pool.query(`SELECT column_name, udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table]);
    const v = r.rows.length ? new Map(r.rows.map(x => [x.column_name, x.udt_name])) : null; colCache.set(table, v); return v;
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
  function pick(row, sel, cols, table) {
    if (!sel || sel === '*' || sel.includes('(')) return row;
    const out = {}; for (const c of sel.split(',').map(s => s.trim()).filter(Boolean)) { if (!cols.has(c)) throw new PgLike(400, '42703', `column ${table}.${c} does not exist`); out[c] = row[c]; }
    return out;
  }
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const url = new URL(req.url, 'http://mock'); const table = url.pathname.replace(/^\/rest\/v1\//, '');
      const raw = Buffer.concat(chunks).toString('utf8'); let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
      const wantObject = (req.headers.accept || '').includes('vnd.pgrst.object+json'); const prefer = req.headers.prefer || '';
      const send = (status, payload, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(payload === undefined ? undefined : JSON.stringify(payload)); };
      const err = (status, code, message) => send(status, { code, message, details: null, hint: null });
      const objectOr406 = list => list.length === 1 ? send(200, list[0]) : err(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
      log.push(`${req.method} ${table}${/push/.test(req.url) ? ' ' + decodeURIComponent(req.url) : ''}`);
      if (failNext.has(`${req.method} ${table}`)) return err(500, 'XX000', 'injected test failure');
      try {
        const rpc = /^rpc\/(\w+)$/.exec(table);
        if (rpc) {
          const exists = await pool.query('SELECT 1 FROM pg_proc WHERE proname = $1', [rpc[1]]);
          if (!exists.rows.length) return err(404, 'PGRST202', `Could not find the function public.${rpc[1]}`);
          const names = Object.keys(body || {});
          const r = await pool.query(`SELECT ${rpc[1]}(${names.map((k, n) => `${k} := $${n + 1}`).join(', ')}) AS r`, names.map(k => body[k]));
          return send(200, r.rows[0].r);
        }
        const cols = await tableCols(table);
        if (!cols) return err(404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`);
        const known = o => { for (const c of Object.keys(o)) if (!cols.has(c)) throw new PgLike(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`); };
        const cast = (c, v) => cols.get(c) === 'jsonb' && v !== null ? JSON.stringify(v) : v;
        const ph = (k, n) => `$${n}${cols.get(k) === 'jsonb' ? '::jsonb' : ''}`;
        const args = [];
        if (req.method === 'GET' || req.method === 'HEAD') {
          const w = where(table, cols, url.searchParams, args);
          const lim = `LIMIT ${Math.min(1000, parseInt(url.searchParams.get('limit') || '1000', 10))}`;
          const rows = (await pool.query(`SELECT to_jsonb(t) AS r FROM "${table}" t ${w} ${orderBy(cols, url.searchParams)} ${lim}`, args)).rows.map(r => pick(r.r, url.searchParams.get('select'), cols, table));
          const n = /count=exact/.test(prefer) ? Number((await pool.query(`SELECT count(*) c FROM "${table}" t ${w}`, args)).rows[0].c) : rows.length;
          if (wantObject) return objectOr406(rows);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Range': `*/${n}` });
          return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(rows));
        }
        if (req.method === 'POST') {
          const list = Array.isArray(body) ? body : [body]; list.forEach(known);
          const keys = Object.keys(list[0]);
          const values = list.map(row => `(${keys.map(k => { args.push(cast(k, row[k])); return ph(k, args.length); }).join(',')})`).join(',');
          const target = url.searchParams.get('on_conflict'); let conflict = '';
          if (target && /ignore-duplicates/.test(prefer)) conflict = `ON CONFLICT (${target}) DO NOTHING`;
          else if (target && /merge-duplicates/.test(prefer)) conflict = `ON CONFLICT (${target}) DO UPDATE SET ${keys.map(k => `"${k}" = EXCLUDED."${k}"`).join(', ')}`;
          const rows = (await pool.query(`INSERT INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES ${values} ${conflict} RETURNING to_jsonb("${table}") AS r`, args)).rows.map(r => r.r);
          return /return=representation/.test(prefer) ? (wantObject ? objectOr406(rows) : send(201, rows)) : send(201, undefined);
        }
        if (req.method === 'PATCH') {
          known(body);
          const sets = Object.entries(body).map(([k, v]) => { args.push(cast(k, v)); return `"${k}" = ${ph(k, args.length)}`; });
          const rows = (await pool.query(`UPDATE "${table}" SET ${sets.join(', ')} ${where(table, cols, url.searchParams, args)} RETURNING to_jsonb("${table}") AS r`, args)).rows.map(r => r.r);
          if (/return=representation/.test(prefer)) return wantObject ? objectOr406(rows) : send(200, rows);
          return send(204);
        }
        if (req.method === 'DELETE') { await pool.query(`DELETE FROM "${table}" ${where(table, cols, url.searchParams, args)}`, args); return send(204); }
        send(405);
      } catch (e) {
        if (e instanceof PgLike) return err(e.status, e.pgCode, e.message);
        err(e.code === '23505' ? 409 : 400, e.code || 'XX000', e.message);
      }
    });
  });
  return { server, log, failNext };
}

const children = [];
async function startServer(translatorPort, extraEnv, wantedPort) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-wn-')); // empty: no .env to load
  const stub = path.join(cwd, 'stub.cjs');
  fs.writeFileSync(stub, `const Module = require('module'); const orig = Module._load;
Module._load = function (request) {
  if (request === 'resend') return { Resend: class { constructor() { this.emails = { send: async () => ({ data: { id: 'stub' }, error: null }) }; } } };
  return orig.apply(this, arguments); };`);
  const port = wantedPort || await freePort();
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${translatorPort}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', PORT: String(port), ...extraEnv };
  const s = { out: '', exited: null, base: `http://127.0.0.1:${port}` };
  const child = spawn(process.execPath, ['-r', stub, path.join(here, 'server.js')], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  child.stdout.on('data', d => { s.out += d; }); child.stderr.on('data', d => { s.out += d; }); child.on('exit', c => { s.exited = c; });
  await waitFor(() => /Server on port/.test(s.out) || s.exited !== null, 300000); // generous: a cold start on a busy disk is slow
  let ipN = 0;
  s.call = async (method, p, as, body) => {
    const token = as && jwt.sign({ id: as, email: `${as}@example.test`, name: 'T' }, JWT_SECRET, { expiresIn: '1h' });
    const r = await fetch(s.base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'X-Forwarded-For': `10.4.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}` }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, body: j, bytes: Buffer.byteLength(text) };
  };
  return s;
}

async function main() {
  const pgPort = await freePort();
  const epg = new EmbeddedPostgres({ databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), 'byn-wn-pg-')), user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn'); await epg.createDatabase('byn_before');
  const mkPool = database => { const p = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database, max: 8 }); p.on('error', () => {}); return p; };
  const pool = mkPool('byn'), before = mkPool('byn_before');
  const q = (sql, args) => pool.query(sql, args); const one = async (sql, args) => (await q(sql, args)).rows[0];
  const translators = [];
  try {
    await q(DDL); await before.query(DDL); await before.query('ALTER TABLE users ADD COLUMN company_name text');
    const migration = fs.readFileSync(path.join(here, 'migrations', '029_why_now.sql'), 'utf8');
    await q(migration); await q(migration); // and it is safe to re-run
    const birthday = fs.readFileSync(path.join(here, 'migrations', '031_birthday_gender.sql'), 'utf8');
    await q(birthday); await q(birthday);
    await q(`INSERT INTO users (id,email,name,company_name) VALUES ('00000000-0000-4000-8000-000000000032','before032@example.test','Before','Quiet Ltd')`);
    const companyPublic = fs.readFileSync(path.join(here, 'migrations', '032_company_public.sql'), 'utf8');
    await q(companyPublic); await q(companyPublic);
    const typedBefore = await one(`SELECT company_name, company_public FROM users WHERE id='00000000-0000-4000-8000-000000000032'`);
    await q(`DELETE FROM users WHERE id='00000000-0000-4000-8000-000000000032'`);
    const T = makeTranslator(pool), T0 = makeTranslator(before); translators.push(T.server, T0.server);
    for (const t of translators) await new Promise(r => t.listen(0, '127.0.0.1', r));
    const [on, off, trial] = await Promise.all([
      startServer(T.server.address().port, { WHY_NOW_JOINED_SINCE: 'all' }, KEEP ? 4555 : undefined),
      startServer(T0.server.address().port, { WHY_NOW_ENABLED: 'false' }),
      startServer(T.server.address().port, { WHY_NOW_JOINED_SINCE: '2026-12-01', WHY_NOW_MEMBERS: 'tester@example.test' }),
    ]);
    check('both servers booted', on.exited === null && off.exited === null && /Server on port/.test(on.out) && /Server on port/.test(off.out), on.out.slice(-300) + off.out.slice(-300));

    const today = new Date().toISOString().slice(0, 10);
    const NEWS = { text: 'Launched a driver app', source_url: 'https://tallyroute.example.com/news', date: today };
    const mk = async (name, fields = {}, p = pool) => {
      const id = crypto.randomUUID();
      const row = { id, email: `${id}@example.test`, name, bio: 'A complete biography text', location: 'Pune', intent: 'explore-network', interests: ['ai', 'design', 'music'], skills: ['react'], linkedin: 'https://linkedin.com/in/x', photos: ['https://img.example.com/a.jpg'], ...fields };
      const keys = Object.keys(row); await p.query(`INSERT INTO users (${keys.join(',')}) VALUES (${keys.map((_, n) => `$${n + 1}`).join(',')})`, keys.map(k => row[k])); return id;
    };
    let n = 0;
    const match = async (a, b, ago = '1 hour', p = pool) => { const id = `c-${++n}`;
      await p.query(`INSERT INTO connections (id,user1,user2,created_at,expires_at,status) VALUES ($1,$2,$3, now() - $4::interval, now() - $4::interval + interval '7 days', 'pending')`, [id, a, b, ago]); return id; };
    const insight = (as, conn, s = on) => s.call('GET', `/api/connections/${conn}/insight`, as);
    const total = async metric => Number((await one('SELECT coalesce(sum(total),0) t FROM insight_daily_totals WHERE metric=$1', [metric])).t);

    console.log('\n--- profile fields ---');
    const maya = await mk('Maya Rao', { working_on: 'a studio for onboarding design' });
    const arjun = await mk('Arjun Mehta');
    let r = await on.call('PUT', '/api/me', arjun, { headline: 'Founder at Tallyroute', profession: 'Head of Product', intent: 'Hiring', right_now: 'I\'m getting our onboarding ready for European customers',
      can_help: { modes: ['decide'], topic: 'customer onboarding' }, company_name: 'Tallyroute', company_website: 'https://www.tallyroute.example.com', company_update: NEWS });
    check('valid fields save', r.status === 200 && r.body?.right_now === 'getting our onboarding ready for European customers' && r.body?.company_update?.text === NEWS.text && r.body?.why_now_enabled === true, r);
    check('headline and current role now save', r.body?.headline === 'Founder at Tallyroute' && r.body?.profession === 'Head of Product', r.body);
    check('an over-long headline is refused, not cut', (await on.call('PUT', '/api/me', arjun, { headline: 'x'.repeat(81) })).status === 400);
    r = await on.call('PUT', '/api/me', arjun, { bio: 'Changed bio that must not save', company_update: { ...NEWS, text: 'Layoffs in Berlin' } });
    check('a refused update saves nothing', r.status === 400 && (await one('SELECT bio FROM users WHERE id=$1', [arjun])).bio === 'A complete biography text', r);
    await on.call('PUT', '/api/me', maya, { intent: 'Freelance', can_help: { modes: ['advise'], topic: 'onboarding design' } });
    check('the exact goal is recorded', (await one('SELECT intent FROM user_intents WHERE user_id=$1', [maya]))?.intent === 'Freelance');
    await on.call('PUT', '/api/me', maya, { intent: 'build-relationships', bio: 'An edit that resends the folded slug' });
    check('...and an untouched form doesn\'t change it', (await q('SELECT intent FROM user_intents WHERE user_id=$1', [maya])).rows.map(x => x.intent).join() === 'Freelance');

    // The question after a match sends only what was answered.
    const pia = await mk('Pia Prompt', { working_on: 'a clinic scheduler' });
    const saved = async () => one('SELECT bio, working_on, intent, right_now, can_help, company_name, company_update FROM users WHERE id=$1', [pia]);
    await on.call('PUT', '/api/me', pia, { can_help: { modes: ['advise'], topic: 'clinics' } });
    r = await on.call('PUT', '/api/me', pia, { right_now: 'hiring our first nurse trainer' });
    let row = await saved();
    check('one answer after a match saves alone and leaves the rest', r.status === 200 && row.right_now === 'hiring our first nurse trainer' && row.can_help?.topic === 'clinics' && row.bio === 'A complete biography text' && row.working_on === 'a clinic scheduler' && row.intent === 'explore-network', row);
    const POST = { text: 'Opening in Germany', source_url: 'https://www.linkedin.com/posts/tallyroute_we-are-opening-in-germany-activity-123', date: today };
    r = await on.call('PUT', '/api/me', pia, { company_update: POST });
    check('company news needs a company name', r.status === 400 && /company name/i.test(r.body?.error), r);
    r = await on.call('PUT', '/api/me', pia, { company_name: 'Clinicly', company_update: POST });
    row = await saved();
    check('a LinkedIn post works as the link, and the first answer stays', r.status === 200 && row.company_update?.source_url === POST.source_url && row.right_now === 'hiring our first nurse trainer', row);

    console.log('\n--- making a match does no Why Now work ---');
    await q(`INSERT INTO swipes (from_user,to_user,direction) VALUES ($1,$2,'right')`, [arjun, maya]);
    await sleep(500); T.log.length = 0;
    r = await on.call('POST', '/api/connect', maya, { userId: arjun });
    await sleep(800);
    check('a real mutual like makes the match', r.status === 200 && r.body?.match === true && !!r.body?.connectionId, r);
    check('...with no insight, report, goal or total touched', !T.log.some(l => /why_now|insight|user_intents/.test(l)), T.log.join(' | '));
    const conn = r.body?.connectionId;
    const pushed = T.log.filter(l => /push_token|push_subscriptions/.test(l));
    check('only the other person is sent a match notification', pushed.length > 0 && pushed.some(l => l.includes(arjun)) && !pushed.some(l => l.includes(maya)), pushed);

    console.log('\n--- trial: new members only ---');
    const veteran = await mk('Vera Old', { created_at: '2026-05-01T00:00:00Z' }), fresh = await mk('Fia New', { created_at: '2026-12-20T00:00:00Z' });
    const tester = await mk('Tess Named', { created_at: '2026-05-01T00:00:00Z', email: 'tester@example.test' });
    const tc = await match(veteran, fresh), tc2 = await match(tester, veteran);
    const flag = async id => (await trial.call('GET', '/api/me', id)).body?.why_now_enabled === true;
    check('new and named members have it, an old one doesn\'t', await flag(fresh) && await flag(tester) && !(await flag(veteran)));
    check('a new member sees an insight, even on an old member', (await insight(fresh, tc, trial)).status === 200 && (await insight(tester, tc2, trial)).status === 200);
    check('an old member gets none, and can\'t report', (await insight(veteran, tc, trial)).status === 404 && (await trial.call('POST', `/api/connections/${tc}/insight/report`, veteran, { kind: 'reason', reason: 'wrong' })).status === 404);
    r = await trial.call('PUT', '/api/me', veteran, { bio: 'An old member edits a bio', right_now: 'x' });
    check('an old member\'s edits still save, without the new fields', r.status === 200 && r.body?.bio === 'An old member edits a bio' && !r.body.right_now, r);

    console.log('\n--- each member gets their own insight ---');
    const forMaya = await insight(maya, conn), forArjun = await insight(arjun, conn);
    const im = forMaya.body?.insight, ia = forArjun.body?.insight;
    check('both load', forMaya.status === 200 && forArjun.status === 200 && im && ia, [forMaya, forArjun]);
    check('Maya sees Tallyroute\'s news as the reason, with source and date', im?.reason.text.startsWith('News from Tallyroute: Launched a driver app.') && im.reason.source.url === NEWS.source_url && im.reason.source.date === today, im);
    check('...then Arjun\'s goal and own words', im?.intent.label === 'Looking to hire' && im.intent.right_now === 'getting our onboarding ready for European customers', im);
    check('Arjun sees a different reason, about Maya', ia?.name === 'Maya' && ia.intent.label === 'Here for freelance work' && /onboarding design/.test(ia.reason.text) && ia.company === null, ia);
    check('expiry is seven days from the match', Math.abs(Date.parse(im?.expires_at) - Date.now() - 7 * 864e5) < 60000, im?.expires_at);
    check('under 5 KB', forMaya.bytes < 5000 && forArjun.bytes < 5000, [forMaya.bytes, forArjun.bytes]);
    const bare1 = await mk('Bare One', { intent: null, interests: [] }), bare2 = await mk('Bare Two', { intent: null, interests: [] });
    r = await insight(bare1, await match(bare1, bare2));
    check('a match with no data still has a reason, an intent and a way in', r.body?.insight?.reason.text && r.body.insight.intent.label && r.body.insight.opener && r.body.insight.company === null, r);

    console.log('\n--- nobody else can read it ---');
    const eve = await mk('Eve Outsider');
    check('an outsider is refused', (await insight(eve, conn)).status === 403);
    check('signed out is refused', (await insight(null, conn)).status === 401);
    check('an unknown match is refused the same way', (await insight(eve, 'nope')).status === 403);
    check('an outsider can\'t report', (await on.call('POST', `/api/connections/${conn}/insight/report`, eve, { kind: 'company', reason: 'wrong' })).status === 403);
    const views = await Promise.all([on.call('GET', `/api/profiles/${arjun}`, maya), on.call('GET', `/api/connections/${conn}`, maya), on.call('GET', '/api/connections', maya)]);
    check('the new fields appear in no other response', views.every(v => v.status === 200 && !/tallyroute\.example|right_now|can_help|company_name/i.test(JSON.stringify(v.body))), views.map(v => v.status));
    for (const [label, sql] of [['banned', 'UPDATE users SET banned=true WHERE id=$1'], ['deleted', 'UPDATE users SET deleted_at=now() WHERE id=$1']]) {
      const x = await mk('Gone Soon'), c = await match(maya, x); await q(sql, [x]);
      check(`nothing about a ${label} account`, (await insight(maya, c)).status === 403);
    }
    const bl = await mk('Blocky'), cb = await match(maya, bl); await q('INSERT INTO blocks (from_user,to_user) VALUES ($1,$2)', [bl, maya]);
    check('nothing after a block, either way', (await insight(maya, cb)).status === 403 && (await insight(bl, cb)).status === 403);

    console.log('\n--- seven days ---');
    const p1 = await mk('Past One'), p2 = await mk('Past Two');
    const at = async ago => (await insight(p1, await match(p1, p2, ago))).body;
    check('six days: shown', !!(await at('6 days 23 hours'))?.insight);
    r = await at('7 days 1 minute'); check('after seven days: gone, nothing asked yet', r?.insight === null && r.ask_outcome === false, r);
    r = await at('15 days'); check('after two weeks: the question is asked', r?.insight === null && r.ask_outcome === true, r);
    const old = await match(p1, p2, '8 days');
    check('an expired insight can\'t be reported', (await on.call('POST', `/api/connections/${old}/insight/report`, p1, { kind: 'reason', reason: 'wrong' })).status === 400);

    console.log('\n--- reporting a line ---');
    const rep = (as, body) => on.call('POST', `/api/connections/${conn}/insight/report`, as, body);
    check('nonsense is refused', (await rep(maya, { kind: 'x', reason: 'wrong' })).status === 400 && (await rep(maya, {})).status === 400);
    r = await rep(maya, { kind: 'company', reason: 'wrong' });
    check('the answer no longer has the line', r.status === 200 && r.body?.insight && !JSON.stringify(r.body).includes('driver app'), r);
    check('...nor does the next load', !JSON.stringify((await insight(maya, conn)).body).includes('driver app'));
    await rep(maya, { kind: 'company', reason: 'outdated' });
    const rows = (await q('SELECT * FROM insight_reports')).rows;
    check('two taps are one report, with the company\'s domain', rows.length === 1 && rows[0].company_domain === 'tallyroute.example.com' && rows[0].reporter_id === maya && rows[0].about_id === arjun, rows);
    check('someone else still sees the line', JSON.stringify((await insight(eve, await match(eve, arjun))).body).includes('driver app'));

    console.log('\n--- totals ---');
    const c0 = await total('start_with_this');
    await Promise.all(Array.from({ length: 12 }, () => on.call('POST', '/api/why-now/count', maya, { metric: 'start_with_this' })));
    check('simultaneous taps are all counted', await waitFor(async () => (await total('start_with_this')) === c0 + 12, 60000), `${await total('start_with_this')} ${on.out.split('\n').filter(l => /WhyNow/.test(l)).join(' ')}`);
    check('only known totals can be added to', (await on.call('POST', '/api/why-now/count', maya, { metric: 'matches_made' })).status === 400);
    check('...and only when signed in', (await on.call('POST', '/api/why-now/count', null, { metric: 'start_with_this' })).status === 401);
    const s0 = await total('insight_shown');
    await on.call('GET', `/api/connections/${conn}/insight?seen=1`, maya); await sleep(400);
    check('reopening on the same device isn\'t a new showing', (await total('insight_shown')) === s0 && s0 > 0, s0);
    check('one report counted', (await total('line_reported')) === 1);
    check('totals hold no ids', (await q(`SELECT column_name FROM information_schema.columns WHERE table_name='insight_daily_totals' ORDER BY 1`)).rows.map(x => x.column_name).join() === 'day,metric,total');
    check('no member id is logged with Why Now activity', !on.out.split('\n').some(l => /why.?now|insight/i.test(l) && [maya, arjun, eve, p1, p2].some(id => l.includes(id))), on.out.slice(-300));

    console.log('\n--- the daily job ---');
    const d1 = await mk('Day One'), d2 = await mk('Day Two');
    const day8 = `date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '8 days' + interval '3 hours'`;
    await q('DELETE FROM connections WHERE created_at < now() - interval \'6 days\'');
    for (const [id, counts] of [['m-both', [2, 2]], ['m-one', [3, 1]], ['m-none', [0, 0]]]) {
      await q(`INSERT INTO connections (id,user1,user2,created_at) VALUES ($1,$2,$3,${day8})`, [id, d1, d2]);
      for (const [k, who] of [[0, d1], [1, d2]]) for (let m = 0; m < counts[k]; m++) await q(`INSERT INTO messages (id,connection_id,sender_id,text,created_at) VALUES ($1,$2,$3,'x',${day8} + interval '1 day')`, [crypto.randomUUID(), id, who]);
    }
    await q(`INSERT INTO messages (id,connection_id,sender_id,text) VALUES ($1,'m-one',$2,'too late to count')`, [crypto.randomUUID(), d2]);
    await q(`INSERT INTO insight_reports (reporter_id,about_id,line_kind,reason,created_at) VALUES ($1,$2,'reason','wrong',now() - interval '31 days'),($2,$1,'reason','wrong',now() - interval '29 days')`, [d1, d2]);
    await q('SELECT why_now_daily()'); await q('SELECT why_now_daily()');
    check('matches and two-way conversations are totalled, once', (await total('matches_made')) === 3 && (await total('matches_two_way')) === 1, [await total('matches_made'), await total('matches_two_way')]);
    check('reports over 30 days old are gone, newer ones stay', (await q('SELECT reporter_id FROM insight_reports WHERE line_kind=\'reason\'')).rows.map(x => x.reporter_id).join() === d2);
    check('the server runs it at start', on.out.includes('Server on port') && !/WhyNow\] daily job failed/.test(on.out), on.out.slice(-300));

    console.log('\n--- birthday and gender (migration 031) ---');
    const born = years => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - years); return d; };
    const iso = d => d.toISOString().slice(0, 10), after = d => new Date(d.getTime() + 864e5);
    const kept = async () => (await one(`SELECT birth_date::text AS b, gender AS g FROM users WHERE id=$1`, [arjun]));
    for (const bad of ['1990-02-31', '31/01/1990', '', null, 19900131, '1800-01-01', iso(after(new Date()))]) {
      r = await on.call('PUT', '/api/me', arjun, { birth_date: bad, right_now: 'must not be saved' });
      check(`birthday ${JSON.stringify(bad)} -> 400, nothing saved`, r.status === 400 && (await kept()).b === null && (await one('SELECT right_now FROM users WHERE id=$1', [arjun])).right_now !== 'must not be saved', r);
    }
    r = await on.call('PUT', '/api/me', arjun, { birth_date: iso(after(born(18))) });
    check('18 tomorrow -> refused, and says why', r.status === 400 && r.body?.code === 'UNDER_18' && /18/.test(r.body.error) && (await kept()).b === null, r);
    r = await on.call('PUT', '/api/me', arjun, { birth_date: iso(born(18)) });
    check('18 today -> accepted', r.status === 200 && (await kept()).b === iso(born(18)), r.body?.error);
    r = await on.call('PUT', '/api/me', arjun, { gender: 'something' });
    check('a gender not on the list -> 400', r.status === 400 && (await kept()).g === null, r);
    r = await on.call('PUT', '/api/me', arjun, { birth_date: '1990-05-17', gender: 'nonbinary' });
    check('both saved, and the member sees their own', r.status === 200 && (await kept()).b === '1990-05-17' && (await kept()).g === 'nonbinary' && r.body?.gender === 'nonbinary', r.body?.error);
    r = await on.call('GET', `/api/profiles/${arjun}`, maya);
    check('another member never gets them', r.status === 200 && !('birth_date' in r.body) && !('gender' in r.body) && !JSON.stringify(r.body).includes('1990-05-17'), Object.keys(r.body || {}));
    r = await on.call('GET', '/api/me/export', arjun);
    check('they are in the member\'s own export', String(r.body?.profile?.birth_date).startsWith('1990-05-17') && r.body.profile.gender === 'nonbinary', r.body?.profile);

    console.log('\n--- role and company on the profile (migration 032) ---');
    check('a company typed before is kept, and not made public', typedBefore.company_name === 'Quiet Ltd' && typedBefore.company_public === false, typedBefore);
    const worker = await mk('Worker', { company_name: 'Quiet Ltd', onboarding_stage: 'complete', email_verified: true, trust_score: 40 });
    const seen = async () => (await on.call('GET', `/api/profiles/${worker}`, maya)).body;
    const card = async () => (await on.call('GET', '/api/discover', maya)).body?.profiles?.find(p => p.id === worker);
    const stored = () => one('SELECT profession, company_name, company_public FROM users WHERE id=$1', [worker]);
    check('others never get it, nor the setting', !JSON.stringify(await seen()).includes('Quiet') && !('company_public' in await seen()));
    check('Discover shows the person without it', !!(await card()) && !JSON.stringify(await card()).includes('Quiet'), await card());
    await on.call('PUT', '/api/me', worker, { bio: 'Another complete biography' });
    check('saving something else does not show it', (await stored()).company_public === false);
    for (const [body, why] of [[{ company_public: 'true' }, 'a setting that is not true or false'], [{ company_name: 'x'.repeat(81) }, 'a company over 80 characters'], [{ company_name: 5 }, 'a company that is not text']]) {
      r = await on.call('PUT', '/api/me', worker, { ...body, profession: 'must not be saved' });
      check(`${why} -> 400, nothing saved`, r.status === 400 && (await stored()).profession !== 'must not be saved', r);
    }
    r = await on.call('PUT', '/api/me', worker, { profession: 'Founder', company_name: '  Loud Ltd ', company_public: true });
    check('saved, and the member sees their own setting', r.status === 200 && r.body.company_name === 'Loud Ltd' && r.body.company_public === true, r.body?.error);
    check('now others see both on the profile', (await seen()).company_name === 'Loud Ltd' && (await seen()).profession === 'Founder');
    check('...and on the Discover card', (await card())?.company_name === 'Loud Ltd' && (await card())?.profession === 'Founder' && !('company_public' in await card()), await card());
    await on.call('PUT', '/api/me', worker, { company_public: false });
    check('turned off: gone again, still stored', !('company_name' in await seen()) && (await stored()).company_name === 'Loud Ltd');
    await on.call('PUT', '/api/me', worker, { company_public: true });
    await on.call('PUT', '/api/me', worker, { company_name: '' });
    await on.call('PUT', '/api/me', worker, { company_name: 'Next Ltd' });
    check('after clearing it, the next company is not shown by itself', (await stored()).company_name === 'Next Ltd' && !('company_name' in await seen()), await stored());
    r = await on.call('GET', '/api/me/export', worker);
    check('the setting is in the member\'s export', r.body?.profile?.company_public === false, r.body?.profile);
    r = await trial.call('PUT', '/api/me', worker, { company_name: 'Any Member Ltd' });
    check('works for a member without the Why Now part', r.status === 200 && (await stored()).company_name === 'Any Member Ltd', r);
    await q(`UPDATE users SET onboarding_stage='profile', company_name=NULL, company_public=false, profession=NULL WHERE id=$1`, [worker]);
    r = await on.call('POST', '/api/onboarding/profile', worker, { profession: 'Designer', company_name: 'x'.repeat(81) });
    check('joining with a company over 80 characters -> 400', r.status === 400 && (await stored()).profession === null, r);
    r = await on.call('POST', '/api/onboarding/profile', worker, { profession: 'Designer', company_name: 'Join Ltd', working_on: 'A stock app', currently_exploring: 'a sales partner' });
    check('role and company given while joining are shown', r.status === 200 && (await seen()).company_name === 'Join Ltd' && (await seen()).profession === 'Designer', r);
    await q('UPDATE users SET deleted_at=now() WHERE id=$1', [worker]);

    console.log('\n--- a database without migrations 031 and 032 (2026-12-29) ---');
    const early = await mk('Early', { onboarding_stage: 'profile' }, before);
    const earlyRow = async () => (await before.query('SELECT * FROM users WHERE id=$1', [early])).rows[0];
    r = await off.call('PUT', '/api/me', early, { birth_date: iso(after(born(18))), bio: 'must not be saved at all' });
    check('under 18 is still refused', r.status === 400 && r.body?.code === 'UNDER_18' && (await earlyRow()).bio !== 'must not be saved at all', r);
    r = await off.call('PUT', '/api/me', early, { birth_date: '1990-05-17', gender: 'woman', bio: 'Saved without the birthday' });
    check('joining: the rest is saved', r.status === 200 && (await earlyRow()).bio === 'Saved without the birthday', r);
    r = await off.call('PUT', '/api/me', early, { profession: 'Founder', company_name: 'Early Ltd', company_public: true });
    check('Edit Profile saves', r.status === 200 && (await earlyRow()).company_name === 'Early Ltd', r);
    r = await off.call('POST', '/api/onboarding/profile', early, { profession: 'Designer', company_name: 'Join Early Ltd', working_on: 'A stock app', currently_exploring: 'a sales partner' });
    check('joining finishes', r.status === 200 && (await earlyRow()).onboarding_stage === 'complete', r);
    r = await off.call('GET', `/api/profiles/${early}`, await mk('Looker', {}, before));
    check('the company is not shown when the choice could not be kept', r.status === 200 && !JSON.stringify(r.body).includes('Early Ltd'), r.body);
    check('the log says what to do', /apply migrations 031 and 032/.test(off.out), off.out.slice(-300));

    console.log('\n--- export and deletion ---');
    r = await on.call('GET', '/api/me/export', arjun);
    check('export has the new fields', r.body?.profile?.company_name === 'Tallyroute' && r.body.profile.company_update?.text === NEWS.text && r.body.profile.can_help?.topic === 'customer onboarding', r.body?.profile);
    check('...but not who reported him', Array.isArray(r.body?.insight_reports) && r.body.insight_reports.length === 0, r.body?.insight_reports);
    check('the reporter\'s export has the report', (await on.call('GET', '/api/me/export', maya)).body?.insight_reports?.length === 1);
    const gone = async id => { const u = await one('SELECT * FROM users WHERE id=$1', [id]); return !!u.deleted_at && ['right_now', 'can_help', 'company_name', 'company_website', 'careers_url', 'company_update', 'birth_date', 'gender', 'profession', 'industry', 'experience_level', 'twitter', 'github', 'portfolio'].every(k => u[k] === null)
      && (await q('SELECT 1 FROM insight_reports WHERE reporter_id=$1 OR about_id=$1', [id])).rows.length === 0; };
    if (!KEEP) {
      T.failNext.add('DELETE insight_reports');
      r = await on.call('DELETE', '/api/me', arjun);
      check('if the clean-up fails, deletion reports failure instead of leaving data behind', r.status === 500 && !(await one('SELECT deleted_at FROM users WHERE id=$1', [arjun])).deleted_at, r);
      T.failNext.clear();
      r = await on.call('DELETE', '/api/me', arjun);
      check('deleting your account clears it all', r.status === 200 && await gone(arjun), r);
      const admin = await mk('Admin', { role: 'admin' }), victim = await mk('Removed', { company_name: 'X', right_now: 'y', profession: 'Founder', industry: 'Fintech', experience_level: 'senior', twitter: 't', github: 'g', portfolio: 'p' });
      r = await on.call('DELETE', `/api/admin/users/${victim}`, admin);
      check('so does deletion by an admin', r.status === 200 && await gone(victim), r);
      // Third path: the inactivity cycle, which runs at server start.
      const idle = await mk('Idle', { company_name: 'X', right_now: 'y', profession: 'Founder', deletion_scheduled_at: new Date(Date.now() - 1000).toISOString() });
      const third = await startServer(T.server.address().port, { WHY_NOW_JOINED_SINCE: 'all' });
      check('and so does the inactivity clean-up', await waitFor(() => gone(idle), 90000), third.out.slice(-500));
    }

    console.log('\n--- flag off, migration 029 not applied ---');
    const o1 = await mk('Off One', {}, before), o2 = await mk('Off Two', {}, before), oc = await match(o1, o2, '1 hour', before);
    check('the insight doesn\'t exist', (await insight(o1, oc, off)).status === 404);
    check('nor do reports or totals', (await off.call('POST', `/api/connections/${oc}/insight/report`, o1, { kind: 'reason', reason: 'wrong' })).status === 404 && (await off.call('POST', '/api/why-now/count', o1, { metric: 'start_with_this' })).status === 404);
    r = await off.call('PUT', '/api/me', o1, { bio: 'A new biography text', right_now: 'x', company_update: NEWS });
    check('profile edits still save, ignoring the new fields', r.status === 200 && r.body?.bio === 'A new biography text' && !('right_now' in r.body) && !('why_now_enabled' in r.body), r);
    check('the chat still opens', (await off.call('GET', `/api/connections/${oc}`, o1)).status === 200);
    check('export still works', (await off.call('GET', '/api/me/export', o1)).status === 200);
    r = await off.call('DELETE', '/api/me', o1);
    check('accounts can still be deleted', r.status === 200 && !!(await before.query('SELECT deleted_at FROM users WHERE id=$1', [o1])).rows[0].deleted_at, r);
    check('...without noise in the log', !/WhyNow|Why Now cleanup FAILED/.test(off.out), off.out.slice(-400));

    if (KEEP) {
      const token = id => jwt.sign({ id, email: `${id}@example.test`, name: 'T' }, JWT_SECRET, { expiresIn: '12h' });
      const late = await mk('Two Weeks Ago'); const lateConn = await match(maya, late, '15 days');
      const jo = await mk('Jo Likes', { intent: 'build-relationships', right_now: 'looking for two pilot customers', company_name: 'Northbeam', company_update: JSON.stringify({ text: 'Looking for a sales lead', source_url: 'https://northbeam.example.com/careers', date: today }) });
      await q(`INSERT INTO swipes (from_user,to_user,direction) VALUES ($1,$2,'right')`, [jo, maya]);
      await q('DELETE FROM insight_reports'); await q('UPDATE users SET premium=true WHERE id=$1', [maya]);
      fs.writeFileSync(process.env.KEEP_FILE, JSON.stringify({ maya: token(maya), arjun: token(arjun), conn, lateConn, jo }));
      console.log(`\n${pass} passed, ${fail} failed. Server kept on ${on.base}`);
      await new Promise(() => {});
    }
  } finally {
    children.forEach(c => c.kill());
    translators.forEach(t => { t.closeAllConnections?.(); t.close(); });
    await Promise.allSettled([pool.end(), before.end()]);
    await epg.stop().catch(() => {});
  }
}
await main().catch(e => { fail++; console.error('Test crashed:', e); });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
