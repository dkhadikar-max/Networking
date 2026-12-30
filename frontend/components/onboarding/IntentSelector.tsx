'use client';

import { useState } from 'react';
import AboutYou, { birthDateOf, type AboutAnswer, type Gender } from './AboutYou';
import { IconNetwork, IconCompass, IconRocket, IconTeam, IconBriefcase, IconTarget, IconGraduate, IconBook, IconGlobe, IconTrendUp } from './icons';

const INTENTS = [
  { label: 'Find Co-founder',           icon: <IconTeam />,      desc: 'Meet a partner to build with' },
  { label: 'Build Startup Connections', icon: <IconRocket />,    desc: 'Founders and builders like you' },
  { label: 'Find Clients',              icon: <IconTarget />,    desc: 'People who need what you do' },
  { label: 'Hiring',                    icon: <IconBriefcase />, desc: 'Talent for your team' },
  { label: 'Find Opportunities',        icon: <IconCompass />,   desc: 'Roles, projects and gigs' },
  { label: 'Investment Opportunities',  icon: <IconTrendUp />,   desc: 'Raise, or find deals' },
  { label: 'Mentorship',                icon: <IconGraduate />,  desc: 'Give or get guidance' },
  { label: 'Learn from People',         icon: <IconBook />,      desc: 'Learn from people who have done it' },
  { label: 'Networking',                icon: <IconNetwork />,   desc: 'Grow your circle' },
  { label: 'Community',                 icon: <IconGlobe />,     desc: 'Find your people' },
];

const MAX = 3;

const SEEKING_EXAMPLE: Record<string, string> = {
  'Find Co-founder': 'e.g. a co-founder who can build mobile apps',
  'Find Clients': 'e.g. restaurants that need a new website',
  'Hiring': 'e.g. a designer for a health app',
  'Find Opportunities': 'e.g. startups that need a video editor',
  'Investment Opportunities': 'e.g. investors who back food brands',
  'Mentorship': 'e.g. someone who has grown a small shop',
};

export type GoalAnswer = { intents: string[]; seeking: string; birth_date?: string; gender?: Gender };

interface Props {
  onNext: (answer: GoalAnswer) => void;
  askAbout: boolean; // no birthday on the account yet
  loading: boolean;
  initial?: string[];
  initialSeeking?: string;
}

export default function IntentSelector({ onNext, askAbout, loading, initial = [], initialSeeking = '' }: Props) {
  // Ordered: the first pick is the main goal the match engine uses.
  const [selected, setSelected] = useState<string[]>(initial.slice(0, MAX));
  const [seeking, setSeeking] = useState(initialSeeking);
  const [about, setAbout] = useState<AboutAnswer>({ day: '', month: '', year: '', gender: null });
  const [aboutError, setAboutError] = useState('');
  const [seekingError, setSeekingError] = useState(false);

  function submit() {
    if (!seeking.trim()) {
      setSeekingError(true);
      const box = document.getElementById('ob-seeking');
      box?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      box?.focus({ preventScroll: true });
      return;
    }
    const answer: GoalAnswer = { intents: selected, seeking: seeking.trim() };
    if (askAbout) {
      const birth_date = birthDateOf(about);
      if (!birth_date) {
        setAboutError('Choose the day, month and year you were born.');
        document.getElementById(!about.day ? 'ob-birth-day' : !about.month ? 'ob-birth-month' : !about.year ? 'ob-birth-year' : 'ob-birth-day')?.focus();
        return;
      }
      answer.birth_date = birth_date;
      if (about.gender) answer.gender = about.gender;
    }
    onNext(answer);
  }

  const toggle = (label: string) => {
    setSelected(prev => prev.includes(label)
      ? prev.filter(x => x !== label)
      : prev.length >= MAX ? prev : [...prev, label]);
  };

  return (
    <>
      <p className="ob-eyebrow">Your goal</p>
      <h1 className="ob-title">What are you looking for right now?</h1>
      <p className="ob-sub">Pick up to {MAX}. We use this to decide who you see first, and to show you to the people looking for you.</p>

      <div className="ob-intents">
        {INTENTS.map(intent => {
          const active = selected.includes(intent.label);
          const full = !active && selected.length >= MAX;
          return (
            <button
              key={intent.label}
              type="button"
              className="ob-intent"
              aria-pressed={active}
              aria-disabled={full}
              onClick={() => toggle(intent.label)}
            >
              <span className="ob-intent-icon" aria-hidden="true">{intent.icon}</span>
              <span>
                <p className="ob-intent-name">{intent.label}</p>
                <p className="ob-intent-desc">{intent.desc}</p>
              </span>
              {active && (
                <span className="ob-intent-check" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 6.2l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Compared with what others work on and can help with, and shown as "Looking for" on the card. */}
      <div className="ob-section" style={{ marginTop: 24 }}>
        <label className="ob-label" htmlFor="ob-seeking">Who would you like to meet?</label>
        <p className="ob-help">The more exact you are, the better we can say why someone is worth talking to.</p>
        <input id="ob-seeking" className="ob-input" value={seeking} onChange={e => { setSeeking(e.target.value); setSeekingError(false); }} maxLength={140}
          aria-invalid={seekingError || undefined} aria-describedby={seekingError ? 'ob-seeking-error' : undefined}
          placeholder={SEEKING_EXAMPLE[selected[0]] ?? 'e.g. people who run small online shops'} />
        {seekingError && <p id="ob-seeking-error" role="alert" className="ob-field-error">Say who you’d like to meet, in a few words.</p>}
      </div>

      {askAbout && <AboutYou value={about} onChange={v => { setAbout(v); setAboutError(''); }} error={aboutError} />}

      <div className="ob-actionbar">
        <div className="ob-actionbar-inner">
          <button
            type="button"
            className="ob-btn ob-btn-primary"
            onClick={submit}
            disabled={selected.length === 0 || loading}
          >
            {loading ? 'Saving…' : 'Continue'}
          </button>
          <p className="ob-actionbar-note">
            {selected.length === 0 ? 'Choose at least one to continue' : `${selected.length} of ${MAX} selected`}
          </p>
        </div>
      </div>
    </>
  );
}
