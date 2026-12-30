'use client';

import { CONNECT_THRESHOLD, profileScore, canConnect, stepsToConnect, describeSteps, type StrengthInput } from '@/lib/profileStrength';

// Live "profile strength" with the connect threshold marked on the bar, so
// people see how close they are instead of a bare "68/70 needed".
export default function StrengthMeter({ profile }: { profile: StrengthInput }) {
  const score = profileScore(profile);
  const ready = canConnect(profile);
  const toDo = describeSteps(stepsToConnect(profile));

  return (
    <div className="ob-meter" data-ready={ready} role="status" aria-live="polite">
      <div className="ob-meter-top">
        <span className="ob-meter-title">Profile strength</span>
        <span className="ob-meter-value">{ready ? 'Ready to connect' : `${score}%`}</span>
      </div>
      <div className="ob-meter-track" aria-hidden="true">
        <div className="ob-meter-fill" style={{ width: `${score}%` }} />
        <div className="ob-meter-mark" style={{ left: `${CONNECT_THRESHOLD}%` }} />
      </div>
      <p className="ob-meter-note">
        {ready
          ? 'You can connect with anyone you like. More detail still means better suggestions.'
          : toDo
            ? `To connect with people: ${toDo}. You can browse people either way.`
            : 'You can browse people now.'}
      </p>
    </div>
  );
}
