import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Avatar, Empty, Field, IconButton, Loading, T } from '../../ui';
import { IconBolt } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { timeLeft, when } from '../../utils/words';
import { chatsToOpen, reachable, setBadge } from '../../utils/badges';

const REFRESH = 15000;
const timeOf = c => c.lastMessage?.created_at ?? c.connection.created_at ?? '';

export default function ChatsScreen({ navigation }) {
  const { user } = useAuth();
  const [chats, setChats] = useState(null), [problem, setProblem] = useState(''), [pulling, setPulling] = useState(false), [find, setFind] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/connections');
      const list = reachable(data).sort((a, b) => timeOf(b).localeCompare(timeOf(a)));
      setChats(list); setBadge({ chats: chatsToOpen(list) });
      setProblem('');
    } catch (e) { setProblem(messageOf(e)); }
  }, []);
  useFocusEffect(useCallback(() => { load(); const id = setInterval(load, REFRESH); return () => clearInterval(id); }, [load]));

  const open = c => navigation.navigate('Chat', { id: c.connection.id, person: c.user });
  const q = find.trim().toLowerCase(), shown = (chats ?? []).filter(c => !q || `${c.user.name} ${c.user.headline ?? ''} ${c.lastMessage?.text ?? ''}`.toLowerCase().includes(q));
  const fresh = shown.filter(c => !c.lastMessage), talking = shown.filter(c => c.lastMessage);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={s.top}><T kind="title" style={{ fontSize: 26, lineHeight: 32, flex: 1 }}>Chats</T><IconButton label="Priority messages" onPress={() => navigation.navigate('Priority')}><IconBolt size={24} /></IconButton></View>
      {!chats ? (problem ? <Empty title="We couldn’t load your chats" text={problem} action="Try again" onPress={load} /> : <Loading />)
        : !chats.length ? <Empty title="No chats yet" text="When you and someone else both choose Connect, you can talk here." action="Find people" onPress={() => navigation.navigate('Discover')} />
        : <FlatList data={talking} keyExtractor={c => c.connection.id} contentContainerStyle={{ paddingBottom: 20 }}
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => { setPulling(true); await load(); setPulling(false); }} colors={[C.primary]} tintColor={C.primary} />}
            keyboardShouldPersistTaps="handled" ListHeaderComponent={<>
              {chats.length > 5 && <Field label="Search chats" value={find} onChangeText={setFind} autoCorrect={false} style={{ marginHorizontal: 20, marginBottom: 12 }} />}
              {fresh.length > 0 && <View style={{ marginBottom: 10 }}>
                <T kind="label" style={s.head}>New connections</T>
                {fresh.map(c => (
                  <Pressable key={c.connection.id} onPress={() => open(c)} accessibilityRole="button" accessibilityLabel={`Say hello to ${c.user.name}. ${timeLeft(c.hoursLeft)}`} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.sunk }]}>
                    <View style={s.ring}><Avatar uri={c.user.photos?.[0]} name={c.user.name} size={50} /></View>
                    <View style={{ flex: 1, minWidth: 0 }}><T kind="strong" numberOfLines={1} style={{ fontSize: 16.5 }}>{c.user.name}</T><T numberOfLines={1} color={c.hoursLeft != null && c.hoursLeft <= 24 ? C.warn : C.sub} style={{ fontSize: 15 }}>{timeLeft(c.hoursLeft) || 'You’re connected'}</T></View>
                    <View style={s.hello}><T kind="small" color={C.primary} style={{ fontFamily: F.bold }}>Say hello</T></View>
                  </Pressable>))}
              </View>}
              {fresh.length > 0 && talking.length > 0 && <T kind="label" style={s.head}>Conversations</T>}</>}
            renderItem={({ item: c }) => {
              const unread = c.unread_count > 0, mine = c.lastMessage.from === user?.id;
              return (
                <Pressable onPress={() => open(c)} accessibilityRole="button" accessibilityLabel={`Chat with ${c.user.name}${unread ? `, ${c.unread_count} unread` : ''}`} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.sunk }]}>
                  <Avatar uri={c.user.photos?.[0]} name={c.user.name} size={56} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={s.rowTop}><T kind="strong" numberOfLines={1} style={{ flex: 1, fontSize: 16.5 }}>{c.user.name}</T>{c.is_priority && <IconBolt size={15} color={C.apricot} active />}<T kind="small" color={unread ? C.primary : C.dim}>{when(c.lastMessage.created_at)}</T></View>
                    <View style={s.rowTop}><T numberOfLines={1} color={unread ? C.text : C.sub} style={[{ flex: 1, fontSize: 15 }, unread && { fontFamily: F.semi }]}>{mine ? `You: ${c.lastMessage.text}` : c.lastMessage.text}</T>{unread && <View style={s.unread}><T kind="small" color="#fff" style={s.unreadText}>{c.unread_count > 9 ? '9+' : c.unread_count}</T></View>}</View>
                  </View>
                </Pressable>);
            }}
            ListEmptyComponent={q && !fresh.length ? <T color={C.sub} style={{ paddingHorizontal: 20, paddingTop: 12 }}>No chat matches your search.</T> : null} />}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', height: 54, paddingLeft: 20, paddingRight: 12 },
  head: { paddingHorizontal: 20, paddingTop: 4 }, ring: { padding: 2, borderRadius: 30, borderWidth: 2.5, borderColor: C.apricot, margin: -1.5 }, hello: { backgroundColor: C.primaryLight, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  row: { flexDirection: 'row', gap: 14, alignItems: 'center', paddingHorizontal: 20, paddingVertical: 11 }, rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  unread: { minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }, unreadText: { fontFamily: F.bold, fontSize: 12, lineHeight: 16 },
});
