import React, { useState } from 'react';
import { Image, Linking, Pressable, Share, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import api, { messageOf, SITE } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Avatar, Button, ErrorText, Field, IconButton, say, Sheet, T } from '../../ui';
import { IconHeart, IconMore } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { ago, intentWords, words } from '../../utils/words';
import CollaborateSheet from './CollaborateSheet';

const ANSWERS = [['looking_for', 'Looking for'], ['building', 'Building'], ['open_to', 'Open to'], ['current_goal', 'Goal']];
const DETAILS = [['industry', 'Industry'], ['skill_level', 'Skill level'], ['location', 'Location'], ['timeline', 'Timeline']];
const REASONS = ['Spam or selling', 'Harassment or hate', 'Scam or false claims', 'Not appropriate here'];
const EDIT_FOR = 30 * 60 * 1000; // the server enforces the real limit

const PostText = ({ text }) => (
  <T style={{ marginTop: 12 }} selectable>
    {text.split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g).map((part, i) => (i % 2 ? <T key={i} color={C.primary} accessibilityRole="link" onPress={() => Linking.openURL(part)}>{part.replace(/^https?:\/\/(www\.)?/, '')}</T> : part))}
  </T>
);

export function LinkCard({ link }) {
  const [broken, setBroken] = useState(false);
  return (
    <Pressable onPress={() => /^https?:\/\//i.test(link.url) && Linking.openURL(link.url)} accessibilityRole="link" accessibilityLabel={`Open ${link.title || link.domain}`} style={({ pressed }) => [s.link, pressed && { opacity: 0.8 }]}>
      {!!link.image && !broken && <Image source={{ uri: link.image }} style={s.linkImage} onError={() => setBroken(true)} accessibilityIgnoresInvertColors />}
      <View style={{ padding: 13 }}>
        <T kind="small">{link.domain}</T>
        <T kind="strong" numberOfLines={2}>{link.title || link.url.replace(/^https?:\/\/(www\.)?/, '')}</T>
        {!!link.description && <T kind="small" numberOfLines={2}>{link.description}</T>}
      </View>
    </Pressable>
  );
}

// onPatch(id, change), onHide(id). One menu sheet holds everything that is done to a post.
export default function PostCard({ post, onPatch, onHide, showGroup = true }) {
  const { user } = useAuth(), navigation = useNavigation();
  const [menu, setMenu] = useState(null); // menu | edit | web | report | delete
  const [text, setText] = useState(post.text), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [asking, setAsking] = useState(false), [showPeople, setShowPeople] = useState(false), [liking, setLiking] = useState(false);
  const { author, structured_meta: meta = {}, tags = [], links = [], interested = [] } = post;
  if (!author) return null;

  const own = post.user_id === user?.id, count = words(text);
  const canEdit = own && Date.now() - new Date(post.created_at).getTime() < EDIT_FOR;
  const canShow = own && post.group?.privacy === 'public' && (post.public_opt_in || words(post.text) >= 15);
  const answers = ANSWERS.filter(([k]) => meta?.[k]?.trim()), details = DETAILS.filter(([k]) => meta?.[k]?.trim());
  const openPerson = id => (id === user?.id ? navigation.navigate('Tabs', { screen: 'Profile' }) : navigation.navigate('Person', { id }));
  const go = step => { setError(''); setText(post.text); setMenu(step); };

  async function run(request, done) {
    setBusy(true); setError('');
    try { await request(); setMenu(null); done(); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  async function like() {
    if (liking) return;
    setLiking(true);
    const before = { liked_by_me: post.liked_by_me, like_count: post.like_count };
    onPatch(post.id, { liked_by_me: !before.liked_by_me, like_count: before.like_count + (before.liked_by_me ? -1 : 1) });
    try { const { data } = await api.post(`/api/circles/posts/${post.id}/like`, {}); onPatch(post.id, { liked_by_me: data.liked, like_count: data.likeCount }); }
    catch (e) { onPatch(post.id, before); say(messageOf(e)); }
    finally { setLiking(false); }
  }

  return (
    <View style={s.post}>
      <View style={s.top}>
        <Pressable onPress={() => openPerson(author.id)} accessibilityRole="button" accessibilityLabel={`${author.name}, see profile`} style={s.person}>
          <Avatar uri={author.photos?.[0]} name={author.name} size={44} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T kind="strong" numberOfLines={1}>{author.name}</T>
            <T kind="small" numberOfLines={1}>{author.headline || intentWords(author.intent) || ago(post.created_at)}</T>
          </View>
        </Pressable>
        <T kind="small" color={C.dim}>{ago(post.created_at)}</T>
        <IconButton label={`Options for ${author.name}’s post`} onPress={() => go('menu')} style={{ marginRight: -10 }}><IconMore size={20} color={C.sub} /></IconButton>
      </View>
      {showGroup && post.group && <T kind="small" color={C.primary} style={{ fontFamily: F.semi, marginTop: 8 }} accessibilityRole="link" onPress={() => navigation.navigate('Circle', { id: post.group.id })}>{`In ${post.group.name}`}</T>}

      <PostText text={post.text} />
      {answers.length > 0 && <View style={s.answers}>{answers.map(([k, label]) => <View key={k}><T kind="small">{label}</T><T kind="strong">{meta[k]}</T></View>)}</View>}
      {links.map(l => <LinkCard key={l.url} link={l} />)}
      {(tags.length > 0 || details.length > 0) && <View style={s.tags}>
        {tags.map(t => <View key={t} style={s.tag}><T kind="small" color={C.primaryDark} style={{ fontFamily: F.semi }}>{t}</T></View>)}
        {details.map(([k, label]) => <View key={k} style={[s.tag, { backgroundColor: C.sunk }]}><T kind="small" color={C.text}>{`${label}: ${meta[k]}`}</T></View>)}
      </View>}

      <View style={s.actions}>
        {own ? (interested.length > 0
          ? <Pressable onPress={() => setShowPeople(v => !v)} accessibilityRole="button" accessibilityState={{ expanded: showPeople }} style={s.faces}>{interested.slice(0, 3).map(p => <Avatar key={p.id} uri={p.photo} name={p.name} size={26} />)}<T kind="strong" color={C.primary}>{`${interested.length} ${interested.length === 1 ? 'person' : 'people'} interested`}</T></Pressable>
          : <T kind="small" style={{ flex: 1 }}>People who are interested will show here.</T>)
          : post.connection_id ? <Button label="Message" onPress={() => navigation.navigate('Chat', { id: post.connection_id, person: author })} style={s.act} />
          : <Button label={post.interest_sent ? 'Interest sent' : 'I’m interested'} kind={post.interest_sent ? 'line' : 'solid'} onPress={() => setAsking(true)} style={s.act} />}
        {own ? post.like_count > 0 && <T kind="small">{`${post.like_count} ${post.like_count === 1 ? 'like' : 'likes'}`}</T>
          : <Pressable onPress={like} accessibilityRole="button" accessibilityLabel={`Like, ${post.like_count}`} accessibilityState={{ selected: !!post.liked_by_me }} hitSlop={6} style={s.like}><IconHeart size={21} color={post.liked_by_me ? C.like : C.sub} active={post.liked_by_me} /><T kind="strong" color={post.liked_by_me ? C.like : C.sub}>{post.like_count > 0 ? post.like_count : 'Like'}</T></Pressable>}
      </View>
      {own && showPeople && interested.map(p => <Pressable key={p.id} onPress={() => openPerson(p.id)} accessibilityRole="button" accessibilityLabel={`${p.name}, see profile`} style={s.interested}><Avatar uri={p.photo} name={p.name} size={38} /><View style={{ flex: 1 }}><T kind="strong">{p.name}</T>{!!p.headline && <T kind="small" numberOfLines={1}>{p.headline}</T>}</View></Pressable>)}

      <Sheet open={menu === 'menu'} onClose={() => setMenu(null)} title={own ? 'Your post' : `${author.name}’s post`}>
        <View style={{ gap: 10 }}>
          <Button kind="line" label="Share link" onPress={() => { setMenu(null); Share.share({ message: `${SITE}/circles?post=${encodeURIComponent(post.id)}` }).catch(() => {}); }} />
          {canEdit && <Button kind="line" label="Edit" onPress={() => go('edit')} />}
          {canShow && <Button kind="line" label={post.public_opt_in ? 'Remove from the web' : 'Show on the web'} onPress={() => go('web')} />}
          {!own && <Button kind="line" label="Report" onPress={() => go('report')} />}
          {post.can_delete && <Button kind="danger" label="Delete" onPress={() => go('delete')} />}
        </View>
      </Sheet>
      <Sheet open={menu === 'edit'} onClose={() => setMenu(null)} title="Edit your post" footer={<Button label="Save" busy={busy} disabled={!text.trim() || count > 250} style={{ marginTop: 12 }} onPress={() => run(() => api.patch(`/api/circles/posts/${post.id}`, { text: text.trim() }), () => { onPatch(post.id, { text: text.trim() }); say('Post updated'); })} />}>
        <Field label="Your post" note={`${count} of 250 words`} value={text} onChangeText={setText} multiline error={error || (count > 250 && 'Keep it under 250 words.')} />
      </Sheet>
      <Sheet open={menu === 'delete'} onClose={() => setMenu(null)} title="Delete this post?" footer={<Button label="Delete" kind="danger" busy={busy} style={{ marginTop: 16 }} onPress={() => run(() => api.delete(`/api/circles/posts/${post.id}`), () => { onHide(post.id); say('Post deleted'); })} />}>
        <T>{own ? 'This cannot be undone.' : `This removes ${author.name}’s post from this circle.`}</T>{!!error && <ErrorText>{error}</ErrorText>}
      </Sheet>
      <Sheet open={menu === 'web'} onClose={() => setMenu(null)} title={post.public_opt_in ? 'Remove from the web?' : 'Show on the web?'} footer={<Button label={post.public_opt_in ? 'Remove' : 'Show it'} busy={busy} style={{ marginTop: 16 }} onPress={() => { const on = !post.public_opt_in; run(() => api.post(`/api/circles/posts/${post.id}/public-opt-${on ? 'in' : 'out'}`, {}), () => { onPatch(post.id, { public_opt_in: on }); say(on ? 'A preview goes live in about 3 days' : 'Removed from the web'); }); }} />}>
        <T>{post.public_opt_in ? 'Search engines may keep a copy of the preview for a while.' : 'A short preview goes on the public web, with your first name and the circle’s name. Contact details are removed. It goes live in about 3 days and you can take it down any time.'}</T>{!!error && <ErrorText>{error}</ErrorText>}
      </Sheet>
      <Sheet open={menu === 'report'} onClose={() => setMenu(null)} title="What’s wrong with this post?">
        <View style={{ gap: 10 }}>{REASONS.map(reason => <Button key={reason} kind="line" label={reason} disabled={busy} onPress={() => run(() => api.post(`/api/circles/posts/${post.id}/report`, { reason }), () => { onHide(post.id); say('Reported. You won’t see this post again'); })} />)}</View>{!!error && <ErrorText>{error}</ErrorText>}
      </Sheet>
      <CollaborateSheet post={asking ? post : null} onClose={() => setAsking(false)} onSent={() => onPatch(post.id, { interest_sent: true })} />
    </View>
  );
}
const s = StyleSheet.create({
  post: { paddingHorizontal: 20, paddingVertical: 18, borderBottomWidth: 8, borderBottomColor: C.sunk }, top: { flexDirection: 'row', alignItems: 'center', gap: 8 }, person: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11 },
  answers: { backgroundColor: C.wash, borderRadius: 16, padding: 14, gap: 10, marginTop: 14 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 14 }, tag: { backgroundColor: C.primaryLight, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 5 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginTop: 16, minHeight: 44 }, act: { minHeight: 44, paddingHorizontal: 20 },
  like: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 6 }, faces: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }, interested: { flexDirection: 'row', gap: 11, alignItems: 'center', paddingVertical: 9 },
  link: { borderWidth: 1.5, borderColor: C.border, borderRadius: 16, overflow: 'hidden', marginTop: 14 }, linkImage: { width: '100%', height: 150, backgroundColor: C.sunk },
});
