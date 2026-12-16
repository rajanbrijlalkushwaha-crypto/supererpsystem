/**
 * sessions.js — shared in-memory session store
 * Imported by auth.js (to write sessions) and helpers.js (to read them).
 */
const SESSIONS = new Map();
/* one login per user ID: signing in again ends the user's other sessions in that company.
   The ended tokens are remembered for a day so that browser is told why it was signed out. */
SESSIONS.kicked = new Map();   // token → when it was ended
SESSIONS.signOutOthers = (userId, companyId, keep) => {
  let n = 0;
  for (const [t, s] of SESSIONS) {
    if (t !== keep && String(s.userId) === String(userId) && String(s.companyId) === String(companyId)) { SESSIONS.delete(t); SESSIONS.kicked.set(t, Date.now()); n++; }
  }
  const old = Date.now() - 24 * 60 * 60 * 1000;
  for (const [t, at] of SESSIONS.kicked) if (at < old) SESSIONS.kicked.delete(t);
  return n;
};
module.exports = SESSIONS;
