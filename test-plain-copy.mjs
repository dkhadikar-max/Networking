// Wording rules (plain-copy.js) and a guard: no long dashes in what members and visitors read.
// Standalone script (repo convention); exit code 1 if any check failed. No server or database.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { undash, undashHtml } from './plain-copy.js';

let pass = 0, fail = 0;
const check = (label, cond, detail) => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : `  ${JSON.stringify(detail)}`}`); };
const is = (from, to) => check(to, undash(from) === to, undash(from));

console.log('\n--- wording ---');
is('Matched by intent — not job title.', 'Matched by intent, not job title.');
is('Email sent — check your inbox.', 'Email sent. Check your inbox.');
is('Yes — 30 daily connections are free.', 'Yes. 30 daily connections are free.');
is('Set your goal — hiring, fundraising, or mentorship.', 'Set your goal: hiring, fundraising, or mentorship.');
is('Core features — profile, discovery, messaging — are free.', 'Core features (profile, discovery, messaging) are free.');
is('Within 10–200 km, from ₹5L–₹50L', 'Within 10 to 200 km, from ₹5L to ₹50L');
is('About — Build Your Network', 'About | Build Your Network');
is('Get Started — Free', 'Get Started Free');
is('Whether you hire, build, or invest — set your goal.', 'Whether you hire, build, or invest, set your goal.');
is('Post on &quot;LinkedIn&quot; — so people see it.', 'Post on &quot;LinkedIn&quot;, so people see it.');
is('No dashes, co-founder stays', 'No dashes, co-founder stays');

console.log('\n--- pages ---');
const page = '<title>A guide — BYN</title><style>/* a — b */</style><!-- c — d --><script>x = "e — f"</script><p title="g — not h">Free — <strong>no card</strong></p><script type="application/ld+json">{"a":"One — not two","b":"Three"}</script>';
const out = undashHtml(page);
check('text and attributes change', out.includes('<title>A guide | BYN</title>') && out.includes('title="g, not h"') && !/<p[^>]*>[^<]*—/.test(out), out);
check('styles, comments and scripts stay', ['/* a — b */', '<!-- c — d -->', 'x = "e — f"'].every(s => out.includes(s)), out);
check('JSON-LD stays valid', JSON.parse(out.match(/ld\+json">(.*?)<\/script>/)[1]).a === 'One, not two', out);

console.log('\n--- nothing left on the site ---');
const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const ts = createRequire(path.join(root, 'frontend/package.json'))('typescript');
const left = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (!/node_modules|\.next|design-preview/.test(f.name)) walk(p); continue; }
    if (!/\.tsx?$/.test(f.name)) continue;
    const src = ts.createSourceFile(p, fs.readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true, /x$/.test(p) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    (function visit(n) {
      if ((ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) && /[—–]|&[mn]dash;/.test(n.getText()) && !n.getText().includes('/*')) left.push(`${path.relative(root, p)}: ${n.getText().trim().slice(0, 60)}`);
      ts.forEachChild(n, visit);
    })(src);
  }
})(path.join(root, 'frontend'));
check('no long dashes in the app\'s text', !left.length, left);
const pages = fs.readdirSync(path.join(root, 'public')).filter(f => /\.html$/.test(f) && !/^(admin|index|upgrade|webapp)\.html$/.test(f)); // admin is checked below; the others are no longer served
const bad = pages.filter(f => { const t = fs.readFileSync(path.join(root, 'public', f), 'utf8'); return undashHtml(t) !== t; });
check(`no long dashes on ${pages.length} public pages`, pages.length > 20 && !bad.length, bad);

// Admin pages and the phone app: every string must be clean, and every file must still parse.
const texts = (code, kind) => {
  const src = ts.createSourceFile('x', code, ts.ScriptTarget.Latest, true, kind);
  const found = src.parseDiagnostics.map(d => `does not parse: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  (function visit(n) {
    if ((ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) && /[—–]|&[mn]dash;/.test(n.getText())) found.push(n.getText().trim().slice(0, 60));
    ts.forEachChild(n, visit);
  })(src);
  return found;
};
const admin = ['public/admin.html', 'frontend/public/admin.html'].flatMap(f => {
  const html = fs.readFileSync(path.join(root, f), 'utf8');
  const markup = html.replace(/<!--[\s\S]*?-->|<(style|script)[\s\S]*?<\/\1>/g, '');
  const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].flatMap(m => texts(m[1], ts.ScriptKind.JS));
  return [...(markup.match(/.{0,30}(?:[—–]|&[mn]dash;).{0,30}/g) || []), ...scripts].map(t => `${f}: ${t}`);
});
check('no long dashes on the admin pages', !admin.length, admin);
const app = [];
let appFiles = 0;
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (f.name !== 'node_modules') walk(p); continue; }
    if (!/\.js$/.test(f.name)) continue;
    appFiles++;
    app.push(...texts(fs.readFileSync(p, 'utf8'), ts.ScriptKind.JSX).map(t => `${path.relative(root, p)}: ${t}`));
  }
})(path.join(root, 'NetworkApp/src'));
check(`no long dashes in the phone app (${appFiles} files)`, appFiles > 20 && !app.length, app);

const joined = fs.readFileSync(path.join(root, 'server.js'), 'utf8').match(/\b(?:Please(?! (?:try (?:again|that)|retry|sign in|log in|wait|complete|check|choose|enter|add|provide|select|use|request)\b)|(?:Try|try) again(?! (?:later|shortly|in (?:an?\b|\$\{|\d)|or\b)|['"`.,;:!)]))[^'"`\n]{0,40}['"`]/g) || [];
check('no words run together in server messages', !joined.length, joined);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
