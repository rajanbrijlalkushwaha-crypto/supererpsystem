/**
 * activity.js — the company's activity feed: every entry made, changed, deleted, approved or rejected,
 * with who did it. Shown in the notification panel of the Beta screens.
 *
 * logger (mounted on /api after the login check) watches the POST / PUT / DELETE calls of the modules below.
 * After a call that succeeded it writes one line:
 *   { id, at, action, type, recId, no, party, partyKind, amount, status, by, byId }
 * The record is read before the call (so a delete or a status-only change still knows its party / amount)
 * and the answer / sent fields fill what is new.
 *
 * Storage: Companies/<companyId>/ActivityLog.json — the newest 5000 lines.
 * GET /api/activity?limit=&since=  → newest first.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const T = require('./tenant');

const KEEP = 5000;
const logFile = cid => path.join(T.coDir(cid), 'ActivityLog.json');
const readLog = cid => { try { const l = T.readJ(logFile(cid), []); return Array.isArray(l) ? l : []; } catch { return []; } };
const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const n = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const first = (o, keys) => { for (const k of keys) { const v = o && o[k]; if (v != null && String(v).trim() !== '') return v; } return ''; };

/* the modules watched: url (after /api) → what it is, where its record lies and which fields name it.
   folders: record files tried in order — <folder>/<id>/<id>.json, then <folder>/<id>.json */
const MODS = [
  { url: 'sales-orders', type: 'Sales Order', kind: 'client', folders: ['SalesOrder'], id: ['orderId'], no: ['orderNo'], party: ['customerName', 'party'], amt: ['grandTotal'] },
  { url: 'purchase-orders', type: 'Purchase Order', kind: 'vendor', folders: ['PurchaseOrder'], id: ['orderId'], no: ['poNo', 'poNumber'], party: ['vendorName'], amt: ['grandTotal'] },
  { url: 'bills', type: r => (r.type === 'purchase' ? 'Purchase Bill' : 'Sales Bill'), kind: r => (r.type === 'purchase' ? 'vendor' : 'client'),
    folders: ['SalesBills', 'PurchaseBills'], id: ['billId'], no: ['billNo', 'vendorBillNo'], party: ['partyName', 'vendorName', 'customerName'], amt: ['grandTotal'] },
  { url: 'delivery-challans', type: 'Delivery Challan', kind: 'client', folders: ['DeliveryChallan'], id: ['dcId'], no: ['dcNo'], party: ['customerName', 'partyName'], amt: ['grandTotal', 'totalValue'] },
  { url: 'proforma-invoices', type: 'Proforma Invoice', kind: 'client', folders: ['ProformaInvoices'], id: ['piId'], no: ['piNo'], party: ['customerName', 'partyName', 'party'], amt: ['amount', 'grandTotal'] },
  { url: 'grn', type: 'GRN (Material Receipt)', kind: 'vendor', folders: ['GRN'], id: ['grnId'], no: ['grnNo'], party: ['vendorName'], amt: [] },
  { url: 'returns', type: r => (r.kind === 'vendor' ? 'Return to Vendor' : 'Return Note'), kind: r => (r.kind === 'vendor' ? 'vendor' : 'client'),
    folders: ['Returns'], id: ['id', 'returnId'], no: ['returnNo', 'rnNo', 'no'], party: ['partyName', 'customerName', 'vendorName'], amt: ['grandTotal', 'amount'] },
  { url: 'deposits', type: 'BG / Deposit', kind: 'client', folders: ['Deposits'], id: ['depositId'], no: ['bgNo'], party: ['customerName'], amt: ['amount'] },
  { url: 'clients', type: 'Client', kind: 'client', folders: ['Client'], id: ['clientId'], no: ['clientId'], party: ['companyName', 'clientName', 'name'], amt: [] },
  { url: 'vendors', type: 'Vendor', kind: 'vendor', folders: ['Vendor'], id: ['vendorId'], no: ['vendorCode', 'vendorId'], party: ['vendorName'], amt: [] },
  { url: 'accounts/payments', type: r => (r.type === 'receipt' ? 'Receipt' : 'Payment'), kind: r => (r.type === 'receipt' ? 'client' : r.entityType === 'vendor' || r.orderType === 'purchase' ? 'vendor' : ''),
    folders: ['Payments'], id: ['paymentId'], no: ['paymentId'], party: ['party', 'entityName'], amt: ['amount'] },
  { url: 'accounts/credit-notes', type: 'Credit Note', kind: 'client', folders: ['CreditNotes'], id: ['cnId'], no: ['cnNo'], party: ['party', 'partyName'], amt: ['grandTotal', 'amount'] },
  { url: 'accounts/debit-notes', type: 'Debit Note', kind: 'vendor', folders: ['DebitNotes'], id: ['dnId'], no: ['dnNo'], party: ['party', 'partyName'], amt: ['grandTotal', 'amount'] },
  { url: 'accounts/journals', type: 'Journal', kind: '', folders: ['Journals'], id: ['journalId'], no: ['refNo', 'journalId'], party: ['narration'], amt: ['totalDebit'] },
  { url: 'accounts/expenses', type: 'Expense', kind: '', folders: ['Expenses'], id: ['expenseId'], no: ['expenseId'], party: ['vendorName', 'ledgerName', 'party', 'vendor'], amt: ['grandTotal', 'amount', 'totalAmount'] },
];
/* approvals.js module keys → the module above */
const APR = { salesorder: 'sales-orders', purchaseorder: 'purchase-orders', salesbill: 'bills', purchasebill: 'bills', payment: 'accounts/payments',
  receipt: 'accounts/payments', creditnote: 'accounts/credit-notes', debitnote: 'accounts/debit-notes', journal: 'accounts/journals',
  expense: 'accounts/expenses', deposit: 'deposits', client: 'clients', vendor: 'vendors' };

/* ── what an edit changed: "before → after" per field (items, add-ons, charges and sites line by line) ── */
const NOISE = new Set(['updatedAt', 'createdAt', 'audit', 'companyId', 'approvedAt', 'approvedBy', 'rejectedAt', 'rejectedBy', 'rejectReason', 'status',
  'specSheet', 'logs', 'systemLogs', 'communication', 'docs', 'stockTxnId', 'approverId', 'createdBy', 'submittedBy', 'success', 'message', 'audit_trail']);
const LABELS = { grandTotal: 'Grand total', subTotal: 'Sub total', totalGST: 'GST', totalGst: 'GST', customerName: 'Client', vendorName: 'Vendor', partyName: 'Party',
  orderNo: 'Order no.', poNo: 'PO no.', billNo: 'Bill no.', dcNo: 'DC no.', orderDate: 'Order date', poDate: 'PO date', billDate: 'Bill date', dcDate: 'DC date',
  deliveryDate: 'Delivery date', dueDate: 'Due date', customerPO: 'Client PO no.', paymentTerms: 'Payment terms', referenceNo: 'UTR / Ref. no.', paymentMode: 'Mode',
  transactionDate: 'Transaction date', amount: 'Amount', qty: 'Qty', rate: 'Rate', gst: 'GST %', gstPercent: 'GST %', description: 'Description', itemName: 'Item',
  discount: 'Discount', unit: 'Unit', hsnCode: 'HSN', bankId: 'Account', notes: 'Narration', shipToAddress: 'Ship-to address', originalDueDate: 'Original due date', dpExtensions: 'DP extensions', deliveryAddr: 'Deliver to' };
const ARR = { items: 'Item', addons: 'Add-on', charges: 'Charge', deliverySites: 'Site', poAllocations: 'PO split', lines: 'Line', entries: 'Entry', miscItems: 'Misc item' };
const LINE_F = ['description', 'itemName', 'material', 'qty', 'rate', 'gst', 'gstPercent', 'discount', 'unit', 'amount', 'hsnCode', 'dueDate', 'debit', 'credit', 'ledger', 'name', 'address', 'contact', 'mobile', 'reason'];
const label = k => LABELS[k] || String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
const show = v => { if (v == null) return ''; const s = typeof v === 'object' ? JSON.stringify(v) : String(v); return s.length > 90 ? s.slice(0, 87) + '…' : s; };
const same = (a, b) => {
  const x = a == null ? '' : a, y = b == null ? '' : b;
  if (x !== '' && y !== '' && !isNaN(Number(x)) && !isNaN(Number(y)) && typeof x !== 'object' && typeof y !== 'object') return Math.abs(Number(x) - Number(y)) < 0.005;
  return show(x) === show(y);
};
const nameOf = x => (x && (x.description || x.itemName || x.material || x.name || x.chargeType || x.poNo || x.ledger)) || '';
function diffOf(before, after) {
  if (!before || !after) return [];
  const out = [];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  for (const k of keys) {
    if (NOISE.has(k) || k.startsWith('_')) continue;
    const a = before[k], b = after[k];
    if (Array.isArray(a) || Array.isArray(b)) {
      const A = Array.isArray(a) ? a : [], B = Array.isArray(b) ? b : [];
      if (ARR[k]) {
        for (let i = 0; i < Math.max(A.length, B.length); i++) {
          const p = A[i], q = B[i], tag = `${ARR[k]} ${i + 1}`;
          if (p && !q) out.push({ f: `${tag} removed`, from: nameOf(p), to: '' });
          else if (!p && q) out.push({ f: `${tag} added`, from: '', to: [nameOf(q), q.qty != null ? `qty ${q.qty}` : ''].filter(Boolean).join(' · ') });
          else if (p && q) LINE_F.forEach(f => { if ((f in p || f in q) && !same(p[f], q[f])) out.push({ f: `${tag}${nameOf(q) ? ` (${nameOf(q)})` : ''} · ${label(f)}`, from: show(p[f]), to: show(q[f]) }); });
        }
      } else if (show(A.map(x => (x && (x.fileName || x.name)) || x)) !== show(B.map(x => (x && (x.fileName || x.name)) || x))) out.push({ f: label(k), from: `${A.length}`, to: `${B.length}` });
    } else if (a && b && typeof a === 'object' && typeof b === 'object') {
      [...new Set([...Object.keys(a), ...Object.keys(b)])].forEach(s => { if (!same(a[s], b[s])) out.push({ f: `${label(k)} · ${label(s)}`, from: show(a[s]), to: show(b[s]) }); });
    } else if (!same(a, b)) out.push({ f: label(k), from: show(a), to: show(b) });
    if (out.length >= 60) break;
  }
  return out.slice(0, 60);
}
/* the approvals module key of a record (for the approvers' notification) */
const aprKeyOf = (mod, r) => ({ 'sales-orders': 'salesorder', 'purchase-orders': 'purchaseorder', bills: r.type === 'purchase' ? 'purchasebill' : 'salesbill',
  'accounts/payments': r.type === 'receipt' ? 'receipt' : 'payment', 'accounts/credit-notes': 'creditnote', 'accounts/debit-notes': 'debitnote',
  'accounts/journals': 'journal', 'accounts/expenses': 'expense', deposits: 'deposit', clients: 'client', vendors: 'vendor' })[mod.url] || '';

const val = (f, r) => (typeof f === 'function' ? f(r || {}) : f);
const recordOf = (cid, mod, id) => {
  if (!cid || id == null || id === '') return null;
  for (const f of mod.folders) {
    const base = path.join(T.coDir(cid), f);
    const a = readJSON(path.join(base, String(id), `${id}.json`)) || readJSON(path.join(base, `${id}.json`));
    if (a) return a;
    // clients / vendors are saved as <id>/<id>-<name>.json
    try {
      const dir = path.join(base, String(id));
      const f = fs.readdirSync(dir).find(x => x.endsWith('.json') && x.startsWith(`${id}-`));
      const b = f && readJSON(path.join(dir, f));
      if (b) return b;
    } catch { /* not there */ }
  }
  return null;
};
const APPROVED = ['confirmed', 'approved', 'posted', 'active'];
const actionOf = (method, body, rec) => {
  if (method === 'DELETE') return 'Deleted';
  const st = String((body && body.status) || '').toLowerCase();
  if (method === 'POST') return st === 'pending' ? 'Created · sent for approval' : st === 'draft' ? 'Created (draft)' : 'Created';
  const was = String((rec && rec.status) || '').toLowerCase();
  if (st && st !== was) {
    if (APPROVED.includes(st)) return 'Approved';
    if (st === 'rejected') return 'Rejected';
    if (st === 'cancelled') return 'Cancelled';
    if (st === 'pending') return 'Sent for approval';
  }
  return 'Edited';
};

function append(cid, entries) {
  if (!cid || !entries.length) return;
  const list = readLog(cid);
  list.push(...entries);
  const f = logFile(cid);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(list.length > KEEP ? list.slice(-KEEP) : list));   // one line per save: the file stays small
}

/* the client / vendor of an entry; a journal names its ledgers (not the narration) */
const partyOf = (mod, r) => (mod.url === 'accounts/journals'
  ? [...new Set((Array.isArray(r.entries) ? r.entries : []).map(e => String((e && e.ledger) || '').trim()).filter(Boolean))].join(', ')
  : String(first(r, mod.party) || '')).slice(0, 160);

function lineFor(mod, { action, rec, by, recId, status, changes }) {
  const r = rec || {};
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    action, mod: mod.url, type: val(mod.type, r), recId: recId != null ? String(recId) : String(first(r, mod.id) || ''),
    no: String(first(r, mod.no) || recId || ''), party: partyOf(mod, r) || (mod.url === 'accounts/journals' ? '' : String(first(r, mod.party) || '').slice(0, 160)), partyKind: val(mod.kind, r) || '',
    amount: mod.amt.length ? n(first(r, mod.amt)) : null, status: String(status || r.status || ''),
    by: by ? (by.name || by.username || '') : 'System', byId: by ? String(by.userId || '') : '',
    ...(changes && changes.length ? { changes } : {}),
  };
}

/* ── the watcher ── */
function logger(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const url = req.originalUrl.split('?')[0].replace(/^\/api\//, '').replace(/\/+$/, '');
  const by = req.authUser || null;

  // central approvals page: approve / reject / bulk
  const ap = /^approvals\/(approve|reject|bulk)$/.exec(url);
  let mod = null, id = '';
  if (!ap) {
    mod = MODS.filter(m => url === m.url || url.startsWith(m.url + '/')).sort((a, b) => b.url.length - a.url.length)[0];
    if (!mod) return next();
    let rest = url.slice(mod.url.length).replace(/^\//, '');
    const apv = /^([\w-]+)\/approve$/.exec(rest);   // e.g. /deposits/:id/approve
    if (apv) { rest = apv[1]; req._actApprove = true; }
    const dpx = /^([\w-]+)\/dp-extension$/.exec(rest);   // /sales-orders/:id/dp-extension
    if (dpx) { rest = dpx[1]; req._actName = 'Delivery date extended'; }
    if (rest.includes('/')) return next();          // uploads, e-way PDFs, print packs … are not entries
    if (rest && !/^[\w-]+$/.test(rest)) return next();
    if (req.method === 'POST' && rest && !req._actName) return next();  // POST to /:id/… actions
    if (req.method !== 'POST' && !rest) return next();
    id = rest;
  }
  const cid = T.cidNow();
  const before = mod && id ? recordOf(cid, mod, id) : null;

  let answer = null;
  const json = res.json.bind(res);
  res.json = body => { answer = body; return json(body); };
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (ap) {
        const verb = ap[1] === 'reject' || (ap[1] === 'bulk' && body.action === 'reject') ? 'Rejected' : 'Approved';
        // bulk: only the ones done (one refused — e.g. entered by the same user — is not approved)
        const items = ap[1] === 'bulk' ? (Array.isArray(answer && answer.done) ? answer.done : Array.isArray(body.items) && !(answer && answer.failedCount) ? body.items : []) : [{ module: body.module, refId: body.refId }];
        append(cid, items.filter(it => it && APR[it.module]).map(it => {
          const m = MODS.find(x => x.url === APR[it.module]);
          return lineFor(m, { action: verb, rec: recordOf(cid, m, it.refId) || {}, by, recId: it.refId });
        }));
        return;
      }
      const ans = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : {};
      const newId = id || first(ans, mod.id) || first(ans.record || ans.data || {}, mod.id) || first(ans, ['id']);
      const after = req.method === 'DELETE' ? null : recordOf(cid, mod, newId);
      // no record file before (or it is gone): what the last line of the same entry said
      const prev = before ? null : readLog(cid).reverse().find(x => x.mod === mod.url && x.recId === String(newId));
      const known = prev ? { [mod.no[0]]: prev.no, [mod.party[0]]: prev.party, ...(mod.amt.length ? { [mod.amt[0]]: prev.amount } : {}) } : {};
      const rec = { ...known, ...(before || {}), ...body, ...ans, ...(ans.record || ans.data || {}), ...(after || {}) };
      const changes = req.method === 'DELETE' ? [] : diffOf(before, after);
      const line = lineFor(mod, { action: req._actName || (req._actApprove ? 'Approved' : actionOf(req.method, body, before)), rec, by, recId: newId, changes });
      // edited while waiting for approval and sent again: the module itself does not tell the approvers — tell them, with what changed
      if (req.method !== 'POST' && before && after && String(before.status) === 'pending' && String(after.status) === 'pending' && changes.length) {
        line.action = 'Changed & sent again for approval';
        const key = aprKeyOf(mod, rec);
        if (key) try {
          require('./notifications').notifyApprovers({ companyId: cid, module: key, recordId: newId, recordLabel: `${line.type} ${line.no || newId}${line.party ? ` — ${line.party}` : ''}`,
            message: `${line.type} ${line.no || newId}${line.party ? ` (${line.party})` : ''} was changed and sent again for approval — ${changes.length} change${changes.length === 1 ? '' : 's'}`,
            createdBy: line.by });
        } catch { /* the log line still shows it */ }
      }
      append(cid, [line]);
    } catch (e) { console.error('activity log:', e.message); }
  });
  return next();
}

const router = express.Router();
/* GET /api/activity?limit=200&since=<iso> — newest first */
router.get('/', (req, res) => {
  const cid = T.cidNow();
  const limit = Math.min(KEEP, Math.max(1, parseInt(req.query.limit, 10) || 200));
  let list = readLog(cid);
  if (req.query.since) list = list.filter(x => String(x.at) > String(req.query.since));
  if (req.query.mod) list = list.filter(x => x.mod === req.query.mod);
  if (req.query.recId) list = list.filter(x => String(x.recId) === String(req.query.recId));
  list = list.slice(-limit).reverse();
  // lines saved without the party name (vendor / client files were not found then) or a journal that showed its narration: read the record now
  const seen = new Map();
  list = list.map(x => {
    const mod = MODS.find(m => m.url === x.mod);
    if (!mod || (x.party && mod.url !== 'accounts/journals') || !x.recId) return x;
    const k = `${x.mod}|${x.recId}`;
    if (!seen.has(k)) { const r = recordOf(cid, mod, x.recId); seen.set(k, r ? partyOf(mod, r) : ''); }
    return seen.get(k) ? { ...x, party: seen.get(k) } : x;
  });
  // the approval id (APR00012) of the record, when it has one
  try {
    const reg = require('./approvals').registryOf(cid) || {}, ids = new Map();
    Object.values(reg.items || {}).forEach(r => { if (r && APR[r.module]) ids.set(`${APR[r.module]}|${r.refId}`, r.approvalId); });
    if (ids.size) list = list.map(x => { const a = ids.get(`${x.mod}|${x.recId}`); return a ? { ...x, apr: a } : x; });
  } catch { /* listed without it */ }
  res.json(list);
});

/* the last change of each record (newest line that has changes): Map 'mod|recId' → { at, by, action, changes } — for the approvals list */
function lastChanges(cid) {
  const m = new Map();
  readLog(cid).forEach(x => { if (x.changes && x.changes.length && x.mod) m.set(`${x.mod}|${x.recId}`, { at: x.at, by: x.by, action: x.action, changes: x.changes }); });
  return m;
}

module.exports = { logger, router, lastChanges, APR };
