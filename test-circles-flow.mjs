// Test: Circles end to end - post what you need, the right person raises a hand, a conversation starts.
//
// Invariants enforced here:
//   * A link added in the composer is kept, whichever shape the client sends it in, and the server never
//     trusts the client's card.
//   * Every feed shows each visible post exactly once when paged with next_offset, however many are hidden.
//   * For You ranks across the recent pool, not just the last page; Near Me does not end at an empty page.
//   * Posts in a private circle are seen, liked, answered and reported by its members only.
//   * Raising a hand tells the author once; only the author sees who did.
//   * An invitation is the only way into a private circle; it works only while its sender could send it, and
//     removing a member ends it.
//   * A circle's admin can remove any post in it, and nobody else's anywhere else.
//   * A post report reaches the list moderators read, and hides the post from the person who reported it.
//   * A failed write is never reported as done.
//
// How it runs (nothing can touch production): the REAL server.js against a PostgREST-compatible translator over
// a REAL PostgreSQL (embedded-postgres) with the real Circles migrations; empty cwd (no .env), whitelisted env,
// no real email, any outside address refused. Requires (test-only): npm install --no-save embedded-postgres pg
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
const APP = process.env.SERVER_JS ? path.resolve(process.env.SERVER_JS) : path.join(here, 'server.js');
const JWT_SECRET = 'test-only-jwt-secret';
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(JSON.stringify(detail) ?? '').slice(0, 500)}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); s.on('error', reject); });
async function waitFor(fn, ms = 5000, step = 100) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(step); } }

// Tables the Circles migrations build on, as in supabase_schema.sql.
const DDL = `
CREATE TABLE users (
  id text PRIMARY KEY, email text UNIQUE, password text, name text NOT NULL DEFAULT '', bio text DEFAULT '', headline text DEFAULT '', photos text[] DEFAULT '{}',
  location text DEFAULT '', lat numeric, lng numeric, skills text[] DEFAULT '{}', interests text[] DEFAULT '{}', intent text, role text DEFAULT 'user',
  premium boolean DEFAULT false, premium_expires_at timestamptz, trust_score int DEFAULT 10, profile_score int DEFAULT 80, is_profile_complete boolean DEFAULT true,
  verification jsonb DEFAULT '{"status":"none","confidence":0}', banned boolean DEFAULT false, deleted_at timestamptz, email_verified boolean DEFAULT true,
  onboarding_stage text DEFAULT 'complete', password_changed_at timestamptz, push_token text, last_active timestamptz DEFAULT now(), created_at timestamptz DEFAULT now());
CREATE TABLE connections (id text PRIMARY KEY, user1 text NOT NULL, user2 text NOT NULL, created_at timestamptz DEFAULT now(), expires_at timestamptz, active boolean DEFAULT false, status text);
CREATE TABLE blocks (id text PRIMARY KEY DEFAULT gen_random_uuid()::text, from_user text NOT NULL, to_user text NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE reports (id text PRIMARY KEY, from_user text NOT NULL, target_id text NOT NULL, reason text NOT NULL, type text, created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX reports_one_per_pair ON reports (from_user, target_id) WHERE type IS NULL;
CREATE TABLE circle_posts (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, text text NOT NULL, tags text[] NOT NULL DEFAULT '{}',
  structured_meta jsonb NOT NULL DEFAULT '{}', links jsonb NOT NULL DEFAULT '[]', created_at timestamptz DEFAULT now());
CREATE TABLE notifications (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, type text NOT NULL, actor_id text REFERENCES users(id) ON DELETE SET NULL,
  actor_name text, actor_photo text, ref_id text, ref_type text NOT NULL DEFAULT 'circle_post', ref_text text, read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
`;

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'byn-cf-'));
  const pgPort = await freePort();
  const epg = new EmbeddedPostgres({ databaseDir: path.join(tmp, 'pg'), user: 'postgres', password: 'pw', port: pgPort, persistent: false, initdbFlags: ['--encoding=UTF8'], onLog: () => {}, onError: () => {} });
  await epg.initialise(); await epg.start(); await epg.createDatabase('byn');
  const pool = new pg.Pool({ host: '127.0.0.1', port: pgPort, user: 'postgres', password: 'pw', database: 'byn', max: 8 }); pool.on('error', () => {});
  const q = async (sql, args) => (await pool.query(sql, args)).rows;
  const count = async (sql, args) => Number((await q(`SELECT count(*) c FROM ${sql}`, args))[0].c);
  let child, exited = null, out = '';
  const T = makeTranslator(pool);
  try {
    await pool.query(DDL);
    for (const f of ['010_circle_post_likes.sql', '011_circle_groups.sql', '018_circles_public_indexing.sql']) await pool.query(fs.readFileSync(path.join(here, 'migrations', f), 'utf8'));
    await new Promise(r => T.server.listen(0, '127.0.0.1', r));
    const cwd = path.join(tmp, 'cwd'); fs.mkdirSync(cwd); // empty: no .env to load
    const stub = path.join(tmp, 'stub.cjs');
    fs.writeFileSync(stub, `const Module = require('module'); const orig = Module._load;
Module._load = function (request) { if (request === 'resend') return { Resend: class { constructor() { this.emails = { send: async () => ({ data: { id: 'stub' }, error: null }) }; } } }; return orig.apply(this, arguments); };
const real = globalThis.fetch;
globalThis.fetch = (u, o) => { if (new URL(String(u && u.url || u)).hostname !== '127.0.0.1') return Promise.reject(new Error('test netguard')); return real(u, o); };`);
    const port = await freePort();
    child = spawn(process.execPath, ['-r', stub, APP], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: cwd, USERPROFILE: cwd,
      SUPABASE_URL: `http://127.0.0.1:${T.server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key', JWT_SECRET, ADMIN_SECRET: 'test-only-admin-secret', RESEND_API_KEY: 'test-only', PORT: String(port) } });
    child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; }); child.on('exit', c => { exited = c ?? -1; });
    await waitFor(() => /Server on port/.test(out) || exited !== null, 120000);
    check('server booted', /Server on port/.test(out) && exited === null, out.slice(-400));

    let ipN = 0;
    const call = async (method, p, as, body) => {
      const r = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, headers: { Authorization: `Bearer ${jwt.sign({ id: as, email: 'x@example.test', name: 'T' }, JWT_SECRET, { expiresIn: '1h' })}`,
        'X-Forwarded-For': `10.7.${Math.floor(++ipN / 250)}.${ipN % 250 + 1}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    const insert = async (table, row) => { const k = Object.keys(row); await q(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map((_, n) => `$${n + 1}`).join(',')})`, Object.values(row)); return row.id; };
    const mk = (name, f = {}) => { const id = crypto.randomUUID(); return insert('users', { id, email: `${id}@example.test`, name, bio: 'Builds useful things', headline: `${name} headline`, photos: ['https://img.test/a.jpg'], interests: ['AI', 'SaaS', 'Design'], intent: 'find-cofounder', location: 'Pune', ...f }); };
    let clock = 0; // each seeded post is a minute older than the one before
    const mkPost = (user, text, f = {}) => insert('circle_posts', { id: `cp_${crypto.randomUUID()}`, user_id: user, text, tags: ['Seeking'], created_at: new Date(Date.now() - ++clock * 60000).toISOString(), ...f });
    const connect = (a, b, f = {}) => insert('connections', { id: crypto.randomUUID(), user1: a, user2: b, active: true, ...f });
    const post = (as, extra = {}) => call('POST', '/circles/posts', as, { text: 'Need a designer for two weeks', tags: ['Seeking'], structured_meta: { looking_for: 'Designer' }, ...extra });
    const one = (as, id) => call('GET', `/circles/posts/${id}`, as);
    const seen = async (as, id) => (await one(as, id)).body?.post || {};
    const texts = r => (r.body?.posts || []).map(p => p.text);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    // Reads a feed to the end the way the app does; gives up after 30 pages.
    const readAll = async (as, qs, limit = 5) => {
      const got = [], sizes = []; let offset = 0;
      for (let i = 0; i < 30; i++) {
        const r = await call('GET', `/circles/feed?${qs}&limit=${limit}&offset=${offset}`, as);
        got.push(...texts(r)); sizes.push(r.body?.posts?.length); offset = r.body?.next_offset ?? offset + limit;
        if (!r.body?.hasMore) break;
      }
      return { got, sizes };
    };

    const ana = await mk('Ana'), ben = await mk('Ben'), cy = await mk('Cy'), dee = await mk('Dee');

    console.log('\n--- posting ---');
    let r = await post(ana, { links: [{ url: 'https://example.com/a', title: 'FAKE BANK', image: 'https://evil.test/x.png' }, 'https://example.com/b', { url: 'javascript:alert(1)' }] });
    check('a post with links is created', r.status === 201 && !!r.body?.id, r);
    const first = r.body?.id;
    const stored = (await q('SELECT links FROM circle_posts WHERE id=$1', [first]))[0]?.links;
    check('both links are kept, in either shape; the script address is dropped', same(stored?.map(l => l.url ?? l), ['https://example.com/a', 'https://example.com/b']), stored);
    check('...and the card text sent by the client is not used', !/FAKE|evil\.test/.test(JSON.stringify(stored)), stored);
    check('no tag -> 400', (await post(ana, { tags: [] })).status === 400);
    check('over 250 words -> 400', (await post(ana, { text: 'w '.repeat(251) })).status === 400);
    check('250 enormous words -> 400', (await post(ana, { text: 'w'.repeat(5001) })).status === 400);
    r = await call('PATCH', `/circles/posts/${first}`, ana, { text: 'Need a brand designer' });
    check('the author can edit', r.status === 200 && (await seen(ana, first)).text === 'Need a brand designer', r);
    check('someone else cannot edit', (await call('PATCH', `/circles/posts/${first}`, ben, { text: 'x' })).status === 403);
    await q(`UPDATE circle_posts SET created_at = now() - interval '31 minutes' WHERE id=$1`, [first]);
    check('after 30 minutes the author cannot either', (await call('PATCH', `/circles/posts/${first}`, ana, { text: 'x' })).status === 403);

    console.log('\n--- raising a hand ---');
    let p = await seen(ben, first);
    check("before: not sent, no chat, nobody's names", p.interest_sent === false && p.connection_id === null && !('interested' in p), p);
    await call('POST', `/circles/posts/${first}/collaborate`, ben); r = await call('POST', `/circles/posts/${first}/collaborate`, ben);
    check('interest is recorded once, however often it is tapped', r.status === 200 && await count(`notifications WHERE type='circle_collaborate' AND ref_id=$1`, [first]) === 1, r);
    check('the sender sees it was sent', (await seen(ben, first)).interest_sent === true);
    p = await seen(ana, first);
    check('the author sees who', same(p.interested, [{ id: ben, name: 'Ben', photo: 'https://img.test/a.jpg', headline: 'Ben headline' }]), p);
    p = await seen(cy, first);
    check('a third person sees neither', p.id === first && !('interested' in p) && p.interest_sent === false, p);
    check('own post -> 400', (await call('POST', `/circles/posts/${first}/collaborate`, ana)).status === 400);
    const chat = await connect(ana, ben);
    check('once connected, the post opens that chat', (await seen(ben, first)).connection_id === chat);
    await connect(ana, cy, { active: false, expires_at: new Date(Date.now() - 1000).toISOString() });
    check('an expired match does not', (await seen(cy, first)).connection_id === null);
    await q('INSERT INTO blocks (from_user,to_user) VALUES ($1,$2)', [ana, ben]);
    check('after a block, the author no longer sees that person', same((await seen(ana, first)).interested, []));
    check('...and that person no longer sees the post', (await one(ben, first)).status === 404);
    await q('DELETE FROM blocks');
    T.failNext.add('POST notifications');
    r = await call('POST', `/circles/posts/${first}/collaborate`, dee);
    check('if the author could not be told, the answer is an error', r.status === 500, r);
    T.failNext.clear();
    p = await seen(cy, first);
    check('the author object holds only public fields', same(Object.keys(p.author || {}).sort(), ['headline', 'id', 'intent', 'name', 'photos', 'trust_score', 'verification']), p.author);

    console.log('\n--- paging ---');
    await q('DELETE FROM circle_posts');
    const gone = await mk('Gone', { banned: true });
    const want = [];
    for (let i = 0; i < 40; i++) { const hidden = (i >= 5 && i < 25) || i % 3 === 0; await mkPost(hidden ? gone : ana, `p${i}`); if (!hidden) want.push(`p${i}`); }
    let all = await readAll(ben, 'mode=all');
    check('Latest: every visible post once, newest first, past long runs of hidden ones', same(all.got, want), all);
    check('...with no empty page before the end', all.sizes.slice(0, -1).every(n => n > 0), all.sizes);
    all = await readAll(ben, 'mode=for-you');
    check('For You: every visible post once', same([...all.got].sort(), [...want].sort()), all);
    const ago = min => new Date(Date.now() - min * 60000).toISOString();
    await q('DELETE FROM circle_posts');
    await mkPost(cy, 'WELD', { structured_meta: { looking_for: 'someone good at welding', building: 'a', industry: 'b' }, created_at: ago(180) });
    for (let i = 0; i < 12; i++) await mkPost(ana, `n${i}`, { created_at: ago(120 + i) });
    r = await call('GET', '/circles/feed?limit=5', await mk('Maker', { skills: ['welding'] }));
    check('For You: the post asking for your skill comes first though twelve are newer', texts(r)[0] === 'WELD', texts(r));
    const near = await mk('Near', { lat: 18.52, lng: 73.85 }), far = await mk('Far', { lat: 28.6, lng: 77.2 });
    await mkPost(near, 'near-old', { created_at: ago(48 * 60) });
    for (let i = 0; i < 8; i++) await mkPost(far, `far${i}`);
    r = await call('GET', '/circles/feed?mode=near-me&limit=5', await mk('Local', { lat: 18.5, lng: 73.9 }));
    check('Near Me: a nearby post is found behind a page of far ones', same(texts(r), ['near-old']) && r.body.hasMore === false, r.body);
    r = await call('GET', '/circles/feed?mode=near-me', await mk('Nowhere', { location: '' }));
    check('Near Me without a location says so', r.body?.noLocation === true, r.body);
    await mkPost(ana, 'hiring', { tags: ['Hiring'] });
    r = await call('GET', '/circles/feed?mode=all&tags=Hiring', ben);
    check('a tag narrows the feed', same(texts(r), ['hiring']), texts(r));

    console.log('\n--- circles ---');
    await q('DELETE FROM circle_posts');
    r = await call('POST', '/circle-groups', ana, { name: 'Private one', description: 'd', privacy: 'private' }); const priv = r.body?.id;
    check('a private circle is created', r.status === 201 && !!priv, r);
    const pub = (await call('POST', '/circle-groups', ana, { name: 'Open one', privacy: 'public' })).body?.id;
    T.failNext.add('POST circle_group_members');
    r = await call('POST', '/circle-groups', ana, { name: 'Orphan' });
    check('if its first member cannot be added, no empty circle is left behind', r.status === 500 && await count(`circle_groups WHERE name='Orphan'`) === 0, r);
    T.failNext.clear();
    check('My circles with none joined says so', (await call('GET', '/circles/feed?mode=circles', ben)).body?.noCircles === true);
    const secret = (await post(ana, { text: 'secret', group_id: priv })).body?.id;
    const openPost = (await post(ana, { text: 'in the open one', group_id: pub })).body?.id;
    await mkPost(ana, 'everyone');
    check('someone outside cannot post to a circle', (await post(ben, { group_id: pub })).status === 403);
    for (const [what, method, tail, body] of [['open', 'GET', ''], ['like', 'POST', '/like'], ['answer', 'POST', '/collaborate'], ['report', 'POST', '/report', { reason: 'x' }]])
      check(`outsider cannot ${what} a private post -> 404`, (await call(method, `/circles/posts/${secret}${tail}`, ben, body)).status === 404);
    check('outsider cannot read the private feed', (await call('GET', `/circles/feed?group_id=${priv}`, ben)).status === 403);
    check('outsider cannot open the private circle', (await call('GET', `/circle-groups/${priv}`, ben)).status === 403);
    r = await call('GET', '/circles/feed?mode=all', ben);
    check('posts from circles not joined stay out of the main feed', same(texts(r), ['everyone']), texts(r));
    r = await call('GET', '/circles/feed?mode=all', ana);
    check("a member's main feed includes them, each with its circle's name", texts(r).length === 3 && r.body.posts.find(x => x.id === secret)?.group?.name === 'Private one' && r.body.posts.find(x => x.text === 'everyone')?.group === null, r.body);
    r = await call('GET', '/circles/feed?mode=circles', ana);
    check('My circles shows only those', same(texts(r).sort(), ['in the open one', 'secret']), texts(r));

    console.log('\n--- invitations ---');
    const join = (id, as) => call('POST', `/circle-groups/${id}/join`, as), invite = (id, as, userId) => call('POST', `/circle-groups/${id}/invite`, as, { userId });
    const invitesTo = u => count(`notifications WHERE type='circle_invite' AND user_id=$1`, [u]);
    check('joining a private circle uninvited -> 403', (await join(priv, ben)).status === 403);
    check('an admin cannot invite someone they are not connected to', (await invite(priv, ana, dee)).status === 400);
    r = await call('GET', `/circle-groups/${priv}/invitable`, ana);
    check("the invite list is the admin's open connections", same(r.body?.people?.map(x => [x.id, x.invited]), [[ben, false]]), r.body);
    await invite(priv, ana, ben); r = await invite(priv, ana, ben);
    check('inviting twice notifies once', r.status === 200 && await invitesTo(ben) === 1, r);
    r = await call('GET', '/circle-groups?mine=true', ben);
    check('the invitation is listed', same(r.body?.invites?.map(g => g.id), [priv]), r.body);
    r = await call('GET', `/circle-groups/${priv}`, ben);
    check('the invited person sees the circle but not its posts', r.body?.invited === true && r.body.my_role === null && (await call('GET', `/circles/feed?group_id=${priv}`, ben)).status === 403, r);
    await call('POST', `/circle-groups/${priv}/decline`, ben);
    check('declined: it is gone and no longer lets them in', same((await call('GET', '/circle-groups?mine=true', ben)).body?.invites, []) && (await join(priv, ben)).status === 403);
    await invite(priv, ana, ben);
    await q(`UPDATE circle_group_members SET role='member' WHERE group_id=$1`, [priv]);
    check('an invitation from someone who is no longer an admin does not work', (await join(priv, ben)).status === 403);
    await q(`UPDATE circle_group_members SET role='admin' WHERE group_id=$1`, [priv]);
    r = await join(priv, ben);
    check('invited: joins and reads the posts', r.status === 200 && (await call('GET', `/circles/feed?group_id=${priv}`, ben)).body?.posts?.length === 1, r);
    await connect(ben, cy);
    check('an ordinary member cannot invite to a private circle', (await invite(priv, ben, cy)).status === 403);
    await join(pub, ben);
    r = await invite(pub, ben, cy);
    check('but can to an open one', r.status === 200 && await invitesTo(cy) === 1, r);

    console.log('\n--- running a circle ---');
    const bens = (await post(ben, { text: 'ben in private', group_id: priv })).body?.id;
    check("a circle admin is offered delete on a member's post, a member is not on the admin's", (await seen(ana, bens)).can_delete === true && (await seen(ben, secret)).can_delete === false);
    check("a member cannot delete the admin's post", (await call('DELETE', `/circles/posts/${secret}`, ben)).status === 403);
    T.failNext.add('DELETE circle_posts');
    check('a delete that failed says so', (await call('DELETE', `/circles/posts/${bens}`, ana)).status === 500 && await count('circle_posts WHERE id=$1', [bens]) === 1);
    T.failNext.clear();
    check("the admin's delete really deletes", (await call('DELETE', `/circles/posts/${bens}`, ana)).status === 200 && await count('circle_posts WHERE id=$1', [bens]) === 0);
    const bensOpen = await mkPost(ben, 'ben outside');
    check("...but not the same person's post outside the circle", (await call('DELETE', `/circles/posts/${bensOpen}`, ana)).status === 403);
    check('an admin can rename the circle, a member cannot', (await call('PATCH', `/circle-groups/${priv}`, ana, { name: 'Renamed', description: '' })).status === 200 && (await call('PATCH', `/circle-groups/${priv}`, ben, { name: 'x' })).status === 403 && await count(`circle_groups WHERE name='Renamed'`) === 1);
    await insert('circle_group_members', { id: 'g', group_id: priv, user_id: gone, role: 'member' });
    r = await call('GET', `/circle-groups/${priv}/members`, ben);
    check('members: live people only, no account state exposed', same(r.body?.members?.map(m => m.user.name).sort(), ['Ana', 'Ben']) && !/banned|deleted_at/.test(JSON.stringify(r.body)), r.body);
    await call('POST', `/circle-groups/${priv}/members/${ben}/promote`, ana);
    check('the creator stays an admin', (await call('POST', `/circle-groups/${priv}/members/${ana}/demote`, ben)).status === 400);
    check('removing a member also ends their invitation', (await call('POST', `/circle-groups/${priv}/members/${ben}/remove`, ana)).status === 200 && (await join(priv, ben)).status === 403);
    r = await call('GET', '/circle-groups', cy);
    check('Discover lists open circles only, with how active they are', same(r.body?.groups?.map(g => [g.id, g.posts_this_week, g.member_count]), [[pub, 1, 2]]), r.body);

    console.log('\n--- reporting and web preview ---');
    r = await call('POST', `/circles/posts/${openPost}/report`, cy, { reason: 'Spam or selling' });
    const rep = (await q('SELECT * FROM reports'))[0];
    check("a post report reaches the moderators' list, with the post in it", r.status === 200 && rep?.target_id === ana && rep.reason.includes('Spam or selling') && rep.reason.includes('in the open one'), rep);
    r = await call('GET', `/circles/feed?group_id=${pub}`, cy);
    check('the reporter no longer sees it; others do', texts(r).length === 0 && texts(await call('GET', `/circles/feed?group_id=${pub}`, ben)).length === 1, texts(r));
    const second = await mkPost(ana, 'another bad one');
    check('a second report about the same author is accepted', (await call('POST', `/circles/posts/${second}/report`, cy, { reason: 'x' })).status === 200);
    const long = (await post(ana, { group_id: pub, text: 'We are looking for a patient designer who enjoys small teams and wants to shape a product from its first day.' })).body?.id;
    r = await call('POST', `/circles/posts/${long}/public-opt-in`, ana);
    check('a long enough post in an open circle can be shown on the web, and says so to its author', r.status === 200 && (await seen(ana, long)).public_opt_in === true, r);
    T.failNext.add('PATCH circle_posts');
    check('taking it down reports a failed write', (await call('POST', `/circles/posts/${long}/public-opt-out`, ana)).status === 500);
    T.failNext.clear();
    check('and works', (await call('POST', `/circles/posts/${long}/public-opt-out`, ana)).status === 200 && (await seen(ana, long)).public_opt_in === false);

    console.log('\n--- a failed lookup ---');
    for (const t of ['notifications', 'circle_post_likes', 'circle_groups', 'circle_post_reports', 'connections']) T.failNext.add(`GET ${t}`);
    r = await call('GET', '/circles/feed?mode=all', ana);
    check('likes, names and flags unavailable: posts still load', r.status === 200 && r.body.posts.length > 0, r);
    T.failNext.clear(); T.failNext.add('GET blocks');
    check('blocks unavailable: an error, never a feed that ignores them', (await call('GET', '/circles/feed?mode=all', ana)).status === 500);
    T.failNext.clear();
  } finally {
    if (child && exited === null) { const done = new Promise(res => child.once('exit', res)); child.kill(); await Promise.race([done, sleep(5000)]); }
    await pool.end().catch(() => {}); await new Promise(r => { T.server.close(r); T.server.closeAllConnections?.(); });
    await epg.stop().catch(() => {}); await sleep(300);
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* temp only */ }
  }
  if (fail) console.log(out.split('\n').filter(l => /^\[/.test(l)).slice(-15).join('\n'));
  console.log(`\n=== RESULTS: ${pass} passed, ${fail} failed ===`);
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
