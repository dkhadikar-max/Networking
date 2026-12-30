import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F } from '../utils/theme';
import { IconBack, IconCheck, IconClose } from './icons';

export function T({ kind = 'body', color, style, children, ...rest }) {
  return <Text style={[t.base, t[kind], color && { color }, style]} maxFontSizeMultiplier={1.4} {...rest}>{children}</Text>;
}

// Keeps what's inside above the keyboard. Switched off with the keyboard: React Native otherwise leaves a gap as tall
// as the phone's navigation bar once it closes.
export function KeyboardRoom({ style, children }) {
  const [on, setOn] = useState(() => Keyboard.isVisible());
  useEffect(() => { const subs = [Keyboard.addListener('keyboardDidShow', () => setOn(true)), Keyboard.addListener('keyboardDidHide', () => setOn(false))]; return () => subs.forEach(x => x.remove()); }, []);
  return <KeyboardAvoidingView style={[{ flex: 1 }, style]} behavior="padding" enabled={on}>{children}</KeyboardAvoidingView>;
}

// kind: solid (the one thing to do), line, quiet (text only), danger. ink: the label's colour on an unusual background.
export function Button({ label, onPress, kind = 'solid', disabled, busy, icon, style, ink }) {
  const off = disabled || busy;
  const color = ink ?? (kind === 'solid' ? '#fff' : kind === 'danger' ? C.danger : kind === 'quiet' ? C.primary : C.text);
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => [b.box, b[kind], pressed && { opacity: 0.85, transform: [{ scale: 0.985 }] }, disabled && { opacity: 0.45 }, style]}>
      {busy ? <ActivityIndicator color={color} /> : <>{icon}<Text style={[b.label, { color }]} maxFontSizeMultiplier={1.3} numberOfLines={1}>{label}</Text></>}
    </Pressable>
  );
}

export const Field = React.forwardRef(function Field({ label, help, note, error, style, multiline, ...input }, ref) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[{ marginBottom: 22 }, style]}>
      <View style={f.top}><T kind="label">{label}</T>{!!note && <T kind="small" color={C.dim}>{note}</T>}</View>
      {!!help && <T kind="small" style={{ marginBottom: 8 }}>{help}</T>}
      <TextInput ref={ref} accessibilityLabel={label} placeholderTextColor={C.dim} multiline={multiline} maxFontSizeMultiplier={1.4}
        {...input} onFocus={e => { setFocused(true); input.onFocus?.(e); }} onBlur={e => { setFocused(false); input.onBlur?.(e); }}
        style={[f.input, multiline && { minHeight: 84, textAlignVertical: 'top' }, focused && f.focused, error && { borderColor: C.warn }]} />
      {!!error && <ErrorText>{error}</ErrorText>}
    </View>
  );
});

export const ErrorText = ({ children, style }) => <T kind="small" color={C.warn} style={[{ marginTop: 6 }, style]} accessibilityRole="alert">{children}</T>;

export function Chip({ label, on, onPress, disabled }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked: !!on, disabled: !!disabled }} accessibilityLabel={label}
      style={({ pressed }) => [c.chip, on && c.on, pressed && { opacity: 0.8 }]}>
      {on && <IconCheck size={14} color="#fff" />}
      <Text style={[c.label, on && { color: '#fff' }]} maxFontSizeMultiplier={1.3}>{label}</Text>
    </Pressable>
  );
}
export const Chips = ({ children }) => <View style={c.row}>{children}</View>;

export function Avatar({ uri, name, size = 48 }) {
  const [failed, setFailed] = useState(null);
  const initials = (name || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (uri && failed !== uri) return <Image source={{ uri }} style={[box, { backgroundColor: C.primaryLight }]} onError={() => setFailed(uri)} accessibilityIgnoresInvertColors />;
  return <View style={[box, { backgroundColor: C.primaryLight, alignItems: 'center', justifyContent: 'center' }]}><Text style={{ fontFamily: F.bold, color: C.primary, fontSize: size * 0.36 }} allowFontScaling={false}>{initials}</Text></View>;
}

export function IconButton({ label, onPress, children, style }) {
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={({ pressed }) => [{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.6 }, style]}>{children}</Pressable>;
}

export function Tick({ on, onPress, label, disabled, children }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked: !!on, disabled: !!disabled }} accessibilityLabel={label} style={[c.tickRow, disabled && { opacity: 0.5 }]}>
      <View style={[c.tick, on && { backgroundColor: C.primary, borderColor: C.primary }]}>{on && <IconCheck size={16} color="#fff" />}</View>
      <T style={{ flex: 1 }}>{children ?? label}</T>
    </Pressable>
  );
}

// The top of a page you can go back from.
export const Bar = ({ title, onBack, children }) => <View style={[p.bar, { justifyContent: 'flex-start', gap: 4 }]}><IconButton label="Back" onPress={onBack}><IconBack /></IconButton><T kind="heading" numberOfLines={1} style={{ flex: 1 }}>{title}</T>{children}</View>;

// A page with one main action at the bottom. The action rides above the keyboard, so it and the box being typed in
// are always in view.
export function FormScreen({ onBack, step, title, intro, children, action, scrollRef }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <KeyboardRoom>
        <View style={p.bar}>
          {onBack ? <IconButton label="Back" onPress={onBack}><IconBack /></IconButton> : <View style={{ width: 44 }} />}
          {step ? <View style={p.steps} accessibilityLabel={`Step ${step[0]} of ${step[1]}`}>{Array.from({ length: step[1] }, (_, i) => <View key={i} style={[p.step, i < step[0] && { backgroundColor: C.primary }]} />)}</View> : null}
          <View style={{ width: 44 }} />
        </View>
        <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={p.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <T kind="title">{title}</T>
          {!!intro && <T style={{ marginTop: 8, marginBottom: 26 }} color={C.sub}>{intro}</T>}
          {children}
        </ScrollView>
        {!!action && <View style={p.action}>{action}</View>}
      </KeyboardRoom>
    </SafeAreaView>
  );
}

export function Sheet({ open, onClose, title, children, footer }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardRoom style={{ justifyContent: 'flex-end' }}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close"><View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.5)' }} /></Pressable>
        <View style={[p.sheet, { paddingBottom: insets.bottom + 16, marginTop: insets.top + 24 }]} accessibilityViewIsModal>
          <View style={p.sheetTop}><T kind="heading" style={{ flex: 1 }}>{title}</T><IconButton label="Close" onPress={onClose} style={{ marginRight: -10 }}><IconClose size={20} color={C.sub} /></IconButton></View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }}>{children}</ScrollView>
          {footer}
        </View>
      </KeyboardRoom>
    </Modal>
  );
}

// A short message that goes by itself. One at a time, from anywhere: say('Saved').
let speak = null;
export const say = text => speak?.(text);
export function Messages() {
  const [text, setText] = useState('');
  const insets = useSafeAreaInsets();
  useEffect(() => { speak = setText; return () => { speak = null; }; }, []);
  useEffect(() => { if (!text) return; const id = setTimeout(() => setText(''), 4200); return () => clearTimeout(id); }, [text]);
  if (!text) return null;
  return <Pressable onPress={() => setText('')} style={[p.toast, { top: insets.top + 10 }]} accessibilityLiveRegion="polite"><T color="#fff" style={{ fontFamily: F.medium }}>{text}</T></Pressable>;
}

export function Empty({ title, text, action, onPress }) {
  return <View style={p.empty}><T kind="heading" style={{ textAlign: 'center' }}>{title}</T><T color={C.sub} style={{ textAlign: 'center', marginTop: 8, marginBottom: 22 }}>{text}</T>{!!action && <Button label={action} onPress={onPress} kind="line" style={{ minWidth: 200 }} />}</View>;
}
export const Loading = () => <View style={p.empty} accessibilityLabel="Loading"><ActivityIndicator size="large" color={C.primary} /></View>;

const t = StyleSheet.create({
  base: { fontFamily: F.body, fontSize: 16, lineHeight: 23, color: C.text },
  body: {}, title: { fontFamily: F.heavy, fontSize: 30, lineHeight: 35, letterSpacing: -0.6 }, heading: { fontFamily: F.bold, fontSize: 21, lineHeight: 27, letterSpacing: -0.3 },
  label: { fontFamily: F.semi, fontSize: 15.5, lineHeight: 21, marginBottom: 6 }, small: { fontSize: 13.5, lineHeight: 19, color: C.sub }, strong: { fontFamily: F.semi },
});
const b = StyleSheet.create({
  box: { minHeight: 54, borderRadius: 27, paddingHorizontal: 22, flexDirection: 'row', gap: 9, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: F.bold, fontSize: 16.5 }, solid: { backgroundColor: C.primary }, line: { borderWidth: 1.5, borderColor: C.border2, backgroundColor: '#fff' }, danger: { borderWidth: 1.5, borderColor: '#F0C2BC', backgroundColor: '#fff' }, quiet: { minHeight: 46 },
});
const f = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  input: { minHeight: 54, borderRadius: 14, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.sunk, paddingHorizontal: 15, paddingVertical: 13, fontFamily: F.body, fontSize: 16.5, color: C.text },
  focused: { borderColor: C.primary, backgroundColor: '#fff' },
});
const c = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  chip: { minHeight: 42, borderRadius: 21, borderWidth: 1.5, borderColor: C.border, paddingHorizontal: 15, flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: '#fff' },
  tickRow: { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 46 }, tick: { width: 26, height: 26, borderRadius: 8, borderWidth: 1.5, borderColor: C.border2, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: C.primary, borderColor: C.primary }, label: { fontFamily: F.semi, fontSize: 14.5, color: C.text },
});
const p = StyleSheet.create({
  bar: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8 },
  steps: { flexDirection: 'row', gap: 6 }, step: { width: 34, height: 5, borderRadius: 3, backgroundColor: C.border },
  body: { paddingHorizontal: 22, paddingTop: 10, paddingBottom: 28 },
  action: { paddingHorizontal: 22, paddingTop: 10, paddingBottom: 12, backgroundColor: C.bg },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 22, paddingTop: 16, flexShrink: 1 },
  sheetTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  toast: { position: 'absolute', left: 14, right: 14, backgroundColor: C.text, borderRadius: 16, paddingHorizontal: 18, paddingVertical: 13, zIndex: 50, elevation: 8 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
});
