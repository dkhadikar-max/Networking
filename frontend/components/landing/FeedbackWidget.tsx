'use client';

import { useState } from 'react';
import { apiPost } from '@/lib/api';
import {
  IconFeedback,
  IconClose,
  IconSuccess,
  IconSend,
} from '@/components/ui/BynIcons';

export default function FeedbackWidget() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);

  function close() { setOpen(false); setDone(false); setFailed(false); }

  return (
    <>
      <button type="button" className="feedback-link" onClick={() => setOpen(true)}>
        <IconFeedback size={18} strokeWidth={2.2} />
        Give feedback
      </button>

      {open && (
        <>
          <div className="feedback-overlay" onClick={close} />
          <div className="feedback-modal" role="dialog" aria-modal="true" aria-label="Give feedback">
            <div className="feedback-header">
              <h3>Give feedback</h3>
              <button className="feedback-close" aria-label="Close" onClick={close}>
                <IconClose size={20} strokeWidth={2} />
              </button>
            </div>
            <div className="feedback-body">
              {done ? (
                <div style={{ textAlign: 'center', padding: '20px 0' }}>
                  <div className="success-icon flex items-center justify-center">
                    <IconSuccess size={32} strokeWidth={2.2} />
                  </div>
                  <h4 style={{ fontSize: '18px', fontWeight: '700', marginBottom: '8px', color: 'var(--text)' }}>Thank you</h4>
                  <p style={{ fontSize: '14px', color: 'var(--text-soft)', marginBottom: '24px', lineHeight: '1.6' }}>Your feedback has been received.</p>
                  <button className="feedback-done" onClick={close}>Close</button>
                </div>
              ) : (
                <form onSubmit={async e => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const category = (form.elements.namedItem('category') as HTMLSelectElement).value;
                  const message = (form.elements.namedItem('message') as HTMLTextAreaElement).value;
                  const emailInput = form.elements.namedItem('email') as HTMLInputElement | null;
                  const email = emailInput?.value?.trim() || undefined;
                  try { await apiPost('/api/feedback', { category, message, ...(email ? { email } : {}) }); setDone(true); }
                  catch { setFailed(true); }
                }}>
                  <p className="feedback-intro">Help us improve Build Your Network. Your feedback shapes the product.</p>
                  <div className="feedback-field">
                    <label htmlFor="fb-topic">What is this about?</label>
                    <select id="fb-topic" name="category" defaultValue="" required>
                      <option value="" disabled>Select a topic</option>
                      <option value="bug">Bug or issue</option>
                      <option value="feature">Feature request</option>
                      <option value="ux">User experience</option>
                      <option value="install">Installation problem</option>
                      <option value="other">Something else</option>
                    </select>
                  </div>
                  <div className="feedback-field">
                    <label htmlFor="fb-message">Your feedback</label>
                    <textarea id="fb-message" name="message" rows={5} required placeholder="Describe what you experienced, what you expected, and what happened instead..." />
                  </div>
                  <div className="feedback-field">
                    <label htmlFor="fb-email">Email (optional)</label>
                    <input id="fb-email" type="email" name="email" placeholder="you@example.com" />
                    <span className="field-hint">Only if you&apos;d like us to follow up</span>
                  </div>
                  {failed && <p className="feedback-error" role="alert">That didn&apos;t send. Try again, or email support@buildyournetwork.online.</p>}
                  <button type="submit" className="feedback-submit">
                    <IconSend size={16} strokeWidth={2} />
                    Send feedback
                  </button>
                </form>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
