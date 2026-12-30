import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { Button, ErrorText, Field, say, Sheet, T } from '../../ui';
import { firstName } from '../../utils/words';

// A message that stands out. There are only a few a month, so it always says how many are left.
export default function PrioritySheet({ person, onClose }) {
  const [text, setText] = useState(''), [quota, setQuota] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const id = person?.id, name = firstName(person?.name), none = quota?.remaining === 0;
  useEffect(() => { if (id) { setText(''); setError(''); api.get('/api/priority-messages').then(r => setQuota(r.data), () => {}); } }, [id]);
  async function send() {
    setBusy(true); setError('');
    try { await api.post('/api/priority-message', { targetId: id, text: text.trim() }); onClose(); say(`Priority message sent to ${name}`); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={!!person} onClose={onClose} title={`Priority message to ${name}`} footer={<View>{!!error && <ErrorText>{error}</ErrorText>}<Button label="Send" onPress={send} busy={busy} disabled={!text.trim() || none} style={{ marginTop: 12 }} /></View>}>
      {none ? <T>{`You’ve used this month’s ${quota.limit} priority messages.`}</T> : <Field label="Your message" value={text} onChangeText={setText} multiline maxLength={500} help={quota ? `You have ${quota.remaining} left this month.` : ''} style={{ marginBottom: 4 }} />}
    </Sheet>
  );
}
