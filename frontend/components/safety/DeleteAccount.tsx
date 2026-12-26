'use client';

import { useState } from 'react';
import { apiDelete, clearToken } from '@/lib/api';
import { clearWhyNowCache } from '@/lib/whyNow';
import SafetyDialog, { DANGER_BUTTON, DialogError, QUIET_BUTTON } from '@/components/safety/SafetyDialog';

const CONFIRM_WORD = 'DELETE';

export default function DeleteAccount({ premium }: { premium?: boolean }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const confirmed = typed.trim().toUpperCase() === CONFIRM_WORD;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!confirmed || busy) return;
    setBusy(true);
    setError('');
    try {
      await apiDelete('/api/me');
      clearToken();
      clearWhyNowCache();
      // A full page load, so nothing of the deleted account stays in memory. Stays busy until it lands.
      window.location.replace('/login?deleted=1');
    } catch {
      // The server removes data step by step, so a failure can leave some of it already gone.
      setError('We could not finish deleting your account. Some of your data may already be gone. Please try again, or contact us if it keeps failing.');
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => { setTyped(''); setError(''); setOpen(true); }} aria-haspopup="dialog"
        className="py-2.5 text-[14px] text-left text-slate-600 hover:text-red-700 active:opacity-60 transition-colors cursor-pointer">
        Delete account
      </button>

      {open && (
        <SafetyDialog title="Delete your account?" busy={busy} onClose={() => setOpen(false)}>
          <form onSubmit={submit}>
            <ul className="mb-3 pl-5 list-disc flex flex-col gap-1.5 text-[14px] leading-relaxed text-slate-600">
              <li>Your profile, photos and the messages you sent are deleted, and your Circle posts stop showing.</li>
              <li>People you talked to keep their own messages, from a chat with &quot;Deleted User&quot;.</li>
              {premium && <li>Your Premium ends now, including any time you have left.</li>}
              <li>We keep payment records and reports. See our <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#157A6E] underline">Privacy Policy</a>.</li>
            </ul>
            <p className="mb-3 text-[14px] font-semibold text-slate-900">This happens right away and cannot be undone.</p>
            <label className="block mb-4">
              <span className="block mb-1 text-[13px] text-slate-600">Type {CONFIRM_WORD} to confirm</span>
              <input type="text" value={typed} onChange={e => setTyped(e.target.value)} disabled={busy} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                className="w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-[16px] text-slate-900 focus:outline-2 focus:outline-red-600" />
            </label>
            {error && <DialogError>{error}</DialogError>}
            <div className="flex flex-col gap-2">
              <button type="submit" disabled={!confirmed || busy} className={DANGER_BUTTON}>{busy ? 'Deleting…' : 'Delete my account'}</button>
              <button type="button" onClick={() => setOpen(false)} disabled={busy} className={QUIET_BUTTON}>Cancel</button>
            </div>
          </form>
        </SafetyDialog>
      )}
    </>
  );
}
