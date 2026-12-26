'use client';

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from '@/components/ui/BynIcons';

export const PRIMARY_BUTTON = 'w-full min-h-11 px-4 py-2.5 rounded-lg bg-[#157A6E] hover:bg-[#0D6E63] text-white text-[14px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer';
export const DANGER_BUTTON = 'w-full min-h-11 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[14px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer';
export const QUIET_BUTTON = 'w-full min-h-11 px-4 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[14px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer';

// Bottom sheet on a phone, centered card on a wider screen. Render it only while open.
// A native modal <dialog>: the browser keeps focus inside, makes the page behind it inert, and gives
// focus back to the control that opened it. `busy` holds it open while a request is in flight, so
// nobody closes it without learning whether the block, report or deletion went through.
export default function SafetyDialog({ title, busy = false, onClose, children }: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  // Layout effect: its cleanup runs while the dialog is still in the page, which close() needs to
  // return focus.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  // Each step of a flow has its own title. Start the reader there, on opening and on every new step.
  useLayoutEffect(() => { headingRef.current?.focus(); }, [title]);

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      // The browser may close it anyway on a repeated Escape; keep React's state in step.
      onClose={() => { if (!ref.current?.open) onClose(); }}
      onClick={e => { e.stopPropagation(); if (e.target === ref.current && !busy) onClose(); }}
      onKeyDown={e => e.stopPropagation()}
      className="fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-full max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-0 text-left text-slate-900 shadow-xl backdrop:bg-black/40 sm:inset-0 sm:m-auto sm:h-fit sm:max-w-sm sm:rounded-2xl"
    >
      <div className="p-5" style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}>
        <div className="flex items-start justify-between gap-3 mb-2">
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="min-w-0 text-[16px] font-bold text-slate-900 leading-snug [overflow-wrap:anywhere]" style={{ outline: 'none' }}>
            {title}
          </h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="-mr-2 -mt-2 w-10 h-10 shrink-0 flex items-center justify-center rounded-full text-slate-500 hover:text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer">
            <IconClose size={16} />
          </button>
        </div>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}

export function DialogError({ children }: { children: ReactNode }) {
  return <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] leading-snug text-red-700">{children}</p>;
}
