import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Chip, Chips, ErrorText, Field, Sheet, T } from '../../ui';
import { canConnect, FILTER_GOALS, firstName, INTERESTS } from '../../utils/words';

export const NO_FILTERS = { sort: 'match', goals: [], where: 'nearby', radius: null };
export const filterCount = f => f.goals.length + (f.sort !== 'match') + (f.where !== 'nearby' || f.radius ? 1 : 0);

export function FilterSheet({ open, value, premium, onClose, onApply }) {
  const [f, setF] = useState(value);
  useEffect(() => { if (open) setF(value); }, [open]); // start from what's applied each time it opens
  const set = part => setF(x => ({ ...x, ...part }));
  return (
    <Sheet open={open} onClose={onClose} title="Filters"
      footer={<View style={{ flexDirection: 'row', gap: 10, paddingTop: 14 }}><Button label="Clear" kind="line" onPress={() => setF(NO_FILTERS)} style={{ flex: 1 }} /><Button label="Show people" onPress={() => onApply(f)} style={{ flex: 2 }} /></View>}>
      <T kind="label">Here for</T><T kind="small" style={{ marginBottom: 10 }}>Up to 3.</T>
      <Chips>{FILTER_GOALS.map(g => <Chip key={g} label={g} on={f.goals.includes(g)} disabled={!f.goals.includes(g) && f.goals.length >= 3} onPress={() => set({ goals: f.goals.includes(g) ? f.goals.filter(x => x !== g) : [...f.goals, g] })} />)}</Chips>
      <T kind="label" style={{ marginTop: 24, marginBottom: 10 }}>Where</T>
      <Chips>
        <Chip label="Within 200 km" on={f.where === 'nearby' && !f.radius} onPress={() => set({ where: 'nearby', radius: null })} />
        {premium && [25, 50, 100].map(km => <Chip key={km} label={`Within ${km} km`} on={f.where === 'nearby' && f.radius === km} onPress={() => set({ where: 'nearby', radius: km })} />)}
        <Chip label="Anywhere" on={f.where === 'worldwide'} onPress={() => set({ where: 'worldwide', radius: null })} />
        <Chip label="Open to remote" on={f.where === 'remote'} onPress={() => set({ where: 'remote', radius: null })} />
      </Chips>
      <T kind="label" style={{ marginTop: 24, marginBottom: 10 }}>Show first</T>
      <Chips><Chip label="Best match" on={f.sort === 'match'} onPress={() => set({ sort: 'match' })} /><Chip label="Newest members" on={f.sort === 'recent'} onPress={() => set({ sort: 'recent' })} /></Chips>
      <View style={{ height: 8 }} />
    </Sheet>
  );
}

// What's still missing before connecting works, asked where they pressed Connect. The server decides; this only helps.
export function FinishSheet({ person, onClose, onReady }) {
  const { user, setUser } = useAuth();
  const [city, setCity] = useState(''), [picked, setPicked] = useState([]), [bio, setBio] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (person) { setCity(''); setPicked([]); setBio(''); setError(''); } }, [person]);
  const had = user?.interests ?? [], after = { ...user, location: user?.location || city.trim(), interests: [...had, ...picked], bio: user?.bio || bio.trim() };
  async function save() {
    setBusy(true); setError('');
    try {
      const { data } = await api.put('/api/me', { ...(picked.length && { interests: after.interests }), ...(!user.location && city.trim() && { location: city.trim() }), ...(!user.bio && bio.trim().length >= 10 && { bio: bio.trim() }) });
      setUser({ ...user, ...data });
      if (data.is_profile_complete) onReady(person); else setError('Almost there. Fill in one more thing above.');
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={!!person} onClose={onClose} title={person?.before ?? `Before you connect with ${firstName(person?.name)}`}
      footer={<View style={{ paddingTop: 14 }}>{!!error && <ErrorText style={{ marginBottom: 8 }}>{error}</ErrorText>}<Button label={person?.before ? 'Save and continue' : 'Save and connect'} onPress={save} busy={busy} disabled={!canConnect(after)} /></View>}>
      <T style={{ marginBottom: 20 }}>{`So people know who’s asking. You won’t lose your place.${user?.photos?.length ? '' : ' Add a photo from your profile too.'}`}</T>
      {!user?.location && <Field label="Your city" value={city} onChangeText={setCity} maxLength={100} placeholder="e.g. Bengaluru" autoCapitalize="words" />}
      {(user?.bio?.length ?? 0) < 10 && <Field label="Short bio" value={bio} onChangeText={setBio} maxLength={180} placeholder="e.g. 8 years in restaurant tech" />}
      {had.length < 3 && <><T kind="label">Interests</T><T kind="small" style={{ marginBottom: 10 }}>{`Pick ${Math.max(0, 3 - had.length - picked.length) || 'as many as you like'}${had.length + picked.length < 3 ? ' more' : ''}.`}</T>
        <Chips>{INTERESTS.filter(i => !had.includes(i)).map(i => <Chip key={i} label={i} on={picked.includes(i)} onPress={() => setPicked(x => (x.includes(i) ? x.filter(y => y !== i) : [...x, i]))} />)}</Chips></>}
    </Sheet>
  );
}
