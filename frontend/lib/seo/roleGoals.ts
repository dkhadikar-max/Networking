import type { Goal } from '@/components/public/Pairing';

// Which hero example fits a role page. Other roles get the co-founder pair.
export const ROLE_GOALS: Record<string, Goal | undefined> = {
  investor: 'Investment',
  mentor: 'Mentorship',
  freelancer: 'Clients',
  'growth-marketer': 'Clients',
  designer: 'Hiring',
};
