'use client';

export const POPULAR_INTERESTS = [
  'Startups','SaaS','AI / ML','VC / Investing','Product Management','Engineering',
  'Design','Marketing','Sales','E-commerce','Creator Economy','Finance',
  'B2B','Freelancing','Leadership','Community Building','Climate Tech','EdTech',
  'HealthTech','Web3 / Crypto',
];

interface Props {
  selected: string[];
  onChange: (tags: string[]) => void;
  // Interests already on the profile (Discover sheet): shown as selected and
  // not removable here, so the sheet only ever adds.
  locked?: string[];
}

export default function OpportunityTags({ selected, onChange, locked = [] }: Props) {
  const toggle = (tag: string) => {
    if (locked.includes(tag)) return;
    onChange(selected.includes(tag) ? selected.filter(t => t !== tag) : [...selected, tag]);
  };
  const all = [...locked.filter(t => !POPULAR_INTERESTS.includes(t)), ...POPULAR_INTERESTS];

  return (
    <div className="ob-chips" role="group" aria-label="Interests">
      {all.map(tag => {
        const active = selected.includes(tag) || locked.includes(tag);
        return (
          <button
            key={tag}
            type="button"
            className="ob-chip"
            aria-pressed={active}
            onClick={() => toggle(tag)}
          >
            {active && (
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            )}
            {tag}
          </button>
        );
      })}
    </div>
  );
}
