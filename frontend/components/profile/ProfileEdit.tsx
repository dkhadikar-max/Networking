'use client';

import { useState } from 'react';
import { apiPut, apiUpload, apiDelete } from '@/lib/api';
import { shrinkPhoto } from '@/lib/shrinkPhoto';
import { useToast } from '@/components/ui/Toast';
import Button from '@/components/ui/Button';
import { FramedPhoto } from '@/components/ui/PhotoFrame';
import type { User } from '@/lib/types';
import WhyNowFields, { whyNowFormOf, whyNowPayload } from '@/components/profile/WhyNowFields';
import { IconVerified, IconLocation } from '@/components/ui/BynIcons';

type Props = {
  user: User;
  onSave: (updated: User) => void;
  onCancel: () => void;
};

const INTENT_OPTIONS = ['Hiring', 'Freelance', 'Co-founder', 'Mentorship', 'Investing', 'Networking'];

// server.js's canonicalProfileIntent() now stores one of 5 canonical slugs regardless of which of
// these chips was clicked (A19b — the intent vocabulary mismatch across onboarding / web / the old
// mobile app). Mirror that same mapping here so a chip picked in an earlier edit still shows as
// selected after a reload, instead of appearing unselected just because the stored value is now a
// slug rather than the label this chip sends. Hiring/Freelance both fold onto build-relationships,
// and Investing/Networking onto explore-network — an intentional, lossy compression (A19b's chosen
// resolution), so more than one chip can legitimately show as selected for those.
const INTENT_CHIP_SLUG: Record<string, string> = {
  Hiring: 'build-relationships',
  Freelance: 'build-relationships',
  'Co-founder': 'collaborate',
  Mentorship: 'learn-mentorship',
  Investing: 'explore-network',
  Networking: 'explore-network',
};
function intentSlugOf(value: string): string {
  return INTENT_CHIP_SLUG[value] ?? value.toLowerCase();
}

const INTERESTS_LIST = [
  'AI/ML', 'Startups', 'SaaS', 'Fintech', 'Design', 'Marketing',
  'Sales', 'Product', 'Engineering', 'VC', 'Crypto', 'Health Tech',
  'EdTech', 'E-commerce', 'Climate Tech',
];

export default function ProfileEdit({ user, onSave, onCancel }: Props) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deletingPhoto, setDeletingPhoto] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [photos, setPhotos] = useState<string[]>(user.photos ?? []);

  const [form, setForm] = useState({
    name: user.name ?? '',
    headline: user.headline ?? '',
    bio: user.bio ?? '',
    location: user.location ?? '',
    profession: user.profession ?? '',
    working_on: user.working_on ?? '',
    currently_exploring: user.currently_exploring ?? '',
    linkedin: user.linkedin ?? '',
    website: user.website ?? '',
    instagram: user.instagram ?? '',
    intent: user.intent ?? '',
  });

  const [interests, setInterests] = useState<string[]>(user.interests ?? []);
  const [skills, setSkills] = useState<string[]>(user.skills ?? []);
  const [remote, setRemote] = useState<boolean>(!!(user as unknown as Record<string, unknown>)['remote']);
  const [detectingGps, setDetectingGps] = useState(false);
  const [skillInput, setSkillInput] = useState('');
  const [customInterestInput, setCustomInterestInput] = useState('');
  const [whyNow, setWhyNow] = useState(() => whyNowFormOf(user));
  // Off only for a company typed when BYN said just matches would see it.
  const [showCompany, setShowCompany] = useState(user.company_name ? user.company_public === true : true);

  function field(key: keyof typeof form) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm(prev => ({ ...prev, [key]: e.target.value }));
  }

  function toggleInterest(val: string) {
    setInterests(prev => prev.includes(val) ? prev.filter(i => i !== val) : [...prev, val]);
  }

  function addCustomInterest() {
    const val = customInterestInput.trim();
    if (!val || interests.includes(val)) { setCustomInterestInput(''); return; }
    setInterests(prev => [...prev, val]);
    setCustomInterestInput('');
  }

  function removeCustomInterest(val: string) {
    setInterests(prev => prev.filter(i => i !== val));
  }

  function addSkill() {
    const val = skillInput.trim();
    if (!val || skills.includes(val)) { setSkillInput(''); return; }
    setSkills(prev => [...prev, val]);
    setSkillInput('');
  }

  function removeSkill(val: string) {
    setSkills(prev => prev.filter(s => s !== val));
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('photo', (await shrinkPhoto(file)).file);
      const res = await apiUpload<{ photos: string[] }>('/api/me/photos', fd);
      setPhotos(res.photos);
      toast('Photo uploaded', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally { setUploading(false); }
  }

  async function handlePhotoDelete(url: string) {
    setDeletingPhoto(url);
    try {
      const res = await apiDelete<{ photos: string[] }>('/api/me/photos', { url });
      setPhotos(res.photos);
      toast('Photo removed', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to remove photo', 'error');
    } finally { setDeletingPhoto(null); }
  }

  async function handleMakePrimary(url: string) {
    const idx = photos.indexOf(url);
    if (idx <= 0) return;
    const newPhotos = [url, ...photos.filter(p => p !== url)];
    setPhotos(newPhotos);
    setReordering(true);
    try {
      await apiPut<{ photos: string[] }>('/api/me/photos', { photos: newPhotos });
      toast('Primary photo updated', 'success');
    } catch (err) {
      setPhotos(photos); // rollback
      toast(err instanceof Error ? err.message : 'Failed to update primary photo', 'error');
    } finally {
      setReordering(false);
    }
  }

  async function detectGps() {
    if (!navigator.geolocation) { toast('This browser can’t detect your location', 'error'); return; }
    setDetectingGps(true);
    navigator.geolocation.getCurrentPosition(
      async pos => {
        try {
          // About 1 km, as the privacy policy says. The server rounds the same way.
          const round = (n: number) => Math.round(n * 100) / 100;
          await apiPut('/api/me', { lat: round(pos.coords.latitude), lng: round(pos.coords.longitude) });
          toast(form.location.trim() ? 'Location saved' : 'Location saved. Add your city so people can see it.', 'success');
        } catch { toast('Could not save location', 'error'); }
        finally { setDetectingGps(false); }
      },
      err => {
        toast(err.code === err.PERMISSION_DENIED
          ? 'Location is blocked. Allow it for this site in your browser settings, then try again.'
          : 'Couldn’t find your location. Check that location is on, then try again.', 'error');
        setDetectingGps(false);
      },
      { timeout: 15000, maximumAge: 600000 },
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...form, interests, skills, remote, ...(user.why_now_enabled ? whyNowPayload(whyNow) : {}),
        company_name: whyNow.company_name, company_public: showCompany && !!whyNow.company_name.trim() };
      const updated = await apiPut<User>('/api/me', payload);
      toast('Profile saved', 'success');
      onSave(updated);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally { setSaving(false); }
  }

  const customInterests = interests.filter(i => !INTERESTS_LIST.includes(i));

  return (
    <div style={{ flex: 1, overflowY: 'auto' }}>
      <form onSubmit={handleSave} style={{ maxWidth: 560, margin: '0 auto', padding: '16px 14px 32px', display: 'flex', flexDirection: 'column', gap: 12 }}>

        {/* Header — sticky so Save is always reachable */}
        <div style={{
          position: 'sticky', top: 0, zIndex: 10,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '10px 0', marginBottom: 4,
          background: 'white', borderBottom: '1px solid var(--border)',
        }}>
          <h1 style={{ fontSize: 20, fontWeight: 800, color: 'var(--text)', margin: 0, letterSpacing: '-0.3px' }}>Edit profile</h1>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button type="submit" loading={saving}>Save</Button>
          </div>
        </div>

        {/* Photos */}
        <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="panel-title">
            Photos{' '}
            <span style={{ fontSize: 12, color: 'var(--dim)', fontWeight: 400 }}>({photos.length}/6)</span>
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            {photos.map((url, i) => (
              <div key={url} style={{ position: 'relative', aspectRatio: '3 / 4', borderRadius: 16, overflow: 'hidden', background: 'var(--sur2)' }}>
                {!imgErrors[url] ? (
                  <FramedPhoto
                    src={url}
                    alt={`Photo ${i + 1}`}
                    width={500}
                    onError={() => setImgErrors(prev => ({ ...prev, [url]: true }))}
                  />
                ) : (
                  <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #D8FAF2, #FFF4E7)', color: 'var(--primary)', fontSize: 11, fontWeight: 700 }}>
                    <span>Photo {i + 1}</span>
                    <span style={{ fontSize: 9, opacity: 0.7 }}>Unavailable</span>
                  </div>
                )}
                {photos.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handlePhotoDelete(url)}
                    disabled={deletingPhoto === url || reordering}
                    aria-label={`Remove photo ${i + 1}`}
                    style={{
                      position: 'absolute', top: 0, right: 0, width: 44, height: 44,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: 'none', border: 'none',
                      cursor: (deletingPhoto === url || reordering) ? 'not-allowed' : 'pointer',
                      padding: 0, opacity: deletingPhoto === url ? 0.6 : 1,
                    }}
                  >
                    <span style={{
                      width: 24, height: 24, borderRadius: '50%', background: 'rgba(15,23,42,0.7)',
                      color: 'white', fontSize: 14, lineHeight: 1, display: 'flex',
                      alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(4px)',
                      boxShadow: '0 1px 4px rgba(0,0,0,0.2)'
                    }}>
                      ×
                    </span>
                  </button>
                )}
                {i === 0 ? (
                  <span style={{
                    position: 'absolute', bottom: 6, left: 6, padding: '2px 8px', borderRadius: 999,
                    background: 'rgba(15,23,42,0.75)', backdropFilter: 'blur(4px)',
                    color: 'white', fontSize: 10, fontWeight: 700,
                  }}>
                    Main
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleMakePrimary(url)}
                    disabled={reordering || deletingPhoto === url}
                    aria-label={`Set photo ${i + 1} as main`}
                    style={{
                      position: 'absolute', bottom: 6, left: 6, padding: '3px 8px', borderRadius: 999,
                      background: 'rgba(15,23,42,0.75)', backdropFilter: 'blur(4px)',
                      color: 'white', fontSize: 10, fontWeight: 700, border: '1px solid rgba(255,255,255,0.3)',
                      cursor: (reordering || deletingPhoto === url) ? 'not-allowed' : 'pointer',
                      display: 'flex', alignItems: 'center', gap: 3,
                    }}
                  >
                    <IconVerified size={11} className="inline mr-0.5" /> Make Main
                  </button>
                )}
              </div>
            ))}
            {photos.length < 6 && (
              <label style={{
                aspectRatio: '3 / 4', borderRadius: 16, border: '1.5px dashed var(--border2)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 4,
                cursor: uploading ? 'not-allowed' : 'pointer', color: uploading ? 'var(--dim)' : 'var(--sub)',
              }}>
                <span style={{ fontSize: 22, lineHeight: 1 }}>+</span>
                <span style={{ fontSize: 11, fontWeight: 600 }}>{uploading ? 'Uploading…' : 'Add photo'}</span>
                <input type="file" accept="image/*" onChange={handlePhotoUpload} className="sr-only" disabled={uploading} />
              </label>
            )}
          </div>
          <p style={{ fontSize: 12, color: 'var(--dim)' }}>
            Upload up to 6 photos. At least 1 is required.
          </p>
        </div>

        {/* Basic info */}
        <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="panel-title">Basic info</p>
          <div>
            <label className="pe-label">Full name</label>
            <input type="text" value={form.name} onChange={field('name')} required className="pe-input" placeholder="Your full name" />
          </div>
          <div>
            <label className="pe-label">Headline</label>
            <input type="text" value={form.headline} onChange={field('headline')} maxLength={80} placeholder="e.g. Founder & CEO at Acme" className="pe-input" />
          </div>
          <div>
            <label className="pe-label">Current role</label>
            <input type="text" value={form.profession} onChange={field('profession')} maxLength={100} placeholder="e.g. Founder" className="pe-input" />
          </div>
          <div>
            <label className="pe-label" htmlFor="pe-company">Company</label>
            <input id="pe-company" type="text" value={whyNow.company_name} onChange={e => setWhyNow(w => ({ ...w, company_name: e.target.value }))} maxLength={80} placeholder="e.g. Tallyroute" autoComplete="organization" className="pe-input" />
            {whyNow.company_name.trim() && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 13, color: 'var(--sub)', cursor: 'pointer' }}>
                <input type="checkbox" checked={showCompany} onChange={e => setShowCompany(e.target.checked)} style={{ width: 16, height: 16, accentColor: '#157A6E' }} />
                Show my company on my profile
              </label>
            )}
          </div>
          <div>
            <label className="pe-label">Location</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input type="text" value={form.location} onChange={field('location')} placeholder="e.g. Bengaluru, India" className="pe-input" style={{ flex: 1 }} />
              <button type="button" onClick={detectGps} disabled={detectingGps} className="pe-gps flex items-center justify-center" title="Detect my location" aria-label="Detect my location">
                {detectingGps ? '…' : <IconLocation size={14} className="text-[#157A6E]" />}
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 14, color: 'var(--text)' }}>Open to remote</span>
            <button
              type="button"
              onClick={() => setRemote(r => !r)}
              style={{
                width: 44, height: 24, borderRadius: 12, border: 'none', cursor: 'pointer', padding: 0,
                background: remote ? 'var(--primary)' : 'var(--border2)', position: 'relative', transition: 'background 0.2s',
              }}
            >
              <span style={{
                position: 'absolute', top: 2, left: remote ? 22 : 2, width: 20, height: 20,
                borderRadius: '50%', background: 'white', transition: 'left 0.2s',
                boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
              }} />
            </button>
          </div>
        </div>

        {/* About */}
        <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="panel-title">About you</p>
          <div>
            <label className="pe-label">Bio</label>
            <textarea rows={3} value={form.bio} onChange={field('bio')} placeholder="Tell people about yourself" className="pe-input" />
          </div>
          <div>
            <label className="pe-label">Working on</label>
            <textarea rows={2} value={form.working_on} onChange={field('working_on')} placeholder="What are you building?" className="pe-input" />
          </div>
          <div>
            <label className="pe-label">Who you’d like to meet</label>
            <textarea rows={2} value={form.currently_exploring} onChange={field('currently_exploring')} placeholder="e.g. a co-founder who can build mobile apps" className="pe-input" />
          </div>
        </div>

        {/* Networking goal */}
        <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="panel-title">Networking goal</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {INTENT_OPTIONS.map(opt => (
              <button
                key={opt}
                type="button"
                onClick={() => setForm(prev => ({ ...prev, intent: opt }))}
                className={'pe-chip' + (intentSlugOf(form.intent) === intentSlugOf(opt) ? ' active' : '')}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {user.why_now_enabled && <WhyNowFields form={whyNow} onChange={setWhyNow} />}

        {/* Interests */}
        <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="panel-title">
            Interests{' '}
            <span style={{ fontSize: 12, color: 'var(--dim)', fontWeight: 400 }}>(select at least 3)</span>
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {INTERESTS_LIST.map(opt => (
              <button
                key={opt}
                type="button"
                onClick={() => toggleInterest(opt)}
                className={'pe-chip' + (interests.includes(opt) ? ' active' : '')}
              >
                {opt}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              value={customInterestInput}
              onChange={e => setCustomInterestInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustomInterest(); } }}
              placeholder="Add custom interest…"
              className="pe-input"
              style={{ flex: 1 }}
            />
            <button type="button" onClick={addCustomInterest} className="pe-add">Add</button>
          </div>
          {customInterests.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {customInterests.map(i => (
                <span key={i} className="pe-tag">
                  {i}
                  <button type="button" onClick={() => removeCustomInterest(i)} className="pe-tag-del">×</button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Skills */}
        <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="panel-title">Skills</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              value={skillInput}
              onChange={e => setSkillInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSkill(); } }}
              placeholder="e.g. Product Design"
              className="pe-input"
              style={{ flex: 1 }}
            />
            <button type="button" onClick={addSkill} className="pe-add">Add</button>
          </div>
          {skills.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {skills.map(s => (
                <span key={s} className="pe-tag">
                  {s}
                  <button type="button" onClick={() => removeSkill(s)} className="pe-tag-del">×</button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Social links */}
        <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="panel-title">Links</p>
          <div>
            <label className="pe-label">LinkedIn URL</label>
            <input type="url" value={form.linkedin} onChange={field('linkedin')} placeholder="https://linkedin.com/in/…" className="pe-input" />
          </div>
          <div>
            <label className="pe-label">Website</label>
            <input type="url" value={form.website} onChange={field('website')} placeholder="https://yoursite.com" className="pe-input" />
          </div>
          <div>
            <label className="pe-label">Instagram handle</label>
            <input type="text" value={form.instagram} onChange={field('instagram')} placeholder="yourhandle" className="pe-input" />
          </div>
        </div>

        <Button type="submit" loading={saving} fullWidth>Save changes</Button>

      </form>
    </div>
  );
}
