// Growth agent: snapshot maths, "failed query is unknown, never 0", no personal data in what is sent
// to the model, bottleneck order, and that the agent really receives the live data.
// Pure in-memory fakes: no network, no database, no server.
import assert from 'node:assert/strict';
import { collectGrowthSnapshot, diagnose, listWaitingMembers } from './agents/growth-metrics.js';
import { AgentOrchestrator } from './agents/orchestrator.js';

const NOW = new Date('2026-12-25T12:00:00Z');
const ago = d => new Date(NOW - d * 864e5).toISOString();
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('  PASS ', name); };

function fakeDb(tables, broken = []) {
  return { from: t => {
    let rows = [...(tables[t] || [])];
    const q = {
      select: () => q, order: () => q,
      is: (c, v) => { rows = rows.filter(r => (r[c] ?? null) === v); return q; },
      range: async (a, b) => broken.includes(t) ? { data: null, error: { message: 'down' } } : { data: rows.slice(a, b + 1), error: null },
    };
    return q;
  } };
}
const user = (id, o = {}) => ({ id, name: `Secret ${id}`, email: `${id}@example.test`, created_at: ago(100), last_active: ago(1), email_verified: true, onboarding_stage: 'complete', is_profile_complete: true, location: 'Hyderabad, India', premium: false, ...o });
const like = (a, b, d = 2, direction = 'right') => ({ from_user: a, to_user: b, direction, created_at: ago(d) });
const base = () => ({
  users: ['a', 'b', 'c', 'd', 'e'].map(i => user(i)).concat(
    user('paid', { premium: true, premium_expires_at: ago(-5) }), user('gift', { premium: true }),
    user('lapsed', { premium: true, premium_expires_at: ago(1) }), user('gone', { deleted_at: ago(3) }),
    user('banned', { banned: true }), user('boss', { role: 'admin' }), user('pune', { location: 'Pune' })),
  swipes: [], connections: [], messages: [], priority_msgs: [], user_acquisition: [], payments: [],
});
const snap = (t, broken) => collectGrowthSnapshot(fakeDb(t, broken), NOW);

await test('deleted, banned and admin accounts are not counted', async () => assert.equal((await snap(base())).growth.users, 9));

await test('unseen likes match GET /api/liked-me rules', async () => {
  const t = base();
  t.swipes = [like('b', 'a'), like('c', 'a'),            // a: two waiting
    like('a', 'd'), like('d', 'a', 1, 'left'),           // d already passed on a
    like('a', 'e'),                                      // e is connected to a
    like('banned', 'b'), like('gone', 'b'),              // dead likers don't count
    like('a', 'gift'), like('a', 'lapsed')];             // gift can already see; lapsed can't
  t.connections = [{ id: 'k', user1: 'e', user2: 'a', created_at: ago(1) }];
  assert.equal((await snap(t)).paywalls.free_users_with_unseen_likes, 2); // a, lapsed
});

await test('outreach list: free members only, most recently active first', async () => {
  const t = base(); t.swipes = [like('b', 'a'), like('c', 'a'), like('a', 'lapsed'), like('a', 'gift')];
  t.users.find(u => u.id === 'a').last_active = ago(9);
  assert.deepEqual((await listWaitingMembers(fakeDb(t), NOW)).map(w => [w.email, w.likes_waiting]), [['lapsed@example.test', 1], ['a@example.test', 2]]);
  await assert.rejects(listWaitingMembers(fakeDb(t, ['swipes']), NOW));
});

await test('daily cap counts one person on one day, and only connects', async () => {
  const t = base();
  for (let i = 0; i < 30; i++) t.swipes.push(like('a', `x${i}`, 2), like('b', `x${i}`, 2 + (i % 2)), like('c', `x${i}`, 2, 'left'));
  assert.equal((await snap(t)).paywalls.users_who_hit_daily_connect_cap_30d, 1);
});

await test('revenue: retries are one person, buyers are not abandoners, gifts are not sales', async () => {
  const t = base(); const p = (id, u, status) => ({ id, user_id: u, plan: 'monthly', currency: 'INR', amount: 24900, status, created_at: ago(3) });
  t.payments = [p(1, 'paid', 'created'), p(2, 'paid', 'paid'), p(3, 'a', 'created'), p(4, 'a', 'created'), p(5, 'b', 'refunded')];
  const r = (await snap(t)).revenue;
  assert.equal(r.inr_30d, 249); assert.equal(r.usd_30d, 0);
  assert.equal(r.people_who_started_checkout_90d, 3);
  assert.equal(r.people_who_abandoned_checkout_90d, 1, 'a refunded buyer did pay, so is not an abandoner');
  assert.equal(r.active_premium_paid, 1); assert.equal(r.active_premium_gifted, 1);
  assert.equal(r.paid_premium_ending_in_14d, 1); assert.equal(r.other_statuses.refunded, 1);
});

await test('more than 1000 rows are all read', async () => {
  const t = base(); for (let i = 0; i < 2300; i++) t.users.push(user(`u${i}`));
  assert.equal((await snap(t)).growth.users, 2309);
});

await test('a failed table is null and stops the diagnosis, never 0', async () => {
  const s = await snap(base(), ['payments']);
  assert.equal(s.revenue, null); assert.equal(s.funnel.ever_paid, null);
  assert.deepEqual(s.unavailable, ['payments']); assert.equal(diagnose(s).bottleneck, 'data');
  assert.equal(diagnose(await snap(base(), ['users'])).bottleneck, 'data');
});

await test('no ids, names, emails or tiny city groups in the output', async () => {
  const t = base(); t.swipes = [like('b', 'a')];
  const s = await snap(t), json = JSON.stringify(s);
  assert.ok(!/Secret|example\.test|pune/i.test(json)); assert.equal(s.segments.cities.hyderabad, 8);
});

await test('bottlenecks fire in buyer order', async () => {
  const s = await snap(base());
  Object.assign(s.revenue, { paid_premium_ending_in_14d: 1, people_who_abandoned_checkout_90d: 1 }); s.paywalls.of_those_active_last_30d = 1;
  const seen = [];
  const next = fix => { seen.push(diagnose(s).bottleneck); fix(); };
  next(() => { s.revenue.paid_premium_ending_in_14d = 0; }); next(() => { s.revenue.people_who_abandoned_checkout_90d = 0; });
  next(() => { s.paywalls.of_those_active_last_30d = 0; }); next(() => { s.growth.new_last_30d = 50; s.funnel.can_connect = 1; });
  next(() => { s.funnel.can_connect = 9; }); next(() => { s.liquidity.matches_30d = 20; }); next(() => {});
  assert.deepEqual(seen, ['renewal', 'checkout', 'reveal_likes', 'acquisition', 'activation', 'liquidity', 'paywall_reach']);
});

await test('orchestrator sends growth the live data, and the caller cannot override it', async () => {
  const o = new AgentOrchestrator(fakeDb(base())); let sent;
  const client = { messages: { create: async r => { sent = r; return { content: [{ text: 'ok' }], usage: {} }; } } };
  o.agents.growth.client = client; o.agents.ceo.client = client;
  await o.runDirect('growth', 'What should I do this week?', { live_snapshot: 'FAKE' });
  assert.match(sent.system, /You run growth for Build Your Network/);
  assert.match(sent.messages[0].content, /"bottleneck": "acquisition"/); assert.ok(!sent.messages[0].content.includes('FAKE'));
  await o.runDirect('ceo', 'hi'); assert.ok(!sent.messages[0].content.includes('live_snapshot'));
});
console.log(`\n${n} passed`);
