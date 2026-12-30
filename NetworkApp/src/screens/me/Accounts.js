import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { withLinkedIn, wordsOf } from '../../utils/outside';
import { Avatar, Button, ErrorText, Field, say, Sheet, T, Tick } from '../../ui';
import { IconLinkedIn, IconMail } from '../../ui/icons';
import { C } from '../../utils/theme';

// The address, then the 6-digit code sent to it.
export function WorkEmailForm({ ownEmail, onConnected }) {
  const [email, setEmail] = useState(ownEmail ?? ''), [sentTo, setSentTo] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function run(action) { setBusy(true); setError(''); try { await action(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } }
  const send = () => run(async () => { const { data } = await api.post('/api/work-email/start', { email: email.trim() }); if (data.connected) onConnected(); else { setSentTo(email.trim()); setCode(''); } });
  const confirm = () => run(async () => { await api.post('/api/work-email/confirm', { code }); onConnected(); });
  return sentTo ? (
    <View>
      <Field label="6-digit code" help={`Sent to ${sentTo}. It works for 10 minutes. Check your spam folder too.`} value={code} onChangeText={v => { setCode(v.replace(/\D/g, '').slice(0, 6)); setError(''); }} keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} error={error} style={{ marginBottom: 14 }} />
      <Button label="Confirm" onPress={confirm} busy={busy} disabled={code.length !== 6} />
      <Button kind="quiet" label="Change address or send again" onPress={() => { setSentTo(''); setError(''); }} />
    </View>
  ) : (
    <View>
      <Field label="Company or university email" help="Personal addresses like Gmail or Outlook don’t count." value={email} onChangeText={v => { setEmail(v); setError(''); }} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" placeholder="name@company.com" error={error} style={{ marginBottom: 14 }} />
      <Button label="Continue" onPress={send} busy={busy} disabled={!email.trim()} />
    </View>
  );
}

const KINDS = [['linkedin', 'LinkedIn', IconLinkedIn, 'Also lets you sign in with it. We never post.'], ['work_email', 'Work email', IconMail, 'We send a code to your company or university address.'], ['github', 'GitHub', null, 'Connect it on our website.']];

// `onChange` also runs once everything has loaded, with what is connected.
export default function Accounts({ onChange }) {
  const { user, refreshUser } = useAuth();
  const [status, setStatus] = useState(null), [busy, setBusy] = useState(null), [asking, setAsking] = useState(false), [error, setError] = useState('');
  const load = useCallback(async () => { const { data } = await api.get('/api/connected-accounts'); setStatus(data); onChange?.(data); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch(e => setError(messageOf(e))); }, [load]);
  if (!status) return error ? <ErrorText>{error}</ErrorText> : null;
  if (!status.enabled) return null;
  const { accounts, keep_one: keepOne } = status, company = user?.company_name;

  async function run(id, action, done) {
    setBusy(id); setError('');
    try { if (await action() === null) return; await load(); refreshUser().catch(() => {}); if (done) say(done); }
    catch (e) { setError(wordsOf(e)); }
    finally { setBusy(null); }
  }
  return (
    <View>
      {KINDS.filter(([id]) => accounts[id]?.connected || (accounts[id]?.enabled && id !== 'github')).map(([id, name, Icon, pitch]) => {
        const a = accounts[id], domain = id === 'work_email' ? a.email?.split('@').pop() : null;
        return (
          <View key={id} style={s.kind}>
            <View style={s.row}>
              {a.picture_url ? <Avatar uri={a.picture_url} name={a.name ?? name} size={42} /> : <View style={s.icon}>{Icon ? <Icon size={20} /> : <T kind="strong">{name[0]}</T>}</View>}
              <View style={{ flex: 1, minWidth: 0 }}><T kind="strong">{name}</T><T kind="small" numberOfLines={a.connected ? 1 : 3}>{a.connected ? a.email || a.name || 'Connected' : id === 'work_email' && company ? `Back up that you work at ${company}.` : pitch}</T></View>
              {a.connected ? <Button kind="line" label="Disconnect" disabled={!!busy || keepOne} busy={busy === id} onPress={() => run(id, () => api.delete(`/api/connected-accounts/${id}`), `${name} disconnected`)} style={s.small} />
                : <Button label="Connect" disabled={!!busy && busy !== id} busy={busy === id} onPress={() => (id === 'work_email' ? setAsking(true) : run(id, () => withLinkedIn('connect'), `${name} connected`))} style={s.small} />}
            </View>
            {a.connected && !!domain && <Tick on={a.show_domain} disabled={!!busy} label={`Show ${domain} on my profile`} onPress={() => run(id, () => api.put('/api/work-email/visibility', { show_domain: !a.show_domain }))} />}
          </View>);
      })}
      {!!error && <ErrorText>{error}</ErrorText>}
      <T kind="small" style={{ marginTop: 6 }}>{`Other members see which of these you connected. The names and addresses stay private.${keepOne ? ' Members keep at least one connected, so connect another before you change this one.' : ''}`}</T>
      <Sheet open={asking} onClose={() => setAsking(false)} title="Connect your work email"><WorkEmailForm ownEmail={status.own_work_email} onConnected={() => { setAsking(false); run('work_email', async () => true, 'Work email connected'); }} /></Sheet>
    </View>
  );
}
const s = StyleSheet.create({
  kind: { paddingVertical: 9 }, row: { flexDirection: 'row', alignItems: 'center', gap: 12 }, small: { minHeight: 42, paddingHorizontal: 15 },
  icon: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.sunk, alignItems: 'center', justifyContent: 'center' },
});
