import { RetentionSignal, SignalType } from './signals';

export interface Recommendation {
  id: string;
  type: SignalType;
  title: string;
  description: string;
  cta: string;
  priority: 'high' | 'medium' | 'low';
  href?: string;
}

const TEMPLATES: Record<SignalType, Omit<Recommendation, 'id' | 'type' | 'priority'>> = {
  add_photo: {
    title: 'Add a profile photo',
    description: 'You need a photo to start discovering people.',
    cta: 'Add Photo',
    href: '/profile',
  },
  pending_likes: {
    title: 'People want to connect with you',
    description: 'Some people reviewed your profile and want to connect. Check their intent and connect back.',
    cta: 'See Who',
    href: '/likes',
  },
  complete_profile: {
    title: 'Finish your profile',
    description: 'Set your networking goal and finish your profile to start discovering people.',
    cta: 'Complete Profile',
    href: '/onboarding',
  },
  missing_bio: {
    title: 'Say what you are building',
    description: 'Add a short bio about your project or the skills you work with.',
    cta: 'Update Bio',
    href: '/profile',
  },
  add_interests: {
    title: 'Add at least 3 interests or skills',
    description: 'Specific tags, such as AI/ML or React, help BYN find people who fit what you want.',
    cta: 'Add Tags',
    href: '/profile',
  },
  stale_connection: {
    title: 'You have a quiet connection',
    description: 'A connection hasn’t heard from you this week. Send a quick message to pick the conversation back up.',
    cta: 'Send Message',
    href: '/chat',
  },
  no_connections: {
    title: 'Find your first connection',
    description: 'Browse people who match what you are looking for.',
    cta: 'Start Discovering',
    href: '/discover',
  },
  resume_discovery: {
    title: 'New profiles to look at',
    description: 'New people have joined since your last visit. Pick up discovery where you left off.',
    cta: 'Explore',
    href: '/discover',
  },
};

export function buildRecommendations(signals: RetentionSignal[]): Recommendation[] {
  const seen = new Set<SignalType>();
  const recs: Recommendation[] = [];

  for (const signal of signals) {
    if (signal.type === 'stale_connection') {
      const meta = signal.metadata as { connId: string; name: string; daysSince: number } | undefined;
      if (!meta) continue;
      recs.push({
        id: `stale-${meta.connId}`,
        type: signal.type,
        priority: signal.priority,
        title: `Reconnect with ${meta.name}`,
        description: `You haven't spoken in ${meta.daysSince} days. Send a quick note to pick things back up.`,
        cta: 'Send Quick Note',
        href: `/chat/${meta.connId}`,
      });
      continue;
    }

    if (signal.type === 'pending_likes') {
      const meta = signal.metadata as { count: number } | undefined;
      const tmpl = TEMPLATES[signal.type];
      const count = meta?.count ?? 1;
      recs.push({
        id: signal.type,
        type: signal.type,
        priority: signal.priority,
        ...tmpl,
        title: `${count} ${count === 1 ? 'person wants' : 'people want'} to connect with you`,
      });
      seen.add(signal.type);
      continue;
    }

    if (!seen.has(signal.type)) {
      seen.add(signal.type);
      recs.push({ id: signal.type, type: signal.type, priority: signal.priority, ...TEMPLATES[signal.type] });
    }
  }

  const order = { high: 0, medium: 1, low: 2 };
  return recs.sort((a, b) => order[a.priority] - order[b.priority]);
}
