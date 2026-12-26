// Live revenue numbers for the growth agent, and the rule-based diagnosis built on them.
//
// Two rules this file exists to enforce:
//   1. The bottleneck is worked out in code, not guessed by the model.
//   2. A failed query is `null` ("unknown"), never 0. BYN has already been burned by zeros that
//      were really outages (docs/growth-audit-2026-11-26.md).
//
// Output is aggregate only: no ids, names, emails or message text ever leave this file, because the
// snapshot is sent to the Anthropic API. City groups under MIN_GROUP people are dropped.

const DAY = 86_400_000;
const PAGE = 1000; // PostgREST's default row cap: anything longer must be paged
const MIN_GROUP = 5;
export const FREE_DAILY_CONNECTS = 30;       // server.js SWIPE_LIMIT
export const FREE_PRIORITY_PER_MONTH = 3;    // server.js /api/priority-message
const MIN_SAMPLE = 20; // below this a percentage is noise, so no rule may rest on one

async function fetchAll(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

const isPremium = (u, now) => u.premium === true && (!u.premium_expires_at || new Date(u.premium_expires_at) > now);
const pct = (part, whole) => (part == null || !whole ? null : Math.round((part / whole) * 1000) / 10);
const countBy = (items, key) => {
  const out = {};
  for (const i of items) { const k = key(i); if (k != null) out[k] = (out[k] || 0) + 1; }
  return out;
};

// Mirrors GET /api/liked-me: people who liked you that you haven't swiped on or matched with.
// Returns Map(user id -> number of likes waiting).
function unseenLikes(liveById, swipes, connections) {
  const pair = (a, b) => `${a}|${b}`;
  const handled = new Set(swipes.map(s => pair(s.from_user, s.to_user)));
  for (const c of connections) { handled.add(pair(c.user1, c.user2)); handled.add(pair(c.user2, c.user1)); }
  const waiting = new Map();
  for (const s of swipes) {
    if (s.direction !== 'right' || !liveById.has(s.from_user) || !liveById.has(s.to_user)) continue;
    if (handled.has(pair(s.to_user, s.from_user))) continue;
    waiting.set(s.to_user, (waiting.get(s.to_user) || 0) + 1);
  }
  return waiting;
}

// Who to write to first: free members with likes waiting. Holds names and emails, so it is for the
// admin screen only. It must never be added to the snapshot, which goes to the Anthropic API.
export async function listWaitingMembers(supabase, now = new Date()) {
  const [users, swipes, connections] = await Promise.all([
    fetchAll(() => supabase.from('users').select('id,name,email,location,last_active,premium,premium_expires_at,banned,role').is('deleted_at', null).order('id')),
    fetchAll(() => supabase.from('swipes').select('from_user,to_user,direction').order('id')),
    fetchAll(() => supabase.from('connections').select('user1,user2').order('id')),
  ]);
  const byId = new Map(users.filter(u => !u.banned && u.role !== 'admin').map(u => [u.id, u]));
  return [...unseenLikes(byId, swipes, connections)]
    .map(([id, likes]) => ({ u: byId.get(id), likes }))
    .filter(({ u }) => !isPremium(u, now))
    .map(({ u, likes }) => ({ name: u.name, email: u.email, location: u.location, last_active: u.last_active, likes_waiting: likes }))
    .sort((a, b) => String(b.last_active || '').localeCompare(String(a.last_active || '')));
}

// Members who pressed "Notify me" while Premium was not on sale (POST /api/premium-interest), oldest
// first. Names and emails: admin screen only, same rule as listWaitingMembers.
export async function listInterestedMembers(supabase, now = new Date()) {
  const asks = await fetchAll(() => supabase.from('feedback').select('id,user_id,message,created_at')
    .eq('category', 'Premium interest').order('created_at').order('id'));
  if (!asks.length) return [];
  const users = await fetchAll(() => supabase.from('users')
    .select('id,name,email,premium,premium_expires_at,banned').is('deleted_at', null).order('id'));
  const byId = new Map(users.filter(u => !u.banned && !isPremium(u, now)).map(u => [u.id, u]));
  const first = new Map(); // two quick taps can store two rows; keep one per member
  for (const a of asks) if (byId.has(a.user_id) && !first.has(a.user_id)) first.set(a.user_id, a);
  return [...first].map(([id, a]) => ({ name: byId.get(id).name, email: byId.get(id).email, plan: a.message, asked_at: a.created_at }));
}

export async function collectGrowthSnapshot(supabase, now = new Date()) {
  const since = days => new Date(now - days * DAY);
  const unavailable = [];
  const load = async (name, build) => {
    try { return await fetchAll(build); }
    catch (e) { console.error(`[growth-metrics] ${name}:`, e.message); unavailable.push(name); return null; }
  };

  const [users, swipes, connections, messages, payments, priority, acquisition] = await Promise.all([
    load('users', () => supabase.from('users')
      .select('id,created_at,last_active,email_verified,onboarding_stage,is_profile_complete,location,premium,premium_expires_at,premium_plan,referred_by,banned,role')
      .is('deleted_at', null).order('id')),
    load('swipes', () => supabase.from('swipes').select('from_user,to_user,direction,created_at').order('id')),
    load('connections', () => supabase.from('connections').select('id,user1,user2,created_at').order('id')),
    load('messages', () => supabase.from('messages').select('connection_id,created_at').order('id')),
    load('payments', () => supabase.from('payments').select('user_id,plan,currency,amount,status,created_at').order('id')),
    load('priority_msgs', () => supabase.from('priority_msgs').select('from_user,month').order('id')),
    load('user_acquisition', () => supabase.from('user_acquisition').select('user_id,source').order('user_id')),
  ]);

  // Banned accounts can't buy and admins aren't customers, so neither belongs in a funnel.
  const live = users && users.filter(u => !u.banned && u.role !== 'admin');
  const liveById = live && new Map(live.map(u => [u.id, u]));
  const within = (iso, days) => !!iso && new Date(iso) >= since(days);
  const complete = live && live.filter(u => u.email_verified && u.onboarding_stage === 'complete');

  const growth = live && {
    users: live.length,
    new_last_30d: live.filter(u => within(u.created_at, 30)).length,
    new_previous_30d: live.filter(u => within(u.created_at, 60) && !within(u.created_at, 30)).length,
    active_last_7d: live.filter(u => within(u.last_active, 7)).length,
    active_last_30d: live.filter(u => within(u.last_active, 30)).length,
    referred: live.filter(u => u.referred_by).length,
  };

  const funnel = live && {
    signed_up: live.length,
    finished_onboarding: complete.length,
    can_connect: complete.filter(u => u.is_profile_complete).length,
    ever_sent_connect: swipes && new Set(swipes.filter(s => s.direction === 'right' && liveById.has(s.from_user)).map(s => s.from_user)).size,
    ever_matched: connections && new Set(connections.flatMap(c => [c.user1, c.user2]).filter(id => liveById.has(id))).size,
    ever_paid: payments && new Set(payments.filter(p => p.status === 'paid' && liveById.has(p.user_id)).map(p => p.user_id)).size,
  };

  const talked = messages && new Set(messages.map(m => m.connection_id));
  const liquidity = {
    connects_sent_30d: swipes && swipes.filter(s => s.direction === 'right' && within(s.created_at, 30)).length,
    matches_30d: connections && connections.filter(c => within(c.created_at, 30)).length,
    matches_total: connections && connections.length,
    matches_with_a_message: connections && talked && connections.filter(c => talked.has(c.id)).length,
  };

  // Who has a reason to pay today.
  let paywalls = null;
  if (live && swipes && connections) {
    const waiting = unseenLikes(liveById, swipes, connections);
    const freeWaiting = [...waiting.keys()].map(id => liveById.get(id)).filter(u => !isPremium(u, now));
    const perDay = countBy(swipes.filter(s => s.direction === 'right' && within(s.created_at, 30)),
      s => `${s.from_user}|${s.created_at.slice(0, 10)}`);
    const month = now.toISOString().slice(0, 7);
    const sent = priority && countBy(priority.filter(p => p.month === month), p => p.from_user);
    paywalls = {
      free_users_with_unseen_likes: freeWaiting.length,
      of_those_active_last_30d: freeWaiting.filter(u => within(u.last_active, 30)).length,
      users_who_hit_daily_connect_cap_30d: new Set(Object.entries(perDay)
        .filter(([, n]) => n >= FREE_DAILY_CONNECTS).map(([k]) => k.split('|')[0])).size,
      users_out_of_free_priority_messages_this_month: sent && Object.entries(sent)
        .filter(([id, n]) => n >= FREE_PRIORITY_PER_MONTH && liveById.has(id) && !isPremium(liveById.get(id), now)).length,
    };
  }

  let revenue = null;
  if (payments) {
    const paid = payments.filter(p => p.status === 'paid');
    const sum = (rows, cur) => rows.filter(p => p.currency === cur).reduce((n, p) => n + p.amount, 0) / 100;
    const recent = payments.filter(p => within(p.created_at, 90));
    // Per buyer, not per order: one person retrying checkout is one lost sale, not three.
    // Anything past 'created' (paid, refunded, disputed) means they did pay.
    const buyers = new Set(recent.filter(p => p.status !== 'created').map(p => p.user_id));
    const starters = new Set(recent.map(p => p.user_id));
    revenue = {
      paid_payments_total: paid.length,
      paid_payments_30d: paid.filter(p => within(p.created_at, 30)).length,
      inr_30d: sum(paid.filter(p => within(p.created_at, 30)), 'INR'),
      usd_30d: sum(paid.filter(p => within(p.created_at, 30)), 'USD'),
      people_who_started_checkout_90d: starters.size,
      people_who_abandoned_checkout_90d: [...starters].filter(id => !buyers.has(id)).length,
      other_statuses: countBy(payments.filter(p => !['paid', 'created'].includes(p.status)), p => p.status),
    };
    if (live) {
      const payers = new Set(paid.map(p => p.user_id));
      const active = live.filter(u => isPremium(u, now));
      revenue.active_premium_paid = active.filter(u => payers.has(u.id)).length;
      revenue.active_premium_gifted = active.filter(u => !payers.has(u.id)).length;
      revenue.paid_premium_ending_in_14d = active.filter(u => payers.has(u.id) && u.premium_expires_at
        && new Date(u.premium_expires_at) <= new Date(+now + 14 * DAY)).length;
    }
  }

  let segments = null;
  if (live) {
    const cities = countBy(complete.filter(u => (u.location || '').trim()), u => u.location.split(',')[0].trim().toLowerCase());
    segments = {
      cities: Object.fromEntries(Object.entries(cities).filter(([, n]) => n >= MIN_GROUP).sort((a, b) => b[1] - a[1]).slice(0, 8)),
      signup_sources: acquisition && countBy(acquisition.filter(a => liveById.has(a.user_id)), a => a.source || 'Not given'),
    };
  }

  return { taken_at: now.toISOString(), growth, funnel, liquidity, paywalls, revenue, segments, unavailable };
}

// The first rule that fires is THE bottleneck: they run in the order a buyer meets the problems, and
// money already on the table comes first. Thresholds are BYN operating judgement, not benchmarks.
export function diagnose(s) {
  if (s.unavailable.length) {
    return { bottleneck: 'data', why: `Could not read: ${s.unavailable.join(', ')}. Fix this before deciding anything.`, move: 'Check /api/health/deep and the Supabase project.' };
  }
  const { growth: g, funnel: f, liquidity: l, paywalls: p, revenue: r } = s;

  if (r.paid_premium_ending_in_14d > 0) {
    return { bottleneck: 'renewal', why: `${r.paid_premium_ending_in_14d} paying member(s) run out within 14 days. BYN never renews by itself and sends no reminder.`, move: 'Message each one personally before the end date.' };
  }
  if (r.people_who_abandoned_checkout_90d > 0) {
    return { bottleneck: 'checkout', why: `${r.people_who_abandoned_checkout_90d} of ${r.people_who_started_checkout_90d} people who opened checkout in 90 days did not pay.`, move: 'Ask each one what stopped them. At this size a conversation beats a test.' };
  }
  if (p.of_those_active_last_30d > 0) {
    return { bottleneck: 'reveal_likes', why: `${p.of_those_active_last_30d} active free member(s) have likes they cannot see.`, move: 'Tell them someone is waiting. This is the strongest reason to pay that BYN has.' };
  }
  if (g.new_last_30d < MIN_SAMPLE) {
    return { bottleneck: 'acquisition', why: `Only ${g.new_last_30d} new member(s) in 30 days (${g.new_previous_30d} in the 30 before).`, move: 'Recruit one city and one role by hand. No paywall change can fix an empty top of funnel.' };
  }
  if (pct(f.can_connect, f.signed_up) < 50) {
    return { bottleneck: 'activation', why: `${f.can_connect} of ${f.signed_up} members can send a connect.`, move: 'Finish profiles with people one to one, then fix the step they get stuck on.' };
  }
  if (l.matches_30d < 10) {
    return { bottleneck: 'liquidity', why: `${l.connects_sent_30d} connects produced ${l.matches_30d} match(es) in 30 days.`, move: 'Introduce people by hand inside one city so likes start landing on active members.' };
  }
  return { bottleneck: 'paywall_reach', why: 'People join, match and come back, but few reach a reason to pay.', move: 'Compare paywall_view, upgrade_click and checkout_start by source in GA4 and work on the weakest step.' };
}
