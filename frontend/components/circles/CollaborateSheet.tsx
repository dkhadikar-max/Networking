'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api';
import { track } from '@/lib/analytics';
import { goToUpgrade } from '@/lib/upgrade';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import type { CirclePost, PriorityMessagesResponse } from '@/lib/types';
import CircleSheet from './CircleSheet';

const MAX_CHARS = 500;

// Raising a hand on a post. Telling the author you are interested is free; adding a message uses one
// of the month's priority messages, and the sheet says so before anything is sent.
export default function CollaborateSheet({ post, onClose, onSent }: { post: CirclePost; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [quota, setQuota] = useState<PriorityMessagesResponse | null>(null);
  const [interestSent, setInterestSent] = useState(!!post.interest_sent);

  useEffect(() => {
    let live = true;
    apiGet<PriorityMessagesResponse>('/api/priority-messages').then(r => { if (live) setQuota(r); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const first = post.author?.name.split(' ')[0] ?? 'them';
  const messaged = !!quota?.sent.some(m => m.to === post.user_id);
  const noneLeft = !!quota && quota.remaining <= 0;
  const canWrite = !messaged && !noneLeft;
  const message = canWrite ? text.trim() : '';
  const paywall = noneLeft && !messaged && !user?.premium;
  useEffect(() => { if (paywall) track('paywall_view', { source: 'priority_quota' }); }, [paywall]);

  async function send() {
    if (sending || (interestSent && !message)) return;
    setSending(true);
    try {
      if (!interestSent) {
        await apiPost(`/api/circles/posts/${post.id}/collaborate`, {});
        setInterestSent(true);
        onSent();
        track('circle_interest', { with_message: !!message });
      }
      if (message) await apiPost('/api/priority-message', { targetId: post.user_id, text: message });
      toast(message ? `Message sent to ${first}` : `${first} will see that you’re interested`, 'success');
      onClose();
    } catch (e) {
      // The sheet stays open with the text in it, so nothing typed is lost.
      toast(e instanceof Error ? e.message : 'Could not send. Please try again', 'error');
    } finally {
      setSending(false);
    }
  }

  return (
    <CircleSheet
      title={interestSent ? `Message ${first}` : `Tell ${first} you’re interested`}
      onClose={onClose}
      footer={
        interestSent && !canWrite ? null : (
          <button type="button" className="compose-post-btn" onClick={send} disabled={sending || (interestSent && !message)}>
            {sending ? 'Sending…' : interestSent ? 'Send message' : message ? 'Send interest and message' : 'Send interest'}
          </button>
        )
      }
    >
      <blockquote className="circle-quote">{post.text}</blockquote>
      <p className="circle-hint">
        {interestSent ? `${first} already knows you’re interested in this post.` : `${first} gets a notification with your name and can connect with you.`}
      </p>
      {canWrite && (
        <>
          <label className="compose-section-label" htmlFor="collab-text" style={{ display: 'block' }}>
            {interestSent ? 'Your message' : 'Add a message'} {!interestSent && <span className="compose-optional">(optional)</span>}
          </label>
          <textarea
            id="collab-text"
            className="circle-field"
            rows={4}
            maxLength={MAX_CHARS}
            placeholder="How can you help, or what would you like to know?"
            value={text}
            onChange={e => setText(e.target.value)}
          />
          <p className="circle-hint">
            {quota ? `A message uses 1 of your ${quota.remaining} priority messages left this month.` : 'A message uses one of your monthly priority messages.'}
          </p>
        </>
      )}
      {messaged && <p className="circle-hint">You’ve already sent {first} a message. If you connect, you can chat freely.</p>}
      {noneLeft && !messaged && (
        <p className="circle-hint">
          You’ve used this month’s {quota?.limit} priority messages.{' '}
          {paywall && <button type="button" className="circle-link-btn" onClick={() => goToUpgrade(router, 'priority_quota')}>See Premium</button>}
        </p>
      )}
    </CircleSheet>
  );
}
