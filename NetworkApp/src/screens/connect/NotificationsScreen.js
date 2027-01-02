import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { Avatar, Bar, Button, Empty, Loading, T, say } from '../../ui';
import { useAuth } from '../../context/AuthContext';
import { C, F } from '../../utils/theme';
import { ago } from '../../utils/words';
import { isBlocked } from '../../utils/blocked';

const SAYS = { circle_like: 'liked your post', circle_collaborate: 'is interested in your post', circle_invite: 'invited you to a circle' };

// Opening the page marks everything as read; what was new stays marked until they leave.
export default function NotificationsScreen({ navigation }) {
  const [list, setList] = useState(null), [problem, setProblem] = useState(''), [answering, setAnswering] = useState(false);
  const { user, setUser } = useAuth();
  // The weekly company news reminder: keep the news, update it in Edit profile, or take it off.
  async function answerNews(action) {
    if (action === 'update') { navigation.navigate('EditProfile'); return; }
    setAnswering(true);
    try {
      const { data } = await api.post('/api/notifications/news-reminder', { action });
      if (data.user) setUser({ ...user, ...data.user });
      setList(l => (l ?? []).filter(n => n.type !== 'news_reminder'));
      say(action === 'remove' ? 'Company news removed' : 'Kept as it is');
    } catch (e) { say(messageOf(e)); } finally { setAnswering(false); }
  }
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
            ListEmptyComponent={<Empty title="You’re all caught up" text="When someone likes your post, is interested in it or invites you to a circle, you’ll see it here. So will your weekly company news reminder." action="Go to Circles" onPress={() => navigation.navigate('Tabs', { screen: 'Circles' })} />}
            renderItem={({ item: n }) => n.type === 'news_reminder' ? (
              <View style={[s.row, { alignItems: 'flex-start' }, !n.read && { backgroundColor: C.wash }]}>
                <Avatar uri={null} name={user?.company_name || 'News'} size={48} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T style={{ fontFamily: F.semi }}>{n.ref_text ? `Is your ${user?.company_name || 'company'} news still relevant?` : `Any news at ${user?.company_name || 'your company'} this week?`}</T>
                  <T kind="small">{n.ref_text ? `“${n.ref_text}” is what people you connect with see.` : 'People you connect with see it for seven days.'}</T>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                    {n.ref_text ? <>
                      <Button label="Still relevant" onPress={() => answerNews('keep')} disabled={answering} style={s.small} />
                      <Button kind="line" label="Update" onPress={() => answerNews('update')} disabled={answering} style={s.small} />
                      <Button kind="quiet" label="Remove" onPress={() => answerNews('remove')} disabled={answering} style={s.small} />
                    </> : <>
                      <Button label="Add news" onPress={() => answerNews('update')} disabled={answering} style={s.small} />
                      <Button kind="quiet" label="Not now" onPress={() => answerNews('keep')} disabled={answering} style={s.small} />
                    </>}
                  </View>
                </View>
                <T kind="small" color={C.dim}>{ago(n.created_at)}</T>
              </View>
            ) : (
              <Pressable onPress={() => open(n)} accessibilityRole="button" style={({ pressed }) => [s.row, !n.read && { backgroundColor: C.wash }, pressed && { opacity: 0.7 }]}>
                <Avatar uri={n.actor_photo} name={n.actor_name} size={48} />
                <View style={{ flex: 1, minWidth: 0 }}><T><T style={{ fontFamily: F.semi }}>{n.actor_name ?? 'Someone'}</T>{` ${SAYS[n.type] ?? 'has an update for you'}`}</T>{!!n.ref_text && <T kind="small" numberOfLines={2}>{n.ref_text}</T>}</View>
                <T kind="small" color={C.dim}>{ago(n.created_at)}</T>
              </Pressable>)} />}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({ row: { flexDirection: 'row', gap: 13, alignItems: 'center', paddingHorizontal: 20, paddingVertical: 13 }, small: { minHeight: 40, paddingHorizontal: 14 } });
