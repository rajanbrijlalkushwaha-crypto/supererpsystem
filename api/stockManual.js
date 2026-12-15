/**
 * stockManual.js — manual stock entries for Beta → Stock ("this material is lying here").
 *   Database/Companies/<cid>/StockManual/<id>.json
 *   { id, no 'SA0001', date, kind 'add'|'remove', place, placeType 'store'|'vendor', product, unit, qty,
 *     orderId, orderNo, customerName, remarks, createdBy, createdAt, updatedAt }
 * Only a record: Beta Stock adds it to (or takes it from) the place when it works out what is lying where.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const { ROOT, saveJson, deleteJson, resolveUser } = require('./helpers');

const router = express.Router();
const dirOf = cid => path.join(ROOT, 'Database', 'Companies', String(cid), 'StockManual');
const fileOf = (cid, id) => path.join(dirOf(cid), `${Number(id)}.json`);
const s = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const who = req => { const u = resolveUser(req); return u ? (u.name || u.username || '') : ''; };
const readAll = cid => {
  const d = dirOf(cid);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => f.endsWith('.json'))
    .map(f => { try { return JSON.parse(fs.readFileSync(path.join(d, f), 'utf-8')); } catch { return null; } }).filter(Boolean);
};
const companyOf = req => { const c = s(req.query.companyId || req.body?.companyId, 20); return /^[A-Za-z0-9_-]+$/.test(c) ? c : ''; };
const clean = b => ({
  date: isDate(b.date) ? b.date : new Date().toISOString().slice(0, 10),
  kind: b.kind === 'remove' ? 'remove' : 'add',
  place: s(b.place), placeType: b.placeType === 'vendor' ? 'vendor' : 'store',
  product: s(b.product), unit: s(b.unit, 20) || 'NOS', qty: Math.max(0, Math.round((Number(b.qty) || 0) * 1000) / 1000),
  orderId: s(b.orderId, 40), orderNo: s(b.orderNo, 60), customerName: s(b.customerName), remarks: s(b.remarks, 500),
});
const problem = r => (!r.place ? 'Choose where the material is lying.' : !r.product ? 'Write the product.' : !(r.qty > 0) ? 'Enter the qty.' : null);

router.get('/', (req, res) => {
  const cid = companyOf(req); if (!cid) return res.status(400).json({ error: 'companyId required' });
  res.json(readAll(cid).sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.id - a.id));
});
router.post('/', (req, res) => {
  const cid = companyOf(req); if (!cid) return res.status(400).json({ error: 'companyId required' });
  const r = clean(req.body || {}); const p = problem(r); if (p) return res.status(400).json({ error: p });
  const all = readAll(cid), id = all.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1, now = new Date().toISOString();
  const rec = { id, no: `SA${String(id).padStart(4, '0')}`, ...r, createdBy: who(req), createdAt: now, updatedAt: now };
  saveJson(fileOf(cid, id), rec);
  res.json(rec);
});
router.put('/:id', (req, res) => {
  const cid = companyOf(req); if (!cid) return res.status(400).json({ error: 'companyId required' });
  const f = fileOf(cid, req.params.id);
  if (!fs.existsSync(f)) return res.status(404).json({ error: 'Entry not found' });
  const old = JSON.parse(fs.readFileSync(f, 'utf-8'));
  const r = clean({ ...old, ...req.body }); const p = problem(r); if (p) return res.status(400).json({ error: p });
  const rec = { ...old, ...r, updatedBy: who(req), updatedAt: new Date().toISOString() };
  saveJson(f, rec);
  res.json(rec);
});
router.delete('/:id', (req, res) => {
  const cid = companyOf(req); if (!cid) return res.status(400).json({ error: 'companyId required' });
  const f = fileOf(cid, req.params.id);
  deleteJson(f);
  res.json({ success: true });
});

module.exports = router;
