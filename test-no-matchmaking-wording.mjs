// BYN is professional networking. Payment companies refuse matchmaking and dating services, and wording that sounds
// like one gets BYN mistaken for it, so nothing members or visitors read may say it. Code names (match, swipes) are fine.
// Standalone script (repo convention); exit code 1 if any check failed. No server or database.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ts = createRequire(path.join(root, 'frontend/package.json'))('typescript');
const BANNED = /match-?\s?making|\bdating\b|soul ?mate|it(?:'|’|&apos;)?s a match|\b(?:who|people|someone|already) liked you|\b(?:you|both|get|were) match(?:ed)?\b|\b(?:your|new|instant|a|every) match(?:es)?\b|% match\b|\bmatches you\b|(?:founder|mentor|intent|profile|skill|based)[- ]match(?:ing|ed|es)?\b|\bswipe (?:right|left)\b|\d+ swipes/i;

const files = (dir, ok) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(f =>
  /^(node_modules|\.next)$/.test(f.name) ? [] : f.isDirectory() ? files(path.join(dir, f.name), ok) : ok.test(f.name) ? [path.join(dir, f.name)] : []);
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const inCode = f => {
  const found = [], src = ts.createSourceFile(f, read(f), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  (function visit(n) {
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) {
      const hit = n.getText().match(BANNED);
      if (hit) found.push(`${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${hit[0]}`);
    }
    ts.forEachChild(n, visit);
  })(src);
  return found;
};
const inPage = f => { const hit = read(f).replace(/<!--[\s\S]*?-->/g, '').match(BANNED); return hit ? [`${f}: ${hit[0]}`] : []; };

let pass = 0, fail = 0;
const check = (label, list, count) => { const ok = count > 0 && !list.length; ok ? pass++ : fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} (${count} files)${ok ? '' : `\n    ${list.join('\n    ')}`}`); };

const web = ['app', 'components', 'lib'].flatMap(d => files(`frontend/${d}`, /\.tsx?$/));
check('website', web.flatMap(inCode), web.length);
const pages = files('public', /\.(html|txt)$/).filter(f => !/(admin|webapp)\.html$/.test(f)); // webapp.html is no longer served
check('public pages', pages.flatMap(inPage), pages.length);
const app = files('NetworkApp/src', /\.js$/);
check('phone app', app.flatMap(inCode), app.length);
const server = ['server.js', 'why-now.js', 'email.js'];
check('server pages, emails and notifications', server.flatMap(inCode), server.length);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
