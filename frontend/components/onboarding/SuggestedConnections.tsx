'use client';

import { useEffect, useState } from 'react';
import { workLine } from '@/lib/workLine';
import { motion } from 'framer-motion';
import Avatar from '@/components/ui/Avatar';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { IconPin } from './icons';

interface Profile {
  id: string;
  name: string;
  headline: string | null;
  profession: string | null;
  company_name?: string | null;
  location: string | null;
  photos: string[];
  interests: string[];
  intent: string | null;
  matchReasons?: string[];
}

interface Props {
  firstName: string;
  profiles: Profile[] | null; // null while they are being found
  ready: boolean; // can already connect (profile strength >= the bar)
  onDone: () => void;
}

interface ReferralData { code: string; link: string; count: number }

// Same fixed list the server accepts (ACQUISITION_SOURCES).
const SOURCES = ['LinkedIn', 'Instagram', 'Twitter/X', 'WhatsApp', 'Friend/Referral', 'Google Search', 'Community/Event', 'YouTube', 'Other'];

export default function SuggestedConnections({ firstName, profiles, ready, onDone }: Props) {
  const [referral, setReferral] = useState<ReferralData | null>(null);
  const [copied, setCopied] = useState(false);
  const [source, setSource] = useState<string | null>(null);

  useEffect(() => {
    apiGet<ReferralData>('/api/profile/referral').then(setReferral).catch(() => null);
  }, []);

  function answer(s: string) {
    setSource(s);
    // Optional and first-touch on the server: a referral already recorded at
    // signup is kept. Failure is silent; it must never block the user.
    apiPost('/api/onboarding/acquisition', { source: s }).catch(() => {});
    track('onboarding_step', { step: 'acquisition', source: s });
  }

  function copy() {
    if (!referral) return;
    navigator.clipboard.writeText(referral.link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
  }

  const waText = `I just joined Build Your Network, where people connect by what they're actually looking for. Join me: ${referral?.link ?? 'https://buildyournetwork.online'}`;

  return (
    <>
      <p className="ob-eyebrow">You’re in{firstName ? `, ${firstName}` : ''}</p>
      <h1 className="ob-title">{profiles?.length === 0 ? 'Your network starts here' : 'People you might want to meet'}</h1>
      <p className="ob-sub">
        {profiles === null
          ? 'Finding people for you…'
          : profiles.length
          ? 'A first look, based on what you told us. There are more waiting in Discover.'
          : 'We’re still finding people for you. New members join every day, and Discover fills up as they do.'}
      </p>

      {profiles === null && (
        <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
          {[0, 1, 2].map(i => <div key={i} className="ob-match ob-match-loading" />)}
        </div>
      )}

      {profiles !== null && profiles.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
          {profiles.slice(0, 3).map((p, i) => {
            const why = p.matchReasons?.[0]; // the same reason the Discover card gives
            return (
              <motion.div key={p.id} className="ob-match" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.08 }}>
                <Avatar src={p.photos?.[0]} name={p.name} size={56} className="shrink-0" />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p className="ob-match-name">{p.name}</p>
                  <p className="ob-match-line">{workLine(p) ?? 'BYN member'}</p>
                  {p.location && <p className="ob-match-line" style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}><IconPin size={11} />{p.location}</p>}
                  {why && <span className="ob-match-why">{why}</span>}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {!ready && (
        <div className="ob-meter" style={{ marginBottom: 24 }}>
          <p className="ob-meter-title" style={{ margin: 0 }}>Browse freely. Connecting takes a couple more taps.</p>
          <p className="ob-meter-note">When you find someone you like, we’ll ask for the last details right there. You won’t lose your place.</p>
        </div>
      )}

      {/* Optional, one tap, after the user has already got something */}
      <div className="ob-section">
        <div className="ob-label">One quick question <small>optional</small></div>
        <p className="ob-help">{source ? 'Thanks, that helps us reach more people like you.' : 'How did you hear about BYN?'}</p>
        {!source && (
          <div className="ob-chips">
            {SOURCES.map(s => (
              <button key={s} type="button" className="ob-chip" aria-pressed={false} onClick={() => answer(s)}>{s}</button>
            ))}
          </div>
        )}
      </div>

      {/* Secondary: invite */}
      <div className="ob-section">
        <div className="ob-meter" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <p className="ob-meter-title" style={{ margin: 0 }}>Know someone who should be here?</p>
            <p className="ob-meter-note" style={{ marginTop: 2 }}>Invite friends. Ten who join earn you a month of Premium.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {referral && <button type="button" className="ob-btn ob-btn-secondary ob-btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>}
            <a className="ob-btn ob-btn-secondary ob-btn-sm" href={`https://wa.me/?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
          </div>
        </div>
      </div>

      <div className="ob-actionbar">
        <div className="ob-actionbar-inner">
          <button type="button" className="ob-btn ob-btn-primary" onClick={onDone}>Start exploring</button>
        </div>
      </div>
    </>
  );
}
