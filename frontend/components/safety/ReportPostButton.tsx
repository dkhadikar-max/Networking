'use client';

import { useState } from 'react';
import { IconFlag } from '@/components/ui/BynIcons';
import SafetyDialog, { QUIET_BUTTON } from '@/components/safety/SafetyDialog';
import ReportForm from '@/components/safety/ReportForm';

export default function ReportPostButton({ postId, authorName }: { postId: string; authorName: string }) {
  const [step, setStep] = useState<'form' | 'sent' | 'already' | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setStep('form')} aria-label={`Report post by ${authorName}`} aria-haspopup="dialog" title="Report post"
        className="ml-auto w-10 h-10 shrink-0 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-700 hover:bg-slate-100 active:scale-95 transition-all cursor-pointer">
        <IconFlag size={16} />
      </button>

      {step && (
        <SafetyDialog title={step === 'form' ? 'Report this post' : step === 'sent' ? 'Report sent' : 'Already reported'} busy={busy} onClose={() => setStep(null)}>
          {step === 'form' ? (
            <ReportForm target={{ kind: 'post', id: postId }} busy={busy} onBusy={setBusy} onSent={already => setStep(already ? 'already' : 'sent')} />
          ) : (
            <>
              <p className="mb-4 text-[14px] leading-relaxed text-slate-600">
                {step === 'sent' ? 'Thanks for telling us.' : 'You have reported this post before, so we did not send a second report.'} To stop seeing {authorName}, open their profile and block them.
              </p>
              <button type="button" onClick={() => setStep(null)} className={QUIET_BUTTON}>Done</button>
            </>
          )}
        </SafetyDialog>
      )}
    </>
  );
}
