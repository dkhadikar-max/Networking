// What to answer next, from what they just said. The same rules as frontend/lib/replySuggestions.ts.
const BORING_WORDS = new Set([
  'thing', 'things', 'stuff', 'really', 'people', 'about', 'because',
  'would', 'could', 'should', 'there', 'their', 'which', 'where', 'when',
  'week', 'weeks', 'time', 'lately', 'right', 'sorry', 'thanks', 'thank',
  'hello', 'hope', 'good', 'great', 'nice', 'cool', 'yeah', 'okay', 'much',
  'that', 'this', 'with', 'have', 'your', 'from', 'just', 'been', 'were',
  'what', 'here', 'some', 'more', 'than', 'then', 'them', 'they', 'will',
  'very', 'also', 'into', 'over', 'when', 'been',
  'match', 'matches', 'matched', 'looking',
]);

const URL_RE = /https?:\/\/[^\s]+/i;
const LINK_KEYWORD_RE = /\b(repo|repository|github|deck|doc|docs|demo|site|prototype|link)\b/i;
function truncField(s, max) {
  const t = (s || '').trim();
  if (t.length <= max) return t;
  let sliced = t.slice(0, max);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace > max * 0.6) sliced = sliced.slice(0, lastSpace);
  return sliced.replace(/[\s,.;:!?\u2014\u2013-]+$/, '') + '…';
}

function normalizeStr(s) {
  return typeof s === 'string' ? s.trim().toLowerCase() : '';
}

function tokenize(text) {
  return text.toLowerCase().split(/\W+/).filter(w => w.length > 3 && !BORING_WORDS.has(w));
}
function findVocabularyMatch(message, values) {
  const lower = message.toLowerCase();
  for (const v of values) {
    const nv = normalizeStr(v);
    if (nv && nv.length > 2 && lower.includes(nv)) return v.trim();
  }
  return null;
}
function findTokenOverlap(message, prose) {
  if (!prose) return null;
  const messageTokens = new Set(tokenize(message));
  for (const t of tokenize(prose)) {
    if (messageTokens.has(t)) return t;
  }
  return null;
}
function pickShape(seed, shapes) {
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return shapes[sum % shapes.length];
}

const TOPIC_QUESTION_SHAPES = [
  topic => `What's been the hardest part about ${topic}?`,
  topic => `How did you land on ${topic}?`,
  topic => `What's next for ${topic}?`,
];
function extractTopic(message) {
  const tokens = tokenize(message);
  return tokens.length ? tokens[tokens.length - 1] : null;
}
function buildContextualChip(message, me, other) {
  const trimmed = message.trim();
  if (!trimmed) return null;
  const myVocab = [...(me.skills || []), ...(me.interests || [])];
  const mineMatch = findVocabularyMatch(trimmed, myVocab);
  if (mineMatch) {
    const term = truncField(mineMatch, 40);
    return { label: 'Shared ground', text: `I've been exploring ${term} too. What are you building around it?` };
  }
  if (URL_RE.test(trimmed)) {
    const kw = trimmed.match(LINK_KEYWORD_RE);
    const what = kw ? kw[1].toLowerCase() : 'this';
    return { label: 'Their link', text: `Want to walk me through the ${what}?` };
  }
  const isQuestion = trimmed.endsWith('?');
  const messageTopic = extractTopic(trimmed);
  const theirsOverlap = !messageTopic
    ? findTokenOverlap(trimmed, other.working_on) || findTokenOverlap(trimmed, other.currently_exploring)
    : null;
  const topic = messageTopic || (theirsOverlap ? truncField(theirsOverlap, 40) : null);
  if (isQuestion) {
    return topic
      ? { label: 'Answer it', text: `Happy to dig into ${topic}. Where should I start?` }
      : { label: 'Answer it', text: 'Good question. Let me think about the best way to answer that.' };
  }
  if (topic) {
    const shape = pickShape(trimmed, TOPIC_QUESTION_SHAPES);
    const label = theirsOverlap ? 'Their focus' : 'Keep going';
    return { label, text: shape(topic) };
  }
  if (trimmed.length < 20) {
    return { label: 'Say hi back', text: "Good to hear from you. What have you been up to?" };
  }

  return null;
}
export function getReplySuggestions(
  messages,
  me,
  other,
  personalizedFallback,
  genericFallback,
) {
  const chips = [];
  const sentTexts = new Set(messages.map(m => normalizeStr(m.text)));
  const alreadyHas = text => sentTexts.has(normalizeStr(text)) || chips.some(c => c.text === text);
  const recent = messages.slice(-8);
  let lastTheirs;
  for (let i = recent.length - 1; i >= 0; i--) {
    if (recent[i].from === other.id) { lastTheirs = recent[i]; break; }
  }

  if (lastTheirs) {
    const chip = buildContextualChip(lastTheirs.text, me, other);
    if (chip && !alreadyHas(chip.text)) chips.push(chip);
  }

  for (const c of personalizedFallback) {
    if (chips.length >= 4) break;
    if (!alreadyHas(c.text)) chips.push(c);
  }

  for (const c of genericFallback) {
    if (chips.length >= 4) break;
    if (!alreadyHas(c.text)) chips.push(c);
  }

  return chips.slice(0, 4);
}
