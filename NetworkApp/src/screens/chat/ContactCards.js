import React, { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import api, { messageOf } from '../../utils/api';
import { Button, ErrorText, say, Sheet, T, Tick } from '../../ui';
import { IconMail, IconPhone } from '../../ui/icons';
import { C, F } from '../../utils/theme';

// The server decides what is shared; this only shows what it answered.
const LABEL = { phone: 'phone number', email: 'email address' }, BOTH = ['phone', 'email'], join = list => list.map(f => LABEL[f]).join(' and ');

// `field`: phone or email, the one already ticked when it opens.
export function ContactSheet({ field, name, connectionId, onClose, onSent }) {
  const open = !!field;
  const [on, setOn] = useState({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (field) { setOn({ [field]: true }); setError(''); } }, [field]);
  const chosen = BOTH.filter(f => on[f]);
  async function send() {
    setBusy(true); setError('');
    try { await api.post(`/api/contact-requests/${connectionId}`, { fields: chosen }); onClose(); onSent(); say('Request sent'); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Ask for contact details" footer={<Button label="Send request" onPress={send} busy={busy} disabled={!chosen.length} style={{ marginTop: 16 }} />}>
      <T style={{ marginBottom: 12 }}>{`Nothing is shared unless ${name}’s settings allow it or they say yes.`}</T>
      {BOTH.map(f => <Tick key={f} on={on[f]} label={f === 'phone' ? 'Phone number' : 'Email address'} onPress={() => setOn(x => ({ ...x, [f]: !x[f] }))} />)}
      {!!error && <ErrorText>{error}</ErrorText>}
    </Sheet>
  );
}

export const linkOf = (f, v) => (f === 'phone' ? `tel:${v.replace(/[^\d+]/g, '')}` : `mailto:${v.replace(/[?&#%,;\s]/g, c => encodeURIComponent(c))}`);

export function ContactCard({ request: r, name, onChanged }) {
  const navigation = useNavigation();
  const want = BOTH.filter(f => r[`want_${f}`]), granted = BOTH.filter(f => r[`granted_${f}`]), open = want.filter(f => !granted.includes(f));
  const [off, setOff] = useState({}), [busy, setBusy] = useState(null), [error, setError] = useState(''), [missing, setMissing] = useState(false);
  const mine = r.direction === 'outgoing', waiting = r.status === 'pending';
  const title = mine
    ? waiting && !granted.length ? `You asked for ${name}’s ${join(want)}` : granted.length ? `${name} shared their ${join(granted)}` : `${name} chose not to share their ${join(want)}`
    : waiting ? `${name} asked for your ${join(open)}` : granted.length ? `You shared your ${join(granted)}${r.status === 'auto_shared' ? ' automatically' : ''}` : `You declined to share your ${join(want)}`;
  async function answer(action) {
    setBusy(action); setError(''); setMissing(false);
    try { await api.post(`/api/contact-requests/${r.id}/respond`, action === 'approve' ? { action, fields: open.filter(f => !off[f]) } : { action }); onChanged(); }
    catch (e) { setMissing(!!e.response?.data?.missing); setError(messageOf(e)); }
    finally { setBusy(null); }
  }
  return (
    <View style={s.card}>
      <T kind="strong">{title}</T>
      {mine && granted.map(f => { const v = r.shared?.[f], Icon = f === 'phone' ? IconPhone : IconMail; return <View key={f} style={s.value}><Icon size={17} color={C.primary} />{v ? <T selectable color={C.primary} accessibilityRole="link" onPress={() => Linking.openURL(linkOf(f, v))} style={{ fontFamily: F.semi, flex: 1 }}>{v}</T> : <T color={C.dim}>{`This ${LABEL[f]} is no longer available`}</T>}</View>; })}
      {mine && waiting && <T kind="small">{granted.length ? `Waiting for ${name} to approve their ${join(open)}.` : 'Waiting for their reply.'}</T>}
      {!mine && waiting && <>
        {open.length > 1 && open.map(f => <Tick key={f} on={!off[f]} label={`Share my ${LABEL[f]}`} onPress={() => setOff(x => ({ ...x, [f]: !x[f] }))} />)}
        {!!error && <ErrorText>{error}</ErrorText>}
        {missing && <Button kind="quiet" label="Add it in contact sharing" onPress={() => navigation.navigate('ContactSharing')} />}
        <View style={{ flexDirection: 'row', gap: 9, marginTop: 12 }}><Button kind="line" label="Decline" busy={busy === 'decline'} disabled={!!busy} onPress={() => answer('decline')} style={s.small} /><Button label="Share" busy={busy === 'approve'} disabled={!!busy || open.every(f => off[f])} onPress={() => answer('approve')} style={s.small} /></View>
      </>}
    </View>
  );
}
const s = StyleSheet.create({ card: { backgroundColor: C.sunk, borderRadius: 18, padding: 15, marginVertical: 10, marginHorizontal: 8 }, value: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 9 }, small: { flex: 1, minHeight: 44 } });
