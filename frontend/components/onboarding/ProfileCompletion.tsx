/* eslint-disable @next/next/no-img-element */
'use client';

import { useState } from 'react';
import { apiUpload, apiPut } from '@/lib/api';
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
export type NewsAnswer = NonNullable<User['company_update']>;

const withScheme = (url: string) => (!url || /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
const DAY_MS = 24 * 60 * 60 * 1000;

interface Props {
  onNext: (data: ProfileSubmit, help: HelpAnswer | null, news: NewsAnswer | null) => void;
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
  initialBio?: string | null;
  initialHelp?: User['can_help'];
  /** Company news is part of Why Now, so it is only asked for when that is on for this member. */
  askNews?: boolean;
  initialNews?: User['company_update'];
}

export default function ProfileCompletion({ onNext, onPhotos, loading, name, intent, existingPhoto, initialLocation, initialInterests = [], initialRole, initialCompany, initialWorkingOn, initialBio, initialHelp, askNews, initialNews }: Props) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(existingPhoto ?? null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [location, setLocation] = useState(initialLocation ?? '');
  // Optional device location, rounded to about 1 km (the privacy policy's wording; the server rounds the same way).
  // It is what BYN uses for "near you" and for the admin location filter; the typed city is still what others see.
  const [gps, setGps] = useState<'idle' | 'asking' | 'saved' | 'blocked' | 'failed'>('idle');
  function shareDeviceLocation() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setGps('failed'); return; }
    setGps('asking');
    navigator.geolocation.getCurrentPosition(
      async pos => {
        const round = (n: number) => Math.round(n * 100) / 100;
        try { await apiPut('/api/me', { lat: round(pos.coords.latitude), lng: round(pos.coords.longitude) }); setGps('saved'); }
        catch { setGps('failed'); }
      },
      err => setGps(err.code === err.PERMISSION_DENIED ? 'blocked' : 'failed'),
      { timeout: 15000, maximumAge: 600000 },
    );
  }
  const [interests, setInterests] = useState<string[]>(initialInterests);
  const [bio, setBio] = useState(initialBio ?? '');
  const [tried, setTried] = useState(false); // pressed the button with something missing
  const [workingOn, setWorkingOn] = useState(initialWorkingOn ?? '');
  const [helpTopic, setHelpTopic] = useState(initialHelp?.topic ?? '');
  const [role, setRole] = useState(initialRole ?? '');
  const [company, setCompany] = useState(initialCompany ?? '');
  const [news, setNews] = useState(initialNews?.text ?? '');
  const [newsLink, setNewsLink] = useState(initialNews?.source_url ?? '');
  const [newsDate, setNewsDate] = useState(initialNews?.date ?? '');

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setPhotoError(null);
    try {
      const small = await shrinkPhoto(file);
      setPreviewUrl(small.preview); // on screen at once, while it uploads
      const fd = new FormData();
      if (photoUrl) fd.append('replace', photoUrl); // changing it, not adding another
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
  // Needed to join. The server checks the same four (POST /api/onboarding/profile).
  // Company news is optional, but once started it needs all three parts (the server checks the rest).
  const newsShown = !!askNews && !!company.trim();
  const newsStarted = newsShown && !!(news.trim() || newsLink.trim());
  const newsAge = newsDate ? (Date.now() - Date.parse(newsDate + 'T00:00:00Z')) / DAY_MS : NaN;
  const newsProblem = !newsStarted ? null
    : !news.trim() ? 'Say what the news is, or clear the link.'
    : !newsLink.trim() ? 'Add a link to where the news was shared.'
    : !newsDate ? 'Add the date it was announced.'
    : newsAge < -1 ? 'The date can’t be in the future.'
    : newsAge > 90 ? 'Pick news from the last 90 days.'
    : null;
  const missing = [
    !photoUrl && { id: 'ob-photo-input', name: 'photo' },
    !role.trim() && { id: 'ob-role', name: 'role' },
    !workingOn.trim() && { id: 'ob-working', name: 'what you’re working on' },
    bioTrim.length < 10 && { id: 'ob-bio', name: 'bio' },
    !!newsProblem && { id: 'ob-news', name: 'company news' },
  ].filter(m => m !== false);
  const lacks = (id: string) => tried && missing.some(m => m.id === id);
  const problem = (id: string, text: string) => lacks(id) && <p id={`${id}-error`} role="alert" className="ob-field-error">{text}</p>;
  const invalid = (id: string) => (lacks(id) ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-error` } : {});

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
    if (missing.length) {
      setTried(true);
      if (!photoUrl) setPhotoError('Add a photo to continue.');
      const first = document.getElementById(missing[0].id);
      (missing[0].id === 'ob-photo-input' ? first?.closest('.ob-section') : first)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      first?.focus({ preventScroll: true });
      return;
    }
    onNext({
      location: location.trim() || undefined,
      interests,
      bio: bioTrim || undefined,
      working_on: workingOn.trim() || undefined,
      profession: role.trim() || undefined,
      company_name: company.trim() || undefined,
      // "Advise" is what the question asks about; a choice made earlier in the profile editor is kept.
    }, topic ? { modes: initialHelp?.modes?.length ? initialHelp.modes : ['advise'], topic } : null,
    newsStarted ? { text: news.trim(), source_url: withScheme(newsLink.trim()), date: newsDate } : null);
  }

  return (
    <form onSubmit={submit} noValidate>
      <p className="ob-eyebrow">Your profile card</p>
      <h1 className="ob-title">Let people know who they’re meeting</h1>
      <p className="ob-sub">Four things to join: a photo, your role, what you’re working on and a short bio.</p>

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

      <div className="ob-section">
        <div className="ob-pair">
          <div>
            <label className="ob-label" htmlFor="ob-role">Your role</label>
            <input id="ob-role" className="ob-input" maxLength={100} value={role} onChange={e => setRole(e.target.value)}
              placeholder="e.g. Founder" autoComplete="organization-title" {...invalid('ob-role')} />
          </div>
          <div>
            <label className="ob-label" htmlFor="ob-company">Company <small>optional</small></label>
            <input id="ob-company" className="ob-input" maxLength={80} value={company} onChange={e => setCompany(e.target.value)}
              placeholder="e.g. Tallyroute" autoComplete="organization" />
          </div>
        </div>
        {problem('ob-role', 'Add your role. Student or Freelancer is fine too.')}
        <p className="ob-help" style={{ margin: '6px 2px 0' }}>Shown under your name.</p>
      </div>

      {/* Company news: asked for here, once, instead of after a match (why-now.js companyLines) */}
      {newsShown && (
        <div className="ob-section">
          <label className="ob-label" htmlFor="ob-news">Any news at {company.trim()}? <small>optional</small></label>
          <p className="ob-help">Something public from the last 90 days, like a launch or a new office. People you connect with see it for seven days.</p>
          <input id="ob-news" className="ob-input" maxLength={120} value={news} onChange={e => setNews(e.target.value)}
            placeholder="e.g. Opened in Germany" {...invalid('ob-news')} />
          {news.trim() && (
            <div className="ob-pair" style={{ marginTop: 8 }}>
              <div>
                <label className="ob-label" htmlFor="ob-news-link">Link to the news</label>
                <input id="ob-news-link" className="ob-input" inputMode="url" autoCapitalize="none" maxLength={500} value={newsLink}
                  onChange={e => setNewsLink(e.target.value)} placeholder="A LinkedIn post or web page" />
              </div>
              <div>
                <label className="ob-label" htmlFor="ob-news-date">When was it announced?</label>
                <input id="ob-news-date" type="date" className="ob-input" value={newsDate} onChange={e => setNewsDate(e.target.value)} />
              </div>
            </div>
          )}
          {problem('ob-news', newsProblem ?? '')}
          <p className="ob-help" style={{ margin: '6px 2px 0' }}>Leave out salaries, layoffs and percentages. We’ll remind you once a week to share new news. You can turn that off in your profile.</p>
        </div>
      )}

      {/* What a match insight is written from (server: why-now.js) */}
      <div className="ob-section">
        <label className="ob-label" htmlFor="ob-working">What are you working on?</label>
        <p className="ob-help">A business, a job, a project or your studies.</p>
        <input id="ob-working" className="ob-input" maxLength={140} value={workingOn} onChange={e => setWorkingOn(e.target.value)}
          placeholder="e.g. a stock app for restaurants" {...invalid('ob-working')} />
        {problem('ob-working', 'Say what you’re working on.')}
      </div>
      <div className="ob-section">
        <label className="ob-label" htmlFor="ob-bio">Short bio</label>
        <p className="ob-help">One line about you: your background, or what you’re good at.</p>
        <textarea id="ob-bio" className="ob-input" rows={2} maxLength={180} value={bio} onChange={e => setBio(e.target.value)}
          placeholder="e.g. 8 years in restaurant tech, good at sales" {...invalid('ob-bio')} />
        {problem('ob-bio', bioTrim ? 'A little longer, at least 10 characters.' : 'Write a short bio.')}
        {!lacks('ob-bio') && bio.length > 0 && <p className="ob-count">{bio.length}/180</p>}
      </div>
      <div className="ob-section">
        <label className="ob-label" htmlFor="ob-help-topic">What could you give advice on? <small>optional</small></label>
        <p className="ob-help">When you connect with someone who needs it, we tell them.</p>
        <input id="ob-help-topic" className="ob-input" maxLength={60} value={helpTopic} onChange={e => setHelpTopic(e.target.value)}
          placeholder="e.g. selling to restaurants" />
      </div>

      {/* City */}
      <div className="ob-section">
        <label className="ob-label" htmlFor="ob-city">Where are you based? <small>{location.trim() ? '' : 'needed to connect'}</small></label>
        <p className="ob-help">Helps you find people nearby. Type one city, and you can also share your device location (to about 1 km, never shown exactly).</p>
        <input id="ob-city" className="ob-input" value={location} onChange={e => setLocation(e.target.value)}
          placeholder="e.g. Bengaluru" autoComplete="address-level2" maxLength={100} />
        <button type="button" className="ob-link" onClick={shareDeviceLocation} disabled={gps === 'asking' || gps === 'saved'}
          style={{ marginTop: 8, background: 'none', border: 'none', padding: 0, color: 'var(--accent, #157A6E)', fontWeight: 600, cursor: 'pointer' }}>
          {gps === 'saved' ? 'Device location added' : gps === 'asking' ? 'Finding your location…' : 'Use my device location'}
        </button>
        {gps === 'blocked' && <p className="ob-help" role="status">Location is blocked for this site. You can allow it in your browser settings, or just type your city.</p>}
        {gps === 'failed' && <p className="ob-help" role="status">We couldn’t get your location. Typing your city is enough.</p>}
      </div>

      {/* Interests */}
      <div className="ob-section">
        <div className="ob-label">What are you into? <small>{interests.length >= 3 ? `${interests.length} picked` : `pick ${3 - interests.length}${interests.length ? ' more' : ''} to connect`}</small></div>
        <p className="ob-help">Pick 3 or more. We suggest people who share them.</p>
        <OpportunityTags selected={interests} onChange={setInterests} />
      </div>

      <div className="ob-section">
        <StrengthMeter profile={preview} />
      </div>

      <div className="ob-actionbar">
        <div className="ob-actionbar-inner">
          <button type="submit" className="ob-btn ob-btn-primary" disabled={loading || uploading}>
            {loading ? 'Saving…' : uploading ? 'Adding your photo…' : 'See people to meet'}
          </button>
          <p className="ob-actionbar-note">{missing.length ? `Still needed: ${missing.map(m => m.name).join(', ')}` : 'You can edit all of this later in your profile.'}</p>
        </div>
      </div>
    </form>
  );
}
