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
  { url: 'accounts/expenses', type: 'Expense', kind: '', folders: ['Expenses'], id: ['expenseId'], no: ['expenseId'], party: ['party', 'vendorName'], amt: ['amount', 'totalAmount'] },
];
/* approvals.js module keys → the module above */
const APR = { salesorder: 'sales-orders', purchaseorder: 'purchase-orders', salesbill: 'bills', purchasebill: 'bills', payment: 'accounts/payments',
  receipt: 'accounts/payments', creditnote: 'accounts/credit-notes', debitnote: 'accounts/debit-notes', journal: 'accounts/journals',
  expense: 'accounts/expenses', deposit: 'deposits', client: 'clients', vendor: 'vendors' };

const val = (f, r) => (typeof f === 'function' ? f(r || {}) : f);
const recordOf = (cid, mod, id) => {
  if (!cid || id == null || id === '') return null;
  for (const f of mod.folders) {
    const base = path.join(T.coDir(cid), f);
    const a = readJSON(path.join(base, String(id), `${id}.json`)) || readJSON(path.join(base, `${id}.json`));
    if (a) return a;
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

function lineFor(mod, { action, rec, by, recId, status }) {
  const r = rec || {};
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    action, mod: mod.url, type: val(mod.type, r), recId: recId != null ? String(recId) : String(first(r, mod.id) || ''),
    no: String(first(r, mod.no) || recId || ''), party: String(first(r, mod.party) || '').slice(0, 160), partyKind: val(mod.kind, r) || '',
    amount: mod.amt.length ? n(first(r, mod.amt)) : null, status: String(status || r.status || ''),
    by: by ? (by.name || by.username || '') : 'System', byId: by ? String(by.userId || '') : '',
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
    if (rest.includes('/')) return next();          // uploads, e-way PDFs, print packs … are not entries
    if (rest && !/^[\w-]+$/.test(rest)) return next();
    if (req.method === 'POST' && rest) return next();  // POST to /:id/… actions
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
        const items = ap[1] === 'bulk' ? (Array.isArray(body.items) ? body.items : []) : [{ module: body.module, refId: body.refId }];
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
      append(cid, [lineFor(mod, { action: req._actApprove ? 'Approved' : actionOf(req.method, body, before), rec, by, recId: newId })]);
    } catch (e) { console.error('activity log:', e.message); }
  });
  return next();
}

const router = express.Router();
/* GET /api/activity?limit=200&since=<iso> — newest first */
router.get('/', (req, res) => {
  const cid = T.cidNow();
  const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 200));
  let list = readLog(cid);
  if (req.query.since) list = list.filter(x => String(x.at) > String(req.query.since));
  res.json(list.slice(-limit).reverse());
});

module.exports = { logger, router };
