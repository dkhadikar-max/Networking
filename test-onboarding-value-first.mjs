// Test: "value first" onboarding (2026-11-30 redesign).
//
//   - Intent is the first step: POST /api/onboarding/intent is accepted while the stage is still
//     'acquisition' (the "how did you hear" question is now optional and asked at the end).
//   - Onboarding completes with a PHOTO; profile strength no longer gates it.
//   - The full bar (score >= 70 + photo) is unchanged on Connect: an under-bar account gets
//     403 PROFILE_INCOMPLETE, and passes the profile/trust guards once PUT /api/me fills the gap.
//   - "How did you hear" is accepted at any stage, never moves the stage, and stays first-touch.
//   - Re-submitting intents from the profile step (Back) replaces them.
//
// Isolated: the REAL server.js (or $SERVER_JS), empty temp cwd (no .env), whitelisted env,
// SUPABASE_URL -> an in-memory PostgREST stub on 127.0.0.1, network guard on fetch.
// Standalone script; exit code = number of failed checks.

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
const JWT_SECRET = 'test-only-jwt-secret';

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(detail ?? '').slice(0, 300)}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); s.on('error', reject); });
async function waitFor(fn, ms = 15000, step = 200) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(step); } }

// ---- in-memory PostgREST stub ----
const tables = { users: new Map(), user_intents: [], user_acquisition: [] };
const ops = [];
const db = http.createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://stub');
    const table = url.pathname.replace(/^\/rest\/v1\//, '');
    const wantObject = (req.headers.accept || '').includes('vnd.pgrst.object+json');
    const prefer = req.headers.prefer || '';
    let body = null; try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { body = null; }
    const send = (status, payload, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...extra }); res.end(payload === undefined ? '' : JSON.stringify(payload)); };
    const list = arr => wantObject ? (arr.length === 1 ? send(200, arr[0]) : send(406, { code: 'PGRST116', message: 'no rows' })) : send(200, arr);
    const eq = k => { const v = url.searchParams.get(k); return v && v.startsWith('eq.') ? v.slice(3) : null; };
    ops.push({ m: req.method, table });
    if (req.method === 'HEAD' || prefer.includes('count=exact')) return send(200, req.method === 'HEAD' ? undefined : [], { 'Content-Range': '*/0' });
    if (table === 'users') {
      const id = eq('id');
      const rows = id ? [tables.users.get(id)].filter(Boolean) : [];
      if (req.method === 'GET') return list(rows);
      if (req.method === 'PATCH') { for (const u of rows) Object.assign(u, body); return list(rows); }
    }
    if (table === 'user_intents') {
      const uid = eq('user_id');
      if (req.method === 'DELETE') { tables.user_intents = tables.user_intents.filter(r => r.user_id !== uid); return list([]); }
      if (req.method === 'POST') {
        for (const r of (Array.isArray(body) ? body : [body])) if (!tables.user_intents.some(x => x.user_id === r.user_id && x.intent === r.intent)) tables.user_intents.push(r);
        return list([]);
      }
    }
    if (table === 'user_acquisition' && req.method === 'POST') {
      const r = Array.isArray(body) ? body[0] : body;
      const existing = tables.user_acquisition.find(x => x.user_id === r.user_id);
      if (!existing) tables.user_acquisition.push(r);
      else if (!prefer.includes('ignore-duplicates')) Object.assign(existing, r);
      return list([]);
    }
    return list([]);
  });
});

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-vf-'));
  const stub = path.join(tmp, 'stub.cjs');
  fs.writeFileSync(stub, `const Module = require('module'); const orig = Module._load;
Module._load = function (request) { if (request === 'resend') { return { Resend: class { constructor() { this.emails = { send: async () => ({ data: { id: 'stub' }, error: null }) }; } } }; } return orig.apply(this, arguments); };
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => { const host = new URL(String(u && u.url || u)).hostname; if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('test netguard: blocked ' + host); return realFetch(u, o); };`);
  await new Promise(r => db.listen(0, '127.0.0.1', r));
  const port = await freePort();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-vf-cwd-'));
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${db.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret',
    PORT: String(port), RESEND_API_KEY: 'test-only-resend-key', ADMIN_EMAILS: 'admin-test@example.test' };
  let out = ''; const child = spawn(process.execPath, ['-r', stub, SERVER_JS], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  let exited = null; child.on('exit', c => { exited = c; });
  await waitFor(() => /Server on port/.test(out) || exited !== null, 60000);
  const base = `http://127.0.0.1:${port}`;
  let ipN = 0;
  const call = async (method, p, as, body) => {
    const tok = jwt.sign({ id: as, email: `${as}@example.test`, name: 'T' }, JWT_SECRET, { expiresIn: '1h' });
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}`, 'X-Forwarded-For': `10.66.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}` }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j };
  };
  const mk = (over = {}) => {
    const id = crypto.randomUUID();
    tables.users.set(id, { id, email: `${id}@example.test`, name: 'Asha Rao', email_verified: true, onboarding_stage: 'acquisition', photos: [], interests: [], intent: 'explore-network', bio: '', location: '', banned: false, deleted_at: null, role: 'user', password: '$2a$12$x', created_at: new Date().toISOString(), ...over });
    return id;
  };
  const U = id => tables.users.get(id);

  try {
    check('server booted', /Server on port/.test(out) && exited === null, out.slice(-400));

    console.log('\n--- intent first ---');
    const a = mk();
    let r = await call('POST', '/api/onboarding/intent', a, { intents: ['Find Co-founder', 'Hiring'] });
    check('intent accepted while stage is still "acquisition" -> 200, stage profile', r.status === 200 && r.body?.stage === 'profile' && U(a).onboarding_stage === 'profile', JSON.stringify(r));
    check('legacy intent set from the first pick', U(a).intent === 'collaborate', U(a).intent);
    r = await call('POST', '/api/onboarding/intent', a, { intents: ['Mentorship'] });
    check('Back + change at the profile step -> 200 and REPLACES the earlier intents', r.status === 200 && tables.user_intents.filter(x => x.user_id === a).map(x => x.intent).join(',') === 'Mentorship', JSON.stringify(tables.user_intents.filter(x => x.user_id === a)));

    console.log('\n--- profile step: who to meet, photo, role, current work and a bio (2026-12-30) ---');
    r = await call('POST', '/api/onboarding/profile', a, { location: 'Pune' });
    check('no photo -> 403 PROFILE_INCOMPLETE photo_required, still on profile', r.status === 403 && r.body?.code === 'PROFILE_INCOMPLETE' && r.body?.photo_required === true && U(a).onboarding_stage === 'profile', JSON.stringify(r.body));
    check('...but what was entered is kept', U(a).location === 'Pune', U(a).location);
    U(a).photos = ['https://res.cloudinary.com/demo/a.jpg'];
    const NEED = { currently_exploring: 'a sales partner', profession: 'Founder', working_on: 'a stock app for restaurants', bio: 'Eight years in restaurant tech' };
    r = await call('POST', '/api/onboarding/profile', a, {});
    check('a photo alone is not enough: 403, names the four missing answers, no longer asks for a photo', r.status === 403 && r.body?.code === 'PROFILE_INCOMPLETE' && r.body.missing?.join() === 'currently_exploring,profession,working_on,bio' && r.body.photo_required === false && /who you would like to meet/.test(r.body.error) && U(a).onboarding_stage === 'profile', JSON.stringify(r.body));
    for (const [field, blank] of [['currently_exploring', ' '], ['profession', '   '], ['working_on', ''], ['bio', '']]) {
      const b = mk({ onboarding_stage: 'profile', photos: ['https://res.cloudinary.com/demo/b.jpg'] });
      r = await call('POST', '/api/onboarding/profile', b, { ...NEED, [field]: blank });
      check(`without ${field} -> 403, still on the profile step, the rest is kept`, r.status === 403 && r.body?.missing?.join() === field && U(b).onboarding_stage === 'profile' && Object.keys(NEED).filter(k => k !== field).every(k => U(b)[k] === NEED[k]), JSON.stringify(r.body));
      r = await call('POST', '/api/onboarding/profile', b, { [field]: NEED[field] });
      check(`...and sending just ${field} then finishes`, r.status === 200 && U(b).onboarding_stage === 'complete', JSON.stringify(r.body));
    }
    r = await call('POST', '/api/onboarding/profile', a, { ...NEED, profession: '\u200b' });
    check('an invisible role does not count', r.status === 403 && r.body?.missing?.join() === 'profession', JSON.stringify(r.body));
    r = await call('POST', '/api/onboarding/profile', a, { ...NEED, bio: 'Too short' });
    check('a bio under 10 characters is refused', r.status === 400 && U(a).onboarding_stage === 'profile', JSON.stringify(r.body));
    r = await call('POST', '/api/onboarding/profile', a, NEED);
    check('all of them, no interests -> 200 stage complete (no score gate)', r.status === 200 && r.body?.stage === 'complete' && U(a).onboarding_stage === 'complete', JSON.stringify(r.body));
    check('response says Connect is not unlocked yet, with the checklist', r.body?.is_profile_complete === false && Array.isArray(r.body?.checklist) && r.body?.required_score === 70, JSON.stringify(r.body));
    check('is_profile_complete stays false on the row (bar unchanged)', U(a).is_profile_complete === false, U(a).is_profile_complete);
    r = await call('POST', '/api/onboarding/intent', a, { intents: ['Hiring'] });
    check('intent after onboarding is complete -> 409 (stage machine still closed)', r.status === 409, JSON.stringify(r));

    console.log('\n--- Connect still needs the full profile ---');
    const target = mk({ onboarding_stage: 'complete', photos: ['https://res.cloudinary.com/demo/t.jpg'] });
    r = await call('POST', '/api/connect', a, { userId: target });
    check('under-bar account -> 403 PROFILE_INCOMPLETE on Connect', r.status === 403 && r.body?.code === 'PROFILE_INCOMPLETE', JSON.stringify(r));
    r = await call('PUT', '/api/me', a, { interests: ['SaaS', 'Design', 'AI / ML'] });
    check('PUT /api/me with 3 interests (+ Pune from earlier) -> profile complete', r.status === 200 && r.body?.is_profile_complete === true && U(a).profile_score >= 70, JSON.stringify({ s: r.status, c: r.body?.is_profile_complete, score: U(a).profile_score }));
    r = await call('POST', '/api/connect', a, { userId: target });
    check('after that, Connect is no longer blocked by the profile or trust guard', r.status !== 403 || !['PROFILE_INCOMPLETE', 'TRUST_TOO_LOW'].includes(r.body?.code), JSON.stringify(r));

    console.log('\n--- "How did you hear" is optional, late and first-touch ---');
    r = await call('POST', '/api/onboarding/acquisition', a, { source: 'LinkedIn' });
    check('answered after onboarding -> 200, stage stays complete', r.status === 200 && r.body?.stage === 'complete' && U(a).onboarding_stage === 'complete', JSON.stringify(r));
    check('stored once', tables.user_acquisition.filter(x => x.user_id === a).length === 1 && tables.user_acquisition.find(x => x.user_id === a).source === 'LinkedIn', JSON.stringify(tables.user_acquisition));
    r = await call('POST', '/api/onboarding/acquisition', a, { source: 'YouTube' });
    check('a second answer does not replace the first', r.status === 200 && tables.user_acquisition.find(x => x.user_id === a).source === 'LinkedIn', JSON.stringify(tables.user_acquisition));
    r = await call('POST', '/api/onboarding/acquisition', a, { source: 'Not a real source' });
    check('unknown source still rejected (400)', r.status === 400, JSON.stringify(r));
    const old = mk();
    r = await call('POST', '/api/onboarding/acquisition', old, { source: 'Instagram' });
    check('old client order still works: acquisition first -> stage intent', r.status === 200 && r.body?.stage === 'intent' && U(old).onboarding_stage === 'intent', JSON.stringify(r));
    const unverified = mk({ email_verified: false });
    r = await call('POST', '/api/onboarding/intent', unverified, { intents: ['Hiring'] });
    check('unverified account still cannot onboard (403)', r.status === 403, JSON.stringify(r));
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
