import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import MemberSafetyMenu from '../../components/MemberSafetyMenu';
import { Avatar, Button, Chip, Empty, IconButton, KeyboardRoom, Loading, say, Sheet, T } from '../../ui';
import { IconBack, IconClose, IconMail, IconPhone, IconPlus, IconSend } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { clock, firstName, timeLeft, workLine } from '../../utils/words';
import { getReplySuggestions } from '../../utils/replies';
import { pickPicture, pictureSource, sendPicture } from '../../utils/photo';
import useWhyNow, { countWhyNow } from '../../whynow/useWhyNow';
import { OutcomePrompt, WhyNowBar, WhyNowPrompt } from '../../whynow/WhyNow';
import { ContactCard, ContactSheet, linkOf } from './ContactCards';
import PrioritySheet from './PrioritySheet';

const REFRESH = 4000, MAX = 2000;
const dayOf = iso => new Date(iso).toDateString();
const dayWords = iso => { const d = new Date(iso), now = new Date(); if (dayOf(iso) === now.toDateString()) return 'Today'; if (dayOf(iso) === new Date(now - 864e5).toDateString()) return 'Yesterday'; return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); };

const ASKS = [['A quick call', 'Would you be open to a quick 15-minute call sometime this week?'], ['Work together', 'I think we could help each other. Would you like to explore working together?'], ['Something to see', 'Do you have a link, prototype or deck you can share?']].map(([label, text]) => ({ label, text }));
const Words = ({ text, own }) => <T color={own ? '#fff' : C.text} selectable>{text.split(/(https?:\/\/[^\s]+)/g).map((part, i) => (i % 2 ? <T key={i} color={own ? '#fff' : C.primary} accessibilityRole="link" onPress={() => Linking.openURL(part)} style={{ textDecorationLine: 'underline' }}>{part}</T> : part))}</T>;

function Picture({ address, small, ...rest }) {
  const [source, setSource] = useState(null);
  useEffect(() => { let here = true; pictureSource(address, small).then(x => here && setSource(x), () => {}); return () => { here = false; }; }, [address, small]);
  return source ? <Image source={source} style={{ flex: 1 }} {...rest} /> : <View style={{ flex: 1 }} />;
}

// Opened from a list with the person, or from a notification with only the chat's id.
export default function ChatScreen({ route, navigation }) {
  const { id, person: known, draft } = route.params;
  const [detail, setDetail] = useState(null), [missing, setMissing] = useState(''), person = detail?.user ?? known;
  const loadDetail = useCallback(() => { setMissing(''); api.get(`/api/connections/${id}`).then(r => { setDetail(r.data); if (!r.data?.user) setMissing('This chat is no longer available.'); }, e => setMissing([403, 404].includes(e.response?.status) ? 'This chat is no longer available.' : messageOf(e))); }, [id]);
  useEffect(() => { loadDetail(); }, [loadDetail]);
  if (!person) return <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}><IconButton label="Back" onPress={navigation.goBack}><IconBack /></IconButton>{missing ? <Empty title="We couldn’t open this chat" text={missing} action="Try again" onPress={loadDetail} /> : <Loading />}</SafeAreaView>;
  return <Chat key={id} id={id} person={person} detail={detail} draft={draft} navigation={navigation} />;
}

function Chat({ id, person, detail, draft, navigation }) {
  const { user, askToNotify } = useAuth();
  const [saved, setSaved] = useState(null), [mine, setMine] = useState([]); // mine: sent from here, not in the server's list yet
  const [requests, setRequests] = useState([]), [sheet, setSheet] = useState(null), [whyOpen, setWhyOpen] = useState(draft ? false : null); // null: open until they start talking
  const box = useRef(null), why = useWhyNow({ connectionId: id, userId: user?.id, enabled: !!user?.why_now_enabled && !!detail, matchedAt: detail?.connection?.created_at });
  const [viewing, setViewing] = useState(null), [text, setText] = useState(draft ?? ''), [starters, setStarters] = useState([]), [problem, setProblem] = useState('');
  const count = useRef(0);

  // Never affects the conversation itself: an old match answers with an error here.
  const loadRequests = useCallback(() => api.get(`/api/contact-requests/${id}`).then(r => setRequests(Array.isArray(r.data) ? r.data : []), () => {}), [id]);
  const load = useCallback(async () => {
    loadRequests();
    try {
      const { data } = await api.get(`/api/messages/${id}`);
      setSaved(data);
      setProblem('');
      setMine(list => list.filter(m => !m.serverId || !data.some(d => d.id === m.serverId)));
    } catch (e) { setProblem(e.response?.status === 403 ? 'This chat is no longer available.' : messageOf(e)); }
  }, [id, loadRequests]);
  useFocusEffect(useCallback(() => { load(); const t = setInterval(load, REFRESH); return () => clearInterval(t); }, [load]));
  useFocusEffect(useCallback(() => { api.get(`/api/conversation-starters/${id}`).then(r => setStarters(r.data.prompts ?? []), () => {}); }, [id]));

  // `picture`: a photo from the phone, sent as a message of its own. `retry`: the failed message to send again.
  async function send(words, retry, picture) {
    const body = (words ?? '').trim();
    if (!body && !picture) return;
    const key = retry ?? `mine-${++count.current}`;
    if (!retry) { if (!picture) setText(''); setMine(list => [...list, { id: key, text: body, picture, image: picture?.uri, from: user.id, created_at: new Date().toISOString(), state: 'sending' }]); }
    else setMine(list => list.map(m => (m.id === key ? { ...m, state: 'sending', why: null } : m)));
    try {
      const data = picture ? await sendPicture(id, picture) : (await api.post(`/api/messages/${id}`, { text: body })).data;
      setMine(list => list.map(m => (m.id === key ? { ...m, state: 'sent', serverId: data.id ?? key } : m)));
      if (!retry && count.current === 1) askToNotify();
      load();
    } catch (e) { setMine(list => list.map(m => (m.id === key ? { ...m, state: 'failed', why: messageOf(e, 'Not sent.') } : m))); }
  }

  async function choosePicture() {
    setSheet(null);
    try { const picture = await pickPicture(); if (picture) send('', null, picture); }
    catch { say('We couldn’t open that picture. Please try another.'); }
  }

  // Newest first, for a list that starts at the bottom.
  const spoken = useMemo(() => [...(saved ?? []), ...mine], [saved, mine]);
  const messages = useMemo(() => {
    const cards = requests.map(r => ({ id: `contact-${r.id}`, contact: r, created_at: r.created_at })), at = x => new Date(x.created_at).getTime();
    return (cards.length ? [...spoken, ...cards].sort((a, b) => at(a) - at(b)) : [...spoken]).reverse();
  }, [spoken, requests]);
  const line = workLine(person), first = firstName(person.name), open = whyOpen ?? !spoken.length;
  const replies = useMemo(() => (spoken.length && user ? getReplySuggestions(spoken.filter(m => !m.image), user, person, detail?.icebreakers ?? [], ASKS) : []), [spoken, user, person, detail]);
  // The icons at the top: call or write to them once they've shared it, ask for it until then.
  const reach = f => { const v = requests.map(r => r.direction === 'outgoing' && r[`granted_${f}`] && r.shared?.[f]).find(Boolean); return { shared: !!v, press: () => (v ? Linking.openURL(linkOf(f, v)).catch(() => {}) : setSheet(f)) }; };
  const phone = reach('phone'), email = reach('email');
  const fill = words => { setText(words); setWhyOpen(false); box.current?.focus(); };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={s.bar}>
        <IconButton label="Back" onPress={navigation.goBack}><IconBack /></IconButton>
        <Pressable style={s.who} onPress={() => navigation.navigate('Person', { id: person.id, person })} accessibilityRole="button" accessibilityLabel={`${person.name}, see profile`}>
          <Avatar uri={person.photos?.[0]} name={person.name} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}><T kind="strong" numberOfLines={1}>{person.name}</T>{!!line && <T kind="small" numberOfLines={1}>{line}</T>}</View>
        </Pressable>
        <IconButton label={phone.shared ? `Call ${first}` : `Ask for ${first}’s phone number`} onPress={phone.press} style={s.reach}><IconPhone size={21} color={phone.shared ? C.primary : C.sub} /></IconButton>
        <IconButton label={email.shared ? `Email ${first}` : `Ask for ${first}’s email address`} onPress={email.press} style={s.reach}><IconMail size={21} color={email.shared ? C.primary : C.sub} /></IconButton>
        <MemberSafetyMenu memberId={person.id} memberName={person.name} connectionId={id} onBlocked={() => navigation.popToTop()} />
      </View>
      <KeyboardRoom>
        {why.insight && <WhyNowBar insight={why.insight} open={open} onToggle={() => setWhyOpen(!open)} onStart={d => { countWhyNow('start_with_this'); fill(d); }} onWriteOwn={() => fill(text)} onReport={why.report} />}
        {why.insight && !open && <View style={s.ask}><WhyNowPrompt name={why.insight.name} /></View>}
        {why.askOutcome && <OutcomePrompt onAnswer={why.answer} />}
        {!saved ? (problem ? <Empty title="We couldn’t open this chat" text={problem} action="Try again" onPress={load} /> : <Loading />)
          : !messages.length ? (
            <ScrollView contentContainerStyle={s.hello} keyboardShouldPersistTaps="handled">
              <Avatar uri={person.photos?.[0]} name={person.name} size={92} />
              <T kind="heading" style={{ marginTop: 14, textAlign: 'center' }}>{`Say hello to ${firstName(person.name)}`}</T>
              {!!person.currently_exploring && <T color={C.sub} style={{ textAlign: 'center', marginTop: 4 }}>{`Would like to meet ${person.currently_exploring}`}</T>}
              {detail?.hoursLeft != null && <T kind="small" color={C.warn} style={{ marginTop: 8 }}>{timeLeft(detail.hoursLeft)}</T>}
              <View style={{ alignSelf: 'stretch', marginTop: 22, gap: 9 }}>{starters.slice(0, 3).map(x => <Pressable key={x} onPress={() => setText(x)} accessibilityRole="button" accessibilityHint="Puts this in the message box" style={({ pressed }) => [s.starter, pressed && { opacity: 0.7 }]}><T>{x}</T></Pressable>)}</View>
            </ScrollView>)
          : <FlatList inverted data={messages} keyExtractor={m => m.id} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 12 }} keyboardShouldPersistTaps="handled"
              renderItem={({ item: m, index }) => {
                if (m.contact) return <ContactCard request={m.contact} name={first} onChanged={loadRequests} />;
                const own = m.from === user?.id, older = messages[index + 1], newer = messages[index - 1];
                const newDay = !older || dayOf(older.created_at) !== dayOf(m.created_at), joined = newer && !newer.contact && newer.from === m.from && dayOf(newer.created_at) === dayOf(m.created_at);
                return (
                  <View>
                    {newDay && <T kind="small" style={s.day}>{dayWords(m.created_at)}</T>}
                    {m.image
                      ? <Pressable onPress={() => setViewing(m.image)} accessibilityRole="imagebutton" accessibilityLabel={own ? 'Picture you sent' : `Picture from ${first}`} style={[s.picture, { alignSelf: own ? 'flex-end' : 'flex-start' }, m.state === 'sending' && { opacity: 0.6 }]}><Picture address={m.image} small /></Pressable>
                      : <View style={[s.bubble, own ? s.own : s.theirs, joined && { marginBottom: 3 }]}><Words text={m.text} own={own} /></View>}
                    {m.state === 'failed' ? <Pressable onPress={() => send(m.text, m.id, m.picture)} accessibilityRole="button" accessibilityLabel="Not sent. Try again"><T kind="small" color={C.danger} style={s.meta}>{`${m.why.replace(/ (Check your internet and|Please) try again\.$/, '')} Tap to try again.`}</T></Pressable>
                      : !joined && <T kind="small" color={C.dim} style={[s.meta, !own && { textAlign: 'left' }]}>{m.state === 'sending' ? 'Sending' : clock(m.created_at)}</T>}
                  </View>);
              }} />}
        {!!saved && !!problem && <T kind="small" color={C.warn} style={{ textAlign: 'center', paddingVertical: 4 }}>{problem}</T>}
        {replies.length > 0 && !text && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingVertical: 8 }}>{replies.map(r => <Chip key={r.text} label={r.label} onPress={() => fill(r.text)} />)}</ScrollView>}
        <View style={s.write}>
          <IconButton label="More to send" onPress={() => setSheet('more')} style={{ marginHorizontal: -6 }}><IconPlus color={C.sub} /></IconButton>
          <TextInput ref={box} style={s.box} value={text} onChangeText={setText} multiline maxLength={MAX} placeholder={`Message ${firstName(person.name)}`} placeholderTextColor={C.dim} accessibilityLabel="Message" maxFontSizeMultiplier={1.4} />
          <Pressable onPress={() => send(text)} disabled={!text.trim()} accessibilityRole="button" accessibilityLabel="Send" style={({ pressed }) => [s.send, !text.trim() && { backgroundColor: C.border2 }, pressed && { opacity: 0.8 }]}><IconSend size={21} color="#fff" /></Pressable>
        </View>
      </KeyboardRoom>
      <Sheet open={sheet === 'more'} onClose={() => setSheet(null)} title={first}><View style={{ gap: 10 }}>
        <Button kind="line" label="Send a picture" onPress={choosePicture} />
        <Button kind="line" label="Ask for contact details" onPress={() => setSheet('phone')} />
        <Button kind="line" label="Send a priority message" onPress={() => setSheet('priority')} />
      </View></Sheet>
      <ContactSheet field={['phone', 'email'].includes(sheet) ? sheet : null} name={first} connectionId={id} onClose={() => setSheet(null)} onSent={loadRequests} />
      <Modal visible={!!viewing} transparent animationType="fade" onRequestClose={() => setViewing(null)} statusBarTranslucent navigationBarTranslucent>
        <SafeAreaView style={s.viewer}>
          <IconButton label="Close picture" onPress={() => setViewing(null)} style={{ alignSelf: 'flex-end', margin: 8 }}><IconClose color="#fff" /></IconButton>
          {!!viewing && <Picture address={viewing} resizeMode="contain" accessibilityLabel="Picture" />}
        </SafeAreaView>
      </Modal>
      <PrioritySheet person={sheet === 'priority' ? person : null} onClose={() => setSheet(null)} />
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  reach: { width: 40 }, ask: { paddingHorizontal: 18, backgroundColor: C.sunk },
  bar: { height: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border }, who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11, minWidth: 0 },
  hello: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }, starter: { backgroundColor: C.wash, borderRadius: 18, borderBottomLeftRadius: 6, paddingHorizontal: 16, paddingVertical: 12 },
  day: { textAlign: 'center', marginVertical: 14 }, meta: { textAlign: 'right', marginTop: 3, marginBottom: 10, marginHorizontal: 4 },
  bubble: { maxWidth: '82%', borderRadius: 20, paddingHorizontal: 15, paddingVertical: 10 }, own: { alignSelf: 'flex-end', backgroundColor: C.primary, borderBottomRightRadius: 6 }, theirs: { alignSelf: 'flex-start', backgroundColor: C.wash, borderBottomLeftRadius: 6 },
  picture: { width: 220, height: 260, borderRadius: 20, overflow: 'hidden', backgroundColor: C.wash }, viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.94)' },
  write: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  box: { flex: 1, minHeight: 48, maxHeight: 130, borderRadius: 24, backgroundColor: C.sunk, paddingHorizontal: 17, paddingTop: 12, paddingBottom: 12, fontFamily: F.body, fontSize: 16.5, color: C.text }, send: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
});
