/* Maker-checker: one person enters, another approves.
   Whoever entered a record (created it, edited it or sent it for approval — from its audit trail, or its
   createdBy / submittedBy) may not approve it, whatever their role. The server refuses it too (api/helpers.js);
   this only greys the Approve button and says why. */
const low = v => String(v ?? '').trim().toLowerCase();
const NOT_ENTRY = /approv|reject|cancel|print|mail|whatsapp|share|view|download|delet|extended|deliver|sign/i;

export const SELF_APPROVAL_MSG = 'You entered this entry, so you cannot approve it. Another user must approve it (one person enters, another approves).';

function makersOf(rec) {
  const out = [];
  (Array.isArray(rec && rec.audit) ? rec.audit : []).forEach(a => { if (a && a.by && typeof a.by === 'object' && !NOT_ENTRY.test(a.action || '')) out.push(a.by); });
  ['createdBy', 'submittedBy', 'enteredBy', 'preparedBy'].forEach(k => {
    const v = rec && rec[k];
    if (v && typeof v === 'object') out.push(v);
    else if (v && low(v) !== 'system') out.push({ name: String(v) });
  });
  return out;
}

/* true when this login entered the record */
export function enteredByMe(rec, user) {
  if (!rec || !user) return false;
  /* a cancel request: the entry is the request — only whoever asked to cancel may not approve it */
  const who = rec.status === 'cancel-requested' && rec.cancelRequest ? [rec.cancelRequest.by].filter(Boolean) : makersOf(rec);
  return who.some(m => {
    if (m.id != null && user.id != null) return String(m.id) === String(user.id);
    if (m.username) return low(m.username) === low(user.username) || low(m.username) === low(user.name);
    return !!m.name && low(m.name) !== 'system' && (low(m.name) === low(user.name) || low(m.name) === low(user.username));
  });
}
