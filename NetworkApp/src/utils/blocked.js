// Members blocked since the app was opened. The server hides them from every new load; this is for screens that
// already hold them (the Discover cards, a chat left open in another tab). Cleared on sign-out: it is one member's list.
const blocked = new Set();

export const markBlocked = id => { blocked.add(String(id)); };
export const isBlocked   = id => blocked.has(String(id));
export const clearBlocked = () => { blocked.clear(); };
