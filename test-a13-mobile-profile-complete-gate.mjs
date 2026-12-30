// The phone app decides on its own whether to ask for more details before a Connect (NetworkApp/src/utils/words.js
// canConnect). It must agree with the server's isProfileComplete in every case, above all: without a photo nobody is
// complete, whatever their score (audit A13). If they disagree, people are asked for nothing and then refused, or
// asked for details they don't need. Both real sources are run here, not copies of them.
// Standalone script (repo convention); exit code 1 if any check failed. No server or database.
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const check = (label, ok, detail) => { ok ? pass++ : fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  ${JSON.stringify(detail)}`}`); };

const src = read('./server.js'), fn = name => src.match(new RegExp(`^function ${name}\\(u\\) \\{[\\s\\S]*?^\\}`, 'm'))[0];
const bar = src.match(/^const PROFILE_COMPLETION_THRESHOLD = \d+;/m)[0];
const server = new Function(`${bar}\n${fn('calcProfileScore')}\n${fn('isProfileComplete')}\nreturn { score: calcProfileScore, complete: isProfileComplete };`)();
const app = await import(`data:text/javascript;base64,${Buffer.from(read('./NetworkApp/src/utils/words.js')).toString('base64')}`);

const list = n => Array.from({ length: n }, (_, i) => `x${i}`), wrong = [];
let cases = 0;
for (const photos of [0, 1, 3, 4, 6]) for (const interests of [0, 1, 2, 3, 5]) for (const intent of ['', 'collaborate']) for (const bio of ['', 'Too short', 'Ten years in sales'])
  for (const name of ['', 'A', 'Asha']) for (const location of ['', 'Pune']) {
    const u = { photos: list(photos), interests: list(interests), intent, bio, name, location }; cases++;
    if (app.profileScore(u) !== server.score(u) || app.canConnect(u) !== server.complete(u)) wrong.push([u, app.profileScore(u), server.score(u)]);
  }
check(`app and server agree on all ${cases} profiles`, cases === 900 && wrong.length === 0, wrong.slice(0, 2));
const full = { photos: [], interests: list(3), intent: 'collaborate', bio: 'Ten years in sales', name: 'Asha', location: 'Pune' };
check('70 points without a photo is not complete', server.score(full) === 70 && !app.canConnect(full) && app.canConnect({ ...full, photos: ['a'] }), app.profileScore(full));
check('missing fields or no profile at all is not complete, and does not crash', !app.canConnect({}) && !app.canConnect(undefined) && !app.canConnect({ photos: null, interests: null }));
const nav = read('./NetworkApp/src/navigation/AppNavigator.js');
check('who gets past joining is the server\'s stage, not a score', /onboarding_stage === 'complete'/.test(nav) && !/profile_score|canConnect/.test(nav));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
