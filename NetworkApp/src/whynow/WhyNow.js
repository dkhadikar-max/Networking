import React, { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import api, { messageOf } from '../utils/api';
import { Button, Chip, Chips, ErrorText, Field, say, T } from '../ui';
import { C, F } from '../utils/theme';
import { MONTHS } from '../utils/words';
import { newsWanted, promptDue, snoozePrompt } from './useWhyNow';

const day = iso => { const [, m, d] = iso.slice(0, 10).split('-'); return `${Number(d)} ${MONTHS[m - 1].slice(0, 3)}`; };
const host = url => url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
const Source = ({ name, url, date }) => <T kind="small">{`${name} shared this, ${day(date)}. `}<T kind="small" color={C.primary} accessibilityRole="link" onPress={() => /^https?:\/\//i.test(url) && Linking.openURL(url)}>{host(url)}</T></T>;

// The order is fixed: the reason, what they want, company lines, a way in.
export function WhyNow({ insight, onStart, onWriteOwn, onReport }) {
  const [reporting, setReporting] = useState(false), [busy, setBusy] = useState(false);
  const { reason, intent, company, opener, name } = insight;
  const wrong = [...(company || reason.source ? [['The company news is wrong', 'company', 'wrong'], ['The company news is out of date', 'company', 'outdated']] : []), ['The reason doesn’t fit', 'reason', 'wrong'], ['Something else', 'other', 'other']];
  async function report(kind, why) {
    setBusy(true);
    try { await onReport(kind, why); setReporting(false); say('Thanks for telling us'); } catch (e) { say(messageOf(e)); } finally { setBusy(false); }
  }
  return (
    <View>
      <T style={{ fontFamily: F.semi, fontSize: 17 }}>{reason.text}</T>
      {!!reason.source && <Source name={name} {...reason.source} />}
      <T kind="small" style={s.head}>{`What ${name} wants`}</T><T>{intent.label}</T>
      {!!intent.right_now && <T color={C.sub}>{`“Right now I’m ${intent.right_now}”`}</T>}
      {!!company && <><T kind="small" style={s.head}>{`At ${company.name}`}</T>{company.lines.map((l, i) => <View key={i} style={{ marginBottom: 4 }}><T>{`${l.kind === 'hiring' ? 'Hiring: ' : ''}${l.text}`}</T><Source name={name} url={l.source_url} date={l.date} /></View>)}</>}
      <T kind="small" style={s.head}>A way in, yours to edit</T><T style={s.opener}>{opener}</T>
      <Button label="Start with this" onPress={() => onStart(opener)} style={{ marginTop: 14 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Button kind="quiet" label="Write my own" onPress={onWriteOwn} style={{ paddingHorizontal: 4 }} /><Button kind="quiet" label="This isn’t right" onPress={() => setReporting(v => !v)} style={{ paddingHorizontal: 4 }} /></View>
      {reporting && <View style={{ gap: 8 }}><T kind="small">{`What isn’t right? ${name} won’t be told.`}</T>{wrong.map(([label, kind, why]) => <Button key={label} kind="line" label={label} disabled={busy} onPress={() => report(kind, why)} style={{ minHeight: 44 }} />)}</View>}
    </View>
  );
}

// In chat: one line above the messages that opens.
export function WhyNowBar({ insight, open, onToggle, ...rest }) {
  return (
    <View style={s.bar}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Why now, ${open ? 'hide' : 'show'}`} style={s.barTop}><T kind="strong" color={C.primary}>Why now</T><T kind="small" numberOfLines={1} style={{ flex: 1 }}>{open ? `Here until ${day(insight.expires_at)}` : insight.reason.text}</T><T kind="small" style={{ fontFamily: F.semi }}>{open ? 'Hide' : 'Show'}</T></Pressable>
      {open && <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 10 }}><WhyNow insight={insight} {...rest} /></ScrollView>}
    </View>
  );
}

const OUTCOMES = [['We met', 'outcome_met'], ['Working on something', 'outcome_working'], ['Not yet', 'outcome_not_yet'], ['Not a fit', 'outcome_not_fit']];
export const OutcomePrompt = ({ onAnswer }) => (
  <View style={[s.bar, { padding: 16 }]}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}><T kind="strong">Did this go anywhere?</T><T kind="strong" color={C.sub} accessibilityRole="button" onPress={() => onAnswer(null)}>Skip</T></View>
    <Chips>{OUTCOMES.map(([label, v]) => <Chip key={v} label={label} onPress={() => onAnswer(v)} />)}</Chips>
    <T kind="small" style={{ marginTop: 8 }}>Counted anonymously. They won’t see your answer.</T>
  </View>
);

// News is from the last 90 days, so a day and one of four months is all there is to choose.
export function NewsDate({ value, onChange }) {
  const now = new Date(), months = [0, 1, 2, 3].map(i => new Date(now.getFullYear(), now.getMonth() - i, 1)), key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const [d, setD] = useState(value ? String(Number(value.slice(8, 10))) : ''), [m, setM] = useState(value ? value.slice(0, 7) : key(now));
  const put = (nd, nm) => { setD(nd); setM(nm); const date = `${nm}-${nd.padStart(2, '0')}`, real = new Date(`${date}T00:00:00Z`); onChange(nd && !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === date ? date : ''); };
  return (
    <View style={{ marginBottom: 20 }}>
      <Field label="When was it announced?" value={d} onChangeText={v => put(v.replace(/\D/g, '').slice(0, 2), m)} keyboardType="number-pad" placeholder="Day, e.g. 14" style={{ marginBottom: 10 }} />
      <Chips>{months.map(x => <Chip key={key(x)} label={MONTHS[x.getMonth()]} on={m === key(x)} onPress={() => put(d, key(x))} />)}</Chips>
    </View>
  );
}
export const withScheme = url => (!url || /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);

// Asked after a match: one line about now, and optionally some company news.
export function WhyNowPrompt({ name }) {
  const { user, setUser } = useAuth();
  const [due, setDue] = useState(false), [open, setOpen] = useState(false), [news, setNews] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const now = user?.right_now ?? '', [f, setF] = useState({ now, company: '', text: '', link: '', date: '' }), set = k => v => { setError(''); setF(x => ({ ...x, [k]: v })); };
  useEffect(() => { let live = true; if (user?.why_now_enabled) promptDue(user.id).then(yes => { if (live) setDue(yes); }); return () => { live = false; }; }, [user?.id, user?.why_now_enabled]);
  if (!due) return null;
  const close = days => { snoozePrompt(user.id, days); setDue(false); }, changed = f.now.trim() !== now, hasNews = news && !!(f.text.trim() || f.link.trim());
  async function save() {
    setBusy(true); setError('');
    try {
      const { data } = await api.put('/api/me', { ...(changed && { right_now: f.now.trim() }), ...(hasNews && !user.company_name && { company_name: f.company.trim() }), ...(hasNews && { company_update: { text: f.text.trim(), source_url: withScheme(f.link.trim()), date: f.date } }) });
      setUser({ ...user, ...data }); close(30); say(`Saved. ${name} can see it when they open your chat.`);
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  }
  if (!open) return (
    <View style={s.prompt}><T kind="strong">{now ? 'Is this still true?' : `Give ${name} a reason to reply`}</T>{!!now && <T>{`“Right now I’m ${now}”`}</T>}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}><Button kind="line" label={now ? 'Update' : 'Say what you’re doing now'} onPress={() => setOpen(true)} style={s.small} /><Button kind="quiet" label={now ? 'Yes' : 'Skip'} onPress={() => close(now ? 30 : 7)} style={s.small} /></View></View>);
  return (
    <View style={s.prompt}>
      <Field label="Right now I’m…" help="Everyone you connect with sees this for seven days." value={f.now} onChangeText={set('now')} maxLength={140} placeholder="preparing our launch in Germany" style={{ marginBottom: 10 }} />
      {newsWanted(user) && !news && <Button kind="quiet" label="Add company news" onPress={() => setNews(true)} />}
      {news && <>{!user.company_name && <Field label="Company" value={f.company} onChangeText={set('company')} maxLength={80} />}<Field label="What’s new?" value={f.text} onChangeText={set('text')} maxLength={120} placeholder="Opening in Germany" /><Field label="Link to the news" value={f.link} onChangeText={set('link')} maxLength={500} autoCapitalize="none" keyboardType="url" placeholder="A LinkedIn post or web page" /><NewsDate value={f.date} onChange={set('date')} /></>}
      {!!error && <ErrorText>{error}</ErrorText>}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}><Button label="Save" onPress={save} busy={busy} disabled={!changed && !hasNews} style={s.small} /><Button kind="quiet" label="Skip" onPress={() => close(7)} style={s.small} /></View>
    </View>
  );
}
const s = StyleSheet.create({
  head: { marginTop: 14, marginBottom: 1 }, opener: { backgroundColor: C.wash, borderRadius: 14, padding: 13, marginTop: 5 }, prompt: { borderTopWidth: 1, borderTopColor: C.border, paddingVertical: 14 }, small: { minHeight: 44, paddingHorizontal: 16 },
  bar: { backgroundColor: C.sunk, borderBottomWidth: 1, borderBottomColor: C.border }, barTop: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingHorizontal: 18 },
});
