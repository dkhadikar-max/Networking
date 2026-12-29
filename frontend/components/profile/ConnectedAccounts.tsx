'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { apiDelete, apiGet, apiPut } from '@/lib/api';
import { startConnect, takeTripResult, type ConnectedStatus, type Provider, type Trip } from '@/lib/connect';
import { useToast } from '@/components/ui/Toast';
import { IconGitHub, IconLinkedIn, IconMail } from '@/components/ui/BynIcons';
import WorkEmailForm from '@/components/connect/WorkEmailForm';

const KINDS: { id: Provider; name: string; icon: ReactNode; pitch: string }[] = [
  { id: 'linkedin', name: 'LinkedIn', icon: <IconLinkedIn size={18} className="text-[#0A66C2]" />, pitch: 'Also lets you sign in with it. We never post.' },
  { id: 'github', name: 'GitHub', icon: <IconGitHub size={18} className="text-slate-900" />, pitch: 'An account at least 30 days old. We see only your public profile.' },
  { id: 'work_email', name: 'Work email', icon: <IconMail size={18} className="text-[#157A6E]" />, pitch: 'We send a code to your company or university address.' },
];

// Self-only section of ProfileView: connect or disconnect LinkedIn, GitHub and a work email. Other members see
// only what is connected, never the names and addresses shown here.
export default function ConnectedAccounts({ company }: { company?: string | null }) {
  const toast = useToast();
  const [status, setStatus] = useState<ConnectedStatus | null>(null);
  const [busy, setBusy] = useState<Provider | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [photoFailed, setPhotoFailed] = useState<string | null>(null);

  const load = useCallback(() => apiGet<ConnectedStatus>('/api/connected-accounts').then(setStatus).catch(() => { /* section stays as it was */ }), []);

  useEffect(() => {
    void load();
    const restored = (e: PageTransitionEvent) => { if (e.persisted) setBusy(null); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [load]);

  useEffect(() => {
    const result = takeTripResult();
    if (result) toast(result.message, result.ok ? 'success' : 'error');
  }, [toast]);

  if (!status?.enabled) return null;
  const { accounts, keep_one: keepOne } = status;
  const shown = KINDS.filter(k => accounts[k.id].enabled || accounts[k.id].connected);

  async function connect(id: Trip, name: string) {
    setBusy(id);
    try { await startConnect(id, 'profile'); }
    catch (err) { toast(err instanceof Error ? err.message : `Could not open ${name}`, 'error'); setBusy(null); }
  }

  async function disconnect(id: Provider, name: string) {
    setBusy(id);
    try {
      await apiDelete(`/api/connected-accounts/${id}`);
      await load();
      toast(`${name} disconnected`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : `Could not disconnect ${name}`, 'error');
    } finally { setBusy(null); }
  }

  async function showDomain(show: boolean) {
    setBusy('work_email');
    try { await apiPut('/api/work-email/visibility', { show_domain: show }); await load(); }
    catch (err) { toast(err instanceof Error ? err.message : 'Could not save that', 'error'); }
    finally { setBusy(null); }
  }

  return (
    <section style={{ margin: '32px 0', padding: '28px 20px 0', borderTop: '1px solid #F1F5F9' }}>
      <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#157A6E] mb-1">CONNECTED ACCOUNTS</h2>
      <p className="text-[13px] text-slate-500 leading-relaxed">
        Other members see which of these you connected. The names and addresses here stay private.
      </p>
      <ul className="mt-2 divide-y divide-slate-100">
        {shown.map(({ id, name, icon, pitch }) => {
          const a = accounts[id];
          const domain = id === 'work_email' ? a.email?.split('@').pop() : null;
          const detail = a.connected ? [a.name, a.email].filter(Boolean).join(' · ') || 'Connected'
            : id === 'work_email' && company ? `Back up that you work at ${company}. We send a code to your address there.` : pitch;
          return (
            <li key={id} className="py-3">
              <div className="flex items-center gap-3">
                {a.picture_url && photoFailed !== a.picture_url ? (
                  // LinkedIn's photo addresses expire, so a missing one falls back to the icon.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.picture_url} alt="" width={36} height={36} referrerPolicy="no-referrer"
                    onError={() => setPhotoFailed(a.picture_url ?? null)} className="w-9 h-9 rounded-full object-cover shrink-0" />
                ) : (
                  <span className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center shrink-0">{icon}</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-slate-900">{name}</p>
                  <p className={`text-[12px] text-slate-500 leading-snug ${a.connected ? 'truncate' : ''}`}>{detail}</p>
                </div>
                {a.connected ? (
                  <button type="button" onClick={() => disconnect(id, name)} disabled={!!busy || keepOne} aria-label={`Disconnect ${name}`}
                    className="px-3 py-2 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900 text-[13px] font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">
                    {busy === id ? 'Working…' : 'Disconnect'}
                  </button>
                ) : (
                  <button type="button" disabled={!!busy} aria-label={`Connect ${name}`} aria-expanded={id === 'work_email' ? emailOpen : undefined}
                    onClick={() => (id === 'work_email' ? setEmailOpen(v => !v) : connect(id, name))}
                    className="px-3 py-2 rounded-lg bg-[#157A6E] hover:bg-[#11665C] text-white text-[13px] font-semibold disabled:opacity-40 transition-colors cursor-pointer">
                    {busy === id ? 'Opening…' : 'Connect'}
                  </button>
                )}
              </div>
              {id === 'work_email' && a.connected && domain && (
                <label className="flex items-center gap-2 mt-2 text-[13px] text-slate-600 cursor-pointer">
                  <input type="checkbox" checked={!!a.show_domain} disabled={!!busy} onChange={e => showDomain(e.target.checked)} className="w-4 h-4 accent-[#157A6E]" />
                  Show {domain} on my profile{company && !a.show_domain ? `, to back up that you work at ${company}` : ''}
                </label>
              )}
              {id === 'work_email' && !a.connected && emailOpen && (
                <div className="mt-3">
                  <WorkEmailForm ownEmail={status.own_work_email} onConnected={() => { setEmailOpen(false); toast('Work email connected', 'success'); void load(); }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {keepOne && <p className="text-[12px] text-slate-500 leading-relaxed">Members keep at least one connected. To change this one, connect another first.</p>}
    </section>
  );
}
