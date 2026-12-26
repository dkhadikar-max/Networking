'use client';

import { useState } from 'react';

// Two example members whose "looking for" and "working on" answer each other.
// This is the overlap server.js checks (exploringMatchesWorkingOn) when it
// tells a member "Their work connects to what you're exploring". The people
// are invented, so they have no names and the caption calls them examples.
// Goal labels are the ones members pick in onboarding (IntentSelector).
type Person = { place: string; seeks: string; does: string };
const PAIRS: { goal: string; you: Person; them: Person }[] = [
  {
    goal: 'Co-founder',
    you: { place: 'Nairobi', seeks: 'An engineer to build a clinic booking app with me', does: 'Signing up our first clinics' },
    them: { place: 'Berlin', does: 'Booking and payment systems', seeks: 'A product that already has customers waiting' },
  },
  {
    goal: 'Clients',
    you: { place: 'Lisbon', seeks: 'Small shops that need a better checkout', does: 'Building online stores as a freelancer' },
    them: { place: 'Toronto', does: 'Moving a homeware shop online', seeks: 'A developer to rebuild our checkout' },
  },
  {
    goal: 'Mentorship',
    you: { place: 'Manila', seeks: 'Someone who has launched a product before', does: 'My first app, nearly ready to launch' },
    them: { place: 'London', does: 'Advising small product teams', seeks: 'First-time founders to mentor' },
  },
  {
    goal: 'Hiring',
    you: { place: 'Dubai', seeks: 'A designer to join a small health team', does: 'A sleep app people already pay for' },
    them: { place: 'São Paulo', does: 'Designing health apps, freelance', seeks: 'One team to join for good' },
  },
  {
    goal: 'Investment',
    you: { place: 'Bengaluru', seeks: 'A first investor who knows farming', does: 'Delivering supplies to small farms' },
    them: { place: 'Singapore', does: 'Investing in food and farming', seeks: 'Early teams with real customers' },
  },
];

function Field({ kind, text }: { kind: 'seeks' | 'does'; text: string }) {
  return (
    <div className="pair-field" data-kind={kind}>
      <dt>{kind === 'seeks' ? 'Looking for' : 'Working on'}</dt>
      <dd>{text}</dd>
    </div>
  );
}

export type Goal = 'Co-founder' | 'Clients' | 'Mentorship' | 'Hiring' | 'Investment';

function Board({ pair: { you, them } }: { pair: (typeof PAIRS)[number] }) {
  return (
    <>
      <dl className="pair-card pair-you">
        <div className="pair-who"><strong>You</strong><span>{you.place}</span></div>
        <Field kind="seeks" text={you.seeks} />
        <Field kind="does" text={you.does} />
      </dl>
      <span className="pair-link pair-link-1" aria-hidden="true" />
      <span className="pair-link pair-link-2" aria-hidden="true" />
      <dl className="pair-card pair-them">
        <div className="pair-who"><strong>Your match</strong><span>{them.place}</span></div>
        <Field kind="does" text={them.does} />
        <Field kind="seeks" text={them.seeks} />
      </dl>
    </>
  );
}

// One fixed example, for pages about a single goal.
export function PairExample({ goal = 'Co-founder' }: { goal?: Goal }) {
  return (
    <div className="pair">
      <div className="pair-board"><Board pair={PAIRS.find(p => p.goal === goal) ?? PAIRS[0]} /></div>
      <p className="pair-note">Example profiles. Each person’s work answers what the other is looking for.</p>
    </div>
  );
}

export default function Pairing() {
  const [i, setI] = useState(0);

  return (
    <div className="pair">
      <p className="pair-ask" id="pair-ask">What are you looking for?</p>
      <div className="pair-goals" role="group" aria-labelledby="pair-ask">
        {PAIRS.map((p, n) => (
          <button key={p.goal} type="button" aria-pressed={n === i} onClick={() => setI(n)}>{p.goal}</button>
        ))}
      </div>
      <div className="pair-board" key={i} aria-live="polite"><Board pair={PAIRS[i]} /></div>
      <p className="pair-note">Example profiles. When someone’s work lines up with what you need, BYN says so on their card.</p>
    </div>
  );
}
