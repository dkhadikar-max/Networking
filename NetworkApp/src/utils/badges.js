// The numbers on the Chats and Connect tabs. A page that has just loaded its list reports the number; after a new
// connection, both are counted again.
import api from './api';
import { isBlocked } from './blocked';

let counts = { chats: 0, likes: 0 }, tell = null;
export const setBadge = part => { counts = { ...counts, ...part }; tell?.(counts); };
export const onBadges = fn => { tell = fn; fn(counts); return () => { if (tell === fn) tell = null; }; };

// New connections nobody has written to yet, and chats with something unread.
export const chatsToOpen = list => list.filter(c => !c.lastMessage || c.unread_count > 0).length;
export const reachable = list => list.filter(c => c.user && !isBlocked(c.user.id));
export function countBadges() {
  api.get('/api/connections').then(r => setBadge({ chats: chatsToOpen(reachable(r.data)) }), () => {});
  api.get('/api/liked-me').then(r => setBadge({ likes: r.data.premium_required ? r.data.count ?? 0 : (r.data.profiles ?? []).filter(p => !isBlocked(p.id)).length }), () => {});
}
