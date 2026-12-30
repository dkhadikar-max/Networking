'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import Avatar from '@/components/ui/Avatar';

export type MatchInfo = { connectionId: string | null; theirPhoto?: string | null; theirName: string };

// One match gets the full screen. Another soon after gets a small notice instead, so a run of matches
// never takes the cards away. Shared by Discover and Likes, hence outside the hook.
const BACK_TO_BACK_MS = 2 * 60 * 1000;
const NOTICE_MS = 6000;
let lastMatchAt = 0;

export function useMatches() {
  const [full, setFull] = useState<MatchInfo | null>(null);
  const [recent, setRecent] = useState<MatchInfo[]>([]);
  const fullOpen = useRef(false);

  const show = useCallback((m: MatchInfo) => {
    const backToBack = fullOpen.current || Date.now() - lastMatchAt < BACK_TO_BACK_MS;
    lastMatchAt = Date.now();
    if (backToBack) { setRecent(prev => [m, ...prev]); return; }
    fullOpen.current = true;
    setFull(m);
  }, []);
  const closeFull = useCallback(() => {
    fullOpen.current = false;
    lastMatchAt = Date.now();
    setFull(null);
  }, []);
  const clearRecent = useCallback(() => setRecent([]), []);
  const openFull = useCallback((m: MatchInfo) => {
    fullOpen.current = true;
    setRecent([]);
    setFull(m);
  }, []);

  return { full, recent, show, closeFull, openFull, clearRecent };
}

type Props = {
  matches: MatchInfo[];
  /** Waits while the full match screen is up: it would be hidden behind it. */
  paused: boolean;
  onOpen: (m: MatchInfo) => void;
  onClear: () => void;
};

export default function MatchNotice({ matches, paused, onOpen, onClear }: Props) {
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const [held, setHeld] = useState(false);
  const visible = matches.length > 0 && !paused;

  // The matches stay in Chats, so the notice can leave on its own. Not while someone is on it.
  useEffect(() => {
    if (!visible || held) return;
    const t = setTimeout(onClear, NOTICE_MS);
    return () => clearTimeout(t);
  }, [visible, held, matches, onClear]);

  const [first] = matches;
  const many = matches.length > 1;

  return (
    <div role="status" className="fixed top-2.5 inset-x-0 z-[190] flex justify-center px-3 pointer-events-none">
      <AnimatePresence>
        {visible && (
          <motion.div
            key="match-notice"
            initial={{ opacity: 0, y: -16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', damping: 26, stiffness: 380 }}
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
            className="notice-pill pointer-events-auto w-full max-w-[400px] flex items-center gap-1 pl-1.5 pr-1 py-1.5"
          >
            <button
              type="button"
              onClick={() => { setHeld(false); if (many) { onClear(); router.push('/chat'); } else onOpen(first); }}
              className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer rounded-full"
            >
              <span className="flex shrink-0">
                {matches.slice(0, 3).map((m, i) => (
                  <span key={m.connectionId ?? i} className="block rounded-full overflow-hidden ring-2 ring-white" style={{ marginLeft: i ? -14 : 0, zIndex: 3 - i }}>
                    <Avatar src={m.theirPhoto} name={m.theirName} size={36} />
                  </span>
                ))}
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-[13.5px] font-semibold tracking-tight text-slate-900 truncate">
                  {many ? `${matches.length} new connections` : first.theirName}
                </span>
                <span className="block text-xs text-slate-500 truncate mt-0.5">
                  {many ? `${first.theirName} and ${matches.length - 1} more` : 'You’re connected'}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-[#157A6E] text-white text-xs font-semibold px-3.5 py-2">{many ? 'View' : 'Say hello'}</span>
            </button>
            <button type="button" aria-label="Dismiss" onClick={() => { setHeld(false); onClear(); }}
              className="shrink-0 w-8 h-8 grid place-items-center rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition-colors">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
