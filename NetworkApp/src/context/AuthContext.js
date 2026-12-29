import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import api, { setSessionEndedHandler } from '../utils/api';
import { clearBlocked } from '../utils/blocked';

// Resolve EAS project ID — required by expo-notifications on real devices (iOS + Android)
const EAS_PROJECT_ID =
  Constants?.expoConfig?.extra?.eas?.projectId ??
  Constants?.easConfig?.projectId ??
  'f01fcb05-0fe1-4d67-84f3-6e82bfd47200';

const KEYS = {
  token: 'nw_tok',
  user:  'nw_me',
};

const AuthContext = createContext(null);

// Handle incoming notifications while app is in foreground
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge:  true,
  }),
});

async function registerPushToken() {
  try {
    const { status: existing } = await Notifications.getPermissionsAsync();
    let finalStatus = existing;
    if (existing !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;

    // Android needs a notification channel
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'default',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#0F766E',
      });
    }

    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
    return tokenData.data;
  } catch (e) {
    console.log('[Push] Token error:', e.message);
    return null;
  }
}

export function AuthProvider({ children }) {
  const [token,               setToken]               = useState(null);
  const [user,                setUser]                 = useState(null);
  const [ready,               setReady]               = useState(false);
  const deletingRef = useRef(false); // deleteAccount() reads the 401 itself

  // A refused token can never work again, so go back to sign-in. Late answers to an earlier token are ignored.
  useEffect(() => {
    setSessionEndedHandler(async refused => {
      if (deletingRef.current) return;
      const current = await SecureStore.getItemAsync(KEYS.token).catch(() => null);
      if (current === refused) await logout();
    });
    return () => setSessionEndedHandler(null);
  }, []);

  // On boot: restore token and user from SecureStore
  useEffect(() => {
    (async () => {
      try {
        const [tok, raw] = await Promise.all([
          SecureStore.getItemAsync(KEYS.token),
          SecureStore.getItemAsync(KEYS.user),
        ]);

        if (tok) {
          setToken(tok);
          const cached = raw ? JSON.parse(raw) : null;
          setUser(cached);

          // Always refresh from server to get latest email_verified, trust_score, etc.
          try {
            const { data } = await api.get('/api/me', {
              headers: { Authorization: `Bearer ${tok}` },
            });
            setUser(data);
            await SecureStore.setItemAsync(KEYS.user, JSON.stringify(data));
            syncPushToken();
          } catch {
            // Offline — use cached user; app still works
          }
        }
      } catch (e) {
        console.log('[Auth] Init error:', e.message);
        try { await SecureStore.deleteItemAsync(KEYS.token); } catch {}
        try { await SecureStore.deleteItemAsync(KEYS.user);  } catch {}
      } finally {
        setReady(true);
      }
    })();
  }, []);

  async function syncPushToken() {
    try {
      const pushToken = await registerPushToken();
      if (pushToken) await api.post('/api/me/push-token', { token: pushToken });
    } catch (e) {
      console.log('[Push] Sync error:', e.message);
    }
  }

  async function login(email, password) {
    const { data } = await api.post('/api/login', { email, password });
    await SecureStore.setItemAsync(KEYS.token, data.token);
    await SecureStore.setItemAsync(KEYS.user,  JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
    syncPushToken().catch(() => {});
    return data.user;
  }

  async function logout() {
    try { await SecureStore.deleteItemAsync(KEYS.token); } catch {}
    try { await SecureStore.deleteItemAsync(KEYS.user);  } catch {}
    clearBlocked();
    setToken(null);
    setUser(null);
  }

  // Deletes the account on the server, then everything this device kept about it. Throws if it may not be complete.
  async function deleteAccount() {
    deletingRef.current = true;
    try {
      // Photos are removed one by one, which can take longer than an ordinary request.
      await api.delete('/api/me', { timeout: 60000 });
    } catch (e) {
      // An earlier try can have finished without its answer reaching us.
      const gone = e.response?.status === 401 && e.response.data?.error === 'Account not found';
      if (!gone) throw e;
    } finally { deletingRef.current = false; }
    await logout();
  }

  async function refreshUser() {
    try {
      const { data } = await api.get('/api/me');
      setUser(data);
      await SecureStore.setItemAsync(KEYS.user, JSON.stringify(data));
      return data;
    } catch {
      return user;
    }
  }

  // A new member confirms their address once, with an emailed code. Asking again on each phone added no
  // protection: the server grants full access on the password alone, and the website never asks.
  const emailVerified = user?.email_verified === true;

  return (
    <AuthContext.Provider value={{
      token,
      user,
      ready,
      emailVerified,
      // Matches the server's isProfileComplete()/web's ME.is_profile_complete exactly - no
      // score-only fallback. A no-photo, score>=70 user is NOT complete (A13); the old fallback
      // here let them past this gate anyway, only to hit a 403 on their first swipe/connect.
      profileComplete: user?.is_profile_complete === true,
      login,
      logout,
      deleteAccount,
      refreshUser,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
