// Everything a member can do on the website, they can do in the app. Compares the requests each one makes to the
// server, so a feature that was never built shows up here and not on somebody's phone.
import fs from 'fs';
import path from 'path';

const APP = path.join(__dirname, '..'), WEB = path.join(APP, '..', 'frontend');

// Left out on purpose. Nothing goes here just because it isn't built yet.
const NOT_IN_APP = {
  'GET /api/payments/config': 'Google Play does not allow this payment service inside an app',
  'POST /api/payments/session': 'same',
  'GET /api/premium-interest': 'same: the page that sells Premium',
  'POST /api/premium-interest': 'same: the page that sells Premium',
  'POST /api/auth/magic-link/verify': 'the emailed link opens the website; the app uses the code in the same email',
  'POST /api/auth/send-otp': 'the app confirms the email address while signing in',
  'POST /api/auth/verify-otp': 'same',
  'GET /api/profile-status': 'only the website’s /retention page reads it, and nothing links to that page',
};

const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(f => {
  if (f.name === 'node_modules' || f.name.startsWith('.')) return [];
  const at = path.join(dir, f.name);
  return f.isDirectory() ? files(at) : /\.(js|tsx?)$/.test(f.name) ? [at] : [];
});

// "`/api/x/${id}/y?z=1" becomes "/api/x/*/y"
const tidy = url => url.replace(/\$\{[^}]*\}?/g, '*').split('?')[0].replace(/([^/])\*$/, '$1').replace(/\/$/, '');

function requests(dirs, call, method) {
  const found = new Map();
  for (const file of dirs.filter(d => fs.existsSync(d)).flatMap(files)) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(call)) {
      const key = `${method(m[1])} ${tidy(m[2])}`;
      if (!found.has(key)) found.set(key, path.relative(path.join(APP, '..'), file).replace(/\\/g, '/'));
    }
  }
  return found;
}

const website = requests(['app', 'components', 'context', 'lib'].map(d => path.join(WEB, d)),
  /\bapi(Get|Post|Put|Patch|Delete|Upload)(?:<[^(]*>)?\(\s*[`'"](\/api\/[^`'"]*)/g, m => (m === 'Upload' ? 'POST' : m.toUpperCase()));
const app = requests([path.join(APP, 'src')], /\bapi\.(get|post|put|patch|delete)\(\s*[`'"](\/api\/[^`'"]*)/g, m => m.toUpperCase());

// "*" on either side stands for any one part of the address.
const same = (a, b) => {
  const [x, y] = [a.split('/'), b.split('/')];
  return x.length === y.length && x.every((part, i) => part === y[i] || part === '*' || y[i] === '*');
};

test('the comparison really reads both', () => {
  expect(website.size).toBeGreaterThan(50);
  expect(app.size).toBeGreaterThan(15);
});

test('nothing the website can do is missing from the app', () => {
  const missing = [...website].filter(([key]) => !NOT_IN_APP[key] && ![...app.keys()].some(k => same(key, k)));
  expect(missing.map(([key, file]) => `${key}   (${file})`).sort()).toEqual([]);
});

test('the list of things left out has nothing out of date in it', () => {
  expect(Object.keys(NOT_IN_APP).filter(key => !website.has(key))).toEqual([]);
});
