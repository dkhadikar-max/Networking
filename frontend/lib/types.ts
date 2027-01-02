export type User = {
  id: string;
  name: string;
  email?: string;
  email_verified: boolean;
  // False only for an account created via magic-link signup that hasn't
  // set a real password yet (still on the random, unusable placeholder
  // hash) — absent/true for every other account. Gates the mandatory
  // /set-password redirect; see docs/passwordless-auth-2026-08-25.md.
  password_set?: boolean;
  onboarding_stage: string;
  photos: string[];
  // Private: only on the signed-in member's own row.
  birth_date?: string | null;
  gender?: string | null;
  bio?: string;
  location?: string;
  intent?: string;
  interests?: string[];
  skills?: string[];
  current_role?: string;
  // "Current role" in the profile editor.
  profession?: string;
  role?: string;
  headline?: string;
  profile_score: number;
  trust_score: number;
  // What the trust score is made of. Only on the signed-in member's own row.
  trust_steps?: { key: string; label: string; points: number; done: boolean }[];
  is_profile_complete: boolean;
  linkedin?: string;
  website?: string;
  instagram?: string;
  working_on?: string;
  currently_exploring?: string;
  verified?: boolean;
  is_online?: boolean;
  is_recently_active?: boolean;
  last_active?: string;
  is_premium?: boolean;
  premium?: boolean;
  // Returned by GET /api/profiles/:id only (viewer-relative enrichment) —
  // absent on /api/me (self) and on any other endpoint. Always check for
  // presence before rendering; never assume these exist.
  review_summary?: { count: number; avg_rating: number; top_tags: { tag: string; count: number }[] };
  mutual_count?: number;
  is_connected?: boolean;
  // What they connected. Not an identity check: never show it as "verified".
  connected_accounts?: ('linkedin' | 'github' | 'work_email')[];
  // Only when they chose to show it.
  work_email_domain?: string | null;
  // Why Now. Only on the signed-in member's own row; other members see these
  // only through the match insight. `why_now_enabled` mirrors the server flag.
  why_now_enabled?: boolean;
  right_now?: string | null;
  can_help?: { modes: HelpMode[]; topic: string } | null;
  // On other members only when they chose to show it (company_public, sent only on the member's own row).
  company_name?: string | null;
  company_public?: boolean;
  company_website?: string | null;
  careers_url?: string | null;
  company_update?: { text: string; source_url: string; date: string } | null;
  // The weekly company news reminder (migration 034). Missing means on.
  news_reminders?: boolean;
};

export type HelpMode = 'decide' | 'introduce' | 'advise';

export type WhyNowSource = { url: string; date: string };

// GET /api/connections/:connId/insight (why-now.js buildInsight)
export type WhyNowInsight = {
  expires_at: string;
  name: string;
  reason: { text: string; source: WhyNowSource | null };
  intent: { label: string; right_now: string | null };
  company: { name: string; lines: { kind: 'recent' | 'hiring'; text: string; source_url: string; date: string }[] } | null;
  opener: string;
};

export type DiscoverProfile = {
  user?: User;
  // flat shape returned by /api/discover when not nested
  id?: string;
  name?: string;
  photos?: string[];
  match_score?: number;
  matchScore?: number;
  // The order to show people in: the match, plus a little for being around lately.
  rank?: number;
  trust_score?: number;
  insight?: string;
  matchReasons?: string[];
  distance?: number | null;
  // Skipped at least two weeks ago, shown again because nobody new is left.
  skipped_before?: boolean;
  connection?: { id: string };
};

export type Connection = {
  connection: { id: string; user1: string; user2: string; created_at?: string };
  // Can be null if the other-party lookup fails server-side (missing/
  // deleted account, or a lookup error) — the UI must handle this
  // explicitly rather than assume `user` is always present.
  user: User | null;
  lastMessage?: { text: string; created_at: string; from: string };
  hoursLeft?: number | null;
  msgCount: number;
  unread_count?: number;
  active?: boolean;
  is_priority?: boolean;
  // Personalized ice-breaker chips, only emitted by GET /api/connections/:connId
  // (the detail endpoint) — absent on the /api/connections list response.
  // Deterministic server-side: same profile pair → same chip set. See
  // getIcebreakers() in server.js.
  icebreakers?: { label: string; text: string }[];
};

export type Message = {
  id: string;
  text: string;
  image?: string | null; // a picture sent in the chat; `text` then only names it for lists and notifications
  from: string;
  created_at: string;
  connection_id: string;
};

// Contact sharing (server.js "CONTACT SHARING"). `shared` is present only on
// the caller's own (outgoing) requests and only for granted fields; a granted
// field whose value the sharer has since removed comes back as null.
export type ContactField = 'phone' | 'email';

export type ContactRequest = {
  id: string;
  connection_id: string;
  direction: 'outgoing' | 'incoming';
  want_phone: boolean;
  want_email: boolean;
  granted_phone: boolean;
  granted_email: boolean;
  status: 'pending' | 'approved' | 'declined' | 'auto_shared';
  created_at: string;
  responded_at: string | null;
  shared?: { phone?: string | null; email?: string | null };
};

export type ContactSharingSettings = {
  mode: 'ask' | 'auto';
  auto_share_phone: boolean;
  auto_share_email: boolean;
  phone: string | null;
  phone_verified: boolean;
  contact_email: string | null;
  login_email?: string | null;
};

export type LikedMeResponse = {
  premium_required?: boolean;
  count?: number;
  // Free users get a tiny blurred image (data URI) and one hint per liker: no id, name or photo URL.
  previews?: { photo: string | null; hint?: string }[];
  profiles?: (User & { matchScore?: number; matchReasons?: string[]; insight?: string })[];
};

export type PriorityMessage = {
  id: string;
  from: string;
  to: string;
  text: string;
  month: string;
  read: boolean;
  created_at: string;
  sender?: Partial<User>;
};

export type PriorityMessagesResponse = {
  received: PriorityMessage[];
  sent: PriorityMessage[];
  remaining: number;
  limit: number;
};

export const CIRCLE_TAGS = [
  'Building','Learning','Solving','Seeking','Progress',
  'Launching','Hiring','Fundraising','Collab','Open Source',
] as const;
export type CircleTag = typeof CIRCLE_TAGS[number];

export type LinkPreview = {
  url: string;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  domain: string;
};

export type CircleNotification = {
  id: string;
  user_id: string;
  // news_reminder: the weekly company news reminder (server.js sendNewsReminders). ref_text is their own news, if any.
  type: 'circle_collaborate' | 'circle_like' | 'circle_invite' | 'news_reminder';
  actor_id: string | null;
  actor_name: string | null;
  actor_photo: string | null;
  ref_id: string | null;
  ref_type: string;
  ref_text: string | null;
  read: boolean;
  created_at: string;
};

export type CircleGroup = {
  id: string;
  name: string;
  description: string | null;
  photo_url: string | null;
  privacy: 'public' | 'private';
  creator_id: string;
  created_at: string;
  my_role: 'admin' | 'member' | null;
  member_count: number;
  posts_this_week?: number;
  invited?: boolean; // GET /api/circle-groups/:id only
};

export type CirclePerson = { id: string; name: string; photo: string | null; headline: string | null };

export type CircleGroupMember = {
  user_id: string;
  role: 'admin' | 'member';
  joined_at: string;
  user: {
    id: string;
    name: string;
    photos: string[];
    headline?: string;
    trust_score: number;
  } | null;
};

export type CirclePost = {
  id: string;
  user_id: string;
  text: string;
  tags: CircleTag[];
  structured_meta: {
    looking_for?: string;
    building?: string;
    current_goal?: string;
    open_to?: string;
    industry?: string;
    skill_level?: string;
    location?: string;
    timeline?: string;
  };
  links: LinkPreview[];
  created_at: string;
  like_count: number;
  liked_by_me: boolean;
  group_id: string | null;
  group: { id: string; name: string; privacy: 'public' | 'private' } | null;
  can_delete: boolean;
  // Someone else's post:
  interest_sent?: boolean;
  connection_id?: string | null; // a chat with the author the viewer can open now
  // The viewer's own post:
  interested?: CirclePerson[];
  public_opt_in?: boolean;
  author: {
    id: string;
    name: string;
    photos: string[];
    intent?: string;
    trust_score: number;
    verification?: { status: string; confidence: number };
    headline?: string;
  } | null; // author is a LEFT JOIN server-side — can be null if the account was deleted
};
