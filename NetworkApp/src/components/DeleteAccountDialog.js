import React, { useState } from 'react';
import { Text, TextInput, StyleSheet } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { C, F } from '../utils/theme';
import SafetyDialog, { DialogButton, DialogBullet, DialogError } from './SafetyDialog';

const CONFIRM_WORD = 'DELETE';

export default function DeleteAccountDialog({ onClose }) {
  const { user, deleteAccount } = useAuth();
  const [typed, setTyped] = useState('');
  const [busy,  setBusy]  = useState(false);
  const [error, setError] = useState('');
  const confirmed = typed.trim().toUpperCase() === CONFIRM_WORD;

  async function submit() {
    if (!confirmed || busy) return;
    setBusy(true);
    setError('');
    try {
      await deleteAccount(); // on success the app returns to sign-in, which removes this dialog
    } catch {
      // The server removes data step by step, so a failure can leave some of it already gone.
      setError('We could not finish deleting your account. Some of your data may already be gone. Please try again, or contact support@buildyournetwork.online if it keeps failing.');
      setBusy(false);
    }
  }

  return (
    <SafetyDialog title="Delete your account?" busy={busy} onClose={onClose}>
      <DialogBullet>Your profile, photos and the messages you sent are deleted.</DialogBullet>
      <DialogBullet>People you talked to keep their own messages, from a chat with "Deleted User".</DialogBullet>
      {!!user?.premium && <DialogBullet>Your Premium ends now, including any time you have left.</DialogBullet>}
      <DialogBullet>We keep some records, such as payments and reports. See our Privacy Policy.</DialogBullet>
      <Text style={s.warn}>This happens right away and cannot be undone.</Text>
      <Text style={s.label}>Type {CONFIRM_WORD} to confirm</Text>
      <TextInput
        style={s.input} value={typed} onChangeText={setTyped} editable={!busy}
        autoCapitalize="characters" autoCorrect={false} autoComplete="off"
        accessibilityLabel={`Type ${CONFIRM_WORD} to confirm`} />
      {!!error && <DialogError>{error}</DialogError>}
      <DialogButton label="Delete my account" kind="dangerSolid" onPress={submit} disabled={!confirmed} busy={busy} />
      <DialogButton label="Cancel" onPress={onClose} disabled={busy} />
    </SafetyDialog>
  );
}

const s = StyleSheet.create({
  warn:  { fontSize: 14, fontFamily: F.bold, color: C.text, marginTop: 4, marginBottom: 14 },
  label: { fontSize: 13, fontFamily: F.body, color: C.sub, marginBottom: 6 },
  input: { minHeight: 48, borderWidth: 1, borderColor: C.border2, borderRadius: 10, paddingHorizontal: 12, fontSize: 16, fontFamily: F.body, color: C.text, marginBottom: 8 },
});
