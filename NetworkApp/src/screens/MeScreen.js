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
import { IconNext } from '../ui/icons';
import { C, F } from '../utils/theme';
import { workLine } from '../utils/words';

const Row = ({ label, onPress, danger }) => <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]}><T color={danger ? C.danger : C.text} style={{ fontFamily: F.medium }}>{label}</T>{!danger && <IconNext size={18} color={C.dim} />}</Pressable>;

export default function MeScreen() {
  const { user, refreshUser, logout } = useAuth();
  const [deleting, setDeleting] = useState(false), [leaving, setLeaving] = useState(false);
  useFocusEffect(useCallback(() => { refreshUser().catch(() => {}); }, [refreshUser]));
  const page = path => () => Linking.openURL(path.startsWith('mailto:') ? path : SITE + path);
  if (!user) return null;
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <T kind="title" style={{ fontSize: 26, lineHeight: 32, paddingHorizontal: 20, paddingVertical: 11 }}>Your profile</T>
        <PersonPhoto photos={user.photos} name={user.name} style={s.photo}>
          <T kind="title" color="#fff" style={{ fontSize: 27, lineHeight: 32 }}>{user.name}</T>
          {!!workLine(user) && <T color="#fff" style={{ fontFamily: F.semi }}>{workLine(user)}</T>}
        </PersonPhoto>
        <View style={{ paddingHorizontal: 22 }}>
          {!!user.currently_exploring && <View style={{ marginTop: 18 }}><T kind="small">Would like to meet</T><T style={s.headline}>{user.currently_exploring}</T></View>}
          {!!user.working_on && <T color={C.sub} style={{ marginTop: 6 }}>{`Working on ${user.working_on}`}</T>}
          <T kind="small" style={{ marginTop: 10 }}>{`Trust score ${user.trust_score ?? 0}`}</T>
          <View style={{ marginTop: 26 }}>
            <Row label="Get help" onPress={page('mailto:support@buildyournetwork.online')} />
            <Row label="Terms of Service" onPress={page('/terms')} />
            <Row label="Privacy Policy" onPress={page('/privacy')} />
            <Row label="Sign out" onPress={() => setLeaving(true)} />
            <Row label="Delete account" danger onPress={() => setDeleting(true)} />
          </View>
          <T kind="small" color={C.dim} style={{ marginTop: 20 }}>{`Version ${Constants.expoConfig?.version ?? ''}`}</T>
        </View>
      </ScrollView>
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Sign out?" footer={<Button label="Sign out" onPress={logout} style={{ marginTop: 16 }} />}><T>You’ll need a new code from your email to sign back in.</T></Sheet>
      {deleting && <DeleteAccountDialog onClose={() => setDeleting(false)} />}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  photo: { aspectRatio: 1, marginHorizontal: 12, borderRadius: 28 }, headline: { fontFamily: F.bold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3, marginTop: 1 },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
});
