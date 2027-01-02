import React, { useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { pickPhoto, uploadPhoto } from '../../utils/photo';
import { useAuth } from '../../context/AuthContext';
import { Button, Chip, Chips, ErrorText, Field, FormScreen, T, say } from '../../ui';
import { IconCamera } from '../../ui/icons';
import { C } from '../../utils/theme';
import { INTERESTS } from '../../utils/words';
import { markJoined } from '../me/smallSheets';
import { NewsDate, withScheme } from '../../whynow/WhyNow';

export default function CardScreen({ onBack, onMissingGoal }) {
  const { user, setUser, refreshUser } = useAuth();
  const [photo, setPhoto] = useState(user?.photos?.[0] ?? null), [preview, setPreview] = useState(null), [uploading, setUploading] = useState(false);
  const [role, setRole] = useState(user?.profession ?? ''), [company, setCompany] = useState(user?.company_name ?? '');
  const [working, setWorking] = useState(user?.working_on ?? ''), [bio, setBio] = useState(user?.bio ?? ''), [advice, setAdvice] = useState(user?.can_help?.topic ?? '');
  const [city, setCity] = useState(user?.location ?? ''), [interests, setInterests] = useState(user?.interests ?? []);
  // Company news, asked for here instead of after a match. Optional, but once started it needs all three parts.
  const [news, setNews] = useState(user?.company_update?.text ?? ''), [newsUrl, setNewsUrl] = useState(user?.company_update?.source_url ?? ''), [newsDate, setNewsDate] = useState(user?.company_update?.date ?? '');
  const askNews = !!user?.why_now_enabled && !!company.trim(), newsStarted = askNews && !!(news.trim() || newsUrl.trim());
  const newsProblem = !newsStarted ? '' : !news.trim() ? 'Say what the news is, or clear the link.' : !newsUrl.trim() ? 'Add a link to where the news was shared.' : !newsDate ? 'Add the date it was announced.' : '';
  const [busy, setBusy] = useState(false), [tried, setTried] = useState(false), [error, setError] = useState('');
  const scroll = useRef(null), at = useRef({});

  // Needed to join. The server checks the same ones.
  const gaps = [!photo && ['photo', 'photo'], !role.trim() && ['role', 'role'], !working.trim() && ['working', 'what you’re working on'], bio.trim().length < 10 && ['bio', 'bio'], !!newsProblem && ['news', 'company news']].filter(Boolean);
  const lacks = key => tried && gaps.some(([k]) => k === key);
  const mark = key => e => { at.current[key] = e.nativeEvent.layout.y; };

  async function choose() {
    let asset;
    try { asset = await pickPhoto(); } catch { setError('We couldn’t open your photos. Please try again.'); return; }
    if (!asset) return;
    setPreview(asset.uri); setUploading(true); setError('');
    try {
      const r = await uploadPhoto(asset, photo);
      setPhoto(r.url);
      setUser({ ...user, photos: r.photos });
    } catch (e) { setPreview(null); setError(messageOf(e, 'That photo didn’t upload. Try another one.')); }
    finally { setUploading(false); }
  }

  async function submit() {
    setTried(true); setError('');
    if (gaps.length) { scroll.current?.scrollTo({ y: Math.max(0, (at.current[gaps[0][0]] ?? 0) - 20), animated: true }); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/api/onboarding/profile', {
        profession: role.trim(), working_on: working.trim(), bio: bio.trim(), interests,
        ...(company.trim() && { company_name: company.trim() }), ...(city.trim() && { location: city.trim() }),
      });
      // After the profile, so the company the news belongs to is already saved.
      const extra = { ...(advice.trim() && { can_help: { modes: user?.can_help?.modes?.length ? user.can_help.modes : ['advise'], topic: advice.trim() } }),
        ...(newsStarted && { company_update: { text: news.trim(), source_url: withScheme(newsUrl.trim()), date: newsDate } }) };
      if (Object.keys(extra).length) await api.put('/api/me', extra).catch(e => say(newsStarted ? `We couldn’t save your company news: ${messageOf(e)} You can add it in your profile.` : 'We couldn’t save what you can give advice on. You can add it later.'));
      markJoined();
      await refreshUser().catch(() => setUser({ ...user, onboarding_stage: data.stage })); // now they're in
    } catch (e) {
      if (e.response?.data?.missing?.includes('currently_exploring')) { say(messageOf(e)); onMissingGoal(); return; }
      setError(messageOf(e)); setBusy(false);
    }
  }

  const shown = preview ?? photo;
  return (
    <FormScreen onBack={onBack} step={[2, 2]} scrollRef={scroll} title="Make your card" intro="This is what people see before they decide to connect."
      action={<>
        {!!error && <ErrorText style={{ marginBottom: 10 }}>{error}</ErrorText>}
        <Button label={uploading ? 'Adding your photo' : 'See who’s here'} onPress={submit} busy={busy} disabled={uploading} />
        {gaps.length > 0 && <T kind="small" style={{ textAlign: 'center', marginTop: 8 }}>{`Still needed: ${gaps.map(g => g[1]).join(', ')}`}</T>}
      </>}>
      <View onLayout={mark('photo')} style={{ marginBottom: 24 }}>
        <Pressable onPress={choose} disabled={uploading} accessibilityRole="button" accessibilityLabel={shown ? 'Change your photo' : 'Add a photo'} style={s.photo}>
          {shown ? <Image source={{ uri: shown }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <><View style={s.camera}><IconCamera size={28} color={C.primary} /></View><T kind="strong">Add a photo of you</T><T kind="small" style={{ textAlign: 'center' }}>A clear one of your face works best.</T></>}
          {uploading && <View style={s.cover}><ActivityIndicator color="#fff" size="large" /></View>}
          {!!shown && !uploading && <View style={s.change}><T kind="small" color="#fff">Change photo</T></View>}
        </Pressable>
        {lacks('photo') && <ErrorText>Add a photo to continue.</ErrorText>}
      </View>
      <View onLayout={mark('role')}><Field label="Your role" value={role} onChangeText={setRole} maxLength={100} placeholder="e.g. Founder" autoCapitalize="sentences" error={lacks('role') && 'Add your role. Student or freelancer is fine too.'} /></View>
      <Field label="Company" note="Optional" value={company} onChangeText={setCompany} maxLength={80} placeholder="e.g. Tallyroute" help="Shown on your card with your role." />
      {askNews && <View onLayout={mark('news')}>
        <Field label={`Any news at ${company.trim()}?`} note="Optional" value={news} onChangeText={setNews} maxLength={120} placeholder="e.g. Opened in Germany"
          help="Something public from the last 90 days. People you connect with see it for seven days. We’ll remind you once a week. You can turn that off in your profile." error={lacks('news') && !news.trim() && newsProblem} />
        {!!news.trim() && <><Field label="Link to the news" value={newsUrl} onChangeText={setNewsUrl} maxLength={500} autoCapitalize="none" keyboardType="url" placeholder="A LinkedIn post or web page" error={lacks('news') && !newsUrl.trim() && newsProblem} /><NewsDate value={newsDate} onChange={setNewsDate} />{lacks('news') && !!newsUrl.trim() && !!newsProblem && <ErrorText>{newsProblem}</ErrorText>}</>}
      </View>}
      <View onLayout={mark('working')}><Field label="What are you working on?" value={working} onChangeText={setWorking} maxLength={140} placeholder="e.g. a stock app for restaurants" error={lacks('working') && 'Say what you’re working on.'} /></View>
      <View onLayout={mark('bio')}><Field label="Short bio" help="Your background, or what you’re good at." value={bio} onChangeText={setBio} maxLength={180} multiline placeholder="e.g. 8 years in restaurant tech, good at sales" error={lacks('bio') && (bio.trim() ? 'A little longer, at least 10 characters.' : 'Write a short bio.')} /></View>
      <Field label="What could you give advice on?" note="Optional" value={advice} onChangeText={setAdvice} maxLength={60} placeholder="e.g. selling to restaurants" />
      <Field label="Your city" note="Needed to connect" value={city} onChangeText={setCity} maxLength={100} placeholder="e.g. Bengaluru" autoCapitalize="words" />
      <View style={s.top}><T kind="label">Interests</T><T kind="small" color={C.dim}>{interests.length >= 3 ? `${interests.length} picked` : 'Pick 3 to connect'}</T></View>
      <Chips>{INTERESTS.map(i => <Chip key={i} label={i} on={interests.includes(i)} onPress={() => setInterests(x => (x.includes(i) ? x.filter(y => y !== i) : [...x, i]))} />)}</Chips>
    </FormScreen>
  );
}
const s = StyleSheet.create({
  photo: { width: '62%', aspectRatio: 3 / 4, borderRadius: 24, backgroundColor: C.wash, borderWidth: 1.5, borderColor: C.apricotLight, alignItems: 'center', justifyContent: 'center', padding: 16, gap: 4, overflow: 'hidden' },
  camera: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  cover: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center', justifyContent: 'center' },
  change: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingVertical: 9, alignItems: 'center', backgroundColor: 'rgba(15,23,42,0.55)' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 },
});
