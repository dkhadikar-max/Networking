// Two guards. 1: member-written text can't run as code on public pages. 2: no secret keys in tracked files.
// Standalone script (repo convention); exit code 1 if any check failed. No server, database or network.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ts = createRequire(path.join(root, 'frontend/package.json'))('typescript');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const check = (label, cond, detail) => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : `  ${JSON.stringify(detail)}`}`); };

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(f => f && fs.existsSync(path.join(root, f)));

console.log('\n--- member text on public pages ---');
const line = read('frontend/lib/seo/schema.ts').match(/export const jsonLd = .*/)[0];
const jsonLd = new Function(`${ts.transpile(line.replace('export ', ''))}; return jsonLd;`)();
const attack = { text: 'Hi </script><script>alert(1)</script><!--' };
check('a post cannot close the script tag', !jsonLd(attack).includes('<'), jsonLd(attack));
check('search engines still read the same text', JSON.parse(jsonLd(attack)).text === attack.text);
const raw = files.filter(f => /^frontend\/(app|components)\/.*\.tsx$/.test(f) && /__html:\s*JSON\.stringify/.test(read(f)));
check('every page uses the safe helper', !raw.length, raw);

console.log('\n--- secret keys ---');
const KEYS = /sb_secret_\w{20,}|re_[A-Za-z0-9]{8}_\w{12,}|rzp_live_\w{10,}|sk-ant-[\w-]{20,}|GOCSPX-[\w-]{20,}|AKIA[0-9A-Z]{16}|eyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const leaks = files.filter(f => /\.([cm]?[jt]sx?|json|html|md|sql|ya?ml|toml|txt|py|sh|ps1)$|\.env/i.test(f) && KEYS.test(read(f)));
check('no secret keys in the repository', !leaks.length, leaks);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
