import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import api from '../utils/api';
import { markBlocked } from '../utils/blocked';
import { C, F } from '../utils/theme';
import { say } from '../ui';
import SafetyDialog, { DialogButton, DialogBullet, DialogError, DialogText } from './SafetyDialog';

const OTHER = 'Something else';
const REASONS = ['Spam or scam', 'Fake profile or impersonation', 'Harassment or abuse', 'Inappropriate content', OTHER];
const MAX_DETAILS = 400; // the server keeps 500 characters of reason and details together

// The "More options" button on another member's profile and in chat: report or block them.
// connectionId: the chat it was opened in, which they can then also end here.
// onBlocked: leave the screen, the profile and conversation no longer exist for this member.
export default function MemberSafetyMenu({ memberId, memberName, connectionId, onBlocked }) {
  const name = memberName || 'this member';
  const [step,    setStep]    = useState(null); // 'menu' | 'report' | 'reported' | 'already' | 'unmatch' | 'block'
  const [reason,  setReason]  = useState('');
  const [details, setDetails] = useState('');
  const [busy,    setBusy]    = useState(false);
  const [error,   setError]   = useState('');

  const go = next => { setError(''); setStep(next); };
  const ready = !!reason && (reason !== OTHER || !!details.trim());

  async function report() {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/api/report', { targetId: memberId, reason: details.trim() ? `${reason}: ${details.trim()}` : reason });
      go('reported');
    } catch (e) {
      const status = e.response?.status;
      if (status === 400 && /already reported/i.test(e.response?.data?.error || '')) go('already');
      else if (status === 429) setError('You have sent several reports recently. Please wait an hour and try again.');
      else if (status === 404) setError('This account is no longer available.');
      else setError('We could not send your report. Please try again.');
    } finally { setBusy(false); }
  }

  async function unmatch() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      // 404: they ended it first, so there is nothing left to delete.
      await api.delete(`/api/connections/${connectionId}`).catch(e => { if (e.response?.status !== 404) throw e; });
      setBusy(false);
      setStep(null);
      say('Unmatched. The chat is deleted.');
      onBlocked();
    } catch {
      setBusy(false);
      setError('We could not unmatch you. Please try again.');
    }
  }

  async function block() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/api/block', { targetId: memberId });
      markBlocked(memberId);
      setBusy(false);
      setStep(null);
      Alert.alert(`${memberName || 'Member'} is blocked`);
      onBlocked();
    } catch (e) {
      setBusy(false);
      setError(e.response?.status === 404
        ? 'This account is no longer available.'
        : 'We could not confirm the block. Please try again.');
    }
  }

  const titles = {
    menu: memberName || 'Member', report: `Report ${name}`, reported: 'Report sent',
    already: 'Already reported', unmatch: `Unmatch ${name}?`, block: `Block ${name}?`,
  };

  return (
    <>
      <TouchableOpacity
        style={s.more} onPress={() => { setReason(''); setDetails(''); go('menu'); }}
        accessibilityRole="button" accessibilityLabel={connectionId ? 'More options: unmatch, report or block' : 'More options: report or block'}>
        <Text style={s.moreTxt}>⋯</Text>
      </TouchableOpacity>

      {step && (
        <SafetyDialog title={titles[step]} busy={busy} onClose={() => go(null)}>
          {step === 'menu' && (
            <>
              {!!connectionId && <DialogButton label="Unmatch and delete chat" onPress={() => go('unmatch')} />}
              <DialogButton label="Report" onPress={() => go('report')} />
              <DialogButton label="Block" kind="danger" onPress={() => go('block')} />
              <DialogButton label="Cancel" onPress={() => go(null)} />
            </>
          )}

          {step === 'report' && (
            <>
              <DialogText>What is wrong?</DialogText>
              {REASONS.map(r => (
                <TouchableOpacity key={r} style={[s.reason, reason === r && s.reasonOn]} onPress={() => setReason(r)} disabled={busy}
                  accessibilityRole="radio" accessibilityLabel={r} accessibilityState={{ checked: reason === r }}>
                  <Text style={s.reasonDot}>{reason === r ? '●' : '○'}</Text>
                  <Text style={s.reasonTxt}>{r}</Text>
                </TouchableOpacity>
              ))}
              <TextInput
                style={s.details} value={details} onChangeText={setDetails} editable={!busy} multiline maxLength={MAX_DETAILS}
                placeholder={reason === OTHER ? 'Tell us what happened' : 'Details (optional)'} placeholderTextColor={C.sub}
                accessibilityLabel="Report details" />
              {!!error && <DialogError>{error}</DialogError>}
              <DialogButton label="Send report" kind="primary" onPress={report} disabled={!ready} busy={busy} />
              <DialogButton label="Cancel" onPress={() => go(null)} disabled={busy} />
            </>
          )}

          {(step === 'reported' || step === 'already') && (
            <>
              <DialogText>
                {step === 'reported' ? 'Thanks for telling us.' : 'You have reported this member before, so we did not send a second report.'}
                {' They can still contact you unless you block them.'}
              </DialogText>
              <DialogButton label="Block" kind="danger" onPress={() => go('block')} />
              <DialogButton label="Done" onPress={() => go(null)} />
            </>
          )}

          {step === 'unmatch' && (
            <>
              <DialogBullet>You will no longer be connected, and your whole conversation is deleted for both of you.</DialogBullet>
              <DialogBullet>We do not tell them. You cannot undo this.</DialogBullet>
              <DialogBullet>You may see each other again later. To stop that, block them instead.</DialogBullet>
              {!!error && <DialogError>{error}</DialogError>}
              <DialogButton label="Unmatch and delete" kind="dangerSolid" onPress={unmatch} busy={busy} />
              <DialogButton label="Cancel" onPress={() => go(null)} disabled={busy} />
            </>
          )}

          {step === 'block' && (
            <>
              <DialogBullet>You will not see each other or be able to message.</DialogBullet>
              <DialogBullet>If you are connected, that ends and your whole conversation is deleted for both of you.</DialogBullet>
              <DialogBullet>We do not tell them. You cannot undo this in the app.</DialogBullet>
              {!!error && <DialogError>{error}</DialogError>}
              <DialogButton label="Block" kind="dangerSolid" onPress={block} busy={busy} />
              <DialogButton label="Cancel" onPress={() => go(null)} disabled={busy} />
            </>
          )}
        </SafetyDialog>
      )}
    </>
  );
}

const s = StyleSheet.create({
  more:      { width: 48, height: 44, justifyContent: 'center', alignItems: 'center' },
  moreTxt:   { fontSize: 24, color: C.text, fontFamily: F.bold },
  reason:    { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: C.border2, marginBottom: 6 },
  reasonOn:  { borderColor: C.primary, backgroundColor: '#E3F4F1' },
  reasonDot: { fontSize: 16, fontFamily: F.body, color: C.primary },
  reasonTxt: { fontSize: 14, fontFamily: F.body, color: C.text, flex: 1 },
  details:   { minHeight: 76, borderWidth: 1, borderColor: C.border2, borderRadius: 10, padding: 12, fontSize: 15, fontFamily: F.body, color: C.text, textAlignVertical: 'top', marginTop: 6, marginBottom: 8 },
});
