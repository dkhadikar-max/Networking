import React, { useEffect, useState } from 'react';
import { Share, View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Chip, Chips, ErrorText, Field, say, Sheet, T } from '../../ui';
import { C } from '../../utils/theme';
import { firstName, INTERESTS, missingAnswers, SOURCES } from '../../utils/words';

const TOPICS = [['bug', 'Something is broken'], ['feature', 'An idea'], ['ux', 'Hard to use'], ['install', 'Installing the app'], ['other', 'Something else']];
export function FeedbackSheet({ open, onClose }) {
  const [topic, setTopic] = useState(null), [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function send() {
    setBusy(true); setError('');
    try { await api.post('/api/feedback', { category: topic, message: text.trim() }); setText(''); setTopic(null); onClose(); say('Thank you. We read every message.'); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Give feedback" footer={<View>{!!error && <ErrorText>{error}</ErrorText>}<Button label="Send feedback" onPress={send} busy={busy} disabled={!topic || text.trim().length < 5} style={{ marginTop: 12 }} /></View>}>
      <T kind="label">What is this about?</T><View style={{ marginBottom: 20 }}><Chips>{TOPICS.map(([k, label]) => <Chip key={k} label={label} on={topic === k} onPress={() => setTopic(k)} />)}</Chips></View>
      <Field label="Your feedback" value={text} onChangeText={setText} multiline maxLength={1000} placeholder="What happened, and what did you expect?" style={{ marginBottom: 4 }} />
    </Sheet>
  );
}

const shareInvite = link => Share.share({ message: `I’m on Build Your Network, where people connect by what they’re actually looking for. Join me: ${link}` }).catch(() => {});
export function InviteFriendsSheet({ open, onClose }) {
  const [data, setData] = useState(null), [error, setError] = useState('');
  useEffect(() => { if (open) { setError(''); api.get('/api/profile/referral').then(r => setData(r.data), e => setError(messageOf(e))); } }, [open]);
  return (
    <Sheet open={open} onClose={onClose} title="Invite friends" footer={<Button label="Share your link" disabled={!data?.link} onPress={() => shareInvite(data.link)} style={{ marginTop: 18 }} />}>
      <T>Ten friends who join with your link earn you a month of Premium.</T>
      {!!data?.link && <T selectable color={C.primaryDark} style={{ backgroundColor: C.primaryLight, borderRadius: 14, padding: 14, marginTop: 16, overflow: 'hidden' }}>{data.link}</T>}
      {data?.count > 0 && <T kind="small" style={{ marginTop: 10 }}>{`${data.count} ${data.count === 1 ? 'friend has' : 'friends have'} joined so far.`}</T>}
      {!!error && <ErrorText>{error}</ErrorText>}
    </Sheet>
  );
}

export function PasswordSheet({ open, onClose }) {
  const { user, setUser } = useAuth();
  const [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function save() {
    setBusy(true); setError('');
    try { await api.post('/api/auth/set-password', { password }); setUser({ ...user, password_set: true }); setPassword(''); onClose(); say('Password saved'); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Set a password" footer={<Button label="Save password" onPress={save} busy={busy} disabled={password.length < 8} style={{ marginTop: 12 }} />}>
      <T style={{ marginBottom: 16 }}>Then you can sign in without waiting for a code.</T>
      <Field label="New password" help="At least 8 characters." value={password} onChangeText={v => { setPassword(v); setError(''); }} secureTextEntry autoComplete="new-password" autoCapitalize="none" maxLength={72} error={error} style={{ marginBottom: 4 }} />
    </Sheet>
  );
}

// Right after joining, once. Both parts are optional.
let justJoined = false;
export const markJoined = () => { justJoined = true; };
export function WelcomeSheet() {
  const { user } = useAuth();
  const [open, setOpen] = useState(() => { const yes = justJoined; justJoined = false; return yes; }), [answered, setAnswered] = useState(false), [link, setLink] = useState(null);
  useEffect(() => { if (open) api.get('/api/profile/referral').then(r => setLink(r.data.link), () => {}); }, [open]);
  const answer = source => { setAnswered(true); api.post('/api/onboarding/acquisition', { source }).catch(() => {}); };
  return (
    <Sheet open={open} onClose={() => setOpen(false)} title={`You’re in, ${firstName(user?.name)}`} footer={<View style={{ marginTop: 20 }}><Button label="See who’s here" onPress={() => setOpen(false)} />{!!link && <Button kind="quiet" label="Invite a friend" onPress={() => shareInvite(link)} />}</View>}>
      <T style={{ marginBottom: 20 }}>We picked people based on what you told us. Tap Connect to say hello, or Skip to see the next person.</T>
      {answered ? <T color={C.primary}>Thanks, that helps us reach more people like you.</T> : <><T kind="label">How did you hear about us?</T><T kind="small" style={{ marginBottom: 10 }}>Optional, one tap.</T><Chips>{SOURCES.map(x => <Chip key={x} label={x} onPress={() => answer(x)} />)}</Chips></>}
    </Sheet>
  );
}

// Every question not answered yet, in one place. Any of them can be left empty.
const ASK = { seeking: ['Who would you like to meet?', 'e.g. a co-founder who can build mobile apps', 140], working: ['What are you working on?', 'e.g. a stock app for restaurants', 140], help: ['What could you give advice on?', 'e.g. selling to restaurants', 60], city: ['Your city', 'e.g. Bengaluru', 100], bio: ['One line about you', 'e.g. I design apps for small businesses', 180] };
export function FinishProfileSheet({ open, onClose }) {
  const { user, setUser } = useAuth();
  const [ask, setAsk] = useState([]), [t, setT] = useState({}), [picked, setPicked] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (open) { setAsk(missingAnswers(user)); setT({}); setPicked([]); setError(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = k => t[k]?.trim() ?? '', set = k => x => { setError(''); setT(old => ({ ...old, [k]: x })); }, had = user?.interests ?? [];
  async function save() {
    if (v('bio') && v('bio').length < 10) { setError('Make your bio at least 10 characters.'); return; }
    setBusy(true); setError('');
    try {
      const { data } = await api.put('/api/me', { ...(v('role') && { profession: v('role') }), ...(v('company') && { company_name: v('company'), company_public: true }), ...(v('seeking') && { currently_exploring: v('seeking') }), ...(v('working') && { working_on: v('working') }), ...(v('help') && { can_help: { modes: ['advise'], topic: v('help') } }), ...(v('city') && { location: v('city') }), ...(v('bio') && { bio: v('bio') }), ...(picked.length && { interests: [...had, ...picked] }) });
      setUser({ ...user, ...data }); onClose(); say('Saved');
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Finish your profile" footer={<View>{!!error && <ErrorText>{error}</ErrorText>}<Button label="Save" onPress={save} busy={busy} disabled={!picked.length && !Object.keys(t).some(v)} style={{ marginTop: 12 }} /></View>}>
      <T style={{ marginBottom: 18 }}>We use this to tell people why you’re worth talking to. Answer what you like.</T>
      {ask.includes('work') && <><Field label="Your role" value={t.role ?? ''} onChangeText={set('role')} maxLength={100} placeholder="e.g. Founder" />{!user?.company_name && <Field label="Company" value={t.company ?? ''} onChangeText={set('company')} maxLength={80} placeholder="e.g. Tallyroute" help="Shown with your role." />}</>}
      {Object.entries(ASK).filter(([k]) => ask.includes(k)).map(([k, [label, placeholder, max]]) => <Field key={k} label={label} value={t[k] ?? ''} onChangeText={set(k)} maxLength={max} placeholder={placeholder} />)}
      {ask.includes('interests') && <><T kind="label">Your interests</T><T kind="small" style={{ marginBottom: 10 }}>Pick 3 or more.</T><Chips>{INTERESTS.filter(i => !had.includes(i)).map(i => <Chip key={i} label={i} on={picked.includes(i)} onPress={() => setPicked(x => (x.includes(i) ? x.filter(y => y !== i) : [...x, i]))} />)}</Chips></>}
    </Sheet>
  );
}
