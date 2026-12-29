'use client';

import '@/app/onboarding/onboarding.css';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { canConnect } from '@/lib/profileStrength';
import { connectStep, missingAnswers } from '@/lib/profileTodo';
import FinishQuestions from './FinishQuestions';

const HIDE_FOR = 7 * 24 * 60 * 60 * 1000;
const keyFor = (what: 'questions' | 'trust') => what === 'questions' ? 'byn_profile_reminder_hidden' : 'byn_trust_reminder_hidden';
const hiddenLately = (what: 'questions' | 'trust') => {
  try { return Date.now() - Number(localStorage.getItem(keyFor(what)) ?? 0) < HIDE_FOR; } catch { return false; }
};

// On the member's own profile: what's still missing, or how to raise the trust score.
export default function ProfileReminder() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user) return null;

  const questions = missingAnswers(user).length;
  const connect = connectStep(user);

  return (
    <>
      {(questions > 0 || connect) && (
        <div className="ob-nudge" role="note">
          <span className="ob-nudge-text">
            {questions > 0
              ? <><strong>{questions} {questions === 1 ? 'question' : 'questions'} left.</strong> Help people see why to talk to you.</>
              : <><strong>Get to {Math.min(100, (user.trust_score ?? 0) + connect!.points)} trust.</strong> {connect!.label}.</>}
          </span>
          <button type="button" className="ob-btn ob-btn-secondary ob-btn-sm"
            onClick={() => questions > 0 ? setOpen(true) : document.getElementById('connected-accounts')?.scrollIntoView({ behavior: 'smooth' })}>
            {questions > 0 ? 'Answer' : 'Connect'}
          </button>
        </div>
      )}
      {open && <FinishQuestions user={user} onClose={() => setOpen(false)} />}
    </>
  );
}

// On Discover: one plain line, so the person on the card keeps the room. Unanswered questions show because they
// change who appears here. Trust comes up only once the member has asked to connect with someone (afterConnect).
// Either can be put away for a week, unless connecting is still blocked.
export function DiscoverReminder({ afterConnect }: { afterConnect: boolean }) {
  const { user } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => ({ questions: hiddenLately('questions'), trust: hiddenLately('trust') }));
  if (!user) return null;

  const questions = missingAnswers(user).length;
  const blocked = !canConnect(user) && (user.photos?.length ?? 0) > 0;
  const what = blocked ? 'questions'
    : afterConnect && connectStep(user) && !hidden.trust ? 'trust'
    : questions > 0 && !hidden.questions ? 'questions' : null;

  return (
    <>
      {what && (
        <div className="ob-line" role="note">
          <span className="ob-line-text">
            {what === 'trust' ? 'Show you’re real'
              : blocked ? 'Finish your profile to connect'
              : `${questions} ${questions === 1 ? 'question' : 'questions'} left in your profile`}
          </span>
          <button type="button" className="ob-line-action" onClick={() => what === 'trust' ? router.push('/profile#connected-accounts') : setOpen(true)}>
            {what === 'trust' ? 'Connect an account' : blocked ? 'Finish' : 'Answer'}
          </button>
          {!blocked && (
            <button type="button" className="ob-line-close" aria-label="Hide for a week"
              onClick={() => { try { localStorage.setItem(keyFor(what), String(Date.now())); } catch { /* hidden for this visit only */ } setHidden(h => ({ ...h, [what]: true })); }}>
              <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            </button>
          )}
        </div>
      )}
      {open && <FinishQuestions user={user} onClose={() => setOpen(false)} />}
    </>
  );
}
