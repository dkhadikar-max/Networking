import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { Avatar, Bar, Empty, Loading, T } from '../../ui';
import { C, F } from '../../utils/theme';
import { ago } from '../../utils/words';
import { isBlocked } from '../../utils/blocked';

const SAYS = { circle_like: 'liked your post', circle_collaborate: 'is interested in your post', circle_invite: 'invited you to a circle' };

// Opening the page marks everything as read; what was new stays marked until they leave.
export default function NotificationsScreen({ navigation }) {
  const [list, setList] = useState(null), [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/notifications'), all = (data.notifications ?? []).filter(n => !isBlocked(n.actor_id));
      setList(all); setProblem('');
      if (all.some(n => !n.read)) api.patch('/api/notifications/read', {}).catch(() => {});
    } catch (e) { setProblem(messageOf(e)); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  // Interest is about the person, a like is about the post, an invitation is about the circle.
  function open(n) {
    if (n.type === 'circle_invite') navigation.navigate(n.ref_id ? 'Circle' : 'FindCircles', { id: n.ref_id });
    else if (n.type === 'circle_collaborate' && n.actor_id) navigation.navigate('Person', { id: n.actor_id });
    else navigation.navigate('Tabs', { screen: 'Circles', params: { post: n.ref_id ?? undefined } });
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <Bar title="Notifications" onBack={navigation.goBack} />
      {!list ? (problem ? <Empty title="We couldn’t load these" text={problem} action="Try again" onPress={load} /> : <Loading />)
        : <FlatList data={list} keyExtractor={n => n.id} contentContainerStyle={{ flexGrow: 1 }}
            ListEmptyComponent={<Empty title="You’re all caught up" text="When someone likes your post, is interested in it or invites you to a circle, you’ll see it here." action="Go to Circles" onPress={() => navigation.navigate('Tabs', { screen: 'Circles' })} />}
            renderItem={({ item: n }) => (
              <Pressable onPress={() => open(n)} accessibilityRole="button" style={({ pressed }) => [s.row, !n.read && { backgroundColor: C.wash }, pressed && { opacity: 0.7 }]}>
                <Avatar uri={n.actor_photo} name={n.actor_name} size={48} />
                <View style={{ flex: 1, minWidth: 0 }}><T><T style={{ fontFamily: F.semi }}>{n.actor_name ?? 'Someone'}</T>{` ${SAYS[n.type] ?? 'has an update for you'}`}</T>{!!n.ref_text && <T kind="small" numberOfLines={2}>{n.ref_text}</T>}</View>
                <T kind="small" color={C.dim}>{ago(n.created_at)}</T>
              </Pressable>)} />}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({ row: { flexDirection: 'row', gap: 13, alignItems: 'center', paddingHorizontal: 20, paddingVertical: 13 } });
