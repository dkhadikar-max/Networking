// Test: linkedin-auth.js, the exchange with LinkedIn. No server, no database, no network: fetch() is replaced
// by a stand-in LinkedIn with a signing key made here. Exit code = number of failed checks.

import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { authorizeUrl, createFlow, fetchIdentity, readFlow } from './linkedin-auth.js';

let pass = 0, fail = 0;
const check = (label, ok, detail) => { if (ok) pass++; else fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  ${JSON.stringify(detail)}`}`); };

const CLIENT = { code: 'one-time-code', clientId: 'test-client', clientSecret: 'test-client-secret', redirectUri: 'https://byn.test/api/auth/linkedin/callback' };
const real = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...real.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const now = Math.floor(Date.now() / 1000);
const idToken = (claims = {}, { key = real.privateKey, alg = 'RS256', kid = 'k1' } = {}) =>
  jwt.sign({ iss: 'https://www.linkedin.com', aud: CLIENT.clientId, sub: 'li-1', iat: now, exp: now + 600, ...claims }, key, { algorithm: alg, keyid: kid });

let world, calls;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), opts });
  if (String(url) === 'https://www.linkedin.com/oauth/v2/accessToken') return json(world.tokenStatus ?? 200, world.token ?? { access_token: 'at', id_token: world.idToken ?? idToken() });
  if (String(url) === 'https://api.linkedin.com/v2/userinfo') return json(world.infoStatus ?? 200, world.info ?? { sub: 'li-1', name: 'Maya Rao', email: 'Maya@Example.test', email_verified: true, picture: 'https://media.licdn.com/p.jpg' });
  if (String(url) === 'https://www.linkedin.com/oauth/openid/jwks') return json(200, { keys: [jwk] });
  throw new Error(`unexpected address ${url}`);
};
const run = async (w = {}) => { world = w; calls = []; try { return await fetchIdentity(CLIENT); } catch (e) { return { threw: e.message }; } };

const logged = [];
console.warn = (...a) => logged.push(a.join(' '));

console.log('--- starting and returning ---');
const u = new URL(authorizeUrl({ clientId: 'c', redirectUri: CLIENT.redirectUri, state: 's' }));
check('goes to LinkedIn with a code request, the three documented scopes and the state',
  u.origin + u.pathname === 'https://www.linkedin.com/oauth/v2/authorization' && u.searchParams.get('response_type') === 'code'
  && u.searchParams.get('scope') === 'openid profile email' && u.searchParams.get('state') === 's' && u.searchParams.get('redirect_uri') === CLIENT.redirectUri, u.href);
const flow = createFlow('secret', { mode: 'login', next: '/circles' });
check('the browser that started gets its details back', readFlow('secret', flow.cookie, flow.state)?.next === '/circles');
check('another state is refused', readFlow('secret', flow.cookie, createFlow('secret', {}).state) === null);
check('missing or repeated state is refused', readFlow('secret', flow.cookie, undefined) === null && readFlow('secret', flow.cookie, [flow.state]) === null && readFlow('secret', flow.cookie, '') === null);
check('missing cookie is refused', readFlow('secret', undefined, flow.state) === null);
check('a cookie made with another secret is refused', readFlow('other', flow.cookie, flow.state) === null);
check('a session token is not a flow', readFlow('secret', jwt.sign({ id: 'u1', state: flow.state }, 'secret'), flow.state) === null);
let asSession = null; try { asSession = jwt.verify(flow.cookie, 'secret'); } catch { /* expected */ }
check('a flow cookie is not a session token', asSession === null);
check('two starts never share a state', flow.state !== createFlow('secret', {}).state && flow.state.length >= 43);
{
  const realNow = Date.now; Date.now = () => realNow() + 11 * 60 * 1000;
  check('a flow older than ten minutes is refused', readFlow('secret', flow.cookie, flow.state) === null);
  Date.now = realNow;
}

console.log('--- a good answer ---');
let r = await run();
check('returns only ID, name, lowercased email, whether confirmed, and photo', JSON.stringify(r) === JSON.stringify({ sub: 'li-1', name: 'Maya Rao', email: 'maya@example.test', emailVerified: true, picture: 'https://media.licdn.com/p.jpg' }), r);
const body = calls[0].opts.body;
check('the secret goes in the request body, never in an address', body.get('client_secret') === CLIENT.clientSecret && !calls.some(c => c.url.includes(CLIENT.clientSecret)));
r = await run({ idToken: idToken({ iss: 'https://www.linkedin.com/oauth' }) });
check('the issuer named in LinkedIn’s discovery document is accepted', r?.sub === 'li-1', r);
r = await run({ info: { sub: 'li-1', given_name: 'Maya', family_name: 'Rao' } });
check('no email from LinkedIn: null and unconfirmed; name from its parts', r.email === null && r.emailVerified === false && r.name === 'Maya Rao', r);
for (const v of [undefined, false, 'false', 1, null]) {
  r = await run({ info: { sub: 'li-1', email: 'a@b.test', email_verified: v } });
  check(`email_verified ${JSON.stringify(v)} counts as unconfirmed`, r.emailVerified === false, r);
}
r = await run({ info: { sub: 'li-1', picture: 'javascript:alert(1)' } });
check('a photo that is not an https address is dropped', r.picture === null, r);

console.log('--- answers that must be refused ---');
const refused = async (label, w) => { const x = await run(w); check(label, x === null, x); };
await refused('LinkedIn refuses the code', { tokenStatus: 400, token: { error: 'invalid_request', error_description: 'code used' } });
await refused('no ID token', { token: { access_token: 'at' } });
await refused('garbage ID token', { idToken: 'not-a-token' });
await refused('signed with an unpublished key', { idToken: idToken({}, { key: other.privateKey }) });
await refused('unknown key id', { idToken: idToken({}, { kid: 'k2' }) });
await refused('another app’s token', { idToken: idToken({ aud: 'someone-else' }) });
await refused('another issuer', { idToken: idToken({ iss: 'https://evil.test' }) });
await refused('an issuer that only starts like LinkedIn', { idToken: idToken({ iss: 'https://www.linkedin.com/oauth/x' }) });
await refused('LinkedIn with no https', { idToken: idToken({ iss: 'http://www.linkedin.com/oauth' }) });
await refused('expired', { idToken: idToken({ iat: now - 7200, exp: now - 3600 }) });
await refused('HS256 (algorithm confusion)', { idToken: idToken({}, { key: 'shared', alg: 'HS256' }) });
await refused('details about a different person than the token', { info: { sub: 'li-2', email: 'x@y.test', email_verified: true } });

console.log('--- outages are errors, not refusals ---');
r = await run({ tokenStatus: 503 }); check('LinkedIn sign-in down', !!r?.threw, r);
r = await run({ infoStatus: 500 }); check('LinkedIn details down', !!r?.threw, r);

check('no code, secret or token is logged', logged.length > 0 && !logged.some(l => /one-time-code|test-client-secret|code used|eyJ/.test(l)), logged);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail);
