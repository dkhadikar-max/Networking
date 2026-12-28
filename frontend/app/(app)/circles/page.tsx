'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { type CircleGroup, type CircleTag, type CirclePost } from '@/lib/types';
import { apiGet, apiDelete } from '@/lib/api';
import { useCircleFeed } from '@/lib/useCircleFeed';
import CirclePostCard from '@/components/circles/CirclePostCard';
import FeedList, { FeedMessage } from '@/components/circles/FeedList';
import ComposePost from '@/components/circles/ComposePost';
import TopicFilter from '@/components/circles/TopicFilter';
import GroupTile from '@/components/circles/GroupTile';
import NotificationBell from '@/components/ui/NotificationBell';

type FeedMode = 'for-you' | 'circles' | 'near-me' | 'all';

const MODES: { key: FeedMode; label: string }[] = [
  { key: 'for-you', label: 'For you' },
  { key: 'circles', label: 'My circles' },
  { key: 'near-me', label: 'Near me' },
  { key: 'all',     label: 'Latest' },
];

// useSearchParams needs a Suspense boundary to prerender.
export default function CirclesPage() {
  return <Suspense><Circles /></Suspense>;
}

function Circles() {
  const router = useRouter();
  const pinnedId = useSearchParams().get('post');
  const [tag, setTag] = useState<CircleTag | null>(null);
  const [mode, setMode] = useState<FeedMode>('for-you');
  const [composing, setComposing] = useState(false);
  const [mine, setMine] = useState<{ groups: CircleGroup[]; invites: CircleGroup[] } | null>(null);

  const feed = useCircleFeed(`mode=${mode}${tag ? `&tags=${encodeURIComponent(tag)}` : ''}`);
  const { reload } = feed;

  // Another feed starts at its top, not where the last one was scrolled to.
  const list = useRef<HTMLDivElement>(null);
  const toTop = useCallback(() => { list.current?.scrollTo(0, 0); }, []); // braces: Chrome's scrollTo returns a promise, which React would call as this effect's clean-up
  useEffect(toTop, [toTop, mode, tag]);

  useEffect(() => {
    let live = true;
    apiGet<{ groups: CircleGroup[]; invites?: CircleGroup[] }>('/api/circle-groups?mine=true')
      .then(d => { if (live) setMine({ groups: d.groups, invites: d.invites ?? [] }); })
      .catch(() => { if (live) setMine({ groups: [], invites: [] }); });
    return () => { live = false; };
  }, []);

  // A new post is newest, not necessarily top of "For you": show it where the author will see it.
  const handlePosted = useCallback((groupId: string | null) => {
    if (groupId) { router.push(`/circles/groups/${groupId}`); return; }
    toTop();
    if (mode === 'all' && !tag) reload(); else { setTag(null); setMode('all'); }
  }, [mode, tag, reload, router, toTop]);

  const compose = <button type="button" className="circle-btn circle-btn-primary" onClick={() => setComposing(true)}>Write a post</button>;
  const empty = feed.empty === 'noLocation' ? (
    <FeedMessage title="Add your city" sub="We need it to show posts from people near you.">
      <Link href="/profile" className="circle-btn circle-btn-primary">Open your profile</Link>
    </FeedMessage>
  ) : feed.empty === 'noCircles' ? (
    <FeedMessage title="You’re not in a circle yet" sub="Circles are small groups around one topic. Join one and its posts show here.">
      <Link href="/circles/groups" className="circle-btn circle-btn-primary">Find circles</Link>
    </FeedMessage>
  ) : (
    <FeedMessage
      title={tag ? `No ${tag} posts yet` : mode === 'near-me' ? 'No posts near you yet' : 'No posts yet'}
      sub="Say what you need or what you’re working on. People who can help will raise a hand."
    >{compose}</FeedMessage>
  );

  return (
    <div className="circles-wrap">
      <div className="circles-header">
        <h1 className="circles-title font-display">Circles</h1>
        <div className="circles-header-actions">
          <NotificationBell />
          <button type="button" className="circle-btn circle-btn-primary" onClick={() => setComposing(true)}>+ Post</button>
        </div>
      </div>

      <div className="circles-feed" ref={list} onScroll={feed.onScroll}>
        <nav className="circles-strip" aria-label="Your circles">
          {mine?.invites.map(g => (
            <Link key={g.id} href={`/circles/groups/${g.id}`} className="circles-strip-item invited"><GroupTile name={g.name} size={28} /><span>{g.name}</span><em>Invited</em></Link>
          ))}
          {mine?.groups.map(g => (
            <Link key={g.id} href={`/circles/groups/${g.id}`} className="circles-strip-item"><GroupTile name={g.name} size={28} /><span>{g.name}</span></Link>
          ))}
          <Link href="/circles/groups" className="circles-strip-item find">Find circles</Link>
        </nav>

        <div className="circles-filters">
          <div className="circles-mode-bar" role="group" aria-label="Which posts">
            {MODES.map(m => (
              <button key={m.key} type="button" className={`circles-mode-btn${mode === m.key ? ' active' : ''}`} aria-pressed={mode === m.key} onClick={() => setMode(m.key)}>
                {mode === m.key && <motion.span layoutId="circles-mode-pill" className="circles-mode-pill-bg" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
                <span className="circles-mode-btn-label">{m.label}</span>
              </button>
            ))}
            <TopicFilter value={tag} onChange={setTag} />
          </div>
        </div>

        {pinnedId && <PinnedPost key={pinnedId} id={pinnedId} onClose={() => router.replace('/circles')} />}
        <FeedList feed={feed} empty={empty} skipId={pinnedId} />
      </div>

      <AnimatePresence>
        {composing && <ComposePost onClose={() => setComposing(false)} onPosted={handlePosted} myCircles={mine?.groups} />}
      </AnimatePresence>
    </div>
  );
}

// The post a notification or shared link points at, on top of the feed wherever it really sits.
function PinnedPost({ id, onClose }: { id: string; onClose: () => void }) {
  const [post, setPost] = useState<CirclePost | null>(null);
  const [failed, setFailed] = useState<'gone' | 'error' | null>(null);
  useEffect(() => {
    let live = true;
    apiGet<{ post: CirclePost }>(`/api/circles/posts/${encodeURIComponent(id)}`)
      .then(d => { if (live) setPost(d.post); })
      .catch(e => { if (live) setFailed((e as { status?: number }).status === 404 ? 'gone' : 'error'); });
    return () => { live = false; };
  }, [id]);

  if (!post && !failed) return null;
  return (
    <section className="circles-pinned" aria-label="Linked post">
      <div className="circles-pinned-head">
        <span>{post ? 'Linked post' : failed === 'gone' ? 'This post is no longer available, or it’s in a private circle.' : 'Could not load the linked post.'}</span>
        <button type="button" className="circle-link-btn" onClick={onClose}>{post ? 'Close' : 'Dismiss'}</button>
      </div>
      {post && (
        <CirclePostCard
          post={post}
          onPatch={(_, change) => setPost(p => p && { ...p, ...change })}
          onRemove={async pid => { await apiDelete(`/api/circles/posts/${pid}`); onClose(); }}
          onHide={onClose}
        />
      )}
    </section>
  );
}
