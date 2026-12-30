'use client';

import '@/app/onboarding/onboarding.css';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiPut } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useAuth } from '@/context/AuthContext';
import { connectStep, missingAnswers } from '@/lib/profileTodo';
import OpportunityTags from '@/components/onboarding/OpportunityTags';
import type { User } from '@/lib/types';

// Every question the member hasn't answered, in one place. Any of them can be left empty.
export default function FinishQuestions({ user, onClose }: { user: User; onClose: () => void }) {
  const { setUser } = useAuth();
  const router = useRouter();
  const [ask] = useState(() => missingAnswers(user)); // fixed while open, so nothing moves while typing
  const [text, setText] = useState({ role: '', company: '', seeking: '', working: '', help: '', city: '', bio: '' });
  // One they already gave is theirs to show from Edit Profile, not asked for again here.
  const [askCompany] = useState(!user.company_name);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const connect = connectStep(user);
  const had = user.interests ?? [];

  useEffect(() => {
    track('finish_questions_open');
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const t = { role: text.role.trim(), company: text.company.trim(), seeking: text.seeking.trim(), working: text.working.trim(), help: text.help.trim(), city: text.city.trim(), bio: text.bio.trim() };
  const something = picked.length > 0 || Object.values(t).some(Boolean);

  async function save(): Promise<boolean> {
    if (!something) return true;
    if (t.bio && t.bio.length < 10) { setError('Make your bio at least 10 characters.'); return false; }
    setSaving(true); setError('');
    try {
      const updated = await apiPut<User>('/api/me', {
        ...(t.role && { profession: t.role }),
        ...(t.company && { company_name: t.company, company_public: true }),
        ...(t.seeking && { currently_exploring: t.seeking }),
        ...(t.working && { working_on: t.working }),
        ...(t.help && { can_help: { modes: ['advise'], topic: t.help } }),
        ...(t.city && { location: t.city }),
        ...(t.bio && { bio: t.bio }),
        ...(picked.length > 0 && { interests: [...new Set([...had, ...picked])] }),
      });
      setUser({ ...user, ...updated });
      track('finish_questions_saved');
      return true;
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Couldn’t save. Please try again.');
      return false;
    } finally { setSaving(false); }
  }

  const field = (key: keyof typeof text, label: string, placeholder: string, maxLength: number) => (
    <div className="ob-section" style={{ marginBottom: 18 }}>
      <label className="ob-label" htmlFor={`fq-${key}`}>{label}</label>
      <input id={`fq-${key}`} className="ob-input" value={text[key]} maxLength={maxLength} placeholder={placeholder}
        onChange={e => setText(prev => ({ ...prev, [key]: e.target.value }))} />
    </div>
  );

  return (
    <div className="ob-sheet-backdrop" onClick={onClose}>
      <div className="ob-sheet" role="dialog" aria-modal="true" aria-labelledby="fq-title" onClick={e => e.stopPropagation()}>
        <div className="ob-sheet-grabber" aria-hidden="true" />
        <h2 id="fq-title" className="ob-title" style={{ fontSize: 22 }}>Finish your profile</h2>
        <p className="ob-sub" style={{ marginBottom: 18 }}>We use this to tell people why you’re worth talking to. Answer what you like.</p>

        {ask.includes('work') && (
          <div className="ob-section" style={{ marginBottom: 18 }} role="group" aria-labelledby="fq-work">
            <div className="ob-label" id="fq-work">{askCompany ? 'Your role and company' : 'Your role'}</div>
            <p className="ob-help">Shown under your name.</p>
            <div className={askCompany ? 'ob-pair' : undefined}>
              <input className="ob-input" aria-label="Your role" maxLength={100} value={text.role} placeholder="Role, e.g. Founder"
                autoComplete="organization-title" onChange={e => setText(prev => ({ ...prev, role: e.target.value }))} />
              {askCompany && <input className="ob-input" aria-label="Your company" maxLength={80} value={text.company} placeholder="Company"
                autoComplete="organization" onChange={e => setText(prev => ({ ...prev, company: e.target.value }))} />}
            </div>
          </div>
        )}
        {ask.includes('seeking') && field('seeking', 'Who would you like to meet?', 'e.g. a co-founder who can build mobile apps', 140)}
        {ask.includes('working') && field('working', 'What are you working on?', 'e.g. a stock app for restaurants', 140)}
        {ask.includes('help') && field('help', 'What could you give advice on?', 'e.g. selling to restaurants', 60)}
        {ask.includes('city') && field('city', 'Your city', 'e.g. Bengaluru', 100)}
        {ask.includes('bio') && field('bio', 'One line about you', 'e.g. I design apps for small businesses', 180)}
        {ask.includes('interests') && (
          <div className="ob-section">
            <div className="ob-label">Your interests <small>pick 3 or more</small></div>
            <OpportunityTags selected={[...had, ...picked]} locked={had} onChange={tags => setPicked(tags.filter(x => !had.includes(x)))} />
          </div>
        )}

        {connect && (
          <div className="ob-meter" style={{ marginBottom: 18 }}>
            <p className="ob-meter-title" style={{ margin: 0 }}>Your trust score is {user.trust_score}</p>
            <p className="ob-meter-note" style={{ margin: '4px 0 10px' }}>{connect.label} to add {connect.points} points.</p>
            <button type="button" className="ob-btn ob-btn-secondary ob-btn-sm" disabled={saving}
              onClick={async () => { if (await save()) { onClose(); router.push('/profile#connected-accounts'); } }}>
              Connect an account
            </button>
          </div>
        )}

        {error && <div className="ob-error" role="alert">{error}</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {ask.length > 0 && (
            <button type="button" className="ob-btn ob-btn-primary" disabled={!something || saving}
              onClick={async () => { if (await save()) onClose(); }}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          )}
          <button type="button" className="ob-link" onClick={onClose}>Not now</button>
        </div>
      </div>
    </div>
  );
}
