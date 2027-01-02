'use client';

import { useId } from 'react';
import type { HelpMode, User } from '@/lib/types';

// The optional "Why now" part of the profile editor. The server validates all of it
// (why-now.js validateProfileFields); limits here only help while typing.

export type WhyNowForm = {
  right_now: string;
  help_modes: HelpMode[];
  help_topic: string;
  company_name: string;
  company_website: string;
  careers_url: string;
  update_text: string;
  update_url: string;
  update_date: string;
  news_reminders: boolean;
};

export function whyNowFormOf(user: User): WhyNowForm {
  return {
    right_now: user.right_now ?? '',
    help_modes: user.can_help?.modes ?? [],
    help_topic: user.can_help?.topic ?? '',
    company_name: user.company_name ?? '',
    company_website: user.company_website ?? '',
    careers_url: user.careers_url ?? '',
    update_text: user.company_update?.text ?? '',
    update_url: user.company_update?.source_url ?? '',
    update_date: user.company_update?.date ?? '',
    news_reminders: user.news_reminders !== false,
  };
}

export function whyNowPayload(f: WhyNowForm) {
  return {
    right_now: f.right_now,
    can_help: { modes: f.help_modes, topic: f.help_topic },
    company_name: f.company_name,
    company_website: f.company_website,
    careers_url: f.careers_url,
    company_update: { text: f.update_text, source_url: f.update_url, date: f.update_date },
    news_reminders: f.news_reminders,
  };
}

const MODES: { value: HelpMode; label: string; says: string }[] = [
  { value: 'decide', label: 'I decide on it', says: 'you decide on' },
  { value: 'introduce', label: 'I can introduce people', says: 'you can make introductions around' },
  { value: 'advise', label: 'I can advise', says: 'you can advise on' },
];

export default function WhyNowFields({ form, onChange }: { form: WhyNowForm; onChange: (f: WhyNowForm) => void }) {
  const id = useId();
  const set = (key: keyof WhyNowForm) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...form, [key]: e.target.value });
  const toggleMode = (m: HelpMode) => onChange({
    ...form, help_modes: form.help_modes.includes(m) ? form.help_modes.filter(x => x !== m) : [...form.help_modes, m],
  });
  const topic = form.help_topic.trim();
  const company = form.company_name.trim();
  const update = form.update_text.trim();
  const previewModes = MODES.filter(m => form.help_modes.includes(m.value));
  const hasPreview = form.right_now.trim() || (topic && previewModes.length > 0) || (company && update);

  return (
    <div className="profile-panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <p className="panel-title">Why now</p>
        <p style={{ fontSize: 13, color: 'var(--sub)', margin: '4px 0 0', lineHeight: 1.5 }}>
          Optional. People you connect with see this for seven days, to help you both start a conversation.
        </p>
      </div>

      <div>
        <label className="pe-label" htmlFor={`${id}-now`}>Right now I&rsquo;m…</label>
        <input id={`${id}-now`} type="text" value={form.right_now} onChange={set('right_now')} maxLength={140}
          placeholder="getting our onboarding ready for European customers" className="pe-input" />
      </div>

      <div role="group" aria-labelledby={`${id}-help`}>
        <span className="pe-label" id={`${id}-help`}>How you can help</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          {MODES.map(m => (
            <button key={m.value} type="button" aria-pressed={form.help_modes.includes(m.value)} onClick={() => toggleMode(m.value)}
              className={'pe-chip' + (form.help_modes.includes(m.value) ? ' active' : '')}>
              {m.label}
            </button>
          ))}
        </div>
        <input type="text" value={form.help_topic} onChange={set('help_topic')} maxLength={60} aria-label="Topic you can help with"
          placeholder="Topic, e.g. customer onboarding" className="pe-input" />
      </div>

      <div>
        <label className="pe-label" htmlFor={`${id}-site`}>Company website</label>
        <input id={`${id}-site`} type="url" value={form.company_website} onChange={set('company_website')} maxLength={500} placeholder="https://company.com" className="pe-input" />
      </div>
      <div>
        <label className="pe-label" htmlFor={`${id}-careers`}>Careers page</label>
        <input id={`${id}-careers`} type="url" value={form.careers_url} onChange={set('careers_url')} maxLength={500} placeholder="https://company.com/careers" className="pe-input" />
      </div>

      <div>
        <label className="pe-label" htmlFor={`${id}-update`}>Company update</label>
        <input id={`${id}-update`} type="text" value={form.update_text} onChange={set('update_text')} maxLength={120}
          placeholder="Launched a driver app" className="pe-input" aria-describedby={`${id}-update-note`} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <input type="url" value={form.update_url} onChange={set('update_url')} maxLength={500} aria-label="Link to the source of the company update"
            placeholder="Link, e.g. a LinkedIn post" className="pe-input" style={{ flex: '2 1 200px', width: 'auto', minWidth: 0 }} />
          <input type="date" value={form.update_date} onChange={set('update_date')} aria-label="Date of the company update"
            className="pe-input" style={{ flex: '1 1 140px', width: 'auto', minWidth: 0 }} />
        </div>
        <p id={`${id}-update-note`} style={{ fontSize: 12, color: 'var(--sub)', margin: '6px 0 0', lineHeight: 1.5 }}>
          Something public from the last 90 days, with a link and date. Leave out salaries, layoffs and percentages.
        </p>
        {company && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 13, color: 'var(--text)', cursor: 'pointer' }}>
            <input type="checkbox" checked={form.news_reminders} onChange={e => onChange({ ...form, news_reminders: e.target.checked })}
              style={{ width: 16, height: 16, accentColor: '#157A6E' }} />
            Remind me once a week to share company news
          </label>
        )}
      </div>

      {hasPreview && (
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, fontSize: 14, lineHeight: 1.55, color: 'var(--text)', overflowWrap: 'anywhere' }}>
          <span className="pe-label">What your connections may see</span>
          {form.right_now.trim() && <p style={{ margin: '0 0 6px' }}>&ldquo;Right now I&rsquo;m {form.right_now.trim()}&rdquo;</p>}
          {topic && previewModes.length > 0 && <p style={{ margin: '0 0 6px' }}>You say {previewModes[0].says} {topic}</p>}
          {company && update && <p style={{ margin: 0 }}>At {company}: {update}</p>}
        </div>
      )}
    </div>
  );
}
