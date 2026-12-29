import type { User } from '@/lib/types';

type Work = Pick<User, 'profession' | 'company_name' | 'company_public' | 'headline'>;

// "Founder at Tallyroute": what someone does, in their own words, not checked by BYN. On the member's own row a
// company they don't show is left out, so they see what others see (the server never sends it to anyone else).
export function workLine(u: { [K in keyof Work]?: Work[K] | null }): string | null {
  const role = u.profession?.trim();
  const company = u.company_public === false ? '' : u.company_name?.trim();
  if (role && company) return `${role} at ${company}`;
  return role || company || u.headline?.trim() || null;
}
