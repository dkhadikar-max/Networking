'use client';

import { useEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useTransform, type MotionValue, type PanInfo } from 'framer-motion';
import PhotoFrame from '@/components/ui/PhotoFrame';
import type { DiscoverProfile, User } from '@/lib/types';
import { formatIntent } from '@/lib/intent';
import {
  IconPriority,
  IconVerified,
  IconLocation,
  IconChevronRight,
  IconTrust,
  IconIntent,
  IconInsight,
  IconConnect,
} from '@/components/ui/BynIcons';

// Distance (px) or velocity (px/s) past which a drag release commits to
// Skip/Connect instead of springing back — standard Tinder-style card
// thresholds. Below either, the card just snaps back to center.
const SWIPE_DISTANCE_THRESHOLD = 100;
const SWIPE_VELOCITY_THRESHOLD = 500;
// A flick still has to travel this far, so a quick nudge can't send a request.
const FLICK_MIN_DISTANCE = 40;

type Props = {
  profile: DiscoverProfile;
  /** Called once the card has left the screen. The parent drops the card. */
  onConnect: () => void;
  onSkip: () => void;
  onInspect?: () => void;
  /** Return false to keep the card (e.g. the viewer must finish their profile first). */
  beforeConnect?: () => boolean;
  /** False for the card waiting underneath: already rendered, not interactive. */
  active?: boolean;
  /** Horizontal drag of the top card, shared so the card underneath grows as it leaves. */
  topX?: MotionValue<number>;
};

/**
 * Discovery's fast decision surface — NOT a profile page.
 *
 * Shows just enough to decide "I want to know more" in ~5-10s: photo,
 * identity, intent, a short Building/Looking-for preview, and why they
 * matched. Tapping the identity row opens the Quick Peek
 * (components/profile/ProfileQuickPeek.tsx) for the next level of detail;
 * the full editorial document lives at /profile/[id]
 * (components/profile/ProfileView.tsx).
 *
 * Do not grow this component back into a full profile — About, Experience,
 * full Skills/Interests, and Social Links belong on Profile only. See the
 * 2026-08-29 Profile↔Discovery IA audit for why this file was trimmed.
 */
export default function SwipeCard({ profile, onConnect, onSkip, onInspect, beforeConnect, active = true, topX }: Props) {
  const user = (profile?.user ?? profile ?? {}) as User;
  const name = user?.name || 'Someone';
  const photos = user?.photos && user.photos.length > 0 ? user.photos : [];
  const headline = user?.headline;
  const location = user?.location;

  const working_on = user?.working_on;
  const currently_exploring = user?.currently_exploring;

  const trustScore = user?.trust_score ?? profile?.trust_score;
  const verified = (user as { identity_verified?: boolean })?.identity_verified ?? user?.verified ?? false;
  const intent = user?.intent;
  const intentText = intent ? formatIntent(intent) : null;

  const matchReasons: string[] = profile?.matchReasons ?? (profile?.insight ? [profile.insight] : []);

  // Drag-to-swipe — this component's own name promised this gesture and it
  // never actually existed: Skip/Connect were tap-button-only, so a real
  // swipe on mobile did nothing. drag="x" on the card root; framer-motion
  // automatically sets touch-action so vertical touch scrolling inside the
  // card's own overflow-y-auto content area (Building/Looking For text)
  // keeps working natively alongside the horizontal drag — same reasoning
  // as the photo-nav buttons and Skip/Connect buttons nested inside this
  // draggable root: a tap with no meaningful pointer movement still reaches
  // its own onClick, only a real horizontal drag is captured here.
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-320, 320], [-14, 14]);
  const connectStampOpacity = useTransform(x, [20, SWIPE_DISTANCE_THRESHOLD], [0, 1]);
  const skipStampOpacity = useTransform(x, [-SWIPE_DISTANCE_THRESHOLD, -20], [1, 0]);

  // The card underneath rests slightly smaller and grows to full size as the
  // top card is dragged away, so the next person is already on screen.
  const restingX = useMotionValue(0);
  const underScale = useTransform(topX ?? restingX, [-320, 0, 320], [1, 0.95, 1]);

  useEffect(() => {
    if (!active || !topX) return;
    topX.set(x.get());
    return x.on('change', v => topX.set(v));
  }, [active, topX, x]);

  // Latest callbacks: the parent can re-render while a card is flying out.
  const callbacks = useRef({ onConnect, onSkip });
  useEffect(() => { callbacks.current = { onConnect, onSkip }; });

  const leaving = useRef(false);

  // The browser fires a click when a drag ends on the element it started on,
  // which would flip the photo or open Quick Peek after every small drag.
  const dragged = useRef(false);

  // Every decision, swipe or button, flies the card out first and only then
  // tells the parent. The network request never holds the card on screen.
  function flyOut(direction: 1 | -1, velocity = 0) {
    if (leaving.current || !active) return;
    if (direction === 1 && beforeConnect && !beforeConnect()) {
      animate(x, 0, { type: 'spring', stiffness: 500, damping: 36 });
      return;
    }
    leaving.current = true;
    const target = direction * (window.innerWidth / 2 + 400);
    const remaining = Math.abs(target - x.get());
    // A hard flick leaves at the speed of the finger, within sane limits.
    const duration = Math.min(0.26, Math.max(0.14, remaining / Math.max(Math.abs(velocity), 1)));
    animate(x, target, { duration, ease: 'easeOut' }).then(() => {
      if (direction === 1) callbacks.current.onConnect();
      else callbacks.current.onSkip();
    });
  }

  function handleDragEnd(_event: unknown, info: PanInfo) {
    const { offset, velocity } = info;
    // A flick counts only in the direction the card was dragged, so pulling
    // it back towards the middle cancels.
    const flicked = Math.abs(offset.x) > FLICK_MIN_DISTANCE
      && Math.abs(velocity.x) > SWIPE_VELOCITY_THRESHOLD
      && Math.sign(velocity.x) === Math.sign(offset.x);
    if (Math.abs(offset.x) > SWIPE_DISTANCE_THRESHOLD || flicked) {
      flyOut(offset.x > 0 ? 1 : -1, velocity.x);
    }
    // Otherwise dragSnapToOrigin springs it back. Don't x.set(0) here: it does
    // not stop framer-motion's own release animation.
  }

  return (
    // h-full bounds the card to .card-stack-area's box (the app shell
    // reserves the space below it for the persistent bottom nav — see
    // .card-stack-area / .bottom-nav in app.css, and globals.css for the
    // html/body height fix that makes this box actually bounded).
    //
    // flex-col + flex-1 overflow-y-auto (content) + a normal-flow footer
    // sibling — NOT position:absolute on the footer. An earlier version
    // put the scrollable content and an `absolute bottom-0` footer inside
    // the SAME overflow-y-auto element; measured live, that footer moved
    // WITH scroll instead of staying pinned (its containing block was the
    // scroll container itself), so on any candidate with enough Building/
    // Looking For text to actually scroll, Skip/Connect ended up sitting
    // on top of mid-scroll paragraph text instead of clear of it. This is
    // the same flex sandwich ChatWindow's header/message-canvas/composer
    // already use correctly — the scrollable region and the fixed footer
    // are siblings, never sharing one scrolling box.
    <motion.div
      className={`swipe-card-shell bg-white text-left font-sans flex flex-col${active ? ' cursor-grab active:cursor-grabbing' : ''}`}
      style={active ? { x, rotate, zIndex: 2 } : { scale: underScale, zIndex: 1 }}
      inert={!active}
      drag={active ? 'x' : false}
      dragDirectionLock
      dragSnapToOrigin
      dragMomentum={false}
      dragElastic={1}
      dragTransition={{ bounceStiffness: 500, bounceDamping: 36 }}
      onPointerDownCapture={() => { dragged.current = false; }}
      onDragStart={() => { dragged.current = true; }}
      onDragEnd={handleDragEnd}
      onClickCapture={e => {
        if (!dragged.current) return;
        dragged.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {/* Swipe-direction stamps — only visible mid-drag (opacity driven by
          x), pointer-events-none so they never intercept the gesture or a
          tap underneath. */}
      <motion.div
        aria-hidden="true"
        style={{ opacity: connectStampOpacity }}
        className="absolute top-12 left-6 z-40 pointer-events-none -rotate-12 border-[3px] border-[#157A6E] text-[#157A6E] text-xl font-extrabold px-3 py-1 rounded-lg bg-white/90 tracking-wide"
      >
        CONNECT
      </motion.div>
      <motion.div
        aria-hidden="true"
        style={{ opacity: skipStampOpacity }}
        className="absolute top-12 right-6 z-40 pointer-events-none rotate-12 border-[3px] border-slate-400 text-slate-500 text-xl font-extrabold px-3 py-1 rounded-lg bg-white/90 tracking-wide"
      >
        SKIP
      </motion.div>

      {/* touch-action has to be repeated on the scroller and its content: a
          scroll container resets the value inherited from the draggable root,
          so the phone would claim a sideways swipe on the photo as a scroll
          and cancel the drag. */}
      <div className="w-full flex-1 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar" style={{ touchAction: 'pan-y' }}>
       <div className="h-full" style={{ touchAction: 'pan-y' }}>

        {/* --- PHOTO — fills the card; a sliver of the details shows below it
            so it's clear the card scrolls. --- */}
        <section className="relative w-full shrink-0" style={{ height: 'calc(100% - 56px)', minHeight: 300 }}>
          <PhotoFrame
            photos={photos}
            name={name}
            /* Premium perk ("Priority badge" on /upgrade): premium members only. */
            badge={user?.premium && (
              <span className="inline-flex items-center text-xs font-bold text-[#E65100] bg-[#FFF0EB]/95 border border-[#FFCCBC] px-2.5 py-1 rounded-lg shadow-xs">
                <IconPriority size={12} className="mr-1" />
                Priority
              </span>
            )}
          >
            {/* Identity: tap opens Quick Peek, not the full profile */}
            <button
              type="button"
              onClick={onInspect}
              className="card-identity-tap w-full pointer-events-auto"
              aria-label={`View more about ${name}`}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <h1 className="text-[28px] font-extrabold flex items-center gap-2 tracking-tight" style={{ lineHeight: 1.15 }}>
                  <span className="truncate">{name}</span>
                  {verified && <IconVerified size={20} className="shrink-0" />}
                </h1>
                {headline && (
                  <p className="text-[15px] font-semibold text-white/95 mt-1 truncate" style={{ lineHeight: 1.35 }}>{headline}</p>
                )}
                {location && (
                  <p className="text-[13px] text-white/85 flex items-center gap-1.5 mt-1 font-medium">
                    <IconLocation size={14} className="shrink-0" />
                    <span className="truncate">{location}</span>
                  </p>
                )}
                {/* The strongest reason sits on the photo, so it's seen without scrolling. */}
                {matchReasons[0] && (
                  <p className="inline-flex max-w-full items-start gap-1.5 mt-2.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-[13px] font-semibold text-[#0D6E63]" style={{ lineHeight: 1.3 }}>
                    <IconInsight size={14} className="shrink-0 mt-px" />
                    <span className="sr-only">Why you match: </span>
                    <span className="min-w-0 break-words line-clamp-2">{matchReasons[0]}</span>
                  </p>
                )}
              </div>
              <IconChevronRight size={20} strokeWidth={2.5} className="shrink-0 text-white/85" />
            </button>
          </PhotoFrame>
        </section>

        <section style={{ padding: '0 20px' }}>
          {(trustScore != null || intentText) && (
            <div className="flex flex-wrap items-center gap-2 pt-3.5">
              {trustScore != null && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-teal-50 border border-teal-200/70 text-[#157A6E] text-[12px] font-semibold">
                  <IconTrust size={13} className="text-[#157A6E]" />
                  <span>Trust Score {trustScore}</span>
                </div>
              )}
              {intentText && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FFF0EB] border border-[#FFCCBC] text-[#E65100] text-[12px] font-semibold">
                  <IconIntent size={13} className="text-[#E65100]" />
                  <span>Looking for: {intentText}</span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* --- WHY YOU MATCH: every reason; the strongest is also on the photo --- */}
        {matchReasons.length > 0 && (
          <section style={{ margin: '20px 0 0', padding: '0 20px' }}>
            <div className="rounded-xl border border-[#157A6E]/15 bg-gradient-to-br from-teal-50 to-emerald-50 px-3.5 py-3">
              <p className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[#157A6E] mb-1">
                <IconInsight size={12} className="text-[#157A6E]" />
                <span>Why you match</span>
              </p>
              {matchReasons.map((r, i) => (
                <p key={i} className="text-[13px] text-slate-800 leading-relaxed">{r}</p>
              ))}
            </div>
          </section>
        )}

        {/* --- BUILDING — short preview, not the full paragraph --- */}
        {working_on && (
          <section style={{ margin: '20px 0 0', padding: '0 20px' }}>
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#157A6E] mb-1.5">
              Building
            </h2>
            <p
              className="text-[14px] text-slate-700 font-normal leading-relaxed"
              style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
            >
              {working_on}
            </p>
          </section>
        )}

        {/* --- LOOKING FOR — short preview --- */}
        {currently_exploring && (
          <section style={{ margin: '16px 0 0', padding: '0 20px' }}>
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#157A6E] mb-1.5">
              Looking For
            </h2>
            <p
              className="text-[14px] text-slate-700 font-normal leading-relaxed"
              style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
            >
              {currently_exploring}
            </p>
          </section>
        )}
        <div className="h-6" />
       </div>
      </div>

      {/* --- FLOATING ACTION CONTROLS — the final decision, not narrative content --- */}
      <div className="shrink-0 bg-white/95 backdrop-blur-md border-t border-slate-100 px-6 py-3.5 flex items-center gap-3 z-30 shadow-[0_-4px_24px_rgba(0,0,0,0.06)]">
        <button
          type="button"
          onClick={() => flyOut(-1)}
          className="flex-1 py-3 border border-slate-200 bg-white rounded-lg font-semibold text-slate-700 text-sm hover:bg-slate-50 active:scale-[0.97] transition-all cursor-pointer text-center"
        >
          Skip
        </button>
        <button
          type="button"
          onClick={() => flyOut(1)}
          className="flex-1 py-3 bg-[#157A6E] hover:bg-[#0D6E63] active:scale-[0.97] text-white rounded-lg font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <IconConnect size={16} strokeWidth={2.5} />
          <span>Connect</span>
        </button>
      </div>
    </motion.div>
  );
}
