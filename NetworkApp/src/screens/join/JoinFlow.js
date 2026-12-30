import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Empty, FormScreen, Loading } from '../../ui';
import Accounts from '../me/Accounts';
import { C } from '../../utils/theme';
import GoalScreen from './GoalScreen';
import CardScreen from './CardScreen';

// Goal, then card. The server says where they got to, so closing the app halfway loses nothing.
export default function JoinFlow() {
  const { user, refreshUser, logout } = useAuth();
  const [step, setStep] = useState(null); // goal | card | connect
  const [problem, setProblem] = useState('');

  // `saved`: the profile a step has just saved, which this render doesn't have yet.
  const load = useCallback(async saved => {
    const me = saved?.id ? saved : user;
    setProblem('');
    try {
      const { data } = await api.get('/api/onboarding/stage');
      if (data.stage === 'complete') { await refreshUser(); return; }
      // Joining needs a birthday and who they'd like to meet, both asked with the goal.
      setStep(data.stage !== 'profile' || !me?.birth_date || !me?.currently_exploring?.trim() ? 'goal' : data.proof_missing ? 'connect' : 'card');
    } catch (e) { setProblem(messageOf(e)); }
  }, [user, refreshUser]);
  useEffect(() => { load(); }, []); // once: later steps move on by themselves

  if (step === 'goal') return <GoalScreen onDone={load} />;
  if (step === 'card') return <CardScreen onBack={() => setStep('goal')} onMissingGoal={() => setStep('goal')} />;
  if (step === 'connect') return (
    <FormScreen title="Show that you’re you" intro="Connect one of these so people know who they’re talking to." action={<Button label="Sign out" kind="quiet" onPress={logout} />}>
      <Accounts onChange={d => { if (Object.values(d.accounts ?? {}).some(a => a.connected)) load(); }} />
    </FormScreen>);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      {problem ? <Empty title="We couldn’t load your profile" text={problem} action="Try again" onPress={load} /> : <Loading />}
      {!!problem && <View style={{ padding: 22 }}><Button label="Sign out" kind="quiet" onPress={logout} /></View>}
    </SafeAreaView>
  );
}
