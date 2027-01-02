import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { pickPhoto, uploadPhoto } from '../../utils/photo';
import { useAuth } from '../../context/AuthContext';
import { Button, Chip, Chips, ErrorText, Field, FormScreen, say, Sheet, T, Tick } from '../../ui';
import { IconClose, IconPlus } from '../../ui/icons';
import { C } from '../../utils/theme';
import { FILTER_GOALS, HELP_MODES, INTERESTS, intentWords } from '../../utils/words';
import { NewsDate, withScheme } from '../../whynow/WhyNow';

const MAX_PHOTOS = 6, TEXT = ['name', 'headline', 'bio', 'location', 'profession', 'working_on', 'currently_exploring', 'linkedin', 'website', 'instagram', 'company_name'];
const WHY = ['right_now', 'company_website', 'careers_url'];
// What the server stores for each of these choices (server.js, canonicalProfileIntent).
const SLUG = { Hiring: 'build-relationships', Freelance: 'build-relationships', 'Co-founder': 'collaborate', Mentorship: 'learn-mentorship', Investing: 'explore-network', Networking: 'explore-network' };

function Photos() {
  const { user, setUser } = useAuth(), photos = user?.photos ?? [];
  const [busy, setBusy] = useState(null), [chosen, setChosen] = useState(null), [error, setError] = useState('');
  const keep = list => setUser({ ...user, photos: list });
  async function run(what, action) { setChosen(null); setBusy(what); setError(''); try { await action(); } catch (e) { setError(messageOf(e)); } finally { setBusy(null); } }
  async function add(replace) {
    let asset; try { asset = await pickPhoto(); } catch { setError('We couldn’t open your photos. Please try again.'); return; }
    if (asset) run(replace ?? 'new', async () => keep((await uploadPhoto(asset, replace)).photos));
  }
  return (
    <View style={{ marginBottom: 26 }}>
      <T kind="label">Photos</T><T kind="small" style={{ marginBottom: 10 }}>{`${photos.length} of ${MAX_PHOTOS}. The first one is your main photo.`}</T>
      <View style={s.grid}>
        {photos.map((url, i) => <Pressable key={url} onPress={() => setChosen(url)} disabled={!!busy} accessibilityRole="button" accessibilityLabel={i ? `Photo ${i + 1}, change` : 'Main photo, change'} style={s.photo}><Image source={{ uri: url }} style={StyleSheet.absoluteFill} resizeMode="cover" />{i === 0 && <View style={s.main}><T kind="small" color="#fff">Main</T></View>}{busy === url && <View style={s.cover}><ActivityIndicator color="#fff" /></View>}</Pressable>)}
        {photos.length < MAX_PHOTOS && <Pressable onPress={() => add()} disabled={!!busy} accessibilityRole="button" accessibilityLabel="Add a photo" style={[s.photo, s.add]}>{busy === 'new' ? <ActivityIndicator color={C.primary} /> : <><IconPlus color={C.primary} /><T kind="small">Add</T></>}</Pressable>}
      </View>
      {!!error && <ErrorText>{error}</ErrorText>}
      <Sheet open={!!chosen} onClose={() => setChosen(null)} title="This photo"><View style={{ gap: 10 }}>
        {photos.indexOf(chosen) > 0 && <Button kind="line" label="Make it the main photo" onPress={() => { const order = [chosen, ...photos.filter(p => p !== chosen)]; run(chosen, async () => { await api.put('/api/me/photos', { photos: order }); keep(order); }); }} />}
        <Button kind="line" label="Replace it" onPress={() => { const url = chosen; setChosen(null); setTimeout(() => add(url), 350); }} />
        {photos.length > 1 ? <Button kind="danger" label="Remove it" onPress={() => run(chosen, async () => keep((await api.delete('/api/me/photos', { data: { url: chosen } })).data.photos))} /> : <T kind="small">You need at least one photo, so this one can be replaced but not removed.</T>}
      </View></Sheet>
    </View>
  );
}

// A list of short words the member can add to: skills, and interests that aren't among ours.
function Words({ label, items, onChange, placeholder }) {
  const [text, setText] = useState('');
  const add = () => { const v = text.trim(); if (v && !items.some(i => i.toLowerCase() === v.toLowerCase())) onChange([...items, v]); setText(''); };
  return (
    <View style={{ marginBottom: 22 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 9 }}><Field label={label} value={text} onChangeText={setText} maxLength={40} placeholder={placeholder} onSubmitEditing={add} submitBehavior="submit" returnKeyType="done" style={{ flex: 1, marginBottom: 0 }} /><Button kind="line" label="Add" onPress={add} disabled={!text.trim()} style={{ paddingHorizontal: 18 }} /></View>
      {items.length > 0 && <View style={s.words}>{items.map(i => <Pressable key={i} onPress={() => onChange(items.filter(x => x !== i))} accessibilityRole="button" accessibilityLabel={`Remove ${i}`} style={s.word}><T kind="small" color={C.primaryDark}>{i}</T><IconClose size={13} color={C.primaryDark} /></Pressable>)}</View>}
    </View>
  );
}

export default function EditProfileScreen({ navigation }) {
  const { user, setUser, refreshUser } = useAuth();
  const [f, setF] = useState(() => ({ ...Object.fromEntries([...TEXT, ...WHY].map(k => [k, user[k] ?? ''])), intent: user.intent ?? '', interests: user.interests ?? [], skills: user.skills ?? [], remote: !!user.remote, showCompany: user.company_name ? user.company_public === true : true,
    modes: user.can_help?.modes ?? [], topic: user.can_help?.topic ?? '', news: user.company_update?.text ?? '', newsUrl: user.company_update?.source_url ?? '', newsDate: user.company_update?.date ?? '', newsReminders: user.news_reminders !== false }));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [leaving, setLeaving] = useState(null), clean = useRef(JSON.stringify(f)), done = useRef(false);
  const set = part => { setError(''); setF(x => ({ ...x, ...part })); }, dirty = JSON.stringify(f) !== clean.current;
  useEffect(() => navigation.addListener('beforeRemove', e => { if (done.current || !dirty) return; e.preventDefault(); setLeaving(e.data.action); }), [navigation, dirty]);
  async function save() {
    if (!f.name.trim()) { setError('Add your name.'); return; }
    if (f.bio.trim().length < 10) { setError('Make your bio at least 10 characters.'); return; }
    setBusy(true); setError('');
    const t = Object.fromEntries(TEXT.map(k => [k, f[k].trim()]));
    try {
      const { data } = await api.put('/api/me', { ...t, linkedin: withScheme(t.linkedin), website: withScheme(t.website), instagram: t.instagram.replace(/^@/, ''), intent: f.intent, interests: f.interests, skills: f.skills, remote: f.remote, company_public: f.showCompany && !!t.company_name,
        ...(user.why_now_enabled && { right_now: f.right_now.trim(), can_help: { modes: f.modes, topic: f.topic.trim() }, company_website: withScheme(f.company_website.trim()), careers_url: withScheme(f.careers_url.trim()), company_update: { text: f.news.trim(), source_url: withScheme(f.newsUrl.trim()), date: f.newsDate }, news_reminders: f.newsReminders }) });
      done.current = true; setUser({ ...user, ...data }); refreshUser().catch(() => {}); navigation.goBack(); say('Profile saved');
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  const line = (key, label, more) => <Field key={key} label={label} value={f[key]} onChangeText={v => set({ [key]: v })} {...more} />, own = f.interests.filter(i => !INTERESTS.includes(i));
  const url = { keyboardType: 'url', autoCapitalize: 'none', autoCorrect: false, maxLength: 500 };
  return (
    <FormScreen onBack={navigation.goBack} title="Edit profile" action={<>{!!error && <ErrorText style={{ marginBottom: 8 }}>{error}</ErrorText>}<Button label="Save" onPress={save} busy={busy} disabled={!dirty} /></>}>
      <View style={{ height: 18 }} />
      <Photos />
      {line('name', 'Full name', { maxLength: 120, autoCapitalize: 'words' })}
      {line('profession', 'Your role', { maxLength: 100, placeholder: 'e.g. Founder' })}
      {line('company_name', 'Company', { note: 'Optional', maxLength: 80, placeholder: 'e.g. Tallyroute', style: { marginBottom: f.company_name.trim() ? 4 : 22 } })}
      {!!f.company_name.trim() && <View style={{ marginBottom: 18 }}><Tick on={f.showCompany} label="Show my company on my profile" onPress={() => set({ showCompany: !f.showCompany })} /></View>}
      {line('headline', 'Headline', { note: 'Optional', maxLength: 80, placeholder: 'One line under your name' })}
      {line('location', 'Your city', { maxLength: 100, placeholder: 'e.g. Bengaluru', autoCapitalize: 'words', style: { marginBottom: 4 } })}
      <View style={{ marginBottom: 18 }}><Tick on={f.remote} label="Open to working remotely" onPress={() => set({ remote: !f.remote })} /></View>
      {line('currently_exploring', 'Who would you like to meet?', { maxLength: 200, multiline: true, placeholder: 'e.g. a co-founder who can build mobile apps' })}
      {line('working_on', 'What are you working on?', { maxLength: 200, multiline: true, placeholder: 'e.g. a stock app for restaurants' })}
      {line('bio', 'Bio', { multiline: true, maxLength: 1000, placeholder: 'Your background, or what you’re good at' })}
      <T kind="label">Here for</T>{!!f.intent && !FILTER_GOALS.some(g => g === f.intent || SLUG[g] === f.intent) && <T kind="small" style={{ marginBottom: 8 }}>{`Now: ${intentWords(f.intent)}`}</T>}
      <View style={{ marginBottom: 24 }}><Chips>{FILTER_GOALS.map(g => <Chip key={g} label={g} on={f.intent === g || f.intent === SLUG[g]} onPress={() => set({ intent: g })} />)}</Chips></View>
      <T kind="label">Interests</T><T kind="small" style={{ marginBottom: 10 }}>Pick 3 or more.</T>
      <View style={{ marginBottom: 16 }}><Chips>{INTERESTS.map(i => <Chip key={i} label={i} on={f.interests.includes(i)} onPress={() => set({ interests: f.interests.includes(i) ? f.interests.filter(x => x !== i) : [...f.interests, i] })} />)}</Chips></View>
      <Words label="Another interest" items={own} onChange={list => set({ interests: [...f.interests.filter(i => INTERESTS.includes(i)), ...list] })} placeholder="e.g. Robotics" />
      <Words label="Skills" items={f.skills} onChange={skills => set({ skills })} placeholder="e.g. Product design" />
      {user.why_now_enabled && <View><T kind="heading">Why now</T><T kind="small" style={{ marginBottom: 14 }}>Optional. People you connect with see this for seven days, to help you both start talking.</T>
        {line('right_now', 'Right now I’m…', { maxLength: 140, placeholder: 'getting ready for European customers' })}
        <T kind="label">How you can help</T><View style={{ marginBottom: 12 }}><Chips>{HELP_MODES.map(([k, label]) => <Chip key={k} label={label} on={f.modes.includes(k)} onPress={() => set({ modes: f.modes.includes(k) ? f.modes.filter(m => m !== k) : [...f.modes, k] })} />)}</Chips></View>
        {line('topic', 'With what?', { maxLength: 60, placeholder: 'e.g. customer onboarding' })}
        {line('company_website', 'Company website', { ...url, placeholder: 'company.com' })}{line('careers_url', 'Careers page', { ...url, placeholder: 'company.com/careers' })}
        {line('news', 'Company news', { maxLength: 120, placeholder: 'e.g. Launched a driver app', help: 'Something public from the last 90 days. Leave out salaries, layoffs and percentages.' })}
        {!!f.news.trim() && <>{line('newsUrl', 'Link to the news', { ...url, placeholder: 'A LinkedIn post or web page' })}<NewsDate value={f.newsDate} onChange={newsDate => set({ newsDate })} /></>}
        {!!f.company_name.trim() && <View style={{ marginBottom: 18 }}><Tick on={f.newsReminders} label="Remind me once a week to share company news" onPress={() => set({ newsReminders: !f.newsReminders })} /></View>}</View>}
      <T kind="heading" style={{ marginBottom: 14 }}>Links</T>
      {line('linkedin', 'LinkedIn', { ...url, placeholder: 'linkedin.com/in/yourname' })}{line('website', 'Website', { ...url, placeholder: 'yoursite.com' })}{line('instagram', 'Instagram', { autoCapitalize: 'none', autoCorrect: false, maxLength: 60, placeholder: 'yourname' })}
      <Sheet open={!!leaving} onClose={() => setLeaving(null)} title="Leave without saving?" footer={<View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}><Button kind="line" label="Leave" onPress={() => { done.current = true; const go = leaving; setLeaving(null); navigation.dispatch(go); }} style={{ flex: 1 }} /><Button label="Keep editing" onPress={() => setLeaving(null)} style={{ flex: 1.4 }} /></View>}><T>Your changes to the text will be lost. Photos are already saved.</T></Sheet>
    </FormScreen>
  );
}
const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 }, photo: { width: '31%', height: 140, borderRadius: 16, overflow: 'hidden', backgroundColor: C.sunk }, add: { borderWidth: 1.5, borderColor: C.border2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 3 },
  main: { position: 'absolute', left: 7, bottom: 7, backgroundColor: 'rgba(15,23,42,0.75)', borderRadius: 9, paddingHorizontal: 9, paddingVertical: 2 }, cover: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center', justifyContent: 'center' },
  words: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }, word: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: C.primaryLight, borderRadius: 11, paddingHorizontal: 12, minHeight: 36 },
});
