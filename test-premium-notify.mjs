// PAYMENTS_PAUSED turns checkout into "Notify me": no orders, one saved row per member, list for the admin only.
// Real server.js, in-memory database, Razorpay SDK replaced by a stub: nothing leaves this machine.
// With --serve it stays up on :4555 (paused) so the page can be checked in a browser.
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
const SECRET = 'test-only-jwt-secret';
const SERVE = process.argv.includes('--serve');
let pass = 0, fail = 0;
const check = (label, ok, detail) => { if (ok) pass++; else fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}  ${ok ? '' : JSON.stringify(detail)}`); };
const mk = (id, extra = {}) => ({ id, email: `${id}@example.test`, name: `Name ${id}`, role: 'user', premium: false, email_verified: true, onboarding_stage: 'complete', is_profile_complete: true, photos: [], created_at: '2026-01-01T00:00:00Z', ...extra });
const db = {
  users: [mk('u1'), mk('u2'), mk('gone', { deleted_at: '2026-06-01T00:00:00Z' }), mk('paidup', { premium: true }), mk('banned1', { banned: true }), mk('admin1', { role: 'admin' })],
  payments: [], feedback: [],
};
const ops = {
  eq: (a, b) => String(a) === b, neq: (a, b) => String(a) !== b,
  is: (a, b) => (b === 'null' ? a == null : String(a) === b), gte: (a, b) => a >= b,
};
let feedbackDown = false;
const rpcCalls = [];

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
    if (table === 'feedback' && feedbackDown) return send(500, { message: 'down' });
    if (table.startsWith('rpc/')) { rpcCalls.push(table); return send(200, []); }
    if (req.method === 'POST' && db[table]) { db[table].push({ id: `row${db[table].length}`, ...JSON.parse(raw) }); return send(201); }
    if (req.method !== 'GET') return send(204);
    let rows = db[table] || [];
    for (const [k, v] of url.searchParams) {
      const m = /^(eq|neq|is|gte)\.(.*)$/.exec(v);
      if (m) rows = rows.filter(r => ops[m[1]](r[k], m[2]));
    }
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

const children = [];
async function boot(extraEnv, fixedPort) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-notify-'));
  const port = fixedPort || await freePort();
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
      ADMIN_SECRET: 'test-only-admin-secret', PORT: String(port), RAZORPAY_KEY_ID: 'rzp_test_local_only', RAZORPAY_KEY_SECRET: 'test-only', ...extraEnv,
    },
  });
  children.push(child);
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 300 && !/Server on port/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 200));
  check(`server booted (${JSON.stringify(extraEnv)})`, /Server on port/.test(out), out.slice(-300));
  return async (method, p, token, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body),
    });
    return { s: r.status, b: await r.json().catch(() => null) };
  };
}
const login = id => jwt.sign({ id, email: `${id}@example.test`, name: 'T' }, SECRET, { expiresIn: '1h' });
const buy = async (call, id) => {
  const session = await call('POST', '/api/payments/session', login(id), {});
  return { token: session.b.payment_token, order: await call('POST', '/api/payments/create-order', session.b.payment_token, { plan: 'monthly', currency: 'INR' }) };
};

try {
  if (SERVE) {
    await boot({ PAYMENTS_PAUSED: 'true', CORS_ORIGINS: 'http://127.0.0.1:3006' }, 4555);
    fs.writeFileSync(path.join(os.tmpdir(), 'byn-notify-token.txt'), login('u1'));
    console.log('serving paused backend on :4555');
    await new Promise(() => {});
  }
  const [paused, open] = await Promise.all([boot({ PAYMENTS_PAUSED: 'true' }), boot({})]);

  const cfgPaused = await paused('GET', '/api/payments/config');
  const cfgOpen = await open('GET', '/api/payments/config');
  check('paused: config says not on sale, prices still shown', cfgPaused.b.enabled === false && cfgPaused.b.plans.monthly.INR.amount === 24900, cfgPaused);
  check('switch off: checkout is on sale as before', cfgOpen.b.enabled === true, cfgOpen);

  const blocked = await buy(paused, 'u1');
  check('paused: no order can be created', blocked.order.s === 503 && db.payments.length === 0, blocked.order);
  const sold = await buy(open, 'u1');
  check('switch off: orders still work', sold.order.s === 200 && sold.order.b.amount === 24900 && db.payments.length === 1, sold.order);

  // Someone who paid just before the pause must still get what they bought.
  const orderId = sold.order.b.order_id, payId = 'pay_test1';
  const sig = crypto.createHmac('sha256', 'test-only').update(`${orderId}|${payId}`).digest('hex');
  await paused('POST', '/api/payments/verify', blocked.token, { razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: sig, plan: 'monthly' });
  check('paused: a payment already made still reaches the entitlement step', rpcCalls.includes('rpc/process_payment_entitlement'), rpcCalls);

  const anon = await paused('POST', '/api/premium-interest', null, { plan: 'monthly' });
  check('signed-out visitors are refused', anon.s === 401 && db.feedback.length === 0, anon);
  const bad = await Promise.all(['weekly', 'constructor', undefined].map(plan => paused('POST', '/api/premium-interest', login('u1'), { plan })));
  check('unknown plans are refused', bad.every(r => r.s === 400) && db.feedback.length === 0, bad);

  // Yearly: Rs 1,999 in India, $129 everywhere else.
  const order = async (id, plan, currency) => {
    const s = await open('POST', '/api/payments/session', login(id), {});
    return open('POST', '/api/payments/create-order', s.b.payment_token, { plan, currency });
  };
  const yearly = await order('u2', 'yearly', 'INR');
  const dollars = await order('u2', 'yearly', 'USD');
  check('yearly: the config offers both prices', cfgOpen.b.plans.yearly.INR.amount === 199900 && cfgOpen.b.plans.yearly.USD.amount === 12900, cfgOpen.b.plans.yearly);
  check('yearly: the dollar order is for $129', dollars.s === 200 && dollars.b.amount === 12900 && dollars.b.currency === 'USD', dollars);
  check('yearly: the order is for Rs 1,999', yearly.s === 200 && yearly.b.amount === 199900 && yearly.b.currency === 'INR' && db.payments.filter(p => p.plan === 'yearly').length === 2, yearly);
  const refused = await order('u2', 'constructor', 'INR');
  check('an unknown plan gets no order', refused.s === 400 && db.payments.length === 3, refused);

  const before = await paused('GET', '/api/premium-interest', login('u1'));
  const first = await paused('POST', '/api/premium-interest', login('u1'), { plan: 'quarterly', currency: 'INR' });
  const again = await paused('POST', '/api/premium-interest', login('u1'), { plan: 'monthly', currency: 'USD' });
  const after = await paused('GET', '/api/premium-interest', login('u1'));
  const other = await paused('GET', '/api/premium-interest', login('u2'));
  check('pressing Notify me saves the member', before.b.interested === false && first.s === 200 && after.b.interested === true, { before, first, after });
  check('pressing it twice keeps one row', again.s === 200 && db.feedback.length === 1 && db.feedback[0].message === '₹599/quarter', db.feedback);
  check('other members are unaffected', other.b.interested === false, other);

  // Rows that must not show up: a double tap, a deleted, banned or already-Premium member, ordinary feedback.
  const row = (user_id, category = 'Premium interest') => db.feedback.push({ id: `x${db.feedback.length}`, user_id, category, message: '₹249/month', created_at: '2026-12-26T00:00:00Z' });
  row('u1'); row('gone'); row('banned1'); row('paidup'); row('u2', 'General Feedback');
  const denied = await paused('GET', '/api/admin/growth/snapshot', login('u1'));
  const admin = await paused('GET', '/api/admin/growth/snapshot', login('admin1'));
  check('members cannot read the list', [401, 403].includes(denied.s), denied.s);
  check('admin sees each interested member once', admin.s === 200 && admin.b.interested?.length === 1 && admin.b.interested[0].email === 'u1@example.test', admin.b?.interested);
  check('names and emails stay out of the snapshot sent to the AI', !JSON.stringify(admin.b.snapshot).includes('@example.test'), 'email found');

  feedbackDown = true;
  const failed = await paused('POST', '/api/premium-interest', login('u2'), { plan: 'monthly' });
  const unknown = await paused('GET', '/api/admin/growth/snapshot', login('admin1'));
  check('a failed save is reported, not claimed as saved', failed.s === 500 && !failed.b.ok, failed);
  check('a failed read is "unknown", not an empty list', unknown.s === 200 && unknown.b.interested === null, unknown.b?.interested);
} finally { children.forEach(c => c.kill()); mock.close(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
