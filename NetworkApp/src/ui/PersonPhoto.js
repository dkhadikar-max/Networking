import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { C, F } from '../utils/theme';

// A person's photos, filling the space given. Tap the right or left side for the next or previous one.
export default function PersonPhoto({ photos = [], name, children, style, onTap }) {
  const [at, setAt] = useState(0), [failed, setFailed] = useState({});
  const uri = photos[at], initials = (name || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const many = photos.length > 1;
  const go = step => { const next = at + step; if (many && next >= 0 && next < photos.length) setAt(next); else onTap?.(); };
  return (
    <View style={[{ backgroundColor: C.primary, overflow: 'hidden' }, style]}>
      {uri && !failed[uri]
        ? <Image key={uri} source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setFailed(x => ({ ...x, [uri]: true }))} accessibilityLabel={many ? `Photo ${at + 1} of ${photos.length} of ${name}` : `Photo of ${name}`} />
        : <View style={[StyleSheet.absoluteFill, s.center]}><Text style={s.initials} allowFontScaling={false}>{initials}</Text></View>}
      {many && photos[at + 1] && <Image source={{ uri: photos[at + 1] }} style={{ width: 1, height: 1, opacity: 0, position: 'absolute' }} accessibilityElementsHidden />}
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
        <Pressable style={{ flex: 1 }} onPress={() => go(-1)} accessibilityRole={many ? 'button' : undefined} accessibilityLabel={many ? 'Previous photo' : undefined} accessible={many} />
        <Pressable style={{ flex: 1 }} onPress={() => go(1)} accessibilityRole={many ? 'button' : undefined} accessibilityLabel={many ? 'Next photo' : undefined} accessible={many} />
      </View>
      {many && <View style={s.dots} pointerEvents="none">{photos.map((x, i) => <View key={x} style={[s.dot, i === at && { opacity: 1 }]} />)}</View>}
      {!!children && <LinearGradient pointerEvents="none" colors={['transparent', 'rgba(8,20,24,0.45)', 'rgba(8,20,24,0.86)']} style={s.shade}>{children}</LinearGradient>}
    </View>
  );
}
const s = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' }, initials: { fontFamily: F.heavy, fontSize: 88, color: 'rgba(255,255,255,0.85)' },
  dots: { position: 'absolute', top: 10, left: 14, right: 14, flexDirection: 'row', gap: 5 }, dot: { flex: 1, height: 3.5, borderRadius: 2, backgroundColor: '#fff', opacity: 0.45 },
  shade: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingBottom: 18, paddingTop: 70 },
});
