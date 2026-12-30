import React, { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import api, { messageOf, SITE } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { Button, ErrorText, Field, FormScreen, T, Tick, say } from '../ui';
import { IconGoogle, IconLinkedIn } from '../ui/icons';
import { linkedInOn, withGoogle, withLinkedIn, wordsOf } from '../utils/outside';
import { C, F } from '../utils/theme';

const looksLikeEmail = v => /^\S+@\S+\.\S+$/.test(v.trim());

// Google and LinkedIn, first on both pages. `check` says whether the person may go on yet (the boxes on Join).
function OutsideButtons({ joining, check, onError, onNoAccount }) {
  const { start } = useAuth();
  const [busy, setBusy] = useState(null), [linkedIn, setLinkedIn] = useState(true);
  useEffect(() => { let live = true; linkedInOn().then(on => { if (live) setLinkedIn(on); }); return () => { live = false; }; }, []);
  const go = (which, run) => async () => {
    if (busy || (check && !check())) return;
    setBusy(which); onError('');
    try { const answer = await run(); if (answer) { await start(answer); return; } } // the app moves on by itself
    catch (e) { if (e.noAccount && onNoAccount) onNoAccount(wordsOf(e)); else onError(wordsOf(e)); }
    setBusy(null);
  };
  return (
    <View style={{ gap: 11 }}>
      <Button kind="line" label="Continue with Google" icon={<IconGoogle />} busy={busy === 'google'} disabled={!!busy && busy !== 'google'} onPress={go('google', () => withGoogle({ joining }))} />
      {linkedIn && <Button kind="line" label="Continue with LinkedIn" icon={<IconLinkedIn />} busy={busy === 'linkedin'} disabled={!!busy && busy !== 'linkedin'} onPress={go('linkedin', () => withLinkedIn(joining ? 'signup' : 'login'))} />}
    </View>
  );
}
const Or = ({ children }) => <View style={s.or}><View style={s.line} /><T kind="small">{children}</T><View style={s.line} /></View>;

export function JoinScreen({ navigation, route }) {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [age, setAge] = useState(false), [terms, setTerms] = useState(false), [byEmail, setByEmail] = useState(false);
  const [busy, setBusy] = useState(false), [tried, setTried] = useState(false), [needBoxes, setNeedBoxes] = useState(false), [error, setError] = useState('');
  const emailRef = useRef(null);
  const link = path => <T style={{ color: C.primary, fontFamily: F.semi }} accessibilityRole="link" onPress={() => Linking.openURL(SITE + path)}>{path === '/terms' ? 'Terms' : 'Privacy Policy'}</T>;
  const boxes = () => { setNeedBoxes(true); return age && terms; };

  async function submit() {
    setTried(true); setError('');
    if (!boxes() || !name.trim() || !looksLikeEmail(email)) return;
    setBusy(true);
    try {
      await api.post('/api/auth/magic-link/request', { name: name.trim(), email: email.trim(), age_confirmed: true });
      navigation.navigate('Code', { email: email.trim(), joining: true });
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }

  return (
    <FormScreen onBack={navigation.goBack} title="Join free" intro={route.params?.notice ?? 'Tick both boxes, then choose how you’d like to join.'}
      action={byEmail && <Button label="Email me a code" onPress={submit} busy={busy} />}>
      <Tick on={age} onPress={() => setAge(v => !v)} label="I am 18 or older">I’m 18 or older</Tick>
      <Tick on={terms} onPress={() => setTerms(v => !v)} label="I agree to the Terms and Privacy Policy">I agree to the {link('/terms')} and {link('/privacy')}</Tick>
      {needBoxes && (!age || !terms) && <ErrorText>Tick both boxes to join.</ErrorText>}
      <View style={{ height: 20 }} />
      <OutsideButtons joining check={boxes} onError={setError} />
      {!!error && <ErrorText style={{ marginTop: 12 }}>{error}</ErrorText>}
      {!byEmail ? <Button kind="quiet" label="Use email instead" onPress={() => setByEmail(true)} style={{ marginTop: 8 }} /> : (
        <>
          <Or>or with your email</Or>
          <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" autoCapitalize="words" maxLength={120} returnKeyType="next" onSubmitEditing={() => emailRef.current?.focus()} submitBehavior="submit"
            error={tried && !name.trim() && 'Add your name.'} />
          <Field ref={emailRef} label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false}
            error={tried && !looksLikeEmail(email) && 'Enter your full email address.'} />
          <T kind="small">We’ll email you a code to confirm it’s yours. No password needed.</T>
        </>
      )}
    </FormScreen>
  );
}

export function SignInScreen({ navigation }) {
  const { signInWithPassword } = useAuth();
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(null), [error, setError] = useState(''), [outside, setOutside] = useState('');
  const passwordRef = useRef(null);

  // which: 'password', or 'code' for people who joined without one or forgot it.
  async function go(which) {
    if (busy) return;
    if (!looksLikeEmail(email)) { setError(which === 'code' ? 'Enter your email address first, then we’ll send the code to it.' : 'Enter your full email address.'); return; }
    if (which === 'password' && !password) { passwordRef.current?.focus(); return; }
    setBusy(which); setError('');
    try {
      if (which === 'password') await signInWithPassword(email.trim(), password); // the app moves on by itself
      else {
        await api.post('/api/auth/passwordless/otp/request', { email: email.trim() });
        navigation.navigate('Code', { email: email.trim() });
      }
    } catch (e) {
      setError(which === 'password' && e.response?.status === 401 ? 'Wrong email or password. If you joined with Google or LinkedIn, use that button above.' : messageOf(e));
    } finally { setBusy(null); }
  }

  return (
    <FormScreen onBack={navigation.goBack} title="Welcome back" intro="Sign in the way you joined.">
      <OutsideButtons onError={setOutside} onNoAccount={notice => navigation.replace('Join', { notice })} />
      {!!outside && <ErrorText style={{ marginTop: 12 }}>{outside}</ErrorText>}
      <Or>or with your email</Or>
      <Field label="Email" value={email} onChangeText={v => { setEmail(v); setError(''); }} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false} returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} submitBehavior="submit" style={{ marginBottom: 16 }} />
      <Field ref={passwordRef} label="Password" value={password} onChangeText={v => { setPassword(v); setError(''); }} secureTextEntry autoComplete="current-password" autoCapitalize="none" onSubmitEditing={() => go('password')} error={error} style={{ marginBottom: 16 }} />
      <Button label="Sign in" onPress={() => go('password')} busy={busy === 'password'} disabled={!password || busy === 'code'} />
      <Button kind="line" label="Email me a code instead" onPress={() => go('code')} busy={busy === 'code'} style={{ marginTop: 6 }} />
      <Button kind="quiet" label="Forgot password?" onPress={() => navigation.navigate('Forgot', { email: email.trim() })} />
    </FormScreen>
  );
}

// A code by email, then a new password.
export function ForgotScreen({ navigation, route }) {
  const { signInWithPassword } = useAuth();
  const [email, setEmail] = useState(route.params?.email ?? ''), [sent, setSent] = useState(false), [code, setCode] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const address = email.trim().toLowerCase();
  async function run(action) { setBusy(true); setError(''); try { await action(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } }
  const ask = () => (looksLikeEmail(email) ? run(async () => { await api.post('/api/auth/forgot-password', { email: address }); setSent(true); }) : setError('Enter your full email address.'));
  const save = () => run(async () => { await api.post('/api/auth/reset-password', { email: address, code, newPassword: password }); say('Your password is changed.'); await signInWithPassword(address, password); });
  return (
    <FormScreen onBack={sent ? () => { setSent(false); setError(''); } : navigation.goBack} title={sent ? 'Choose a new password' : 'Forgot your password?'}
      intro={sent ? `If ${address} has an account, we’ve sent a 6-digit code to it. It works for 10 minutes. Check your spam folder too.` : 'We’ll email you a code, then you can choose a new one.'}
      action={sent ? <Button label="Save and sign in" busy={busy} disabled={code.length !== 6 || password.length < 8} onPress={save} /> : <Button label="Email me a code" busy={busy} onPress={ask} />}>
      {sent ? <>
        <Field label="Code" value={code} onChangeText={v => { setCode(v.replace(/\D/g, '').slice(0, 6)); setError(''); }} keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} />
        <Field label="New password" help="At least 8 characters." value={password} onChangeText={v => { setPassword(v); setError(''); }} secureTextEntry autoComplete="new-password" autoCapitalize="none" maxLength={72} error={error} />
      </> : <Field label="Email" value={email} onChangeText={v => { setEmail(v); setError(''); }} keyboardType="email-address" autoComplete="email" autoCapitalize="none" autoCorrect={false} error={error} />}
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
  or: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 20 }, line: { flex: 1, height: 1, backgroundColor: C.border },
});
