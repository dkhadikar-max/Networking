import React, { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { Bar, Button, Empty, Field, Loading, say, T } from '../../ui';
import { C } from '../../utils/theme';
import { FinishSheet } from '../discover/sheets';
import { CircleTile, FeedList } from './CirclesScreen';
import { CircleForm, InviteSheet, MembersSheet } from './groupSheets';
import ComposeSheet from './ComposeSheet';
import { useFeed } from './useFeed';

const people = n => `${n} ${n === 1 ? 'member' : 'members'}`;
const needsProfile = e => e.response?.data?.code === 'PROFILE_INCOMPLETE';

export function FindCirclesScreen({ navigation }) {
  const [lists, setLists] = useState(null), [problem, setProblem] = useState(''), [find, setFind] = useState(''), [sheet, setSheet] = useState(null), [busy, setBusy] = useState(null), [pulling, setPulling] = useState(false);
  const load = useCallback(async () => {
    try {
      const [m, all] = await Promise.all([api.get('/api/circle-groups?mine=true'), api.get('/api/circle-groups')]), invites = m.data.invites ?? [];
      setLists([['Invitations', invites], ['Your circles', m.data.groups], ['Open to join', all.data.groups.filter(g => !g.my_role && !invites.some(i => i.id === g.id))]]);
      setProblem('');
    } catch (e) { setProblem(messageOf(e)); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  async function act(g, what) {
    setBusy(g.id);
    try {
      if (what === 'join') { await api.post(`/api/circle-groups/${g.id}/join`, {}); navigation.navigate('Circle', { id: g.id, name: g.name }); }
      else { await api.post(`/api/circle-groups/${g.id}/decline`, {}); await load(); }
    } catch (e) { if (needsProfile(e)) setSheet({ finish: g }); else say(messageOf(e)); }
    finally { setBusy(null); }
  }
  const q = find.trim().toLowerCase(), shown = (lists ?? []).map(([title, list]) => [title, list.filter(g => `${g.name} ${g.description ?? ''}`.toLowerCase().includes(q))]).filter(l => l[1].length), total = (lists ?? []).reduce((n, l) => n + l[1].length, 0);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <Bar title="Find circles" onBack={navigation.goBack}><Button label="Create" onPress={() => setSheet('create')} style={{ minHeight: 40, paddingHorizontal: 18, marginRight: 12 }} /></Bar>
      {!lists ? (problem ? <Empty title="We couldn’t load circles" text={problem} action="Try again" onPress={load} /> : <Loading />)
        : !total ? <Empty title="No circles yet" text="Start one around a topic you care about, then invite your connections." action="Create a circle" onPress={() => setSheet('create')} /> : (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }} refreshControl={<RefreshControl refreshing={pulling} colors={[C.primary]} onRefresh={async () => { setPulling(true); await load(); setPulling(false); }} />}>
            {total > 5 && <Field label="Search circles" value={find} onChangeText={setFind} autoCorrect={false} style={{ marginBottom: 4, marginTop: 8 }} />}
            {!shown.length && <T color={C.sub} style={{ marginTop: 20 }}>No circle matches your search.</T>}
            {shown.map(([title, list]) => (
              <View key={title} style={{ marginTop: 20 }}><T kind="label">{title}</T>
                {list.map(g => (
                  <View key={g.id} style={s.row}>
                    <Pressable onPress={() => navigation.navigate('Circle', { id: g.id, name: g.name })} accessibilityRole="button" accessibilityLabel={`${g.name}, open circle`} style={s.rowMain}>
                      <CircleTile name={g.name} size={46} />
                      <View style={{ flex: 1, minWidth: 0 }}><T kind="strong" numberOfLines={1}>{g.name}</T>{!!g.description && <T kind="small" color={C.text} numberOfLines={2}>{g.description}</T>}
                        <T kind="small">{[g.privacy === 'private' && 'Private', people(g.member_count), g.posts_this_week && `${g.posts_this_week} ${g.posts_this_week === 1 ? 'post' : 'posts'} this week`].filter(Boolean).join(', ')}</T></View>
                    </Pressable>
                    {title !== 'Your circles' && <View style={{ gap: 6 }}><Button label="Join" kind={title === 'Invitations' ? 'solid' : 'line'} busy={busy === g.id} onPress={() => act(g, 'join')} style={s.small} />{title === 'Invitations' && <Button label="Decline" kind="quiet" disabled={busy === g.id} onPress={() => act(g, 'decline')} style={{ minHeight: 40, paddingHorizontal: 8 }} />}</View>}
                  </View>))}
              </View>))}
          </ScrollView>)}
      <CircleForm open={sheet === 'create'} onClose={() => setSheet(null)} onDone={id => { setSheet(null); navigation.navigate('Circle', { id, invite: true }); }} onNeedProfile={() => setSheet({ finish: null })} />
      <FinishSheet person={sheet?.finish !== undefined ? { before: sheet.finish ? 'Before you join' : 'Before you create a circle' } : null} onClose={() => setSheet(null)} onReady={() => { const g = sheet.finish; setSheet(g ? null : 'create'); if (g) act(g, 'join'); }} />
    </SafeAreaView>
  );
}

export function CircleScreen({ navigation, route }) {
  const { id, name, invite } = route.params;
  const [group, setGroup] = useState(null), [problem, setProblem] = useState(''), [sheet, setSheet] = useState(invite ? 'invite' : null), [busy, setBusy] = useState(false);
  const member = !!group?.my_role, admin = group?.my_role === 'admin', canRead = !!group && (member || group.privacy === 'public'), canInvite = admin || (member && group.privacy === 'public');
  const feed = useFeed(canRead ? `group_id=${id}` : null);
  const load = useCallback(async () => { try { setGroup((await api.get(`/api/circle-groups/${id}`)).data); setProblem(''); } catch (e) { setGroup(null); setProblem(messageOf(e)); } }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  async function act(what) {
    setBusy(true);
    try { await api.post(`/api/circle-groups/${id}/${what}`, {}); if (what === 'join') await load(); else navigation.goBack(); }
    catch (e) { if (needsProfile(e)) setSheet('finish'); else say(messageOf(e)); }
    finally { setBusy(false); }
  }
  const close = () => setSheet(null);
  const about = group && (
    <View style={s.about}>
      <View style={{ flexDirection: 'row', gap: 13, alignItems: 'center' }}><CircleTile name={group.name} size={56} /><View style={{ flex: 1 }}><T kind="strong">{group.privacy === 'private' ? 'Private circle' : 'Public circle'}</T><T kind="small">{people(group.member_count)}</T></View></View>
      {!!group.description && <T style={{ marginTop: 12 }}>{group.description}</T>}
      {!member && group.invited && <T style={{ marginTop: 12 }}>{`You’ve been invited to this circle.${group.privacy === 'private' ? ' Join to read its posts.' : ''}`}</T>}
      <View style={{ flexDirection: 'row', gap: 9, marginTop: 14 }}>
        {member ? <>{canInvite && <Button kind="line" label="Invite" onPress={() => setSheet('invite')} style={s.action} />}<Button kind="line" label="Members" onPress={() => setSheet('members')} style={s.action} />{admin && <Button kind="line" label="Edit" onPress={() => setSheet('edit')} style={s.action} />}</>
          : <>{group.invited && <Button kind="line" label="Decline" disabled={busy} onPress={() => act('decline')} style={s.action} />}<Button label="Join circle" busy={busy} onPress={() => act('join')} style={s.action} /></>}
      </View>
    </View>);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <Bar title={group?.name ?? name ?? 'Circle'} onBack={navigation.goBack}>{member && <Button label="Post" onPress={() => setSheet('write')} style={{ minHeight: 40, paddingHorizontal: 18, marginRight: 12 }} />}</Bar>
      {!group ? (problem ? <Empty title="We couldn’t open this circle" text={problem} action="Try again" onPress={load} /> : <Loading />)
        : !canRead ? <ScrollView>{about}</ScrollView>
        : <FeedList feed={feed} header={about} showGroup={false} empty={<Empty title="No posts yet" text={member ? 'Start with an introduction: what you do and what you need.' : 'Join to write the first one.'} action={member && 'Write a post'} onPress={() => setSheet('write')} />} />}
      {group && <>
        <ComposeSheet open={sheet === 'write'} group={group} onClose={close} onPosted={() => feed.reload()} onNeedProfile={() => setSheet('finish')} />
        {canInvite && <InviteSheet open={sheet === 'invite'} group={group} onClose={close} />}
        <CircleForm open={sheet === 'edit'} group={group} onClose={close} onDone={() => { close(); load(); }} />
        <MembersSheet open={sheet === 'members'} group={group} onClose={close} onChanged={load} onLeft={() => { close(); navigation.goBack(); }} />
      </>}
      <FinishSheet person={sheet === 'finish' ? { before: 'Before you take part' } : null} onClose={close} onReady={() => { close(); if (!member) act('join'); else setSheet('write'); }} />
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 }, rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', gap: 13, alignItems: 'center' },
  small: { minHeight: 42, paddingHorizontal: 17 }, action: { flex: 1, minHeight: 46, paddingHorizontal: 8 }, about: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 18, borderBottomWidth: 8, borderBottomColor: C.sunk },
});
