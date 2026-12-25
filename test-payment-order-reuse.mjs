// Closing the Razorpay window and trying again must reopen the same order, not answer 409 for 15 minutes.
// Real server.js, in-memory database, Razorpay SDK replaced by a stub: nothing leaves this machine.
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

const here = path.dirname(fileURLToPath(import.meta.url));
const SECRET = 'test-only-jwt-secret';
let pass = 0, fail = 0;
const check = (label, ok, detail) => { if (ok) pass++; else fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}  ${ok ? '' : JSON.stringify(detail)}`); };
const mk = (id, role = 'user') => ({ id, email: `${id}@example.test`, name: 'T', role, premium: false, email_verified: true, onboarding_stage: 'complete', photos: [], created_at: '2026-01-01T00:00:00Z' });
const db = { users: [mk('u1'), mk('u2'), mk('admin1', 'admin')], payments: [] };
const ops = {
  eq: (a, b) => String(a) === b, neq: (a, b) => String(a) !== b,
  is: (a, b) => (b === 'null' ? a == null : String(a) === b), gte: (a, b) => a >= b,
};

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://mock');
    const table = url.pathname.replace('/rest/v1/', '');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Range': `*/${Array.isArray(body) ? body.length : 0}` });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (req.method === 'POST' && db[table]) { db[table].push(JSON.parse(raw)); return send(201); }
    if (req.method !== 'GET') return send(204);
    let rows = db[table] || [];
    for (const [k, v] of url.searchParams) {
      const m = /^(eq|neq|is|gte)\.(.*)$/.exec(v);
      if (m) rows = rows.filter(r => ops[m[1]](r[k], m[2]));
    }
    if (url.searchParams.get('order') === 'created_at.desc') rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (url.searchParams.has('limit')) rows = rows.slice(0, Number(url.searchParams.get('limit')));
    if ((req.headers.accept || '').includes('pgrst.object')) {
      return rows.length === 1 ? send(200, rows[0]) : send(406, { code: 'PGRST116', message: 'no rows', details: `${rows.length} rows` });
    }
    send(200, rows);
  });
});
const freePort = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

await new Promise(r => mock.listen(0, '127.0.0.1', r));
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-reuse-'));
const PORT = await freePort();
const stub = path.join(cwd, 'stub.cjs');
fs.writeFileSync(stub, `
const M = require('module'), load = M._load; let n = 0;
M._load = function (r, ...a) {
  if (r !== 'razorpay') return load.call(this, r, ...a);
  return class { constructor() { this.orders = { create: async x => ({ id: 'order_new_' + (++n), amount: x.amount, currency: x.currency }) }; } };
};`);

let out = '';
const child = spawn(process.execPath, ['--require', stub, path.join(here, 'server.js')], {
  cwd, stdio: 'pipe',
  env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${mock.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock', JWT_SECRET: SECRET,
    ADMIN_SECRET: 'test-only-admin-secret', PORT: String(PORT), RAZORPAY_KEY_ID: 'rzp_test_local_only', RAZORPAY_KEY_SECRET: 'test-only',
  },
});
child.stdout.on('data', d => { out += d; });
child.stderr.on('data', d => { out += d; });

try {
  for (let i = 0; i < 225 && !/Server on port/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 200));
  check('server booted', /Server on port/.test(out), out.slice(-300));
  const login = id => jwt.sign({ id, email: `${id}@example.test`, name: 'T' }, SECRET, { expiresIn: '1h' });
  const call = async (method, p, token, body) => {
    const r = await fetch(`http://127.0.0.1:${PORT}${p}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body),
    });
    return { s: r.status, b: await r.json().catch(() => null) };
  };
  const buy = async (id, plan, currency) => {
    const session = await call('POST', '/api/payments/session', login(id), {});
    return call('POST', '/api/payments/create-order', session.b.payment_token, { plan, currency });
  };

  const a = await buy('u1', 'monthly', 'INR');
  const b = await buy('u1', 'monthly', 'INR');
  check('first order is created', a.s === 200 && a.b.order_id === 'order_new_1' && a.b.amount === 24900, a);
  check('second try gets the same order back', b.s === 200 && b.b.order_id === a.b.order_id && b.b.amount === 24900 && b.b.currency === 'INR' && b.b.label === a.b.label, b);
  check('no duplicate payment row', db.payments.length === 1, db.payments);

  const usd = await buy('u1', 'monthly', 'USD');
  const quarter = await buy('u1', 'quarterly', 'INR');
  const other = await buy('u2', 'monthly', 'INR');
  check('another currency gets its own order at its own price', usd.s === 200 && usd.b.order_id !== a.b.order_id && usd.b.amount === 1900 && usd.b.currency === 'USD', usd);
  check('another plan gets its own order', quarter.s === 200 && quarter.b.amount === 59900 && quarter.b.order_id !== a.b.order_id, quarter);
  check('another user never gets this order', other.s === 200 && other.b.order_id !== a.b.order_id, other);

  db.payments.find(p => p.id === a.b.order_id).status = 'paid';
  const afterPaid = await buy('u1', 'monthly', 'INR');
  check('a paid order is never handed back', afterPaid.s === 200 && afterPaid.b.order_id !== a.b.order_id, afterPaid);
  db.payments.find(p => p.id === afterPaid.b.order_id).created_at = new Date(Date.now() - 16 * 60_000).toISOString();
  const late = await buy('u1', 'monthly', 'INR');
  check('an order older than 15 minutes is replaced', late.s === 200 && late.b.order_id !== afterPaid.b.order_id, late);

  const denied = await call('GET', '/api/admin/growth/snapshot', login('u1'));
  const allowed = await call('GET', '/api/admin/growth/snapshot', login('admin1'));
  check('growth snapshot is refused to normal users', [401, 403].includes(denied.s), denied);
  check('growth snapshot works for an admin', allowed.s === 200 && allowed.b.snapshot.growth.users === 2 && !!allowed.b.diagnosis.bottleneck && Array.isArray(allowed.b.waiting), allowed);
} finally { child.kill(); mock.close(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
