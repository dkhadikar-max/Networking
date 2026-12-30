import React from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Line } from 'react-native-svg';
import { Button, T } from '../ui';
import { Logo } from '../ui/icons';
import { C, F } from '../utils/theme';

// What BYN does, shown rather than told: two people whose words answer each other, and the line between them.
function Side({ who, label, words, align, tone }) {
  return (
    <View style={[s.side, align, { backgroundColor: tone }]}>
      <T kind="small" color={C.text} style={{ fontFamily: F.semi }}>{who}</T>
      <T kind="small" style={{ marginTop: 8 }}>{label}</T>
      <T style={s.words}>{words}</T>
    </View>
  );
}

export default function WelcomeScreen({ navigation }) {
  return (
    <LinearGradient colors={['#FFE3CF', '#FFF6EE', '#FFFFFF']} locations={[0, 0.45, 0.8]} style={{ flex: 1 }}>
      <SafeAreaView style={{ flex: 1, paddingHorizontal: 22 }}>
        <View style={s.brand}><Logo size={34} /><T kind="strong">Build Your Network</T></View>
        <View style={s.scene} accessible accessibilityLabel="An example. Meera would like to meet someone who can sell to clinics. Tomas is good at selling to hospitals.">
          <Side who="Meera" label="Would like to meet" words="someone who can sell to clinics" align={s.left} tone="#fff" />
          <Svg width={90} height={64} style={s.thread}><Line x1="14" y1="8" x2="76" y2="56" stroke={C.primary} strokeWidth="2.5" /><Circle cx="14" cy="8" r="7" fill={C.apricot} /><Circle cx="76" cy="56" r="7" fill={C.primary} /></Svg>
          <Side who="Tomas" label="Good at" words="selling to hospitals" align={s.right} tone={C.primaryLight} />
        </View>
        <T kind="title" style={{ fontSize: 33, lineHeight: 38 }}>Say who you’d like to meet. We’ll find them.</T>
        <T color={C.sub} style={{ marginTop: 10, marginBottom: 24 }}>For founders, freelancers, investors and people looking for work or advice.</T>
        <Button label="Join free" onPress={() => navigation.navigate('Join')} />
        <Button label="I already have an account" kind="quiet" onPress={() => navigation.navigate('SignIn')} style={{ marginTop: 6, marginBottom: 6 }} />
      </SafeAreaView>
    </LinearGradient>
  );
}
const s = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 14 },
  scene: { flex: 1, justifyContent: 'center', minHeight: 250 },
  side: { width: '72%', borderRadius: 22, padding: 16, borderWidth: 1, borderColor: 'rgba(15,23,42,0.06)' },
  left: { alignSelf: 'flex-start', borderBottomLeftRadius: 6 }, right: { alignSelf: 'flex-end', borderBottomRightRadius: 6 },
  words: { fontFamily: F.bold, fontSize: 19, lineHeight: 24, letterSpacing: -0.2 }, thread: { alignSelf: 'center', marginVertical: 3 },
});
