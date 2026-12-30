import React, { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../utils/api';
import { decide } from '../utils/decisions';
import { useAuth } from '../context/AuthContext';
import useConnect from '../utils/useConnect';
import PersonPhoto from '../ui/PersonPhoto';
import MemberSafetyMenu from '../components/MemberSafetyMenu';
import { Button, Empty, IconButton, Loading, say, T } from '../ui';
import { IconBack, IconCheck, IconCircles, IconPin, IconSpark, IconTrust } from '../ui/icons';
import { C, F } from '../utils/theme';
import { firstName, intentWords, workLine } from '../utils/words';

const Part = ({ title, children }) => <View style={s.part}><T kind="small">{title}</T>{typeof children === 'string' ? <T style={{ marginTop: 2, fontSize: 17, lineHeight: 25 }}>{children}</T> : children}</View>;
const Tags = ({ items }) => <View style={s.tags}>{items.map(i => <View key={i} style={s.tag}><T kind="small" color={C.text}>{i}</T></View>)}</View>;
const web = url => (/^https?:\/\//i.test(url || '') ? url : null);

export default function PersonScreen({ route, navigation }) {
  const { id, person: known, deciding } = route.params, { user } = useAuth();
  const [sent, setSent] = useState(false), { connect, busy, overlays } = useConnect(() => setSent(true));
  const [person, setPerson] = useState(known ?? null), [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    setProblem('');
    try { const { data } = await api.get(`/api/profiles/${id}`); setPerson(old => ({ ...old, ...data })); }
    catch (e) { if (e.response?.status === 404) { setPerson(null); setProblem('This member is no longer here.'); } else if (!known) setProblem(messageOf(e)); }
  }, [id, known]);
  useEffect(() => { load(); }, [load]);

  // The chat with someone they're already connected to.
  async function message() {
    try { const { data } = await api.get('/api/connections'), chat = data.find(c => c.user?.id === id); if (chat) navigation.navigate('Chat', { id: chat.connection.id, person: chat.user }); else say('That chat has ended.'); }
    catch (e) { say(messageOf(e)); }
  }
  const choose = yes => { navigation.goBack(); decide(person, yes); };
  if (!person) return <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}><IconButton label="Back" onPress={navigation.goBack}><IconBack /></IconButton>{problem ? <Empty title="We couldn’t open this profile" text={problem} action="Go back" onPress={navigation.goBack} /> : <Loading />}</SafeAreaView>;

  const seeking = person.currently_exploring?.trim() || intentWords(person.intent), accounts = person.connected_accounts ?? [];
  const shown = [accounts.includes('linkedin') && 'LinkedIn connected', accounts.includes('github') && 'GitHub connected', accounts.includes('work_email') && `Work email confirmed${person.work_email_domain ? `: ${person.work_email_domain}` : ''}`].filter(Boolean);
  const links = [['LinkedIn', web(person.linkedin)], ['Website', web(person.website)], ['Instagram', person.instagram && `https://instagram.com/${encodeURIComponent(person.instagram.replace(/^@/, ''))}`]].filter(l => l[1]);
  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={s.bar}><IconButton label="Back" onPress={navigation.goBack}><IconBack /></IconButton><T kind="strong" numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}>{person.name}</T><MemberSafetyMenu memberId={id} memberName={person.name} onBlocked={() => navigation.popToTop()} /></View>
      <ScrollView contentContainerStyle={{ paddingBottom: 28 }}>
        <PersonPhoto photos={person.photos} name={person.name} style={s.photo}>
          <T kind="title" color="#fff">{person.name}</T>
          {!!workLine(person) && <T color="#fff" style={{ fontFamily: F.semi, marginTop: 2 }}>{workLine(person)}</T>}
        </PersonPhoto>
        <View style={{ paddingHorizontal: 22 }}>
          {!!seeking && <View style={{ marginTop: 22 }}><T kind="small">Would like to meet</T><T style={s.headline}>{seeking}</T></View>}
          {(person.matchReasons ?? []).length > 0 && <View style={s.why}>{person.matchReasons.map(r => <View key={r} style={s.line}><IconSpark size={15} /><T color={C.primaryDark} style={{ flex: 1, fontFamily: F.medium }}>{r}</T></View>)}</View>}
          {!!person.working_on && <Part title="Working on">{person.working_on}</Part>}
          {!!person.bio && <Part title={`About ${firstName(person.name)}`}>{person.bio}</Part>}
          {(person.location || person.trust_score != null || shown.length > 0 || person.mutual_count > 0) && (
            <Part title="Good to know"><View style={{ gap: 8, marginTop: 6 }}>
              {!!person.location && <View style={s.line}><IconPin size={17} color={C.sub} /><T>{person.location}</T></View>}
              {person.trust_score != null && <View style={s.line}><IconTrust size={17} color={C.sub} /><T>{`Trust score ${person.trust_score}`}</T></View>}
              {person.mutual_count > 0 && <View style={s.line}><IconCircles size={17} color={C.sub} /><T>{`${person.mutual_count} shared ${person.mutual_count === 1 ? 'connection' : 'connections'}`}</T></View>}
              {shown.map(x => <View key={x} style={s.line}><IconCheck size={17} color={C.sub} /><T>{x}</T></View>)}
            </View></Part>)}
          {(person.interests ?? []).length > 0 && <Part title="Interests"><Tags items={person.interests} /></Part>}
          {(person.skills ?? []).length > 0 && <Part title="Skills"><Tags items={person.skills} /></Part>}
          {links.length > 0 && <Part title="Links"><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>{links.map(([label, url]) => <Button key={label} label={label} kind="line" onPress={() => Linking.openURL(url)} style={{ minHeight: 46 }} />)}</View></Part>}
        </View>
      </ScrollView>
      {deciding && !person.is_connected && <View style={s.actions}><Button label="Skip" kind="line" onPress={() => choose(false)} style={{ flex: 1 }} /><Button label="Connect" onPress={() => choose(true)} style={{ flex: 1.7 }} /></View>}
      {!deciding && id !== user?.id && <View style={s.actions}>{person.is_connected ? <Button label="Message" onPress={message} style={{ flex: 1 }} /> : <Button label={sent ? 'Connect sent' : 'Connect'} disabled={sent} busy={!!busy} onPress={() => connect(person)} style={{ flex: 1 }} />}</View>}
      {overlays}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  photo: { aspectRatio: 0.86, marginHorizontal: 12, borderRadius: 28 },
  headline: { fontFamily: F.bold, fontSize: 25, lineHeight: 31, letterSpacing: -0.4, marginTop: 2 },
  why: { marginTop: 18, backgroundColor: C.primaryLight, borderRadius: 18, padding: 15, gap: 9 }, line: { flexDirection: 'row', gap: 9, alignItems: 'center' },
  part: { marginTop: 24 }, tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }, tag: { backgroundColor: C.sunk, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10 },
});
