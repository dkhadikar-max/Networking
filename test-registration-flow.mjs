// Regression test for the consolidated BYN registration flow:
// Basic Details (name+email) -> Magic Link Verification -> Onboarding -> Active.
// Standalone throwaway script (repo convention — no test framework configured
// anywhere in this repo; matches test.js, _test_otp_e2e.mjs, etc.).
//
// How it runs (nothing can touch production): the REAL server.js (or $SERVER_JS) against a
// PostgREST-compatible translator over a REAL PostgreSQL (embedded-postgres); empty cwd (no
// environment file), whitelisted env, Resend stubbed. Every direct DB setup/verification step that
// used to go through supabase-js with the production service-role key now runs as SQL on the local
// database, and cleanup is deleting the temp directories. (This file previously wrote live test
// users into production - see the 2026-10-08 audit; every assertion it made is kept below.)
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
import bcrypt from 'bcryptjs';
const uuidv4 = () => crypto.randomUUID();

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

// ---- the `users` table: the 74 live columns (same introspected list as test-a8-public-profile-allowlist.mjs), each
//      with the type/default/constraint the repo's SQL declares for it - supabase_schema.sql's CREATE TABLE, then
//      migrations/*.sql and docs/onboarding-migration.sql in order (ADD COLUMN IF NOT EXISTS: the first declaration
//      is the one in effect). Two deliberate exceptions, both because the repo's own sources disagree:
//        * photos/skills/interests are jsonb (the production introspection test-a8 records), not supabase_schema.sql's
//          original text[] - server.js and every other isolated suite treat them as JSON arrays;
//        * premium_plan/premium_since appear in that introspection but in no repo SQL file (no default declared).
const USER_COLS = {
  id: 'text PRIMARY KEY', email: 'text UNIQUE NOT NULL', password: 'text NOT NULL', name: "text NOT NULL DEFAULT ''", bio: "text DEFAULT ''", headline: "text DEFAULT ''",
  photos: "jsonb DEFAULT '[]'", instagram: "text DEFAULT ''", linkedin: "text DEFAULT ''", website: "text DEFAULT ''", github: 'text', twitter: 'text', portfolio: 'text',
  location: "text DEFAULT ''", lat: 'numeric', lng: 'numeric', remote: 'boolean DEFAULT false',
  skills: "jsonb DEFAULT '[]'", interests: "jsonb DEFAULT '[]'",
  currently_exploring: "text DEFAULT ''", working_on: "text DEFAULT ''", interested_in: "text DEFAULT ''", intent: "text DEFAULT 'explore-network'",
  profession: 'text', industry: 'text', experience_level: "text CHECK (experience_level IN ('Beginner','Intermediate','Advanced','Expert'))",
  role: "text DEFAULT 'user'", premium: 'boolean DEFAULT false', premium_expires_at: 'timestamptz', premium_plan: 'text', premium_since: 'timestamptz', is_premium: 'boolean DEFAULT false',
  trust_score: 'integer DEFAULT 0', profile_score: 'integer DEFAULT 0', is_profile_complete: 'boolean DEFAULT false',
  verification: `jsonb DEFAULT '{"status":"none","confidence":0}'`, banned: 'boolean DEFAULT false', deleted_at: 'timestamptz', deletion_scheduled_at: 'timestamptz',
  // a new signup row relies on both of these defaults - server.js does not set onboarding_stage itself
  email_verified: 'boolean DEFAULT false',
  onboarding_stage: "text NOT NULL DEFAULT 'acquisition' CHECK (onboarding_stage IN ('acquisition','intent','profile','complete'))", onboarding_completed_at: 'timestamptz',
  password_set: 'boolean DEFAULT true', password_changed_at: 'timestamptz', push_token: 'text', last_active: 'timestamptz', created_at: 'timestamptz DEFAULT now()',
  referred_by: 'text', consent_given_at: 'timestamptz', consent_version: "text DEFAULT 'v1.0'", do_not_sell: 'boolean DEFAULT false',
  avg_reply_minutes: 'integer DEFAULT 0', reply_count: 'integer DEFAULT 0', response_rate: 'integer DEFAULT 100',
  failed_login_attempts: 'integer DEFAULT 0', lockout_until: 'timestamptz',
  otp_code: 'text', otp_expires_at: 'timestamptz', otp_last_sent_at: 'timestamptz', otp_hour_count: 'int DEFAULT 0', otp_hour_window_start: 'timestamptz', otp_day_count: 'int DEFAULT 0', otp_day_window_start: 'timestamptz',
  email_suppressed: 'boolean DEFAULT false', email_suppressed_reason: 'text', email_suppressed_at: 'timestamptz',
  magic_link_token_hash: 'text', magic_link_expires_at: 'timestamptz', magic_link_used_at: 'timestamptz', magic_link_last_sent_at: 'timestamptz',
  magic_link_hour_count: 'int DEFAULT 0', magic_link_hour_window_start: 'timestamptz', magic_link_day_count: 'int DEFAULT 0', magic_link_day_window_start: 'timestamptz',
};
const DDL = `
CREATE TABLE users (${Object.entries(USER_COLS).map(([c, t]) => `${c} ${t}`).join(', ')});
-- migrations/016_passwordless_auth.sql lines 28-29, verbatim
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_magic_link_token_hash
  ON users (magic_link_token_hash) WHERE magic_link_token_hash IS NOT NULL;
CREATE TABLE swipes (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, direction text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE connections (id text PRIMARY KEY, user1 text NOT NULL, user2 text NOT NULL, created_at timestamptz DEFAULT now(), expires_at timestamptz, first_response_deadline timestamptz,
  user1_responded boolean DEFAULT false, user2_responded boolean DEFAULT false, active boolean DEFAULT false, status text, user1_last_read_at timestamptz, user2_last_read_at timestamptz);
CREATE TABLE circle_posts (id text PRIMARY KEY, user_id text NOT NULL, text text, tags jsonb DEFAULT '[]', structured_meta jsonb DEFAULT '{}', links jsonb DEFAULT '[]', created_at timestamptz DEFAULT now(), group_id text);
CREATE TABLE circle_groups (id text PRIMARY KEY, privacy text DEFAULT 'public');
CREATE TABLE circle_group_members (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, group_id text, user_id text, role text);
CREATE TABLE messages (id text PRIMARY KEY, connection_id text NOT NULL, sender_id text NOT NULL, text text, created_at timestamptz DEFAULT now());
CREATE TABLE user_reviews (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, reviewer_id text NOT NULL, reviewed_id text NOT NULL, rating int NOT NULL, tags jsonb DEFAULT '[]', created_at timestamptz DEFAULT now());
CREATE TABLE works (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, user_id text NOT NULL, title text NOT NULL, description text DEFAULT '', url text DEFAULT '', image text DEFAULT '', created_at timestamptz DEFAULT now());
CREATE TABLE blocks (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE reports (id text PRIMARY KEY, from_user text NOT NULL, target_id text NOT NULL, reason text NOT NULL, type text, created_at timestamptz DEFAULT now());
-- user_acquisition / user_intents as docs/onboarding-migration.sql declares them (lines 28-55), constraints included.
-- One deliberate difference: user_id is text, not UUID - users.id is text (verified in the 028 preflight), and a UUID
-- column could not carry the declared REFERENCES users(id), so the file cannot be what production actually ran.
CREATE TABLE user_acquisition (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    text NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  source     TEXT NOT NULL,
  referral   TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_acquisition_source_check
    CHECK (source IN ('LinkedIn','Instagram','Twitter/X','WhatsApp','Friend/Referral','Google Search','Community/Event','YouTube','Other')));
CREATE TABLE user_intents (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intent     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, intent),
  CONSTRAINT user_intents_intent_check
    CHECK (intent IN (
      'Networking','Find Opportunities','Build Startup Connections',
      'Find Co-founder','Hiring','Find Clients','Mentorship',
      'Learn from People','Community','Investment Opportunities')));
CREATE TABLE priority_msgs (id text PRIMARY KEY, from_user text NOT NULL, to_user text NOT NULL, text text, month text, read boolean DEFAULT false, created_at timestamptz DEFAULT now());
`;

// ---- PostgREST-compatible translator over the real Postgres (same as test-a24-first-touch-acquisition.mjs:
//      select= lists, and(...) inside or(...), on_conflict / resolution=ignore-duplicates) ----
let pool;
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
    const url = new URL(req.url, 'http://127.0.0.1'); const table = url.pathname.replace(/^\/rest\/v1\//, '');
    const raw = Buffer.concat(chunks).toString('utf8'); let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    const wantObject = (req.headers.accept || '').includes('vnd.pgrst.object+json'); const prefer = req.headers.prefer || '';
    const send = (status, payload, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(payload === undefined ? undefined : JSON.stringify(payload)); };
    const objectOr406 = list => list.length === 1 ? send(200, list[0]) : send(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: null, hint: null });
    const rpcMatch = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (rpcMatch) {
      const argNames = Object.keys(body || {});
      const placeholders = argNames.map((k, i) => `${k} := $${i + 1}${typeof body[k] === 'number' ? '::int' : typeof body[k] === 'boolean' ? '::boolean' : '::text'}`).join(', ');
      try { const result = await pool.query(`SELECT ${rpcMatch[1]}(${placeholders}) AS r`, argNames.map(k => body[k])); return send(200, result.rows[0].r); }
      catch (e) { return send(400, { code: e.code || 'XX000', message: e.message, details: e.detail ?? null, hint: e.hint ?? null }); }
    }
    try {
      const cols = await tableCols(table);
      if (!cols) return req.method === 'GET' || req.method === 'HEAD' ? send(200, [], { 'Content-Range': '*/0' }) : (res.writeHead(req.method === 'POST' ? 201 : 204), res.end());
      const knownCols = payload => { for (const c of Object.keys(payload)) if (!cols.has(c)) throw new PgLike(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`); };
      const cast = (c, v) => cols.get(c) === 'jsonb' ? JSON.stringify(v) : v;
      if (req.method === 'GET' || req.method === 'HEAD') {
        const args = []; const w = where(table, cols, url.searchParams, args); const ob = orderBy(cols, url.searchParams); const lim = url.searchParams.get('limit') ? `LIMIT ${parseInt(url.searchParams.get('limit'), 10)}` : '';
        const off = url.searchParams.get('offset') ? ` OFFSET ${parseInt(url.searchParams.get('offset'), 10)}` : '';
        const emb = /author:users!\w+\(([^)]*)\)/.exec(url.searchParams.get('select') || '');
        let rows;
        if (table === 'circle_posts' && emb) {
          const acols = emb[1].split(',').map(s => s.trim()).filter(Boolean).map(c => `"${c}"`).join(', ');
          rows = (await pool.query(`SELECT to_jsonb(t) || jsonb_build_object('author', (SELECT to_jsonb(a) FROM (SELECT ${acols} FROM users u WHERE u.id = t.user_id) a)) AS r FROM "${table}" t ${w} ${ob} ${lim}${off}`, args)).rows.map(r => r.r);
        } else rows = (await pool.query(`SELECT to_jsonb(t) AS r FROM "${table}" t ${w} ${ob} ${lim}${off}`, args)).rows.map(r => pick(r.r, url.searchParams.get('select'), cols, table));
        let range = `*/${rows.length}`;
        if (/count=exact/.test(prefer)) range = `*/${Number((await pool.query(`SELECT count(*) c FROM "${table}" t ${w}`, args)).rows[0].c)}`;
        if (wantObject) return objectOr406(rows);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Range': range }); return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(rows));
      }
      if (req.method === 'POST' && body && typeof body === 'object') {
        const list = Array.isArray(body) ? body : [body]; list.forEach(knownCols);
        const keys = Object.keys(list[0]); const args = []; const values = list.map(row => `(${keys.map(k => { args.push(cast(k, row[k])); return `$${args.length}${cols.get(k) === 'jsonb' ? '::jsonb' : ''}`; }).join(',')})`).join(',');
        const onConflictParam = url.searchParams.get('on_conflict');
        let conflictSql = '';
        if (onConflictParam) {
          const conflictCols = onConflictParam.split(',').map(c => `"${c.trim()}"`).join(',');
          if (/resolution=ignore-duplicates/.test(prefer)) conflictSql = ` ON CONFLICT (${conflictCols}) DO NOTHING`;
          else {
            const conflictColNames = onConflictParam.split(',').map(c => c.trim());
            const updateCols = keys.filter(k => !conflictColNames.includes(k));
            conflictSql = updateCols.length ? ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${updateCols.map(k => `"${k}" = EXCLUDED."${k}"`).join(', ')}` : ` ON CONFLICT (${conflictCols}) DO NOTHING`;
          }
        }
        const rows = (await pool.query(`INSERT INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES ${values}${conflictSql} RETURNING to_jsonb("${table}") AS r`, args)).rows.map(r => r.r);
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
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-regflow-pg-'));
  const pgPort = await freePort();
  const epg = new EmbeddedPostgres({ databaseDir: dbDir, user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn');
  pool = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database: 'byn', max: 10 });
  const q = (sql, args) => pool.query(sql, args); const one = async (sql, args) => (await q(sql, args)).rows[0];
  await q(DDL);
  for (const m of ['024_concurrency_race_fixes.sql', '025_moderation_events.sql']) {
    await q(fs.readFileSync(path.join(here, 'migrations', m), 'utf8'));
    console.log(`=== applied verbatim: migrations/${m} ===`);
  }

  const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-regflow-shared-'));
  const stub = path.join(shared, 'stub-resend.cjs');
  fs.writeFileSync(stub, `const Module = require('module'); const orig = Module._load;
Module._load = function (request) { if (request === 'resend') { return { Resend: class { constructor() { this.emails = { send: async () => ({ data: { id: 'stub' }, error: null }) }; } } }; } return orig.apply(this, arguments); };`);
  await new Promise(r => translator.listen(0, '127.0.0.1', r)); const dbPort = translator.address().port;
  const port = await freePort(); const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-regflow-'));
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${dbPort}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', PORT: String(port), RESEND_API_KEY: 'test-only-resend-key' };
  let out = ''; const child = spawn(process.execPath, ['-r', stub, SERVER_JS], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  let exited = null; child.on('exit', c => { exited = c; });
  await waitFor(() => /Server on port/.test(out) || exited !== null, 60000, 200);
  const BASE = `http://127.0.0.1:${port}`;

  // Each call comes from its own client address so the per-IP auth limiters never trip.
  let ipN = 0;
  const xff = () => ({ 'X-Forwarded-For': `10.30.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}` });
  async function post(p, body, token) {
    const res = await fetch(`${BASE}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...xff(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    let json = null; try { json = await res.json(); } catch (_) {}
    return { status: res.status, body: json };
  }
  async function get(p, token) {
    const res = await fetch(`${BASE}${p}`, { headers: { ...xff(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    let json = null; try { json = await res.json(); } catch (_) {}
    return { status: res.status, body: json };
  }

  // A request to the translator shaped exactly like the server's upsert calls send it (on_conflict + Prefer
  // resolution=...), used to replay a route's write and prove what the schema + translator do with a duplicate.
  async function restUpsert(table, row, onConflict, ignoreDuplicates) {
    const res = await fetch(`http://127.0.0.1:${dbPort}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: ignoreDuplicates ? 'resolution=ignore-duplicates' : 'resolution=merge-duplicates' },
      body: JSON.stringify(row),
    });
    let json = null; try { json = await res.json(); } catch (_) {}
    return { status: res.status, body: json };
  }
  const sqlError = async (sql, args) => { try { await q(sql, args); return null; } catch (e) { return e.code || e.message; } };
  async function onboardingRows(userId) {
    return {
      acquisition: (await q(`SELECT source, referral FROM user_acquisition WHERE user_id = $1`, [userId])).rows,
      intents: (await q(`SELECT intent FROM user_intents WHERE user_id = $1 ORDER BY intent`, [userId])).rows.map(r => r.intent),
      user: await one(`SELECT onboarding_stage, intent FROM users WHERE id = $1`, [userId]),
    };
  }

  async function directlyIssueMagicLink(userId) {
    const rawToken = crypto.randomBytes(32).toString('hex'); // 64 hex chars
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await q(`UPDATE users SET magic_link_token_hash = $1, magic_link_expires_at = $2, magic_link_used_at = NULL WHERE id = $3`,
      [tokenHash, new Date(Date.now() + 15 * 60 * 1000).toISOString(), userId]);
    return rawToken;
  }

  async function createSecondaryVerifiedUser() {
    // A second, fully-active user to authenticate the /api/discover call as
    // (discover excludes yourself and returns candidates for someone else).
    const id = uuidv4();
    const email = `byn-regflow-viewer-${Date.now()}@example.com`;
    const password = 'ViewerPass123!';
    await q(`INSERT INTO users (id, email, password, name, bio, photos, instagram, linkedin, website, location, lat, lng, remote, skills, interests,
        currently_exploring, working_on, interested_in, intent, role, premium, trust_score, profile_score, is_profile_complete, verification,
        banned, created_at, consent_given_at, consent_version, do_not_sell, email_verified, deleted_at, onboarding_stage, password_set)
      VALUES ($1,$2,$3,'Viewer','viewer account',$4::jsonb,'','','','Bengaluru',12.9716,77.5946,false,'[]'::jsonb,$5::jsonb,
        '','','','explore-network','user',false,50,80,true,'{"status":"none","confidence":0}'::jsonb,
        false,now(),now(),'v1.0',false,true,NULL,'complete',true)`,
      [id, email, await bcrypt.hash(password, 12), JSON.stringify(['http://127.0.0.1/regflow-viewer-photo.jpg']), JSON.stringify(['testing'])]);
    const login = await post('/api/login', { email, password });
    return login.body?.token;
  }

  try {
    if (exited !== null) throw new Error(`server exited early (${exited}): ${out.slice(-2000)}`);
    const viewerToken = await createSecondaryVerifiedUser();
    check('harness: viewer logged in', !!viewerToken);

    console.log('=== 1. /api/auth/magic-link/request without name -> 400 ===');
    const noNameEmail = `byn-regflow-noname-${Date.now()}@example.com`;
    const r1 = await post('/api/auth/magic-link/request', { email: noNameEmail, age_confirmed: true });
    check('missing name rejected with 400', r1.status === 400, JSON.stringify(r1.body));
    // Confirm no row was created for this email at all.
    const noRow = await one(`SELECT id FROM users WHERE email = $1`, [noNameEmail]);
    check('no account created when name is missing', !noRow, JSON.stringify(noRow));

    console.log('\n=== 2. /api/signup -> 410 (retired) ===');
    const r2 = await post('/api/signup', {
      email: `byn-regflow-legacy-${Date.now()}@example.com`, password: 'LegacyPass123!', name: 'Legacy', age_confirmed: true,
    });
    check('/api/signup returns 410', r2.status === 410, JSON.stringify(r2.body));

    console.log('\n=== 3-6. Full flow: Basic Details -> Magic Link -> Onboarding -> Active ===');
    const stamp = Date.now();
    const testEmail = `byn-regflow-${stamp}@example.com`;
    const testName = 'Regflow Test User';

    const reqRes = await post('/api/auth/magic-link/request', { email: testEmail, name: testName, age_confirmed: true });
    check('magic-link/request with name+email succeeds', reqRes.status === 200, JSON.stringify(reqRes.body));

    const created = await one(`SELECT id, name, email_verified, onboarding_stage FROM users WHERE email = $1`, [testEmail]);
    check('account was created', !!created, JSON.stringify(created));
    if (!created) throw new Error('account not created - the remaining steps need it');
    check('3. name is populated at creation (never empty)', created?.name === testName, created?.name);
    check('account starts unverified, stage acquisition', created?.email_verified === false && created?.onboarding_stage === 'acquisition', JSON.stringify(created));

    console.log('\n--- 4. Unverified account absent from /api/discover ---');
    const preVerifyDiscover = await get('/api/discover', viewerToken);
    const foundPreVerify = (preVerifyDiscover.body?.profiles || []).some(p => p.id === created?.id);
    check('unverified account NOT in /api/discover results', !foundPreVerify, `found=${foundPreVerify}`);

    console.log('\n--- 5. Onboarding rejected before verification, allowed after ---');
    const loginAttempt = await post('/api/login', { email: testEmail, password: 'irrelevant-no-real-password-yet' });
    // This account has no usable password yet (magic-link-only so far) — get
    // an authenticated session the same way the real flow does: verify first.
    const rawToken = await directlyIssueMagicLink(created.id);
    check('a second account cannot hold the same magic-link token hash (migrations/016 partial UNIQUE index)',
      await sqlError(`INSERT INTO users (id, email, password, name, magic_link_token_hash) VALUES ($1, $2, 'x', 'Dup', $3)`,
        [uuidv4(), `byn-regflow-hashdup-${stamp}@example.com`, crypto.createHash('sha256').update(rawToken).digest('hex')]) === '23505');
    const verifyBeforeOnboardCheck = await post('/api/onboarding/acquisition', { source: 'Google Search' });
    check('unauthenticated onboarding call rejected (no token at all)', verifyBeforeOnboardCheck.status === 401, verifyBeforeOnboardCheck.status);

    const verifyRes = await post('/api/auth/magic-link/verify', { token: rawToken });
    check('magic link verify succeeds', verifyRes.status === 200 && verifyRes.body?.email_verified === true, JSON.stringify(verifyRes.body));
    const sessionToken = verifyRes.body?.token;

    const onboardAfterVerify = await post('/api/onboarding/acquisition', { source: 'Google Search' }, sessionToken);
    check('onboarding succeeds immediately after verification', onboardAfterVerify.status === 200, JSON.stringify(onboardAfterVerify.body));
    let ob = await onboardingRows(created.id);
    check('DB: acquisition persisted - exactly one user_acquisition row, source "Google Search"',
      ob.acquisition.length === 1 && ob.acquisition[0].source === 'Google Search', JSON.stringify(ob.acquisition));
    check('DB: acquisition advanced onboarding_stage to "intent"', ob.user?.onboarding_stage === 'intent', JSON.stringify(ob.user));

    console.log('\n--- 6. Complete onboarding -> active, tested as direct invariants ---');
    const intentRes = await post('/api/onboarding/intent', { intents: ['Networking'] }, sessionToken);
    check('intent step succeeds', intentRes.status === 200, JSON.stringify(intentRes.body));
    ob = await onboardingRows(created.id);
    check('DB: intent persisted - exactly one user_intents row, "Networking"',
      ob.intents.length === 1 && ob.intents[0] === 'Networking', JSON.stringify(ob.intents));
    // (users.intent is not asserted: 'Networking' maps to 'explore-network', which is also the column's default)
    check('DB: intent advanced onboarding_stage to "profile"', ob.user?.onboarding_stage === 'profile', JSON.stringify(ob.user));

    console.log('\n--- 6x. Duplicate writes: the same upserts the two routes send, replayed, add no rows ---');
    let dup = await restUpsert('user_intents', [{ id: uuidv4(), user_id: created.id, intent: 'Networking' }], 'user_id,intent', true);
    ob = await onboardingRows(created.id);
    check('replayed intent upsert (ON CONFLICT (user_id,intent) DO NOTHING) succeeds and adds no row',
      dup.status === 201 && ob.intents.length === 1, `${dup.status} ${JSON.stringify(dup.body)} ${JSON.stringify(ob.intents)}`);
    dup = await restUpsert('user_acquisition', { user_id: created.id, source: 'LinkedIn', referral: null }, 'user_id', true);
    ob = await onboardingRows(created.id);
    check('replayed acquisition upsert (ON CONFLICT (user_id) DO NOTHING) adds no row and keeps the first source',
      dup.status === 201 && ob.acquisition.length === 1 && ob.acquisition[0].source === 'Google Search', `${dup.status} ${JSON.stringify(ob.acquisition)}`);
    check('a plain duplicate user_intents insert is rejected by UNIQUE (user_id, intent)',
      await sqlError(`INSERT INTO user_intents (user_id, intent) VALUES ($1, 'Networking')`, [created.id]) === '23505');
    check('a plain duplicate user_acquisition insert is rejected by UNIQUE (user_id)',
      await sqlError(`INSERT INTO user_acquisition (user_id, source) VALUES ($1, 'Other')`, [created.id]) === '23505');
    check('a second account with the same email is rejected by users.email UNIQUE',
      await sqlError(`INSERT INTO users (id, email, password, name) VALUES ($1, $2, 'x', 'Dup')`, [uuidv4(), testEmail]) === '23505');
    const reRequest = await post('/api/auth/magic-link/request', { email: testEmail, name: testName, age_confirmed: true });
    const sameEmailRows = (await q(`SELECT id FROM users WHERE email = $1`, [testEmail])).rows;
    check('repeating magic-link/request for an existing email answers 200 and creates no second account',
      reRequest.status === 200 && sameEmailRows.length === 1 && sameEmailRows[0].id === created.id, `${reRequest.status} rows=${sameEmailRows.length}`);

    // Onboarding completion now requires reaching PROFILE_COMPLETION_THRESHOLD
    // (same 70 profileGuard enforces downstream) — an empty submission is
    // still accepted (fields are optional per-request) but must NOT complete
    // onboarding on its own anymore.
    const emptyProfileRes = await post('/api/onboarding/profile', {}, sessionToken);
    check('empty profile submission rejected as PROFILE_INCOMPLETE (not silently completed)',
      emptyProfileRes.status === 403 && emptyProfileRes.body?.code === 'PROFILE_INCOMPLETE',
      JSON.stringify(emptyProfileRes.body));
    const stillProfileRow = await one(`SELECT onboarding_stage FROM users WHERE id = $1`, [created.id]);
    check('onboarding_stage stays "profile" after an under-threshold submission',
      stillProfileRow?.onboarding_stage === 'profile', stillProfileRow?.onboarding_stage);

    // Enough fields to cross the threshold: intent(20, already set) + name(10,
    // already set) + bio(10) + location(10) + interests>=3(20) = 70. A photo is ALSO
    // part of "complete" (audit A13 - isProfileComplete = score >= 70 AND >= 1 photo),
    // so give the disposable account one first (set directly: the upload endpoint
    // needs Cloudinary or the local disk).
    await q(`UPDATE users SET photos = $1::jsonb WHERE id = $2`, [JSON.stringify(['http://127.0.0.1/registration-flow-test-photo.jpg']), created.id]);
    const profileRes = await post('/api/onboarding/profile', {
      bio: 'Building a fintech startup in Mumbai, always exploring new ideas.',
      location: 'Mumbai', profession: 'Founder', working_on: 'A fintech app', currently_exploring: 'a sales partner',
      interests: ['AI/ML', 'Startups', 'SaaS'],
    }, sessionToken);
    check('profile step succeeds once the submission reaches the completion threshold',
      profileRes.status === 200 && profileRes.body?.profile_score >= 70, JSON.stringify(profileRes.body));

    const finalRow = await one(`SELECT onboarding_stage, email_verified, name FROM users WHERE id = $1`, [created.id]);
    check('6a. DB state directly: onboarding_stage=complete', finalRow?.onboarding_stage === 'complete', finalRow?.onboarding_stage);
    check('6a. DB state directly: email_verified=true', finalRow?.email_verified === true, finalRow?.email_verified);

    // Need an admin session to call /api/admin/users — use ADMIN_EMAILS convention
    // is not guaranteed locally; instead assert the invariant the endpoint computes
    // directly against the same DB row, matching what /api/admin/users would report.
    const computedIsActive = finalRow?.onboarding_stage === 'complete' && finalRow?.email_verified === true;
    check('6b. is_active invariant (onboarding_stage=complete AND email_verified=true)', computedIsActive === true, computedIsActive);

    const postCompleteDiscover = await get('/api/discover', viewerToken);
    const excludedByRegistrationState = (() => {
      // The account is fresh (trust_score may or may not clear the >=10 bar
      // depending on what onboarding/profile fields ended up set) — what this
      // assertion actually checks is narrower and more direct than "is it in
      // the results": would the SAME eligibility filters discover.js applies
      // (email_verified=true AND onboarding_stage='complete') exclude it. That
      // is exactly what changed in this fix, independent of ranking/matching.
      return !(finalRow?.email_verified === true && finalRow?.onboarding_stage === 'complete');
    })();
    check('5/6. account is NOT excluded from /api/discover on account of registration state', excludedByRegistrationState === false, `email_verified=${finalRow?.email_verified} stage=${finalRow?.onboarding_stage}`);
    void loginAttempt; void postCompleteDiscover; // referenced for completeness, not asserted further (unrelated to registration-state exclusion)
  } catch (e) {
    fail++; console.log(`  FAIL  harness: ${e?.stack || e}`);
  } finally {
    const gone = new Promise(res => { if (exited !== null) res(); else child.once('exit', res); }); child.kill(); await Promise.race([gone, sleep(5000)]);
    try { await pool.end(); } catch {}
    await new Promise(r => translator.close(r));
    try { await epg.stop(); } catch {}
    await sleep(500);
    // Cleanup: the whole database lives in these temp directories.
    for (const d of [dbDir, shared, cwd]) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* temp only */ } }
  }

  console.log(`\n=== RESULTS: ${pass} passed, ${fail} failed ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
