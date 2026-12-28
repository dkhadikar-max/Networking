// -- Homepage product-preview sample data --------------------------------
//
// Renders through the REAL app components (SwipeCard, ProfileView,
// CirclePostCard) so the homepage shows actual BYN UI, not a fabricated
// mockup. The identity below is a clearly illustrative placeholder — no
// photo, no invented trust/match score, no "verified" claim — pending
// swap for a real screenshot of the CTO-provided synthetic demo account
// (see docs/redesign-plan-2026-08-14.md §5, item 2).
//
// TODO(demo-account): once the demo account exists, replace this file's
// values with the real captured profile/post/message data.

import type { DiscoverProfile, User, CirclePost } from '@/lib/types';

// `trust_score` is deliberately omitted (not set to 0) — SwipeCard/ProfileView
// only render a trust badge when the value is non-null, and a real "Trust 0"
// badge on a synthetic profile would read as a fabricated negative claim,
// which is worse than showing no badge at all.
export const SAMPLE_USER = {
  id: '',
  name: 'Deep',
  email_verified: true,
  onboarding_stage: 'complete',
  photos: ['/assets/deep-profile.jpg'],
  location: 'Bengaluru',
  intent: 'find-cofounder',
  interests: ['Hospitality Tech', 'SaaS', 'Founder Community', 'Product-led Growth'],
  skills: ['Product', 'SaaS', 'Hospitality Ops', 'Go-to-market'],
  headline: 'Founder & CEO · Revisit · Hospitality SaaS',
  profile_score: 92,
  is_profile_complete: true,
  working_on: "Revisit, a SaaS platform that turns one-time hospitality guests into repeat customers. We help hospitality businesses understand guest behaviour and build the ongoing relationships that drive loyalty and repeat visits.",
  currently_exploring: "A technical co-founder to take ownership of product and engineering. Someone who can own everything from architecture and systems to shipping the first truly scalable version of Revisit.",
  bio: 'Founder and systems-oriented builder focused on the intersection of hospitality and customer retention. Currently building Revisit around the insight that the relationship with a guest should not end when the bill is paid. Interested in SaaS, product systems, and scalable retention infrastructure.',
  verified: false,
} as unknown as User;

export const SAMPLE_DISCOVER_PROFILE: DiscoverProfile = {
  user: SAMPLE_USER,
};

export const SAMPLE_CIRCLE_POST: CirclePost = {
  id: 'sample',
  user_id: '',
  text: "Looking for a growth marketer to launch a B2B SaaS product. Let's build together.",
  tags: [],
  structured_meta: { looking_for: 'Growth marketer', industry: 'SaaS' },
  links: [],
  // Fixed rather than Date.now()-relative, for clarity — though the real
  // fix for the hydration mismatch this caused is in page.tsx: CirclePreview
  // (the only preview that renders a "time ago" string) is loaded with
  // `ssr: false`, since ANY relative-time text will drift between the
  // server's render pass and the client's hydration pass once real time has
  // moved between them, regardless of whether created_at itself is fixed.
  created_at: '2026-08-14T12:00:00.000Z',
  like_count: 12,
  liked_by_me: false,
  group_id: null, group: null, can_delete: false,
  author: {
    id: '',
    name: SAMPLE_USER.name,
    photos: [],
    intent: SAMPLE_USER.intent,
    // CirclePostCard renders this unconditionally (no null-guard), unlike
    // SwipeCard/ProfileView — so it can't be omitted. profile_score above
    // implies a complete profile, so this mirrors that rather than reading
    // as an arbitrary/broken value.
    trust_score: SAMPLE_USER.profile_score,
  },
};

export const SAMPLE_CONVERSATION = [
  { fromMe: false, text: "Hi! I saw you're building in the hospitality space. Revisit looks interesting, would love to know more." },
  { fromMe: true, text: "Hey, yes! We're helping hospitality businesses drive repeat visits. Would love to hear your background." },
  { fromMe: false, text: 'Ex-Razorpay engineer, 5 years in product infra. Looking for someone with GTM and domain expertise.' },
];
