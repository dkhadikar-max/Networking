'use client';

import { useState } from 'react';

// Asks before something that cannot be undone, in place.
export default function ConfirmRow({ question, action, onConfirm, onCancel }: { question: string; action: string; onConfirm: () => Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="circle-confirm" role="alertdialog" aria-label={question}>
      <span>{question}</span>
      <div className="circle-confirm-actions">
        <button type="button" className="circle-btn" onClick={onCancel} disabled={busy} autoFocus>Cancel</button>
        <button
          type="button"
          className="circle-btn circle-btn-danger"
          disabled={busy}
          onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}
        >
          {action}
        </button>
      </div>
    </div>
  );
}
