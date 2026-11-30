'use client';

import '@/app/onboarding/onboarding.css';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiPut } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { track } from '@/lib/analytics';
import { canConnect } from '@/lib/profileStrength';
import OpportunityTags from '@/components/onboarding/OpportunityTags';
import StrengthMeter from '@/components/onboarding/StrengthMeter';
import type { User } from '@/lib/types';

// Asks for exactly what's still missing before Connect works, right where the
// user tapped Connect, then hands back to the caller to finish the connect.
// The server decides (PUT /api/me recomputes is_profile_complete); this sheet
// only guides.
type SheetProps = {
  open: boolean;
  onClose: () => void;
  onReady: () => void; // profile now complete: caller retries the connect
  targetName?: string | null;
};

// Mounted only while open, so every opening starts from a clean form.
export default function FinishProfileSheet(props: SheetProps) {
  return props.open ? <SheetBody {...props} /> : null;
}

function SheetBody({ onClose, onReady, targetName }: SheetProps) {
  const { user, setUser } = useAuth();
  const [picked, setPicked] = useState<string[]>([]);
  const [location, setLocation] = useState('');
  const [bio, setBio] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    track('finish_profile_sheet_open');
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const existing = useMemo(() => user?.interests ?? [], [user?.interests]);
  const needsInterests = existing.length < 3;
  const needsCity = !(user?.location && user.location.length > 0);
  const needsBio = !(user?.bio && user.bio.length >= 10);
  const hasPhoto = (user?.photos?.length ?? 0) >= 1;

  const preview = {
    photos: user?.photos ?? [],
    interests: [...existing, ...picked.filter(t => !existing.includes(t))],
    intent: user?.intent ?? null,
    name: user?.name ?? null,
    location: needsCity ? (location.trim() || null) : user?.location ?? null,
    bio: needsBio ? (bio.trim().length >= 10 ? bio.trim() : null) : user?.bio ?? null,
  };
  const ready = canConnect(preview);

  if (!user) return null;

  async function save() {
    setSaving(true); setError(null);
    try {
      const body: Record<string, unknown> = {};
      if (picked.length) body.interests = preview.interests;
      if (needsCity && location.trim()) body.location = location.trim();
      if (needsBio && bio.trim().length >= 10) body.bio = bio.trim();
      const updated = await apiPut<User>('/api/me', body);
      setUser({ ...user!, ...updated });
      if (updated.is_profile_complete) {
        track('finish_profile_sheet_done');
        onReady();
      } else {
        setError('Almost there. Add one more detail above to connect.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save. Please try again.');
    } finally { setSaving(false); }
  }

  const who = targetName ? targetName.split(' ')[0] : null;

  return (
    <div className="ob-sheet-backdrop" onClick={onClose}>
      <div className="ob-sheet" role="dialog" aria-modal="true" aria-labelledby="fps-title" onClick={e => e.stopPropagation()}>
        <div className="ob-sheet-grabber" aria-hidden="true" />
        <p className="ob-eyebrow">{who ? `Connect with ${who}` : 'Before you connect'}</p>
        <h2 id="fps-title" className="ob-title" style={{ fontSize: 22 }}>A couple of quick details</h2>
        <p className="ob-sub" style={{ marginBottom: 18 }}>
          {who
            ? `So ${who} knows who you are. It takes a few seconds, and you’ll stay right on this profile.`
            : 'So the people you reach out to know who you are. It takes a few seconds.'}
        </p>

        {!hasPhoto ? (
          <div className="ob-section">
            <p className="ob-help">You’ll need a profile photo first.</p>
            <Link href="/profile" className="ob-btn ob-btn-secondary">Add a photo in your profile</Link>
          </div>
        ) : (
          <>
            {needsInterests && (
              <div className="ob-section">
                <div className="ob-label">Your interests <small>{preview.interests.length >= 3 ? 'done' : `pick ${3 - preview.interests.length} more`}</small></div>
                <OpportunityTags selected={picked} onChange={setPicked} locked={existing} />
              </div>
            )}
            {needsCity && (
              <div className="ob-section">
                <label className="ob-label" htmlFor="fps-city">Your city</label>
                <input id="fps-city" className="ob-input" value={location} onChange={e => setLocation(e.target.value)} placeholder="e.g. Bengaluru" maxLength={100} autoComplete="address-level2" />
              </div>
            )}
            {needsBio && (
              <div className="ob-section">
                <label className="ob-label" htmlFor="fps-bio">One-line bio <small>optional</small></label>
                <input id="fps-bio" className="ob-input" value={bio} onChange={e => setBio(e.target.value)} placeholder="e.g. Designer helping SaaS teams ship faster" maxLength={180} />
              </div>
            )}
            <div className="ob-section"><StrengthMeter profile={preview} /></div>
          </>
        )}

        {error && <div className="ob-error" role="alert">{error}</div>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {hasPhoto && (
            <button type="button" className="ob-btn ob-btn-primary" onClick={save} disabled={!ready || saving}>
              {saving ? 'Saving…' : who ? `Save and connect with ${who}` : 'Save and connect'}
            </button>
          )}
          <button type="button" className="ob-link" onClick={onClose}>Keep browsing</button>
        </div>
      </div>
    </div>
  );
}
