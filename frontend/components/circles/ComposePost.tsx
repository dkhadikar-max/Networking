'use client';

import { useEffect, useRef, useState } from 'react';
import { CIRCLE_TAGS, type CircleGroup, type CircleTag, type LinkPreview } from '@/lib/types';
import { apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import FinishProfileSheet from '@/components/discover/FinishProfileSheet';
import CircleSheet from './CircleSheet';
import LinkPreviewCard from './LinkPreviewCard';
import { wordCount } from './CirclePostCard';

type Meta = Partial<Record<'looking_for' | 'building' | 'current_goal' | 'open_to' | 'industry' | 'skill_level' | 'location' | 'timeline', string>>;
type Draft = { text: string; tags: CircleTag[]; meta: Meta };

const STARTERS: { label: string; text: string; tag: CircleTag }[] = [
  { label: 'Find a co-founder', text: 'Looking for a co-founder to build ', tag: 'Collab' },
  { label: 'Get feedback', text: 'I’d like feedback on ', tag: 'Seeking' },
  { label: 'Hire', text: 'Hiring a ', tag: 'Hiring' },
  { label: 'Share progress', text: 'This week I ', tag: 'Progress' },
];
const DETAILS: [keyof Meta, string, string][] = [
  ['open_to', 'Open to', 'e.g. part-time, equity'],
  ['current_goal', 'Current goal', 'e.g. 10 paying customers'],
  ['industry', 'Industry', 'e.g. fintech'],
  ['skill_level', 'Skill level', 'e.g. senior'],
  ['location', 'Location', 'e.g. Pune or remote'],
  ['timeline', 'Timeline', 'e.g. next 2 months'],
];

// A half-written post survives closing the sheet, a reload or a failed send. This device only, and kept
// per member: on a shared computer the next person to sign in must not see it.
const draftKey = (userId?: string) => `byn_circle_draft_${userId ?? ''}`;
function readDraft(userId?: string): Draft {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(userId)) || 'null');
    if (d && typeof d.text === 'string') {
      return { text: d.text, tags: (Array.isArray(d.tags) ? d.tags : []).filter((t: CircleTag) => CIRCLE_TAGS.includes(t)), meta: d.meta && typeof d.meta === 'object' ? d.meta : {} };
    }
  } catch { /* no storage: start empty */ }
  return { text: '', tags: [], meta: {} };
}
function writeDraft(userId: string | undefined, d: Draft | null) {
  try { if (d) localStorage.setItem(draftKey(userId), JSON.stringify(d)); else localStorage.removeItem(draftKey(userId)); } catch { /* nothing to keep it in */ }
}
const asUrl = (raw: string) => /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;

type Props = {
  onClose: () => void;
  onPosted: (groupId: string | null) => void;
  groupId?: string;       // fixed: opened from inside a circle
  groupName?: string;
  myCircles?: CircleGroup[]; // otherwise the author can choose one of these
};

export default function ComposePost({ onClose, onPosted, groupId, groupName, myCircles = [] }: Props) {
  const { user } = useAuth();
  const toast = useToast();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<Draft>(() => readDraft(user?.id));
  const [restored, setRestored] = useState(!!draft.text.trim());
  const [target, setTarget] = useState(groupId ?? '');
  const [linkUrl, setLinkUrl] = useState('');
  const [link, setLink] = useState<LinkPreview | null>(null);
  const [fetchingLink, setFetchingLink] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showDetails, setShowDetails] = useState(() => DETAILS.some(([k]) => draft.meta[k]));
  const [finishProfile, setFinishProfile] = useState(false);

  const { text, tags, meta } = draft;
  const words = wordCount(text);
  const blocker = !text.trim() ? 'Write something to post' : words > 250 ? 'Keep it under 250 words' : !tags.length ? 'Pick at least one topic' : null;

  const blank = !text.trim() && !tags.length && !Object.values(meta).some(v => v?.trim());
  useEffect(() => { writeDraft(user?.id, blank ? null : draft); }, [user?.id, draft, blank]);
  useEffect(() => { textRef.current?.focus(); }, []);

  const setMeta = (key: keyof Meta, value: string) => setDraft(d => ({ ...d, meta: { ...d.meta, [key]: value } }));
  const toggleTag = (tag: CircleTag) => setDraft(d => ({
    ...d, tags: d.tags.includes(tag) ? d.tags.filter(t => t !== tag) : d.tags.length < 3 ? [...d.tags, tag] : d.tags,
  }));

  function applyStarter(s: typeof STARTERS[number]) {
    setDraft(d => ({ ...d, text: s.text, tags: d.tags.includes(s.tag) || d.tags.length >= 3 ? d.tags : [...d.tags, s.tag] }));
    textRef.current?.focus();
  }

  async function fetchPreview() {
    if (!linkUrl.trim() || fetchingLink) return;
    setFetchingLink(true);
    try {
      setLink(await apiPost<LinkPreview>('/api/circles/link-preview', { url: asUrl(linkUrl) }));
      setLinkUrl('');
    } catch {
      toast('No preview for this link. It will still be added to your post', 'info');
    } finally {
      setFetchingLink(false);
    }
  }

  async function submit() {
    if (blocker || submitting) return;
    let url: string | null = link?.url ?? null;
    if (!url && linkUrl.trim()) {
      try { url = new URL(asUrl(linkUrl)).href; } catch { toast('That link doesn’t look right', 'error'); return; }
    }
    setSubmitting(true);
    try {
      await apiPost('/api/circles/posts', {
        text: text.trim(),
        tags,
        structured_meta: Object.fromEntries(Object.entries(meta).filter(([, v]) => v?.trim())),
        links: url ? [url] : [],
        group_id: target || undefined,
      });
      track('circle_post', { in_circle: !!target, has_ask: !!meta.looking_for?.trim() });
      writeDraft(user?.id, null);
      const name = groupName ?? myCircles.find(g => g.id === target)?.name;
      toast(name ? `Posted to ${name}` : 'Posted', 'success');
      onPosted(target || null);
      onClose();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'PROFILE_INCOMPLETE' || code === 'TRUST_TOO_LOW') setFinishProfile(true);
      else toast(e instanceof Error ? e.message : 'Failed to post', 'error');
      setSubmitting(false);
    }
  }

  // The draft is saved, so the profile sheet can take over and hand back.
  if (finishProfile) {
    return <FinishProfileSheet open onClose={() => setFinishProfile(false)} onReady={() => setFinishProfile(false)} />;
  }

  return (
    <CircleSheet
      title={groupName ? `Post to ${groupName}` : 'New post'}
      onClose={onClose}
      footer={
        <>
          {blocker && !submitting && <p className="circle-hint" style={{ textAlign: 'center' }}>{blocker}</p>}
          <button type="button" className="compose-post-btn" onClick={submit} disabled={!!blocker || submitting}>
            {submitting ? 'Posting…' : 'Post'}
          </button>
        </>
      }
    >
      {!groupId && myCircles.length > 0 && (
        <label className="compose-target">
          <span>Post to</span>
          <select value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">Everyone on BYN</option>
            {myCircles.map(g => <option key={g.id} value={g.id}>{g.name}{g.privacy === 'private' ? ' (private)' : ''}</option>)}
          </select>
        </label>
      )}

      {restored ? (
        <p className="circle-hint">
          Your unfinished post is back.{' '}
          <button type="button" className="circle-link-btn" onClick={() => { setDraft({ text: '', tags: [], meta: {} }); setRestored(false); textRef.current?.focus(); }}>Start over</button>
        </p>
      ) : !text.trim() && (
        <div className="compose-tags-grid" style={{ marginBottom: 10 }}>
          {STARTERS.map(s => <button key={s.label} type="button" className="compose-tag-btn" onClick={() => applyStarter(s)}>{s.label}</button>)}
        </div>
      )}

      <textarea
        ref={textRef}
        className="compose-textarea"
        aria-label="Your post"
        placeholder="What do you need, or what are you working on? Say what you can offer in return."
        value={text}
        onChange={e => setDraft(d => ({ ...d, text: e.target.value }))}
      />
      {words > 200 && <div className={`compose-word-count${words > 250 ? ' over' : ''}`}>{words}/250 words</div>}

      <label className="compose-section-label compose-block-label" htmlFor="compose-looking">Who are you looking for? <span className="compose-optional">(optional)</span></label>
      <input
        id="compose-looking" className="circle-field" maxLength={200} placeholder="e.g. React developer, angel investor"
        value={meta.looking_for ?? ''} onChange={e => setMeta('looking_for', e.target.value)}
      />
      <p className="circle-hint">People with matching skills see your post higher in their feed.</p>

      <div className="compose-section-label">Topics <span className="compose-optional">(1 to 3)</span></div>
      <div className="compose-tags-grid">
        {CIRCLE_TAGS.map(tag => {
          const on = tags.includes(tag);
          return (
            <button key={tag} type="button" className={`compose-tag-btn${on ? ' selected' : ''}`} aria-pressed={on} disabled={!on && tags.length >= 3} onClick={() => toggleTag(tag)}>
              {tag}
            </button>
          );
        })}
      </div>

      <label className="compose-section-label compose-block-label" htmlFor="compose-link">Link <span className="compose-optional">(optional)</span></label>
      {link ? (
        <div style={{ position: 'relative' }}>
          <LinkPreviewCard preview={link} />
          <button type="button" className="compose-link-remove" onClick={() => setLink(null)}>Remove</button>
        </div>
      ) : (
        <div className="compose-link-row">
          <input
            id="compose-link" className="circle-field" inputMode="url" placeholder="yourproduct.com" value={linkUrl}
            onChange={e => setLinkUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); fetchPreview(); } }}
          />
          <button type="button" className="circle-btn" onClick={fetchPreview} disabled={!linkUrl.trim() || fetchingLink}>{fetchingLink ? 'Loading…' : 'Preview'}</button>
        </div>
      )}

      {showDetails ? (
        <div className="compose-meta-grid">
          <label className="compose-detail compose-detail-wide"><span>Building</span>
            <input className="circle-field" maxLength={200} placeholder="e.g. an invoicing tool for freelancers" value={meta.building ?? ''} onChange={e => setMeta('building', e.target.value)} />
          </label>
          {DETAILS.map(([key, label, ph]) => (
            <label key={key} className="compose-detail"><span>{label}</span>
              <input className="circle-field" maxLength={200} placeholder={ph} value={meta[key] ?? ''} onChange={e => setMeta(key, e.target.value)} />
            </label>
          ))}
        </div>
      ) : (
        <button type="button" className="circle-link-btn" style={{ marginTop: 14 }} onClick={() => setShowDetails(true)}>Add details like timeline or location</button>
      )}
    </CircleSheet>
  );
}
