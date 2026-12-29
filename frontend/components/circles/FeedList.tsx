'use client';

import type { ReactNode } from 'react';
import type { useCircleFeed } from '@/lib/useCircleFeed';
import CirclePostCard from './CirclePostCard';

export function FeedMessage({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="circles-empty">
      <div className="circles-empty-title">{title}</div>
      {sub && <div className="circles-empty-sub">{sub}</div>}
      {children}
    </div>
  );
}

export function PostSkeletons() {
  return (
    <div role="status" aria-label="Loading posts">
      {[0, 1, 2].map(i => (
        <div key={i} className="circle-post circle-skeleton" aria-hidden="true">
          <div className="circle-post-author"><span className="sk sk-face" /><span className="sk-lines"><span className="sk" style={{ width: '40%' }} /><span className="sk" style={{ width: '65%' }} /></span></div>
          <span className="sk" style={{ width: '95%' }} /><span className="sk" style={{ width: '70%' }} />
        </div>
      ))}
    </div>
  );
}

// The posts of a feed with its loading, error and end states. `empty` is shown when it has none.
export default function FeedList({ feed, empty, skipId, showGroup }: { feed: ReturnType<typeof useCircleFeed>; empty: ReactNode; skipId?: string | null; showGroup?: boolean }) {
  if (feed.status === 'loading' && !feed.posts.length) return <PostSkeletons />;
  if (feed.status === 'error') {
    return <FeedMessage title="Could not load posts"><button type="button" className="circle-btn circle-btn-primary" onClick={feed.reload}>Try again</button></FeedMessage>;
  }
  const shown = feed.posts.filter(p => p.id !== skipId);
  if (!shown.length && !feed.hasMore) return skipId && feed.posts.length ? null : <>{empty}</>;
  return (
    <div className={feed.status === 'loading' ? 'circles-switching' : undefined} aria-busy={feed.status === 'loading'}>
      {shown.map(post => (
        <CirclePostCard key={post.id} post={post} onPatch={feed.patch} onRemove={feed.remove} onHide={feed.hide} showGroup={showGroup} />
      ))}
      <div className="circles-end">
        {feed.loadingMore ? <span role="status">Loading more…</span>
          : feed.hasMore ? <button type="button" className="circle-btn" onClick={feed.loadMore}>{feed.moreFailed ? 'Could not load more. Try again' : 'Load more'}</button>
          : 'You’re all caught up'}
      </div>
    </div>
  );
}
