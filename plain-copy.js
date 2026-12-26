// Site wording without long dashes (the owner's call, 2026-12-26: they make copy read as AI-written). undash() picks the punctuation the sentence needs; undashHtml() applies
// it to a page's text, leaving comments, styles and scripts (other than JSON-LD) alone.
const BRAND = 'Build Your Network(?: \\(BYN\\))?|BYN(?: Premium)?';
// What follows the dash is a sentence of its own.
const CLAUSE = /^(?:you|it|it['’]s|we|they|there|everything else|fewer|one warm|this|that['’]s|these|both|every(?:one|body)?|each|all of|if|when|messaging|matching|just|see|set|add|sign|join|get|find|visit|email|try|check|wait|slow|use|enter|please|contact|verify|start|open|browse|connect|discover|don['’]t|BYN|Build Your Network|LinkedIn|Meetup|Google|GitHub|Razorpay|the (?:platform|app|product|region|city|right|best|goal|people|same)|work on|(?:the|your|its|some|most|many|not all) (?:[\w-]+ ){1,3}(?:is|are|has|have|already|surfaces|works|knows|depend))\b(?! (?:of|by)\b)/i;
const TAIL = /^(?:not|no|so|with|without|including|whether|based|matched|filtered|from|and|but|or|because|which|where|while|unlike|ideal|perfect|even|especially|particularly|only|then|for|in|on|at|by|to|within|across|free|than|making|creating|giving|finding|driven|powered|home|anchored|backed|built|designed|as|rather|regardless|instead|before|after|until|unless|since|right|directly|plus|connected)\b/i;
// Capitalised Like a Title, apart from the small words.
const HEADING = /^(?:[A-Z₹0-9][^\s]*|&(?:amp;)?|with|and|or|by|in|of|for|to|the|a|from|your)(?:\s+(?:[A-Z₹0-9][^\s]*|&(?:amp;)?|\||with|and|or|by|in|of|for|to|the|a|from|your))+$/;
const cap = s => s.replace(/^((?:<[^>]+>|\s)*)([a-z])/, (_, a, b) => a + b.toUpperCase());

function sentence(s) {
  let parts = s.split(/\s*[—–]\s*/);
  if (parts.length === 1) return s;
  // "a — b — c": an aside. Brackets when it has commas of its own, otherwise commas.
  while (parts.length > 2) {
    const [a, b, c] = parts;
    const joined = !/[.!?]\s|[()]/.test(b) && ((/,/.test(b) && !/^which\b/i.test(b)) || (CLAUSE.test(b) && !TAIL.test(b))) ? `${a} (${b})${/^[,.;:)]/.test(c) ? '' : /^(?:not|each|but)\b/.test(c) ? ', ' : ' '}${c}` : `${a}, ${b}${/^[,.;:)]/.test(c) ? '' : ', '}${c}`;
    parts = [joined, ...parts.slice(3)];
  }
  if (parts.length === 1) return parts[0];
  const [a, b] = parts;
  if (!a.trim() || !b.trim()) return `${a}, ${b}`;
  if (!a.replace(/\W/g, '') && /^covers\b/.test(b)) return `${a}. It ${b}`;
  if (/[?!]$/.test(a)) return `${a} ${b}`;
  if (/^Free\W*$/.test(b)) return `${a} ${b}`;
  if (/\(\d\)[^;(]*$/.test(a)) return `${a}: ${b}`; // "(1) matching — see only people who..."
  if (/^\s*\([^)]*\)$/.test(a)) return `${a}: ${b}`; // "Railway (hosting) — runs the server"
  if (/^\W*whether\b/i.test(a)) return `${a}, ${b}`;
  if (/^unlike\b.*,/i.test(b)) return `${a}. ${cap(b)}`;
  if (a.length < 60 && /^[A-Z][a-z-]*\s+[a-z]/.test(b) && !new RegExp(`^(?:${BRAND})\\b`).test(b)) return `${a}: ${b}`; // "Domain fit — Has your co-founder..."
  if (/^(?:and|or) /.test(b)) return `${a}, ${b}`;
  if (HEADING.test(b.trim()) && a.length + b.length < 90 && !/[.!?]\W*$/.test(b.trim()) && !new RegExp(`^(?:${BRAND})\\b`).test(b)) return `${a}: ${b}`;
  if (/\?\W*$/.test(b) && /^(?:what|where|how|who|which)\b/i.test(b)) return `${a}. ${cap(b)}`;
  if (/^(?:what|why|how)\b/i.test(b)) return `${a}: ${b}`;
  if (/^no (?!matter|longer)/i.test(b)) return `${a}. ${cap(b)}`;
  if (/^\W*(?:yes|no)$/i.test(a)) return `${a}. ${cap(b)}`;
  if (new RegExp(`^(?:${BRAND})\\b`).test(b) && b.length < 40) return `${a}${/[.!]\W*$/.test(b) ? ':' : ' |'} ${b}`;
  if (new RegExp(`^\\s*(?:${BRAND})$`).test(a)) return `${a}: ${b}`;
  if (/^(?:FAQ|how it works|frequently)/i.test(b)) return `${a}: ${b}`;
  if (/:/.test(a) === false && !TAIL.test(b) && !CLAUSE.test(b) && (b.match(/,/g) || []).length >= 2) return `${a}: ${b}`;
  if (/^[A-Z]/.test(b) && !/[.!?]$/.test(b.trim()) && !CLAUSE.test(b)) return `${a}: ${b}`; // a heading
  if (CLAUSE.test(b)) return a.lastIndexOf('(') > a.lastIndexOf(')') || /^\W*(?:if|when|whether)\b[^,]*$/i.test(a) ? `${a}, ${b}` : `${a}. ${cap(b)}`;
  return `${a}, ${b}`;
}

export function undash(text) {
  let s = String(text).replace(/&mdash;|&#8212;|\\u2014/g, '—').replace(/&ndash;|&#8211;|\\u2013/g, '–');
  if (!/[—–]/.test(s)) return String(text);
  s = s.replace(/(\d[\d.,]*\+?(?:%|\s?(?:L|Cr|K|M|lakh|crore|km)\b)?)(?:\s*–\s*|—)(?=[₹$€£]?\d)/g, '$1 to ').replace(/\b(Mon|Tue|Wed|Thu|Fri|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[–—](?=[A-Z])/g, '$1 to ');
  // One sentence at a time, so an aside is never paired with a dash in the next sentence.
  return s.split(/((?<=[.!?]["'”’)]?)\s+(?=[A-Z<"'“‘₹\d])|(?<=;)(?<!&#?\w+;)\s+)/).map((x, i) => (i % 2 ? x : sentence(x))).join('');
}

const BLOCK = /(<!--[\s\S]*?-->|<style[\s\S]*?<\/style>|<script(?![^>]*ld\+json)[\s\S]*?<\/script>|<\/?(?:p|h[1-6]|li|ul|ol|div|section|td|th|tr|table|title|a|button|span|label|summary|details|header|footer|nav|main|br|option|figcaption|blockquote|dt|dd|body|head|script|svg)\b[^>]*>)/gi;
export function undashHtml(html) {
  return String(html).split(BLOCK).map((x, i) => {
    if (i % 2 === 0) {
      if (!/^\s*[[{]/.test(x)) return undash(x);
      // JSON-LD: one quoted value at a time.
      return x.split(/("(?:[^"\\\n]|\\.)*")/).map(q => (/^".*"$/.test(q) ? `"${undash(q.slice(1, -1))}"` : undash(q))).join('');
    }
    if (/^<(?:!--|style|script)/i.test(x)) return x;
    return x.replace(/((?:content|alt|title|placeholder|aria-label)=")([^"]*)"/gi, (_, a, b) => `${a}${undash(b)}"`);
  }).join('');
}
