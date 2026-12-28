'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence } from 'framer-motion';
import { useAuth } from '@/context/AuthContext';
import { apiPatch, apiPost } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import Avatar from '@/components/ui/Avatar';
import { formatIntent } from '@/lib/intent';
import type { CirclePost } from '@/lib/types';
import LinkPreviewCard from './LinkPreviewCard';
import CollaborateSheet from './CollaborateSheet';
import ConfirmRow from './ConfirmRow';
import { useOpenMember } from './useOpenMember';
import { IconVerified, IconMore, IconChat, IconConnect } from '@/components/ui/BynIcons';

// The two answers a reader scans for first get their own block; the rest are chips.
const MAIN_META = [
  ['looking_for', 'Looking for', 'ask'],
  ['building', 'Building', 'build'],
  ['open_to', 'Open to', 'ask'],
  ['current_goal', 'Goal', 'build'],
] as const;
const CHIP_META = [
  ['industry', 'Industry'],
  ['skill_level', 'Skill level'],
  ['location', 'Location'],
  ['timeline', 'Timeline'],
] as const;
const REPORT_REASONS = ['Spam or selling', 'Harassment or hate', 'Scam or false claims', 'Not appropriate here'];

export function timeAgo(iso: string): string {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function wordCount(t: string) {
  return t.trim().split(/\s+/).filter(Boolean).length;
}

// Web addresses in the text become links. Everything stays text: nothing is inserted as HTML.
function PostText({ text }: { text: string }) {
  return (
    <p className="circle-post-body">
      {text.split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g).map((part, i) => i % 2
        ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow">{part.replace(/^https?:\/\/(www\.)?/, '')}</a>
        : part)}
    </p>
  );
}

type Props = {
  post: CirclePost;
  onPatch: (id: string, change: Partial<CirclePost>) => void;
  onRemove: (id: string) => Promise<void>; // deletes on the server
  onHide: (id: string) => void;            // drops it from this list only
  showGroup?: boolean;
};

export default function CirclePostCard({ post, onPatch, onRemove, onHide, showGroup = true }: Props) {
  const { user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const openMember = useOpenMember();
  const { author, text, tags, structured_meta: meta, links, created_at } = post;

  const [mountedAt] = useState(() => Date.now()); // impure, so read once outside render
  const [panel, setPanel] = useState<'edit' | 'delete' | 'report' | 'web' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editText, setEditText] = useState(text);
  const [saving, setSaving] = useState(false);
  const [liking, setLiking] = useState(false);
  const [collaborating, setCollaborating] = useState(false);
  const [showInterested, setShowInterested] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', onKey); };
  }, [menuOpen]);

  if (!author) return null;

  const isOwn = user?.id === post.user_id;
  // 30-minute edit window, measured at mount (the server enforces the real limit).
  const canEdit = isOwn && mountedAt - new Date(created_at).getTime() < 30 * 60 * 1000;
  // Same conditions as POST /public-opt-in in server.js
  const canShowOnWeb = isOwn && post.group?.privacy === 'public' && (post.public_opt_in || wordCount(text) >= 15);
  const editWords = wordCount(editText);
  const main = MAIN_META.filter(([k]) => meta?.[k]?.trim());
  const chips = CHIP_META.filter(([k]) => meta?.[k]?.trim());
  const interested = post.interested ?? [];

  function choose(next: typeof panel) { setMenuOpen(false); setEditText(text); setPanel(next); }

  async function handleLike() {
    if (liking) return;
    setLiking(true);
    const before = { liked_by_me: post.liked_by_me, like_count: post.like_count };
    onPatch(post.id, { liked_by_me: !before.liked_by_me, like_count: before.like_count + (before.liked_by_me ? -1 : 1) });
    try {
      const res = await apiPost<{ liked: boolean; likeCount: number }>(`/api/circles/posts/${post.id}/like`, {});
      onPatch(post.id, { liked_by_me: res.liked, like_count: res.likeCount });
    } catch (e) {
      onPatch(post.id, before);
      toast(e instanceof Error ? e.message : 'Failed to like post', 'error');
    } finally {
      setLiking(false);
    }
  }

  async function handleSave() {
    if (!editText.trim() || editWords > 250 || saving) return;
    setSaving(true);
    try {
      await apiPatch(`/api/circles/posts/${post.id}`, { text: editText.trim() });
      onPatch(post.id, { text: editText.trim() });
      setPanel(null);
      toast('Post updated', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to update', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    try {
      await onRemove(post.id);
      toast('Post deleted', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not delete post', 'error');
    }
  }

  async function handleReport(reason: string) {
    try {
      await apiPost(`/api/circles/posts/${post.id}/report`, { reason });
      toast('Reported. You won’t see this post again', 'success');
      onHide(post.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not send the report', 'error');
    }
  }

  async function setOnWeb(on: boolean) {
    try {
      await apiPost(`/api/circles/posts/${post.id}/public-opt-${on ? 'in' : 'out'}`, {});
      onPatch(post.id, { public_opt_in: on });
      setPanel(null);
      toast(on ? 'A preview goes live in about 3 days' : 'Removed from the web', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change this', 'error');
    }
  }

  async function copyLink() {
    setMenuOpen(false);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/circles?post=${encodeURIComponent(post.id)}`);
      toast('Link copied. Members can open it', 'success');
    } catch {
      toast('Could not copy the link', 'error');
    }
  }

  return (
    <article className="circle-post" aria-label={`Post by ${author.name}`}>
      <div className="circle-post-author">
        <button type="button" className="circle-post-person" onClick={() => openMember(author.id)} aria-label={`Open ${author.name}’s profile`}>
          <Avatar src={author.photos?.[0]} name={author.name} size={42} />
          <span className="circle-post-identity">
            <span className="circle-post-name">
              {author.name}
              {author.verification?.status === 'verified' && <span title="Verified" className="circle-post-verified"><IconVerified size={15} /></span>}
            </span>
            {(author.headline || author.intent) && <span className="circle-post-headline">{author.headline || formatIntent(author.intent)}</span>}
          </span>
        </button>
        <time className="circle-post-time" dateTime={created_at} title={new Date(created_at).toLocaleString('en-IN')}>{timeAgo(created_at)}</time>
        <div className="circle-menu-wrap" ref={menuRef}>
          <button type="button" className="circle-icon-btn" onClick={() => setMenuOpen(o => !o)} aria-label="Post options" aria-expanded={menuOpen}>
            <IconMore size={18} />
          </button>
          {menuOpen && (
            <div className="circle-menu">
              <button type="button" onClick={copyLink}>Copy link</button>
              {canEdit && <button type="button" onClick={() => choose('edit')}>Edit</button>}
              {canShowOnWeb && <button type="button" onClick={() => choose('web')}>{post.public_opt_in ? 'Remove from the web' : 'Show on the web'}</button>}
              {!isOwn && <button type="button" onClick={() => choose('report')}>Report</button>}
              {post.can_delete && <button type="button" className="danger" onClick={() => choose('delete')}>Delete</button>}
            </div>
          )}
        </div>
      </div>

      {showGroup && post.group && (
        <Link href={`/circles/groups/${post.group.id}`} className="circle-post-group">in {post.group.name}</Link>
      )}

      {panel === 'edit' ? (
        <div>
          <textarea className="circle-field" rows={5} value={editText} onChange={e => setEditText(e.target.value)} aria-label="Edit your post" autoFocus />
          <div className="circle-edit-actions">
            <span className={`compose-word-count${editWords > 250 ? ' over' : ''}`}>{editWords}/250 words</span>
            <div className="circle-confirm-actions">
              <button type="button" className="circle-btn" onClick={() => setPanel(null)}>Cancel</button>
              <button type="button" className="circle-btn circle-btn-primary" onClick={handleSave} disabled={!editText.trim() || editWords > 250 || saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      ) : <PostText text={text} />}

      {main.length > 0 && (
        <dl className="circle-asks">
          {main.map(([key, label, tone]) => (
            <div key={key} className={`circle-ask circle-ask-${tone}`}>
              <dt>{label}</dt>
              <dd>{meta[key]}</dd>
            </div>
          ))}
        </dl>
      )}

      {links.map(lp => <LinkPreviewCard key={lp.url} preview={lp} />)}

      {(tags.length > 0 || chips.length > 0) && (
        <div className="circle-tags">
          {tags.map(tag => <span key={tag} className="circle-tag">{tag}</span>)}
          {chips.map(([key, label]) => <span key={key} className="circle-chip"><strong>{label}:</strong> {meta[key]}</span>)}
        </div>
      )}

      {panel === 'delete' && (
        <ConfirmRow
          question={isOwn ? 'Delete this post? This cannot be undone.' : `Delete ${author.name}’s post from this circle?`}
          action="Delete" onConfirm={handleDelete} onCancel={() => setPanel(null)}
        />
      )}
      {panel === 'web' && (
        <ConfirmRow
          question={post.public_opt_in
            ? 'Remove the public preview? Search engines may keep a copy for a while.'
            : 'Show a short preview on the public web, with your first name and the circle’s name? Contact details are removed. It goes live in about 3 days and you can take it down any time.'}
          action={post.public_opt_in ? 'Remove' : 'Show it'} onConfirm={() => setOnWeb(!post.public_opt_in)} onCancel={() => setPanel(null)}
        />
      )}
      {panel === 'report' && (
        <div className="circle-confirm" role="group" aria-label="Report this post">
          <span>What’s wrong with this post?</span>
          <div className="circle-confirm-actions">
            {REPORT_REASONS.map(r => <button key={r} type="button" className="circle-btn" onClick={() => handleReport(r)}>{r}</button>)}
            <button type="button" className="circle-link-btn" onClick={() => setPanel(null)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="circle-actions-row">
        {!isOwn && (post.connection_id ? (
          <button type="button" className="circle-btn circle-btn-primary" onClick={() => router.push(`/chat/${post.connection_id}`)}>
            <IconChat size={15} /> Message
          </button>
        ) : (
          <button type="button" className={`circle-btn ${post.interest_sent ? 'circle-btn-done' : 'circle-btn-primary'}`} onClick={() => setCollaborating(true)}>
            <IconConnect size={15} /> {post.interest_sent ? 'Interest sent' : 'I’m interested'}
          </button>
        ))}

        {isOwn ? (post.like_count > 0 && (
          <span className="circle-like-count-self">{post.like_count} {post.like_count === 1 ? 'like' : 'likes'}</span>
        )) : (
          <button type="button" className={`circle-like-btn${post.liked_by_me ? ' liked' : ''}`} onClick={handleLike} disabled={liking} aria-pressed={post.liked_by_me} aria-label={`Like, ${post.like_count}`}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill={post.liked_by_me ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
            </svg>
            <span className="tabular-nums">{post.like_count > 0 ? post.like_count : 'Like'}</span>
          </button>
        )}

        {isOwn && (interested.length > 0 ? (
          <button type="button" className="circle-interested" onClick={() => setShowInterested(s => !s)} aria-expanded={showInterested}>
            <span className="circle-faces">{interested.slice(0, 3).map(p => <Avatar key={p.id} src={p.photo} name={p.name} size={24} />)}</span>
            {interested.length} {interested.length === 1 ? 'person' : 'people'} interested
          </button>
        ) : <span className="circle-hint">People who are interested will show here.</span>)}
      </div>

      {isOwn && showInterested && interested.length > 0 && (
        <ul className="circle-people">
          {interested.map(p => (
            <li key={p.id}>
              <Avatar src={p.photo} name={p.name} size={36} />
              <div className="circle-person-text"><strong>{p.name}</strong>{p.headline && <span>{p.headline}</span>}</div>
              <button type="button" className="circle-btn" onClick={() => openMember(p.id)}>View</button>
            </li>
          ))}
        </ul>
      )}

      <AnimatePresence>
        {collaborating && (
          <CollaborateSheet post={post} onClose={() => setCollaborating(false)} onSent={() => onPatch(post.id, { interest_sent: true })} />
        )}
      </AnimatePresence>
    </article>
  );
}
