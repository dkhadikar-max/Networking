// Weekly company news reminder rules (why-now.js newsReminderDue, newsReminderText). Pure functions only.
// Standalone script (repo convention); exit code 1 if any check failed.
import * as W from './why-now.js';

let pass = 0, fail = 0;
function check(label, cond) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); } else { fail++; console.log(`  FAIL  ${label}`); }
}
const NOW = Date.parse('2027-01-02T06:00:00Z');
const daysAgo = n => new Date(NOW - n * 864e5).toISOString();
const dateAgo = n => daysAgo(n).slice(0, 10);
const base = { onboarding_stage: 'complete', company_name: 'Tallyroute', created_at: daysAgo(30), news_reminders: true, news_reminded_at: null, company_update: null };

check('due: member with a company, joined a month ago, never reminded', W.newsReminderDue(base, NOW));
check('not due: reminders switched off', !W.newsReminderDue({ ...base, news_reminders: false }, NOW));
check('due: column missing counts as on', W.newsReminderDue({ ...base, news_reminders: undefined }, NOW));
check('not due: no company', !W.newsReminderDue({ ...base, company_name: '  ' }, NOW));
check('not due: still joining', !W.newsReminderDue({ ...base, onboarding_stage: 'profile' }, NOW));
check('not due: deleted', !W.newsReminderDue({ ...base, deleted_at: daysAgo(1) }, NOW));
check('not due: banned', !W.newsReminderDue({ ...base, banned: true }, NOW));
check('not due: joined 3 days ago', !W.newsReminderDue({ ...base, created_at: daysAgo(3) }, NOW));
check('not due: reminded 6 days ago', !W.newsReminderDue({ ...base, news_reminded_at: daysAgo(6) }, NOW));
check('due: reminded 7 days ago', W.newsReminderDue({ ...base, news_reminded_at: daysAgo(7) }, NOW));
check('not due: shared news 2 days ago', !W.newsReminderDue({ ...base, company_update: { text: 'x', source_url: 'https://a.com', date: dateAgo(2) } }, NOW));
check('due: last news is 10 days old', W.newsReminderDue({ ...base, company_update: { text: 'x', source_url: 'https://a.com', date: dateAgo(10) } }, NOW));
check('not due: unreadable join date and never reminded', !W.newsReminderDue({ ...base, created_at: 'nope' }, NOW));
check('not due: no user', !W.newsReminderDue(null, NOW));
const t = W.newsReminderText(base);
check('title names the company', t.title === 'Any news at Tallyroute this week?');
check('body says how to turn it off', /turn this reminder off/.test(t.body));
check('no dashes in the copy', !/[—–]/.test(t.title + t.body));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
