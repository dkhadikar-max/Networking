/* eslint-disable @next/next/no-img-element */
'use client';

import { useState } from 'react';
import { apiUpload } from '@/lib/api';
import { shrinkPhoto } from '@/lib/shrinkPhoto';
import type { User } from '@/lib/types';
import OpportunityTags from './OpportunityTags';
import StrengthMeter from './StrengthMeter';
import { IconCamera } from './icons';

export type ProfileSubmit = {
  location?: string;
  interests: string[];
  bio?: string;
  working_on?: string;
  profession?: string;
  company_name?: string;
};
export type HelpAnswer = NonNullable<User['can_help']>;

interface Props {
  onNext: (data: ProfileSubmit, help: HelpAnswer | null) => void;
  onPhotos: (photos: string[]) => void;
  loading: boolean;
  // From the signed-in user, so a resumed session shows what's already there.
  name?: string | null;
  intent?: string | null;
  existingPhoto?: string | null;
  initialLocation?: string | null;
  initialInterests?: string[];
  initialRole?: string | null;
  initialCompany?: string | null;
  initialWorkingOn?: string | null;
  initialHelp?: User['can_help'];
}

export default function ProfileCompletion({ onNext, onPhotos, loading, name, intent, existingPhoto, initialLocation, initialInterests = [], initialRole, initialCompany, initialWorkingOn, initialHelp }: Props) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(existingPhoto ?? null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [location, setLocation] = useState(initialLocation ?? '');
  const [interests, setInterests] = useState<string[]>(initialInterests);
  const [moreOpen, setMoreOpen] = useState(false);
  const [bio, setBio] = useState('');
  const [workingOn, setWorkingOn] = useState(initialWorkingOn ?? '');
  const [helpTopic, setHelpTopic] = useState(initialHelp?.topic ?? '');
  const [role, setRole] = useState(initialRole ?? '');
  const [company, setCompany] = useState(initialCompany ?? '');

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setPhotoError(null);
    try {
      const small = await shrinkPhoto(file);
      setPreviewUrl(small.preview); // on screen at once, while it uploads
      const fd = new FormData();
      fd.append('photo', small.file);
      const res = await apiUpload<{ url: string; photos: string[] }>('/api/me/photos', fd);
      setPhotoUrl(res.url);
      onPhotos(res.photos);
    } catch {
      setPreviewUrl(null);
      setPhotoError('That upload didn’t work. Try another photo (JPG or PNG).');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  const shownPhoto = previewUrl ?? photoUrl;
  const topic = helpTopic.trim();
  const bioTrim = bio.trim();
  const bioTooShort = bioTrim.length > 0 && bioTrim.length < 10;

  // What the meter scores: exactly what will be saved, plus name/intent already on the account.
  const preview = {
    photos: photoUrl ? [photoUrl] : [],
    interests,
    intent: intent ?? null,
    name: name ?? null,
    location: location.trim() || null,
    bio: bioTrim.length >= 10 ? bioTrim : null,
  };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!photoUrl) { setPhotoError('Add a photo to continue. It’s the one thing we need.'); return; }
    if (bioTooShort) return;
    onNext({
      location: location.trim() || undefined,
      interests,
      bio: bioTrim || undefined,
      working_on: workingOn.trim() || undefined,
      profession: role.trim() || undefined,
      company_name: company.trim() || undefined,
      // "Advise" is what the question asks about; a choice made earlier in the profile editor is kept.
    }, topic ? { modes: initialHelp?.modes?.length ? initialHelp.modes : ['advise'], topic } : null);
  }

  return (
    <form onSubmit={submit} noValidate>
      <p className="ob-eyebrow">Your profile card</p>
      <h1 className="ob-title">Let people know who they’re meeting</h1>
      <p className="ob-sub">A photo is all you need to start exploring. The rest takes a few taps and helps you connect.</p>

      {/* Photo — the only requirement */}
      <div className="ob-section">
        <div className="ob-photo" data-has={!!photoUrl}>
          <label htmlFor="ob-photo-input" className="ob-photo-ring" tabIndex={0}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.getElementById('ob-photo-input')?.click(); } }}>
            {shownPhoto ? <img src={shownPhoto} alt="Your profile photo" />
              : uploading ? <span style={{ width: 22, height: 22, borderRadius: '50%', border: '2.5px solid #157A6E', borderTopColor: 'transparent', animation: 'spin .7s linear infinite' }} />
              : <IconCamera />}
          </label>
          <div style={{ minWidth: 0 }}>
            <p className="ob-photo-title">{shownPhoto ? 'Looking good' : 'Add a photo'} <span style={{ color: '#B45309', fontSize: 12, fontWeight: 700 }}>{shownPhoto ? '' : 'Required'}</span></p>
            <p className="ob-photo-text">{shownPhoto ? 'This is what people see on your card.' : 'Discover only shows people with a real photo, so this one’s needed.'}</p>
            <label htmlFor="ob-photo-input" className="ob-btn ob-btn-secondary ob-btn-sm" style={{ display: 'inline-flex' }}>
              {uploading ? 'Uploading…' : photoUrl ? 'Change photo' : 'Upload photo'}
            </label>
          </div>
          <input id="ob-photo-input" type="file" accept="image/*" onChange={handlePhotoUpload} disabled={uploading} style={{ display: 'none' }} />
        </div>
        {photoError && <p role="alert" style={{ fontSize: 13, color: '#B45309', margin: '8px 2px 0' }}>{photoError}</p>}
      </div>

      <div className="ob-section" role="group" aria-labelledby="ob-work">
        <div className="ob-label" id="ob-work">What do you do? <small>optional</small></div>
        <p className="ob-help">Shown under your name, so people know who they’re meeting.</p>
        <div className="ob-pair">
          <input className="ob-input" aria-label="Your role" maxLength={100} value={role} onChange={e => setRole(e.target.value)}
            placeholder="Role, e.g. Founder" autoComplete="organization-title" />
          <input className="ob-input" aria-label="Your company" maxLength={80} value={company} onChange={e => setCompany(e.target.value)}
            placeholder="Company" autoComplete="organization" />
        </div>
      </div>

      {/* What a match insight is written from (server: why-now.js) */}
      <div className="ob-section">
        <label className="ob-label" htmlFor="ob-working">What are you working on? <small>optional</small></label>
        <p className="ob-help">A business, a job, a project or your studies.</p>
        <input id="ob-working" className="ob-input" maxLength={140} value={workingOn} onChange={e => setWorkingOn(e.target.value)}
          placeholder="e.g. a stock app for restaurants" />
      </div>
      <div className="ob-section">
        <label className="ob-label" htmlFor="ob-help-topic">What could you give advice on? <small>optional</small></label>
        <p className="ob-help">When you match with someone who needs it, we tell them.</p>
        <input id="ob-help-topic" className="ob-input" maxLength={60} value={helpTopic} onChange={e => setHelpTopic(e.target.value)}
          placeholder="e.g. selling to restaurants" />
      </div>

      {/* City */}
      <div className="ob-section">
        <label className="ob-label" htmlFor="ob-city">Where are you based? <small>+10</small></label>
        <p className="ob-help">Helps you find people nearby. City is enough.</p>
        <input id="ob-city" className="ob-input" value={location} onChange={e => setLocation(e.target.value)}
          placeholder="e.g. Bengaluru" autoComplete="address-level2" maxLength={100} />
      </div>

      {/* Interests */}
      <div className="ob-section">
        <div className="ob-label">What are you into? <small>{interests.length >= 3 ? `${interests.length} picked` : `pick ${3 - interests.length} more · +20`}</small></div>
        <p className="ob-help">Pick 3 or more. We match you with people who share them.</p>
        <OpportunityTags selected={interests} onChange={setInterests} />
      </div>

      <div className="ob-section">
        <StrengthMeter profile={preview} />
      </div>

      {/* Optional detail */}
      <div className="ob-section">
        <button type="button" className="ob-disclosure" aria-expanded={moreOpen} onClick={() => setMoreOpen(o => !o)}>
          <span>Add more detail <small>· optional</small></span>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ transform: moreOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }}><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        {moreOpen && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginTop: 16 }}>
            <div>
              <label className="ob-label" htmlFor="ob-bio">One-line bio <small>+10</small></label>
              <textarea id="ob-bio" className="ob-input" rows={2} maxLength={180} value={bio} onChange={e => setBio(e.target.value)}
                placeholder="e.g. Product designer helping early-stage SaaS teams ship faster" />
              {bioTooShort
                ? <p style={{ fontSize: 12, color: '#B45309', margin: '4px 2px 0' }}>A little longer, at least 10 characters.</p>
                : <p className="ob-count">{bio.length}/180</p>}
            </div>
          </div>
        )}
      </div>

      <div className="ob-actionbar">
        <div className="ob-actionbar-inner">
          <button type="submit" className="ob-btn ob-btn-primary" disabled={loading || uploading || !photoUrl}>
            {loading ? 'Saving…' : uploading ? 'Adding your photo…' : 'See my matches'}
          </button>
          <p className="ob-actionbar-note">{shownPhoto ? 'You can edit all of this later in your profile.' : 'Add a photo to continue'}</p>
        </div>
      </div>
    </form>
  );
}
