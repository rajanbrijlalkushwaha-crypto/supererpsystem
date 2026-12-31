const express = require('express');
const path    = require('path');
const fs      = require('fs');
const { ROOT, upload, saveJson } = require('./helpers');
const jstore  = require('./json-store');

const companyDir      = (companyId) => path.join(ROOT, 'Database', 'Companies', companyId);
const companyJsonPath = (companyId) => path.join(companyDir(companyId), 'company.json');
const companyLogoDir  = (companyId) => path.join(companyDir(companyId), 'logo');
const companyBankDir  = (companyId) => path.join(companyDir(companyId), 'bank');
/* the bank's cancelled cheque and payment QR (images) — printed with the sales order / bill / PI */
const BANK_FILES = { cheque: 'chequeFileName', qr: 'qrFileName' };
const coFiles = upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'cheque', maxCount: 1 }, { name: 'qr', maxCount: 1 }]);
const fileOf = (req, k) => (req.files && req.files[k] && req.files[k][0]) || null;
/* save / remove the cheque and QR images; returns the file names to keep in company.json */
function bankFiles(req, companyId, prev = {}) {
  const out = {};
  Object.entries(BANK_FILES).forEach(([k, field]) => {
    const up = fileOf(req, k);
    if (up) {
      if (!/^image\//.test(up.mimetype || '')) throw new Error(`The ${k === 'qr' ? 'QR code' : 'cancelled cheque'} must be an image (JPG / PNG).`);
      const ext = (path.extname(up.originalname || '').toLowerCase().match(/^\.(png|jpe?g|webp|gif)$/) || ['.png'])[0];
      const name = `${k}-${Date.now()}${ext}`;
      fs.mkdirSync(companyBankDir(companyId), { recursive: true });
      fs.writeFileSync(path.join(companyBankDir(companyId), name), up.buffer);
      out[field] = name;
    } else if (String(req.body[`remove_${k}`]) === 'true') out[field] = '';
    else out[field] = prev[field] || '';
  });
  return out;
}
const db = require('../db');

const router = express.Router();
const T = require('./tenant');
/* a login belongs to one company: it may change only that company */
const ownOnly = (req, res, next) => (String(req.params.companyId) === String(req.authUser && req.authUser.companyId)
  ? next() : res.status(403).json({ error: 'This login is for another company.' }));

const toApiRow = r => ({
  companyId:    r.id || r.companyId,
  companyName:  r.company_name || r.companyName,
  address:      r.address,
  city:         r.city,
  state:        r.state,
  pincode:      r.pincode,
  gstin:        r.gstin,
  pan:          r.pan,
  email:        r.email,
  phone:        r.phone,
  website:      r.website,
  bankName:     r.bank_name || r.bankName,
  bankAccount:  r.bank_account || r.bankAccount,
  bankIfsc:     r.bank_ifsc || r.bankIfsc,
  bankBranch:   r.bank_branch || r.bankBranch,
  // court jurisdiction printed on documents (city / district) — kept in the company JSON
  jurisdiction: r.jurisdiction != null ? r.jurisdiction : ((jstore.readOneCompany(r.id || r.companyId) || {}).jurisdiction || ''),
  chequeFileName: r.chequeFileName != null ? r.chequeFileName : ((jstore.readOneCompany(r.id || r.companyId) || {}).chequeFileName || ''),
  qrFileName: r.qrFileName != null ? r.qrFileName : ((jstore.readOneCompany(r.id || r.companyId) || {}).qrFileName || ''),
  isDefault:    r.is_default !== undefined ? !!r.is_default : !!r.isDefault,
  logoFileName: r.logo_file || r.logoFileName || '',
  createdAt:    r.created_at || r.createdAt,
  updatedAt:    r.updated_at || r.updatedAt,
});

// GET - List all companies
router.get('/', async (req, res) => {
  try {
    const mine = r => String(r.companyId) === String(req.authUser && req.authUser.companyId);   // only the login's own company
    if (!db.connected) {
      return res.json(jstore.readAllCompanies().map(toApiRow).filter(mine));
    }
    const [rows] = await db.query('SELECT * FROM companies ORDER BY id');
    res.json(rows.map(toApiRow).filter(mine));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* GET /:companyId/size — how much space the company takes on the server (admin only):
   text = the records (.json), attachments = every other file (PDFs, photos …). Walked from disk, kept 5 minutes. */
const sizeCache = new Map();
async function dirSize(dir, acc) {
  let ents = [];
  try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await dirSize(p, acc);
    else if (e.isFile()) {
      try { const st = await fs.promises.stat(p); if (/\.json$/i.test(e.name)) { acc.text += st.size; acc.textFiles += 1; } else { acc.att += st.size; acc.attFiles += 1; } } catch { /* gone */ }
    }
  }
  return acc;
}
router.get('/:companyId/size', ownOnly, async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'admin') return res.status(403).json({ error: 'Only an Admin can see this.' });
    const co = String(req.params.companyId).replace(/[^\w-]/g, '');
    const c = sizeCache.get(co);
    if (c && Date.now() - c.at < 300000 && !req.query.fresh) return res.json(c.v);
    const a = await dirSize(path.join(ROOT, 'Database', 'Companies', co), { text: 0, textFiles: 0, att: 0, attFiles: 0 });
    const v = { ...a, total: a.text + a.att, at: Date.now() };
    sizeCache.set(co, { at: Date.now(), v });
    res.json(v);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST - Create company
router.post('/', coFiles, async (req, res) => {
  try {
    const { companyName, address, city, state, pincode, gstin, pan, email, phone, website, bankName, bankAccount, bankIfsc, bankBranch, isDefault, jurisdiction } = req.body;

    let companyId;
    if (db.connected) {
      const [rows] = await db.query('SELECT id FROM companies ORDER BY id DESC LIMIT 1');
      let maxNum = 0;
      if (rows.length) maxNum = parseInt(rows[0].id.replace('C', ''), 10) || 0;
      companyId = 'C' + (maxNum + 1);
    } else {
      companyId = jstore.nextCompanyId();
    }

    let logoFile = '';
    if (fileOf(req, 'logo')) {
      req.file = fileOf(req, 'logo');
      logoFile = req.file.originalname;
      const logoDir = companyLogoDir(companyId);
      fs.mkdirSync(logoDir, { recursive: true });
      fs.writeFileSync(path.join(logoDir, logoFile), req.file.buffer);
    }

    if (db.connected) {
      await db.query(
        `INSERT INTO companies (id, company_name, address, city, state, pincode, gstin, pan, email, phone, website, bank_name, bank_account, bank_ifsc, is_default, logo_file)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [companyId, companyName, address, city, state, pincode, gstin, pan, email, phone, website, bankName, bankAccount, bankIfsc, isDefault === 'true' ? 1 : 0, logoFile]
      );
    }

    const now = new Date().toISOString();
    saveJson(companyJsonPath(companyId), {
      companyId, companyName, address, city, state, pincode, gstin, pan,
      email, phone, website, bankName, bankAccount, bankIfsc, bankBranch, jurisdiction: String(jurisdiction || '').trim(),
      isDefault: isDefault === 'true', logoFileName: logoFile, ...bankFiles(req, companyId),
      createdAt: now, updatedAt: now,
    });

    // Create isolated folder structure for this company
    [
      'SalesOrder', 'PurchaseOrder', 'Payments', 'Journals', 'Expenses', 'Assets',
      'Accounts/Banks', 'GDN', 'GRN', 'SalesInvoice', 'PurchaseInvoice',
      'ManufacturingJobSheets', 'Stock', 'Items', 'Projects', 'Client', 'Vendor', 'logo',
    ].forEach(sub => fs.mkdirSync(path.join(companyDir(companyId), sub), { recursive: true }));

    /* the new company has its own users: the person who made it is its first admin (same username and password).
       Sign out and sign in to the new company to use it. */
    const me = T.readUsers(req.authUser.companyId).find(u => u.id === req.authUser.userId);
    if (me && !T.readUsers(companyId).length) T.writeUsers(companyId, [{ ...me, role: 'admin', permissions: null, createdAt: now, updatedAt: now }]);

    res.json({ success: true, companyId, message: `Company created. Sign out and sign in to ${companyName || companyId} with your same username and password to use it.` });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT - Update company
router.put('/:companyId', ownOnly, coFiles, async (req, res) => {
  try {
    const { companyId } = req.params;
    const { companyName, address, city, state, pincode, gstin, pan, email, phone, website, bankName, bankAccount, bankIfsc, bankBranch, isDefault, jurisdiction } = req.body;

    let logoFile = '';
    if (db.connected) {
      const [rows] = await db.query('SELECT * FROM companies WHERE id = ?', [companyId]);
      if (!rows.length) return res.status(404).json({ error: 'Company not found' });
      logoFile = rows[0].logo_file || '';
    } else {
      const existing = jstore.readOneCompany(companyId);
      if (!existing) return res.status(404).json({ error: 'Company not found' });
      logoFile = existing.logoFileName || '';
    }

    if (fileOf(req, 'logo')) {
      req.file = fileOf(req, 'logo');
      logoFile = req.file.originalname;
      const logoDir = companyLogoDir(companyId);
      fs.mkdirSync(logoDir, { recursive: true });
      fs.writeFileSync(path.join(logoDir, logoFile), req.file.buffer);
    }

    if (db.connected) {
      await db.query(
        `UPDATE companies SET company_name=?, address=?, city=?, state=?, pincode=?, gstin=?, pan=?, email=?, phone=?, website=?, bank_name=?, bank_account=?, bank_ifsc=?, is_default=?, logo_file=? WHERE id=?`,
        [companyName, address, city, state, pincode, gstin, pan, email, phone, website, bankName, bankAccount, bankIfsc, isDefault === 'true' ? 1 : 0, logoFile, companyId]
      );
    }

    /* keep every other field already saved for the company; store / factory locations come as a JSON list */
    const prev = jstore.readOneCompany(companyId) || {};
    let locations = prev.locations || [];
    if (req.body.locations != null) {
      try {
        const l = JSON.parse(req.body.locations);
        if (Array.isArray(l)) locations = l.map(x => ({ name: String(x?.name || '').trim().slice(0, 120), type: x?.type === 'Factory' ? 'Factory' : 'Store', address: String(x?.address || '').trim().slice(0, 300) })).filter(x => x.name);
      } catch { /* keep the saved list */ }
    }
    saveJson(companyJsonPath(companyId), {
      ...prev,
      companyId, companyName, address, city, state, pincode, gstin, pan,
      email, phone, website, bankName, bankAccount, bankIfsc, bankBranch, jurisdiction: jurisdiction != null ? String(jurisdiction).trim() : (prev.jurisdiction || ''),
      isDefault: isDefault === 'true', logoFileName: logoFile, locations, ...bankFiles(req, companyId, prev),
      updatedAt: new Date().toISOString(),
    });

    res.json({ success: true, message: 'Company updated successfully' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE - Delete company
router.delete('/:companyId', ownOnly, async (req, res) => {
  try {
    if (db.connected) {
      const [result] = await db.query('DELETE FROM companies WHERE id = ?', [req.params.companyId]);
      if (!result.affectedRows) return res.status(404).json({ error: 'Company not found' });
    }
    // Remove JSON backup too
    const fp = companyJsonPath(req.params.companyId);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/companies/logo/:fileName — serve the logo from the company's own folder (old shared folder as a fallback)
/* district of an Indian pincode (India Post) — the "Place" printed on certificates. Only the pincode is sent.
   Cached in memory and in Database/pincode-district.json, so each pincode is looked up once. */
const PIN_CACHE = path.join(ROOT, 'Database', 'pincode-district.json');
let pinCache = null;
router.get('/district/:pincode', async (req, res) => {
  const pin = String(req.params.pincode || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(pin)) return res.json({ district: '' });
  if (!pinCache) { try { pinCache = JSON.parse(fs.readFileSync(PIN_CACHE, 'utf8')); } catch { pinCache = {}; } }
  if (pinCache[pin]) return res.json({ district: pinCache[pin] });
  try {
    const r = await fetch(`https://api.postalpincode.in/pincode/${pin}`, { signal: AbortSignal.timeout(6000) });
    const offices = ((await r.json())[0] || {}).PostOffice || [];
    const count = {};
    offices.forEach(o => { const d = String(o.District || '').trim(); if (d) count[d] = (count[d] || 0) + 1; });
    const district = Object.keys(count).sort((a, b) => count[b] - count[a])[0] || '';   // most of the pincode's post offices
    if (district) { pinCache[pin] = district; try { fs.writeFileSync(PIN_CACHE, JSON.stringify(pinCache, null, 2)); } catch { /* memory only */ } }
    res.json({ district });
  } catch { res.json({ district: '' }); }
});

router.get('/logo/:fileName', (req, res) => {
  try {
    const fileName   = req.params.fileName;
    const companyId  = req.query.companyId || '';
    // Try per-company folder first, then legacy shared folder
    const perCompany = companyId ? path.join(companyLogoDir(companyId), fileName) : null;
    const legacy     = path.join(ROOT, 'Database', 'Companies', 'logos', fileName);
    const fp = (perCompany && fs.existsSync(perCompany)) ? perCompany
             : fs.existsSync(legacy) ? legacy : null;
    // every print asks for the logo: keep it in the browser (10 min fresh, then shown at once and re-checked in the background)
    if (fp) res.sendFile(path.resolve(fp), { cacheControl: false, headers: { 'Cache-Control': 'private, max-age=600, stale-while-revalidate=604800' } });
    else res.status(404).json({ error: 'Logo not found' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/companies/bankfile/:kind?companyId= — the cancelled cheque / QR image of the login's own company
router.get('/bankfile/:kind', (req, res) => {
  const field = BANK_FILES[req.params.kind];
  const companyId = String(req.query.companyId || '').replace(/[^A-Za-z0-9]/g, '');
  if (!field || !companyId) return res.status(400).json({ error: 'kind and companyId required' });
  if (String(companyId) !== String(req.authUser && req.authUser.companyId)) return res.status(403).json({ error: 'This login is for another company.' });
  const name = (jstore.readOneCompany(companyId) || {})[field];
  const fp = name && path.join(companyBankDir(companyId), path.basename(name));
  if (!fp || !fs.existsSync(fp)) return res.status(404).json({ error: 'Not uploaded' });
  res.sendFile(path.resolve(fp));
});

module.exports = router;
