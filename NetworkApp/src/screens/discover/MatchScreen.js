import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar, Button, T } from '../../ui';
import { C } from '../../utils/theme';
import { firstName } from '../../utils/words';
import useWhyNow, { countWhyNow } from '../../whynow/useWhyNow';
import { WhyNow, WhyNowPrompt } from '../../whynow/WhyNow';

const SIZE = 118, GAP = 92;

// The one moment the app celebrates: the line between the two people draws itself, as in the logo.
export default function MatchScreen({ match, me, onClose, onChat }) {
  const t = useRef(new Animated.Value(0)).current;
  const { insight, report } = useWhyNow({ connectionId: match?.connectionId, userId: me?.id, enabled: !!match && !!me?.why_now_enabled });
  useEffect(() => {
    if (!match) return;
    t.setValue(0);
    AccessibilityInfo.isReduceMotionEnabled().then(still => (still ? t.setValue(1) : Animated.timing(t, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start()));
  }, [match]);
  if (!match) return null;
  const from = (a, b, out) => t.interpolate({ inputRange: [a, b], outputRange: out, extrapolate: 'clamp' });
  const them = firstName(match.name);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={{ flex: 1, backgroundColor: C.primary, paddingHorizontal: 24 }}>
        <View style={[s.scene, insight && { flex: 0, height: 210 }]}>
          <Animated.View style={[s.face, { opacity: from(0, 0.25, [0, 1]), transform: [{ translateY: -40 }] }]}><Avatar uri={me?.photos?.[0]} name={me?.name} size={SIZE} /></Animated.View>
          <View style={s.gap}><Animated.View style={[s.line, { transform: [{ rotate: '41deg' }, { scaleX: from(0.2, 0.75, [0, 1]) }] }]} /></View>
          <Animated.View style={[s.face, { opacity: from(0.55, 0.85, [0, 1]), transform: [{ translateY: 40 }, { scale: from(0.6, 1, [0.85, 1]) }] }]}><Avatar uri={match.photos?.[0]} name={match.name} size={SIZE} /></Animated.View>
        </View>
        <T kind="title" color="#fff" style={{ fontSize: 34, lineHeight: 39 }}>{`You and ${them} are connected`}</T>
        <T color="#D9F2EE" style={{ marginTop: 8, marginBottom: 26 }}>You both said yes. Say hello while it’s fresh.</T>
        {insight && <ScrollView style={s.why} contentContainerStyle={{ padding: 18 }} keyboardShouldPersistTaps="handled"><WhyNow insight={insight} onStart={draft => { countWhyNow('start_with_this'); onChat(draft); }} onWriteOwn={() => onChat()} onReport={report} /><WhyNowPrompt name={insight.name} /></ScrollView>}
        {!insight && <Button label={`Message ${them}`} onPress={() => onChat()} disabled={!match.connectionId} ink={C.text} style={{ backgroundColor: C.apricot }} />}
        <Button label="Keep looking" kind="quiet" onPress={onClose} style={{ marginTop: 6, marginBottom: 14, backgroundColor: 'rgba(255,255,255,0.92)' }} />
      </SafeAreaView>
    </Modal>
  );
}
const s = StyleSheet.create({
  why: { flex: 1, backgroundColor: '#fff', borderRadius: 24, marginBottom: 6 },
  scene: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  face: { borderWidth: 5, borderColor: '#fff', borderRadius: SIZE, zIndex: 2 }, gap: { width: GAP - 20, height: 6, justifyContent: 'center', marginHorizontal: -14, zIndex: 1 },
  line: { height: 6, borderRadius: 3, backgroundColor: C.apricot, marginHorizontal: -22 },
});
