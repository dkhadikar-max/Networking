import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { Button, ErrorText, Field, say, Sheet, T } from '../../ui';
import { C } from '../../utils/theme';
import { firstName } from '../../utils/words';

// Raising a hand on a post is free. Adding a message uses one of the month's priority messages, and says so first.
export default function CollaborateSheet({ post, onClose, onSent }) {
  const [text, setText] = useState(''), [quota, setQuota] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [told, setTold] = useState(false);
  const id = post?.id;
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    setText(''); setError(''); setTold(!!post.interest_sent);
    api.get('/api/priority-messages').then(r => { if (live) setQuota(r.data); }, () => {});
    return () => { live = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!post) return null;

  const first = firstName(post.author?.name), messaged = !!quota?.sent?.some(m => m.to === post.user_id), noneLeft = !!quota && quota.remaining <= 0;
  const canWrite = !messaged && !noneLeft, message = canWrite ? text.trim() : '';
  async function send() {
    setBusy(true); setError('');
    try {
      if (!told) { await api.post(`/api/circles/posts/${post.id}/collaborate`, {}); setTold(true); onSent(); }
      if (message) await api.post('/api/priority-message', { targetId: post.user_id, text: message });
      onClose(); say(message ? `Message sent to ${first}` : `${first} will see that you’re interested`);
    } catch (e) { setError(messageOf(e)); } // stays open, so nothing typed is lost
    finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title={told ? `Message ${first}` : `Tell ${first} you’re interested`}
      footer={told && !canWrite ? null : <View>{!!error && <ErrorText>{error}</ErrorText>}<Button label={told ? 'Send message' : message ? 'Send interest and message' : 'Send interest'} busy={busy} disabled={told && !message} onPress={send} style={{ marginTop: 12 }} /></View>}>
      <T color={C.sub} numberOfLines={4} style={{ backgroundColor: C.sunk, borderRadius: 14, padding: 13, marginBottom: 14, overflow: 'hidden' }}>{post.text}</T>
      <T style={{ marginBottom: 18 }}>{told ? `${first} already knows you’re interested in this post.` : `${first} gets a notification with your name and can connect with you.`}</T>
      {canWrite && <Field label={told ? 'Your message' : 'Add a message'} note={told ? '' : 'Optional'} value={text} onChangeText={setText} multiline maxLength={500} placeholder="How can you help, or what would you like to know?" help={quota ? `Uses 1 of your ${quota.remaining} priority messages left this month.` : 'Uses one of your monthly priority messages.'} style={{ marginBottom: 6 }} />}
      {messaged && <T kind="small">{`You’ve already sent ${first} a message. If you connect, you can chat freely.`}</T>}
      {noneLeft && !messaged && <T kind="small">{`You’ve used this month’s ${quota.limit} priority messages.`}</T>}
    </Sheet>
  );
}
