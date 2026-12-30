import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Empty, IconButton, Loading, say, T } from '../../ui';
import { IconFilters } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { canConnect } from '../../utils/words';
import { isBlocked } from '../../utils/blocked';
import { countBadges } from '../../utils/badges';
import { onDecision } from '../../utils/decisions';
import PersonCard from './PersonCard';
import MatchScreen from './MatchScreen';
import { WelcomeSheet } from '../me/smallSheets';
import { filterCount, FilterSheet, FinishSheet, NO_FILTERS } from './sheets';

const PAGE = 10;

function query(f, goal) {
  const q = [`limit=${PAGE}`];
  if (goal) q.push(`intent=${encodeURIComponent(goal)}`);
  if (f.sort === 'recent') q.push('sort=recent');
  if (f.where === 'remote') q.push('remote=true');
  if (f.where === 'worldwide') q.push('worldwide=true');
  if (f.where === 'nearby' && f.radius) q.push(`radius=${f.radius}`);
  return q.join('&');
}

// Always from the start: the server leaves out everyone already decided on.
async function fetchPeople(f) {
  const answers = await Promise.all((f.goals.length ? f.goals : [null]).map(g => api.get(`/api/discover?${query(f, g)}`).then(r => r.data)));
  const seen = new Set(), all = answers.flatMap(a => a.profiles ?? []).filter(p => !seen.has(p.id) && seen.add(p.id));
  const unseen = all.filter(p => !p.skipped_before), people = unseen.length ? unseen : all; // one goal can run out of new people first
  if (answers.length > 1) people.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
  return { people, last: answers.every(a => (a.profiles ?? []).length < PAGE), left: answers.find(a => a.remaining != null)?.remaining ?? null };
}

export default function DiscoverScreen({ navigation }) {
  const { user, askToNotify, refreshUser } = useAuth();
  const [people, setPeople] = useState([]), [state, setState] = useState('loading'); // loading | ready | error | limit
  const [problem, setProblem] = useState(''), [filters, setFilters] = useState(NO_FILTERS), [showFilters, setShowFilters] = useState(false);
  const [finishFor, setFinishFor] = useState(null), [match, setMatch] = useState(null), [today, setToday] = useState(null);
  useEffect(() => { api.get('/api/discover/daily-signal').then(r => { if (r.data.count > 0) setToday(r.data); }, () => {}); }, []);
  const card = useRef(null), decided = useRef(new Set()), saving = useRef(new Set()), last = useRef(false), again = useRef(false), told = useRef({}), busy = useRef(false), applied = useRef(filters);

  const load = useCallback(async fresh => {
    if (busy.current && !fresh) return;
    const mine = busy.current = {}; // a newer load wins over an older one still on its way
    if (fresh) setState('loading');
    try {
      // Skipped people only come back once the server knows every decision made here.
      if (fresh) await Promise.allSettled([...saving.current]);
      const r = await fetchPeople(applied.current);
      if (busy.current !== mine) return;
      last.current = r.last;
      const next = r.people.filter(p => !decided.current.has(p.id) && !isBlocked(p.id));
      setPeople(old => (fresh ? next : [...old, ...next.filter(p => !old.some(o => o.id === p.id))]));
      setState(r.left === 0 ? 'limit' : 'ready');
      if (!told.current.again && next[0]?.skipped_before) { told.current.again = true; say('You’ve seen everyone new. These are people you skipped a while ago.'); }
    } catch (e) {
      if (busy.current !== mine) return;
      if (fresh) { setProblem(messageOf(e)); setState('error'); }
    } finally { if (busy.current === mine) busy.current = null; }
  }, []);
  useEffect(() => { load(true); }, [load]);

  // Out of cards: look once more before saying so.
  useEffect(() => {
    if (people.length || state !== 'ready' || !again.current) return;
    again.current = false;
    load(true);
  }, [people.length, state, load]);

  // Blocked or decided on from their own page.
  useFocusEffect(useCallback(() => { setPeople(old => (old.some(p => isBlocked(p.id)) ? old.filter(p => !isBlocked(p.id)) : old)); }, []));

  const whileSaving = request => { saving.current.add(request); const done = () => saving.current.delete(request); request.then(done, done); return request; };
  const drop = useCallback(person => {
    decided.current.add(person.id);
    again.current = true;
    setPeople(old => { const rest = old.filter(p => p.id !== person.id); if (rest.length <= 3 && !last.current) setTimeout(() => load(false), 0); return rest; });
  }, [load]);

  const skip = useCallback(person => { whileSaving(api.post('/api/skip', { targetId: person.id })).catch(() => {}); drop(person); }, [drop]);
  const offerNotify = useCallback(() => { if (!told.current.notify) { told.current.notify = true; askToNotify(); } }, [askToNotify]);
  const connect = useCallback(async person => {
    const request = whileSaving(api.post('/api/connect', { userId: person.id }));
    drop(person);
    try {
      const { data } = await request;
      if (data.match) { setMatch({ ...person, connectionId: data.connectionId }); countBadges(); return; } // Android's question would cover it
      if (!told.current.sent) { told.current.sent = true; say('Sent. You’ll hear if they connect back.'); }
      offerNotify(); // now there's something to hear about
    } catch (e) {
      const code = e.response?.data?.code;
      decided.current.delete(person.id);
      if (code === 'SWIPE_LIMIT') { setPeople([]); setState('limit'); return; }
      setPeople(old => [person, ...old.filter(p => p.id !== person.id)]);
      if (code === 'PROFILE_INCOMPLETE') { await refreshUser().catch(() => {}); setFinishFor(person); } else say(messageOf(e));
    }
  }, [drop, offerNotify, refreshUser]);
  useEffect(() => onDecision((person, yes) => (yes ? connect(person) : skip(person))), [connect, skip]);

  const current = people[0], count = filterCount(filters);
  const mayConnect = () => { if (canConnect(user)) return true; setFinishFor(current); return false; };
  const apply = f => { applied.current = f; setFilters(f); setShowFilters(false); setPeople([]); load(true); };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={s.top}>
        <T kind="title" style={{ fontSize: 26, lineHeight: 32 }}>Discover</T>
        {today && <T kind="small" numberOfLines={1} style={{ flex: 1, textAlign: 'right', marginHorizontal: 8 }}>{`${today.count} active${today.city ? ` near ${today.city.split(',')[0]}` : ''} today`}</T>}
        <IconButton label={count ? `Filters, ${count} on` : 'Filters'} onPress={() => setShowFilters(true)}><IconFilters size={24} />{count > 0 && <View style={s.count}><T kind="small" color="#fff" style={s.countText}>{count}</T></View>}</IconButton>
      </View>
      {state === 'loading' && !current ? <Loading />
        : state === 'error' && !current ? <Empty title="We couldn’t load people" text={problem} action="Try again" onPress={() => load(true)} />
        : state === 'limit' && !current ? <Empty title="That’s everyone for today" text={user?.premium ? 'You’ve used today’s 200 connects. You get 200 more tomorrow.' : 'You’ve used today’s 30 connects. You get 30 more tomorrow.'} action="Go to your chats" onPress={() => navigation.navigate('Chats')} />
        : !current ? <Empty title="You’ve seen everyone for now" text={count ? 'Clear your filters to see more people.' : 'New members join every week. Check back soon.'} action={count ? 'Clear filters' : 'Look again'} onPress={() => (count ? apply(NO_FILTERS) : load(true))} />
        : (
          <View style={{ flex: 1, paddingHorizontal: 12 }}>
            <View style={{ flex: 1 }}>
              {people.slice(0, 2).reverse().map(p => {
                const top = p.id === current.id;
                return <PersonCard key={p.id} ref={top ? card : null} top={top} person={p} mayConnect={mayConnect} onOpen={() => navigation.navigate('Person', { id: p.id, person: p, deciding: true })} onDecide={yes => (yes ? connect(p) : skip(p))} />;
              })}
            </View>
            <View style={s.actions}>
              <Button label="Skip" kind="line" onPress={() => card.current?.skip()} style={{ flex: 1 }} />
              <Button label="Connect" onPress={() => card.current?.connect()} style={{ flex: 1.7 }} />
            </View>
          </View>
        )}
      <FilterSheet open={showFilters} value={filters} premium={user?.premium} onClose={() => setShowFilters(false)} onApply={apply} />
      <FinishSheet person={finishFor} onClose={() => setFinishFor(null)} onReady={person => { setFinishFor(null); connect(person); }} />
      <MatchScreen match={match} me={user} onClose={() => { setMatch(null); offerNotify(); }} onChat={draft => { const m = match; setMatch(null); navigation.navigate('Chat', { id: m.connectionId, person: m, draft }); }} />
      <WelcomeSheet />
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 12, height: 54 },
  count: { position: 'absolute', top: 2, right: 0, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }, countText: { fontFamily: F.bold, fontSize: 11, lineHeight: 14 },
  actions: { flexDirection: 'row', gap: 10, paddingVertical: 12 },
});
