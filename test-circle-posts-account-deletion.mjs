// Test: deleting an account erases what the member wrote in Circles (server.js "eraseCirclePosts").
//
// Invariants enforced here, on all three deletion paths (own account, admin, 18-month inactivity):
//   * The text, tags, links and public excerpt of the member's posts are gone, and so are the copies in their notifications.
//   * Reports about those posts survive, and still name the reported account. Deleting the rows would cascade to them.
//   * Other members' posts, reports and notifications are untouched.
//   * A post that was public answers 410 (gone) and leaves the public list and the sitemap.
//   * If erasing fails, the deletion is not reported as done and the member can try again.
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

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(here, 'server.js');
const JWT_SECRET = 'test-only-jwt-secret';
let pass = 0, fail = 0;
const check = (label, cond, detail) => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : `  ${JSON.stringify(detail)?.slice(0, 500)}`}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const DDL = `
CREATE TABLE users (id text PRIMARY KEY, email text, password text, name text, bio text, headline text, photos text[] DEFAULT '{}', instagram text, linkedin text, website text, location text,
  lat numeric, lng numeric, skills text[] DEFAULT '{}', interests text[] DEFAULT '{}', currently_exploring text, working_on text, interested_in text, push_token text, verification jsonb,
  role text DEFAULT 'user', banned boolean DEFAULT false, deleted_at timestamptz, deletion_scheduled_at timestamptz, premium boolean DEFAULT false, premium_expires_at timestamptz,
  password_changed_at timestamptz, onboarding_stage text DEFAULT 'complete', email_verified boolean DEFAULT true, last_active timestamptz DEFAULT now(), created_at timestamptz DEFAULT now());
CREATE TABLE reports (id text PRIMARY KEY, from_user text NOT NULL, target_id text NOT NULL, reason text NOT NULL, type text, created_at timestamptz DEFAULT now());
CREATE TABLE messages (id text PRIMARY KEY, connection_id text NOT NULL, sender_id text NOT NULL, text text NOT NULL, image text, created_at timestamptz DEFAULT now());
CREATE TABLE audit_logs (id bigserial PRIMARY KEY, admin_id text NOT NULL, action text NOT NULL, target_id text, created_at timestamptz DEFAULT now());
CREATE TABLE circle_posts (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, text text NOT NULL, tags text[] NOT NULL DEFAULT '{}',
  structured_meta jsonb NOT NULL DEFAULT '{}', links jsonb NOT NULL DEFAULT '[]', created_at timestamptz DEFAULT now());
CREATE TABLE notifications (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, type text NOT NULL, actor_id text REFERENCES users(id) ON DELETE SET NULL,
  actor_name text, actor_photo text, ref_id text, ref_type text NOT NULL DEFAULT 'circle_post', ref_text text, read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
`;
// The real migrations, so the real cascades apply.
const MIGRATIONS = ['010_circle_post_likes.sql', '011_circle_groups.sql', '018_circles_public_indexing.sql'];
const SECRET = 'private words the member wrote';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-circle-del-')); // empty: no .env to load
const pgPort = await freePort(), port = await freePort();
const epg = new EmbeddedPostgres({ databaseDir: path.join(cwd, 'pg'), user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
let child, pool, T, out = '';
try {
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn');
  pool = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database: 'byn' }); pool.on('error', () => {});
  const q = async (sql, args) => (await pool.query(sql, args)).rows;
  await q(DDL);
  for (const f of MIGRATIONS) await pool.query(fs.readFileSync(path.join(here, 'migrations', f), 'utf8'));

  const mk = async (name, extra = {}) => { const row = { id: crypto.randomUUID(), name, email: `${name.toLowerCase()}@example.test`, ...extra }, k = Object.keys(row); await q(`INSERT INTO users (${k}) VALUES (${k.map((_, i) => `$${i + 1}`)})`, Object.values(row)); return row.id; };
  const boss = await mk('Boss', { role: 'admin' }), other = await mk('Other');
  await q(`INSERT INTO circle_groups (id,name,creator_id,privacy) VALUES ('g','Founders',$1,'public')`, [other]);
  const post = (id, by, isPublic) => q(`INSERT INTO circle_posts (id,user_id,text,tags,structured_meta,links,group_id,public_opt_in,public_opt_in_at,public_excerpt,indexed_at)
    VALUES ($1,$2,$3,'{hiring}',$4,$5,'g',$6,now(),$7,$8)`, [id, by, `${SECRET} ${id}`, JSON.stringify({ looking_for: SECRET }), JSON.stringify([`https://example.test/${id}`]), isPublic, isPublic ? SECRET : null, isPublic ? new Date() : null]);
  const note = (id, to, by, ref) => q(`INSERT INTO notifications (id,user_id,type,actor_id,actor_name,ref_id,ref_text) VALUES ($1,$2,'circle_like',$3,'N',$4,$5)`, [id, to, by, ref, SECRET]);
  await post('other-public', other, true); await post('other-reported', other, false);

  // One member per deletion path: a public post, a reported post, and activity on the other member's posts.
  const member = async (name, extra) => {
    const id = await mk(name, extra);
    await post(`${name}-public`, id, true); await post(`${name}-reported`, id, false);
    await q(`INSERT INTO circle_post_reports (id,post_id,from_user,reason) VALUES ($1,$2,$3,'Spam or scam'), ($4,'other-reported',$5,'by the member')`, [`${name}-r`, `${name}-reported`, other, `${name}-r2`, id]);
    await note(`${name}-n`, id, other, `${name}-public`); await note(`${name}-n2`, other, id, 'other-public');
    return id;
  };
  const idle = await member('Idle', { deletion_scheduled_at: new Date(Date.now() - 1000).toISOString() }); // due when the server starts
  const self = await member('Self'), target = await member('Target');
  const written = async id => JSON.stringify(await q(`SELECT to_jsonb(p) x FROM circle_posts p WHERE user_id=$1 UNION ALL SELECT to_jsonb(n) FROM notifications n WHERE user_id=$1 ORDER BY 1`, [id]));
  const before = await written(other);

  T = makeTranslator(pool); await new Promise(r => T.server.listen(0, '127.0.0.1', r));
  const stub = path.join(cwd, 'stub.cjs');
  fs.writeFileSync(stub, `const real = globalThis.fetch; globalThis.fetch = (u, o) => { const s = String(u && u.url || u);
    if (new URL(s).hostname !== '127.0.0.1') throw new Error('test netguard: blocked ' + s); return real(u, o); };`);
  child = spawn(process.execPath, ['-r', stub, APP], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
    SUPABASE_URL: `http://127.0.0.1:${T.server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', BASE_URL: 'https://byn.test', PORT: String(port) } });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  // Generous: a cold start on a busy computer is slow.
  for (const end = Date.now() + 300000; !/Server on port/.test(out) && child.exitCode === null && Date.now() < end;) await sleep(150);
  check('server started', /Server on port/.test(out), out.slice(-400));

  const call = async (id, p, method = 'GET') => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: id ? { Authorization: `Bearer ${jwt.sign({ id }, JWT_SECRET)}` } : {} });
    const text = await r.text(); let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, body, text };
  };
  const deleted = async id => !!(await q('SELECT deleted_at FROM users WHERE id=$1', [id]))[0].deleted_at;
  const erased = async (name, id) => {
    const left = await written(id);
    check(`${name}: nothing the member wrote in Circles is left`, !left.includes(SECRET) && !left.includes('example.test/') && !left.includes('hiring'), left);
    const kept = (await q(`SELECT id FROM circle_post_reports WHERE id IN ($1,$2)`, [`${name}-r`, `${name}-r2`])).length;
    check(`${name}: reports about the member and by the member survive`, kept === 2, kept);
    check(`${name}: the account is deleted`, await deleted(id));
    check(`${name}: the public post answers 410`, (await call(null, `/api/circles/public/${name}-public`)).status === 410);
  };

  console.log('\n--- 18-month inactivity ---');
  for (const end = Date.now() + 30000; !(await deleted(idle)) && Date.now() < end;) await sleep(150);
  await erased('Idle', idle);

  console.log('\n--- a failure is not reported as success ---');
  const live = await call(null, '/api/circles/public/Self-public');
  check('before deletion the public post is readable', live.status === 200 && live.body.excerpt === SECRET, live);
  T.failNext.add('PATCH circle_posts');
  const failed = [await call(self, '/api/me', 'DELETE'), await call(boss, `/api/admin/users/${target}`, 'DELETE')].map(r => r.status);
  T.failNext.delete('PATCH circle_posts');
  check('both paths answer 500 and both accounts remain', failed.join() === '500,500' && !(await deleted(self)) && !(await deleted(target)), failed);

  console.log('\n--- own account, then admin ---');
  check('own account: trying again succeeds', (await call(self, '/api/me', 'DELETE')).status === 200); await erased('Self', self);
  check('admin: trying again succeeds', (await call(boss, `/api/admin/users/${target}`, 'DELETE')).status === 200); await erased('Target', target);

  console.log('\n--- everyone else ---');
  check("the other member's posts and notifications are untouched", (await written(other)) === before, await written(other));
  const list = await call(null, '/api/circles/public-index'), map = await call(null, '/sitemap.xml');
  check("the public list holds only the other member's post", list.status === 200 && list.body.posts.every(p => p.id.startsWith('other-')), list.body);
  check('the sitemap lists no erased post', map.status === 200 && !/\/c\/(Idle|Self|Target)-/.test(map.text), map.status);
  const r = (await call(boss, '/api/admin/reports')).body.reports.find(x => x.id === 'Self-r');
  check('the Reports tab keeps the report and the account, without the text', r?.post_text === null && r.reported?.id === self && r.reported.deleted && r.reason === 'Spam or scam', r);
} catch (e) { check('test ran to the end', false, e.stack); console.log(out.slice(-600)); }
finally {
  if (child && child.exitCode === null) { const gone = new Promise(r => child.once('exit', r)); child.kill(); await Promise.race([gone, sleep(5000)]); }
  T?.server.closeAllConnections(); T?.server.close();
  await pool?.end().catch(() => {}); await epg.stop().catch(() => {});
  try { fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* temp only */ }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
