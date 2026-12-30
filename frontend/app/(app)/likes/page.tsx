'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/context/AuthContext';
import { useProfileDrawer } from '@/context/ProfileDrawerContext';
import Avatar from '@/components/ui/Avatar';
import MatchModal from '@/components/discover/MatchModal';
import MatchNotice, { useMatches } from '@/components/discover/MatchNotice';
import FinishProfileSheet from '@/components/discover/FinishProfileSheet';
import { canConnect } from '@/lib/profileStrength';
import { goToUpgrade } from '@/lib/upgrade';
import type { LikedMeResponse } from '@/lib/types';

export default function LikesPage() {
  const toast = useToast();
  const router = useRouter();
  const { user } = useAuth();
  const { openProfile, closeProfile } = useProfileDrawer();
  const [data, setData] = useState<LikedMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState<string | null>(null);
  const matches = useMatches();
  // Someone liked you: the best moment to finish a profile. Connect opens
  // the inline sheet instead of sending people away to /profile.
  const [finishFor, setFinishFor] = useState<string | null>(null);

  useEffect(() => {
    apiGet<LikedMeResponse>('/api/liked-me')
      .then(r => setData(r))
      .catch(() => toast('We couldn’t load this', 'error'))
      .finally(() => setLoading(false));
  }, [toast]);

  async function handleConnect(uid: string, skipCheck = false) {
    if (!skipCheck && user && !canConnect(user)) { closeProfile(); setFinishFor(uid); return; }
    setConnecting(uid);
    const target = data?.profiles?.find(p => p.id === uid);
    try {
      const res = await apiPost<{ match?: boolean; connectionId?: string | null }>('/api/connect', { userId: uid });
      track('connect_request', { source: 'likes' });
      if (res.match) track('match', { source: 'likes' });
      if (res.match) {
        matches.show({
          connectionId: res.connectionId ?? null,
          theirPhoto: target?.photos?.[0],
          theirName: target?.name ?? 'Someone',
        });
      } else {
        toast('Interest sent. You’ll hear if they connect back', 'success');
      }
      setData(prev => prev ? {
        ...prev,
        profiles: prev.profiles?.filter(p => p.id !== uid),
        count: Math.max(0, (prev.count ?? 1) - 1),
      } : prev);
      closeProfile();
    } catch (e) {
      const err = e as { message?: string; code?: string };
      const msg = err.message ?? '';
      // The API's code is on err.code; this used to search the message text
      // for it, which never matched, so these cases fell through to a toast.
      if (err.code === 'PROFILE_INCOMPLETE' || err.code === 'TRUST_TOO_LOW') {
        closeProfile();
        setFinishFor(uid);
      } else {
        toast(msg || 'Failed to connect', 'error');
      }
    } finally { setConnecting(null); }
  }

  const profiles = data?.profiles ?? [];
  // The API says premium_required whenever anyone ever liked you, even if none
  // of them are still waiting. Never sell a reveal of zero people.
  const showPaywall = !loading && !!data?.premium_required && (data.count ?? 0) > 0;

  useEffect(() => { if (showPaywall) track('paywall_view', { source: 'likes' }); }, [showPaywall]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>

      {/* Header */}
      <div className="screen-header">
        <h1>Connect</h1>
        {!loading && (data?.count ?? 0) > 0 && (
          <span style={{ background: 'var(--gold)', color: '#fff', borderRadius: 12, padding: '3px 10px', fontSize: 13, fontWeight: 700 }}>
            {data!.count}
          </span>
        )}
      </div>

      {/* Scrollable content */}
      <div style={{ flex: 1, overflowY: 'auto', paddingTop: 8 }}>

        {loading && (
          <div className="loading-center">
            <div className="spinner" />
          </div>
        )}

        {showPaywall && data && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '48px 24px' }}>
            <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--accent-lt)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </svg>
            </div>
            <h2 style={{ fontSize: 20, fontWeight: 700, color: 'var(--text)', marginBottom: 8 }}>
              {data.count ?? 0} {(data.count ?? 0) === 1 ? 'person' : 'people'} {(data.count ?? 0) === 1 ? 'wants' : 'want'} to connect with you
            </h2>
            <p style={{ fontSize: 14, color: 'var(--sub)', marginBottom: 24, maxWidth: 280, lineHeight: 1.55 }}>
              See who they are, and you can chat as soon as you connect back.
            </p>
            {(data.previews?.length ?? 0) > 0 && (
              <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 24px', width: '100%', maxWidth: 360, textAlign: 'left' }}>
                {data.previews!.map((p, i) => (
                  <li key={i} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 0' }}>
                    <div style={{ width: 56, height: 56, flexShrink: 0, borderRadius: '50%', overflow: 'hidden', background: 'var(--accent-lt)' }}>
                      {p.photo && <div style={{ filter: 'blur(5px)' }}><Avatar src={p.photo} name="?" size={56} /></div>}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div aria-hidden="true" style={{ width: 90 + (i * 37) % 60, height: 12, borderRadius: 6, background: 'var(--light)', marginBottom: 7 }} />
                      <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--primary)', lineHeight: 1.4 }}>{p.hint ?? 'Wants to connect with you'}</p>
                    </div>
                  </li>
                ))}
                {(data.count ?? 0) > data.previews!.length && (
                  <li style={{ fontSize: 14, color: 'var(--sub)', paddingTop: 8 }}>And {(data.count ?? 0) - data.previews!.length} more</li>
                )}
              </ul>
            )}
            <button
              onClick={() => goToUpgrade(router, 'likes')}
              style={{ padding: '14px 32px', borderRadius: 'var(--r-md)', background: 'var(--gold)', color: '#fff', fontSize: 15, fontWeight: 700, border: 'none', cursor: 'pointer', fontFamily: 'inherit', boxShadow: '0 8px 20px rgba(244,162,89,.3)' }}
            >
              See who they are
            </button>
          </div>
        )}

        {!loading && !showPaywall && profiles.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '48px 24px' }}>
            <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--light)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </svg>
            </div>
            <h3 style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>No requests yet</h3>
            <p style={{ fontSize: 14, color: 'var(--sub)' }}>Complete your profile and start connecting to get noticed</p>
          </div>
        )}

        {!loading && !showPaywall && profiles.length > 0 && (
          <>
            {profiles.map(profile => (
              <div
                key={profile.id}
                className="chat-row"
                onClick={() => openProfile(profile, {
                  onConnect: async () => { await handleConnect(profile.id); },
                })}
              >
                <div className="chat-av-wrap">
                  <Avatar src={profile.photos?.[0]} name={profile.name} size={56} />
                  {profile.is_online && <span className="chat-online" />}
                </div>
                <div className="chat-body">
                  <div className="chat-name-row">
                    <span className="chat-name font-bold text-slate-900">{profile.name}</span>
                  </div>
                  {profile.headline && (
                    <p className="chat-preview">{profile.headline}</p>
                  )}
                  {profile.matchScore != null && (
                    <p style={{ fontSize: 11, color: 'var(--primary)', fontWeight: 700, marginTop: 2 }}>
                      {profile.matchScore}% fit{profile.matchReasons?.[0] ? ` · ${profile.matchReasons[0]}` : ''}
                    </p>
                  )}
                </div>
                <button
                  onClick={e => { e.stopPropagation(); handleConnect(profile.id); }}
                  disabled={connecting === profile.id}
                  style={{
                    padding: '9px 16px', borderRadius: 'var(--r-sm)',
                    background: 'linear-gradient(135deg, var(--primary), var(--primary-2))',
                    color: 'white', fontSize: 13, fontWeight: 700,
                    border: 'none', cursor: connecting === profile.id ? 'not-allowed' : 'pointer',
                    flexShrink: 0, opacity: connecting === profile.id ? 0.6 : 1,
                    fontFamily: 'inherit',
                  }}
                >
                  {connecting === profile.id ? '…' : 'Connect'}
                </button>
              </div>
            ))}
          </>
        )}

      </div>

      <FinishProfileSheet
        open={!!finishFor}
        targetName={profiles.find(p => p.id === finishFor)?.name ?? null}
        onClose={() => setFinishFor(null)}
        onReady={() => { const uid = finishFor; setFinishFor(null); if (uid) handleConnect(uid, true); }}
      />

      <MatchNotice matches={matches.recent} paused={!!matches.full} onOpen={matches.openFull} onClear={matches.clearRecent} />
      <MatchModal
        open={!!matches.full}
        onClose={matches.closeFull}
        connectionId={matches.full?.connectionId ?? null}
        userId={user?.id}
        whyNowEnabled={user?.why_now_enabled}
        myPhoto={user?.photos?.[0]}
        myName={user?.name ?? 'You'}
        theirPhoto={matches.full?.theirPhoto}
        theirName={matches.full?.theirName ?? 'Someone'}
      />
    </div>
  );
}
