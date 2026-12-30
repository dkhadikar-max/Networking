import axios from 'axios';
import { read, write, TOKEN } from './storage';

// EXPO_PUBLIC_API points a preview at a pretend server; every real build uses the live site.
export const SITE = 'https://buildyournetwork.online';
const api = axios.create({ baseURL: process.env.EXPO_PUBLIC_API || SITE, timeout: 15000, headers: { 'X-BYN-App': '1' } });

// Set by AuthContext: called with the refused token when the server no longer accepts it.
let onSessionEnded = null;
export function setSessionEndedHandler(fn) { onSessionEnded = fn; }

api.interceptors.request.use(async config => {
  try {
    const token = await read(TOKEN);
    if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  } catch { /* storage unavailable: the request goes out signed out */ }
  return config;
});

const tokenOf = config => /^Bearer (.+)$/.exec(config?.headers?.Authorization || '')?.[1];

api.interceptors.response.use(
  async response => {
    // A renewed sign-in. Kept only if nobody signed out or in while the request was on its way.
    const fresh = response.headers?.['x-session-token'];
    if (fresh) { try { if (await read(TOKEN) === tokenOf(response.config)) await write(TOKEN, fresh); } catch { /* the old one still works */ } }
    return response;
  },
  error => {
    if (error.response?.status === 401) { const sent = tokenOf(error.config); if (sent) onSessionEnded?.(sent); }
    return Promise.reject(error);
  },
);

// What to tell the person. The server's own words when it has some.
export function messageOf(error, fallback = 'Something went wrong. Please try again.') {
  if (!error?.response) return 'No connection. Check your internet and try again.';
  const { status, data } = error.response, words = data?.errors?.[0]?.error || data?.error;
  return !words || (status >= 500 && /^(internal )?server error$/i.test(words)) ? fallback : words;
}

export default api;
