'use client';

import { useState } from 'react';
import { apiDelete, apiPost } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { IconMore } from '@/components/ui/BynIcons';
import SafetyDialog, { DANGER_BUTTON, DialogError, QUIET_BUTTON } from '@/components/safety/SafetyDialog';
import ReportForm from '@/components/safety/ReportForm';

type Step = 'menu' | 'report' | 'reported' | 'already' | 'unmatch' | 'block';

// The "More options" button on another member's profile and in chat: report or block them.
export default function MemberSafetyMenu({ memberId, memberName, connectionId, onBlocked, className = '' }: {
  memberId: string;
  memberName: string;
  connectionId?: string; // the chat it was opened in, which they can then also end here
  onBlocked: () => void; // leave the screen: the profile and conversation no longer exist for this member
  className?: string;
}) {
  const toast = useToast();
  const [step, setStep] = useState<Step | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function go(next: Step | null) { setError(''); setStep(next); }

  async function unmatch() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      // 404: they ended it first, so there is nothing left to delete.
      await apiDelete(`/api/connections/${connectionId}`).catch(err => { if ((err as { status?: number }).status !== 404) throw err; });
      setStep(null);
      toast('Unmatched. The chat is deleted.', 'success');
      onBlocked();
    } catch {
      setError('We could not unmatch you. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function block() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await apiPost('/api/block', { targetId: memberId });
      setStep(null);
      toast(`${memberName} is blocked`, 'success');
      onBlocked();
    } catch (err) {
      setError((err as { status?: number }).status === 404
        ? 'This account is no longer available.'
        : 'We could not confirm the block. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const titles: Record<Step, string> = {
    menu: memberName,
    report: `Report ${memberName}`,
    reported: 'Report sent',
    already: 'Already reported',
    unmatch: `Unmatch ${memberName}?`,
    block: `Block ${memberName}?`,
  };

  return (
    <>
      <button type="button" onClick={() => go('menu')} aria-label="More options" aria-haspopup="dialog" title="More options"
        className={`w-9 h-9 flex items-center justify-center rounded-full text-slate-500 hover:text-slate-700 hover:bg-slate-50 active:scale-90 transition-all cursor-pointer ${className}`}>
        <IconMore size={18} />
      </button>

      {step && (
        <SafetyDialog title={titles[step]} busy={busy} onClose={() => go(null)}>
          {step === 'menu' && (
            <div className="flex flex-col gap-2">
              {connectionId && <button type="button" onClick={() => go('unmatch')} className={QUIET_BUTTON}>Unmatch and delete chat</button>}
              <button type="button" onClick={() => go('report')} className={QUIET_BUTTON}>Report</button>
              <button type="button" onClick={() => go('block')} className={`${QUIET_BUTTON} text-red-600!`}>Block</button>
            </div>
          )}

          {step === 'report' && (
            <ReportForm memberId={memberId} busy={busy} onBusy={setBusy} onSent={already => go(already ? 'already' : 'reported')} />
          )}

          {(step === 'reported' || step === 'already') && (
            <>
              <p className="mb-4 text-[14px] leading-relaxed text-slate-600">
                {step === 'reported' ? 'Thanks for telling us.' : 'You have reported this member before, so we did not send a second report.'} They can still contact you unless you block them.
              </p>
              <div className="flex flex-col gap-2">
                <button type="button" onClick={() => go('block')} className={`${QUIET_BUTTON} text-red-600!`}>Block</button>
                <button type="button" onClick={() => go(null)} className={QUIET_BUTTON}>Done</button>
              </div>
            </>
          )}

          {step === 'unmatch' && (
            <>
              <ul className="mb-4 pl-5 list-disc flex flex-col gap-1.5 text-[14px] leading-relaxed text-slate-600">
                <li>You will no longer be connected, and your whole conversation is deleted for both of you.</li>
                <li>We do not tell them. You cannot undo this.</li>
                <li>You may see each other again later. To stop that, block them instead.</li>
              </ul>
              {error && <DialogError>{error}</DialogError>}
              <div className="flex flex-col gap-2">
                <button type="button" onClick={unmatch} disabled={busy} className={DANGER_BUTTON}>{busy ? 'Deleting…' : 'Unmatch and delete'}</button>
                <button type="button" onClick={() => go(null)} disabled={busy} className={QUIET_BUTTON}>Cancel</button>
              </div>
            </>
          )}

          {step === 'block' && (
            <>
              <ul className="mb-4 pl-5 list-disc flex flex-col gap-1.5 text-[14px] leading-relaxed text-slate-600">
                <li>You will not see each other or be able to message.</li>
                <li>If you are connected, that ends and your whole conversation is deleted for both of you.</li>
                <li>We do not tell them. You cannot undo this in the app.</li>
              </ul>
              {error && <DialogError>{error}</DialogError>}
              <div className="flex flex-col gap-2">
                <button type="button" onClick={block} disabled={busy} className={DANGER_BUTTON}>{busy ? 'Blocking…' : 'Block'}</button>
                <button type="button" onClick={() => go(null)} disabled={busy} className={QUIET_BUTTON}>Cancel</button>
              </div>
            </>
          )}
        </SafetyDialog>
      )}
    </>
  );
}
