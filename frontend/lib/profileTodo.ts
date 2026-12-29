import type { User } from '@/lib/types';

// What a member hasn't told us yet, for the "finish your profile" reminders. Seeking, working and help are what a
// match insight is written from (server: why-now.js), so without them people only see "you're both here to network".
export type TodoKey = 'work' | 'seeking' | 'working' | 'help' | 'interests' | 'city' | 'bio';

export function missingAnswers(u: User): TodoKey[] {
  const blank = (v?: string | null) => !v?.trim();
  const out: TodoKey[] = [];
  if (blank(u.profession) && blank(u.headline)) out.push('work'); // a headline already says what they do
  if (blank(u.currently_exploring)) out.push('seeking');
  if (blank(u.working_on)) out.push('working');
  if (u.why_now_enabled && !u.can_help) out.push('help');
  if ((u.interests?.length ?? 0) < 3) out.push('interests');
  if (blank(u.location)) out.push('city');
  if ((u.bio?.trim().length ?? 0) < 10) out.push('bio');
  return out;
}

// The biggest thing still open in the trust score: connecting an account. Null once done or not on offer.
export const connectStep = (u: User) => u.trust_steps?.find(s => s.key === 'connected' && !s.done) ?? null;

export const thingsLeft = (u: User) => missingAnswers(u).length + (connectStep(u) ? 1 : 0);
