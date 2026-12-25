'use client';

import './onboarding.css';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useAuth } from '@/context/AuthContext';
import { safeNext } from '@/lib/authRedirect';
import { canConnect } from '@/lib/profileStrength';
import { takeTripResult } from '@/lib/connect';
import ConfirmWhoYouAre from '@/components/onboarding/ConfirmWhoYouAre';
import IntentSelector from '@/components/onboarding/IntentSelector';
import ProfileCompletion, { type ProfileSubmit } from '@/components/onboarding/ProfileCompletion';
import SuggestedConnections from '@/components/onboarding/SuggestedConnections';

// Value-first onboarding (2026-11-30 redesign):
//   1. Goal  ->  (Confirm who you are, while the server's joining rule is on)  ->  2. Profile card (photo required, the rest optional)  ->  You're in: first matches
// "How did you hear about us?" is now an optional one-tap question on the last
// screen instead of the first. The server stages are unchanged
// (acquisition -> intent -> profile -> complete); intent is accepted while
// the stage is still 'acquisition'. Connecting asks for the remaining profile
// details inline in Discover, so finishing here only needs a photo.

type ServerStage = 'acquisition' | 'intent' | 'profile' | 'complete';
type Step = 'intent' | 'proof' | 'profile' | 'done';
type StageReply = { stage: ServerStage; proof_required?: boolean; proof_missing?: boolean };

type DiscoverProfile = {
  id: string; name: string; headline: string | null; profession: string | null;
  location: string | null; photos: string[]; interests: string[]; intent: string | null;
};

function stepFor(stage: ServerStage, proofMissing: boolean): Step {
  if (stage === 'profile') return proofMissing ? 'proof' : 'profile';
  if (stage === 'complete') return 'done';
  return 'intent';
}

export default function OnboardingPage() {
  const router = useRouter();
  const { user, loading: loadingAuth, refreshUser } = useAuth();
  const [step, setStep]         = useState<Step | null>(null);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState<string | null>(null);
  const [intents, setIntents]   = useState<string[]>([]);
  // The joining rule: whether it applies, and whether this member still has to connect something.
  const [proof, setProof]       = useState({ required: false, missing: false });
  const [suggestions, setSuggestions]     = useState<DiscoverProfile[]>([]);
  const [userInterests, setUserInterests] = useState<string[]>([]);
  // The stage is read once per visit; refreshUser() later must not re-route.
  const stageFetched = useRef(false);

  // Verify-before-onboard: this route sits outside (app)/layout.tsx, so it
  // repeats that layout's sign-in and verification guards.
  useEffect(() => {
    if (loadingAuth) return;
    if (!user) { router.replace('/login'); return; }
    if (!user.email_verified) { router.replace('/verify'); return; }
  }, [user, loadingAuth, router]);

  useEffect(() => {
    if (loadingAuth || !user || !user.email_verified || stageFetched.current) return;
    stageFetched.current = true;
    // Back from LinkedIn or GitHub: success moves to the next step by itself, a problem is shown.
    const trip = takeTripResult();
    apiGet<StageReply>('/api/onboarding/stage')
      .then(r => {
        // Already finished (e.g. came back via the browser): go straight in.
        if (r.stage === 'complete') { router.replace('/discover'); return; }
        setProof({ required: r.proof_required === true, missing: r.proof_missing === true });
        if (trip && !trip.ok) setError(trip.message);
        setStep(stepFor(r.stage, r.proof_missing === true));
      })
      .catch((e: unknown) => {
        const status = (e as { status?: number })?.status;
        if (status === 401 || status === 403) window.location.href = '/login';
        else setStep('intent');
      });
  }, [user, loadingAuth, router]);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [step]);

  async function submitIntent(chosen: string[]) {
    setLoading(true); setError(null);
    try {
      await apiPost('/api/onboarding/intent', { intents: chosen });
      setIntents(chosen);
      track('onboarding_step', { step: 'intent' });
      await refreshUser(); // picks up the goal for the strength meter
      setStep(proof.missing ? 'proof' : 'profile');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally { setLoading(false); }
  }

  async function submitProfile(data: ProfileSubmit) {
    setLoading(true); setError(null);
    setUserInterests(data.interests);
    try {
      await apiPost('/api/onboarding/profile', data);
      await refreshUser();
      const res = await apiGet<{ profiles: DiscoverProfile[] }>('/api/discover?limit=3').catch(() => ({ profiles: [] }));
      setSuggestions((res.profiles ?? []).slice(0, 3));
      track('onboarding_complete');
      setStep('done');
    } catch (e) {
      const err = e as { code?: string; body?: { photo_required?: boolean } };
      if (err.code === 'JOIN_PROOF_REQUIRED') { setProof({ required: true, missing: true }); setStep('proof'); }
      else if (err.code === 'PROFILE_INCOMPLETE' && err.body?.photo_required) setError('Add a profile photo to continue.');
      else setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally { setLoading(false); }
  }

  if (!step || loadingAuth || !user || !user.email_verified) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff' }}>
        <div role="status" aria-label="Loading" style={{ width: 28, height: 28, borderRadius: '50%', border: '2.5px solid #157A6E', borderTopColor: 'transparent', animation: 'spin 0.7s linear infinite' }} />
      </div>
    );
  }

  const steps: Step[] = proof.required ? ['intent', 'proof', 'profile'] : ['intent', 'profile'];
  const stepNo = step === 'done' ? steps.length + 1 : steps.indexOf(step) + 1;
  const firstName = (user.name || '').trim().split(/\s+/)[0] || '';

  return (
    <div className="ob-shell">
      <div className="ob-layer">
        <header className="ob-header">
          <div className="ob-header-inner">
            {step === 'profile' || step === 'proof' ? (
              <button type="button" className="ob-back" aria-label="Back to your goal" onClick={() => { setError(null); setStep('intent'); }}>
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5L7 10l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
            ) : <span />}
            <div className="ob-steps">
              {step !== 'done' ? (
                <>
                  <span className="ob-steps-label">Step {stepNo} of {steps.length}</span>
                  <div className="ob-steps-bar" aria-hidden="true">
                    {steps.map((s, i) => <span key={s} data-state={stepNo > i + 1 ? 'done' : stepNo === i + 1 ? 'current' : 'todo'} />)}
                  </div>
                </>
              ) : (
                <span className="ob-steps-label" style={{ color: '#157A6E' }}>Setup complete</span>
              )}
            </div>
            <span />
          </div>
        </header>

        <main className="ob-main">
          <div className="ob-col">
            {error && <div className="ob-error" role="alert">{error}</div>}
            <AnimatePresence mode="wait">
              <motion.div key={step} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.18 }}>
                {step === 'intent' && <IntentSelector onNext={submitIntent} loading={loading} initial={intents} />}

                {step === 'proof' && (
                  <ConfirmWhoYouAre
                    next={new URLSearchParams(window.location.search).get('next')}
                    onError={setError}
                    onConnected={() => { setError(null); setProof({ required: true, missing: false }); track('onboarding_step', { step: 'proof' }); setStep('profile'); }}
                  />
                )}

                {step === 'profile' && (
                  <ProfileCompletion
                    onNext={submitProfile}
                    loading={loading}
                    name={user.name}
                    intent={user.intent ?? (intents.length ? 'set' : null)}
                    existingPhoto={user.photos?.[0] ?? null}
                    initialLocation={user.location ?? ''}
                    initialInterests={user.interests ?? []}
                  />
                )}

                {step === 'done' && (
                  <SuggestedConnections
                    firstName={firstName}
                    profiles={suggestions}
                    userInterests={userInterests}
                    ready={canConnect(user)}
                    onDone={() => {
                      // Keeps a deep-link destination (e.g. a Circles post CTA) through onboarding.
                      const raw = new URLSearchParams(window.location.search).get('next');
                      router.push(safeNext(raw));
                    }}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>
    </div>
  );
}
