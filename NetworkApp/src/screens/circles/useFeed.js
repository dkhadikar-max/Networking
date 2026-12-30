import { useCallback, useEffect, useRef, useState } from 'react';
import api, { messageOf } from '../../utils/api';
import { isBlocked } from '../../utils/blocked';

// One list of posts, as on the website (frontend/lib/useCircleFeed.ts). `query` picks the feed; null loads nothing.
export function useFeed(query) {
  const [posts, setPosts] = useState([]), [status, setStatus] = useState('loading'); // loading | ready | error
  const [problem, setProblem] = useState(''), [more, setMore] = useState('no'); // no | yes | loading | failed
  const [none, setNone] = useState(null); // noLocation | noCircles
  const run = useRef(0), offset = useRef(0), busy = useRef(false);

  const load = useCallback(async (fresh, quiet) => {
    if (query === null || (!fresh && busy.current)) return;
    const id = fresh ? ++run.current : run.current; // a slow answer for the last feed is dropped
    busy.current = true;
    if (!fresh) setMore('loading'); else if (!quiet) { setStatus('loading'); setPosts([]); }
    try {
      const batch = [];
      let at = fresh ? 0 : offset.current, page, tries = 0;
      do { // a stretch of hidden posts can come back empty with more behind it
        page = (await api.get(`/api/circles/feed?${query}&offset=${at}&limit=20`)).data;
        at = page.next_offset ?? at + page.posts.length;
        batch.push(...page.posts);
      } while (!batch.length && page.hasMore && ++tries < 5);
      if (id !== run.current) return;
      offset.current = at;
      setNone(page.noLocation ? 'noLocation' : page.noCircles ? 'noCircles' : null);
      setPosts(old => { const kept = fresh ? [] : old, seen = new Set(kept.map(p => p.id)); return [...kept, ...batch.filter(p => p.author && !isBlocked(p.user_id) && !seen.has(p.id) && seen.add(p.id))]; });
      setMore(page.hasMore ? 'yes' : 'no');
      setStatus('ready');
    } catch (e) {
      if (id !== run.current) return;
      if (!fresh) setMore('failed'); else if (!quiet) { setProblem(messageOf(e)); setStatus('error'); }
    } finally { if (id === run.current) busy.current = false; }
  }, [query]);
  useEffect(() => { load(true); }, [load]);

  const reload = useCallback(quiet => load(true, quiet === true), [load]);
  const loadMore = useCallback(() => { if (more === 'yes') load(false); }, [more, load]);
  const retryMore = useCallback(() => load(false), [load]);
  const patch = useCallback((id, change) => setPosts(old => old.map(p => (p.id === id ? { ...p, ...change } : p))), []);
  // The server's list is now one shorter, so the next page starts one earlier.
  const hide = useCallback(id => { offset.current = Math.max(0, offset.current - 1); setPosts(old => old.filter(p => p.id !== id)); }, []);
  return { posts, status, problem, more, none, reload, loadMore, retryMore, patch, hide };
}
