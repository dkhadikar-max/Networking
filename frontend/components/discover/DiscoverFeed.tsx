/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { goToUpgrade } from '@/lib/upgrade';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/context/AuthContext';
import { useMotionValue } from 'framer-motion';
import { getPhotoUrl } from '@/lib/photos';
import SwipeCard from './SwipeCard';
import SwipeCardSkeleton from './SwipeCardSkeleton';
import ContextPanel from './ContextPanel';
import ProfileInspectOverlay from './ProfileInspectOverlay';
import MatchModal from './MatchModal';
import MatchNotice, { useMatches } from './MatchNotice';
import FinishProfileSheet from './FinishProfileSheet';
import { DiscoverReminder } from '@/components/profile/ProfileReminder';
import { canConnect } from '@/lib/profileStrength';
import DiscoverFilters, { DEFAULT_FILTERS, activeFilterCount } from './DiscoverFilters';
import type { FilterState } from './DiscoverFilters';
import type { DiscoverProfile } from '@/lib/types';
import { SAMPLE_DISCOVER_PROFILE } from '@/components/landing/samples';
import {
  IconFilters,
  IconActionPhoto,
  IconAlert,
  IconEmptyDiscover,
  IconConnections,
} from '@/components/ui/BynIcons';

type ApiResponse = { profiles: DiscoverProfile[]; limited?: boolean; remaining?: number };
type FetchResult = { profiles: DiscoverProfile[]; exhausted: boolean; remaining: number | null };

function getUid(p: DiscoverProfile): string {
  return (p.user as { id?: string } | undefined)?.id ?? (p as { id?: string }).id ?? '';
}

// Always from the start: the server leaves out everyone already decided on, so an offset would jump over people.
function buildUrl(filters: FilterState, intent?: string): string {
  const p = new URLSearchParams();
  p.set('limit', '10');
  if (filters.sort === 'recent') p.set('sort', 'recent');
  if (intent) p.set('intent', intent);
  if (filters.location === 'remote') p.set('remote', 'true');
  if (filters.location === 'worldwide') p.set('worldwide', 'true');
  if (filters.location === 'nearby' && filters.radius) p.set('radius', String(filters.radius));
  return `/api/discover?${p}`;
}

// Fetch with multi-intent support: parallel calls per intent, then merge+deduplicate by id
async function fetchProfiles(filters: FilterState): Promise<FetchResult> {
  const intents = filters.intents;
  if (intents.length <= 1) {
    const data = await apiGet<ApiResponse>(buildUrl(filters, intents[0]));
    const profiles = data.profiles ?? [];
    return { profiles, exhausted: profiles.length < 10, remaining: data.remaining ?? null };
  }
  // 2-3 intents: parallel fetch, merge, deduplicate, put back in the server's order
  const results = await Promise.all(intents.map(intent => apiGet<ApiResponse>(buildUrl(filters, intent)).catch((): ApiResponse => ({ profiles: [] }))));
  const seen = new Set<string>();
  const merged: DiscoverProfile[] = [];
  for (const batch of results) {
    for (const p of batch.profiles ?? []) {
      const uid = getUid(p);
      if (uid && !seen.has(uid)) { seen.add(uid); merged.push(p); }
    }
  }
  // One goal can run out of new people before another does.
  const unseen = merged.filter(p => !p.skipped_before);
  if (unseen.length) merged.splice(0, merged.length, ...unseen);
  merged.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
  const remaining = results.find(r => r.remaining != null)?.remaining ?? null;
  return { profiles: merged.slice(0, 20), exhausted: merged.length < 20, remaining };
}

type DailySignal = { count: number; city: string };

export default function DiscoverFeed() {
  const toast = useToast();
  const { user } = useAuth();
  const matches = useMatches();
  const saidInterestSent = useRef(false);
  const [askedSomeone, setAskedSomeone] = useState(false); // this visit
  const [profiles, setProfiles] = useState<DiscoverProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [exhausted, setExhausted] = useState(false);
  const [blockReason, setBlockReason] = useState<'NO_PHOTO' | 'TRUST_TOO_LOW' | null>(null);
  // Technically distinct from `blockReason` and from exhaustion: this is a
  // genuine fetch failure (network/server), not "you're out of profiles."
  // Never share copy or state with the exhausted-feed empty state below.
  const [fetchError, setFetchError] = useState(false);
  // Out of today's connects. Not the same as having seen everyone: this used
  // to fall through to the "You've seen everyone" state below.
  const [limitReached, setLimitReached] = useState(false);
  const connectsLeft = useRef<number | null>(null);
  // Everyone already decided on. Cards leave before the server has recorded
  // the decision, so a page fetched in between can still include them.
  const decided = useRef(new Set<string>());
  const saving = useRef(new Set<Promise<unknown>>());
  const saidSeenEveryone = useRef(false);
  const lookAgain = useRef(false); // someone was decided on since the last full look
  const topX = useMotionValue(0);
  const [showFilters, setShowFilters] = useState(false);
  // Discover -> Quick Peek — never a route change, so closing it returns
  // to exactly the card the user was on. Holds the profile object itself
  // (already fetched) rather than just an id, so the Peek needs no refetch.
  const [peeking, setPeeking] = useState<DiscoverProfile | null>(null);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const filtersRef = useRef(filters);
  const [dailySignal, setDailySignal] = useState<DailySignal | null>(null);
  // Browsing is open to everyone with a photo; connecting needs the full
  // profile. When it isn't there yet, Connect opens this sheet instead of
  // failing, then finishes the connect once the details are saved.
  const [finishFor, setFinishFor] = useState<DiscoverProfile | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);

  useEffect(() => { filtersRef.current = filters; }, [filters]);

  // Fetch daily signal once on mount — fire-and-forget, no error shown
  useEffect(() => {
    apiGet<DailySignal>('/api/discover/daily-signal')
      .then(d => { if (d.count > 0) setDailySignal(d); })
      .catch(() => {});
  }, []);

  const load = useCallback(async (reset = false) => {
    try {
      setLoading(true);
      // The server only offers skipped people again once it knows about every decision made here.
      if (reset) await Promise.allSettled([...saving.current]);
      const { profiles: incoming, exhausted: done, remaining } = await fetchProfiles(filtersRef.current);
      connectsLeft.current = remaining;
      setLimitReached(remaining === 0);
      setBlockReason(null);
      setFetchError(false);
      if (done) setExhausted(true);
      if (!saidSeenEveryone.current && incoming[0]?.skipped_before) {
        saidSeenEveryone.current = true;
        toast('You’ve seen everyone new. Here are people you skipped a while ago.', 'info');
      }
      setProfiles(prev => {
        const fresh = incoming.filter(p => !decided.current.has(getUid(p)));
        if (reset) return fresh;
        const existingIds = new Set(prev.map(getUid));
        return [...prev, ...fresh.filter(p => !existingIds.has(getUid(p)))];
      });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'NO_PHOTO') {
        setBlockReason('NO_PHOTO');
        toast('Add a profile photo to start discovering people', 'info');
      } else if (code === 'TRUST_TOO_LOW') {
        setBlockReason('TRUST_TOO_LOW');
        toast('Set your networking goal in your profile to start using Discovery', 'info');
      } else {
        if (process.env.NODE_ENV === 'development') {
          setProfiles([SAMPLE_DISCOVER_PROFILE]);
          setFetchError(false);
        } else {
          setFetchError(true);
          toast('Failed to load profiles', 'error');
        }
      }
    } finally {
      setLoading(false);
    }

  }, [toast]);

  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { load(true); }, []);

  function applyFilters(f: FilterState) {
    filtersRef.current = f;
    setFilters(f);
    setExhausted(false);
    setProfiles([]);
    load(true);
  }

  function openFinish(profile: DiscoverProfile | null) {
    setFinishFor(profile);
    setFinishOpen(true);
  }

  async function handleConnect(profile: DiscoverProfile, skipCheck = false) {
    const uid = getUid(profile);
    if (!uid) return;
    if (!skipCheck && user && !canConnect(user)) { openFinish(profile); return; }
    // Move on to the next person right away; the card comes back if this fails.
    const sent = whileSaving(apiPost<{ match?: boolean; connectionId?: string | null }>('/api/connect', { userId: uid }));
    removeCard(profile);
    try {
      const res = await sent;
      track('connect_request', { source: 'discover' });
      setAskedSomeone(true);
      if (res.match) track('match', { source: 'discover' });
      if (connectsLeft.current != null && --connectsLeft.current <= 0) setLimitReached(true);
      if (res.match) {
        const pu = (profile.user ?? profile) as { name?: string; photos?: string[] };
        matches.show({ connectionId: res.connectionId ?? null, theirPhoto: pu.photos?.[0], theirName: pu.name ?? 'Someone' });
      } else if (!saidInterestSent.current && !matches.recent.length) {
        // Once per visit: after that, the card leaving says enough.
        saidInterestSent.current = true;
        toast('Interest sent. You’ll hear if they connect back', 'success');
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      decided.current.delete(uid);
      if (code !== 'SWIPE_LIMIT') setProfiles(prev => [profile, ...prev.filter(p => getUid(p) !== uid)]);
      if (code === 'PROFILE_INCOMPLETE' || code === 'TRUST_TOO_LOW') { openFinish(profile); return; }
      if (code === 'SWIPE_LIMIT') { setLimitReached(true); setProfiles([]); return; }
      toast(e instanceof Error ? e.message : 'Failed to connect', 'error');
    }
  }

  function whileSaving<T>(request: Promise<T>): Promise<T> {
    saving.current.add(request);
    const done = () => { saving.current.delete(request); };
    request.then(done, done);
    return request;
  }

  function handleSkip(profile: DiscoverProfile) {
    const uid = getUid(profile);
    if (uid) whileSaving(apiPost('/api/skip', { targetId: uid })).catch(() => {});
    removeCard(profile);
  }

  function removeCard(profile: DiscoverProfile) {
    const uid = getUid(profile);
    if (uid) decided.current.add(uid);
    lookAgain.current = true;
    setProfiles(prev => prev.filter(p => getUid(p) !== uid));
    const left = profiles.filter(p => getUid(p) !== uid).length;
    if (left <= 3 && !exhausted && !loading) load(false);
  }

  // Out of cards: look once more before saying so. Anyone missed comes first, then people skipped long ago.
  useEffect(() => {
    if (profiles.length || loading || !lookAgain.current || limitReached || fetchError || blockReason) return;
    lookAgain.current = false;
    load(true);
  }, [profiles.length, loading, limitReached, fetchError, blockReason, load]);

  // The next card is already rendered under the current one; warm the cache
  // for the two after it, so fast swiping never reaches a blank photo.
  useEffect(() => {
    for (const p of profiles.slice(2, 4)) {
      const u = (p.user ?? p) as { photos?: string[] };
      const src = getPhotoUrl(u.photos?.[0]);
      if (src) new window.Image().src = src;
    }
  }, [profiles]);

  const router = useRouter();
  const current = profiles[0] ?? null;
  const showLimit = limitReached && !loading && !current && !blockReason && !fetchError;
  const isPremium = !!user?.premium;

  useEffect(() => { if (showLimit && !isPremium) track('paywall_view', { source: 'daily_limit' }); }, [showLimit, isPremium]);
  const filterCount = activeFilterCount(filters);

  return (
    <div className="discover-wrap" style={{ flex: 1, minHeight: 0 }}>

      {/* Header — canonical inline BYN logo + .disc-header workspace dimensions.
          Restored verbatim from 47fa91b^ (identical to circles/page.tsx and
          DesktopNav.tsx use of `byn-logo-box-sm`). Do not replace with a
          PNG or a different SVG — this IS the canonical BYN logo asset. */}
      <div className="disc-header">
        <div className="disc-logo" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src="/assets/logo.png" alt="Build Your Network" width={32} height={32} style={{ width: 32, height: 32, borderRadius: 8, flexShrink: 0 }} />
          <span>Build Your Network</span>
        </div>

        <button className="filter-btn" onClick={() => setShowFilters(true)}>
          <span className="inline-flex items-center gap-1">
            <IconFilters size={14} />
            <span>Filters</span>
          </span>
          {filterCount > 0 && (
            <span style={{ background: 'var(--primary)', color: 'white', borderRadius: 8, padding: '1px 6px', fontSize: 11, fontWeight: 700 }}>
              {filterCount}<span className="sr-only"> on</span>
            </span>
          )}
        </button>
      </div>

      {/* Under the header: the card, and on desktop the details beside it */}
      <div className="discover-body">
      <div className="discover-left" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>

        <DiscoverReminder afterConnect={askedSomeone} />

        {/* Daily signal — shown only when count > 0 */}
        {dailySignal && (
          <div style={{ padding: '4px 16px 0', fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
            {dailySignal.count} new founder{dailySignal.count !== 1 ? 's' : ''}{dailySignal.city ? ` in ${dailySignal.city}` : ''} today
          </div>
        )}

        {/* Filter sheet */}
        <DiscoverFilters
          open={showFilters}
          current={filters}
          onApply={applyFilters}
          onClose={() => setShowFilters(false)}
          isPremium={isPremium}
          onUpgrade={() => goToUpgrade(router, 'radius')}
        />

        {/* Card area */}
        <div className="card-stack-area">

          {loading && !current && <SwipeCardSkeleton />}

          {!loading && !current && blockReason && (
            <div className="disc-empty">
              <div className="disc-empty-icon disc-empty-icon--action">
                <IconActionPhoto size={28} />
              </div>
              <h3>{blockReason === 'NO_PHOTO' ? 'Add a photo to start discovering people' : 'Set your networking goal to start discovering people'}</h3>
              <p>{blockReason === 'NO_PHOTO'
                ? "A photo is required so the people you connect with know who they're talking to."
                : 'Discovery uses your goal to find people who fit what you\'re looking for.'}</p>
              <button
                className="retry-btn"
                onClick={() => router.push('/profile')}
              >
                Go to Profile →
              </button>
            </div>
          )}

          {/* Genuine fetch failure — technically and visually distinct from
              "you're out of profiles" below. Never share this branch's
              condition or copy with the exhausted-feed state. */}
          {!loading && !current && !blockReason && fetchError && (
            <div className="disc-empty">
              <div className="disc-empty-icon disc-empty-icon--muted">
                <IconAlert size={26} />
              </div>
              <h3>Couldn&apos;t load people right now</h3>
              <p>Check your connection and try again.</p>
              <button className="retry-btn" onClick={() => load(true)}>Try again</button>
            </div>
          )}

          {showLimit && (
            <div className="disc-empty">
              <div className="disc-empty-icon disc-empty-icon--action">
                <IconConnections size={26} />
              </div>
              <h3>You&apos;ve used today&apos;s connects</h3>
              <p>{isPremium
                ? 'You get 200 more tomorrow.'
                : 'You get 30 more tomorrow. Premium gives you 200 a day, and shows you who already wants to connect with you.'}</p>
              {!isPremium && (
                <button className="retry-btn" style={{ marginBottom: 10 }} onClick={() => goToUpgrade(router, 'daily_limit')}>
                  See Premium
                </button>
              )}
              <button className="retry-btn" onClick={() => router.push('/chat')}>Go to your chats</button>
            </div>
          )}

          {!loading && !current && !blockReason && !fetchError && !limitReached && (
            <div className="disc-empty">
              <div className="disc-empty-icon disc-empty-icon--muted">
                <IconEmptyDiscover size={26} />
              </div>
              <h3>You&apos;ve seen everyone available right now</h3>
              <p>Check back later or widen your filters. New members join every day.</p>
              <button
                className="retry-btn"
                style={{ marginBottom: 10 }}
                onClick={() => router.push('/circles')}
              >
                Explore Circles →
              </button>
              <button className="retry-btn" onClick={() => load(true)}>Refresh</button>
            </div>
          )}

          {/* Current card on top, the next one ready underneath. Keyed by person,
              so the card underneath becomes the top card without remounting. */}
          {current && (
            <div className="swipe-deck">
              {profiles.slice(0, 2).map((p, i) => (
                <SwipeCard
                  key={getUid(p)}
                  profile={p}
                  active={i === 0}
                  topX={topX}
                  beforeConnect={() => {
                    if (!user || canConnect(user)) return true;
                    openFinish(p);
                    return false;
                  }}
                  onConnect={() => handleConnect(p)}
                  onSkip={() => handleSkip(p)}
                  onInspect={() => setPeeking(p)}
                />
              ))}
            </div>
          )}

        </div>
      </div>

      {/* Desktop-only (≥1024px, CSS-gated) — same data as the card, more room.
          This panel already IS Discovery's Peek-equivalent on desktop: an
          always-visible companion showing Why/Building/Looking For/Skills/
          Interests, no tap required. Its own "View full profile" jumps
          straight to the real document — routing it through the Peek
          modal would pop that same content up a second time, on top of
          itself. Only the mobile card's identity tap (no persistent
          sidebar) opens the Peek modal. */}
      {current && <ContextPanel profile={current} onInspect={() => router.push(`/profile/${getUid(current)}`)} />}
      </div>

      <ProfileInspectOverlay
        profile={peeking}
        onClose={() => setPeeking(null)}
      />

      <FinishProfileSheet
        open={finishOpen}
        targetName={finishFor ? ((finishFor.user ?? finishFor) as { name?: string }).name ?? null : null}
        onClose={() => setFinishOpen(false)}
        onReady={() => {
          setFinishOpen(false);
          if (finishFor) handleConnect(finishFor, true);
          else toast('You’re all set. Connect with anyone you like.', 'success');
        }}
      />

      <MatchNotice matches={matches.recent} paused={!!matches.full} onOpen={matches.openFull} onClear={matches.clearRecent} />
      <MatchModal
        open={!!matches.full}
        onClose={matches.closeFull}
        connectionId={matches.full?.connectionId ?? null}
        userId={user?.id}
        whyNowEnabled={user?.why_now_enabled}
        myPhoto={user?.photos?.[0]}
        myName={user?.name ?? 'You'}
        theirPhoto={matches.full?.theirPhoto}
        theirName={matches.full?.theirName ?? 'Someone'}
      />
    </div>
  );
}


