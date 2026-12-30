'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiPut } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import type { ContactSharingSettings as Settings } from '@/lib/types';

// Self-only section of ProfileView. Nothing here is visible to anyone else:
// matches only ever receive a value through an approved (or auto-shared)
// contact request in their conversation — see server.js "CONTACT SHARING".
// The contact email is PRE-FILLED with the login email for convenience, but
// it is not stored, and so can never be shared, until the user saves it.
export default function ContactSharingSettings() {
  const toast = useToast();
  const [loaded, setLoaded] = useState<Settings | null>(null);
  const [mode, setMode] = useState<'ask' | 'auto'>('ask');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [autoPhone, setAutoPhone] = useState(false);
  const [autoEmail, setAutoEmail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // The box is pre-filled with the login email, which is NOT a saved contact email. Only an explicit
  // edit (typing, or ticking its auto-share box) makes the box's value count as one - otherwise a
  // save made for another reason (e.g. the mode) would silently store the login email as shareable.
  const [emailTouched, setEmailTouched] = useState(false);

  useEffect(() => {
    apiGet<Settings>('/api/contact-sharing/settings')
      .then(s => {
        setLoaded(s);
        setMode(s.mode);
        setPhone(s.phone ?? '');
        setEmail(s.contact_email ?? s.login_email ?? '');
        setAutoPhone(s.auto_share_phone);
        setAutoEmail(s.auto_share_email);
      })
      .catch(() => setFailed(true));
  }, []);

  const emailUnsaved = !!loaded && !loaded.contact_email && email.trim() !== '';
  const dirty = !!loaded && (
    mode !== loaded.mode ||
    phone.trim() !== (loaded.phone ?? '') ||
    (emailTouched && email.trim() !== (loaded.contact_email ?? '')) ||
    autoPhone !== loaded.auto_share_phone ||
    autoEmail !== loaded.auto_share_email
  );

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const s = await apiPut<Settings>('/api/contact-sharing/settings', {
        mode,
        phone: phone.trim(),
        // Omitted when untouched so the server keeps whatever is stored (possibly nothing).
        ...(emailTouched ? { contact_email: email.trim() } : {}),
        auto_share_phone: mode === 'auto' && autoPhone && phone.trim() !== '',
        auto_share_email: mode === 'auto' && autoEmail && email.trim() !== '',
      });
      setLoaded({ ...s, login_email: loaded?.login_email });
      setMode(s.mode);
      setPhone(s.phone ?? '');
      setEmail(s.contact_email ?? (emailTouched ? '' : loaded?.login_email ?? ''));
      setEmailTouched(false);
      setAutoPhone(s.auto_share_phone);
      setAutoEmail(s.auto_share_email);
      toast('Contact sharing saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save', 'error');
    } finally {
      setSaving(false);
    }
  }

  const optionCls = (active: boolean) =>
    `w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
      active ? 'border-[#157A6E] bg-teal-50/40' : 'border-slate-200 hover:border-slate-300'
    }`;
  const inputCls = 'w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[14px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#157A6E]';

  return (
    <section id="contact-sharing" style={{ margin: '32px 0', padding: '0 20px', borderTop: '1px solid #F1F5F9', paddingTop: '28px' }}>
      <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#157A6E] mb-1">
        CONTACT SHARING
      </h2>
      <p className="text-[13px] text-slate-500 mb-3 leading-relaxed">
        Choose how BYN shares your contact information when a connection requests it.
      </p>

      {failed ? (
        <p className="text-[13px] text-slate-500">Couldn&apos;t load your contact sharing settings.</p>
      ) : !loaded ? (
        <p className="text-[13px] text-slate-400">Loading…</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Sharing mode" className="flex flex-col gap-2">
            <button type="button" role="radio" aria-checked={mode === 'ask'} onClick={() => setMode('ask')} className={optionCls(mode === 'ask')}>
              <span className="block text-[14px] font-semibold text-slate-900">Ask to Share</span>
              <span className="block text-[12px] text-slate-500 mt-0.5">Approve or decline each request before your details are shared.</span>
            </button>
            <button type="button" role="radio" aria-checked={mode === 'auto'} onClick={() => setMode('auto')} className={optionCls(mode === 'auto')}>
              <span className="block text-[14px] font-semibold text-slate-900">Auto-share</span>
              <span className="block text-[12px] text-slate-500 mt-0.5">Automatically share the details you enable below when a connection requests them.</span>
            </button>
          </div>

          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-slate-700">
                Phone number <span className="font-normal text-slate-400">· not verified</span>
              </span>
              <input type="tel" inputMode="tel" autoComplete="tel" value={phone} maxLength={32}
                onChange={e => setPhone(e.target.value)} placeholder="+91 98765 43210" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-semibold text-slate-700">Contact email</span>
              <input type="email" autoComplete="email" value={email} maxLength={254}
                onChange={e => { setEmail(e.target.value); setEmailTouched(true); }} placeholder="you@example.com" className={inputCls} />
              {emailUnsaved && (
                <span className="text-[11px] text-amber-700">Filled in from your login email. It isn&apos;t shared until you save it.</span>
              )}
            </label>
          </div>

          {mode === 'auto' && (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-[12px] font-semibold text-slate-700 mb-1">Allow these details to be shared automatically</legend>
              {([
                ['Phone number', autoPhone, setAutoPhone, phone.trim() !== ''],
                ['Email address', autoEmail, setAutoEmail, email.trim() !== ''],
              ] as const).map(([label, value, set, hasValue]) => (
                <label key={label} className={`flex items-center gap-2 text-[14px] ${hasValue ? 'text-slate-700 cursor-pointer' : 'text-slate-400'}`}>
                  <input type="checkbox" checked={value && hasValue} disabled={!hasValue}
                    onChange={e => { set(e.target.checked); if (label === 'Email address') setEmailTouched(true); }} className="w-4 h-4 accent-[#157A6E]" />
                  <span>{label}{!hasValue && ' (add it above first)'}</span>
                </label>
              ))}
              <p className="text-[11px] text-slate-400">Anything not enabled stays private and you&apos;ll be asked for permission.</p>
            </fieldset>
          )}

          <button type="button" onClick={save} disabled={!dirty || saving}
            className="self-start px-4 py-2 rounded-lg bg-[#157A6E] hover:bg-[#0D6E63] text-white text-[13px] font-semibold disabled:opacity-40 transition-colors cursor-pointer">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
    </section>
  );
}
