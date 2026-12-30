// The same choices, wording and rules as the website (frontend/components/onboarding, lib/intent.ts, lib/workLine.ts,
// lib/profileStrength.ts). __tests__/launch.test.js compares the ones the server or website also holds.
export const GOALS = [
  ['Find Co-founder', 'a co-founder who can build mobile apps'], ['Build Startup Connections', 'founders a year ahead of me'],
  ['Find Clients', 'restaurants that need a new website'], ['Hiring', 'a designer for a health app'],
  ['Find Opportunities', 'startups that need a video editor'], ['Investment Opportunities', 'investors who back food brands'],
  ['Mentorship', 'someone who has grown a small shop'], ['Learn from People', 'people who have sold a company'],
  ['Networking', 'people who run small online shops'], ['Community', 'people building in my city'],
];
export const MAX_GOALS = 3;
export const INTERESTS = ['Startups', 'SaaS', 'AI / ML', 'VC / Investing', 'Product Management', 'Engineering', 'Design', 'Marketing', 'Sales', 'E-commerce', 'Creator Economy', 'Finance', 'B2B', 'Freelancing', 'Leadership', 'Community Building', 'Climate Tech', 'EdTech', 'HealthTech', 'Web3 / Crypto'];
export const FILTER_GOALS = ['Hiring', 'Freelance', 'Co-founder', 'Mentorship', 'Investing', 'Networking'];
export const GENDERS = [['woman', 'Woman'], ['man', 'Man'], ['nonbinary', 'Non-binary'], ['undisclosed', 'Prefer not to say']];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const INTENT_WORDS = {
  'explore-network': 'Growing their network', 'exchange-ideas': 'Exchanging ideas', 'learn-mentorship': 'Learning or mentoring', 'build-relationships': 'Building relationships',
  collaborate: 'Someone to build with', 'find-cofounder': 'A co-founder', 'find-mentor': 'A mentor', hire: 'Someone to hire', 'find-investors': 'Investors',
};
export const intentWords = intent => (intent ? INTENT_WORDS[intent] ?? intent : '');

// "Founder at Tallyroute", in the person's own words. A company they don't show is left out of their own view too.
export function workLine(u) {
  const role = u?.profession?.trim(), company = u?.company_public === false ? '' : u?.company_name?.trim();
  if (role && company) return `${role} at ${company}`;
  return role || company || u?.headline?.trim() || '';
}

export const CONNECT_SCORE = 70;
export function profileScore(u = {}) {
  const photos = u.photos?.length ?? 0, interests = u.interests?.length ?? 0;
  return (photos >= 4 ? 30 : photos ? 10 : 0) + (interests >= 3 ? 20 : interests ? 8 : 0) + (u.intent ? 20 : 0) + ((u.bio?.length ?? 0) >= 10 ? 10 : 0) + ((u.name?.length ?? 0) >= 2 ? 10 : 0) + (u.location ? 10 : 0);
}
export const canConnect = u => profileScore(u) >= CONNECT_SCORE && (u?.photos?.length ?? 0) > 0;

// YYYY-MM-DD for a real date, else null (31 February isn't one).
export function birthDate(day, month, year) {
  if (!/^\d{1,2}$/.test(day) || !month || !/^\d{4}$/.test(year)) return null;
  const iso = `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`, d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

export const firstName = name => (name || '').trim().split(/\s+/)[0] || 'them';
export function when(iso, now = new Date()) {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((day(now) - day(d)) / 864e5);
  if (days === 0) return clock(iso);
  if (days === 1) return 'Yesterday';
  return days < 7 ? d.toLocaleDateString([], { weekday: 'short' }) : `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}
export function clock(iso) { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
