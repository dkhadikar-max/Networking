'use client';

import { useEffect, useRef, useState } from 'react';
import { CIRCLE_TAGS, type CircleTag } from '@/lib/types';
import { IconClose, IconFilters } from '@/components/ui/BynIcons';

// A small button that opens a search field for topics. Matching runs on the fixed list in the browser,
// so results follow every keystroke; the server is asked only once a topic is picked.
export default function TopicFilter({ value, onChange }: { value: CircleTag | null; onChange: (t: CircleTag | null) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0); // highlighted match
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const q = text.trim().toLowerCase();
  // Names that start with what was typed come first.
  const matches = CIRCLE_TAGS.filter(t => t.toLowerCase().includes(q))
    .sort((a, b) => Number(b.toLowerCase().startsWith(q)) - Number(a.toLowerCase().startsWith(q)));

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  function toggle() { setText(''); setAt(0); setOpen(o => !o); }
  function close() { setOpen(false); button.current?.focus(); }
  function pick(t: CircleTag) { onChange(t === value ? null : t); close(); }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { close(); return; }
    if (!matches.length) return;
    if (e.key === 'Enter') { e.preventDefault(); pick(matches[at]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((at + 1) % matches.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((at + matches.length - 1) % matches.length); }
  }

  return (
    <div className="topic-filter" ref={box}>
      {value && (
        <button type="button" className="topic-chosen" aria-label={`Showing ${value}. Clear this topic`} onClick={() => onChange(null)}>
          {value} <IconClose size={11} strokeWidth={3} />
        </button>
      )}
      <button ref={button} type="button" className={`topic-btn${open || value ? ' on' : ''}`} aria-label="Filter by topic" title="Filter by topic" aria-expanded={open} onClick={toggle}>
        <IconFilters size={16} />
      </button>
      {open && (
        <div className="topic-panel">
          <input
            autoFocus className="circle-field" placeholder="Search topics" autoComplete="off" enterKeyHint="done"
            role="combobox" aria-label="Search topics" aria-expanded="true" aria-controls="topic-list" aria-autocomplete="list"
            aria-activedescendant={matches[at] ? `topic-${at}` : undefined}
            value={text} onChange={e => { setText(e.target.value); setAt(0); }} onKeyDown={onKeyDown}
          />
          <ul id="topic-list" role="listbox" aria-label="Topics">
            {matches.map((t, i) => (
              <li key={t} id={`topic-${i}`} role="option" aria-selected={t === value} className={i === at ? 'at' : undefined} onPointerMove={() => setAt(i)} onClick={() => pick(t)}>{t}</li>
            ))}
          </ul>
          {!matches.length && <p className="circle-hint" role="status">No topic matches “{text.trim()}”</p>}
        </div>
      )}
    </div>
  );
}
