import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { Button, Empty, ErrorText, Field, FormScreen, Loading, say, T, Tick } from '../../ui';
import { C } from '../../utils/theme';

const MODES = [['ask', 'Ask me first', 'You approve or decline each request before anything is shared.'], ['auto', 'Share automatically', 'What you tick below is shared as soon as someone you’re connected with asks.']];

// Nobody sees any of this until they ask in a chat. The sign-in email is only a suggestion: it counts once it's saved.
export default function ContactSharingScreen({ navigation }) {
  const [saved, setSaved] = useState(null), [f, setF] = useState(null), [touched, setTouched] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const take = useCallback((d, login) => { setSaved({ ...d, login_email: d.login_email ?? login }); setF({ mode: d.mode, phone: d.phone ?? '', email: d.contact_email ?? d.login_email ?? login ?? '', autoPhone: d.auto_share_phone, autoEmail: d.auto_share_email }); setTouched(false); }, []);
  const load = useCallback(() => { setError(''); api.get('/api/contact-sharing/settings').then(r => take(r.data), e => setError(messageOf(e))); }, [take]);
  useEffect(() => { load(); }, [load]);
  if (!f) return <FormScreen onBack={navigation.goBack} title="Contact sharing">{error ? <Empty title="We couldn’t load this" text={error} action="Try again" onPress={load} /> : <Loading />}</FormScreen>;
  const set = part => { setError(''); setF(x => ({ ...x, ...part })); }, phone = f.phone.trim(), email = f.email.trim();
  const changed = f.mode !== saved.mode || phone !== (saved.phone ?? '') || (touched && email !== (saved.contact_email ?? '')) || f.autoPhone !== saved.auto_share_phone || f.autoEmail !== saved.auto_share_email;
  async function save() {
    setBusy(true); setError('');
    const auto = f.mode === 'auto';
    try {
      const { data } = await api.put('/api/contact-sharing/settings', { mode: f.mode, phone, ...(touched && { contact_email: email }), auto_share_phone: auto && f.autoPhone && !!phone, auto_share_email: auto && f.autoEmail && !!email });
      take(data, saved.login_email); say('Saved');
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <FormScreen onBack={navigation.goBack} title="Contact sharing" intro="What happens when someone you’re connected with asks for your phone number or email." action={<>{!!error && <ErrorText style={{ marginBottom: 8 }}>{error}</ErrorText>}<Button label="Save" onPress={save} busy={busy} disabled={!changed} /></>}>
      <View style={{ gap: 10, marginBottom: 24 }}>{MODES.map(([k, label, sub]) => <Pressable key={k} onPress={() => set({ mode: k })} accessibilityRole="radio" accessibilityState={{ checked: f.mode === k }} accessibilityLabel={`${label}. ${sub}`} style={[s.choice, f.mode === k && { borderColor: C.primary, backgroundColor: C.primaryLight }]}><T kind="strong">{label}</T><T kind="small">{sub}</T></Pressable>)}</View>
      <Field label="Phone number" note="Not checked by us" value={f.phone} onChangeText={v => set({ phone: v })} keyboardType="phone-pad" autoComplete="tel" maxLength={32} placeholder="+91 98765 43210" />
      <Field label="Contact email" help={!saved.contact_email && email ? 'Filled in from your sign-in email. It isn’t shared until you change it or tick it and save.' : ''} value={f.email} onChangeText={v => { set({ email: v }); setTouched(true); }} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" maxLength={254} />
      {f.mode === 'auto' && <View><T kind="label">Share these automatically</T>
        <Tick on={f.autoPhone && !!phone} disabled={!phone} label={phone ? 'Phone number' : 'Phone number (add it above first)'} onPress={() => set({ autoPhone: !f.autoPhone })} />
        <Tick on={f.autoEmail && !!email} disabled={!email} label={email ? 'Email address' : 'Email address (add it above first)'} onPress={() => { set({ autoEmail: !f.autoEmail }); setTouched(true); }} />
        <T kind="small">For anything you don’t tick, we ask you first.</T></View>}
    </FormScreen>
  );
}
const s = StyleSheet.create({ choice: { borderWidth: 1.5, borderColor: C.border, borderRadius: 16, padding: 14, gap: 2 } });
