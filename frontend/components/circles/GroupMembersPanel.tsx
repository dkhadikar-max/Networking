'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import Avatar from '@/components/ui/Avatar';
import type { CircleGroup, CircleGroupMember } from '@/lib/types';
import CircleSheet from './CircleSheet';
import ConfirmRow from './ConfirmRow';
import { useOpenMember } from './useOpenMember';

type Props = { group: CircleGroup; myUserId?: string; onClose: () => void; onLeft: () => void; onChanged: () => void };

export default function GroupMembersPanel({ group, myUserId, onClose, onLeft, onChanged }: Props) {
  const toast = useToast();
  const openMember = useOpenMember();
  const [members, setMembers] = useState<CircleGroupMember[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null); // a member id, or 'exit'
  const isAdmin = group.my_role === 'admin';
  const isCreator = myUserId === group.creator_id;

  const load = useCallback(async () => {
    try {
      setMembers((await apiGet<{ members: CircleGroupMember[] }>(`/api/circle-groups/${group.id}/members`)).members);
      setFailed(false);
    } catch { setFailed(true); }
  }, [group.id]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  async function act(userId: string, action: 'promote' | 'demote' | 'remove') {
    setBusyId(userId);
    try {
      await apiPost(`/api/circle-groups/${group.id}/members/${userId}/${action}`, {});
      setConfirm(null);
      await load();
      if (action === 'remove') onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not change this', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function exit() {
    try {
      if (isCreator) await apiDelete(`/api/circle-groups/${group.id}`);
      else await apiPost(`/api/circle-groups/${group.id}/leave`, {});
      toast(isCreator ? 'Circle deleted' : 'You left the circle', 'success');
      onLeft();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not do that', 'error');
    }
  }

  return (
    <CircleSheet
      title="Members"
      onClose={onClose}
      footer={confirm === 'exit' ? (
        <ConfirmRow
          question={isCreator ? `Delete ${group.name} and every post in it? This cannot be undone.` : group.member_count === 1 ? 'You’re the last member, so leaving deletes this circle and its posts.' : `Leave ${group.name}?`}
          action={isCreator ? 'Delete circle' : 'Leave'} onConfirm={exit} onCancel={() => setConfirm(null)}
        />
      ) : <button type="button" className="circle-btn circle-btn-quiet-danger" onClick={() => setConfirm('exit')}>{isCreator ? 'Delete circle' : 'Leave circle'}</button>}
    >
      {failed ? <button type="button" className="circle-btn" onClick={load}>Could not load members. Try again</button>
        : !members ? <p className="circle-hint" role="status">Loading members…</p> : (
          <ul className="circle-people">
            {members.map(m => m.user && (
              <li key={m.user_id}>
                <button type="button" className="circle-post-person" onClick={() => { onClose(); openMember(m.user_id); }}>
                  <Avatar src={m.user.photos?.[0]} name={m.user.name} size={38} />
                  <span className="circle-person-text">
                    <strong>{m.user.name}{m.user_id === myUserId && ' (you)'}</strong>
                    <span>{m.user_id === group.creator_id ? 'Creator' : m.role === 'admin' ? 'Admin' : m.user.headline || 'Member'}</span>
                  </span>
                </button>
                {isAdmin && m.user_id !== myUserId && m.user_id !== group.creator_id && (confirm === m.user_id ? (
                  <ConfirmRow question={`Remove ${m.user.name}?`} action="Remove" onConfirm={() => act(m.user_id, 'remove')} onCancel={() => setConfirm(null)} />
                ) : (
                  <span className="circle-confirm-actions">
                    <button type="button" className="circle-btn" disabled={busyId === m.user_id} onClick={() => act(m.user_id, m.role === 'admin' ? 'demote' : 'promote')}>
                      {m.role === 'admin' ? 'Remove as admin' : 'Make admin'}
                    </button>
                    <button type="button" className="circle-btn circle-btn-quiet-danger" onClick={() => setConfirm(m.user_id)}>Remove</button>
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
    </CircleSheet>
  );
}
