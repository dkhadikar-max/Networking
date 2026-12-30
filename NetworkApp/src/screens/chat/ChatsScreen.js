import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Avatar, Empty, Loading, T } from '../../ui';
import { C, F } from '../../utils/theme';
import { firstName, when } from '../../utils/words';
import { isBlocked } from '../../utils/blocked';

const REFRESH = 15000;
const timeOf = c => c.lastMessage?.created_at ?? c.connection.created_at ?? '';
const left = h => (h == null ? '' : h < 1 ? 'Ends within the hour' : h < 48 ? `${h} hours left to say hello` : `${Math.round(h / 24)} days left to say hello`);

export default function ChatsScreen({ navigation }) {
  const { user } = useAuth();
  const [chats, setChats] = useState(null), [problem, setProblem] = useState(''), [pulling, setPulling] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/connections');
      setChats(data.filter(c => c.user && !isBlocked(c.user.id)).sort((a, b) => timeOf(b).localeCompare(timeOf(a))));
      setProblem('');
    } catch (e) { setProblem(messageOf(e)); }
  }, []);
  useFocusEffect(useCallback(() => { load(); const id = setInterval(load, REFRESH); return () => clearInterval(id); }, [load]));

  const open = c => navigation.navigate('Chat', { id: c.connection.id, person: c.user });
  const fresh = (chats ?? []).filter(c => !c.lastMessage), talking = (chats ?? []).filter(c => c.lastMessage);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <T kind="title" style={{ fontSize: 26, lineHeight: 32, paddingHorizontal: 20, paddingVertical: 11 }}>Chats</T>
      {!chats ? (problem ? <Empty title="We couldn’t load your chats" text={problem} action="Try again" onPress={load} /> : <Loading />)
        : !chats.length ? <Empty title="No chats yet" text="When you and someone else both choose Connect, you can talk here." action="Find people" onPress={() => navigation.navigate('Discover')} />
        : <FlatList data={talking} keyExtractor={c => c.connection.id} contentContainerStyle={{ paddingBottom: 20 }}
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => { setPulling(true); await load(); setPulling(false); }} colors={[C.primary]} tintColor={C.primary} />}
            ListHeaderComponent={fresh.length > 0 && (
              <View style={{ marginBottom: 8 }}>
                <T kind="label" style={{ paddingHorizontal: 20 }}>Say hello</T>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.fresh}>
                  {fresh.map(c => <Pressable key={c.connection.id} onPress={() => open(c)} accessibilityRole="button" accessibilityLabel={`Say hello to ${c.user.name}. ${left(c.hoursLeft)}`} style={s.freshOne}><View style={s.ring}><Avatar uri={c.user.photos?.[0]} name={c.user.name} size={66} /></View><T kind="small" color={C.text} numberOfLines={1} style={{ fontFamily: F.medium }}>{firstName(c.user.name)}</T></Pressable>)}
                </ScrollView>
              </View>)}
            renderItem={({ item: c }) => {
              const unread = c.unread_count > 0, mine = c.lastMessage.from === user?.id;
              return (
                <Pressable onPress={() => open(c)} accessibilityRole="button" accessibilityLabel={`Chat with ${c.user.name}${unread ? `, ${c.unread_count} unread` : ''}`} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.sunk }]}>
                  <Avatar uri={c.user.photos?.[0]} name={c.user.name} size={56} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={s.rowTop}><T kind="strong" numberOfLines={1} style={{ flex: 1, fontSize: 16.5 }}>{c.user.name}</T><T kind="small" color={unread ? C.primary : C.dim}>{when(c.lastMessage.created_at)}</T></View>
                    <View style={s.rowTop}><T numberOfLines={1} color={unread ? C.text : C.sub} style={[{ flex: 1, fontSize: 15 }, unread && { fontFamily: F.semi }]}>{mine ? `You: ${c.lastMessage.text}` : c.lastMessage.text}</T>{unread && <View style={s.unread}><T kind="small" color="#fff" style={s.unreadText}>{c.unread_count > 9 ? '9+' : c.unread_count}</T></View>}</View>
                  </View>
                </Pressable>);
            }}
            ListEmptyComponent={<T color={C.sub} style={{ paddingHorizontal: 20, paddingTop: 12 }}>Your conversations will appear here once someone says hello.</T>} />}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  fresh: { paddingHorizontal: 16, gap: 8, paddingVertical: 4 }, freshOne: { width: 82, alignItems: 'center', gap: 6 }, ring: { padding: 3, borderRadius: 40, borderWidth: 2.5, borderColor: C.apricot },
  row: { flexDirection: 'row', gap: 14, alignItems: 'center', paddingHorizontal: 20, paddingVertical: 11 }, rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  unread: { minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }, unreadText: { fontFamily: F.bold, fontSize: 12, lineHeight: 16 },
});
