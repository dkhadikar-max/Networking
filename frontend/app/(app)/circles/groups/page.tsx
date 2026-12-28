'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AnimatePresence } from 'framer-motion';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useToast } from '@/components/ui/Toast';
import CreateGroupModal from '@/components/circles/CreateGroupModal';
import GroupTile from '@/components/circles/GroupTile';
import FinishProfileSheet from '@/components/discover/FinishProfileSheet';
import { FeedMessage, PostSkeletons } from '@/components/circles/FeedList';
import { IconBack } from '@/components/ui/BynIcons';
import type { CircleGroup } from '@/lib/types';

type Lists = { mine: CircleGroup[]; invites: CircleGroup[]; open: CircleGroup[] };

export default function CircleGroupsPage() {
  const router = useRouter();
  const toast = useToast();
  const [lists, setLists] = useState<Lists | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [finishProfile, setFinishProfile] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [m, all] = await Promise.all([
        apiGet<{ groups: CircleGroup[]; invites?: CircleGroup[] }>('/api/circle-groups?mine=true'),
        apiGet<{ groups: CircleGroup[] }>('/api/circle-groups'),
      ]);
      const invites = m.invites ?? [];
      setLists({ mine: m.groups, invites, open: all.groups.filter(g => !g.my_role && !invites.some(i => i.id === g.id)) });
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function join(g: CircleGroup) {
    setBusyId(g.id);
    try {
      await apiPost(`/api/circle-groups/${g.id}/join`, {});
      track('circle_join', { privacy: g.privacy });
      router.push(`/circles/groups/${g.id}`);
    } catch (e) {
      if ((e as { code?: string }).code === 'PROFILE_INCOMPLETE') setFinishProfile(true);
      else toast(e instanceof Error ? e.message : 'Failed to join', 'error');
      setBusyId(null);
    }
  }

  async function decline(g: CircleGroup) {
    setBusyId(g.id);
    try {
      await apiPost(`/api/circle-groups/${g.id}/decline`, {});
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not decline', 'error');
    } finally {
      setBusyId(null);
    }
  }

  const needle = search.trim().toLowerCase();
  const match = (g: CircleGroup) => !needle || `${g.name} ${g.description ?? ''}`.toLowerCase().includes(needle);

  const section = (title: string, groups: CircleGroup[], actions: (g: CircleGroup) => React.ReactNode) => {
    const shown = groups.filter(match);
    return shown.length > 0 && (
      <section>
        <h2 className="circles-section">{title}</h2>
        {shown.map(g => (
          <div key={g.id} className="circle-row">
            <Link href={`/circles/groups/${g.id}`} className="circle-row-main">
              <GroupTile name={g.name} />
              <span className="circle-row-text">
                <strong>{g.name}</strong>
                {g.description && <span className="circle-row-desc">{g.description}</span>}
                <span className="circle-row-meta">
                  {g.privacy === 'private' && 'Private · '}{g.member_count} {g.member_count === 1 ? 'member' : 'members'}
                  {!!g.posts_this_week && ` · ${g.posts_this_week} ${g.posts_this_week === 1 ? 'post' : 'posts'} this week`}
                </span>
              </span>
            </Link>
            {actions(g)}
          </div>
        ))}
      </section>
    );
  };

  const total = lists ? lists.mine.length + lists.invites.length + lists.open.length : 0;
  const found = lists ? [...lists.mine, ...lists.invites, ...lists.open].some(match) : false;

  return (
    <div className="circles-wrap">
      <div className="circles-header">
        <div className="circles-header-title">
          <Link href="/circles" className="circle-icon-btn" aria-label="Back to the feed"><IconBack size={20} /></Link>
          <h1 className="circles-title font-display">Find circles</h1>
        </div>
        <button type="button" className="circle-btn circle-btn-primary" onClick={() => setCreating(true)}>+ Create</button>
      </div>

      <div className="circles-feed">
        {total > 5 && (
          <div className="circles-search">
            <input type="search" className="circle-field" placeholder="Search circles" aria-label="Search circles" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        )}
        {failed ? (
          <FeedMessage title="Could not load circles"><button type="button" className="circle-btn circle-btn-primary" onClick={load}>Try again</button></FeedMessage>
        ) : !lists ? <PostSkeletons /> : total === 0 ? (
          <FeedMessage title="No circles yet" sub="Start one around a topic you care about, then invite your connections.">
            <button type="button" className="circle-btn circle-btn-primary" onClick={() => setCreating(true)}>Create a circle</button>
          </FeedMessage>
        ) : !found ? <FeedMessage title="No circle matches your search" /> : (
          <>
            {section('Invitations', lists.invites, g => (
              <span className="circle-confirm-actions">
                <button type="button" className="circle-btn" disabled={busyId === g.id} onClick={() => decline(g)}>Decline</button>
                <button type="button" className="circle-btn circle-btn-primary" disabled={busyId === g.id} onClick={() => join(g)}>Join</button>
              </span>
            ))}
            {section('Your circles', lists.mine, () => null)}
            {section('Open to join', lists.open, g => (
              <button type="button" className="circle-btn" disabled={busyId === g.id} onClick={() => join(g)}>{busyId === g.id ? 'Joining…' : 'Join'}</button>
            ))}
          </>
        )}
      </div>

      <AnimatePresence>
        {creating && (
          <CreateGroupModal onClose={() => setCreating(false)} onDone={id => { setCreating(false); router.push(`/circles/groups/${id}?invite=1`); }} />
        )}
      </AnimatePresence>
      <FinishProfileSheet open={finishProfile} onClose={() => setFinishProfile(false)} onReady={() => setFinishProfile(false)} />
    </div>
  );
}
