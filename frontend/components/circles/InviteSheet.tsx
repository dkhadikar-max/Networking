'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useToast } from '@/components/ui/Toast';
import Avatar from '@/components/ui/Avatar';
import type { CircleGroup, CirclePerson } from '@/lib/types';
import CircleSheet from './CircleSheet';

type Invitable = CirclePerson & { invited: boolean };

export default function InviteSheet({ group, onClose }: { group: CircleGroup; onClose: () => void }) {
  const toast = useToast();
  const [people, setPeople] = useState<Invitable[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    apiGet<{ people: Invitable[] }>(`/api/circle-groups/${group.id}/invitable`)
      .then(d => { if (live) setPeople(d.people); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [group.id]);

  async function invite(p: Invitable) {
    setBusyId(p.id);
    try {
      await apiPost(`/api/circle-groups/${group.id}/invite`, { userId: p.id });
      track('circle_invite', { privacy: group.privacy });
      setPeople(prev => prev && prev.map(x => x.id === p.id ? { ...x, invited: true } : x));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not send the invitation', 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <CircleSheet title={`Invite to ${group.name}`} onClose={onClose}>
      {failed ? <p className="circle-hint">Could not load your connections. Close this and try again.</p>
        : !people ? <p className="circle-hint" role="status">Loading your connections…</p>
        : !people.length ? <p className="circle-hint">You can invite people you’re connected with. None of your connections are left to invite right now.</p>
        : (
          <ul className="circle-people">
            {people.map(p => (
              <li key={p.id}>
                <Avatar src={p.photo} name={p.name} size={38} />
                <div className="circle-person-text"><strong>{p.name}</strong>{p.headline && <span>{p.headline}</span>}</div>
                <button type="button" className={`circle-btn ${p.invited ? 'circle-btn-done' : 'circle-btn-primary'}`} disabled={p.invited || busyId === p.id} onClick={() => invite(p)}>
                  {p.invited ? 'Invited' : 'Invite'}
                </button>
              </li>
            ))}
          </ul>
        )}
    </CircleSheet>
  );
}
