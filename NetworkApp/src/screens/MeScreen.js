import React, { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { SITE } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import DeleteAccountDialog from '../components/DeleteAccountDialog';
import PersonPhoto from '../ui/PersonPhoto';
import { Button, Sheet, T } from '../ui';
import { IconCheck, IconNext } from '../ui/icons';
import Accounts from './me/Accounts';
import { FeedbackSheet, FinishProfileSheet, InviteFriendsSheet, PasswordSheet } from './me/smallSheets';
import { C, F } from '../utils/theme';
import { connectStep, missingAnswers, workLine } from '../utils/words';

const Row = ({ label, onPress, danger }) => <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]}><T color={danger ? C.danger : C.text} style={{ fontFamily: F.medium }}>{label}</T>{!danger && <IconNext size={18} color={C.dim} />}</Pressable>;

export default function MeScreen({ navigation }) {
  const { user, refreshUser, logout } = useAuth();
  const [deleting, setDeleting] = useState(false), [leaving, setLeaving] = useState(false), [sheet, setSheet] = useState(null), [steps, setSteps] = useState(false);
  useFocusEffect(useCallback(() => { refreshUser().catch(() => {}); }, [refreshUser]));
  const page = path => () => Linking.openURL(path.startsWith('mailto:') ? path : SITE + path);
  if (!user) return null;
  const left = missingAnswers(user).length, link = connectStep(user), trust = user.trust_steps ?? [], close = () => setSheet(null);
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={s.top}><T kind="title" style={{ fontSize: 26, lineHeight: 32, flex: 1 }}>Your profile</T><Button label="Edit" onPress={() => navigation.navigate('EditProfile')} style={{ minHeight: 40, paddingHorizontal: 20 }} /></View>
        <PersonPhoto photos={user.photos} name={user.name} style={s.photo}>
          <T kind="title" color="#fff" style={{ fontSize: 27, lineHeight: 32 }}>{user.name}</T>
          {!!workLine(user) && <T color="#fff" style={{ fontFamily: F.semi }}>{workLine(user)}</T>}
        </PersonPhoto>
        <View style={{ paddingHorizontal: 22 }}>
          {!!user.currently_exploring && <View style={{ marginTop: 18 }}><T kind="small">Would like to meet</T><T style={s.headline}>{user.currently_exploring}</T></View>}
          {!!user.working_on && <T color={C.sub} style={{ marginTop: 6 }}>{`Working on ${user.working_on}`}</T>}
          {left > 0 && <Pressable onPress={() => setSheet('finish')} accessibilityRole="button" accessibilityLabel="Finish your profile" style={s.finish}><View style={{ flex: 1 }}><T kind="strong">Finish your profile</T><T kind="small" color={C.text}>{`${left} ${left === 1 ? 'question' : 'questions'} left. The answers tell people why you’re worth talking to.`}</T></View><IconNext size={20} /></Pressable>}
          <View style={s.trust}>
            <Pressable onPress={() => setSteps(v => !v)} disabled={!trust.length} accessibilityRole="button" accessibilityState={{ expanded: steps }} accessibilityLabel={`Trust score ${user.trust_score ?? 0}. What it’s made of`} style={s.trustTop}><T kind="strong" style={{ flex: 1 }}>{`Trust score ${user.trust_score ?? 0}`}</T>{trust.length > 0 && <T kind="strong" color={C.primary}>{steps ? 'Hide' : trust.some(x => !x.done) ? 'Raise it' : 'See why'}</T>}</Pressable>
            {!steps && !!link && <T kind="small">{`${link.label} to add ${link.points} points.`}</T>}
            {steps && [...trust].sort((a, b) => a.done - b.done).map(x => <View key={x.key} style={s.step}><T color={x.done ? C.sub : C.text} style={{ flex: 1 }}>{x.label}</T>{x.done && <IconCheck size={16} color={C.primary} />}<T kind="strong" color={x.done ? C.primary : C.text}>{x.done ? x.points : `+${x.points}`}</T></View>)}
          </View>
          <T kind="heading" style={{ marginTop: 28, marginBottom: 4 }}>Connected accounts</T>
          <Accounts />
          <View style={{ marginTop: 26 }}>
            <Row label="Contact sharing" onPress={() => navigation.navigate('ContactSharing')} />
            <Row label="Notifications" onPress={() => navigation.navigate('Notifications')} />
            <Row label="Invite friends" onPress={() => setSheet('invite')} />
            {user.password_set === false && <Row label="Set a password" onPress={() => setSheet('password')} />}
            <Row label="Give feedback" onPress={() => setSheet('feedback')} />
            <Row label="Get help" onPress={page('mailto:support@buildyournetwork.online')} />
            <Row label="Terms of Service" onPress={page('/terms')} />
            <Row label="Privacy Policy" onPress={page('/privacy')} />
            <Row label="Sign out" onPress={() => setLeaving(true)} />
            <Row label="Delete account" danger onPress={() => setDeleting(true)} />
          </View>
          <T kind="small" color={C.dim} style={{ marginTop: 20 }}>{`Version ${Constants.expoConfig?.version ?? ''}`}</T>
        </View>
      </ScrollView>
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Sign out?" footer={<Button label="Sign out" onPress={logout} style={{ marginTop: 16 }} />}><T>You can sign back in any time, the way you did before.</T></Sheet>
      <FinishProfileSheet open={sheet === 'finish'} onClose={close} /><InviteFriendsSheet open={sheet === 'invite'} onClose={close} /><PasswordSheet open={sheet === 'password'} onClose={close} /><FeedbackSheet open={sheet === 'feedback'} onClose={close} />
      {deleting && <DeleteAccountDialog onClose={() => setDeleting(false)} />}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 16, height: 54 }, finish: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.apricotLight, borderRadius: 18, padding: 16, marginTop: 20 },
  trust: { borderWidth: 1.5, borderColor: C.border, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12, marginTop: 16 }, trustTop: { flexDirection: 'row', alignItems: 'center', minHeight: 32 }, step: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  photo: { aspectRatio: 1, marginHorizontal: 12, borderRadius: 28 }, headline: { fontFamily: F.bold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3, marginTop: 1 },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
});
