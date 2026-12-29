'use client';
/* eslint-disable @next/next/no-img-element */

import { useEffect, useRef, useState, type AnimationEvent } from 'react';
import PlayButton from './PlayButton';

// Goal labels are the ones members pick in onboarding (IntentSelector).
const GOALS = ['Find Co-founder', 'Find Clients', 'Hiring', 'Mentorship'];

const STEPS = [
  { title: 'Say what you need', body: 'Pick up to three goals.' },
  { title: 'See who fits, and why', body: 'Every person comes with the reasons.' },
  { title: 'Start talking', body: 'You both connect, and chat opens.' },
];

function Screen({ step }: { step: number }) {
  if (step === 0) return (
    <div className="how-screen how-goals">
      <p>What are you looking for right now?</p>
      <ul>{GOALS.map((g, i) => <li key={g} data-on={i === 0 || undefined}>{g}</li>)}</ul>
    </div>
  );
  if (step === 1) return (
    <div className="how-screen how-card">
      <div className="how-photo">
        <img src="/assets/deep-card.webp" alt="" width={780} height={680} decoding="async" />
        <div><strong>Deep</strong><span>Founder &amp; CEO, Revisit</span></div>
      </div>
      <ul>
        <li data-kind="seeks">Looking for a co-founder</li>
        <li>Shared skills: SaaS, Product</li>
        <li>Both working remotely</li>
      </ul>
    </div>
  );
  return (
    <div className="how-screen how-chat">
      <p className="how-bubble">You’re looking for a technical co-founder. I build booking tools for hotels. Worth a chat?</p>
      <p className="how-bubble how-mine">Yes! What did you learn from the hotels?</p>
      <p className="how-bubble">Guests rarely come back on their own. Call on Thursday?</p>
    </div>
  );
}

// One screen that plays the three steps. Like the hero, the progress bar is a
// CSS animation and its end moves on, so pause and reduced motion both stop it.
export default function HowItWorks() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [seen, setSeen] = useState(false);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stage.current) return;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.35 });
    io.observe(stage.current);
    return () => io.disconnect();
  }, []);

  const next = (e: AnimationEvent) => {
    if (e.animationName === 'pub-progress') setStep(s => (s + 1) % STEPS.length);
  };

  return (
    <div className="how" data-playing={playing && seen}>
      <div className="how-stage" ref={stage}>
        <div key={step} aria-hidden="true"><Screen step={step} /></div>
        <PlayButton playing={playing} onClick={() => setPlaying(p => !p)} />
      </div>
      <ol className="how-steps" onAnimationEnd={next}>
        {STEPS.map((s, n) => (
          <li key={s.title} data-on={n === step}>
            <button type="button" aria-current={n === step ? 'step' : undefined} onClick={() => { setStep(n); setPlaying(false); }}>
              <strong>{n + 1}. {s.title}</strong><span>{s.body}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
