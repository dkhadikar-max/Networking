import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { useIsFocused } from '@react-navigation/native';
import { T } from './index';
import { C } from '../utils/theme';

// The logo's three people (the app icon's drawing, on a 64-unit square) without its box. One appears, a line reaches
// the next, then the next, until all three are joined and the name settles in. After that an introduction travels
// slowly round, and a ring opens from each person it reaches.
const U = 6, WIDTH = 31.5 * U, HEIGHT = 29.6 * U, GLOW = 460;
const TEAL = ['#2BA393', '#0F6A5F'], APRICOT = ['#FBC48D', '#EE9243'];
const spot = (x, y, r, tone) => ({ x: (x - 17) * U, y: (y - 17.2) * U, r: r * U, tone });
const A = spot(22.4, 22.4, 4.8, TEAL), B = spot(41.5, 32, 6.4, TEAL), D = spot(22.4, 41.6, 4.8, APRICOT);
const PEOPLE = [{ ...A, at: 0, turn: 3 }, { ...B, at: 0.26, turn: 1 }, { ...D, at: 0.5, turn: 2 }];
const LINES = [[A, B, 0.14], [B, D, 0.4], [D, A, 0.62]];
const SOFT = [0, 0.42, 0.7, 0.87, 0.96, 1]; // slows to a stop; the phone's own animation driver takes points, not curves
const DOT = 9;

// Right after the app opens, the start-up logo is still fading and the phone is busy, so a drawing begun then would be
// half over, and jerky, by the time it can be seen. Waits for steady frames, within limits. Returns a way to cancel.
function whenSettled(run) {
  const started = Date.now();
  let last = started, steady = 0, frame;
  const look = () => {
    const now = Date.now();
    steady = now - last < 45 ? steady + 1 : 0;
    last = now;
    if ((now - started > 700 && steady >= 15) || now - started > 3500) run(); else frame = requestAnimationFrame(look);
  };
  frame = requestAnimationFrame(look);
  return () => cancelAnimationFrame(frame);
}

export default function AnimatedLogo() {
  const focused = useIsFocused();
  const drawn = useRef(false);
  const build = useRef(new Animated.Value(0)).current, trip = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!focused) return undefined;
    let gone = false, playing, cancel;
    AccessibilityInfo.isReduceMotionEnabled().then(still => {
      if (gone) return;
      trip.setValue(0);
      if (still) { build.setValue(1); return; }
      const goRound = () => {
        trip.setValue(0);
        playing = Animated.timing(trip, { toValue: 3.6, duration: 5200, delay: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
        playing.start(({ finished }) => finished && !gone && goRound());
      };
      if (drawn.current) { build.setValue(1); goRound(); return; }
      cancel = whenSettled(() => {
        playing = Animated.timing(build, { toValue: 1, duration: 2800, easing: Easing.linear, useNativeDriver: true });
        playing.start(({ finished }) => { if (finished && !gone) { drawn.current = true; goRound(); } });
      });
    });
    return () => { gone = true; cancel?.(); playing?.stop(); };
  }, [focused]);

  const settle = (from, length, a = 0, b = 1) => build.interpolate({ inputRange: SOFT.map((_, i) => from + (length * i) / (SOFT.length - 1)), outputRange: SOFT.map(v => a + (b - a) * v), extrapolate: 'clamp' });
  const along = key => trip.interpolate({ inputRange: [0, 1, 2, 3], outputRange: [A, B, D, A].map(p => p[key]), extrapolate: 'clamp' });
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ width: WIDTH, height: HEIGHT }} accessible accessibilityRole="image" accessibilityLabel="Build Your Network logo">
        <Svg width={GLOW} height={GLOW} style={s.glow} pointerEvents="none">
          <Defs><RadialGradient id="glow" cx="50%" cy="50%" r="50%"><Stop offset="0" stopColor="#FFC896" stopOpacity="0.5" /><Stop offset="0.5" stopColor="#FFD9B8" stopOpacity="0.2" /><Stop offset="1" stopColor="#FFE9D6" stopOpacity="0" /></RadialGradient></Defs>
          <Circle cx={GLOW / 2} cy={GLOW / 2} r={GLOW / 2} fill="url(#glow)" />
        </Svg>
        {LINES.map(([p, q, at], i) => (
          <Animated.View key={i} style={[s.line, { left: p.x, top: p.y - 1.25, width: Math.hypot(q.x - p.x, q.y - p.y),
            transform: [{ rotate: `${Math.atan2(q.y - p.y, q.x - p.x)}rad` }, { scaleX: settle(at, 0.24) }] }]} />
        ))}
        <Animated.View style={[s.dot, { opacity: settle(0.95, 0.05), transform: [{ translateX: along('x') }, { translateY: along('y') }] }]} />
        {PEOPLE.map(({ x, y, r, tone, turn }) => (
          <Animated.View key={turn} style={[s.ring, { left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: r, borderColor: tone[0],
            opacity: trip.interpolate({ inputRange: [turn - 0.12, turn, turn + 0.6], outputRange: [0, 0.6, 0], extrapolate: 'clamp' }),
            transform: [{ scale: trip.interpolate({ inputRange: [turn - 0.12, turn + 0.6], outputRange: [1, 1.6], extrapolate: 'clamp' }) }] }]} />
        ))}
        {PEOPLE.map(({ x, y, r, tone, at, turn }) => (
          <Animated.View key={turn} style={[s.person, { left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: r, transform: [{ scale: settle(at, 0.24) }] }]}>
            <LinearGradient colors={tone} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={{ flex: 1, borderRadius: r }} />
          </Animated.View>
        ))}
      </View>
      <Animated.View style={{ marginTop: 44, opacity: settle(0.66, 0.3), transform: [{ translateY: settle(0.66, 0.3, 10, 0) }] }}>
        <T kind="title" style={s.name}>Build Your Network</T>
      </Animated.View>
    </View>
  );
}
const s = StyleSheet.create({
  glow: { position: 'absolute', left: (WIDTH - GLOW) / 2, top: (HEIGHT - GLOW) / 2 },
  line: { position: 'absolute', height: 2.5, backgroundColor: C.primary, opacity: 0.55, transformOrigin: 'left center' },
  dot: { position: 'absolute', left: -DOT / 2, top: -DOT / 2, width: DOT, height: DOT, borderRadius: DOT, backgroundColor: APRICOT[1] },
  ring: { position: 'absolute', borderWidth: 1.5 },
  person: { position: 'absolute', padding: 4, backgroundColor: '#fff', elevation: 10, shadowColor: '#0B4F47', shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } },
  name: { fontSize: 30, lineHeight: 36, letterSpacing: -0.7, textAlign: 'center' },
});
