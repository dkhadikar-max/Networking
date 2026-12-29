'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AnimatePresence } from 'framer-motion';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useCircleFeed } from '@/lib/useCircleFeed';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/context/AuthContext';
import ComposePost from '@/components/circles/ComposePost';
import CreateGroupModal from '@/components/circles/CreateGroupModal';
import FeedList, { FeedMessage, PostSkeletons } from '@/components/circles/FeedList';
import GroupMembersPanel from '@/components/circles/GroupMembersPanel';
import GroupTile from '@/components/circles/GroupTile';
import InviteSheet from '@/components/circles/InviteSheet';
import FinishProfileSheet from '@/components/discover/FinishProfileSheet';
import { IconBack } from '@/components/ui/BynIcons';
import type { CircleGroup } from '@/lib/types';

export default function CircleGroupPage() {
  return <Suspense><CircleGroupDetail /></Suspense>;
}

function CircleGroupDetail() {
  const groupId = String(useParams().id);
  const router = useRouter();
  const justCreated = useSearchParams().get('invite') === '1';
  const toast = useToast();
  const { user } = useAuth();

  const [group, setGroup] = useState<CircleGroup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'compose' | 'members' | 'invite' | 'edit' | null>(justCreated ? 'invite' : null);
  const [busy, setBusy] = useState(false);
  const [finishProfile, setFinishProfile] = useState(false);

  const isMember = !!group?.my_role;
  const canRead = !!group && (isMember || group.privacy === 'public');
  const feed = useCircleFeed(canRead ? `group_id=${groupId}` : null);

  const list = useRef<HTMLDivElement>(null);
  const showNewest = () => { list.current?.scrollTo(0, 0); feed.reload(); };

  const loadGroup = useCallback(async () => {
    try {
      setGroup(await apiGet<CircleGroup>(`/api/circle-groups/${groupId}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Circle not found');
    }
  }, [groupId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { loadGroup(); }, [loadGroup]);

  function closeSheet() {
    setSheet(null);
    if (justCreated) router.replace(`/circles/groups/${groupId}`); // so a reload doesn't reopen it
  }

  async function join() {
    setBusy(true);
    try {
      await apiPost(`/api/circle-groups/${groupId}/join`, {});
      track('circle_join', { privacy: group?.privacy ?? 'public' });
      await loadGroup();
    } catch (e) {
      if ((e as { code?: string }).code === 'PROFILE_INCOMPLETE') setFinishProfile(true);
      else toast(e instanceof Error ? e.message : 'Failed to join', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    setBusy(true);
    try {
      await apiPost(`/api/circle-groups/${groupId}/decline`, {});
      router.push('/circles/groups');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not decline', 'error');
      setBusy(false);
    }
  }

  const header = (
    <div className="circles-header">
      <div className="circles-header-title">
        <Link href="/circles" className="circle-icon-btn" aria-label="Back to Circles"><IconBack size={20} /></Link>
        <h1 className="circles-title font-display">{group?.name ?? 'Circle'}</h1>
      </div>
      {isMember && <button type="button" className="circle-btn circle-btn-primary" onClick={() => setSheet('compose')}>+ Post</button>}
    </div>
  );

  if (!group) {
    return (
      <div className="circles-wrap">
        {header}
        <div className="circles-feed">
          {error ? <FeedMessage title={error}><Link href="/circles/groups" className="circle-btn circle-btn-primary">Find circles</Link></FeedMessage> : <PostSkeletons />}
        </div>
      </div>
    );
  }

  const members = `${group.member_count} ${group.member_count === 1 ? 'member' : 'members'}`;
  const canInvite = group.my_role === 'admin' || (isMember && group.privacy === 'public');

  return (
    <div className="circles-wrap">
      {header}
      <div className="circles-feed" ref={list} onScroll={feed.onScroll}>
        <section className="circle-about">
          <div className="circle-about-top">
            <GroupTile name={group.name} size={52} />
            <div className="circle-row-text">
              <span className="circle-row-meta">{group.privacy === 'private' ? 'Private circle' : 'Public circle'} · {members}</span>
              {group.description ? <p>{group.description}</p> : group.my_role === 'admin' && <button type="button" className="circle-link-btn" onClick={() => setSheet('edit')}>Add a description</button>}
            </div>
          </div>
          {isMember ? (
            <div className="circle-confirm-actions">
              {canInvite && <button type="button" className="circle-btn" onClick={() => setSheet('invite')}>Invite</button>}
              <button type="button" className="circle-btn" onClick={() => setSheet('members')}>Members</button>
              {group.my_role === 'admin' && <button type="button" className="circle-btn" onClick={() => setSheet('edit')}>Edit</button>}
            </div>
          ) : (
            <>
              {group.invited && <p className="circle-hint">You’ve been invited to this circle.{group.privacy === 'private' && ' Join to read its posts.'}</p>}
              <div className="circle-confirm-actions">
                {group.invited && <button type="button" className="circle-btn" onClick={decline} disabled={busy}>Decline</button>}
                <button type="button" className="circle-btn circle-btn-primary" onClick={join} disabled={busy}>{busy ? 'One moment…' : 'Join circle'}</button>
              </div>
            </>
          )}
        </section>

        {canRead && (
          <FeedList
            feed={feed}
            showGroup={false}
            empty={
              <FeedMessage title="No posts yet" sub={isMember ? 'Start with an introduction: what you do and what you need.' : 'Join to write the first one.'}>
                {isMember && <button type="button" className="circle-btn circle-btn-primary" onClick={() => setSheet('compose')}>Write a post</button>}
              </FeedMessage>
            }
          />
        )}
      </div>

      <AnimatePresence>
        {sheet === 'compose' && <ComposePost key="compose" onClose={closeSheet} onPosted={showNewest} groupId={groupId} groupName={group.name} />}
        {sheet === 'invite' && canInvite && <InviteSheet key="invite" group={group} onClose={closeSheet} />}
        {sheet === 'edit' && <CreateGroupModal key="edit" group={group} onClose={closeSheet} onDone={() => { closeSheet(); loadGroup(); }} />}
        {sheet === 'members' && <GroupMembersPanel key="members" group={group} myUserId={user?.id} onClose={closeSheet} onLeft={() => router.push('/circles/groups')} onChanged={loadGroup} />}
      </AnimatePresence>
      <FinishProfileSheet open={finishProfile} onClose={() => setFinishProfile(false)} onReady={() => setFinishProfile(false)} />
    </div>
  );
}
