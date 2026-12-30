import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { Avatar, Bar, Empty, Loading, T } from '../../ui';
import { C } from '../../utils/theme';
import { ago } from '../../utils/words';
import { isBlocked } from '../../utils/blocked';

// Messages from people this member isn't connected with yet. Tapping one opens their profile, where Connect is.
export default function PriorityScreen({ navigation }) {
  const [data, setData] = useState(null), [problem, setProblem] = useState('');
  const load = useCallback(async () => { try { setData((await api.get('/api/priority-messages')).data); setProblem(''); } catch (e) { setProblem(messageOf(e)); } }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <Bar title="Priority messages" onBack={navigation.goBack} />
      {!data ? (problem ? <Empty title="We couldn’t load these" text={problem} action="Try again" onPress={load} /> : <Loading />)
        : <FlatList data={(data.received ?? []).filter(m => !isBlocked(m.from))} keyExtractor={m => m.id} contentContainerStyle={{ flexGrow: 1, paddingBottom: 20 }}
            ListEmptyComponent={<Empty title="No priority messages yet" text="When someone writes to you before you’re connected, it shows here." />}
            ListFooterComponent={data.limit != null && <T kind="small" style={{ textAlign: 'center', padding: 18 }}>{`You can send ${data.remaining} more this month.`}</T>}
            renderItem={({ item: m }) => <Pressable onPress={() => navigation.navigate('Person', { id: m.from })} accessibilityRole="button" accessibilityLabel={`Message from ${m.sender?.name ?? 'a member'}, see profile`} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.sunk }]}>
              <Avatar uri={m.sender?.photos?.[0]} name={m.sender?.name} size={48} />
              <View style={{ flex: 1, minWidth: 0 }}><View style={{ flexDirection: 'row', gap: 8 }}><T kind="strong" numberOfLines={1} style={{ flex: 1 }}>{m.sender?.name ?? 'A member'}</T><T kind="small" color={C.dim}>{ago(m.created_at)}</T></View><T style={{ marginTop: 2 }}>{m.text}</T></View>
            </Pressable>} />}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({ row: { flexDirection: 'row', gap: 13, paddingHorizontal: 20, paddingVertical: 13 } });
