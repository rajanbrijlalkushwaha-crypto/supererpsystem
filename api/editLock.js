/* Who has a record open for editing — so another user sees "PO … is being edited by Rajan" before changing it too.
 * Kept in memory only (a server restart forgets it). An open edit form says so every 20 s and names its socket:
 * closing the form, the tab or the window ends it at once (the socket drops); one not heard of for 60 s is no
 * longer counted (PC switched off, network gone). Every change is pushed to all screens ("edit:changed").
 *   POST   /api/edit-lock         { module, id }  → I have it open; answers the others who have it open
 *   DELETE /api/edit-lock?module=&id=             → I closed it
 *   GET    /api/edit-lock?module=                  → every record of that module open now: [{ id, userId, userName, since }]
 */
const express = require('express');
const { resolveUser } = require('./helpers');

const router = express.Router();
const OPEN = new Map();   // `${cid}|${module}|${id}|${userId}` → { cid, module, id, userId, userName, since, beat, sid }
let io = null;
const changed = (cid, module) => { try { io && io.emit('edit:changed', { companyId: cid, module }); } catch { /* no sockets */ } };
const ALIVE_MS = 60 * 1000;
const ok = v => /^[\w-]{1,40}$/.test(String(v || ''));
const alive = x => Date.now() - x.beat < ALIVE_MS;

const needUser = (req, res, next) => {
  const u = resolveUser(req);
  if (!u || !u.companyId) return res.status(401).json({ error: 'Please log in again.' });
  req.erpUser = u; next();
};
const others = (u, module, id) => [...OPEN.values()]
  .filter(x => alive(x) && x.cid === u.companyId && x.module === module && x.id === id && String(x.userId) !== String(u.id))
  .map(({ userId, userName, since }) => ({ userId, userName, since }));

router.post('/', needUser, (req, res) => {
  const { module, id } = req.body || {};
  if (!ok(module) || !ok(id)) return res.status(400).json({ error: 'module and id are needed' });
  const u = req.erpUser, k = `${u.companyId}|${module}|${id}|${u.id}`;
  const was = OPEN.get(k);
  const sid = /^[\w-]{1,40}$/.test(String(req.body.sid || '')) ? String(req.body.sid) : (was && was.sid) || '';
  OPEN.set(k, { cid: u.companyId, module: String(module), id: String(id), userId: u.id, userName: u.name || u.username || '',
    since: was && alive(was) ? was.since : new Date().toISOString(), beat: Date.now(), sid });
  if (!was || !alive(was)) changed(u.companyId, String(module));
  res.json({ others: others(u, String(module), String(id)) });
});
router.delete('/', needUser, (req, res) => {
  const { module, id } = req.query;
  if (OPEN.delete(`${req.erpUser.companyId}|${module}|${id}|${req.erpUser.id}`)) changed(req.erpUser.companyId, String(module));
  res.json({ ok: true });
});
router.get('/', needUser, (req, res) => {
  const { module } = req.query;
  if (!ok(module)) return res.status(400).json({ error: 'module is needed' });
  const u = req.erpUser;
  res.json([...OPEN.values()].filter(x => alive(x) && x.cid === u.companyId && x.module === module)
    .map(({ id, userId, userName, since }) => ({ id, userId, userName, since, mine: String(userId) === String(u.id) })));
});

// forget old entries now and then
setInterval(() => { for (const [k, x] of OPEN) if (!alive(x)) { OPEN.delete(k); changed(x.cid, x.module); } }, 15 * 1000).unref();

module.exports = router;
/* server.js: the socket server, and a socket that dropped (tab / window closed) → its open forms end now */
module.exports.setIo = s => { io = s; };
module.exports.dropSocket = sid => { for (const [k, x] of OPEN) if (x.sid && x.sid === sid) { OPEN.delete(k); changed(x.cid, x.module); } };
