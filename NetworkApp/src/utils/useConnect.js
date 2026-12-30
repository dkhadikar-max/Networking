import React, { useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import api, { messageOf } from './api';
import { useAuth } from '../context/AuthContext';
import { say } from '../ui';
import { countBadges } from './badges';
import { canConnect } from './words';
import { FinishSheet } from '../screens/discover/sheets';
import MatchScreen from '../screens/discover/MatchScreen';

// Connect with someone from anywhere outside the Discover cards. Render `overlays`; `onSent(person, match)` follows a success.
export default function useConnect(onSent) {
  const { user, askToNotify, refreshUser } = useAuth(), navigation = useNavigation();
  const [busy, setBusy] = useState(null), [finishFor, setFinishFor] = useState(null), [match, setMatch] = useState(null);
  async function send(person) {
    setBusy(person.id);
    try {
      const { data } = await api.post('/api/connect', { userId: person.id });
      if (data.match) { setMatch({ ...person, connectionId: data.connectionId }); countBadges(); } else { say('Sent. You’ll hear if they connect back.'); askToNotify(); }
      onSent?.(person, !!data.match);
    } catch (e) {
      if (e.response?.data?.code === 'PROFILE_INCOMPLETE') { await refreshUser().catch(() => {}); setFinishFor(person); } else say(messageOf(e));
    } finally { setBusy(null); }
  }
  const connect = person => (canConnect(user) ? send(person) : setFinishFor(person));
  const overlays = (
    <>
      <FinishSheet person={finishFor} onClose={() => setFinishFor(null)} onReady={person => { setFinishFor(null); send(person); }} />
      <MatchScreen match={match} me={user} onClose={() => { setMatch(null); askToNotify(); }} onChat={draft => { const m = match; setMatch(null); navigation.navigate('Chat', { id: m.connectionId, person: m, draft }); }} />
    </>
  );
  return { connect, busy, overlays };
}
