'use client';

import { useState } from 'react';
import { apiPatch, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useToast } from '@/components/ui/Toast';
import FinishProfileSheet from '@/components/discover/FinishProfileSheet';
import type { CircleGroup } from '@/lib/types';
import CircleSheet from './CircleSheet';

const PRIVACY = [
  ['public', 'Public', 'Anyone on BYN can find it, read it and join.'],
  ['private', 'Private', 'Hidden. Only people an admin invites can join and read.'],
] as const;

// Creates a circle, or edits the name and description of `group`.
export default function CreateGroupModal({ group, onClose, onDone }: { group?: CircleGroup; onClose: () => void; onDone: (id: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const [privacy, setPrivacy] = useState<'public' | 'private'>('public');
  const [saving, setSaving] = useState(false);
  const [finishProfile, setFinishProfile] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    const body = { name: name.trim(), description: description.trim() };
    try {
      if (group) {
        await apiPatch(`/api/circle-groups/${group.id}`, body);
        toast('Circle updated', 'success');
        onDone(group.id);
      } else {
        const res = await apiPost<{ id: string }>('/api/circle-groups', { ...body, privacy });
        track('circle_create', { privacy });
        onDone(res.id);
      }
    } catch (err) {
      if ((err as { code?: string }).code === 'PROFILE_INCOMPLETE') setFinishProfile(true);
      else toast(err instanceof Error ? err.message : 'Could not save this circle', 'error');
      setSaving(false);
    }
  }

  if (finishProfile) return <FinishProfileSheet open onClose={() => setFinishProfile(false)} onReady={() => setFinishProfile(false)} />;

  return (
    <CircleSheet
      title={group ? 'Edit circle' : 'Create a circle'}
      onClose={onClose}
      footer={<button type="submit" form="circle-form" className="compose-post-btn" disabled={!name.trim() || saving}>{saving ? 'Saving…' : group ? 'Save' : 'Create circle'}</button>}
    >
      <form id="circle-form" onSubmit={submit}>
        <label className="compose-section-label compose-block-label" htmlFor="circle-name">Name</label>
        <input id="circle-name" className="circle-field" placeholder="e.g. Bangalore founders" value={name} onChange={e => setName(e.target.value)} maxLength={60} autoFocus />
        <label className="compose-section-label compose-block-label" htmlFor="circle-desc">What it’s for <span className="compose-optional">(optional)</span></label>
        <textarea id="circle-desc" className="circle-field" rows={3} placeholder="Who should join, and what should they post?" value={description} onChange={e => setDescription(e.target.value)} maxLength={300} />
        {!group && (
          <fieldset className="circle-privacy">
            <legend className="compose-section-label">Who can join</legend>
            {PRIVACY.map(([key, label, sub]) => (
              <label key={key} className={privacy === key ? 'selected' : ''}>
                <input type="radio" name="privacy" checked={privacy === key} onChange={() => setPrivacy(key)} />
                <span><strong>{label}</strong><span>{sub}</span></span>
              </label>
            ))}
            <p className="circle-hint">You can’t change this later.</p>
          </fieldset>
        )}
      </form>
    </CircleSheet>
  );
}
