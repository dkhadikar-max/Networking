'use client';

import './onboarding.css';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { apiGet, apiPost, apiPut } from '@/lib/api';
import type { User } from '@/lib/types';
import { track } from '@/lib/analytics';
import { useAuth } from '@/context/AuthContext';
import { safeNext } from '@/lib/authRedirect';
import { canConnect } from '@/lib/profileStrength';
import { takeTripResult } from '@/lib/connect';
import ConfirmWhoYouAre from '@/components/onboarding/ConfirmWhoYouAre';
import IntentSelector, { type GoalAnswer } from '@/components/onboarding/IntentSelector';
import ProfileCompletion, { type HelpAnswer, type NewsAnswer, type ProfileSubmit } from '@/components/onboarding/ProfileCompletion';
import SuggestedConnections from '@/components/onboarding/SuggestedConnections';

// Value-first onboarding (2026-11-30 redesign):
//   1. Goal  ->  (Confirm who you are, while the server's joining rule is on)  ->  2. Profile card (photo, role, current work and bio required)  ->  You're in: first matches
// "How did you hear about us?" is now an optional one-tap question on the last
// screen instead of the first. The server stages are unchanged
// (acquisition -> intent -> profile -> complete); intent is accepted while
// the stage is still 'acquisition'. Connecting asks for the remaining profile
// details inline in Discover, so finishing here needs a photo, role, current work and a bio.

type ServerStage = 'acquisition' | 'intent' | 'profile' | 'complete';
type Step = 'intent' | 'proof' | 'profile' | 'done';
type StageReply = { stage: ServerStage; proof_required?: boolean; proof_missing?: boolean };

type DiscoverProfile = {
  id: string; name: string; headline: string | null; profession: string | null; company_name?: string | null;
  location: string | null; photos: string[]; interests: string[]; intent: string | null; matchReasons?: string[];
};

function stepFor(stage: ServerStage, proofMissing: boolean): Step {
  if (stage === 'profile') return proofMissing ? 'proof' : 'profile';
  if (stage === 'complete') return 'done';
  return 'intent';
}

export default function OnboardingPage() {
  const router = useRouter();
  const { user, loading: loadingAuth, setUser } = useAuth();
  const [step, setStep]         = useState<Step | null>(null);
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState<string | null>(null);
  const [intents, setIntents]   = useState<string[]>([]);
  // The joining rule: whether it applies, and whether this member still has to connect something.
  const [proof, setProof]       = useState({ required: false, missing: false });
  const [suggestions, setSuggestions]     = useState<DiscoverProfile[] | null>(null);
  // The stage is read once per visit; a later change to the user must not re-route.
  const stageFetched = useRef(false);
  const stageRequest = useRef<Promise<StageReply> | null>(null);

  // Asked for at once, alongside the sign-in check instead of after it. The answer is used below.
  useEffect(() => {
    if (stageRequest.current) return;
    stageRequest.current = apiGet<StageReply>('/api/onboarding/stage');
    stageRequest.current.catch(() => {}); // handled below
  }, []);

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
    (stageRequest.current ?? apiGet<StageReply>('/api/onboarding/stage'))
      .then(r => {
        // Already finished (e.g. came back via the browser): go straight in.
        if (r.stage === 'complete') { router.replace('/discover'); return; }
        setProof({ required: r.proof_required === true, missing: r.proof_missing === true });
        if (trip && !trip.ok) setError(trip.message);
        // Goal saved but no birthday (refused as under 18, or joined before it was asked), or not who they'd like
        // to meet: ask again. Joining needs both.
        setStep(user.birth_date && user.currently_exploring?.trim() ? stepFor(r.stage, r.proof_missing === true) : 'intent');
      })
      .catch((e: unknown) => {
        const status = (e as { status?: number })?.status;
        if (status === 401 || status === 403) window.location.href = '/login';
        else setStep('intent');
      });
  }, [user, loadingAuth, router]);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [step]);

  async function submitIntent({ intents: chosen, seeking, ...about }: GoalAnswer) {
    setLoading(true); setError(null);
    try {
      const more = { ...about, ...(seeking !== (user?.currently_exploring ?? '') && { currently_exploring: seeking }) };
      const [, updated] = await Promise.all([
        apiPost('/api/onboarding/intent', { intents: chosen }),
        Object.keys(more).length ? apiPut<User>('/api/me', more) : null, // refused for anyone under 18
      ]);
      if (updated) setUser(updated);
      setIntents(chosen);
      track('onboarding_step', { step: 'intent' });
      setStep(proof.missing ? 'proof' : 'profile');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally { setLoading(false); }
  }

  async function submitProfile(data: ProfileSubmit, help: HelpAnswer | null, news: NewsAnswer | null) {
    setLoading(true); setError(null);
    try {
      await apiPost('/api/onboarding/profile', data);
      const given = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
      setUser({ ...user!, ...given, ...(data.company_name && { company_public: true }), onboarding_stage: 'complete' });
      // "You're in" shows now. The matches and the saved profile arrive behind it.
      apiGet<{ profiles?: DiscoverProfile[] }>('/api/discover?limit=3')
        .then(r => setSuggestions((r.profiles ?? []).slice(0, 3)), () => setSuggestions([]));
      // After the profile, so the company it belongs to is already saved.
      const extra = { ...(help && { can_help: help }), ...(news && { company_update: news }) };
      (Object.keys(extra).length ? apiPut<User>('/api/me', extra) : apiGet<User>('/api/me'))
        .then(setUser, (err: unknown) => {
          const why = err instanceof Error && err.message ? ` (${err.message.replace(/[.\s]+$/, '')})` : '';
          if (news) setError(`We couldn’t save your company news${why}. You can add it in your profile.`);
          else if (help) setError('We couldn’t save what you can give advice on. You can add it in your profile.');
        });
      track('onboarding_complete');
      setStep('done');
    } catch (e) {
      const err = e as { code?: string; body?: { photo_required?: boolean; missing?: string[] } };
      if (err.code === 'JOIN_PROOF_REQUIRED') { setProof({ required: true, missing: true }); setStep('proof'); }
      else if (err.body?.missing?.includes('currently_exploring')) { setStep('intent'); setError(e instanceof Error ? e.message : null); }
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
                {step === 'intent' && <IntentSelector onNext={submitIntent} askAbout={!user.birth_date} loading={loading} initial={intents} initialSeeking={user.currently_exploring ?? ''} />}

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
                    onPhotos={photos => setUser({ ...user, photos })}
                    loading={loading}
                    name={user.name}
                    intent={user.intent ?? (intents.length ? 'set' : null)}
                    existingPhoto={user.photos?.[0] ?? null}
                    initialLocation={user.location ?? ''}
                    initialInterests={user.interests ?? []}
                    initialRole={user.profession}
                    initialCompany={user.company_name}
                    initialWorkingOn={user.working_on}
                    initialBio={user.bio}
                    initialHelp={user.can_help}
                    askNews={user.why_now_enabled}
                    initialNews={user.company_update}
                  />
                )}

                {step === 'done' && (
                  <SuggestedConnections
                    firstName={firstName}
                    profiles={suggestions}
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
