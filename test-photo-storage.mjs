// Test: photo uploads through the packages production uses (multer + multer-storage-cloudinary) with a stand-in
// Cloudinary. The other upload tests run without Cloudinary and so only cover saving to disk.
//
// Checks: a whole photo arrives with server.js's own settings, its address comes back, the type check and the 8 MB
// limit refuse the rest, and a Cloudinary failure or a broken-off upload is an error rather than a hang or a crash.
// Standalone script (repo convention), no database or network; exit code 1 if any check failed.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express'), multer = require('multer'), { CloudinaryStorage } = require('multer-storage-cloudinary');
const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const check = (label, ok, detail) => { ok ? pass++ : fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  ${JSON.stringify(detail)}`}`); };

let stored = [], removed = [], down = false;
const cloudinary = { uploader: {
  upload_stream(opts, done) {
    const parts = [];
    return new Writable({ write(c, _e, next) { parts.push(c); next(); }, final(next) {
      next(); if (down) return done(new Error('cloudinary down'));
      const body = Buffer.concat(parts); stored.push({ opts, body });
      done(null, { secure_url: 'https://res.cloudinary.com/x/networkapp/a.jpg', bytes: body.length, public_id: 'networkapp/a' });
    } });
  },
  destroy(id, _o, done) { removed.push(id); done(null, { result: 'ok' }); },
} };

// The very settings from server.js, not a copy of them.
const src = fs.readFileSync(path.join(here, 'server.js'), 'utf8');
const from = src.indexOf('const ALLOWED_MIMETYPES'), to = src.indexOf('// ── FILE URL HELPER');
const upload = new Function('multer', 'CloudinaryStorage', 'cloudinary', 'path', 'process', 'USE_CLOUDINARY', 'uuidv4', '__dirname', `${src.slice(from, to)}; return upload;`)(
  multer, CloudinaryStorage, cloudinary, path, { env: { NODE_ENV: 'production' } }, true, () => 'id', here);

const app = express();
app.post('/photo', upload.single('photo'), (req, res) => res.json({ path: req.file?.path, size: req.file?.size }));
app.use((err, _req, res, _next) => { if (!res.headersSent) res.status(500).json({ error: err.message }); });
const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
const send = async (bytes, type = 'image/jpeg', name = 'me.JPG', field = 'photo') => {
  const f = new FormData(); f.append(field, new Blob([bytes], { type }), name);
  const r = await fetch(`http://127.0.0.1:${port}/photo`, { method: 'POST', body: f, signal: AbortSignal.timeout(10000) });
  return { status: r.status, ...(await r.json()) };
};

try {
  const photo = Buffer.alloc(3 * 1024 * 1024, 7);
  let r = await send(photo);
  check('a photo arrives whole and its address comes back', r.status === 200 && r.path === 'https://res.cloudinary.com/x/networkapp/a.jpg' && stored[0]?.body.equals(photo), r);
  check('Cloudinary gets our folder and formats', stored[0]?.opts.folder === 'networkapp' && stored[0].opts.allowed_formats.includes('webp'), stored[0]?.opts);
  r = await send(photo, 'image/gif', 'me.gif');
  check('other file types are refused and not sent on', r.status === 500 && /Only JPEG/.test(r.error) && stored.length === 1, r);
  r = await send(photo, 'image/jpeg', 'me.html');
  check('so is a wrong file ending', r.status === 500 && stored.length === 1, r);
  r = await send(Buffer.alloc(9 * 1024 * 1024));
  check('more than 8 MB is refused', r.status === 500 && /too large/i.test(r.error), r);
  r = await send(photo, undefined, undefined, 'other');
  check('an unexpected field is refused', r.status === 500, r);
  down = true; r = await send(photo); down = false;
  check('a Cloudinary failure is an error, not a success', r.status === 500 && /cloudinary down/.test(r.error), r);
  await new Promise(done => {
    const q = http.request({ port, host: '127.0.0.1', path: '/photo', method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=b', 'Content-Length': 5000000 } });
    q.on('error', () => {}); q.on('close', done);
    q.write('--b\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\nabc'); setTimeout(() => q.destroy(), 200);
  });
  check('the server still works after an upload that broke off', (await send(photo)).status === 200);
} catch (e) { fail++; console.error('TEST CRASHED', e); }
server.closeAllConnections(); server.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
