// Display-only mirror of server.js calcProfileScore / isProfileComplete, so
// the UI can show a live "profile strength" meter and say exactly what's left
// before Connect works. The server stays the source of truth: profileGuard
// re-checks on every Connect/Swipe, and any 403 PROFILE_INCOMPLETE still
// opens the finish sheet. Keep the weights in step with server.js.

export const CONNECT_THRESHOLD = 70;

export type StrengthInput = {
  photos?: string[] | null;
  interests?: string[] | null;
  intent?: string | null;
  bio?: string | null;
  name?: string | null;
  location?: string | null;
};

export type StrengthStep = {
  key: 'photo' | 'interests' | 'location' | 'bio' | 'photos4';
  label: string;
  hint: string;
  gain: number; // points still available from this step
};

export function profileScore(u: StrengthInput): number {
  const photos = u.photos?.length ?? 0;
  const interests = u.interests?.length ?? 0;
  let s = 0;
  if (photos >= 4) s += 30; else if (photos >= 1) s += 10;
  if (interests >= 3) s += 20; else if (interests >= 1) s += 8;
  if (u.intent && u.intent.length > 0) s += 20;
  if (u.bio && u.bio.length >= 10) s += 10;
  if (u.name && u.name.length >= 2) s += 10;
  if (u.location && u.location.length > 0) s += 10;
  return Math.min(s, 100);
}

export function canConnect(u: StrengthInput): boolean {
  return profileScore(u) >= CONNECT_THRESHOLD && (u.photos?.length ?? 0) >= 1;
}

// What's still missing, cheapest-to-do first (taps before typing), each with
// the points it adds. Only steps that actually move the score are listed.
export function missingSteps(u: StrengthInput): StrengthStep[] {
  const photos = u.photos?.length ?? 0;
  const interests = u.interests?.length ?? 0;
  const out: StrengthStep[] = [];
  if (photos < 1) out.push({ key: 'photo', label: 'Add a photo', hint: 'So people know who they are meeting', gain: 10 });
  if (interests < 3) out.push({ key: 'interests', label: interests === 0 ? 'Pick 3 interests' : `Pick ${3 - interests} more interest${3 - interests === 1 ? '' : 's'}`, hint: 'Powers who we show you', gain: 20 - (interests >= 1 ? 8 : 0) });
  if (!(u.location && u.location.length > 0)) out.push({ key: 'location', label: 'Add your city', hint: 'Find people near you', gain: 10 });
  if (!(u.bio && u.bio.length >= 10)) out.push({ key: 'bio', label: 'Write a one-line bio', hint: 'What you do, in a sentence', gain: 10 });
  if (photos >= 1 && photos < 4) out.push({ key: 'photos4', label: 'Add more photos', hint: 'Up to 4 for the full boost', gain: 20 });
  return out;
}

// The fewest missing steps that get this profile over the connect bar, in
// the order missingSteps() suggests them. Empty when it can already connect.
export function stepsToConnect(u: StrengthInput): StrengthStep[] {
  if (canConnect(u)) return [];
  let need = CONNECT_THRESHOLD - profileScore(u);
  const out: StrengthStep[] = [];
  for (const s of missingSteps(u)) {
    if (s.key === 'photo') { out.push(s); continue; } // required regardless of points
    if (need <= 0 || s.key === 'photos4') continue;
    out.push(s);
    need -= s.gain;
  }
  return out;
}

// "pick 2 more interests and add your city" (lower-case, for mid-sentence use).
export function describeSteps(steps: StrengthStep[]): string {
  const parts = steps.map(s => s.label.charAt(0).toLowerCase() + s.label.slice(1));
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
