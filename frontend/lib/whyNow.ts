'use client';

// Why Now: loading, device cache and draft hand-over for the seven-day match insight
// (server.js "WHY NOW"). One request per screen, no polling, and a failure only ever hides the insight.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import type { User, WhyNowInsight } from '@/lib/types';

const CACHE_PREFIX = 'byn_why_now:';
const OUTCOME_PREFIX = 'byn_why_now_outcome:';
const DAY_MS = 24 * 60 * 60 * 1000;

type InsightResponse = { insight: WhyNowInsight | null; ask_outcome: boolean };
export type ReportKind = 'company' | 'reason' | 'other';
export type ReportReason = 'wrong' | 'outdated' | 'other';
export type Outcome = 'outcome_met' | 'outcome_working' | 'outcome_not_yet' | 'outcome_not_fit';

// Storage can be unavailable (private mode, quota). It is only an optimisation, so errors are ignored.
function readCache(key: string): WhyNowInsight | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const insight = JSON.parse(raw) as WhyNowInsight;
    if (new Date(insight.expires_at).getTime() > Date.now()) return insight;
    localStorage.removeItem(key);
  } catch { /* unreadable: treat as not cached */ }
  return null;
}
function writeCache(key: string, insight: WhyNowInsight | null) {
  try {
    if (insight) localStorage.setItem(key, JSON.stringify(insight));
    else localStorage.removeItem(key);
    // Drop other matches' expired copies while we're here.
    for (const k of Object.keys(localStorage)) if (k.startsWith(CACHE_PREFIX)) readCache(k);
  } catch { /* see above */ }
}
/** Called on sign-out, so the next person on this device can't read the last one's matches. */
export function clearWhyNowCache() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
  } catch { /* see above */ }
}

// "Start with this" on the match screen opens the chat with an editable draft. Kept in memory, never in
// the URL, and handed over once.
const pendingDrafts = new Map<string, string>();
export function setPendingDraft(connectionId: string, text: string) { pendingDrafts.set(connectionId, text); }
export function takePendingDraft(connectionId: string): string | null {
  const text = pendingDrafts.get(connectionId) ?? null;
  pendingDrafts.delete(connectionId);
  return text;
}

// The question asked after a match (WhyNowPrompt). When to ask again is remembered on this device only.
const PROMPT_PREFIX = 'byn_why_now_prompt:';
export function promptDue(userId: string): boolean {
  try { return !(Number(localStorage.getItem(PROMPT_PREFIX + userId)) > Date.now()); } catch { return true; }
}
export function snoozePrompt(userId: string, days: number) {
  try { localStorage.setItem(PROMPT_PREFIX + userId, String(Date.now() + days * DAY_MS)); } catch { /* may be asked again */ }
}
/** News over 90 days old is no longer shown (why-now.js UPDATE_MAX_AGE_DAYS), so it is worth asking again. */
export function companyNewsWanted(user: User): boolean {
  const date = user.company_update?.date;
  return !date || Date.now() - Date.parse(date + 'T00:00:00Z') > 90 * DAY_MS;
}
type PromptDraft = { form: { now: string; company: string; news: string; link: string; date: string }; newsOpen: boolean };
/** Unsaved answers, in memory only. */
export const promptDraft = new Map<string, PromptDraft>();

/** Adds one to a daily total. Nothing about who tapped is stored. */
export function countWhyNow(metric: 'start_with_this' | Outcome) {
  apiPost('/api/why-now/count', { metric }).catch(() => {});
}

type Options = {
  connectionId: string | null;
  userId: string | undefined;
  enabled: boolean;
  /** When the match was made, if known: saves a request for chats with nothing to show. */
  matchedAt?: string;
};

export function useWhyNow({ connectionId, userId, enabled, matchedAt }: Options) {
  const id = enabled && connectionId && userId ? `${userId}:${connectionId}` : null;
  const cached = useMemo(() => (id ? readCache(CACHE_PREFIX + id) : null), [id]);
  const [loaded, setLoaded] = useState<{ id: string; insight: WhyNowInsight | null; askOutcome: boolean } | null>(null);
  const [outcomeDone, setOutcomeDone] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !connectionId) return;
    let cancelled = false;
    const age = matchedAt ? Date.now() - new Date(matchedAt).getTime() : 0;
    let answered = false;
    try { answered = !!localStorage.getItem(OUTCOME_PREFIX + id); } catch { /* ask again */ }
    const nothingToAsk = (age >= 7 * DAY_MS && age < 14 * DAY_MS) || age >= 45 * DAY_MS || (age >= 14 * DAY_MS && answered);

    const request: Promise<InsightResponse> = nothingToAsk
      ? Promise.resolve({ insight: null, ask_outcome: false })
      : apiGet<InsightResponse>(`/api/connections/${connectionId}/insight${cached ? '?seen=1' : ''}`);
    request.then(r => {
      if (cancelled) return;
      writeCache(CACHE_PREFIX + id, r.insight);
      setLoaded({ id, insight: r.insight, askOutcome: r.ask_outcome && !answered });
    }).catch((e: { status?: number }) => {
      if (cancelled) return;
      // Refused (blocked, removed, switched off): forget it. Anything else is a hiccup: keep the saved copy.
      const refused = e?.status === 403 || e?.status === 404;
      if (refused) writeCache(CACHE_PREFIX + id, null);
      setLoaded({ id, insight: refused ? null : cached, askOutcome: false });
    });
    return () => { cancelled = true; };
  }, [id, connectionId, cached, matchedAt]);

  const current = loaded && loaded.id === id ? loaded : null;

  const report = useCallback(async (kind: ReportKind, reason: ReportReason) => {
    if (!id || !connectionId) return;
    const r = await apiPost<{ insight: WhyNowInsight | null }>(`/api/connections/${connectionId}/insight/report`, { kind, reason });
    writeCache(CACHE_PREFIX + id, r.insight);
    setLoaded({ id, insight: r.insight, askOutcome: false });
  }, [id, connectionId]);

  const answerOutcome = useCallback((outcome: Outcome | null) => {
    if (!id) return;
    // Remembered on this device only; the server keeps a daily total and nothing else.
    try { localStorage.setItem(OUTCOME_PREFIX + id, '1'); } catch { /* may be asked again */ }
    if (outcome) countWhyNow(outcome);
    setOutcomeDone(id);
  }, [id]);

  return {
    insight: current ? current.insight : cached,
    /** True once we know whether there is an insight (at once when the feature is off). */
    settled: !id || !!current || !!cached,
    askOutcome: !!current?.askOutcome && outcomeDone !== id,
    report,
    answerOutcome,
  };
}
