'use client';

import { useState } from 'react';
import { apiPost } from '@/lib/api';
import { DialogError, PRIMARY_BUTTON } from '@/components/safety/SafetyDialog';

const REASONS = [
  'Spam or scam',
  'Fake profile or impersonation',
  'Harassment or abuse',
  'Inappropriate content',
  'Something else',
] as const;
const OTHER = 'Something else';
const MAX_DETAILS = 400; // the server keeps 500 characters of reason and details together

type Target = { kind: 'member' | 'post'; id: string };

function failureMessage(err: unknown, kind: Target['kind']): string {
  const { status } = err as { status?: number };
  if (status === 429) return 'You have sent several reports recently. Please wait an hour and try again.';
  if (status === 404) return kind === 'post' ? 'This post is no longer available.' : 'This account is no longer available.';
  return 'We could not send your report. Please try again.';
}

export default function ReportForm({ target, busy, onBusy, onSent }: {
  target: Target;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onSent: (alreadyReported: boolean) => void;
}) {
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');

  const needsDetails = reason === OTHER;
  const ready = !!reason && (!needsDetails || !!details.trim());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    onBusy(true);
    setError('');
    const text = details.trim() ? `${reason}: ${details.trim()}` : reason;
    try {
      if (target.kind === 'post') await apiPost(`/api/circles/posts/${target.id}/report`, { reason: text });
      else await apiPost('/api/report', { targetId: target.id, reason: text });
      onSent(false);
    } catch (err) {
      const { status, message } = err as { status?: number; message?: string };
      if (status === 400 && /already reported/i.test(message ?? '')) onSent(true);
      else setError(failureMessage(err, target.kind));
    } finally {
      onBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="mb-3 border-0 p-0 m-0">
        <legend className="mb-2 text-[13px] text-slate-600">What is wrong?</legend>
        <div className="flex flex-col gap-1.5">
          {REASONS.map(r => (
            <label key={r} className={`flex items-center gap-3 min-h-11 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${reason === r ? 'border-[#157A6E] bg-teal-50/40' : 'border-slate-200'}`}>
              <input type="radio" name="report-reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="w-4 h-4 accent-[#157A6E]" />
              <span className="text-[14px] text-slate-800">{r}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block mb-4">
        <span className="block mb-1 text-[13px] text-slate-600">{needsDetails ? 'Tell us what happened' : 'Details (optional)'}</span>
        {/* 16px: iOS zooms the page into any smaller field. */}
        <textarea value={details} onChange={e => setDetails(e.target.value)} disabled={busy} required={needsDetails} maxLength={MAX_DETAILS} rows={3}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[16px] text-slate-900 resize-none focus:outline-2 focus:outline-[#157A6E]" />
      </label>
      {error && <DialogError>{error}</DialogError>}
      <button type="submit" disabled={!ready || busy} className={PRIMARY_BUTTON}>{busy ? 'Sending…' : 'Send report'}</button>
    </form>
  );
}
