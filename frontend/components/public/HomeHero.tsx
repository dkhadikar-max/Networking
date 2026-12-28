'use client';

import { useEffect, useRef, useState, type AnimationEvent } from 'react';
import { Board, PAIRS } from './Pairing';
import PlayButton from './PlayButton';

// The headline word and the two example profiles change together. The bar under
// the chosen goal is a CSS animation, and its end moves to the next goal, so
// pausing it (or asking for reduced motion) stops the whole sequence. It plays
// through the goals once, comes back to the first and rests.
export default function HomeHero() {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [chosen, setChosen] = useState(false);
  const goals = useRef<HTMLDivElement>(null);
  const pair = PAIRS[i];

  // On phones the goals are a sideways strip, so keep the chosen one in view.
  useEffect(() => {
    const strip = goals.current;
    const chip = strip?.children[i] as HTMLElement | undefined;
    if (strip && chip) strip.scrollTo({ left: chip.offsetLeft - strip.offsetLeft - 60, behavior: 'smooth' });
  }, [i]);

  const next = (e: AnimationEvent) => {
    if (e.animationName !== 'pub-progress') return;
    const n = (i + 1) % PAIRS.length;
    setI(n);
    if (n === 0) setPlaying(false);
  };

  return (
    <section className="pub-hero">
      <div className="pub-wrap pub-hero-grid">
        <div className="pub-hero-copy">
          <h1 className="pub-h1">
            <span className="sr-only">Meet the co-founder, client or mentor who’s looking for you too.</span>
            <span aria-hidden="true">Meet the <span className="hero-word"><span key={pair.who}>{pair.who}</span></span><br />who’s looking<br />for you too.</span>
          </h1>
          <p className="pub-lead">Everyone here says what they need. You see who fits, and why.</p>
          <div className="pub-hero-action">
            <a href="/signup" className="pub-btn">Join free</a>
            <span>No card, nothing to install.</span>
          </div>
        </div>
        <div className="pair" data-playing={playing}>
          <div className="pair-goals" ref={goals} role="group" aria-label="What are you looking for?" onAnimationEnd={next}>
            {PAIRS.map((p, n) => (
              <button key={p.goal} type="button" aria-pressed={n === i} onClick={() => { setI(n); setPlaying(false); setChosen(true); }}>{p.goal}</button>
            ))}
          </div>
          <div className="pair-board" key={i} aria-live={chosen ? 'polite' : 'off'}><Board pair={pair} /></div>
          <div className="pair-foot">
            <p className="pair-note">Example profiles</p>
            <PlayButton playing={playing} onClick={() => setPlaying(p => !p)} />
          </div>
        </div>
      </div>
    </section>
  );
}
