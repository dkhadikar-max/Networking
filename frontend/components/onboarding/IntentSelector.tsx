'use client';

import { useState } from 'react';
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

interface Props {
  onNext: (intents: string[]) => void;
  loading: boolean;
  initial?: string[];
}

export default function IntentSelector({ onNext, loading, initial = [] }: Props) {
  // Ordered: the first pick is the main goal the match engine uses.
  const [selected, setSelected] = useState<string[]>(initial.slice(0, MAX));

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

      <div className="ob-actionbar">
        <div className="ob-actionbar-inner">
          <button
            type="button"
            className="ob-btn ob-btn-primary"
            onClick={() => onNext(selected)}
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
