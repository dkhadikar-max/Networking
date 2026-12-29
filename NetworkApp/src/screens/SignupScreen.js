import React, { useState } from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet, ScrollView, Linking } from 'react-native';
import { C } from '../utils/theme';

export const SIGNUP_URL = 'https://buildyournetwork.online/signup';

// Joining happens on the website: it confirms the email address or uses Google or LinkedIn, and records the
// member's agreement to the terms. The server no longer accepts a name and password from here.
export default function SignupScreen({ navigation }) {
  const [err, setErr] = useState('');

  async function openSignup() {
    setErr('');
    try { await Linking.openURL(SIGNUP_URL); }
    catch { setErr('We could not open your browser. Go to buildyournetwork.online/signup to join.'); }
  }

  return (
    <View style={s.wrap}>
      <ScrollView contentContainerStyle={s.inner}>

        {/* Brand mark */}
        <View style={s.brandWrap}>
          <Image source={require('../../assets/icon.png')} style={s.brandLogo} accessibilityLabel="Build Your Network" />
          <Text style={s.brandName}>Build Your Network</Text>
          <Text style={s.brandTag}>Connect with high-intent professionals</Text>
        </View>

        <View style={s.card}>
          <Text style={s.heading}>Create your account</Text>
          <Text style={s.sub}>You join on our website, then sign in here.</Text>

          <Text style={s.step}>1. Join on the website and finish your profile.</Text>
          <Text style={s.step}>2. Come back to the app and sign in with your email and password.</Text>
          <Text style={s.note}>
            Joined with Google or LinkedIn? You have no password yet. Choose “Forgot password?” on the sign-in screen to set one.
          </Text>

          {!!err && (
            <View style={s.errBox}>
              <Text style={s.errTxt}>{err}</Text>
            </View>
          )}

          <TouchableOpacity style={s.btn} onPress={openSignup} activeOpacity={0.85} accessibilityRole="link">
            <Text style={s.btnTxt}>Join on the website</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={s.switchRow} onPress={() => navigation.navigate('Login')}>
          <Text style={s.switchTxt}>Already a member? </Text>
          <Text style={s.switchLink}>Sign in →</Text>
        </TouchableOpacity>

      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  wrap:        { flex: 1, backgroundColor: C.bg },
  inner:       { flexGrow: 1, justifyContent: 'center', padding: 24, paddingTop: 60 },

  brandWrap:   { alignItems: 'center', marginBottom: 32 },
  brandLogo:   { width: 72, height: 72, borderRadius: 16 },
  brandName:   { fontSize: 20, color: C.text, fontWeight: '700', marginTop: 12, marginBottom: 4, letterSpacing: -0.3 },
  brandTag:    { fontSize: 13, color: C.sub },

  card:        { backgroundColor: C.card, borderRadius: 16, padding: 24, borderWidth: 1, borderColor: C.border, marginBottom: 24,
                 shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 3 },
  heading:     { fontSize: 20, color: C.text, fontWeight: '700', marginBottom: 4 },
  sub:         { fontSize: 13, color: C.sub, marginBottom: 24 },
  step:        { fontSize: 14, color: C.text, lineHeight: 21, marginBottom: 10 },
  note:        { fontSize: 13, color: C.sub, lineHeight: 19, marginTop: 6, marginBottom: 16 },

  errBox:      { backgroundColor: 'rgba(239,68,68,0.08)', borderRadius: 10, padding: 12, marginBottom: 16, borderWidth: 1, borderColor: 'rgba(239,68,68,0.2)' },
  errTxt:      { color: C.danger, fontSize: 13, lineHeight: 18 },

  btn:         { backgroundColor: C.primary, borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 4, marginBottom: 4, minHeight: 52 },
  btnTxt:      { color: '#fff', fontSize: 15, fontWeight: '700' },

  switchRow:   { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  switchTxt:   { color: C.sub, fontSize: 14 },
  switchLink:  { color: C.primary, fontSize: 14, fontWeight: '600' },
});
