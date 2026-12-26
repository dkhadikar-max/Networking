'use client';

import { useId, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { apiPut } from '@/lib/api';
import { companyNewsWanted, promptDraft, promptDue, snoozePrompt } from '@/lib/whyNow';
import type { User } from '@/lib/types';

// Asked right after a match, when it pays off: one line about now, and optionally some company news.
// The server validates all of it (why-now.js validateProfileFields).

const quiet = 'text-[13px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer py-2 px-1';
const primary = 'px-4 py-2 rounded-xl bg-[#157A6E] hover:bg-[#0D6E63] text-white text-[13px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

const withScheme = (url: string) => (!url || /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);

type Props = {
  /** The match's first name. */
  name: string;
  /** In chat: one line until it is tapped. */
  collapsed?: boolean;
  /** Lets the chat fold the insight away, so there is room to type. */
  onOpen?: () => void;
};

export default function WhyNowPrompt(props: Props) {
  const { user } = useAuth();
  if (!user?.why_now_enabled) return null;
  return <Prompt key={user.id} user={user} {...props} />;
}

function Prompt({ user, name, collapsed, onOpen }: Props & { user: User }) {
  const { setUser } = useAuth();
  const id = useId();
  const [due, setDue] = useState(() => promptDue(user.id));
  const [open, setOpen] = useState(!collapsed);
  const current = user.right_now ?? '';
  // Someone who has already written a line is only asked whether it still holds.
  const [editing, setEditing] = useState(!current);
  const [askNews] = useState(() => companyNewsWanted(user));
  const [askCompany] = useState(!user.company_name);
  const [newsOpen, setNewsOpen] = useState(() => !!promptDraft.get(user.id)?.newsOpen);
  const [form, setForm] = useState(() => promptDraft.get(user.id)?.form ?? { now: current, company: '', news: '', link: '', date: '' });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Kept while they move from the match screen to the chat, so a half-written answer isn't lost.
  function keep(next: typeof form, news = newsOpen) {
    setForm(next);
    promptDraft.set(user.id, { form: next, newsOpen: news });
  }
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => keep({ ...form, [key]: e.target.value });

  function close(days: number) {
    snoozePrompt(user.id, days);
    promptDraft.delete(user.id);
    setDue(false);
  }

  const nowChanged = form.now.trim() !== current;
  const hasNews = newsOpen && !!(form.news.trim() || form.link.trim());

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving || (!nowChanged && !hasNews)) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiPut<User>('/api/me', {
        ...(nowChanged ? { right_now: form.now.trim() } : {}),
        ...(hasNews && askCompany ? { company_name: form.company.trim() } : {}),
        ...(hasNews ? { company_update: { text: form.news.trim(), source_url: withScheme(form.link.trim()), date: form.date } } : {}),
      });
      snoozePrompt(user.id, 30);
      promptDraft.delete(user.id);
      setSaved(true);
      setUser({ ...user, ...updated });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'That didn’t save. Please try again');
    } finally { setSaving(false); }
  }

  if (saved) {
    return <p role="status" className="m-0 py-2 text-left text-[13px] font-semibold text-[#157A6E]">Saved. {name} can see it when they open your match.</p>;
  }
  if (!due) return null;

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-3">
        <button type="button" className={`${quiet} text-left min-w-0`} aria-expanded={false} onClick={() => { setOpen(true); onOpen?.(); }}>
          Give {name} a reason to reply: <span className="text-[#157A6E]">{current ? 'check what you’re doing now' : 'say what you’re doing now'}</span>
        </button>
        <button type="button" className={`${quiet} shrink-0`} onClick={() => close(7)}>Skip</button>
      </div>
    );
  }

  if (!editing) {
    return (
      <section aria-label="Is this still true?" className="text-left text-sm text-slate-700">
        <p className="m-0 font-bold text-slate-900">Is this still true?</p>
        <p className="m-0 mt-1 break-words">&ldquo;Right now I&rsquo;m {current}&rdquo;</p>
        <div className="flex items-center gap-3 mt-2">
          <button type="button" className={primary} onClick={() => close(30)}>Yes</button>
          <button type="button" className={quiet} onClick={() => setEditing(true)}>Update</button>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={save} aria-label="Tell your match what you’re doing now" className="text-left text-sm text-slate-700">
      <p className="m-0 font-bold text-slate-900">Give {name} a reason to write</p>
      <p className="m-0 mt-0.5 mb-3 text-[13px] text-slate-500">Everyone you match with sees this for seven days.</p>

      <label className="pe-label" htmlFor={`${id}-now`}>Right now I&rsquo;m…</label>
      <input id={`${id}-now`} type="text" className="pe-input" maxLength={140} value={form.now} onChange={set('now')} placeholder="preparing our launch in Germany" />

      {askNews && !newsOpen && (
        <button type="button" className={quiet} onClick={() => { setNewsOpen(true); keep(form, true); }}>+ Add company news</button>
      )}
      {askNews && newsOpen && (
        <div className="mt-3 flex flex-col gap-2">
          {askCompany && (
            <div>
              <label className="pe-label" htmlFor={`${id}-company`}>Company</label>
              <input id={`${id}-company`} type="text" className="pe-input" maxLength={80} value={form.company} onChange={set('company')} />
            </div>
          )}
          <div>
            <label className="pe-label" htmlFor={`${id}-news`}>What&rsquo;s new{user.company_name ? ` at ${user.company_name}` : ''}?</label>
            <input id={`${id}-news`} type="text" className="pe-input" maxLength={120} value={form.news} onChange={set('news')} placeholder="Opening in Germany" />
          </div>
          <div>
            <label className="pe-label" htmlFor={`${id}-link`}>Link to the news</label>
            <input id={`${id}-link`} type="text" inputMode="url" autoCapitalize="none" className="pe-input" maxLength={500} value={form.link} onChange={set('link')} placeholder="A LinkedIn post or web page" />
          </div>
          <div>
            <label className="pe-label" htmlFor={`${id}-date`}>When was it announced?</label>
            <input id={`${id}-date`} type="date" className="pe-input" value={form.date} onChange={set('date')} />
          </div>
        </div>
      )}

      {error && <p role="alert" className="m-0 mt-2 text-[13px] font-semibold text-red-700">{error}</p>}
      <div className="flex items-center gap-3 mt-3">
        <button type="submit" className={primary} disabled={saving || (!nowChanged && !hasNews)}>{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" className={quiet} onClick={() => close(7)}>Skip</button>
      </div>
    </form>
  );
}
