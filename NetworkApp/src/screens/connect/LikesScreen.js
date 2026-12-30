import React, { useCallback, useState } from 'react';
import { FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import useConnect from '../../utils/useConnect';
import { Avatar, Button, Empty, Loading, T } from '../../ui';
import { IconSpark } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { workLine } from '../../utils/words';
import { setBadge } from '../../utils/badges';
import { isBlocked } from '../../utils/blocked';

// Everyone who chose Connect on this member and is still waiting for an answer.
export default function LikesScreen({ navigation }) {
  const [data, setData] = useState(null), [problem, setProblem] = useState(''), [pulling, setPulling] = useState(false);
  const show = useCallback(next => { setData(next); setBadge({ likes: next.count }); }, []);
  const load = useCallback(async () => {
    try { const r = await api.get('/api/liked-me'), profiles = (r.data.profiles ?? []).filter(p => !isBlocked(p.id)); show({ ...r.data, profiles, count: r.data.premium_required ? r.data.count ?? 0 : profiles.length }); setProblem(''); }
    catch (e) { setProblem(messageOf(e)); }
  }, [show]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const { connect, busy, overlays } = useConnect(person => { const profiles = (data?.profiles ?? []).filter(p => p.id !== person.id); show({ ...data, profiles, count: profiles.length }); });
  const pull = async () => { setPulling(true); await load(); setPulling(false); };
  const hidden = data?.premium_required && data.count > 0, n = data?.count;

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <T kind="title" style={{ fontSize: 26, lineHeight: 32, paddingHorizontal: 20, paddingVertical: 11 }}>New requests</T>
      {!data ? (problem ? <Empty title="We couldn’t load this" text={problem} action="Try again" onPress={load} /> : <Loading />)
        : hidden ? (
          <ScrollView contentContainerStyle={{ paddingBottom: 28 }} refreshControl={<RefreshControl refreshing={pulling} colors={[C.primary]} tintColor={C.primary} onRefresh={pull} />}>
            <T style={{ paddingHorizontal: 20, marginBottom: 8 }}>{`${n} ${n === 1 ? 'person has' : 'people have'} chosen you. Here’s a hint of why.`}</T>
            {(data.previews ?? []).map((p, i) => (
              <View key={i} accessible accessibilityLabel={`Someone hidden. ${p.hint ?? 'Wants to connect with you'}`} style={s.row}>
                {p.photo ? <Image source={{ uri: p.photo }} blurRadius={4} style={s.face} /> : <View style={s.face} />}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={[s.name, { width: 96 + (i * 37) % 60 }]} />
                  <View style={s.hint}><IconSpark size={14} /><T color={C.primaryDark} style={{ fontFamily: F.semi, flex: 1 }}>{p.hint ?? 'Wants to connect with you'}</T></View>
                </View>
              </View>))}
            {n > (data.previews?.length ?? 0) && data.previews?.length > 0 && <T color={C.sub} style={{ paddingHorizontal: 20, paddingTop: 10 }}>{`And ${n - data.previews.length} more`}</T>}
            <View style={s.note}><T>Premium members see everyone here by name. You may also come across them in Discover. If you choose Connect there, you can chat right away.</T><Button label="Look in Discover" onPress={() => navigation.navigate('Discover')} style={{ marginTop: 14 }} /></View>
          </ScrollView>)
        : <FlatList data={data.profiles} keyExtractor={p => p.id} contentContainerStyle={{ flexGrow: 1, paddingBottom: 20 }}
            refreshControl={<RefreshControl refreshing={pulling} colors={[C.primary]} tintColor={C.primary} onRefresh={pull} />}
            ListEmptyComponent={<Empty title="You’re all caught up" text="When someone would like to connect with you, you’ll see them here. A clear photo and a few words about your work help the right people find you." action="Improve your profile" onPress={() => navigation.navigate('EditProfile')} />}
            renderItem={({ item: p }) => (
              <View style={s.row}>
                <Pressable onPress={() => navigation.navigate('Person', { id: p.id, person: p })} accessibilityRole="button" accessibilityLabel={`${p.name}, see profile`} style={s.person}>
                  <Avatar uri={p.photos?.[0]} name={p.name} size={60} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T kind="strong" numberOfLines={1} style={{ fontSize: 16.5 }}>{p.name}</T>
                    {!!workLine(p) && <T kind="small" numberOfLines={1}>{workLine(p)}</T>}
                    {!!p.matchReasons?.[0] && <View style={{ flexDirection: 'row', gap: 5, alignItems: 'flex-start', marginTop: 2 }}><IconSpark size={13} /><T kind="small" color={C.primaryDark} numberOfLines={2} style={{ fontFamily: F.semi, flex: 1 }}>{p.matchReasons[0]}</T></View>}
                  </View>
                </Pressable>
                <Button label="Connect" onPress={() => connect(p)} busy={busy === p.id} disabled={!!busy && busy !== p.id} style={{ minHeight: 44, paddingHorizontal: 18 }} />
              </View>)} />}
      {overlays}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  face: { width: 60, height: 60, borderRadius: 30, backgroundColor: C.apricotLight }, name: { height: 13, borderRadius: 7, backgroundColor: C.border, marginBottom: 8 }, hint: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' }, note: { backgroundColor: C.wash, borderRadius: 20, padding: 18, margin: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingVertical: 11 }, person: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 13 },
});
