import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Avatar, Button, ErrorText, Field, say, Sheet, T } from '../../ui';
import { C } from '../../utils/theme';

const PRIVACY = [['public', 'Public', 'Anyone on BYN can find it, read it and join.'], ['private', 'Private', 'Hidden. Only people an admin invites can join and read.']];

// Starts a circle, or edits `group`.
export function CircleForm({ open, group, onClose, onDone, onNeedProfile }) {
  const [name, setName] = useState(''), [about, setAbout] = useState(''), [privacy, setPrivacy] = useState('public'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (open) { setName(group?.name ?? ''); setAbout(group?.description ?? ''); setPrivacy('public'); setError(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  async function save() {
    setBusy(true); setError('');
    const body = { name: name.trim(), description: about.trim() };
    try {
      if (group) { await api.patch(`/api/circle-groups/${group.id}`, body); onDone(group.id); say('Circle updated'); }
      else onDone((await api.post('/api/circle-groups', { ...body, privacy })).data.id);
    } catch (e) { if (e.response?.data?.code === 'PROFILE_INCOMPLETE') onNeedProfile?.(); else setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title={group ? 'Edit circle' : 'Create a circle'} footer={<View>{!!error && <ErrorText>{error}</ErrorText>}<Button label={group ? 'Save' : 'Create circle'} busy={busy} disabled={!name.trim()} onPress={save} style={{ marginTop: 12 }} /></View>}>
      <Field label="Name" value={name} onChangeText={setName} maxLength={60} placeholder="e.g. Bangalore founders" />
      <Field label="What it’s for" note="Optional" value={about} onChangeText={setAbout} maxLength={300} multiline placeholder="Who should join, and what should they post?" />
      {!group && <><T kind="label">Who can join</T>
        <View style={{ gap: 10 }}>{PRIVACY.map(([k, label, sub]) => <Pressable key={k} onPress={() => setPrivacy(k)} accessibilityRole="radio" accessibilityState={{ checked: privacy === k }} accessibilityLabel={`${label}. ${sub}`} style={[s.choice, privacy === k && { borderColor: C.primary, backgroundColor: C.primaryLight }]}><T kind="strong">{label}</T><T kind="small">{sub}</T></Pressable>)}</View>
        <T kind="small" style={{ marginTop: 8 }}>You can’t change this later.</T></>}
    </Sheet>
  );
}

export function InviteSheet({ open, group, onClose }) {
  const [people, setPeople] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(null);
  const load = useCallback(() => { setPeople(null); setError(''); api.get(`/api/circle-groups/${group.id}/invitable`).then(r => setPeople(r.data.people), e => setError(messageOf(e))); }, [group.id]);
  useEffect(() => { if (open) load(); }, [open, load]);
  async function invite(p) {
    setBusy(p.id); setError('');
    try { await api.post(`/api/circle-groups/${group.id}/invite`, { userId: p.id }); setPeople(old => old.map(x => (x.id === p.id ? { ...x, invited: true } : x))); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(null); }
  }
  return (
    <Sheet open={open} onClose={onClose} title={`Invite to ${group.name}`}>
      {!!error && <ErrorText style={{ marginBottom: 10 }}>{error}</ErrorText>}
      {!people ? (error ? <Button kind="line" label="Try again" onPress={load} /> : <ActivityIndicator color={C.primary} />)
        : !people.length ? <T>You can invite people you’re connected with. None of your connections are left to invite right now.</T>
        : people.map(p => <View key={p.id} style={s.row}><Avatar uri={p.photo} name={p.name} size={42} /><View style={{ flex: 1, minWidth: 0 }}><T kind="strong" numberOfLines={1}>{p.name}</T>{!!p.headline && <T kind="small" numberOfLines={1}>{p.headline}</T>}</View><Button label={p.invited ? 'Invited' : 'Invite'} kind="line" disabled={p.invited} busy={busy === p.id} onPress={() => invite(p)} style={s.small} /></View>)}
    </Sheet>
  );
}

export function MembersSheet({ open, group, onClose, onLeft, onChanged }) {
  const { user } = useAuth(), navigation = useNavigation();
  const [members, setMembers] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(null), [managing, setManaging] = useState(null), [leaving, setLeaving] = useState(false);
  const admin = group.my_role === 'admin', creator = user?.id === group.creator_id;
  const load = useCallback(async () => { setError(''); try { setMembers((await api.get(`/api/circle-groups/${group.id}/members`)).data.members.filter(m => m.user)); } catch (e) { setError(messageOf(e)); } }, [group.id]);
  useEffect(() => { if (open) { setManaging(null); setLeaving(false); load(); } }, [open, load]);
  async function act(m, action) {
    setBusy(action); setError('');
    try { await api.post(`/api/circle-groups/${group.id}/members/${m.user_id}/${action}`, {}); setManaging(null); await load(); if (action === 'remove') onChanged(); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(null); }
  }
  async function leave() {
    setBusy('leave'); setError('');
    try { await (creator ? api.delete(`/api/circle-groups/${group.id}`) : api.post(`/api/circle-groups/${group.id}/leave`, {})); onLeft(); say(creator ? 'Circle deleted' : 'You left the circle'); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(null); }
  }
  const warning = creator ? `Delete ${group.name} and every post in it? This cannot be undone.` : group.member_count === 1 ? 'You’re the last member, so leaving deletes this circle and its posts.' : `Leave ${group.name}?`;
  return (
    <Sheet open={open} onClose={onClose} title="Members" footer={<View style={{ paddingTop: 12 }}>{!!error && <ErrorText style={{ marginBottom: 8 }}>{error}</ErrorText>}
      {leaving ? <><T style={{ marginBottom: 10 }}>{warning}</T><View style={{ flexDirection: 'row', gap: 10 }}><Button kind="line" label="Cancel" onPress={() => setLeaving(false)} style={{ flex: 1 }} /><Button kind="danger" label={creator ? 'Delete circle' : 'Leave'} busy={busy === 'leave'} onPress={leave} style={{ flex: 1 }} /></View></> : <Button kind="danger" label={creator ? 'Delete circle' : 'Leave circle'} onPress={() => setLeaving(true)} />}</View>}>
      {!members ? (error ? <Button kind="line" label="Try again" onPress={load} /> : <ActivityIndicator color={C.primary} />) : members.map(m => {
        const me = m.user_id === user?.id, boss = m.user_id === group.creator_id, can = admin && !me && !boss;
        return (
          <View key={m.user_id}>
            <View style={s.row}>
              <Pressable disabled={me} onPress={() => { onClose(); navigation.navigate('Person', { id: m.user_id }); }} accessibilityRole="button" accessibilityLabel={`${m.user.name}, see profile`} style={s.who}><Avatar uri={m.user.photos?.[0]} name={m.user.name} size={42} /><View style={{ flex: 1, minWidth: 0 }}><T kind="strong" numberOfLines={1}>{me ? `${m.user.name} (you)` : m.user.name}</T><T kind="small" numberOfLines={1}>{boss ? 'Creator' : m.role === 'admin' ? 'Admin' : m.user.headline || 'Member'}</T></View></Pressable>
              {can && <Button kind="line" label="Manage" onPress={() => setManaging(managing === m.user_id ? null : m.user_id)} style={s.small} />}
            </View>
            {managing === m.user_id && <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 12 }}><Button kind="line" label={m.role === 'admin' ? 'Remove as admin' : 'Make admin'} busy={busy === 'promote' || busy === 'demote'} onPress={() => act(m, m.role === 'admin' ? 'demote' : 'promote')} style={[s.small, { flex: 1.3 }]} /><Button kind="danger" label="Remove" busy={busy === 'remove'} onPress={() => act(m, 'remove')} style={[s.small, { flex: 1 }]} /></View>}
          </View>);
      })}
    </Sheet>
  );
}
const s = StyleSheet.create({
  choice: { borderWidth: 1.5, borderColor: C.border, borderRadius: 16, padding: 14, gap: 2 }, row: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 9 },
  who: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11 }, small: { minHeight: 42, paddingHorizontal: 15 },
});
