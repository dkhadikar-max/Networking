// Two example members whose "looking for" and "working on" answer each other.
// This is the overlap server.js checks (exploringMatchesWorkingOn) when it
// tells a member "Their work connects to what you're exploring". The people
// are invented, so they have no names and the caption calls them examples.
// Goal labels are the ones members pick in onboarding (IntentSelector).
type Person = { place: string; seeks: string; does: string };
export const PAIRS: { goal: string; who: string; you: Person; them: Person }[] = [
  {
    goal: 'Co-founder', who: 'co-founder',
    you: { place: 'Nairobi', seeks: 'An engineer to build with', does: 'A clinic booking app' },
    them: { place: 'Berlin', does: 'Booking software', seeks: 'A product to join' },
  },
  {
    goal: 'Clients', who: 'client',
    you: { place: 'Lisbon', seeks: 'Shops that need a website', does: 'Building online stores' },
    them: { place: 'Toronto', does: 'Moving a shop online', seeks: 'A store developer' },
  },
  {
    goal: 'Mentorship', who: 'mentor',
    you: { place: 'Manila', seeks: 'Advice on a first launch', does: 'My first app' },
    them: { place: 'London', does: 'Advising product teams', seeks: 'New founders to mentor' },
  },
  {
    goal: 'Hiring', who: 'teammate',
    you: { place: 'Dubai', seeks: 'A designer for our team', does: 'A sleep app' },
    them: { place: 'São Paulo', does: 'Designing health apps', seeks: 'One team to join' },
  },
  {
    goal: 'Investment', who: 'investor',
    you: { place: 'Bengaluru', seeks: 'A first investor', does: 'Supplies for small farms' },
    them: { place: 'Singapore', does: 'Investing in farming', seeks: 'Early farming startups' },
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

export function Board({ pair: { you, them } }: { pair: (typeof PAIRS)[number] }) {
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
