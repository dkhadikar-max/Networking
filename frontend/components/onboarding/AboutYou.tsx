'use client';

export type Gender = 'woman' | 'man' | 'nonbinary' | 'undisclosed';
export type AboutAnswer = { day: string; month: string; year: string; gender: Gender | null };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const GENDERS: { value: Gender; label: string }[] = [
  { value: 'woman', label: 'Woman' }, { value: 'man', label: 'Man' },
  { value: 'nonbinary', label: 'Non-binary' }, { value: 'undisclosed', label: 'Prefer not to say' },
];

// YYYY-MM-DD once a real date is chosen (31 February isn't one), else null.
export function birthDateOf({ day, month, year }: AboutAnswer): string | null {
  if (!day || !month || !year) return null;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const d = new Date(iso + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

// Birthday and gender. Three lists, not a calendar: reaching a birth year in a phone's calendar takes many taps.
export default function AboutYou({ value, onChange, error }: { value: AboutAnswer; onChange: (v: AboutAnswer) => void; error: string }) {
  const thisYear = new Date().getFullYear();
  const list = (key: 'day' | 'month' | 'year', label: string, options: { value: string; label: string }[]) => (
    <select className="ob-input" aria-label={`Birth ${key}`} aria-invalid={!!error} id={`ob-birth-${key}`} value={value[key]}
      onChange={e => onChange({ ...value, [key]: e.target.value })}>
      <option value="">{label}</option>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  const numbers = (from: number, count: number, step: 1 | -1) =>
    Array.from({ length: count }, (_, i) => String(from + i * step)).map(n => ({ value: n, label: n }));

  return (
    <>
      <div className="ob-section" role="group" aria-labelledby="ob-birthday">
        <div className="ob-label" id="ob-birthday">Your birthday <small>private</small></div>
        <p className="ob-help">BYN is for people 18 and over. Other members never see this.</p>
        <div className="ob-birthday">
          {list('day', 'Day', numbers(1, 31, 1))}
          {list('month', 'Month', MONTHS.map((m, i) => ({ value: String(i + 1), label: m })))}
          {list('year', 'Year', numbers(thisYear - 17, 90, -1))}
        </div>
        {error && <p role="alert" style={{ fontSize: 13, color: '#B45309', margin: '8px 2px 0' }}>{error}</p>}
      </div>
      <div className="ob-section" role="group" aria-labelledby="ob-gender">
        <div className="ob-label" id="ob-gender">Your gender <small>private, optional</small></div>
        <div className="ob-chips">
          {GENDERS.map(g => (
            <button key={g.value} type="button" className="ob-chip" aria-pressed={value.gender === g.value}
              onClick={() => onChange({ ...value, gender: value.gender === g.value ? null : g.value })}>{g.label}</button>
          ))}
        </div>
      </div>
    </>
  );
}
