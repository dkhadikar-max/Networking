import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api from '../../utils/api';
import { Button, Chip, Chips, Empty, Field, IconButton, Loading, Sheet, T } from '../../ui';
import { IconBell, IconClose, IconFilters } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { CIRCLE_TOPICS } from '../../utils/words';
import { FinishSheet } from '../discover/sheets';
import { useFeed } from './useFeed';
import PostCard from './PostCard';
import ComposeSheet from './ComposeSheet';

const MODES = [['for-you', 'For you'], ['circles', 'My circles'], ['near-me', 'Near me'], ['all', 'Latest']];

export function CircleTile({ name, size = 30 }) {
  return <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: C.apricotLight, alignItems: 'center', justifyContent: 'center' }}><T color="#8A4B10" style={{ fontFamily: F.bold, fontSize: size * 0.44, lineHeight: size * 0.6 }}>{(name || '?').trim()[0]?.toUpperCase()}</T></View>;
}

// The posts of a feed with its loading, error and end states. `header` scrolls with them.
export function FeedList({ feed, header, empty, showGroup, skipId }) {
  const [pulling, setPulling] = useState(false);
  const posts = feed.posts.filter(p => p.id !== skipId);
  return (
    <FlatList data={posts} keyExtractor={p => p.id} ListHeaderComponent={header} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
      renderItem={({ item }) => <PostCard post={item} onPatch={feed.patch} onHide={feed.hide} showGroup={showGroup} />}
      onEndReached={feed.loadMore} onEndReachedThreshold={0.6}
      refreshControl={<RefreshControl refreshing={pulling} colors={[C.primary]} tintColor={C.primary} onRefresh={async () => { setPulling(true); await feed.reload(true); setPulling(false); }} />}
      ListEmptyComponent={feed.status === 'loading' ? <Loading /> : feed.status === 'error' ? <Empty title="We couldn’t load posts" text={feed.problem} action="Try again" onPress={feed.reload} /> : empty}
      ListFooterComponent={posts.length > 0 && (feed.more === 'loading' ? <ActivityIndicator color={C.primary} style={{ margin: 22 }} /> : feed.more === 'failed' ? <Button kind="quiet" label="Could not load more. Try again" onPress={feed.retryMore} style={{ margin: 12 }} /> : feed.more === 'no' && <T kind="small" style={{ textAlign: 'center', padding: 22 }}>You’re all caught up</T>)} />
  );
}

export default function CirclesScreen({ navigation, route }) {
  const [mode, setMode] = useState('for-you'), [topic, setTopic] = useState(null), [sheet, setSheet] = useState(null), [find, setFind] = useState('');
  const [mine, setMine] = useState({ groups: [], invites: [] }), [unread, setUnread] = useState(0), [linked, setLinked] = useState(null); // linked: { post } or { gone }
  const feed = useFeed(`mode=${mode}${topic ? `&tags=${encodeURIComponent(topic)}` : ''}`);
  const postId = route.params?.post;

  useFocusEffect(useCallback(() => {
    let live = true;
    api.get('/api/circle-groups?mine=true').then(r => { if (live) setMine({ groups: r.data.groups ?? [], invites: r.data.invites ?? [] }); }, () => {});
    api.get('/api/notifications/unread-count').then(r => { if (live) setUnread(r.data.count ?? 0); }, () => {});
    return () => { live = false; };
  }, []));
  useEffect(() => { // the post a notification points at, on top of the list
    if (!postId) { setLinked(null); return undefined; }
    let live = true;
    api.get(`/api/circles/posts/${encodeURIComponent(postId)}`).then(r => { if (live) setLinked({ post: r.data.post }); }, () => { if (live) setLinked({ gone: true }); });
    return () => { live = false; };
  }, [postId]);
  const unlink = () => navigation.setParams({ post: undefined });

  function posted(groupId) {
    if (groupId) navigation.navigate('Circle', { id: groupId });
    else if (mode === 'all' && !topic) feed.reload(); else { setTopic(null); setMode('all'); } // newest first, where they'll see it
  }
  const write = () => setSheet('write'), q = find.trim().toLowerCase();
  const empty = feed.none === 'noLocation' ? <Empty title="Add your city" text="We need it to show posts from people near you." action="Edit your profile" onPress={() => navigation.navigate('EditProfile')} />
    : feed.none === 'noCircles' ? <Empty title="You’re not in a circle yet" text="Circles are small groups around one topic. Join one and its posts show here." action="Find circles" onPress={() => navigation.navigate('FindCircles')} />
    : <Empty title={topic ? `No ${topic} posts yet` : mode === 'near-me' ? 'No posts near you yet' : 'No posts yet'} text="Say what you need or what you’re working on. People who can help will raise a hand." action="Write a post" onPress={write} />;
  const open = g => navigation.navigate('Circle', { id: g.id, name: g.name });

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={s.top}>
        <T kind="title" style={{ fontSize: 26, lineHeight: 32, flex: 1 }}>Circles</T>
        <IconButton label={unread ? `Notifications, ${unread} new` : 'Notifications'} onPress={() => navigation.navigate('Notifications')}><IconBell size={24} />{unread > 0 && <View style={s.dot} />}</IconButton>
        <Button label="Post" onPress={write} style={{ minHeight: 40, paddingHorizontal: 18 }} />
      </View>
      <FeedList feed={feed} empty={empty} skipId={linked?.post?.id} header={
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
            {mine.invites.map(g => <Pressable key={g.id} onPress={() => open(g)} accessibilityRole="button" accessibilityLabel={`${g.name}, you’re invited`} style={[s.circle, { borderColor: C.apricot }]}><CircleTile name={g.name} /><T kind="strong" numberOfLines={1} style={s.circleName}>{g.name}</T><T kind="small" color="#8A4B10">Invited</T></Pressable>)}
            {mine.groups.map(g => <Pressable key={g.id} onPress={() => open(g)} accessibilityRole="button" accessibilityLabel={`${g.name}, open circle`} style={s.circle}><CircleTile name={g.name} /><T kind="strong" numberOfLines={1} style={s.circleName}>{g.name}</T></Pressable>)}
            <Pressable onPress={() => navigation.navigate('FindCircles')} accessibilityRole="button" accessibilityLabel="Find circles" style={[s.circle, { borderColor: C.primary }]}><T kind="strong" color={C.primary}>Find circles</T></Pressable>
          </ScrollView>
          <View style={s.modeRow}><ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={s.modes}>
            {MODES.map(([k, label]) => <Pressable key={k} onPress={() => setMode(k)} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: mode === k }} style={[s.mode, mode === k && { borderBottomColor: C.primary }]}><T kind="strong" color={mode === k ? C.text : C.sub}>{label}</T></Pressable>)}
          </ScrollView>
            {topic ? <Pressable onPress={() => setTopic(null)} accessibilityRole="button" accessibilityLabel={`Showing ${topic}. Clear this topic`} style={s.topic}><T kind="small" color="#fff" style={{ fontFamily: F.semi }}>{topic}</T><IconClose size={13} color="#fff" /></Pressable>
              : <IconButton label="Filter by topic" onPress={() => { setFind(''); setSheet('topic'); }}><IconFilters size={21} color={C.sub} /></IconButton>}
          </View>
          {linked && <View style={s.linked}><T kind="strong" style={{ flex: 1 }}>{linked.post ? 'The post you opened' : 'This post is no longer available, or it’s in a private circle.'}</T><T kind="strong" color={C.primary} accessibilityRole="button" onPress={unlink}>Close</T></View>}
          {linked?.post && <PostCard post={linked.post} onPatch={(_, change) => setLinked(l => l && { post: { ...l.post, ...change } })} onHide={unlink} />}
        </View>} />
      <Sheet open={sheet === 'topic'} onClose={() => setSheet(null)} title="Pick a topic">
        <Field label="Search topics" value={find} onChangeText={setFind} autoCorrect={false} style={{ marginBottom: 14 }} />
        <Chips>{CIRCLE_TOPICS.filter(t => t.toLowerCase().includes(q)).map(t => <Chip key={t} label={t} onPress={() => { setTopic(t); setSheet(null); }} />)}</Chips>
        {!CIRCLE_TOPICS.some(t => t.toLowerCase().includes(q)) && <T kind="small">{`No topic matches “${find.trim()}”`}</T>}
      </Sheet>
      <ComposeSheet open={sheet === 'write'} circles={mine.groups} onClose={() => setSheet(null)} onPosted={posted} onNeedProfile={() => setSheet('finish')} />
      <FinishSheet person={sheet === 'finish' ? { before: 'Before you post' } : null} onClose={() => setSheet(null)} onReady={write} />
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 20, paddingRight: 16, height: 54 }, dot: { position: 'absolute', top: 9, right: 10, width: 11, height: 11, borderRadius: 6, backgroundColor: C.apricot, borderWidth: 2, borderColor: '#fff' },
  strip: { paddingHorizontal: 16, gap: 9, paddingVertical: 8 }, circle: { flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: 1.5, borderColor: C.border, borderRadius: 15, paddingHorizontal: 11, minHeight: 48 }, circleName: { maxWidth: 170 },
  modeRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: C.border, paddingRight: 10 }, modes: { paddingHorizontal: 20, gap: 18, alignItems: 'center' }, mode: { minHeight: 48, justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  topic: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.primary, borderRadius: 16, paddingHorizontal: 12, minHeight: 32 }, linked: { flexDirection: 'row', gap: 12, backgroundColor: C.primaryLight, paddingHorizontal: 20, paddingVertical: 12 },
});
