// Why Now, Phase 1: the short insight two members see for seven days after they match.
//
// Pure rules and fixed templates: no database, network, clock or AI calls, so everything here can be
// tested directly (test-why-now-templates.mjs). server.js does the access checks and the reads.
//
// Rules the templates must keep:
//   * Fixed order: reason, their intent, company lines, a way in. Hiring is a company line, never the reason.
//   * Reasons say "could" or "may". Nothing is inferred about a person from a company fact.
//   * Every company line has a source link and a date, or it is left out.
//   * If either person is here for a co-founder, the reason never uses a company line.
//   * What a member wrote about themselves is quoted as written, never reworded.

const DAY_MS = 24 * 60 * 60 * 1000;
export const INSIGHT_DAYS = 7;
export const UPDATE_MAX_AGE_DAYS = 90;   // older than this isn't "why now"
const OUTCOME_FROM_DAYS = 14;            // "Did this go anywhere?" is asked from here...
const OUTCOME_UNTIL_DAYS = 45;           // ...until here, so old chats aren't asked about at launch

export const HELP_MODES = ['decide', 'introduce', 'advise'];
export const REPORT_KINDS = ['company', 'reason', 'other'];
export const REPORT_REASONS = ['wrong', 'outdated', 'other'];
export const CLIENT_METRICS = ['start_with_this', 'outcome_met', 'outcome_working', 'outcome_not_yet', 'outcome_not_fit'];

// ── GOALS ──
// `label` is what the other person reads; `doing` completes "You're ..." and "<Name> is ...".
// "Mentorship" and "Investing" don't say which side someone is on, so their wording doesn't either.
const GOALS = {
  cofounder:   { kind: 'cofounder',    label: 'Looking for a co-founder', doing: 'looking for a co-founder' },
  collaborate: { kind: 'cofounder',    label: 'Looking to collaborate or co-found', doing: 'looking for someone to build with' },
  mentorship:  { kind: 'mentor',       label: 'Mentorship: giving or getting guidance', doing: 'here for mentorship' },
  learn:       { kind: 'mentor',       label: 'Looking to learn from people', doing: 'looking to learn from people' },
  findMentor:  { kind: 'mentor',       label: 'Looking for a mentor', doing: 'looking for a mentor' },
  invest:      { kind: 'investor',     label: 'Investment: raising, or finding deals', doing: 'here for investment conversations' },
  findInvest:  { kind: 'investor',     label: 'Looking for investors', doing: 'looking for investors' },
  startup:     { kind: 'collaborator', label: 'Looking for startup connections', doing: 'looking for startup connections' },
  clients:     { kind: 'collaborator', label: 'Looking for clients', doing: 'looking for clients' },
  freelance:   { kind: 'collaborator', label: 'Here for freelance work', doing: 'here for freelance work' },
  hiring:      { kind: 'neutral',      label: 'Looking to hire', doing: 'looking to hire' },
  opportunity: { kind: 'neutral',      label: 'Looking for opportunities', doing: 'looking for opportunities' },
  community:   { kind: 'neutral',      label: 'Here for community', doing: 'here for community' },
  network:     { kind: 'neutral',      label: 'Here to network', doing: 'here to network' },
  ideas:       { kind: 'neutral',      label: 'Here to exchange ideas', doing: 'here to exchange ideas' },
  relations:   { kind: 'neutral',      label: 'Here to build relationships', doing: 'here to build relationships' },
};
// Every value a client has ever stored for a goal.
const GOAL_BY_VALUE = {
  // onboarding
  'find co-founder': 'cofounder', 'build startup connections': 'startup', 'find clients': 'clients',
  'mentorship': 'mentorship', 'learn from people': 'learn', 'investment opportunities': 'invest',
  'hiring': 'hiring', 'networking': 'network', 'community': 'community', 'find opportunities': 'opportunity',
  // ProfileEdit chips
  'co-founder': 'cofounder', 'investing': 'invest', 'freelance': 'freelance',
  // mobile slugs
  'find-cofounder': 'cofounder', 'find-mentor': 'findMentor', 'find-investors': 'findInvest', 'hire': 'hiring',
  // matching slugs: all that is left of an older choice. 'collaborate' may have been "Co-founder", so it
  // is treated as one and never gets company facts in its reason.
  'collaborate': 'collaborate', 'learn-mentorship': 'mentorship', 'explore-network': 'network',
  'exchange-ideas': 'ideas', 'build-relationships': 'relations',
};
export function goalFor(value) {
  const key = GOAL_BY_VALUE[String(value ?? '').trim().toLowerCase()];
  return key ? { id: key, ...GOALS[key] } : null;
}

// The goal the member actually picked. users.intent holds one of five folded slugs; user_intents holds the
// exact choice, but can be older than the slug, so only a choice that folds onto the current slug counts.
export function resolveGoal(intentSlug, declared, foldToSlug) {
  const current = foldToSlug(intentSlug);
  const exact = (declared || []).find(v => goalFor(v) && (!current || foldToSlug(v) === current));
  return goalFor(exact) || goalFor(intentSlug) || null;
}

// ── TEXT ──
// Control and invisible direction characters out, whitespace collapsed. Joiners inside words (used by
// several Indian scripts, and by emoji) are kept.
function tidy(v, max) {
  if (typeof v !== 'string') return '';
  const s = v.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ')
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ').trim();
  return [...s].slice(0, max).join('').trim();
}
const noStop = s => s.replace(/[\s.!?…]+$/u, '');
const sentence = s => (/[.!?…]$/u.test(s) ? s : s + '.');
const firstName = n => tidy(n, 40).split(' ')[0] || 'Your connection';

export function safeHttpUrl(v) {
  if (typeof v !== 'string' || v.length > 500) return '';
  try {
    const u = new URL(v.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (u.username || u.password) return '';
    // A public host name: needs a dot and a letter-based ending (no localhost, no bare IP addresses).
    if (!/\.[a-z][a-z0-9-]*[a-z0-9]$/i.test(u.hostname) || /\.(local|internal|localhost)$/i.test(u.hostname)) return '';
    return u.href.length <= 500 ? u.href : '';
  } catch { return ''; }
}
export function domainOf(url) {
  const safe = safeHttpUrl(url);
  return safe ? new URL(safe).hostname.toLowerCase().replace(/^www\./, '') : null;
}

// What a company line may not contain. Returns a message for the member, or null.
export function companyLineProblem(text) {
  const t = String(text || '');
  if (/\b(lay[\s-]?offs?|laid[\s-]off|laying off|redundanc(y|ies)|retrench\w*|job cuts?|downsiz\w*)\b/i.test(t)) {
    return 'Company updates can\'t mention layoffs';
  }
  const money = /[$€£₹]\s?\d|\d\s?(k|usd|eur|gbp|inr|lakhs?)\b/i.test(t);
  if (/\b(salar(y|ies)|pay range|ctc|lpa)\b/i.test(t) || (money && /(\bper|\/|\ban?)\s?(year|yr|annum|month|hour|hr)\b/i.test(t))) {
    return 'Company updates can\'t include salary figures';
  }
  if (/\d\s?(%|percent\b|per cent\b)/i.test(t)) return 'Company updates can\'t include percentages';
  if (/\bfirst(-ever)?\b.{0,40}\b(role|hire|job|position|employee|office)\b/i.test(t) || /\bnew for (us|them)\b/i.test(t)) {
    return 'Leave out claims about company history, such as "first role in Europe"';
  }
  return null;
}
const isHiringLine = t => /\b(hir(e|es|ing)|recruit\w*|vacanc(y|ies)|job openings?|open (roles?|positions?)|join (our|the) team|looking for an? .{0,40}\b(lead|manager|engineer|designer|developer|head|director|analyst|intern))\b/i.test(t);

function updateAgeDays(date, now) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = Date.parse(date + 'T00:00:00Z');
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date) return null;
  return (now - t) / DAY_MS;
}

// ── WHO GETS IT ──
// On unless switched off by name.
export const switchedOn = v => !/^(false|off|no|0)$/i.test(String(v ?? '').trim());
// Every member, unless a join date is given: then members who joined on or after it, plus a few named
// accounts (emails or ids).
export function trialFrom(joinedSince, members) {
  const date = String(joinedSince ?? '').trim() || 'all';
  const everyone = date.toLowerCase() === 'all';
  const named = new Set(String(members ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
  const since = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T00:00:00+05:30') : NaN; // the day starts in India
  const badDate = !everyone && Number.isNaN(since);
  return { everyone, since, named, badDate };
}
export function inTrial(trial, user) {
  if (!user) return false;
  if (trial.everyone) return true;
  if (trial.named.has(String(user.id ?? '').toLowerCase()) || trial.named.has(String(user.email ?? '').toLowerCase())) return true;
  return Date.parse(user.created_at ?? '') >= trial.since; // false for a missing or unreadable date on either side
}

// ── PROFILE FIELDS ──
// Validates the Why Now part of a PUT /api/me body. Returns { error } or { updates }. A company update the
// member hasn't touched is left alone, so an old one never blocks an unrelated edit.
export function validateProfileFields(body, current, now) {
  const updates = {};
  const text = (key, max, label) => {
    const v = body[key];
    if (v === undefined) return null;
    if (v !== null && typeof v !== 'string') return `${label} must be text`;
    const t = tidy(v ?? '', max + 1);
    if ([...t].length > max) return `${label} must be ${max} characters or fewer`;
    updates[key] = t || null;
    return null;
  };
  const link = (key, label) => {
    const v = body[key];
    if (v === undefined) return null;
    if (v === null || (typeof v === 'string' && !v.trim())) { updates[key] = null; return null; }
    const safe = safeHttpUrl(v);
    if (!safe) return `${label} must be a full link, starting with https://`;
    updates[key] = safe;
    return null;
  };
  const error = text('right_now', 140, '"Right now I\'m"') || text('company_name', 80, 'Company name')
    || link('company_website', 'Company website') || link('careers_url', 'Careers page');
  if (error) return { error };
  // The line is always shown after "Right now I'm", so don't store those words twice.
  if (updates.right_now) updates.right_now = updates.right_now.replace(/^(right now,?\s+)?(i['’]m|i am)\s+/i, '') || null;

  if (body.can_help !== undefined) {
    const h = body.can_help;
    if (h === null) updates.can_help = null;
    else {
      if (typeof h !== 'object' || !Array.isArray(h.modes) || h.modes.some(m => !HELP_MODES.includes(m))) {
        return { error: 'Choose how you can help: decide, introduce or advise' };
      }
      if (h.topic != null && typeof h.topic !== 'string') return { error: 'Topic must be text' };
      const topic = tidy(h.topic ?? '', 61);
      if ([...topic].length > 60) return { error: 'Topic must be 60 characters or fewer' };
      const modes = HELP_MODES.filter(m => h.modes.includes(m));
      if (modes.length && !topic) return { error: 'Add a topic you can help with' };
      if (!modes.length && topic) return { error: 'Choose how you can help: decide, introduce or advise' };
      updates.can_help = modes.length ? { modes, topic } : null;
    }
  }

  if (body.company_update !== undefined) {
    const u = body.company_update;
    if (u !== null && (typeof u !== 'object' || Array.isArray(u))) return { error: 'Invalid company update' };
    const raw = u || {};
    if ([raw.text, raw.source_url, raw.date].some(v => v != null && typeof v !== 'string')) return { error: 'Invalid company update' };
    const line = tidy(raw.text ?? '', 121);
    const was = current?.company_update || null;
    const unchanged = was && line === was.text && raw.date === was.date && safeHttpUrl(raw.source_url) === was.source_url;
    if (!line && !(raw.source_url || '').trim()) updates.company_update = null;
    else if (!unchanged) {
      if (!line) return { error: 'Write the company update, or clear its link' };
      if ([...line].length > 120) return { error: 'Company update must be 120 characters or fewer' };
      const problem = companyLineProblem(line);
      if (problem) return { error: problem };
      const source = safeHttpUrl(raw.source_url);
      if (!source) return { error: 'Add a link that shows where the company update comes from' };
      const age = updateAgeDays(raw.date, now);
      if (age === null) return { error: 'Add the date of the company update' };
      if (age < -1) return { error: 'The company update can\'t be dated in the future' };
      if (age > UPDATE_MAX_AGE_DAYS) return { error: `The company update must be from the last ${UPDATE_MAX_AGE_DAYS} days` };
      updates.company_update = { text: line, source_url: source, date: raw.date };
    }
  }
  const company = updates.company_name !== undefined ? updates.company_name : current?.company_name;
  if (updates.company_update && !company) return { error: 'Add your company name before a company update' };
  return { updates };
}

// ── THE WINDOW ──
export function insightWindow(matchedAt, now) {
  const start = Date.parse(matchedAt ?? '');
  if (Number.isNaN(start)) return { live: false, askOutcome: false, expiresAt: null };
  const age = now - start;
  return {
    live: age < INSIGHT_DAYS * DAY_MS,
    askOutcome: age >= OUTCOME_FROM_DAYS * DAY_MS && age < OUTCOME_UNTIL_DAYS * DAY_MS,
    expiresAt: new Date(start + INSIGHT_DAYS * DAY_MS).toISOString(),
  };
}

// The company lines another member may see. Phase 1 has one source: the member's own update.
export function companyLines(person, now) {
  const u = person?.company_update;
  if (!tidy(person?.company_name, 80) || !u || typeof u !== 'object') return [];
  const text = tidy(u.text, 120);
  const source_url = safeHttpUrl(u.source_url);
  const age = updateAgeDays(u.date, now);
  if (!text || !source_url || age === null || age < -1 || age > UPDATE_MAX_AGE_DAYS) return [];
  if (companyLineProblem(text)) return [];
  return [{ kind: isHiringLine(text) ? 'hiring' : 'recent', text, source_url, date: u.date }];
}

// ── THE INSIGHT ──
// Words too common to show that a topic and a need are about the same thing.
const STOP = new Set(('about after again also and any are back because been being building build but can could doing for from get getting have help '
  + 'helping into its just like looking make making more most need new now our out over people right some start startup startups than that the their '
  + 'them then there these they this through trying want with work working would you your business company first things ideas team').split(' '));
function words(s) {
  return new Set((tidy(s, 1000).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}+#]*/gu) || [])
    .filter(w => (w.length > 3 || /^(ai|ml|ux|ui|seo|vc|hr|b2b|d2c|gtm|api|ios)$/.test(w)) && !STOP.has(w))
    .map(w => (w.length > 4 ? w.replace(/s$/, '') : w)));
}
function helpOf(p) {
  const h = p?.can_help;
  if (!h || typeof h !== 'object' || !Array.isArray(h.modes)) return null;
  const mode = HELP_MODES.find(m => h.modes.includes(m));
  const topic = noStop(tidy(h.topic, 60));
  return mode && topic ? { mode, topic } : null;
}
// What this person has said they are busy with or after, most current first.
function needsOf(p) {
  return ['right_now', 'working_on', 'currently_exploring', 'interested_in']
    .map(field => ({ field, text: noStop(tidy(p?.[field], 140)) })).filter(n => n.text);
}
function needMatching(help, person) {
  if (!help) return null;
  const topic = words(help.topic);
  return needsOf(person).find(n => [...words(n.text)].some(w => topic.has(w))) || null;
}
const HELP_PHRASE = {
  decide:    (who, topic) => `${who} decide on ${topic}`,
  introduce: (who, topic) => `${who} can make introductions around ${topic}`,
  advise:    (who, topic) => `${who} can advise on ${topic}`,
};
const says = (who, help) => HELP_PHRASE[help.mode](who, help.topic);

const COMPANY_REASON = {
  collaborator: 'It could be a good time to ask where outside help would be useful.',
  mentor:       'It could be a good time to compare notes on what that takes.',
  investor:     'It could be a useful place to start a conversation about what comes next.',
};
const SHARED_REASON = {
  cofounder:    'Comparing what you each want to build could quickly show whether you fit.',
  mentor:       'One of you may have already worked through something the other is facing.',
  investor:     'Comparing which stages and sectors you each care about could be a quick test of fit.',
  collaborator: 'There may be a small project you could try together first.',
  neutral:      'Swapping what you each need right now could be a good place to start.',
};

function buildReason({ me, them, myGoal, theirGoal, name, line }) {
  const cofounder = myGoal?.kind === 'cofounder' || theirGoal?.kind === 'cofounder';

  // 1. Recent company news that fits what the viewer is here for. Never hiring, never for a co-founder match.
  if (line && line.kind !== 'hiring' && !cofounder && COMPANY_REASON[myGoal?.kind]) {
    return {
      from: 'company',
      text: `News from ${tidy(them.company_name, 80)}: ${sentence(line.text)} ${COMPANY_REASON[myGoal.kind]}`,
      source: { url: line.source_url, date: line.date },
    };
  }

  // 2. Something one of them wrote about that the other says they can help with.
  const theirHelp = helpOf(them), myHelp = helpOf(me);
  const myNeed = needMatching(theirHelp, me);
  if (myNeed) return { from: 'they_help', text: `${myNeed.field === 'right_now' ? `You said you're “${myNeed.text}” right now` : `You wrote “${myNeed.text}”`}. ${name} says ${says('they', theirHelp)}, which could help.` };
  const theirNeed = needMatching(myHelp, them);
  if (theirNeed) {
    // Their "Right now" line is quoted in full just below, so the reason points to it instead of repeating it.
    return { from: 'you_help', text: theirNeed.field === 'right_now'
      ? `You said ${says('you', myHelp)}. That could help with what ${name} is doing right now.`
      : `${name} wrote “${theirNeed.text}”. You said ${says('you', myHelp)}, which could help.` };
  }
  if (theirHelp) return { from: 'they_offer', text: `${name} says ${says('they', theirHelp)}. That could be a good place to start.` };

  // 3. What they are both here for.
  if (myGoal && theirGoal && myGoal.kind === theirGoal.kind) {
    const mine = noStop(tidy(me?.working_on, 120)), theirs = noStop(tidy(them?.working_on, 120));
    if (cofounder && mine && theirs) {
      return { from: 'shared', text: `You're working on “${mine}” and ${name} is working on “${theirs}”. ${SHARED_REASON.cofounder}` };
    }
    const both = myGoal.id === theirGoal.id ? `You're both ${myGoal.doing}` : `You're ${myGoal.doing} and ${name} is ${theirGoal.doing}`;
    return { from: 'shared', text: `${both}. ${SHARED_REASON[myGoal.kind]}` };
  }
  const interests = p => (Array.isArray(p?.interests) ? p.interests : []).filter(i => typeof i === 'string' && i.trim());
  const theirs = new Set(interests(them).map(i => i.trim().toLowerCase()));
  const shared = interests(me).find(i => theirs.has(i.trim().toLowerCase()));
  if (shared) return { from: 'interest', text: `You're both interested in ${tidy(shared, 60)}. That could be an easy place to start.` };
  if (myGoal && theirGoal) return { from: 'goals', text: `You're ${myGoal.doing} and ${name} is ${theirGoal.doing}. There may be a way to help each other.` };
  return { from: 'match', text: `You and ${name} both chose to connect. Sharing what you each need right now could be a good place to start.` };
}

const GOAL_OPENER = {
  cofounder:    'What would you want a co-founder to own from day one?',
  mentor:       'What\'s one thing you\'d most like to talk through at the moment?',
  investor:     'What stage and kind of company are you most focused on right now?',
  collaborator: 'What kind of project would be most useful to work on together?',
  neutral:      'What would make this a useful connection for you?',
};
function buildOpener({ me, them, theirGoal, reason, line }) {
  if (reason.from === 'company') return `I saw the news from ${tidy(them.company_name, 80)}: “${noStop(line.text)}”. Is there a part of that where another view would help?`;
  if (reason.from === 'they_help') return `You mentioned ${helpOf(them).topic}. I'm working on something close to that. Could I ask how you'd approach it?`;
  if (reason.from === 'you_help') return `I might be able to help with ${helpOf(me).topic}. What's the hardest part of it for you at the moment?`;
  if (reason.from === 'they_offer') return `You mentioned ${helpOf(them).topic}. What do people most often come to you for?`;
  const current = noStop(tidy(them?.right_now, 140));
  if (current) return `You said that right now you're “${current}”. What's the hardest part of that?`;
  const working = noStop(tidy(them?.working_on, 120));
  if (working) return `You're working on “${working}”. What would help you most with it right now?`;
  return GOAL_OPENER[theirGoal?.kind] || GOAL_OPENER.neutral;
}

// The insight about `them`, written for `me`. `hidden` lists the line kinds this viewer has reported.
export function buildInsight({ me, them, myGoal, theirGoal, matchedAt, now, hidden = [] }) {
  const name = firstName(them?.name);
  const lines = hidden.includes('company') ? [] : companyLines(them, now);
  const reason = buildReason({ me, them, myGoal, theirGoal, name, line: lines[0] });
  // A line the reason already uses isn't repeated below it.
  const shown = reason.from === 'company' ? lines.slice(1) : lines;
  return {
    expires_at: insightWindow(matchedAt, now).expiresAt,
    name,
    reason: { text: reason.text, source: reason.source || null },
    intent: { label: theirGoal?.label || 'Open to connecting', right_now: tidy(them?.right_now, 140) || null },
    company: shown.length ? { name: tidy(them.company_name, 80), lines: shown } : null,
    opener: buildOpener({ me, them, theirGoal, reason, line: lines[0] }),
  };
}

// ── MATCHING: what two people have in common ──
// The one list behind both the reasons on a card and the match score, so the two can't disagree. It reads the
// same from either side, except which of them is exploring and which is working on it.
// `km`, when known, tells two cities with the same name apart.
export function inCommon(me, them, km = null) {
  const tags = p => (Array.isArray(p) ? p : []).map(v => tidy(v, 40)).filter(Boolean);
  const shared = key => {
    const theirs = new Set(tags(them?.[key]).map(v => v.toLowerCase()));
    return tags(me?.[key]).filter((v, i, all) => theirs.has(v.toLowerCase()) && all.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
  };
  const mine = goalFor(me?.intent), theirs = goalFor(them?.intent);
  const city = p => tidy(p?.location, 80).split(',')[0].trim();
  return {
    theyWorkOnIt: sharesTopic(me?.currently_exploring, them?.working_on),
    theyExploreIt: sharesTopic(them?.currently_exploring, me?.working_on),
    goal: mine && mine.id === theirs?.id ? mine : null,
    interests: shared('interests'),
    skills: shared('skills'),
    city: city(me).toLowerCase() === city(them).toLowerCase() && !(km >= 200) ? city(me) : '',
    remote: !!(me?.remote && them?.remote),
  };
}
// Whether two texts are about the same thing: a whole word in both that isn't an everyday one.
export function sharesTopic(a, b) {
  const inB = words(b);
  return [...words(a)].some(w => inB.has(w));
}

// Why you match: the reasons on a card, before anyone has connected. Only things the two really have in common,
// most telling first. None is better than a made-up one, so this can be empty. The person's own goal isn't a
// reason; the card shows it separately.
export function cardReasons(me, them, km = null) {
  const c = inCommon(me, them, km);
  return [
    c.theyWorkOnIt && 'They work on something you’re exploring',
    c.theyExploreIt && 'They’re exploring what you work on',
    c.goal && `Both ${c.goal.doing}`,
    c.interests.length && `Both into ${c.interests.slice(0, 2).join(' and ')}`,
    c.skills.length && `Both skilled in ${c.skills.slice(0, 2).join(' and ')}`,
    c.city && `Both in ${c.city}`,
    c.remote && 'Both work remotely',
  ].filter(Boolean).slice(0, 3);
}

// How good a match, 1 to 99, the same from both sides.
//   goals fit 25, don't fit 8 (goalsFit: true, false, or null when either has none)
//   interests up to 35: by how many are shared, so one shared tag never outranks three
//   exploring what the other works on 12, both ways 20; skills 5 each up to 12; the two together up to 25
//   place up to 20: by distance when both gave one, the same city, or both remote
//   and 5 for everyone.
const INTEREST_POINTS = [0, 12, 20, 27, 31, 35];
export function matchScore(me, them, { goalsFit = null, km = null } = {}) {
  const c = inCommon(me, them, km);
  const wants = [...words(me?.interested_in)].filter(w => words(them?.interested_in).has(w)).length * 4;
  const interests = Math.min(INTEREST_POINTS[Math.min(c.interests.length, 5)] + wants, 35);
  const goals = goalsFit === null ? 0 : goalsFit ? 25 : 8;
  const topic = c.theyWorkOnIt && c.theyExploreIt ? 20 : c.theyWorkOnIt || c.theyExploreIt ? 12 : 0;
  const work = Math.min(topic + Math.min(c.skills.length * 5, 12), 25);
  const near = km === null ? (c.city ? 20 : 0) : km < 10 ? 20 : km < 50 ? 15 : km < 200 ? 8 : 0;
  const place = Math.max(near, c.remote ? 10 : 0);
  return Math.min(5 + goals + interests + work + place, 99);
}

// ── WEEKLY COMPANY NEWS REMINDER ──
// A push once a week asking members with a company for news, so their matches have something current to read.
// Pure rules here; server.js picks the members and sends.
export const NEWS_REMINDER_DAYS = 7;
// Whether this member is owed a reminder now. Only members who finished joining and have a company get one, and never
// while reminders are off, within a week of the last one (or of joining), or within a week of their own latest news.
export function newsReminderDue(user, now) {
  if (!user || user.news_reminders === false) return false;
  if (user.onboarding_stage !== 'complete' || user.deleted_at || user.banned) return false;
  if (!tidy(user.company_name, 80)) return false;
  const week = NEWS_REMINDER_DAYS * DAY_MS;
  const last = Date.parse(user.news_reminded_at ?? user.created_at ?? '');
  if (Number.isNaN(last) || now - last < week) return false;
  const age = updateAgeDays(user.company_update?.date, now);
  return age === null || age >= NEWS_REMINDER_DAYS;
}
export function newsReminderText(user, now = Date.now()) {
  const company = tidy(user?.company_name, 80) || 'your company';
  // Their news is still shown to matches: ask whether it still holds. Otherwise ask for some.
  const shown = companyLines(user, now)[0];
  if (shown) {
    return {
      title: `Is your ${company} news still relevant?`,
      body: `“${shown.text}” is what people you connect with see. Keep it, update it or remove it.`,
      news: shown.text,
    };
  }
  return {
    title: `Any news at ${company} this week?`,
    body: 'Add it to your profile so the people you connect with see what’s new. You can turn this reminder off in your profile.',
    news: null,
  };
}
