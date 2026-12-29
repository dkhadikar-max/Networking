// ── TRUST SCORE, 0 to 100 ──
// How much there is to go on that this is a real person: what they have shown they control, what people they
// met say, and a filled-in profile. The score and the list a member sees both come from trustParts(), so the
// list can never promise points the score doesn't give.
//
//   proof     email confirmed 10; LinkedIn, GitHub or a work email connected 30, a second one 10 more;
//             good reviews from three members 10; checked by the BYN team 30
//   profile   a photo 10; goal, bio, interests and location 5 each
//
// A complete profile adds up to 30 and a typed-in link adds nothing: anyone can type anything. "Trusted"
// (70 on the website) needs real proof as well. Reports never change it.
//
// proof = { providers: ['linkedin', ...], ratings: [5, 4, ...] }: rows that live outside the users table.
export const TRUST_MAX = 100;
const text = v => (typeof v === 'string' ? v.trim() : '');

// `connectable` lists what can be connected right now, by name, so nobody is told to do something switched off.
export function trustParts(u, proof = {}, connectable = []) {
  const providers = new Set(proof.providers || []), ratings = proof.ratings || [];
  const average = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0;
  const anyOf = connectable.length > 1 ? `${connectable.slice(0, -1).join(', ')} or ${connectable.at(-1)}` : connectable[0];
  const parts = [
    { key: 'email',     points: 10, done: u?.email_verified === true, label: 'Confirm your email' },
    { key: 'connected', points: 30, done: providers.size >= 1, label: `Connect ${anyOf || 'an account'}`, open: connectable.length > 0 },
    { key: 'second',    points: 10, done: providers.size >= 2, label: 'Connect a second account', open: connectable.length > 1 },
    // Nothing on the website asks for these two yet, so they are listed only once earned.
    { key: 'checked',   points: 30, done: u?.verification?.status === 'verified', label: 'Checked by the BYN team', open: false },
    { key: 'reviews',   points: 10, done: ratings.length >= 3 && average >= 4, label: 'Good reviews from members', open: false },
    { key: 'photo',     points: 10, done: (u?.photos || []).length >= 1, label: 'Add a photo' },
    { key: 'goal',      points: 5,  done: !!text(u?.intent), label: 'Choose your goal' },
    { key: 'bio',       points: 5,  done: text(u?.bio).length >= 10, label: 'Write a short bio' },
    { key: 'interests', points: 5,  done: (u?.interests || []).length >= 1, label: 'Add an interest' },
    { key: 'location',  points: 5,  done: !!text(u?.location), label: 'Add your location' },
  ];
  return parts;
}

export function calcTrust(u, proof) {
  return Math.min(trustParts(u, proof).reduce((sum, p) => sum + (p.done ? p.points : 0), 0), TRUST_MAX);
}

export function trustSteps(u, proof, connectable) {
  return trustParts(u, proof, connectable).filter(p => p.done || p.open !== false)
    .map(({ key, label, points, done }) => ({ key, label, points, done }));
}

// Whether they have put anything on their profile at all: what browsing people asks for, whatever the score.
const PROFILE_PARTS = ['photo', 'goal', 'bio', 'interests', 'location'];
export function hasStartedProfile(u) {
  return trustParts(u).some(p => p.done && PROFILE_PARTS.includes(p.key));
}
