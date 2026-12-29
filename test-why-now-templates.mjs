// Rules and templates of the Why Now insight (why-now.js). Pure functions: no server, database or network.
// Standalone script (repo convention); exit code 1 if any check failed.
import * as W from './why-now.js';

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(typeof detail === 'string' ? detail : JSON.stringify(detail) ?? '').slice(0, 400)}`); }
}
const NOW = Date.parse('2026-12-24T12:00:00Z');
const FOLD = { 'find co-founder': 'collaborate', 'co-founder': 'collaborate', 'mentorship': 'learn-mentorship', 'learn from people': 'learn-mentorship',
  'investing': 'explore-network', 'investment opportunities': 'explore-network', 'networking': 'explore-network', 'find opportunities': 'explore-network',
  'hiring': 'build-relationships', 'community': 'build-relationships', 'find clients': 'build-relationships', 'freelance': 'build-relationships',
  'build startup connections': 'build-relationships', 'find-cofounder': 'collaborate', 'find-mentor': 'learn-mentorship', 'find-investors': 'explore-network',
  'hire': 'build-relationships', 'collaborate': 'collaborate', 'learn-mentorship': 'learn-mentorship', 'explore-network': 'explore-network',
  'exchange-ideas': 'exchange-ideas', 'build-relationships': 'build-relationships' };
const fold = v => (v ? FOLD[String(v).toLowerCase()] || null : null);
const news = { text: 'Launched a driver app', source_url: 'https://tallyroute.example.com/news', date: '2026-12-12' };
const arjun = { name: 'Arjun Mehta', company_name: 'Tallyroute', company_update: news, right_now: 'getting our onboarding ready for European customers',
  can_help: { modes: ['decide'], topic: 'customer onboarding' } };
const maya = { name: 'Maya Rao', working_on: 'a studio for onboarding design', can_help: { modes: ['advise'], topic: 'onboarding design' } };
const build = (me, them, myGoal, theirGoal, extra = {}) => W.buildInsight({ me, them, myGoal: W.goalFor(myGoal), theirGoal: W.goalFor(theirGoal),
  matchedAt: '2026-12-24T09:00:00Z', now: NOW, ...extra });

console.log('\n--- every goal, both viewpoints, with and without data ---');
const values = Object.keys(FOLD);
const people = [{ name: 'A B' }, arjun, maya, { name: 'Z', working_on: 'x', interests: ['AI/ML'] }, { name: 'Y', interests: ['ai/ml'], company_name: 'Northbeam', company_update: { ...news, text: 'Looking for a sales lead' } }];
let total = 0; const bad = [];
for (const g1 of [null, ...values]) for (const g2 of [null, ...values]) for (const me of people) for (const them of people) {
  if (me === them) continue; // nobody matches with themselves
  const i = build(me, them, g1, g2); total++;
  const s = i.reason.text;
  const co = [g1, g2].some(g => W.goalFor(g)?.kind === 'cofounder');
  const problems = [
    !s && 'no reason', !i.intent.label && 'no intent', !i.opener && 'no way in',
    !/\b(could|may)\b/.test(s) && 'reason without could/may',
    /undefined|null|NaN|\[object|\.\.|“”/.test(JSON.stringify([s, i.opener, i.intent.label])) && 'broken text',
    /\d\s?%|salary|layoff|laid off|for the first time/i.test(s + i.opener) && 'banned claim',
    co && (i.reason.source || (them.company_name && s.includes(them.company_name))) && 'company fact in a co-founder reason',
    /sales lead|hiring/i.test(s) && 'hiring in the reason',
    i.reason.source && i.company && 'company line repeated under the reason',
    i.company && i.company.lines.some(l => !l.source_url || !l.date) && 'company line without source or date',
    them.right_now && s.includes(them.right_now) && 'reason repeats their own words shown below it',
    Buffer.byteLength(JSON.stringify(i)) >= 5000 && 'over 5 KB',
  ].filter(Boolean);
  if (problems.length) bad.push({ g1, g2, me: me.name, them: them.name, problems, s });
}
check(`all ${total} combinations keep every rule`, bad.length === 0, bad.slice(0, 3));
check('every stored goal value has a label', values.every(v => W.goalFor(v)?.label));
check('goal labels don\'t assume which side of mentorship or investing someone is on',
  /giving or getting/.test(W.goalFor('Mentorship').label) && /raising, or finding/.test(W.goalFor('Investing').label));

console.log('\n--- which reason is used ---');
let i = build(maya, arjun, 'Freelance', 'Hiring');
check('fitting company news comes first, with its source', i.reason.text.startsWith('News from Tallyroute: Launched a driver app. ') && i.reason.source?.url === news.source_url && i.reason.source.date === '2026-12-12', i);
check('...and isn\'t repeated as a company line', i.company === null, i);
i = build(maya, arjun, 'Co-founder', 'Hiring');
check('a co-founder viewer gets the need instead, and the news only as a company line', /You wrote “a studio for onboarding design”\. Arjun says they decide on customer onboarding, which could help\./.test(i.reason.text) && i.company?.lines[0].kind === 'recent', i);
i = build(arjun, maya, 'Networking', 'Freelance');
check('the other side sees a different reason', i.reason.text.includes('Maya says they can advise on onboarding design') && i.name === 'Maya', i);
i = build(maya, { ...arjun, can_help: null }, 'Networking', 'Hiring');
check('the viewer\'s own help is offered without repeating the quote below it', i.reason.text === 'You said you can advise on onboarding design. That could help with what Arjun is doing right now.', i);
i = build({ name: 'A' }, arjun, 'Networking', 'Hiring');
check('with no overlap, what they offer is still a reason, not a claimed need', i.reason.text === 'Arjun says they decide on customer onboarding. That could be a good place to start.', i);
i = build({ name: 'A', working_on: 'Zed' }, { name: 'B', working_on: 'Wye.' }, 'Co-founder', 'find-cofounder');
check('two co-founders: from what both wrote', i.reason.text.startsWith('You\'re working on “Zed” and B is working on “Wye”.'), i);
i = build({ name: 'A' }, { name: 'B' }, 'Mentorship', 'Mentorship');
check('shared goal', i.reason.text.startsWith('You\'re both here for mentorship.'), i);
i = build({ name: 'A' }, { name: 'B' }, null, null);
check('no data at all still gives a reason, an intent and a way in', i.reason.text && i.intent.label === 'Open to connecting' && i.opener && i.company === null, i);

console.log('\n--- company lines ---');
const hiring = { ...arjun, company_update: { ...news, text: 'Looking for a sales lead' } };
i = build(maya, hiring, 'Freelance', 'Hiring');
check('hiring is a company line and never the reason', i.company?.lines[0].kind === 'hiring' && !/sales lead/.test(i.reason.text), i);
i = build(maya, arjun, 'Freelance', 'Hiring', { hidden: ['company'] });
check('a line this viewer reported is gone everywhere', i.company === null && !i.reason.source && !JSON.stringify(i).includes('driver app'), i);
const lines = u => W.companyLines({ company_name: 'Co', company_update: { ...news, ...u } }, NOW).length;
check('no source -> omitted', lines({ source_url: '' }) === 0);
check('no date -> omitted', lines({ date: '' }) === 0);
check('impossible date -> omitted', lines({ date: '2026-02-31' }) === 0);
check('over 90 days old -> omitted', lines({ date: '2026-09-01' }) === 0);
check('javascript: source -> omitted', lines({ source_url: 'javascript:alert(1)' }) === 0);
check('stored text that breaks a rule -> omitted', lines({ text: 'Layoffs of 40 people' }) === 0);
check('no company name -> omitted', W.companyLines({ company_update: news }, NOW).length === 0);

console.log('\n--- resolving the goal ---');
const r = (slug, declared) => W.resolveGoal(slug, declared, fold)?.id;
check('exact choice wins over the folded slug', r('explore-network', ['Investment Opportunities']) === 'invest');
check('newest matching choice wins', r('build-relationships', ['Hiring', 'Find Clients']) === 'hiring');
check('a choice older than the current slug is ignored', r('collaborate', ['Networking']) === 'collaborate');
check('ambiguous old "collaborate" is treated as co-founder', W.goalFor('collaborate').kind === 'cofounder');
check('nothing known -> null', W.resolveGoal(null, [], fold) === null);

console.log('\n--- the seven-day window ---');
const win = iso => W.insightWindow(iso, NOW);
check('just inside seven days', win('2026-12-17T12:00:01Z').live === true);
check('exactly seven days is over', win('2026-12-17T12:00:00Z').live === false);
check('no match date -> not live', win(null).live === false);
check('outcome is asked from two weeks', !win('2026-12-11T00:00:00Z').askOutcome && win('2026-12-10T12:00:00Z').askOutcome);
check('...but not about old chats', !win('2026-10-01T00:00:00Z').askOutcome);

console.log('\n--- profile fields ---');
const v = (body, current = {}) => W.validateProfileFields(body, current, NOW);
const upd = u => v({ company_name: 'Co', company_update: { ...news, ...u } });
check('valid fields are accepted', !v({ right_now: ' hi  there ', company_name: 'Co', company_website: 'https://co.example.com', careers_url: '', company_update: news }).error);
check('text is tidied and empties become null', v({ right_now: ' hi\n there ' }).updates.right_now === 'hi there' && v({ careers_url: '' }).updates.careers_url === null);
check('"Right now I\'m" isn\'t stored twice', v({ right_now: 'Right now I’m hiring' }).updates.right_now === 'hiring' && v({ right_now: 'I\'m hiring' }).updates.right_now === 'hiring');
check('140 characters fit, 141 don\'t', !v({ right_now: 'x'.repeat(140) }).error && !!v({ right_now: 'x'.repeat(141) }).error);
check('non-text is refused', !!v({ right_now: 5 }).error && !!v({ company_update: 'x' }).error && !!v({ can_help: [] }).error);
check('bad links are refused', ['ftp://x.com', 'javascript:alert(1)', 'http://localhost/x', 'http://127.0.0.1/', 'https://u:p@x.com', 'x.com'].every(u => v({ company_website: u }).error));
check('help needs both a way and a topic', !!v({ can_help: { modes: ['advise'], topic: '' } }).error && !!v({ can_help: { modes: [], topic: 'x' } }).error);
check('empty help clears it', v({ can_help: { modes: [], topic: '' } }).updates.can_help === null);
check('unknown help mode is refused', !!v({ can_help: { modes: ['pay'], topic: 'x' } }).error);
check('an update needs a source, a date and a company', !!upd({ source_url: '' }).error && !!upd({ date: '' }).error && !!v({ company_update: news }).error);
check('future and old updates are refused', !!upd({ date: '2026-12-30' }).error && !!upd({ date: '2026-01-01' }).error);
for (const t of ['Layoffs in Berlin', 'We laid off 10 people', 'Salary up to $90k', 'Paying ₹20 lakhs per year', 'Grew 40% this year', 'Grew 40 percent', 'Hiring our first role in Europe', 'Berlin is new for us'])
  check(`refused: ${t}`, !!upd({ text: t }).error);
for (const t of ['Raised $5m from Example Ventures', 'Opening in Germany and France', 'Launched a driver app', 'Team of 62', 'Our first product is live', 'Looking for a sales lead'])
  check(`accepted: ${t}`, !upd({ text: t }).error, upd({ text: t }));
const old = { ...news, date: '2026-01-01' };
check('an untouched old update doesn\'t block other edits', !v({ right_now: 'x', company_update: old }, { company_name: 'Co', company_update: old }).error);
check('clearing an update works', v({ company_update: { text: '', source_url: '', date: '2026-12-01' } }).updates.company_update === null);
console.log('\n--- who gets it ---');
const member = (created_at, extra = {}) => ({ id: 'ID-1', email: 'New@Example.test', created_at, ...extra });
const t = W.trialFrom('2026-12-26', ' tester@example.test, ID-9 ');
check('with nothing set, every member', ['2026-12-27T00:00:00Z', '2020-01-01T00:00:00Z', null].every(d => W.inTrial(W.trialFrom('', undefined), member(d))) && !W.inTrial(W.trialFrom(undefined, ''), null));
check('"all" is everyone', W.inTrial(W.trialFrom(' All ', ''), member('2020-01-01T00:00:00Z')) && !W.trialFrom('all', '').badDate);
check('on unless switched off', [undefined, '', 'true'].every(W.switchedOn) && ['false', ' False', 'off', '0', 'no'].every(v => !W.switchedOn(v)));
check('joined on the day, from midnight in India', W.inTrial(t, member('2026-12-25T18:30:00Z')) && !W.inTrial(t, member('2026-12-25T18:29:59Z')));
check('joined later is in, long ago is out', W.inTrial(t, member('2027-01-05T10:00:00+00:00')) && !W.inTrial(t, member('2026-05-01T00:00:00Z')));
check('named accounts are in, by email or id, whatever the case', W.inTrial(t, member('2020-01-01', { email: 'TESTER@example.test' })) && W.inTrial(t, member('2020-01-01', { id: 'id-9' })));
check('no join date is out', !W.inTrial(t, member(null)) && !W.inTrial(t, null));
check('an unreadable date lets nobody in by date, and says so', ['26-12-2026', 'soon', '2026-13-40'].every(d => { const b = W.trialFrom(d, ''); return b.badDate && !b.everyone && !W.inTrial(b, member('2027-01-01T00:00:00Z')); }));
check('naming accounts alone shuts nobody out', W.inTrial(W.trialFrom('', 'a@b.c'), member('2020-01-01')));
check('domain', W.domainOf('https://www.Tally.example.com/x') === 'tally.example.com' && W.domainOf('nope') === null);

console.log('\n--- the reasons on a Discover card ---');
const reasons = (a, b, want) => { const got = W.cardReasons(a, b); return [JSON.stringify(got) === JSON.stringify(want), got]; };
check('same goal, whichever way it was stored, in plain words', ...reasons({ intent: 'collaborate' }, { intent: 'collaborate' }, ['Both looking for someone to build with']));
check('...and it reads well for networking', ...reasons({ intent: 'explore-network' }, { intent: 'Networking' }, ['Both here to network']));
check('their goal alone is not a reason', ...reasons({ intent: 'collaborate' }, { intent: 'explore-network' }, []));
check('nothing in common, or empty profiles, gives nothing', ...reasons({ interests: ['AI'], skills: null }, { interests: 'AI' }, []));
check('null is fine', ...reasons(null, undefined, []));
check('the strongest come first and there are at most three', ...reasons(
  { currently_exploring: 'Fintech for farmers', intent: 'collaborate', interests: ['AI', 'Design', 'Music'], skills: ['React'], location: 'Pune, India', remote: true },
  { working_on: 'A fintech app', intent: 'collaborate', interests: ['music', 'ai ', 'design'], skills: ['react'], location: 'pune', remote: true },
  ['They work on something you’re exploring', 'Both looking for someone to build with', 'Both into AI and Design']));
check('the other way round is said the other way round', ...reasons({ working_on: 'Fintech' }, { currently_exploring: 'fintech' }, ['They’re exploring what you work on']));
check('everyday words don\'t count as something in common', ...reasons({ currently_exploring: 'Working with people on new ideas' }, { working_on: 'Helping people with their startup ideas' }, []));
check('skills, city and remote', ...reasons({ skills: ['Sales'], location: 'Delhi, India', remote: true }, { skills: ['sales'], location: 'delhi', remote: true }, ['Both skilled in Sales', 'Both in Delhi', 'Both work remotely']));
check('a repeated tag is said once', ...reasons({ interests: ['AI', 'ai'] }, { interests: ['AI'] }, ['Both into AI']));

console.log('\n--- the match score, from the same list as the reasons ---');
const S = (a, b, o) => W.matchScore(a, b, o);
check('strangers get 5, null is fine', S({}, {}) === 5 && S(null, undefined) === 5);
check('goals: fit 25, don\'t fit 8', S({}, {}, { goalsFit: true }) === 30 && S({}, {}, { goalsFit: false }) === 13);
const likes = n => ({ interests: ['AI', 'Design', 'Music', 'Law', 'Food', 'Art'].slice(0, n) });
check('more in common always scores more, one shared tag never beats three', S(likes(1), likes(1)) < S(likes(2), likes(6)) && S(likes(1), likes(1)) < S(likes(3), likes(6)) && S(likes(5), likes(5)) === 40);
check('spaces, capitals and repeats change nothing', S({ interests: ['AI ', 'ai'] }, { interests: ['Ai'] }) === S(likes(1), likes(1)));
check('everyday words score nothing, as they give no reason', S({ currently_exploring: 'Working with people on new ideas' }, { working_on: 'Helping people with their startup ideas' }) === 5);
const p1 = { currently_exploring: 'Fintech', interests: ['AI'], skills: ['React'], location: 'Pune, India', remote: true }, p2 = { working_on: 'A fintech app', interests: ['ai'], skills: ['react', 'Sales'], location: 'pune', remote: true };
check('the same from both sides', S(p1, p2) === S(p2, p1) && S(p1, p2) === 5 + 12 + 17 + 20);
check('the same city counts however it was typed', S({ location: 'Pune, India' }, { location: 'pune' }) === 25);
check('two remote people far apart still get the remote points', S({ remote: true }, { remote: true }, { km: 5000 }) === 15 && S({}, {}, { km: 5000 }) === 5);
check('measured distance beats a shared city name', S({ location: 'Hyderabad' }, { location: 'Hyderabad' }, { km: 1400 }) === 5 && W.cardReasons({ location: 'Hyderabad' }, { location: 'Hyderabad' }, 1400).length === 0);
check('never above 99', S({ ...likes(6), currently_exploring: 'fintech', working_on: 'fintech', skills: ['a', 'b', 'c'], location: 'Pune' }, { ...likes(6), currently_exploring: 'fintech', working_on: 'fintech', skills: ['a', 'b', 'c'], location: 'Pune' }, { goalsFit: true }) === 99);
check('any reason on the card means more than a stranger\'s score', [[{ skills: ['x'] }, { skills: ['X'] }], [{ remote: true }, { remote: true }], [{ working_on: 'Fintech' }, { currently_exploring: 'fintech' }]].every(([a, b]) => W.cardReasons(a, b).length === 1 && S(a, b) > 5));

console.log('\n--- the trust score ---');
const { calcTrust, trustSteps, trustParts, hasStartedProfile } = await import('./trust.js');
const profile = { photos: ['x'], intent: 'collaborate', bio: 'Building things', interests: ['AI'], location: 'Pune' };
check('a complete profile alone is 30, and typed links add nothing', calcTrust(profile) === 30 && calcTrust({ ...profile, linkedin: 'x', website: 'y', instagram: 'z' }) === 30);
check('a confirmed email alone is not a started profile', !hasStartedProfile({ email_verified: true, linkedin: 'x' }) && hasStartedProfile({ intent: 'collaborate' }));
check('an empty account is 0, and null is fine', calcTrust({}) === 0 && calcTrust(null) === 0);
check('with a confirmed email and LinkedIn it reaches 70', calcTrust({ ...profile, email_verified: true }, { providers: ['linkedin'] }) === 70);
check('it can\'t reach 70 without real proof', calcTrust({ ...profile, email_verified: true }, { ratings: [5, 5, 5] }) === 50);
check('reviews need three people and a good average', calcTrust({}, { ratings: [5, 5] }) === 0 && calcTrust({}, { ratings: [5, 1, 1] }) === 0 && calcTrust({}, { ratings: [4, 4, 4] }) === 10);
check('never above 100', calcTrust({ ...profile, email_verified: true, verification: { status: 'verified' } }, { providers: ['linkedin', 'github'], ratings: [5, 5, 5] }) === 100 && trustParts({}).reduce((n, p) => n + p.points, 0) === 120);
const steps = trustSteps({}, {}, ['LinkedIn']);
check('nobody is told to do what can\'t be done', steps.find(s => s.key === 'connected').label === 'Connect LinkedIn' && !steps.some(s => ['second', 'checked', 'reviews'].includes(s.key)) && !trustSteps({}).some(s => s.key === 'connected'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
