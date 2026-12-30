import React, { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api, { messageOf, SITE } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Empty, Loading } from '../../ui';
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
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      {step === 'connect'
        ? <Empty title="Connect an account first" text="To finish joining, connect LinkedIn or a work email on our website, then come back here." action="Open the website" onPress={() => Linking.openURL(`${SITE}/onboarding`)} />
        : problem ? <Empty title="We couldn’t load your profile" text={problem} action="Try again" onPress={load} /> : <Loading />}
      {(problem || step === 'connect') && <View style={{ padding: 22 }}>{step === 'connect' && <Button label="I’ve connected it" onPress={load} />}<Button label="Sign out" kind="quiet" onPress={logout} /></View>}
    </SafeAreaView>
  );
}
