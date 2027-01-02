'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import type { CircleNotification, User } from '@/lib/types';
import { IconClose } from '@/components/ui/BynIcons';

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

type Props = {
  onClose: () => void;
  onAllRead: () => void;
};

export default function NotificationPanel({ onClose, onAllRead }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [notifs, setNotifs] = useState<CircleNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [marking, setMarking] = useState(false);
  const { user, setUser } = useAuth();
  const [answering, setAnswering] = useState(false);

  // The weekly company news reminder: keep the news, update it in Edit profile, or take it off.
  async function answerNews(action: 'keep' | 'remove' | 'update') {
    if (answering) return;
    if (action === 'update') { onClose(); router.push('/profile?edit=1'); return; }
    setAnswering(true);
    try {
      const r = await apiPost<{ ok: true; user?: User }>('/api/notifications/news-reminder', { action });
      if (r.user) setUser(r.user);
      const rest = notifs.filter(n => n.type !== 'news_reminder');
      setNotifs(rest);
      if (!rest.some(n => !n.read)) onAllRead();
      toast(action === 'remove' ? 'Company news removed' : 'Kept as it is', 'success');
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : 'That didn’t save. Please try again', 'error');
    } finally { setAnswering(false); }
  }

  // Bug 4 fix: track error state and expose it in the UI
  function load() {
    setLoading(true);
    setError(false);
    apiGet<{ notifications: CircleNotification[] }>('/api/notifications')
      .then(d => setNotifs(d.notifications ?? []))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }

  // Initial load: state already starts as loading / no error, so only the async results set state.
  useEffect(() => {
    let cancelled = false;
    apiGet<{ notifications: CircleNotification[] }>('/api/notifications')
      .then(d => { if (!cancelled) setNotifs(d.notifications ?? []); })
      .catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // Bug 8 fix: toast on markAllRead failure
  async function markAllRead() {
    if (marking) return;
    setMarking(true);
    try {
      await apiPatch('/api/notifications/read', {});
      setNotifs(prev => prev.map(n => ({ ...n, read: true })));
      onAllRead();
    } catch {
      toast('Failed to mark notifications as read', 'error');
    } finally {
      setMarking(false);
    }
  }

  function goToProfile(actorId: string | null, e: React.MouseEvent) {
    e.stopPropagation();
    if (!actorId) return;
    onClose();
    router.push(`/profile/${actorId}`);
  }

  // Where each notification can be acted on: interest in your post is about the person (their profile
  // has Connect), a like is about the post, an invitation is about the circle.
  function openNotif(n: CircleNotification) {
    if (n.type === 'news_reminder') { if (!n.ref_text) answerNews('update'); return; } // answered with its buttons
    onClose();
    if (n.type === 'circle_invite') router.push(n.ref_id ? `/circles/groups/${n.ref_id}` : '/circles/groups');
    else if (n.type === 'circle_collaborate' && n.actor_id) router.push(`/profile/${n.actor_id}`);
    else router.push(n.ref_id ? `/circles?post=${encodeURIComponent(n.ref_id)}` : '/circles');
  }

  const hasUnread = notifs.some(n => !n.read);

  return (
    // Overlay IS the container — panel is flex child so align-items:flex-end works
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      className="notif-overlay"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="notif-panel" role="dialog" aria-label="Notifications" onClick={e => e.stopPropagation()}>
        {/* Drag handle */}
        <div className="notif-drag-handle" />

        <div className="notif-panel-header">
          <span className="notif-panel-title">Notifications</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {hasUnread && (
              <button className="notif-mark-read-btn" onClick={markAllRead} disabled={marking}>
                Mark all read
              </button>
            )}
            <button className="notif-close-btn" onClick={onClose} aria-label="Close">
              <IconClose size={14} strokeWidth={2.5} />
            </button>
          </div>
        </div>

        <div className="notif-list">
          {loading && (
            <div className="notif-empty">
              <div className="w-6 h-6 rounded-full border-2 border-[var(--primary)] border-t-transparent animate-spin" />
            </div>
          )}

          {/* Bug 4 fix: show error state with retry */}
          {!loading && error && (
            <div className="notif-empty">
              <div className="notif-empty-title">Could not load notifications</div>
              <button
                onClick={load}
                style={{ marginTop: 8, padding: '8px 20px', borderRadius: 'var(--r-lg)', background: 'var(--primary)', color: 'white', border: 'none', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Retry
              </button>
            </div>
          )}

          {!loading && !error && notifs.length === 0 && (
            <div className="notif-empty">
              <div className="notif-empty-title">No notifications yet</div>
              <div className="notif-empty-sub">
                Interest in your posts, invitations to circles and your weekly company news reminder show up here.
              </div>
            </div>
          )}

          {!loading && !error && notifs.map(n => {
            if (n.type === 'news_reminder') {
              const company = user?.company_name || 'your company';
              const btn = { padding: '6px 12px', borderRadius: 10, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', border: '1px solid var(--primary)' } as const;
              return (
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                <div key={n.id} className={`notif-item${n.read ? '' : ' unread'}`} onClick={() => openNotif(n)}>
                  <div className="notif-avatar" aria-hidden="true">{company.slice(0, 1).toUpperCase()}</div>
                  <div className="notif-content">
                    <div className="notif-actor">
                      <span className="notif-actor-name">{n.ref_text ? `Is your ${company} news still relevant?` : `Any news at ${company} this week?`}</span>
                    </div>
                    {n.ref_text
                      ? <div className="notif-excerpt" style={{ whiteSpace: 'normal' }}>&ldquo;{n.ref_text}&rdquo; is what people you connect with see.</div>
                      : <div className="notif-excerpt" style={{ whiteSpace: 'normal' }}>People you connect with see it for seven days.</div>}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {n.ref_text ? (
                        <>
                          <button type="button" disabled={answering} style={{ ...btn, background: 'var(--primary)', color: 'white' }} onClick={e => { e.stopPropagation(); answerNews('keep'); }}>Still relevant</button>
                          <button type="button" disabled={answering} style={{ ...btn, background: 'white', color: 'var(--primary)' }} onClick={e => { e.stopPropagation(); answerNews('update'); }}>Update</button>
                          <button type="button" disabled={answering} style={{ ...btn, background: 'white', color: 'var(--muted)', borderColor: 'var(--border, #e2e8f0)' }} onClick={e => { e.stopPropagation(); answerNews('remove'); }}>Remove</button>
                        </>
                      ) : (
                        <>
                          <button type="button" disabled={answering} style={{ ...btn, background: 'var(--primary)', color: 'white' }} onClick={e => { e.stopPropagation(); answerNews('update'); }}>Add news</button>
                          <button type="button" disabled={answering} style={{ ...btn, background: 'white', color: 'var(--muted)', borderColor: 'var(--border, #e2e8f0)' }} onClick={e => { e.stopPropagation(); answerNews('keep'); }}>Not now</button>
                        </>
                      )}
                    </div>
                    <div className="notif-time">{timeAgo(n.created_at)}</div>
                  </div>
                </div>
              );
            }
            const initials = n.actor_name
              ? n.actor_name.split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()
              : '?';

            return (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
              <div key={n.id} className={`notif-item${n.read ? '' : ' unread'}`} onClick={() => openNotif(n)}>
                {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                <div
                  className="notif-avatar"
                  onClick={e => goToProfile(n.actor_id, e)}
                  title={`View ${n.actor_name ?? 'profile'}`}
                >
                  {n.actor_photo
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={n.actor_photo} alt={n.actor_name ?? ''} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
                    : initials}
                </div>
                <div className="notif-content">
                  <div className="notif-actor">
                    {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                    <span
                      className="notif-actor-name"
                      onClick={e => goToProfile(n.actor_id, e)}
                    >
                      {n.actor_name ?? 'Someone'}
                    </span>
                    <span className="notif-action"> {n.type === 'circle_like' ? 'liked your post' : n.type === 'circle_invite' ? 'invited you to a circle' : 'wants to collaborate on your post'}</span>
                  </div>
                  {n.ref_text && (
                    <div className="notif-excerpt">{n.type === 'circle_invite' ? n.ref_text : <>&ldquo;{n.ref_text}&rdquo;</>}</div>
                  )}
                  <div className="notif-time">{timeAgo(n.created_at)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
