'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiDelete, apiGet } from '@/lib/api';
import type { CirclePost } from '@/lib/types';

type FeedPage = { posts: CirclePost[]; hasMore: boolean; next_offset?: number; noLocation?: boolean; noCircles?: boolean };

// One circles feed: the main page and a single circle's page both use it. `query` is the part of
// /api/circles/feed that picks the feed (mode, tags, group_id); null means "nothing to load".
export function useCircleFeed(query: string | null) {
  const [posts, setPosts] = useState<CirclePost[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [empty, setEmpty] = useState<'noLocation' | 'noCircles' | null>(null);
  const run = useRef(0);     // newest feed asked for: a slow answer for the previous tab is dropped
  const offset = useRef(0);  // rows read on the server, not posts shown
  const busy = useRef(false);
  // First page of each feed already seen on this screen: going back to a tab or topic shows it at once
  // while a fresh copy loads. Dropped on any change to a post, so nothing edited or hidden comes back.
  const seenFeeds = useRef(new Map<string, { posts: CirclePost[]; offset: number; hasMore: boolean; empty: typeof empty }>());

  const load = useCallback(async (replace: boolean) => {
    if (query === null || (!replace && busy.current)) return;
    const id = replace ? ++run.current : run.current;
    busy.current = true;
    setMoreFailed(false);
    const known = replace ? seenFeeds.current.get(query) : undefined;
    if (known) {
      offset.current = known.offset;
      setPosts(known.posts); setHasMore(known.hasMore); setEmpty(known.empty); setStatus('ready');
    } else if (replace) setStatus('loading'); else setLoadingMore(true);
    try {
      const batch: CirclePost[] = [];
      let at = replace ? 0 : offset.current;
      let page: FeedPage;
      let tries = 0;
      // A stretch of hidden posts can come back empty with more behind it.
      do {
        page = await apiGet<FeedPage>(`/api/circles/feed?${query}&offset=${at}&limit=20`);
        at = page.next_offset ?? at + page.posts.length;
        batch.push(...page.posts);
      } while (!batch.length && page.hasMore && ++tries < 5);
      if (id !== run.current) return;
      offset.current = at;
      setHasMore(page.hasMore);
      const none = page.noLocation ? 'noLocation' : page.noCircles ? 'noCircles' : null;
      setEmpty(none);
      if (replace) seenFeeds.current.set(query, { posts: batch.filter(p => p.author), offset: at, hasMore: page.hasMore, empty: none });
      // New posts push older ones down between pages, so the same post can arrive twice.
      setPosts(prev => {
        const kept = replace ? [] : prev;
        const seen = new Set(kept.map(p => p.id));
        return [...kept, ...batch.filter(p => p.author && !seen.has(p.id))];
      });
      setStatus('ready');
    } catch {
      if (id !== run.current) return;
      if (!replace) setMoreFailed(true);
      else if (!known) { setPosts([]); setStatus('error'); }
    } finally {
      if (id === run.current) { busy.current = false; setLoadingMore(false); }
    }
  }, [query]);

  useEffect(() => { load(true); }, [load]);

  const reload = useCallback(() => { seenFeeds.current.clear(); load(true); }, [load]);
  const loadMore = useCallback(() => { if (hasMore) load(false); }, [hasMore, load]);
  const patch = useCallback((id: string, change: Partial<CirclePost>) => {
    seenFeeds.current.clear();
    setPosts(prev => prev.map(p => p.id === id ? { ...p, ...change } : p));
  }, []);
  // The server's list is now one shorter, so the next page starts one earlier. Reading a post twice is
  // harmless (load drops repeats); skipping one is not.
  const hide = useCallback((id: string) => {
    seenFeeds.current.clear();
    offset.current = Math.max(0, offset.current - 1);
    setPosts(prev => prev.filter(p => p.id !== id));
  }, []);
  const remove = useCallback(async (id: string) => {
    await apiDelete(`/api/circles/posts/${id}`);
    hide(id);
  }, [hide]);

  function onScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (hasMore && !moreFailed && status === 'ready' && el.scrollHeight - el.scrollTop - el.clientHeight < 400) loadMore();
  }

  return { posts, status, empty, hasMore, loadingMore, moreFailed, reload, loadMore, patch, hide, remove, onScroll };
}
