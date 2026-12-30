import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { Animated, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import PersonPhoto from '../../ui/PersonPhoto';
import { T } from '../../ui';
import { IconNext, IconPin, IconSpark, IconTrust } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { intentWords, workLine } from '../../utils/words';

const FAR = 0.28, FLICK = 0.55, FLICK_MIN = 36; // share of the width, px/ms, px

// The headline is the person's own answer to "Who would you like to meet?". Swipe right to connect, left to skip.
const PersonCard = forwardRef(function PersonCard({ person, onOpen, onDecide, mayConnect, top = true }, ref) {
  const { width } = useWindowDimensions();
  const xy = useRef(new Animated.ValueXY()).current, leaving = useRef(false);
  const latest = useRef({}); latest.current = { onDecide, mayConnect, width };

  const back = () => Animated.spring(xy, { toValue: { x: 0, y: 0 }, useNativeDriver: true, bounciness: 7 }).start();
  const leave = (yes, velocity = 1.4) => {
    if (leaving.current) return;
    if (yes && latest.current.mayConnect && !latest.current.mayConnect()) { back(); return; }
    leaving.current = true;
    const w = latest.current.width;
    Animated.timing(xy, { toValue: { x: (yes ? 1 : -1) * w * 1.3, y: 20 }, duration: Math.min(260, Math.max(130, (w / Math.max(1, Math.abs(velocity) * 2.4)))), useNativeDriver: true }).start(() => latest.current.onDecide(yes));
  };
  useImperativeHandle(ref, () => ({ connect: () => leave(true), skip: () => leave(false) }));

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => !leaving.current && Math.abs(g.dx) > 9 && Math.abs(g.dx) > Math.abs(g.dy) * 1.3,
    onPanResponderMove: (_, g) => xy.setValue({ x: g.dx, y: g.dy * 0.25 }),
    onPanResponderRelease: (_, g) => {
      const w = latest.current.width, flick = Math.abs(g.vx) > FLICK && Math.abs(g.dx) > FLICK_MIN && Math.sign(g.vx) === Math.sign(g.dx);
      if (Math.abs(g.dx) > w * FAR || flick) leave(g.dx > 0, g.vx); else back();
    },
    onPanResponderTerminate: back, onPanResponderTerminationRequest: () => false,
  })).current;

  const turn = xy.x.interpolate({ inputRange: [-width, 0, width], outputRange: ['-9deg', '0deg', '9deg'] });
  const stamp = (yes) => ({ opacity: xy.x.interpolate({ inputRange: yes ? [20, width * FAR] : [-width * FAR, -20], outputRange: yes ? [0, 1] : [1, 0], extrapolate: 'clamp' }) });
  const seeking = person.currently_exploring?.trim() || intentWords(person.intent), working = person.working_on?.trim();
  const reason = person.matchReasons?.[0];

  return (
    <Animated.View {...(top ? pan.panHandlers : {})} importantForAccessibility={top ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!top} style={[s.card, Platform.OS === 'web' && { touchAction: 'pan-y' }, top && { transform: [{ translateX: xy.x }, { translateY: xy.y }, { rotate: turn }] }]}
      accessibilityElementsHidden={!top} importantForAccessibility={top ? 'auto' : 'no-hide-descendants'}>
      <PersonPhoto photos={person.photos} name={person.name} style={{ flex: 1 }} onTap={onOpen}>
        <T kind="title" color="#fff" numberOfLines={2} style={{ fontSize: 28, lineHeight: 32 }}>{person.name}</T>
        {!!workLine(person) && <T color="#fff" numberOfLines={2} style={{ fontFamily: F.semi, marginTop: 2 }}>{workLine(person)}</T>}
        <View style={s.facts}>
          {!!person.location && <View style={s.fact}><IconPin size={15} color="#fff" /><T kind="small" color="#fff" numberOfLines={1}>{person.location}</T></View>}
          {person.trust_score != null && <View style={s.fact}><IconTrust size={15} color="#fff" /><T kind="small" color="#fff">{`Trust ${person.trust_score}`}</T></View>}
        </View>
      </PersonPhoto>
      {person.skipped_before && <View style={s.before}><T kind="small" color={C.text} style={{ fontFamily: F.semi }}>Skipped before</T></View>}
      <Pressable onPress={onOpen} style={s.words} accessibilityRole="button" accessibilityLabel={`More about ${person.name}`}>
        <View style={{ flex: 1 }}>
          {!!seeking && <><T kind="small">Would like to meet</T><T style={s.headline} numberOfLines={3}>{seeking}</T></>}
          {!!working && <T kind="small" numberOfLines={1} style={{ marginTop: 6 }}>{`Working on ${working}`}</T>}
          {!!reason && <View style={s.reason}><IconSpark size={14} /><T kind="small" color={C.primaryDark} numberOfLines={2} style={{ fontFamily: F.semi, flexShrink: 1 }}>{reason}</T></View>}
        </View>
        <IconNext size={20} color={C.dim} />
      </Pressable>
      <Animated.View pointerEvents="none" style={[s.stamp, { left: 20, borderColor: C.primary }, stamp(true)]}><T style={[s.stampText, { color: C.primary }]}>Connect</T></Animated.View>
      <Animated.View pointerEvents="none" style={[s.stamp, { right: 20, borderColor: C.sub }, stamp(false)]}><T style={[s.stampText, { color: C.sub }]}>Skip</T></Animated.View>
    </Animated.View>
  );
});
export default PersonCard;

const s = StyleSheet.create({
  card: { ...StyleSheet.absoluteFillObject, borderRadius: 28, backgroundColor: '#fff', overflow: 'hidden', borderWidth: 1, borderColor: C.border },
  facts: { flexDirection: 'row', gap: 16, marginTop: 6 }, fact: { flexDirection: 'row', gap: 5, alignItems: 'center', flexShrink: 1 },
  words: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 16 },
  headline: { fontFamily: F.bold, fontSize: 20, lineHeight: 25, letterSpacing: -0.3, marginTop: 1 },
  reason: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.primaryLight, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, marginTop: 10, alignSelf: 'flex-start', maxWidth: '100%' },
  before: { position: 'absolute', top: 24, right: 14, backgroundColor: '#fff', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  stamp: { position: 'absolute', top: 40, borderWidth: 3, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 6, backgroundColor: '#fff' }, stampText: { fontFamily: F.heavy, fontSize: 21, lineHeight: 26 },
});
