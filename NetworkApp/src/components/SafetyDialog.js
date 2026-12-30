import React from 'react';
import {
  View, Text, Modal, ScrollView, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F } from '../utils/theme';

// The bottom sheet used for report, block and delete account. It can't be dismissed while `busy`.
export default function SafetyDialog({ title, busy, onClose, children }) {
  const insets = useSafeAreaInsets();
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={s.fill} behavior="padding">
        <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={close} accessibilityLabel="Close" />
        <View style={[s.sheet, { paddingBottom: 20 + insets.bottom }]}>
          <ScrollView keyboardShouldPersistTaps="handled" bounces={false}>
            <Text style={s.title} accessibilityRole="header">{title}</Text>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// kind: 'quiet' | 'danger' (red text) | 'dangerSolid' | 'primary'
export function DialogButton({ label, kind = 'quiet', onPress, disabled, busy }) {
  const solid = kind === 'dangerSolid' || kind === 'primary';
  return (
    <TouchableOpacity
      style={[s.btn, kind === 'dangerSolid' && s.btnDanger, kind === 'primary' && s.btnPrimary, (disabled || busy) && s.btnOff]}
      onPress={onPress} disabled={disabled || busy}
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!(disabled || busy) }}>
      {busy
        ? <ActivityIndicator color={solid ? '#fff' : C.primary} size="small" />
        : <Text style={[s.btnTxt, kind === 'danger' && { color: DANGER }, solid && { color: '#fff' }]}>{label}</Text>}
    </TouchableOpacity>
  );
}

export const DialogText   = ({ children }) => <Text style={s.body}>{children}</Text>;
export const DialogBullet = ({ children }) => (
  <View style={s.bulletRow}><Text style={s.body}>•</Text><Text style={[s.body, { flex: 1 }]}>{children}</Text></View>
);
export const DialogError  = ({ children }) => <Text style={s.error} accessibilityRole="alert">{children}</Text>;

const DANGER = '#B91C1C'; // the theme's red is too light to read as small text

const s = StyleSheet.create({
  fill:       { flex: 1, justifyContent: 'flex-end' },
  backdrop:   { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet:      { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxHeight: '88%' },
  title:      { fontSize: 19, fontFamily: F.bold, color: C.text, marginBottom: 14 },
  body:       { fontSize: 14, fontFamily: F.body, lineHeight: 21, color: '#4B5563', marginBottom: 8 },
  bulletRow:  { flexDirection: 'row', gap: 8 },
  error:      { fontSize: 14, fontFamily: F.body, lineHeight: 20, color: DANGER, marginBottom: 10 },
  btn:        { minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: C.border2, justifyContent: 'center', alignItems: 'center', marginTop: 8, paddingHorizontal: 16 },
  btnPrimary: { backgroundColor: C.primary, borderColor: C.primary },
  btnDanger:  { backgroundColor: DANGER, borderColor: DANGER },
  btnOff:     { opacity: 0.45 },
  btnTxt:     { fontSize: 15, fontFamily: F.semi, color: C.text },
});
