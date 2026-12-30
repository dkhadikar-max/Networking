import React, { useCallback, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import MemberSafetyMenu from '../../components/MemberSafetyMenu';
import { Avatar, Empty, IconButton, Loading, T } from '../../ui';
import { IconBack, IconSend } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { clock, firstName, workLine } from '../../utils/words';

const REFRESH = 4000, MAX = 2000;
const dayOf = iso => new Date(iso).toDateString();
const dayWords = iso => { const d = new Date(iso), now = new Date(); if (dayOf(iso) === now.toDateString()) return 'Today'; if (dayOf(iso) === new Date(now - 864e5).toDateString()) return 'Yesterday'; return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); };

export default function ChatScreen({ route, navigation }) {
  const { id, person } = route.params;
  const { user, askToNotify } = useAuth();
  const [saved, setSaved] = useState(null), [mine, setMine] = useState([]); // mine: sent from here, not in the server's list yet
  const [text, setText] = useState(''), [starters, setStarters] = useState([]), [problem, setProblem] = useState('');
  const count = useRef(0);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/api/messages/${id}`);
      setSaved(data);
      setProblem('');
      setMine(list => list.filter(m => !m.serverId || !data.some(d => d.id === m.serverId)));
    } catch (e) { setProblem(e.response?.status === 403 ? 'This chat is no longer available.' : messageOf(e)); }
  }, [id]);
  useFocusEffect(useCallback(() => { load(); const t = setInterval(load, REFRESH); return () => clearInterval(t); }, [load]));
  useFocusEffect(useCallback(() => { api.get(`/api/conversation-starters/${id}`).then(r => setStarters(r.data.prompts ?? []), () => {}); }, [id]));

  async function send(words, retry) {
    const body = (words ?? '').trim();
    if (!body) return;
    const key = retry ?? `mine-${++count.current}`;
    if (!retry) { setText(''); setMine(list => [...list, { id: key, text: body, from: user.id, created_at: new Date().toISOString(), state: 'sending' }]); }
    else setMine(list => list.map(m => (m.id === key ? { ...m, state: 'sending', why: null } : m)));
    try {
      const { data } = await api.post(`/api/messages/${id}`, { text: body });
      setMine(list => list.map(m => (m.id === key ? { ...m, state: 'sent', serverId: data.id ?? key } : m)));
      if (!retry && count.current === 1) askToNotify();
      load();
    } catch (e) { setMine(list => list.map(m => (m.id === key ? { ...m, state: 'failed', why: messageOf(e, 'Not sent.') } : m))); }
  }

  // Newest first, for a list that starts at the bottom.
  const messages = useMemo(() => [...(saved ?? []), ...mine].reverse(), [saved, mine]);
  const line = workLine(person);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={s.bar}>
        <IconButton label="Back" onPress={navigation.goBack}><IconBack /></IconButton>
        <Pressable style={s.who} onPress={() => navigation.navigate('Person', { id: person.id, person })} accessibilityRole="button" accessibilityLabel={`${person.name}, see profile`}>
          <Avatar uri={person.photos?.[0]} name={person.name} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}><T kind="strong" numberOfLines={1}>{person.name}</T>{!!line && <T kind="small" numberOfLines={1}>{line}</T>}</View>
        </Pressable>
        <MemberSafetyMenu memberId={person.id} memberName={person.name} onBlocked={() => navigation.popToTop()} />
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        {!saved ? (problem ? <Empty title="We couldn’t open this chat" text={problem} action="Try again" onPress={load} /> : <Loading />)
          : !messages.length ? (
            <View style={s.hello}>
              <Avatar uri={person.photos?.[0]} name={person.name} size={92} />
              <T kind="heading" style={{ marginTop: 14, textAlign: 'center' }}>{`Say hello to ${firstName(person.name)}`}</T>
              {!!person.currently_exploring && <T color={C.sub} style={{ textAlign: 'center', marginTop: 4 }}>{`Would like to meet ${person.currently_exploring}`}</T>}
              <View style={{ alignSelf: 'stretch', marginTop: 22, gap: 9 }}>{starters.slice(0, 3).map(x => <Pressable key={x} onPress={() => setText(x)} accessibilityRole="button" accessibilityHint="Puts this in the message box" style={({ pressed }) => [s.starter, pressed && { opacity: 0.7 }]}><T>{x}</T></Pressable>)}</View>
            </View>)
          : <FlatList inverted data={messages} keyExtractor={m => m.id} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 12 }} keyboardShouldPersistTaps="handled"
              renderItem={({ item: m, index }) => {
                const own = m.from === user?.id, older = messages[index + 1], newer = messages[index - 1];
                const newDay = !older || dayOf(older.created_at) !== dayOf(m.created_at), joined = newer && newer.from === m.from && dayOf(newer.created_at) === dayOf(m.created_at);
                return (
                  <View>
                    {newDay && <T kind="small" style={s.day}>{dayWords(m.created_at)}</T>}
                    <View style={[s.bubble, own ? s.own : s.theirs, joined && { marginBottom: 3 }]}><T color={own ? '#fff' : C.text} selectable>{m.text}</T></View>
                    {m.state === 'failed' ? <Pressable onPress={() => send(m.text, m.id)} accessibilityRole="button" accessibilityLabel="Not sent. Try again"><T kind="small" color={C.danger} style={s.meta}>{`${m.why.replace(/ (Check your internet and|Please) try again\.$/, '')} Tap to try again.`}</T></Pressable>
                      : !joined && <T kind="small" color={C.dim} style={[s.meta, !own && { textAlign: 'left' }]}>{m.state === 'sending' ? 'Sending' : clock(m.created_at)}</T>}
                  </View>);
              }} />}
        {!!saved && !!problem && <T kind="small" color={C.warn} style={{ textAlign: 'center', paddingVertical: 4 }}>{problem}</T>}
        <View style={s.write}>
          <TextInput style={s.box} value={text} onChangeText={setText} multiline maxLength={MAX} placeholder={`Message ${firstName(person.name)}`} placeholderTextColor={C.dim} accessibilityLabel="Message" maxFontSizeMultiplier={1.4} />
          <Pressable onPress={() => send(text)} disabled={!text.trim()} accessibilityRole="button" accessibilityLabel="Send" style={({ pressed }) => [s.send, !text.trim() && { backgroundColor: C.border2 }, pressed && { opacity: 0.8 }]}><IconSend size={21} color="#fff" /></Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  bar: { height: 60, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border }, who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11, minWidth: 0 },
  hello: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }, starter: { backgroundColor: C.wash, borderRadius: 18, borderBottomLeftRadius: 6, paddingHorizontal: 16, paddingVertical: 12 },
  day: { textAlign: 'center', marginVertical: 14 }, meta: { textAlign: 'right', marginTop: 3, marginBottom: 10, marginHorizontal: 4 },
  bubble: { maxWidth: '82%', borderRadius: 20, paddingHorizontal: 15, paddingVertical: 10 }, own: { alignSelf: 'flex-end', backgroundColor: C.primary, borderBottomRightRadius: 6 }, theirs: { alignSelf: 'flex-start', backgroundColor: C.wash, borderBottomLeftRadius: 6 },
  write: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  box: { flex: 1, minHeight: 48, maxHeight: 130, borderRadius: 24, backgroundColor: C.sunk, paddingHorizontal: 17, paddingTop: 12, paddingBottom: 12, fontFamily: F.body, fontSize: 16.5, color: C.text }, send: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' },
});
