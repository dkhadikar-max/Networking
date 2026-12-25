'use client';

import { useState } from 'react';
import Link from 'next/link';
import { apiPost } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import type { ContactField, ContactRequest } from '@/lib/types';
import { IconPhone, IconMail, IconClose } from '@/components/ui/BynIcons';

// Chat-side contact sharing (server.js "CONTACT SHARING"): the request sheet
// opened from the header's phone / email icons, and the cards merged into the
// message timeline. Every disclosure decision is the server's; these only
// render what GET /api/contact-requests/:connId returned.

const LABEL: Record<ContactField, string> = { phone: 'phone number', email: 'email address' };

function fieldList(r: ContactRequest, which: 'want' | 'granted' | 'open'): ContactField[] {
  const out: ContactField[] = [];
  for (const f of ['phone', 'email'] as const) {
    const want = r[`want_${f}`], granted = r[`granted_${f}`];
    if (which === 'want' ? want : which === 'granted' ? granted : want && !granted) out.push(f);
  }
  return out;
}
const join = (fields: ContactField[]) => fields.map(f => LABEL[f]).join(' and ');

// Mounted only while open (ChatWindow keys it by the tapped field), so the
// preselection is just the initial state.
export function ContactRequestSheet({ initial, connectionId, otherName, onClose, onSent }: {
  initial: ContactField;
  connectionId: string;
  otherName: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const toast = useToast();
  const [fields, setFields] = useState<Record<ContactField, boolean>>({ phone: initial === 'phone', email: initial === 'email' });
  const [sending, setSending] = useState(false);

  const chosen = (['phone', 'email'] as const).filter(f => fields[f]);

  async function send() {
    if (!chosen.length || sending) return;
    setSending(true);
    try {
      await apiPost(`/api/contact-requests/${connectionId}`, { fields: chosen });
      toast('Request sent', 'success');
      onSent();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to send request', 'error');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="contact-sheet-title"
        className="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl p-5 shadow-xl"
        style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom, 0px))' }}
        onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-1">
          <h2 id="contact-sheet-title" className="text-[16px] font-bold text-slate-900">Request contact details</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer">
            <IconClose size={16} />
          </button>
        </div>
        <p className="text-[13px] text-slate-500 mb-4">Choose what you&apos;d like to ask {otherName} for. Nothing is shared unless their settings allow it.</p>
        <div className="flex flex-col gap-2 mb-5">
          {([['phone', 'Phone number', IconPhone], ['email', 'Email address', IconMail]] as const).map(([f, label, Icon]) => (
            <label key={f} className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${fields[f] ? 'border-[#157A6E] bg-teal-50/40' : 'border-slate-200'}`}>
              <input type="checkbox" checked={fields[f]} onChange={e => setFields(p => ({ ...p, [f]: e.target.checked }))} className="w-4 h-4 accent-[#157A6E]" />
              <Icon size={16} className="text-slate-500" />
              <span className="text-[14px] text-slate-800">{label}</span>
            </label>
          ))}
        </div>
        <button type="button" onClick={send} disabled={!chosen.length || sending}
          className="w-full py-2.5 rounded-lg bg-[#157A6E] hover:bg-[#0D6E63] text-white text-[14px] font-semibold disabled:opacity-40 transition-colors cursor-pointer">
          {sending ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </div>
  );
}

function SharedValue({ field, value }: { field: ContactField; value: string | null | undefined }) {
  const Icon = field === 'phone' ? IconPhone : IconMail;
  return (
    <div className="flex items-center gap-2 text-[13px]">
      <Icon size={14} className="text-[#157A6E] shrink-0" />
      {value ? (
        <a href={field === 'phone' ? `tel:${value.replace(/[^\d+]/g, '')}` : `mailto:${value.replace(/[?&#%,;\s]/g, c => encodeURIComponent(c))}`} className="font-semibold text-slate-900 underline break-all">
          {value}
        </a>
      ) : (
        <span className="text-slate-400">{LABEL[field]} no longer available</span>
      )}
    </div>
  );
}

export function ContactRequestCard({ request: r, otherName, onChanged }: {
  request: ContactRequest;
  otherName: string;
  onChanged: () => void;
}) {
  const toast = useToast();
  const openFields = fieldList(r, 'open');
  const granted = fieldList(r, 'granted');
  const [choice, setChoice] = useState<Record<ContactField, boolean>>({ phone: true, email: true });
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);

  async function answer(action: 'approve' | 'decline') {
    if (busy) return;
    const fields = openFields.filter(f => choice[f]);
    if (action === 'approve' && !fields.length) return;
    setBusy(true);
    try {
      await apiPost(`/api/contact-requests/${r.id}/respond`, action === 'approve' ? { action, fields } : { action });
      onChanged();
    } catch (err) {
      const body = (err as { body?: { missing?: string } }).body;
      if (body?.missing) setMissing(true);
      toast(err instanceof Error ? err.message : 'Failed to respond', 'error');
    } finally {
      setBusy(false);
    }
  }

  const outgoing = r.direction === 'outgoing';
  let title: string;
  if (outgoing) {
    title = r.status === 'pending' && !granted.length ? `You asked for ${otherName}'s ${join(fieldList(r, 'want'))}`
      : r.status === 'pending' ? `${otherName} shared their ${join(granted)}`
      : granted.length ? `${otherName} shared their contact details`
      : `${otherName} chose not to share their ${join(fieldList(r, 'want'))}`;
  } else {
    title = r.status === 'pending' ? `${otherName} asked for your ${join(openFields)}`
      : granted.length ? `You shared your ${join(granted)}${r.status === 'auto_shared' ? ' (Auto-share)' : ''}`
      : `You declined to share your ${join(fieldList(r, 'want'))}`;
  }

  return (
    <div className="flex justify-center my-2">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#157A6E] mb-1">
          <IconPhone size={11} /> Contact sharing
        </div>
        <p className="text-[13px] font-semibold text-slate-800 m-0">{title}</p>

        {outgoing && granted.length > 0 && (
          <div className="mt-2 flex flex-col gap-1.5">
            {granted.map(f => <SharedValue key={f} field={f} value={r.shared?.[f]} />)}
          </div>
        )}
        {outgoing && r.status === 'pending' && (
          <p className="text-[11px] text-slate-500 mt-1 mb-0">
            {granted.length ? `Waiting for ${otherName} to approve their ${join(openFields)}.` : 'Waiting for their reply.'}
          </p>
        )}
        {outgoing && r.status === 'declined' && granted.length > 0 && fieldList(r, 'want').length > granted.length && (
          <p className="text-[11px] text-slate-500 mt-1 mb-0">Their {join(fieldList(r, 'want').filter(f => !granted.includes(f)))} stays private.</p>
        )}

        {!outgoing && r.status === 'pending' && (
          <div className="mt-2">
            {openFields.length > 1 && (
              <div className="flex flex-col gap-1 mb-2">
                {openFields.map(f => (
                  <label key={f} className="flex items-center gap-2 text-[13px] text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={choice[f]} onChange={e => setChoice(p => ({ ...p, [f]: e.target.checked }))} className="w-4 h-4 accent-[#157A6E]" />
                    Share my {LABEL[f]}
                  </label>
                ))}
              </div>
            )}
            {granted.length > 0 && (
              <p className="text-[11px] text-slate-500 mb-2">Your {join(granted)} was already shared by Auto-share.</p>
            )}
            {missing && (
              <p className="text-[11px] text-amber-700 mb-2">
                Add it first in <Link href="/profile#contact-sharing" className="underline font-semibold">Profile → Contact Sharing</Link>.
              </p>
            )}
            <div className="flex gap-2">
              <button type="button" onClick={() => answer('approve')} disabled={busy || !openFields.some(f => choice[f])}
                className="px-3 py-1.5 rounded-lg bg-[#157A6E] hover:bg-[#0D6E63] text-white text-[12px] font-semibold disabled:opacity-40 cursor-pointer">
                Share
              </button>
              <button type="button" onClick={() => answer('decline')} disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-[12px] font-semibold hover:bg-slate-100 disabled:opacity-40 cursor-pointer">
                Decline
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
