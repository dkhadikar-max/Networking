import React, { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import api, { messageOf, SITE } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { Button, ErrorText, Field, FormScreen, T, say } from '../ui';
import { IconCheck } from '../ui/icons';
import { C, F } from '../utils/theme';

const looksLikeEmail = v => /^\S+@\S+\.\S+$/.test(v.trim());

function Tick({ on, onPress, label, children }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label} style={s.tickRow}>
      <View style={[s.tick, on && { backgroundColor: C.primary, borderColor: C.primary }]}>{on && <IconCheck size={16} color="#fff" />}</View>
      <T style={{ flex: 1 }}>{children}</T>
    </Pressable>
  );
}

export function JoinScreen({ navigation }) {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [age, setAge] = useState(false), [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false), [tried, setTried] = useState(false), [error, setError] = useState('');
  const emailRef = useRef(null);
  const link = path => <T style={{ color: C.primary, fontFamily: F.semi }} accessibilityRole="link" onPress={() => Linking.openURL(SITE + path)}>{path === '/terms' ? 'Terms' : 'Privacy Policy'}</T>;

  async function submit() {
    setTried(true); setError('');
    if (!name.trim() || !looksLikeEmail(email) || !age || !terms) return;
    setBusy(true);
    try {
      await api.post('/api/auth/magic-link/request', { name: name.trim(), email: email.trim(), age_confirmed: true });
      navigation.navigate('Code', { email: email.trim(), joining: true });
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }

  return (
    <FormScreen onBack={navigation.goBack} title="Join free" intro="We’ll email you a code. No password needed."
      action={<>{!!error && <ErrorText style={{ marginBottom: 10 }}>{error}</ErrorText>}<Button label="Email me a code" onPress={submit} busy={busy} /></>}>
      <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" autoCapitalize="words" maxLength={120} returnKeyType="next" onSubmitEditing={() => emailRef.current?.focus()} submitBehavior="submit"
        error={tried && !name.trim() && 'Add your name.'} />
      <Field ref={emailRef} label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false}
        error={tried && !looksLikeEmail(email) && 'Enter your full email address.'} />
      <Tick on={age} onPress={() => setAge(v => !v)} label="I am 18 or older">I’m 18 or older</Tick>
      <Tick on={terms} onPress={() => setTerms(v => !v)} label="I agree to the Terms and Privacy Policy">I agree to the {link('/terms')} and {link('/privacy')}</Tick>
      {tried && (!age || !terms) && <ErrorText>Tick both boxes to join.</ErrorText>}
    </FormScreen>
  );
}

export function SignInScreen({ navigation }) {
  const { signInWithPassword } = useAuth();
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [usePassword, setUsePassword] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');

  async function submit() {
    if (!looksLikeEmail(email)) { setError('Enter your full email address.'); return; }
    setBusy(true); setError('');
    try {
      if (usePassword) await signInWithPassword(email.trim(), password); // the app moves on by itself
      else {
        await api.post('/api/auth/passwordless/otp/request', { email: email.trim() });
        navigation.navigate('Code', { email: email.trim() });
      }
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }

  return (
    <FormScreen onBack={navigation.goBack} title="Welcome back" intro={usePassword ? 'Sign in with your email and password.' : 'We’ll email you a code. This works however you joined, with the same email address.'}
      action={<><Button label={usePassword ? 'Sign in' : 'Email me a code'} onPress={submit} busy={busy} disabled={usePassword && !password} />
        <Button kind="quiet" label={usePassword ? 'Email me a code instead' : 'Use a password instead'} onPress={() => { setUsePassword(v => !v); setError(''); }} style={{ marginTop: 4 }} /></>}>
      <Field label="Email" value={email} onChangeText={v => { setEmail(v); setError(''); }} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false} autoFocus error={error} />
      {usePassword && <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" autoCapitalize="none" onSubmitEditing={submit} />}
    </FormScreen>
  );
}

const WAIT = 60; // the server sends one code a minute at most

export function CodeScreen({ navigation, route }) {
  const { email, joining } = route.params;
  const { signInWithCode } = useAuth();
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [left, setLeft] = useState(WAIT);
  useEffect(() => { if (left <= 0) return; const id = setTimeout(() => setLeft(n => n - 1), 1000); return () => clearTimeout(id); }, [left]);

  async function submit(value = code) {
    if (value.length !== 6 || busy) return;
    setBusy(true); setError('');
    try { await signInWithCode(email, value); }
    catch (e) { setError(messageOf(e)); setCode(''); setBusy(false); }
  }
  async function again() {
    setLeft(WAIT); setError('');
    try { await api.post('/api/auth/passwordless/otp/request', { email }); say('We’ve sent a new code.'); }
    catch (e) { setLeft(0); setError(messageOf(e)); }
  }

  return (
    <FormScreen onBack={navigation.goBack} title="Check your email" intro={`We sent a 6-digit code to ${email}.`}
      action={<><Button label="Continue" onPress={() => submit()} busy={busy} disabled={code.length !== 6} />
        <Button kind="quiet" label={left > 0 ? `Send a new code in ${left}s` : 'Send a new code'} disabled={left > 0} onPress={again} style={{ marginTop: 4 }} /></>}>
      <Field label="Code" value={code} onChangeText={v => { const d = v.replace(/\D/g, '').slice(0, 6); setCode(d); setError(''); if (d.length === 6) submit(d); }}
        keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} autoFocus error={error} />
      <T kind="small">{joining ? 'Already have an account with this email? The message tells you how to sign in.' : 'No email after a minute? Check your spam folder, and that the address is the one you joined with.'}</T>
    </FormScreen>
  );
}
const s = StyleSheet.create({
  tickRow: { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 46 },
  tick: { width: 26, height: 26, borderRadius: 8, borderWidth: 1.5, borderColor: C.border2, alignItems: 'center', justifyContent: 'center' },
});
