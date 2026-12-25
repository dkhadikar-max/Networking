// Which addresses count as a work email. Pure functions, used by server.js "CONNECTED ACCOUNTS".

// Mail services anyone can join. Brand names match under any country ending (yahoo.co.uk, hotmail.fr).
// This can never be complete: an unlisted service would be accepted, so add new ones here as they turn up.
const BRANDS = new Set(['yahoo', 'ymail', 'rocketmail', 'hotmail', 'outlook', 'live', 'msn', 'gmx', 'aol', 'yandex', 'zohomail', 'protonmail', 'tutanota', 'mailinator', 'yopmail', 'guerrillamail', 'sharklasers', 'rediffmail']);
const DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'pm.me', 'tuta.com', 'tuta.io', 'tutamail.com', 'keemail.me',
  'mail.com', 'email.com', 'usa.com', 'myself.com', 'consultant.com', 'engineer.com', 'mail.ru', 'bk.ru', 'inbox.ru', 'list.ru', 'internet.ru', 'ya.ru', 'rambler.ru',
  'ukr.net', 'i.ua', 'qq.com', 'foxmail.com', '163.com', '126.com', 'yeah.net', 'sina.com', 'sina.cn', 'sohu.com', 'aliyun.com', 'naver.com', 'hanmail.net', 'daum.net', 'nate.com',
  'web.de', 't-online.de', 'freenet.de', 'posteo.de', 'posteo.net', 'mailbox.org', 'orange.fr', 'wanadoo.fr', 'free.fr', 'laposte.net', 'sfr.fr',
  'libero.it', 'virgilio.it', 'tiscali.it', 'alice.it', 'wp.pl', 'o2.pl', 'onet.pl', 'interia.pl', 'op.pl', 'seznam.cz', 'email.cz', 'centrum.cz',
  'btinternet.com', 'virginmedia.com', 'sky.com', 'ntlworld.com', 'blueyonder.co.uk', 'talktalk.net', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'bellsouth.net', 'cox.net', 'charter.net', 'earthlink.net',
  'shaw.ca', 'rogers.com', 'sympatico.ca', 'bigpond.com', 'optusnet.com.au', 'xtra.co.nz', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'telenet.be', 'skynet.be', 'ziggo.nl', 'kpnmail.nl', 'planet.nl', 'bluewin.ch',
  'fastmail.com', 'fastmail.fm', 'hey.com', 'duck.com', 'hushmail.com', 'runbox.com', 'disroot.org', 'riseup.net', 'zoho.com', 'zoho.in', 'inbox.com', 'inbox.lv', 'indiatimes.com', 'in.com', 'sify.com',
  // Forwarding and throw-away addresses.
  'privaterelay.appleid.com', 'users.noreply.github.com', 'mozmail.com', 'relay.firefox.com', 'simplelogin.com', 'simplelogin.co', 'slmail.me', 'aleeas.com', 'anonaddy.com', 'anonaddy.me', 'addy.io',
  '10minutemail.com', 'temp-mail.org', 'tempmail.com', 'tempmail.dev', 'tempmailo.com', 'temp-mail.io', 'guerrillamail.info', 'grr.la', 'trashmail.com', 'trash-mail.com', 'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc', 'mailnesia.com', 'mintemail.com',
  'throwawaymail.com', 'fakeinbox.com', 'moakt.com', 'emailondeck.com', 'mohmal.com', 'spamgourmet.com', 'mailcatch.com', 'inboxkitten.com', 'mail.tm', '1secmail.com', 'burnermail.io', '33mail.com', 'discard.email', 'tmpmail.org',
]);

const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])$/;

// { email, key, domain } or null when it isn't an address. `key` is what makes an address unique: the part
// after a "+" is dropped, so ada+1@acme.com and ada@acme.com count as the same person.
export function parseWorkEmail(raw) {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  const domain = email.length <= 254 ? ADDRESS.exec(email)?.[1] : null;
  if (!domain) return null;
  const local = email.slice(0, email.lastIndexOf('@'));
  return { email, domain, key: `${local.split('+')[0] || local}@${domain}` };
}

export function isPersonalDomain(domain) {
  const labels = domain.split('.');
  // The domain itself or anything under it.
  for (let i = 0; i < labels.length - 1; i++) if (DOMAINS.has(labels.slice(i).join('.'))) return true;
  // brand.com, brand.fr, brand.co.uk, brand.com.br; not brand.acme.com, which is somebody's own domain.
  const rest = labels.slice(1);
  return BRANDS.has(labels[0]) && (rest.length === 1 || (rest.length === 2 && /^(co|com|net|org)$/.test(rest[0]) && rest[1].length === 2));
}
