'use client';

import { useId, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import type { WhyNowInsight, WhyNowSource } from '@/lib/types';
import type { Outcome, ReportKind, ReportReason } from '@/lib/whyNow';

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
// A plain YYYY-MM-DD is a calendar day, so it must not shift with the reader's time zone.
const sourceDay = (day: string) => new Date(day + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'source'; } };

const LINE_LABEL = { recent: 'Recent', hiring: 'Hiring' } as const;
const heading = 'text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1';
const quiet = 'text-[13px] font-semibold text-slate-600 hover:text-slate-900 underline-offset-2 hover:underline cursor-pointer py-2';

// Opening the report options inside a short scrolling panel must not leave them out of sight.
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

function SourceNote({ source, id, name }: { source: WhyNowSource; id: string; name: string }) {
  return (
    <p id={id} className="text-xs text-slate-500 mt-1">
      {name} shared this · {sourceDay(source.date)} ·{' '}
      <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="text-[#157A6E] font-semibold underline break-all">
        {hostOf(source.url)}
      </a>
    </p>
  );
}

type Props = {
  insight: WhyNowInsight;
  onStart: (draft: string) => void;
  onWriteOwn: () => void;
  onReport: (kind: ReportKind, reason: ReportReason) => Promise<void>;
  /** The bar in chat already shows the title and the date. */
  untitled?: boolean;
};

/** The full insight. The order is fixed: reason, their intent, company lines, a way in. */
export default function WhyNow({ insight, onStart, onWriteOwn, onReport, untitled }: Props) {
  const toast = useToast();
  const uid = useId();
  const [openSource, setOpenSource] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [sending, setSending] = useState(false);
  const { reason, intent, company, opener, name } = insight;
  const toggle = (key: string) => setOpenSource(prev => (prev === key ? null : key));

  async function report(kind: ReportKind, why: ReportReason) {
    setSending(true);
    try {
      await onReport(kind, why);
      setReporting(false);
      toast('Thanks for telling us', 'success');
    } catch {
      toast('That didn’t send. Please try again', 'error');
    } finally { setSending(false); }
  }

  const reportOptions: { label: string; kind: ReportKind; why: ReportReason }[] = [
    ...(company || reason.source ? [
      { label: 'The company news is wrong', kind: 'company' as const, why: 'wrong' as const },
      { label: 'The company news is out of date', kind: 'company' as const, why: 'outdated' as const },
    ] : []),
    { label: 'The reason doesn’t fit', kind: 'reason', why: 'wrong' },
    { label: 'Something else', kind: 'other', why: 'other' },
  ];

  return (
    <section aria-label="Why now" className="text-left text-sm text-slate-700 leading-relaxed">
      {!untitled && (
        <div className="flex items-baseline justify-between gap-3 mb-1">
          <h3 className="text-[15px] font-bold text-slate-900 m-0">Why now</h3>
          <span className="text-xs text-slate-500 shrink-0">Here until {shortDate(insight.expires_at)}</span>
        </div>
      )}
      <p className="m-0 text-slate-900 break-words">{reason.text}</p>
      {reason.source && (
        <>
          <button type="button" className="text-xs font-semibold text-slate-500 underline underline-offset-2 cursor-pointer py-1"
            aria-expanded={openSource === 'reason'} aria-controls={`${uid}-reason`} onClick={() => toggle('reason')}>
            Where this is from
          </button>
          {openSource === 'reason' && <SourceNote source={reason.source} id={`${uid}-reason`} name={name} />}
        </>
      )}

      <div className="mt-4">
        <h4 className={heading}>What {name} wants</h4>
        <p className="m-0">{intent.label}</p>
        {intent.right_now && <p className="m-0 mt-0.5 text-slate-600 break-words">&ldquo;Right now I&rsquo;m {intent.right_now}&rdquo;</p>}
      </div>

      {company && (
        <div className="mt-4">
          <h4 className={heading}>At {company.name}</h4>
          <ul className="list-none p-0 m-0">
            {company.lines.map((line, i) => {
              const key = `line-${i}`;
              return (
                <li key={key}>
                  <button type="button" className="w-full flex gap-3 text-left cursor-pointer py-1 hover:text-slate-900"
                    aria-expanded={openSource === key} aria-controls={`${uid}-${key}`} onClick={() => toggle(key)}>
                    <span className="w-14 shrink-0 text-slate-500">{LINE_LABEL[line.kind]}</span>
                    <span className="min-w-0 break-words">{line.text}, {shortDate(line.date + 'T12:00:00')}</span>
                  </button>
                  {openSource === key && <SourceNote source={{ url: line.source_url, date: line.date }} id={`${uid}-${key}`} name={name} />}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="mt-4">
        <h4 className={heading}>A way in, yours to edit</h4>
        <p className="m-0 break-words">{opener}</p>
      </div>

      <button type="button" className="profile-action-btn profile-action-primary w-full mt-4" onClick={() => onStart(opener)}>
        Start with this
      </button>
      <div className="flex items-center justify-between gap-3 mt-1">
        <button type="button" className={quiet} onClick={onWriteOwn}>Write my own</button>
        <button type="button" className={quiet} aria-expanded={reporting} aria-controls={`${uid}-report`} onClick={() => setReporting(r => !r)}>
          This isn&rsquo;t right
        </button>
      </div>
      {reporting && (
        <div ref={reveal} id={`${uid}-report`} className="mt-1 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="m-0 mb-1 text-xs text-slate-600">What isn&rsquo;t right? {name} won&rsquo;t be told.</p>
          {reportOptions.map(o => (
            <button key={o.label} type="button" disabled={sending} onClick={() => report(o.kind, o.why)}
              className="block w-full text-left py-2 text-[13px] font-semibold text-slate-800 hover:text-[#157A6E] cursor-pointer disabled:opacity-50">
              {o.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** In chat: the insight above the messages, shrunk to one line that reopens until it expires. */
export function WhyNowBar({ insight, open, onToggle, ...rest }: Props & { open: boolean; onToggle: () => void }) {
  const id = useId();
  return (
    <div className="shrink-0 border-b border-slate-100 bg-slate-50/70">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={id}
        className="w-full max-w-3xl mx-auto px-4 sm:px-5 py-2.5 flex items-center gap-2 text-left cursor-pointer">
        <span className="text-[13px] font-bold text-[#157A6E] shrink-0">Why now</span>
        <span className="text-[13px] text-slate-600 truncate min-w-0 flex-1">{open ? `Here until ${shortDate(insight.expires_at)}` : insight.reason.text}</span>
        <span className="text-xs font-semibold text-slate-500 shrink-0">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <div id={id} className="max-w-3xl mx-auto px-4 sm:px-5 pb-3 max-h-[60vh] overflow-y-auto">
          <WhyNow insight={insight} {...rest} untitled />
        </div>
      )}
    </div>
  );
}

const OUTCOMES: { label: string; value: Outcome }[] = [
  { label: 'We met', value: 'outcome_met' },
  { label: 'Working on something', value: 'outcome_working' },
  { label: 'Not yet', value: 'outcome_not_yet' },
  { label: 'Not a fit', value: 'outcome_not_fit' },
];

/** Asked once, two weeks after a match. Only a daily total is kept. */
export function OutcomePrompt({ onAnswer }: { onAnswer: (o: Outcome | null) => void }) {
  return (
    <div className="shrink-0 border-b border-slate-100 bg-slate-50/70">
      <div className="max-w-3xl mx-auto px-4 sm:px-5 py-3">
        <div className="flex items-center justify-between gap-3">
          <p className="m-0 text-[13px] font-bold text-slate-900">Did this go anywhere?</p>
          <button type="button" className="text-xs font-semibold text-slate-500 cursor-pointer p-1" onClick={() => onAnswer(null)}>Skip</button>
        </div>
        <div className="flex flex-wrap gap-2 mt-2">
          {OUTCOMES.map(o => (
            <button key={o.value} type="button" onClick={() => onAnswer(o.value)}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-[13px] font-medium text-slate-700 hover:border-[#157A6E] cursor-pointer">
              {o.label}
            </button>
          ))}
        </div>
        <p className="m-0 mt-2 text-xs text-slate-500">Counted anonymously. The other person won&rsquo;t see your answer.</p>
      </div>
    </div>
  );
}
