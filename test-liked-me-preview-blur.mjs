// Free members must never receive the original photo of someone who liked them, only blurred bytes.
// Real server.js, in-memory database, Cloudinary answered by a stubbed fetch: nothing leaves this machine.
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
const CDN = 'https://res.cloudinary.com/byntest/image/upload/';
let pass = 0, fail = 0;
const check = (label, ok, detail) => { if (ok) pass++; else fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}  ${ok ? '' : JSON.stringify(detail)}`); };
const mk = (id, photos = [], o = {}) => ({ id, email: `${id}@example.test`, name: `Name ${id}`, role: 'user', premium: false, banned: false, deleted_at: null, email_verified: true, onboarding_stage: 'complete', photos, created_at: '2026-01-01T00:00:00Z', ...o });
const likers = [
  mk('good', [`${CDN}v1/networkapp/good.jpg`], { interests: ['HealthTech', 'Private hobby'], company_name: 'Secretcorp', working_on: 'a secret plan', intent: 'Hiring' }),
  mk('broken', [`${CDN}v1/networkapp/broken.jpg`]),        // Cloudinary answers 500
  mk('huge', [`${CDN}v1/networkapp/huge.jpg`]),            // transformation ignored: full-size bytes
  mk('foreign', ['https://res.cloudinary.com/someoneelse/image/upload/v1/x.jpg']),
  mk('elsewhere', ['http://127.0.0.1:1/secret.jpg']),
  mk('nophoto'),
];
const db = {
  users: [mk('free', [], { interests: ['healthtech'] }), mk('prem', [], { premium: true, premium_expires_at: '2099-01-01T00:00:00Z' }), ...likers],
  swipes: ['free', 'prem'].flatMap(to => likers.map(l => ({ from_user: l.id, to_user: to, direction: 'right' }))), connections: [],
};

const mock = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://mock');
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Range': '*/0' }); res.end(body === undefined ? undefined : JSON.stringify(body)); };
  req.resume();
  if (req.method !== 'GET') return send(204);
  let rows = db[url.pathname.replace('/rest/v1/', '')] || [];
  for (const [k, v] of url.searchParams) {
    const eq = /^eq\.(.*)$/.exec(v), list = /^in\.\((.*)\)$/.exec(v);
    if (eq) rows = rows.filter(r => String(r[k]) === eq[1]);
    if (list) { const ids = list[1].split(',').map(s => s.replace(/"/g, '')); rows = rows.filter(r => ids.includes(r[k])); }
  }
  if ((req.headers.accept || '').includes('pgrst.object')) return rows.length === 1 ? send(200, rows[0]) : send(406, { code: 'PGRST116', message: 'no rows', details: `${rows.length} rows` });
  send(200, rows);
});
const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

await new Promise(r => mock.listen(0, '127.0.0.1', r));
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-blur-'));
const PORT = await freePort();
const stub = path.join(cwd, 'stub.cjs');
fs.writeFileSync(stub, `
const real = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const url = String(u.url || u);
  if (url.startsWith('http://127.0.0.1:${mock.address().port}/')) return real(u, o);
  console.log('OUTBOUND ' + url);
  if (url.includes('broken')) return new Response('no', { status: 500 });
  return new Response(Buffer.alloc(url.includes('huge') ? 50000 : 300, 7), { status: 200, headers: { 'content-type': 'image/jpeg' } });
};`);

let out = '';
const child = spawn(process.execPath, ['--require', stub, path.join(here, 'server.js')], {
  cwd, stdio: 'pipe',
  env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${mock.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock', JWT_SECRET: SECRET,
    ADMIN_SECRET: 'test-only-admin-secret', PORT: String(PORT), CLOUDINARY_CLOUD_NAME: 'byntest',
  },
});
child.stdout.on('data', d => { out += d; });
child.stderr.on('data', d => { out += d; });

try {
  for (let i = 0; i < 225 && !/Server on port/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 200));
  check('server booted', /Server on port/.test(out), out.slice(-300));
  const likedMe = async id => {
    const token = jwt.sign({ id, email: `${id}@example.test`, name: 'T' }, SECRET, { expiresIn: '1h' });
    const r = await fetch(`http://127.0.0.1:${PORT}/api/liked-me`, { headers: { Authorization: `Bearer ${token}` } });
    return { s: r.status, b: await r.json().catch(() => null) };
  };
  const outbound = () => [...out.matchAll(/OUTBOUND (\S+)/g)].map(m => m[1]).filter(u => u.includes('cloudinary') || u.includes('secret'));

  const free = await likedMe('free');
  const photos = (free.b?.previews || []).map(p => p.photo);
  check('free member still gets the count and six previews', free.s === 200 && free.b.premium_required === true && free.b.count === 6 && photos.length === 6, free);
  check('no photo URL, id or name anywhere in the answer', !/https?:|cloudinary|networkapp|Name |good/.test(JSON.stringify(free.b)), free.b);
  check('the good photo arrives as image bytes', photos.filter(Boolean).length === 1 && photos.find(Boolean).startsWith('data:image/jpeg;base64,'), photos);
  check('failed, oversized, foreign and missing photos are null, never the original', photos.filter(p => p === null).length === 5, photos);
  const hints = (free.b?.previews || []).map(p => p.hint);
  check('each hidden person has one hint, made only of what both have', hints.every(h => typeof h === 'string' && h) && hints.includes('Both into healthtech'), hints);
  check('nothing the person wrote about themselves is in the answer', !/Private hobby|Secretcorp|secret plan/.test(JSON.stringify(free.b)), free.b);
  check('a preview holds a photo and a hint, nothing else', free.b.previews.every(p => Object.keys(p).sort().join() === 'hint,photo'), free.b.previews[0]);
  const calls = outbound();
  check('only blurred copies from our own Cloudinary account are fetched', calls.length === 3 && calls.every(u => u.startsWith(`${CDN}c_fill,h_16,w_16/e_blur:`)), calls);
  await likedMe('free');
  check('a blurred copy is reused, failures are retried', outbound().filter(u => u.includes('good')).length === 1 && outbound().filter(u => u.includes('broken')).length === 2, outbound());

  const prem = await likedMe('prem');
  check('Premium still gets full profiles with real photos', prem.s === 200 && prem.b.profiles?.length === 6 && prem.b.profiles.find(p => p.id === 'good')?.photos?.[0] === likers[0].photos[0], prem);
} finally { child.kill(); mock.close(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
