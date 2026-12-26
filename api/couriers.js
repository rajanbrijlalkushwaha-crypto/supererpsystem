/**
 * couriers.js — Couriers we send (outward: against a sales order, or without any order) and couriers we receive
 *   (inward: against a sales order, a purchase order, or without any order).
 *
 * Stored at Database/Companies/{co}/Couriers/{id}/{id}.json, its files in Database/Companies/{co}/Couriers/{id}/files/
 *   { courierId: 970001…, sentDate, orderId, orderNo, orderDate, clientName, sentTo, address, phone,
 *     courierName, docketNo, contents, packets, weight, charges, remarks,
 *     status: 'sent' | 'delivered' | 'deleted', deliveredOn, receivedBy,
 *     receipts: [{ name, file, size, at, by }], pods: [{ … }], createdBy, audit[] }
 * The receipt (booking slip) is uploaded when it is sent, the POD when it is delivered — many files each.
 * A delete only marks it deleted.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { ROOT, auditEntry, pushAudit, resolveUser } = require('./helpers');

const router = express.Router();
const dir = co => path.join(ROOT, 'Database', 'Companies', String(co), 'Couriers');
const recDir = (co, id) => path.join(dir(co), String(id));
const file = (co, id) => path.join(recDir(co, id), `${id}.json`);
const filesDir = (co, id) => path.join(recDir(co, id), 'files');
const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJSON = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d, null, 2)); };
const cid = req => String(req.query.companyId || req.body?.companyId || '');
const s = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const n = v => Math.round((parseFloat(v) || 0) * 100) / 100;
const who = req => { const u = resolveUser(req); return u ? (u.name || u.username || '') : ''; };
const BASE = 970000;
const MAX_FILES = 20;
const OK_EXT = /\.(pdf|jpe?g|png|gif|webp|bmp|heic|tiff?|docx?|xlsx?|txt|eml|msg|zip)$/i;

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: MAX_FILES * 2 } });
const withFiles = upload.fields([{ name: 'receipt', maxCount: MAX_FILES }, { name: 'pod', maxCount: MAX_FILES }]);

function listAll(co) {
  const d = dir(co);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(x => /^\d+$/.test(x)).map(x => readJSON(file(co, x))).filter(Boolean)
    .sort((a, b) => String(b.sentDate || '').localeCompare(String(a.sentDate || '')) || b.courierId - a.courierId);
}
/* the form comes as multipart: the fields in "data" (JSON), the files in "receipt" / "pod" */
const bodyOf = req => { try { return typeof req.body?.data === 'string' ? JSON.parse(req.body.data) : (req.body || {}); } catch { return {}; } };
function clean(b) {
  const inward = b.direction === 'in';
  const delivered = !inward && b.status === 'delivered';
  return {
    direction: inward ? 'in' : 'out', orderKind: inward && b.orderKind === 'po' && b.orderId ? 'po' : b.orderId ? 'so' : '',
    sentDate: s(b.sentDate, 10), orderId: s(b.orderId, 30), orderNo: s(b.orderNo, 60), orderDate: s(b.orderDate, 10), clientName: s(b.clientName, 200),
    sentTo: s(b.sentTo, 200), address: s(b.address, 500), phone: s(b.phone, 60),
    courierName: s(b.courierName, 100), docketNo: s(b.docketNo, 80), contents: s(b.contents, 500),
    packets: Math.max(0, Math.round(n(b.packets))), weight: s(b.weight, 30), charges: n(b.charges), remarks: s(b.remarks, 1000),
    status: inward ? 'received' : delivered ? 'delivered' : 'sent', deliveredOn: delivered ? s(b.deliveredOn, 10) : '', receivedBy: inward || delivered ? s(b.receivedBy, 120) : '',
  };
}
const IN = b => b.direction === 'in';
const check = b => (!b.sentDate ? (IN(b) ? 'Enter the date it was received.' : 'Enter the date it was sent.') : !b.courierName ? 'Pick the courier company (or Other and type its name).'
  : !b.docketNo && b.courierName !== 'By Hand' ? 'Enter the docket / AWB no.' : !b.sentTo ? (IN(b) ? 'Enter who it came from.' : 'Enter who it is sent to.')
    : b.status === 'delivered' && !b.deliveredOn ? 'Enter the delivery date.' : b.status === 'delivered' && b.deliveredOn < b.sentDate ? 'The delivery date is before the date it was sent.' : '');
const badFile = req => ['receipt', 'pod'].flatMap(k => (req.files?.[k] || [])).find(f => !OK_EXT.test(f.originalname || ''));
/* write the uploaded files of one kind; returns their entries */
function saveFiles(req, co, id, kind) {
  const out = [];
  const d = filesDir(co, id);
  (req.files?.[kind] || []).forEach((f, i) => {
    fs.mkdirSync(d, { recursive: true });
    const ext = (path.extname(f.originalname || '').toLowerCase().match(/^\.[a-z0-9]{1,5}$/) || [''])[0];
    const name = `${kind}-${Date.now()}-${i}${ext}`;
    fs.writeFileSync(path.join(d, name), f.buffer);
    out.push({ name: s(f.originalname, 200) || name, file: name, size: f.size, at: new Date().toISOString(), by: who(req) });
  });
  return out;
}
const sendErr = (res, e) => res.status(500).json({ error: e.message });

/* ACCESS — Courier is a grant-only menu: admin = all; anyone else only with permissions.courier[action] ticked
   (a user with no permission list does not get it, unlike the older menus). */
function allowed(sess, action) {
  if (sess.role === 'admin') return true;
  let u = null;
  try { u = require('./tenant').readUsers(sess.companyId).find(x => String(x.id) === String(sess.id)); } catch { /* no users file */ }
  return !!(u && u.permissions && u.permissions.courier && u.permissions.courier[action]);
}
const guard = action => (req, res, next) => {
  const sess = resolveUser(req);
  if (!sess) return res.status(401).json({ error: 'Please log in again.' });
  if (!allowed(sess, action)) return res.status(403).json({ error: 'You do not have the Courier permission — ask your admin (Admin → Users → permissions).' });
  next();
};

router.get('/', guard('view'), (req, res) => {
  const co = cid(req); if (!co) return res.status(400).json({ error: 'companyId required' });
  res.json(listAll(co).filter(r => r.status !== 'deleted'));
});

router.post('/', guard('create'), withFiles, (req, res) => {
  try {
    const co = cid(req); if (!co) return res.status(400).json({ error: 'companyId required' });
    const body = clean(bodyOf(req));
    const err = check(body); if (err) return res.status(400).json({ error: err });
    const bad = badFile(req); if (bad) return res.status(400).json({ error: `"${bad.originalname}" — only PDF, image, Word, Excel or mail files can be attached.` });
    const courierId = listAll(co).reduce((m, r) => Math.max(m, r.courierId || 0), BASE) + 1;
    const now = new Date().toISOString();
    const rec = { courierId, ...body, receipts: saveFiles(req, co, courierId, 'receipt'), pods: body.direction === 'in' ? [] : saveFiles(req, co, courierId, 'pod'),
      createdBy: who(req), createdAt: now, updatedAt: now, audit: [auditEntry(req, 'created')] };
    writeJSON(file(co, courierId), rec);
    res.json(rec);
  } catch (e) { sendErr(res, e); }
});

/* edit: the fields, new files added, and files named in removeReceipts / removePods taken away */
router.put('/:id', guard('edit'), withFiles, (req, res) => {
  try {
    const co = cid(req); if (!co) return res.status(400).json({ error: 'companyId required' });
    const old = readJSON(file(co, req.params.id));
    if (!old || old.status === 'deleted') return res.status(404).json({ error: 'Courier entry not found.' });
    const raw = bodyOf(req), body = clean(raw);
    const err = check(body); if (err) return res.status(400).json({ error: err });
    const bad = badFile(req); if (bad) return res.status(400).json({ error: `"${bad.originalname}" — only PDF, image, Word, Excel or mail files can be attached.` });
    const keep = (list, gone) => { const g = new Set(Array.isArray(gone) ? gone.map(String) : []); return (list || []).filter(x => !g.has(String(x.file))); };
    const rec = { ...old, ...body, courierId: old.courierId,
      receipts: [...keep(old.receipts, raw.removeReceipts), ...saveFiles(req, co, old.courierId, 'receipt')],
      pods: [...keep(old.pods, raw.removePods), ...saveFiles(req, co, old.courierId, 'pod')],
      updatedAt: new Date().toISOString() };
    const action = old.status !== 'delivered' && rec.status === 'delivered' ? 'delivered' : 'edited';
    rec.audit = pushAudit(old, req, action);
    writeJSON(file(co, old.courierId), rec);
    res.json(rec);
  } catch (e) { sendErr(res, e); }
});

router.delete('/:id', guard('delete'), (req, res) => {
  try {
    const co = cid(req); if (!co) return res.status(400).json({ error: 'companyId required' });
    const old = readJSON(file(co, req.params.id));
    if (!old) return res.status(404).json({ error: 'Courier entry not found.' });
    const rec = { ...old, status: 'deleted', deletedAt: new Date().toISOString(), deletedBy: who(req) };
    rec.audit = pushAudit(old, req, 'deleted');
    writeJSON(file(co, old.courierId), rec);
    res.json({ ok: true });
  } catch (e) { sendErr(res, e); }
});

/* open an attached file (only one the entry lists) */
router.get('/:id/file/:name', guard('view'), (req, res) => {
  const co = cid(req); if (!co) return res.status(400).json({ error: 'companyId required' });
  const rec = readJSON(file(co, req.params.id));
  const all = rec ? [...(rec.receipts || []), ...(rec.pods || [])] : [];
  const x = all.find(f => f.file === req.params.name);
  const p = x && path.join(filesDir(co, rec.courierId), path.basename(x.file));
  if (!p || !fs.existsSync(p)) return res.status(404).json({ error: 'File not found.' });
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(x.name)}"`);
  res.sendFile(p);
});

module.exports = router;
