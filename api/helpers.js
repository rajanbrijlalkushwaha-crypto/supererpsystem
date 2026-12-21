const path = require('path');
const fs = require('fs');
const multer = require('multer');

const ROOT = path.join(__dirname, '..');

const DB_BASE_PATH = path.join(ROOT, 'Database', 'Client');
if (!fs.existsSync(DB_BASE_PATH)) fs.mkdirSync(DB_BASE_PATH, { recursive: true });

// Use memory storage — files are written to disk inside each route handler
const upload = multer({ storage: multer.memoryStorage() });

// Get company-specific DB path — throws if no companyId
const getCompanyPath = (module, companyId) => {
  // Normalize: axios interceptor + manual query param can both fire, giving an array
  const cid = Array.isArray(companyId) ? companyId[0] : companyId;
  if (!cid || cid === 'undefined' || cid === 'null') {
    throw new Error('No company selected. Please select a company before performing this action.');
  }
  const p = path.join(ROOT, 'Database', 'Companies', cid, module);
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  return p;
};

// Helper: write buffered files to the client's docs folder
const saveUploadedFiles = (files, docsPath, fileNames = []) => {
  const saved = [];
  (files || []).forEach((file, i) => {
    const filename = Date.now() + i + '-' + file.originalname;
    fs.writeFileSync(path.join(docsPath, filename), file.buffer);
    saved.push({
      name: fileNames[i] || file.originalname,
      filePath: 'docs/' + filename,
      fileName: filename
    });
  });
  return saved;
};

// Generate next sequential ID by scanning existing folder names in dbPath
const generateSequentialId = (dbPath, base) => {
  let max = base - 1;
  if (fs.existsSync(dbPath)) {
    fs.readdirSync(dbPath).forEach(name => {
      const num = parseInt(name, 10);
      if (!isNaN(num) && num > max) max = num;
    });
  }
  return max + 1;
};

// Read all flat JSON records from a directory
const readAllRecords = (dir) => {
  const records = [];
  if (!fs.existsSync(dir)) return records;
  fs.readdirSync(dir).forEach(f => {
    if (f.endsWith('.json')) {
      try { records.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'))); } catch {}
    }
  });
  return records;
};

// Required lazily: sqlite.js depends on ROOT from this module.
const index = () => require('./sqlite');

// Write data as a JSON file (creates folder if needed). Silent on error.
const saveJson = (filePath, data) => {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    // Index synchronously so a read straight after this write is never stale.
    index().indexFile(filePath);
  } catch (e) {
    console.warn('[saveJson] Failed to write', filePath, e.message);
  }
};

// Delete a JSON file silently
const deleteJson = (filePath) => {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    index().removePath(filePath);
  } catch {}
};

/* ── Audit trail helpers ── */
const SESSIONS = require('./sessions');

const resolveUser = (req) => {
  // header first, then the login cookie the browser sends by itself
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)erp_s=([^;]+)/);
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() || (m ? decodeURIComponent(m[1]) : '');
  if (!token) return null;
  const sess = SESSIONS.get(token);
  if (!sess || sess.expiresAt < Date.now()) return null;
  return { id: sess.userId, username: sess.username, name: sess.name, role: sess.role, companyId: sess.companyId };
};

const auditEntry = (req, action, extra = {}) => ({
  action,
  by: resolveUser(req) || { name: 'System' },
  at: new Date().toISOString(),
  ...extra,
});

const pushAudit = (existing, req, action, extra = {}) => {
  const trail = Array.isArray(existing.audit) ? existing.audit : [];
  trail.push(auditEntry(req, action, extra));
  return trail;
};

/* ── Maker-checker: one person enters, another approves ──
   Whoever entered a record (created it, edited it or sent it for approval — from its audit trail, or its
   createdBy / submittedBy) may not approve it, whatever their role. */
const APPROVED_ST = new Set(['approved', 'confirmed', 'posted', 'active']);
const BEFORE_APPROVAL = new Set(['', 'draft', 'pending', 'pending_approval', 'submitted', 'rejected']);
const isApprovedStatus = st => APPROVED_ST.has(String(st || '').trim().toLowerCase());
/* this change approves the record: from draft / pending / rejected to an approved status */
const approvingNow = (oldSt, newSt) => isApprovedStatus(newSt) && BEFORE_APPROVAL.has(String(oldSt || '').trim().toLowerCase());
const NOT_ENTRY = /approv|reject|cancel|print|mail|whatsapp|share|view|download|delet|extended|deliver|sign/i;
const low = v => String(v ?? '').trim().toLowerCase();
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
/* the message to send back when this login entered the record (null: may approve) */
function selfApprovalError(req, rec) {
  const u = resolveUser(req);
  if (!u || !rec) return null;
  const mine = makersOf(rec).some(m => {
    if (m.id != null && u.id != null) return String(m.id) === String(u.id);   // the user id decides when both have it
    if (m.username) return low(m.username) === low(u.username) || low(m.username) === low(u.name);
    return !!m.name && low(m.name) !== 'system' && (low(m.name) === low(u.name) || low(m.name) === low(u.username));
  });
  return mine ? 'You entered this entry, so you cannot approve it. Another user must approve it (one person enters, another approves).' : null;
}

module.exports = { ROOT, upload, getCompanyPath, saveUploadedFiles, generateSequentialId, readAllRecords, saveJson, deleteJson, resolveUser, auditEntry, pushAudit,
  isApprovedStatus, approvingNow, selfApprovalError };
