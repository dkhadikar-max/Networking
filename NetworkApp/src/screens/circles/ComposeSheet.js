import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Chip, Chips, ErrorText, Field, say, Sheet, T } from '../../ui';
import { C } from '../../utils/theme';
import { CIRCLE_TOPICS, words } from '../../utils/words';
import { LinkCard } from './PostCard';

const STARTERS = [['Find a co-founder', 'Looking for a co-founder to build ', 'Collab'], ['Get feedback', 'I’d like feedback on ', 'Seeking'], ['Hire', 'Hiring a ', 'Hiring'], ['Share progress', 'This week I ', 'Progress']];
const DETAILS = [['building', 'Building', 'e.g. an invoicing tool for freelancers'], ['open_to', 'Open to', 'e.g. part-time, equity'], ['current_goal', 'Current goal', 'e.g. 10 paying customers'], ['industry', 'Industry', 'e.g. fintech'], ['skill_level', 'Skill level', 'e.g. senior'], ['location', 'Location', 'e.g. Pune or remote'], ['timeline', 'Timeline', 'e.g. next 2 months']];
const EMPTY = { text: '', tags: [], meta: {} };
const draftKey = id => `byn_circle_draft_${id}`;
const asUrl = raw => (/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
const looksLikeUrl = raw => /^https?:\/\/[^\s/]+\.[^\s/]{2,}/i.test(asUrl(raw));

// `group`: posting inside one circle. Otherwise the author picks everyone or one of `circles`.
// A half-written post is kept on this phone, for this member only.
export default function ComposeSheet({ open, group, circles = [], onClose, onPosted, onNeedProfile }) {
  const { user } = useAuth();
  const [draft, setDraft] = useState(EMPTY), [loaded, setLoaded] = useState(false), [back, setBack] = useState(false), [target, setTarget] = useState(null);
  const [url, setUrl] = useState(''), [link, setLink] = useState(null), [looking, setLooking] = useState(false), [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const key = draftKey(user?.id), { text, tags, meta } = draft, count = words(text);

  useEffect(() => {
    if (!open) { setLoaded(false); return; }
    setTarget(group?.id ?? null); setUrl(''); setLink(null); setError('');
    AsyncStorage.getItem(key).then(raw => {
      const d = raw ? JSON.parse(raw) : null, ok = typeof d?.text === 'string';
      setDraft(ok ? { text: d.text, tags: (d.tags ?? []).filter(t => CIRCLE_TOPICS.includes(t)), meta: d.meta ?? {} } : EMPTY);
      setBack(ok && !!d.text.trim()); setDetails(ok && DETAILS.some(([k]) => d.meta?.[k]));
    }).catch(() => setDraft(EMPTY)).finally(() => setLoaded(true));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !loaded) return;
    const blank = !text.trim() && !tags.length && !Object.values(meta).some(v => v?.trim());
    (blank ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, JSON.stringify(draft))).catch(() => {});
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = part => { setError(''); setDraft(d => ({ ...d, ...part })); }, setMeta = (k, v) => setDraft(d => ({ ...d, meta: { ...d.meta, [k]: v } }));
  const blocker = !text.trim() ? 'Write something to post' : count > 250 ? 'Keep it under 250 words' : !tags.length ? 'Pick at least one topic' : '';

  async function preview() {
    if (!looksLikeUrl(url)) { setError('That link doesn’t look right.'); return; }
    setLooking(true); setError('');
    try { setLink((await api.post('/api/circles/link-preview', { url: asUrl(url) })).data); setUrl(''); }
    catch { setError('No preview for this link. It will still be added to your post.'); }
    finally { setLooking(false); }
  }
  async function submit() {
    if (!link && url.trim() && !looksLikeUrl(url)) { setError('That link doesn’t look right.'); return; }
    setBusy(true); setError('');
    try {
      const address = link?.url ?? (url.trim() ? asUrl(url) : null);
      await api.post('/api/circles/posts', { text: text.trim(), tags, structured_meta: Object.fromEntries(Object.entries(meta).filter(([, v]) => v?.trim())), links: address ? [address] : [], group_id: target || undefined });
      await AsyncStorage.removeItem(key).catch(() => {});
      const name = group?.name ?? circles.find(g => g.id === target)?.name;
      onClose(); onPosted(target); say(name ? `Posted to ${name}` : 'Posted');
    } catch (e) {
      if (['PROFILE_INCOMPLETE', 'TRUST_TOO_LOW'].includes(e.response?.data?.code)) onNeedProfile(); // the draft is saved
      else setError(messageOf(e));
    } finally { setBusy(false); }
  }

  return (
    <Sheet open={open} onClose={onClose} title={group ? `Post to ${group.name}` : 'New post'}
      footer={<View style={{ paddingTop: 10 }}>{!!error && <ErrorText style={{ marginBottom: 6 }}>{error}</ErrorText>}{!!blocker && <T kind="small" style={{ textAlign: 'center', marginBottom: 6 }}>{blocker}</T>}<Button label="Post" onPress={submit} busy={busy} disabled={!!blocker} /></View>}>
      {!group && circles.length > 0 && <View style={{ marginBottom: 18 }}><T kind="label">Post to</T><Chips><Chip label="Everyone on BYN" on={!target} onPress={() => setTarget(null)} />{circles.map(g => <Chip key={g.id} label={g.privacy === 'private' ? `${g.name} (private)` : g.name} on={target === g.id} onPress={() => setTarget(g.id)} />)}</Chips></View>}
      {back ? <T kind="small" style={{ marginBottom: 12 }}>Your unfinished post is back. <T kind="small" color={C.primary} accessibilityRole="button" onPress={() => { setDraft(EMPTY); setBack(false); }}>Start over</T></T>
        : !text.trim() && <View style={{ marginBottom: 14 }}><Chips>{STARTERS.map(([label, words0, tag]) => <Chip key={label} label={label} onPress={() => set({ text: words0, tags: tags.includes(tag) || tags.length >= 3 ? tags : [...tags, tag] })} />)}</Chips></View>}
      <Field label="Your post" note={count > 200 ? `${count} of 250 words` : ''} value={text} onChangeText={v => set({ text: v })} multiline placeholder="What do you need, or what are you working on? Say what you can offer in return." />
      <T kind="label">Topics</T><T kind="small" style={{ marginBottom: 10 }}>Pick 1 to 3.</T>
      <Chips>{CIRCLE_TOPICS.map(t => <Chip key={t} label={t} on={tags.includes(t)} disabled={!tags.includes(t) && tags.length >= 3} onPress={() => set({ tags: tags.includes(t) ? tags.filter(x => x !== t) : [...tags, t] })} />)}</Chips>
      <Field label="Who are you looking for?" note="Optional" help="People with matching skills see your post higher in their feed." value={meta.looking_for ?? ''} onChangeText={v => setMeta('looking_for', v)} maxLength={200} placeholder="e.g. React developer, angel investor" style={{ marginTop: 22 }} />
      {link ? <View style={{ marginBottom: 18 }}><LinkCard link={link} /><Button kind="quiet" label="Remove link" onPress={() => setLink(null)} /></View>
        : <View style={{ marginBottom: 14 }}><Field label="Link" note="Optional" value={url} onChangeText={v => { setUrl(v); setError(''); }} keyboardType="url" autoCapitalize="none" autoCorrect={false} placeholder="yourproduct.com" style={{ marginBottom: 6 }} />{!!url.trim() && <Button kind="quiet" label="Show preview" busy={looking} onPress={preview} />}</View>}
      {details ? DETAILS.map(([k, label, eg]) => <Field key={k} label={label} note="Optional" value={meta[k] ?? ''} onChangeText={v => setMeta(k, v)} maxLength={200} placeholder={eg} />)
        : <Button kind="quiet" label="Add details like timeline or location" onPress={() => setDetails(true)} />}
    </Sheet>
  );
}
