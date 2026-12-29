'use client';

import '@/app/onboarding/onboarding.css';
import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { canConnect } from '@/lib/profileStrength';
import { connectStep, missingAnswers } from '@/lib/profileTodo';
import FinishQuestions from './FinishQuestions';

const KEY = 'byn_profile_reminder_hidden';
const HIDE_FOR = 7 * 24 * 60 * 60 * 1000;
const hiddenLately = () => {
  try { return Date.now() - Number(localStorage.getItem(KEY) ?? 0) < HIDE_FOR; } catch { return false; }
};

// Says what's still missing and opens exactly those questions. On Discover it can be put away for a week, unless
// connecting is still blocked; on the member's own profile it always shows.
export default function ProfileReminder({ canHide = false }: { canHide?: boolean }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => canHide && hiddenLately());
  if (!user) return null;

  const questions = missingAnswers(user).length;
  const connect = connectStep(user);
  const blocked = !canConnect(user) && (user.photos?.length ?? 0) > 0;
  const show = blocked || ((questions > 0 || connect) && !hidden);

  return (
    <>
      {show && (
        <div className="ob-nudge" role="note">
          <span className="ob-nudge-text">
            {/* Two lines at most on Discover: anything taller takes the room the person's card needs. */}
            {blocked ? <strong>Finish your profile to connect</strong>
              : questions > 0 ? <><strong>{questions} {questions === 1 ? 'question' : 'questions'} left{canHide ? '' : '.'}</strong>{canHide ? ' in your profile' : ' Help people see why to talk to you.'}</>
              : <><strong>Trust score {user.trust_score}{canHide ? '' : '.'}</strong>{!canHide && ` ${connect!.label} to raise it.`}</>}
          </span>
          <button type="button" className="ob-btn ob-btn-secondary ob-btn-sm" onClick={() => setOpen(true)}>{blocked ? 'Finish' : questions > 0 ? 'Answer' : 'Raise it'}</button>
          {canHide && !blocked && (
            <button type="button" className="ob-nudge-close" aria-label="Hide for a week"
              onClick={() => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* hidden for this visit only */ } setHidden(true); }}>
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            </button>
          )}
        </div>
      )}
      {open && <FinishQuestions user={user} onClose={() => setOpen(false)} />}
    </>
  );
}
