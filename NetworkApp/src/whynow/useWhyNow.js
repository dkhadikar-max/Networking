import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api from '../utils/api';

// The seven-day "why now" for a match, as on the website (frontend/lib/whyNow.ts). A failure only ever hides it.
const DAY = 864e5;
const get = key => AsyncStorage.getItem(key).catch(() => null), keep = (key, value) => AsyncStorage.setItem(key, value).catch(() => {});

export const countWhyNow = metric => { api.post('/api/why-now/count', { metric }).catch(() => {}); };
export const promptDue = async id => !(Number(await get(`byn_why_now_prompt:${id}`)) > Date.now());
export const snoozePrompt = (id, days) => keep(`byn_why_now_prompt:${id}`, String(Date.now() + days * DAY));
export const newsWanted = u => !u.company_update?.date || Date.now() - Date.parse(`${u.company_update.date}T00:00:00Z`) > 90 * DAY;

export default function useWhyNow({ connectionId, userId, enabled, matchedAt }) {
  const id = enabled && connectionId && userId ? `${userId}:${connectionId}` : null;
  const [state, setState] = useState({ insight: null, ask: false });
  useEffect(() => {
    setState({ insight: null, ask: false });
    if (!id) return undefined;
    let live = true;
    (async () => {
      const age = matchedAt ? Date.now() - new Date(matchedAt).getTime() : 0, [answered, seen] = await Promise.all([get(`byn_why_now_outcome:${id}`), get(`byn_why_now_seen:${id}`)]);
      if ((age >= 7 * DAY && age < 14 * DAY) || age >= 45 * DAY || (age >= 14 * DAY && answered)) return; // nothing to show or ask
      try {
        const { data } = await api.get(`/api/connections/${connectionId}/insight${seen ? '?seen=1' : ''}`);
        if (data.insight) keep(`byn_why_now_seen:${id}`, '1');
        if (live) setState({ insight: data.insight ?? null, ask: !!data.ask_outcome && !answered });
      } catch { /* hidden */ }
    })();
    return () => { live = false; };
  }, [id, connectionId, matchedAt]);
  const report = useCallback(async (kind, reason) => { const { data } = await api.post(`/api/connections/${connectionId}/insight/report`, { kind, reason }); setState({ insight: data.insight ?? null, ask: false }); }, [connectionId]);
  const answer = useCallback(outcome => { keep(`byn_why_now_outcome:${id}`, '1'); if (outcome) countWhyNow(outcome); setState(x => ({ ...x, ask: false })); }, [id]);
  return { insight: state.insight, askOutcome: state.ask, report, answer };
}
