import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Chip, Chips, ErrorText, Field, Sheet, T } from '../../ui';
import { IconCamera } from '../../ui/icons';
import { pickPhoto, uploadPhoto } from '../../utils/photo';
import { C } from '../../utils/theme';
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
// The questions are settled when the page opens, so nothing disappears while it saves or slides away.
export function FinishSheet({ person, onClose, onReady }) {
  const { user, setUser } = useAuth();
  const [ask, setAsk] = useState({}), [city, setCity] = useState(''), [goal, setGoal] = useState(''), [picked, setPicked] = useState([]), [bio, setBio] = useState('');
  const [preview, setPreview] = useState(null), [uploading, setUploading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const shown = useRef(person); if (person) shown.current = person;
  const p = person ?? shown.current;
  useEffect(() => {
    if (!person) return;
    setAsk({ photo: !user?.photos?.length, city: !user?.location, goal: !user?.intent, bio: (user?.bio?.length ?? 0) < 10, had: user?.interests ?? [] });
    setCity(''); setGoal(''); setPicked([]); setBio(''); setPreview(null); setError('');
  }, [person]); // eslint-disable-line react-hooks/exhaustive-deps
  const had = ask.had ?? [], few = had.length + picked.length < 3, hasPhoto = !!user?.photos?.length;
  const after = { ...user, location: user?.location || city.trim(), intent: user?.intent || goal, interests: [...had, ...picked], bio: (user?.bio?.length ?? 0) >= 10 ? user.bio : bio.trim() };

  async function addPhoto() {
    setError('');
    let asset;
    try { asset = await pickPhoto(); } catch { setError('We couldn’t open your photos. Please try again.'); return; }
    if (!asset) return;
    setPreview(asset.uri); setUploading(true);
    try { const r = await uploadPhoto(asset, user.photos?.[0]); setUser({ ...user, photos: r.photos }); }
    catch (e) { setPreview(null); setError(messageOf(e, 'That photo didn’t upload. Try another one.')); }
    finally { setUploading(false); }
  }
  async function save() {
    if (!canConnect(after)) {
      const left = [!hasPhoto && 'a photo', !after.location && 'your city', !after.intent && 'what you’re here for', after.bio.length < 10 && 'a short bio', few && `${3 - had.length - picked.length} more ${had.length + picked.length === 2 ? 'interest' : 'interests'}`].filter(Boolean);
      setError(`Please add ${left.length > 1 ? `${left.slice(0, -1).join(', ')} and ${left[left.length - 1]}` : left[0]}.`); return;
    }
    setBusy(true); setError('');
    try {
      const { data } = await api.put('/api/me', { ...(picked.length && { interests: after.interests }), ...(ask.city && city.trim() && { location: city.trim() }), ...(ask.goal && goal && { intent: goal }), ...(ask.bio && bio.trim().length >= 10 && { bio: bio.trim() }) });
      setUser({ ...user, ...data });
      if (data.is_profile_complete) onReady(p); else setError('Almost there. Please fill in the rest above.');
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  const photo = preview ?? user?.photos?.[0];
  return (
    <Sheet open={!!person} onClose={onClose} title={p?.before ?? `Before you connect with ${firstName(p?.name)}`}
      footer={<View style={{ paddingTop: 14 }}>{!!error && <ErrorText style={{ marginBottom: 8 }}>{error}</ErrorText>}<Button label={uploading ? 'Adding your photo' : p?.before ? 'Save and continue' : 'Save and connect'} onPress={save} busy={busy} disabled={uploading} /></View>}>
      <T style={{ marginBottom: 20 }}>{p?.before ? 'A few details so people know who you are. You only do this once.' : `A few details so ${firstName(p?.name)} knows who’s asking. You only do this once.`}</T>
      {ask.photo && (
        <Pressable onPress={addPhoto} disabled={uploading} accessibilityRole="button" accessibilityLabel={photo ? 'Change your photo' : 'Add a photo'} style={s.photo}>
          <View style={s.face}>{photo ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} /> : <IconCamera size={24} color={C.primary} />}</View>
          <View style={{ flex: 1 }}><T kind="strong">{photo ? 'Change your photo' : 'Add a photo of you'}</T><T kind="small">{uploading ? 'Adding it now' : photo ? 'Looking good' : 'A clear one of your face works best.'}</T></View>
        </Pressable>)}
      {ask.city && <Field label="Your city" value={city} onChangeText={v => { setCity(v); setError(''); }} maxLength={100} placeholder="e.g. Bengaluru" autoCapitalize="words" />}
      {ask.goal && <View style={{ marginBottom: 20 }}><T kind="label" style={{ marginBottom: 10 }}>What are you here for?</T><Chips>{FILTER_GOALS.map(g => <Chip key={g} label={g} on={goal === g} onPress={() => { setGoal(g); setError(''); }} />)}</Chips></View>}
      {ask.bio && <Field label="Short bio" value={bio} onChangeText={v => { setBio(v); setError(''); }} maxLength={180} placeholder="e.g. 8 years in restaurant tech" />}
      {had.length < 3 && <><T kind="label">Interests</T><T kind="small" style={{ marginBottom: 10 }}>{few ? `Pick ${3 - had.length - picked.length} more.` : 'Pick as many as you like.'}</T>
        <Chips>{INTERESTS.filter(i => !had.includes(i)).map(i => <Chip key={i} label={i} on={picked.includes(i)} onPress={() => { setError(''); setPicked(x => (x.includes(i) ? x.filter(y => y !== i) : [...x, i])); }} />)}</Chips></>}
    </Sheet>
  );
}
const s = StyleSheet.create({
  photo: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.wash, borderRadius: 18, padding: 14, marginBottom: 20 },
  face: { width: 64, height: 64, borderRadius: 32, overflow: 'hidden', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
});
