import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api, { setSessionEndedHandler } from '../utils/api';
import { read, write, remove, TOKEN, USER } from '../utils/storage';
import { clearBlocked } from '../utils/blocked';

const PROJECT_ID = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId ?? 'f01fcb05-0fe1-4d67-84f3-6e82bfd47200';
const phone = Platform.OS !== 'web';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

if (phone) Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }) });

// Sends this phone's notification address to the server. `ask` shows Android's question, so only pass it when the
// person has just done something they'd want to hear back about.
async function syncNotifications(ask) {
  if (!phone) return;
  try {
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && ask) ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return;
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Connections and messages', importance: Notifications.AndroidImportance.HIGH, lightColor: '#157A6E' });
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId: PROJECT_ID });
    if (data) await api.post('/api/me/push-token', { token: data });
  } catch { /* the app works without notifications */ }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(null);
  const [user, setUserState] = useState(null);
  const [ready, setReady] = useState(false);
  const deleting = useRef(false); // deleteAccount reads the 401 itself

  const setUser = useCallback(next => { setUserState(next); if (next) write(USER, JSON.stringify(next)).catch(() => {}); }, []);

  const forget = useCallback(async () => {
    await Promise.allSettled([remove(TOKEN), remove(USER), AsyncStorage.getAllKeys().then(keys => AsyncStorage.multiRemove(keys.filter(k => k.startsWith('byn_'))))]);
    clearBlocked();
    setToken(null);
    setUserState(null);
  }, []);

  // A refused sign-in can never work again, so go back to the start. Late answers to an older one are ignored.
  useEffect(() => {
    setSessionEndedHandler(async refused => {
      if (deleting.current) return;
      if (await read(TOKEN).catch(() => null) === refused) await forget();
    });
    return () => setSessionEndedHandler(null);
  }, [forget]);

  const refreshUser = useCallback(async () => {
    const { data } = await api.get('/api/me');
    setUser(data);
    return data;
  }, [setUser]);

  useEffect(() => {
    (async () => {
      try {
        const [saved, raw] = await Promise.all([read(TOKEN), read(USER)]);
        if (saved) {
          const cached = raw ? JSON.parse(raw) : null;
          setToken(saved);
          setUserState(cached);
          const fresh = refreshUser().then(() => syncNotifications(false)).catch(() => { /* offline: the cached profile is used */ });
          if (!cached) await fresh; // nothing to show yet
        }
      } catch { await forget(); }
      finally { setReady(true); }
    })();
  }, []); // once, when the app opens

  const start = useCallback(async ({ token: fresh, user: me }) => {
    await write(TOKEN, fresh);
    setUser(me);
    setToken(fresh);
    syncNotifications(false);
  }, [setUser]);

  const signInWithCode = useCallback(async (email, code) => start((await api.post('/api/auth/passwordless/otp/verify', { email, code })).data), [start]);
  const signInWithPassword = useCallback(async (email, password) => start((await api.post('/api/login', { email, password })).data), [start]);

  const logout = useCallback(async () => {
    // So this phone stops getting their notifications, and keeps no cookie. Signing out works offline too.
    await Promise.allSettled([api.delete('/api/me/push-token', { timeout: 4000 }), api.post('/api/logout', null, { timeout: 4000 })]);
    await forget();
  }, [forget]);

  // Deletes the account on the server, then everything this phone kept about it. Throws if it may not be complete.
  const deleteAccount = useCallback(async () => {
    deleting.current = true;
    try { await api.delete('/api/me', { timeout: 60000 }); } // photos go one by one, which takes a while
    catch (e) {
      // An earlier try can have finished without its answer reaching us.
      if (!(e.response?.status === 401 && e.response.data?.error === 'Account not found')) throw e;
    } finally { deleting.current = false; }
    await forget();
  }, [forget]);

  const value = useMemo(() => ({ token, user, ready, setUser, refreshUser, signInWithCode, signInWithPassword, start, logout, deleteAccount, askToNotify: () => syncNotifications(true) }),
    [token, user, ready, setUser, refreshUser, signInWithCode, signInWithPassword, start, logout, deleteAccount]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
