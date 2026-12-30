import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import api, { messageOf } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { Button, Chip, Chips, ErrorText, Field, FormScreen, Sheet, T } from '../../ui';
import { IconCheck } from '../../ui/icons';
import { C, F } from '../../utils/theme';
import { birthDate, GENDERS, GOALS, MAX_GOALS, MONTHS } from '../../utils/words';

export default function GoalScreen({ onDone }) {
  const { user, setUser, logout } = useAuth();
  const askBirthday = !user?.birth_date;
  const [goals, setGoals] = useState([]); // the first is the main one
  const [seeking, setSeeking] = useState(user?.currently_exploring ?? '');
  const [day, setDay] = useState(''), [month, setMonth] = useState(0), [year, setYear] = useState(''), [gender, setGender] = useState(null);
  const [pickMonth, setPickMonth] = useState(false), [busy, setBusy] = useState(false), [tried, setTried] = useState(false), [error, setError] = useState('');
  const yearRef = useRef(null), scroll = useRef(null), at = useRef({});
  const born = birthDate(day, month, year);
  const example = GOALS.find(([g]) => g === goals[0])?.[1] ?? 'people who run small online shops';

  async function submit() {
    setTried(true); setError('');
    const gap = !goals.length ? 'goals' : !seeking.trim() ? 'seeking' : askBirthday && !born ? 'birthday' : null;
    if (gap) { scroll.current?.scrollTo({ y: Math.max(0, (at.current[gap] ?? 0) - 20), animated: true }); return; }
    setBusy(true);
    try {
      const about = { currently_exploring: seeking.trim(), ...(askBirthday && { birth_date: born, ...(gender && { gender }) }) };
      // The birthday first: someone under 18 is refused before anything else is saved.
      const { data } = await api.put('/api/me', about);
      await api.post('/api/onboarding/intent', { intents: goals });
      setUser(data);
      onDone(data);
    } catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }
  const mark = key => e => { at.current[key] = e.nativeEvent.layout.y; };

  return (
    <FormScreen step={[1, 2]} scrollRef={scroll} title="What brings you here?" intro={`Pick up to ${MAX_GOALS}. Your first choice counts most.`}
      action={<>{!!error && <ErrorText style={{ marginBottom: 10 }}>{error}</ErrorText>}<Button label="Continue" onPress={submit} busy={busy} /></>}>
      <View onLayout={mark('goals')} style={{ marginBottom: 28 }}>
        <Chips>{GOALS.map(([g]) => <Chip key={g} label={g} on={goals.includes(g)} disabled={!goals.includes(g) && goals.length >= MAX_GOALS} onPress={() => setGoals(x => (x.includes(g) ? x.filter(y => y !== g) : [...x, g]))} />)}</Chips>
        {tried && !goals.length && <ErrorText>Pick at least one.</ErrorText>}
      </View>
      <View onLayout={mark('seeking')}>
        <Field label="Who would you like to meet?" help="This is the headline of your card. Be exact, and the right people will notice." value={seeking} onChangeText={setSeeking} maxLength={140} multiline
          placeholder={`e.g. ${example}`} error={tried && !seeking.trim() && 'Say who you’d like to meet, in a few words.'} />
      </View>
      {askBirthday && (
        <>
          <View onLayout={mark('birthday')} style={{ marginBottom: 22 }}>
            <T kind="label">Your birthday</T>
            <T kind="small" style={{ marginBottom: 8 }}>Private. BYN is for people 18 and over.</T>
            <View style={{ flexDirection: 'row', gap: 9 }}>
              <TextInput style={[s.date, { flex: 1 }]} value={day} onChangeText={v => setDay(v.replace(/\D/g, '').slice(0, 2))} placeholder="Day" placeholderTextColor={C.dim} keyboardType="number-pad" accessibilityLabel="Birth day" maxFontSizeMultiplier={1.3} />
              <Pressable style={[s.date, { flex: 1.7, justifyContent: 'center' }]} onPress={() => setPickMonth(true)} accessibilityRole="button" accessibilityLabel={month ? `Birth month, ${MONTHS[month - 1]}` : 'Birth month'}><T color={month ? C.text : C.dim}>{month ? MONTHS[month - 1] : 'Month'}</T></Pressable>
              <TextInput ref={yearRef} style={[s.date, { flex: 1.2 }]} value={year} onChangeText={v => setYear(v.replace(/\D/g, '').slice(0, 4))} placeholder="Year" placeholderTextColor={C.dim} keyboardType="number-pad" accessibilityLabel="Birth year" maxFontSizeMultiplier={1.3} />
            </View>
            {tried && !born && <ErrorText>Enter the day, month and year you were born.</ErrorText>}
          </View>
          <T kind="label">Your gender</T>
          <T kind="small" style={{ marginBottom: 10 }}>Private, and optional.</T>
          <Chips>{GENDERS.map(([value, label]) => <Chip key={value} label={label} on={gender === value} onPress={() => setGender(g => (g === value ? null : value))} />)}</Chips>
        </>
      )}
      <Button label="Sign out" kind="quiet" onPress={logout} style={{ marginTop: 26, alignSelf: 'flex-start', paddingHorizontal: 0 }} />
      <Sheet open={pickMonth} onClose={() => setPickMonth(false)} title="Birth month">
        {MONTHS.map((m, i) => (
          <Pressable key={m} style={s.month} accessibilityRole="button" onPress={() => { setMonth(i + 1); setPickMonth(false); if (!year) setTimeout(() => yearRef.current?.focus(), 350); }}>
            <T style={month === i + 1 && { fontFamily: F.bold, color: C.primary }}>{m}</T>{month === i + 1 && <IconCheck size={18} color={C.primary} />}
          </Pressable>
        ))}
      </Sheet>
    </FormScreen>
  );
}
const s = StyleSheet.create({
  date: { minWidth: 0, minHeight: 54, borderRadius: 14, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.sunk, paddingHorizontal: 15, fontFamily: F.body, fontSize: 16.5, color: C.text },
  month: { minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
});
