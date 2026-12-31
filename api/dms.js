/* DMS — every attached document of the company in one place, folder by folder (view only).
 *   GET /api/dms/tree?companyId=     folders → records → files (only the folders the login may see)
 *   GET /api/dms/file?companyId=&path=<rel>[&dl=1]   open (or download) one file
 *
 * The files stay where each module keeps them (Database/Companies/<cid>/<Module>/<record>/docs/…);
 * this only lists and serves them. Nothing is changed or deleted here.
 *
 * ACCESS — "Documents" is a grant-only menu (permission `dms`): admin = all; anyone else only with
 * permissions.dms.view ticked. On top of that a folder shows only if the login may also view that
 * module (Sales Order docs need Sales Order view, HR docs need HR view …). */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { ROOT, resolveUser } = require('./helpers');

const router = express.Router();
const coDir = co => path.join(ROOT, 'Database', 'Companies', String(co).replace(/[^\w-]/g, ''));
const cid = req => String(req.query.companyId || '');

/* folder → shown name, the module permission it needs, and the order on screen.
   A folder not listed here is not shown (chat files, user photos, passwords, logo …). */
const FOLDERS = [
  ['SalesOrder', 'Sales Order', 'salesOrder'],
  ['ProformaInvoices', 'Proforma Invoice', 'salesOrder'],
  ['SalesBills', 'Sales Bill', 'salesBill'],
  ['DeliveryChallan', 'Delivery Challan', 'salesBill'],
  ['PurchaseOrder', 'Purchase Order', 'purchaseOrder'],
  ['GRN', 'Goods Receipt', 'purchaseOrder'],
  ['PurchaseBills', 'Purchase Bill', 'purchaseBill'],
  ['Client', 'Client', 'client'],
  ['Vendor', 'Vendor', 'vendor'],
  ['Expenses', 'Expense', 'accExpense'],
  ['Journals', 'Journal', 'accJournal'],
  ['Payments', 'Payment', 'accPayment'],
  ['Deposits', 'BG / FD / SD', 'accDeposit'],
  ['ManufacturingJobSheets', 'Job Sheet', 'jobSheets'],
  ['Projects', 'Project', 'project'],
  ['Couriers', 'Courier', 'courier'],
  ['HR', 'HR', 'hr'],
  ['Insurance', 'Insurance', 'insurance'],
  ['Office', 'Office Suite', 'office'],
  ['FinancialDocs', 'Financial Documents', 'admin'],
];
const GRANT_ONLY = new Set(['courier', 'dms']);

function userOf(sess) {
  try { return require('./tenant').readUsers(sess.companyId).find(x => String(x.id) === String(sess.id)) || null; } catch { return null; }
}
/* same rule as the screens' can(): admin all; no permission list = the older menus but not grant-only ones */
function may(sess, u, key) {
  if (sess.role === 'admin') return true;
  if (key === 'admin') return false;
  const p = u && u.permissions;
  if (p == null) return !GRANT_ONLY.has(key);
  return !!(p[key] && p[key].view);
}
const guard = (req, res, next) => {
  const sess = resolveUser(req);
  if (!sess) return res.status(401).json({ error: 'Please log in again.' });
  if (String(cid(req)) !== String(sess.companyId)) return res.status(403).json({ error: 'This login is for another company.' });
  const u = userOf(sess);
  if (!may(sess, u, 'dms')) return res.status(403).json({ error: 'You do not have the Documents permission — ask your admin (Admin → Users → permissions).' });
  req.dmsOk = key => may(sess, u, key);
  next();
};

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const NO_FIELDS = ['orderNo', 'poNumber', 'poNo', 'invoiceNo', 'billNo', 'dcNo', 'grnNo', 'piNo', 'proformaNo', 'jobSheetNo', 'jsNo', 'voucherNo', 'expenseNo', 'journalNo', 'paymentNo', 'depositNo', 'policyNo', 'claimNo', 'courierNo', 'docketNo', 'employeeCode', 'title'];
const PARTY_FIELDS = ['customerName', 'clientName', 'vendorName', 'partyName', 'paidTo', 'payee', 'companyName', 'name', 'employeeName', 'insurer'];
/* the document's own number first (a bill also carries its order no.) */
const OWN_NO = { SalesBills: ['billNo', 'invoiceNo'], PurchaseBills: ['billNo', 'vendorBillNo', 'invoiceNo'], DeliveryChallan: ['dcNo'], GRN: ['grnNo'], ProformaInvoices: ['piNo', 'proformaNo'] };
/* older purchase-bill files were saved under SalesBills/PB…/docs (see api/bills.js findBillDoc) — they belong to Purchase Bill */
const homeOf = (dirName, id) => (dirName === 'SalesBills' && /^PB/i.test(id) ? 'PurchaseBills' : dirName);
const pick = (o, ks) => { for (const k of ks) { const v = o && o[k]; if (v != null && String(v).trim()) return String(v).trim(); } return ''; };

/* the record's own JSON: <Module>/<id>/<id>*.json or <Module>/<id>.json */
function recInfo(modDir, id, mod) {
  let o = null;
  const d = path.join(modDir, id);
  try {
    if (fs.statSync(d).isDirectory()) {
      const js = fs.readdirSync(d).filter(x => x.endsWith('.json') && !/^communication/i.test(x));
      const own = js.find(x => x.startsWith(id)) || js[0];
      if (own) o = readJson(path.join(d, own));
    }
  } catch { /* not a folder */ }
  if (!o) o = readJson(path.join(modDir, `${id}.json`));
  if (!o || typeof o !== 'object') return { no: '', party: '', date: '' };
  return { no: pick(o, [...(OWN_NO[mod] || []), ...NO_FIELDS]), party: pick(o, PARTY_FIELDS), date: String(o.orderDate || o.poDate || o.invoiceDate || o.billDate || o.dcDate || o.date || o.createdAt || '').slice(0, 10) };
}

/* every file under a folder (not .json), with its path below that folder */
function walk(dir, rel, out, depth) {
  if (depth > 6) return;
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name), r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(p, r, out, depth + 1);
    else if (e.isFile() && !/\.json$/i.test(e.name) && !e.name.startsWith('.')) {
      try { const st = fs.statSync(p); out.push({ rel: r, size: st.size, mtime: st.mtimeMs }); } catch { /* gone */ }
    }
  }
}
/* "1779688576366-Sales Order.pdf" → name "Sales Order.pdf", time from the stamp */
const nice = f => { const m = /^(\d{12,14})-(.+)$/.exec(f); return m ? { name: m[2], at: Number(m[1]) } : { name: f, at: 0 }; };

function build(co) {
  const base = coDir(co), byHome = new Map();   // folder key → Map(id → record)
  for (const [dirName] of FOLDERS) {
    const files = [];
    walk(path.join(base, dirName), '', files, 0);
    for (const f of files) {
      const parts = f.rel.split('/');
      let id = parts.length > 1 ? parts[0] : '';
      if (id === 'docs' && parts.length > 2) id = parts[1];      // HR-style <mod>/docs/<id>/file
      id = id.replace(/^docs-/, '');                              // Expenses / Journals: docs-<id>/file
      const home = homeOf(dirName, id);
      if (!byHome.has(home)) byHome.set(home, new Map());
      const recs = byHome.get(home);
      if (!recs.has(id)) recs.set(id, { id, files: [] });
      const n = nice(parts[parts.length - 1]);
      recs.get(id).files.push({ path: `${dirName}/${f.rel}`, name: n.name, size: f.size, at: n.at || f.mtime });
    }
  }
  const folders = [];
  for (const [dirName, label, perm] of FOLDERS) {
    const recs = byHome.get(dirName);
    if (!recs || !recs.size) continue;                            // no files → the folder is not shown
    const modDir = path.join(base, dirName);
    const records = [...recs.values()].map(r => {
      const info = r.id ? recInfo(modDir, r.id, dirName) : { no: '', party: '', date: '' };
      r.files.sort((a, b) => b.at - a.at);
      return { ...r, ...info, size: r.files.reduce((s, x) => s + x.size, 0), last: r.files[0].at };
    }).sort((a, b) => b.last - a.last);
    folders.push({ key: dirName, label, perm, records, files: records.reduce((n, r) => n + r.files.length, 0), size: records.reduce((n, r) => n + r.size, 0) });
  }
  return folders;
}
const cache = new Map();   // co → { at, folders }  (a minute; the folders are walked from disk)

router.get('/tree', guard, (req, res) => {
  try {
    const co = cid(req);
    let c = cache.get(co);
    if (!c || Date.now() - c.at > 60000 || req.query.fresh) { c = { at: Date.now(), folders: build(co) }; cache.set(co, c); }
    res.json(c.folders.filter(f => req.dmsOk(f.perm)).map(({ perm, ...f }) => f));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/file', guard, (req, res) => {
  const rel = String(req.query.path || '').replace(/\\/g, '/');
  const top = rel.split('/')[0];
  const seg = rel.split('/');
  const f = FOLDERS.find(x => x[0] === homeOf(top, seg[1] || ''));
  if (!f || rel.split('/').some(s => s === '..' || s === '') || /\.json$/i.test(rel)) return res.status(400).json({ error: 'Not a document' });
  if (!req.dmsOk(f[2])) return res.status(403).json({ error: `You do not have the ${f[1]} permission.` });
  const base = path.resolve(coDir(cid(req))), full = path.resolve(base, rel);
  if (!full.startsWith(base + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return res.status(404).json({ error: 'File not found' });
  const name = nice(path.basename(full)).name;
  if (req.query.dl) return res.download(full, name);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.sendFile(full);
});

module.exports = router;
