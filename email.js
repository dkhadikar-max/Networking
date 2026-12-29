// Sending email through Brevo, over HTTPS because Railway blocks SMTP on its smaller plans.
// No database and no Express.
//
// `brevoClient` has the same shape as the Resend client: emails.send({ from, to, subject, html }) resolves to
// { data, error } for any answer from the service, and throws only when it can't be reached.
import dns from 'node:dns';

const SEND_URL   = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

// 'Build Your Network <noreply@example.com>' or a bare address.
const sender = from => {
  const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(from);
  return m ? { ...(m[1] ? { name: m[1] } : {}), email: m[2].trim() } : { email: String(from).trim() };
};

// Only a certain "no such domain" counts; a lookup that merely failed is no reason to refuse someone.
const noSuchDomain = async address => {
  try { await dns.promises.resolveMx(String(address).split('@').pop()); return false; }
  catch (e) { return e.code === 'ENOTFOUND'; }
};

export function brevoClient(apiKey) {
  return { emails: { async send({ from, to, subject, html }) {
    // A mistyped domain can only bounce, which uses up the daily limit and hurts how our mail is rated.
    if (await noSuchDomain([].concat(to)[0])) return { data: null, error: { name: 'invalid_recipient', statusCode: 422, message: 'no such domain' } };
    const r = await fetch(SEND_URL, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: sender(from), to: [].concat(to).map(email => ({ email })), subject, htmlContent: html }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await r.json().catch(() => null);
    if (r.ok) return { data: { id: body?.messageId ?? null }, error: null };
    const message = String(body?.message || `status ${r.status}`).slice(0, 300);
    // Said about the recipient, not about us: named the way the server's own check for that expects.
    const badAddress = r.status === 400 && body?.code === 'invalid_parameter' && /\bin to\b/i.test(message);
    return { data: null, error: { name: badAddress ? 'invalid_recipient' : String(body?.code || 'send_failed'), statusCode: r.status, message } };
  } } };
}

// The name in "Hi ...,". Anyone can type any name next to someone else's address, so it must not be able to carry
// a link or markup to that person.
export function greetingName(raw) {
  const name = String(raw ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  if (!name || name.length > 60 || /[<>@/\\]|www\.|\.[a-z]{2,}/i.test(name)) return 'there';
  return name.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}
