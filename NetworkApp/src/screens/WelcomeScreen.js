import React from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../ui';
import AnimatedLogo from '../ui/AnimatedLogo';

export default function WelcomeScreen({ navigation }) {
  return (
    <LinearGradient colors={['#FFF1E5', '#FFFAF6', '#FFFFFF']} locations={[0, 0.5, 0.85]} style={{ flex: 1 }}>
      <SafeAreaView style={{ flex: 1, paddingHorizontal: 22 }}>
        <View style={s.middle}>
          <AnimatedLogo />
        </View>
        <Button label="Join free" onPress={() => navigation.navigate('Join')} />
        <Button label="I already have an account" kind="quiet" onPress={() => navigation.navigate('SignIn')} style={{ marginTop: 6, marginBottom: 6 }} />
      </SafeAreaView>
    </LinearGradient>
  );
}
const s = StyleSheet.create({
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
