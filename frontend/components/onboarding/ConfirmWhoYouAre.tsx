'use client';

import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import { startConnect, type ConnectedStatus, type Trip } from '@/lib/connect';
import { IconGitHub, IconLinkedIn, IconMail } from '@/components/ui/BynIcons';
import WorkEmailForm from '@/components/connect/WorkEmailForm';

// Onboarding step shown while the joining rule is on (server.js JOIN_PROOF_REQUIRED) to members who have
// connected nothing yet. LinkedIn and GitHub leave the page and come back to /onboarding.
export default function ConfirmWhoYouAre({ next, onConnected, onError }: {
  next: string | null;
  onConnected: () => void;
  onError: (message: string) => void;
}) {
  const [status, setStatus] = useState<ConnectedStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState<Trip | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGet<ConnectedStatus>('/api/connected-accounts')
      .then(s => { if (alive) setStatus(s); })
      .catch(() => { if (alive) setFailed(true); });
    // The browser's Back button can restore this page mid-"Opening…".
    const restored = (e: PageTransitionEvent) => { if (e.persisted) setOpening(null); };
    window.addEventListener('pageshow', restored);
    return () => { alive = false; window.removeEventListener('pageshow', restored); };
  }, [attempt]);

  async function open(provider: Trip) {
    setOpening(provider); onError('');
    try { await startConnect(provider, 'onboarding', next); }
    catch (e) { onError(e instanceof Error && e.message ? e.message : 'That didn’t work. Please try again.'); setOpening(null); }
  }

  const accounts = status?.enabled ? status.accounts : null;

  return (
    <>
      <p className="ob-eyebrow">Confirm who you are</p>
      <h1 className="ob-title">Connect one account</h1>
      <p className="ob-sub">Everyone who joins BYN connects LinkedIn, GitHub or a work email, so you know there’s a real person behind each profile. One is enough.</p>

      {failed && (
        <div className="ob-error" role="alert">
          We couldn’t load your options. <button type="button" className="ob-link" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Try again</button>
        </div>
      )}
      {!accounts && !failed && <p className="ob-help" role="status">Loading your options…</p>}

      {accounts && (
        <div style={{ display: 'grid', gap: 10 }}>
          {accounts.linkedin.enabled && (
            <button type="button" className="ob-intent" disabled={!!opening} onClick={() => open('linkedin')}>
              <span className="ob-intent-icon" style={{ color: '#0A66C2' }} aria-hidden="true"><IconLinkedIn size={18} /></span>
              <span>
                <span className="ob-intent-name" style={{ display: 'block' }}>{opening === 'linkedin' ? 'Opening LinkedIn…' : 'LinkedIn'}</span>
                <span className="ob-intent-desc" style={{ display: 'block' }}>We get your name, email and photo. We never post.</span>
              </span>
            </button>
          )}
          {accounts.github.enabled && (
            <button type="button" className="ob-intent" disabled={!!opening} onClick={() => open('github')}>
              <span className="ob-intent-icon" style={{ color: '#0F172A' }} aria-hidden="true"><IconGitHub size={18} /></span>
              <span>
                <span className="ob-intent-name" style={{ display: 'block' }}>{opening === 'github' ? 'Opening GitHub…' : 'GitHub'}</span>
                <span className="ob-intent-desc" style={{ display: 'block' }}>An account at least 30 days old. We see only your public profile.</span>
              </span>
            </button>
          )}
          {accounts.work_email.enabled && (
            <>
              <button type="button" className="ob-intent" aria-expanded={emailOpen} aria-controls="work-email-panel" disabled={!!opening} onClick={() => setEmailOpen(v => !v)}>
                <span className="ob-intent-icon" aria-hidden="true"><IconMail size={18} /></span>
                <span>
                  <span className="ob-intent-name" style={{ display: 'block' }}>Work email</span>
                  <span className="ob-intent-desc" style={{ display: 'block' }}>We send a code to your company or university address.</span>
                </span>
              </button>
              {emailOpen && (
                <div id="work-email-panel" style={{ padding: '6px 4px 0' }}>
                  <WorkEmailForm ownEmail={status?.enabled ? status.own_work_email : null} onConnected={onConnected} />
                </div>
              )}
            </>
          )}
        </div>
      )}

      <p className="ob-help" style={{ marginTop: 18 }}>
        Your profile will say what you connected, such as “LinkedIn connected”. Your account details and email address stay private.
      </p>
    </>
  );
}
