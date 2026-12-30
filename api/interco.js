/**
 * interco.js — orders of one company (Prop) that are carried out by its partner company (Partnership).
 *
 *   Prop client SO ──PO (client rate − margin)──▶ Partnership  (vendor = the Partnership in Prop's vendor master)
 *   approved by another user in Prop ──▶ a sales order is made AND approved in the Partnership (client = Prop)
 *   Partnership then buys from its own vendor, bills Prop; Prop bills the client.
 *
 *   One client order = ONE PO to the Partnership. A client order Prop already gave to vendors can be DIVERTED whole:
 *   the qty moved is noted on each old PO (diverted[]), the PO to the Partnership carries interco.diverts[], and on
 *   its approval each old vendor PO becomes the Partnership's own vendor PO ("Against PO No. … issued by …").
 *   An Admin can undo a divert (POST /undo-divert) — both sides are deleted and the order can be sent again.
 *   The advance Prop paid on the old PO stays in Prop (shown as "advance with vendor" until billed / refunded).
 *
 *   Settings live in the Prop company's company.json → interco { partnerCid, vendorId, margin }.
 *   The margin and the client's rate are never written into the Partnership's data.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { ROOT, saveJson, resolveUser } = require('./helpers');
const jstore = require('./json-store');
const sqlite = require('./sqlite');
const tenant = require('./tenant');

const router = express.Router();

const n = v => parseFloat(v) || 0;
const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const low = s => String(s || '').trim().toLowerCase();
const OFF = ['rejected', 'cancelled'];
const isOff = s => OFF.includes(low(s));
const coPath = cid => path.join(tenant.coDir(cid), 'company.json');
const readCo = cid => { try { return tenant.readJ(coPath(cid), {}) || {}; } catch { return {}; } };
const gstOf = c => String((c && (c.gstin || c.gst || c.gstNumber)) || '').toUpperCase().trim();
const exists = cid => !!tenant.safeCid(cid) && fs.existsSync(coPath(cid));
const soFile = (cid, id) => path.join(ROOT, 'Database', 'Companies', cid, 'SalesOrder', String(id), `${id}.json`);
const poFile = (cid, id) => path.join(ROOT, 'Database', 'Companies', cid, 'PurchaseOrder', String(id), `${id}.json`);
const readFileJ = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const who = req => { const u = req && resolveUser(req); return u ? { id: u.id, username: u.username, name: u.name || u.username } : { name: 'System' }; };

/* this company's settings (as Prop) */
function settingsOf(cid) {
  const s = readCo(cid).interco || {};
  return { partnerCid: exists(s.partnerCid) && s.partnerCid !== cid ? s.partnerCid : '', vendorId: String(s.vendorId || ''), margin: s.margin === undefined || s.margin === '' ? 5 : n(s.margin) };
}
/* companies that send their orders to this one (this one is their Partnership) */
const propsOf = cid => tenant.companyIds().filter(c => c !== cid && settingsOf(c).partnerCid === cid);

/* ── the next sales order number in the Partnership's series of that year, e.g. EPSSO2627073 ── */
const fyOf = d => { const x = new Date(d || Date.now()); const y = isNaN(x) ? new Date().getFullYear() : x.getFullYear(); return (isNaN(x) ? new Date() : x).getMonth() >= 3 ? y : y - 1; };
function nextSoNo(sos, date) {
  const fy = fyOf(date); const code = `${String(fy).slice(2)}${String(fy + 1).slice(2)}`;
  const RE = /^(.*?)(\d{4})(\d{2,5})$/;
  const seen = [];
  sos.forEach(s => { const m = String(s.orderNo || '').trim().match(RE); if (m && m[2] === code) seen.push({ p: m[1], seq: +m[3], w: m[3].length }); });
  if (!seen.length) return '';
  const cnt = {}; seen.forEach(x => { cnt[x.p] = (cnt[x.p] || 0) + 1; });
  const p = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  const mine = seen.filter(x => x.p === p);
  const used = new Set(sos.map(s => low(s.orderNo)));
  let seq = Math.max(...mine.map(x => x.seq)) + 1; const w = Math.max(...mine.map(x => x.w));
  while (used.has(low(`${p}${code}${String(seq).padStart(w, '0')}`))) seq++;
  return `${p}${code}${String(seq).padStart(w, '0')}`;
}

/* ── PO lines → sales order lines of the Partnership (the PO rate after its discount) ── */
const soItemsOf = po => (po.items || []).map((it, i) => ({
  _id: Date.now() + i + Math.random(), type: 'Bought Out', itemCode: '',
  description: it.itemName || it.description || '', additionalDesc: it.itemName ? (it.description || '') : '',
  hsnCode: it.hsnCode || '', dueDate: it.dueDate || '', qty: n(it.qty), unit: it.unit || 'NOS',
  rate: r2(n(it.rate) * (1 - n(it.discount) / 100)), gst: n(it.gstPercent ?? it.gst ?? 18), bom: [], fromPoLine: i,
}));
const soChargesOf = po => (po.charges || []).filter(c => c && n(c.amount)).map(c => ({ chargeType: c.chargeType || 'Charges', description: '', amount: n(c.amount), gst: n(c.gstPercent ?? c.gst ?? 18) }));
function totalsOf(po, propCo, partCo) {
  const totalGST = r2(n(po.totalGST));
  const intra = gstOf(propCo).slice(0, 2) && gstOf(propCo).slice(0, 2) === gstOf(partCo).slice(0, 2);
  return { subTotal: r2(n(po.subTotal)), totalGST, grandTotal: r2(n(po.grandTotal)), roundOff: r2(n(po.roundOff)),
    cgst: intra ? r2(totalGST / 2) : 0, sgst: intra ? r2(totalGST - r2(totalGST / 2)) : 0, igst: intra ? 0 : totalGST };
}
/* the old vendor POs a PO to the Partnership diverts (older POs kept one in interco.divert) */
const divertsOf = ic => (ic && Array.isArray(ic.diverts) ? ic.diverts : ic && ic.divert && ic.divert.poId ? [ic.divert] : []).filter(d => d && d.poId);
/* vendor POs the Partnership gave for its sales order (not rejected / cancelled) */
const vendorPosOf = (pcid, soId) => jstore.readAll('PurchaseOrder', pcid).filter(p => String(p.linkedSalesOrderId) === String(soId) && !isOff(p.status));

/* ── a Prop PO to the Partnership was approved → the Partnership's sales order (made / updated, approved) ── */
function onPoApproved(cid, poId, req) {
  try {
    const f = poFile(cid, poId); const po = readFileJ(f);
    if (!po || !po.interco || po.interco.kind !== 'to-partner') return;
    const pcid = exists(po.interco.partnerCid) ? po.interco.partnerCid : settingsOf(cid).partnerCid;
    if (!pcid) return;
    const propCo = readCo(cid), partCo = readCo(pcid);
    const by = who(req); const now = new Date().toISOString();
    const byText = `Auto — ${propCo.companyName || cid} PO ${po.poNo || poId} approved by ${by.name || 'System'}`;
    const propSo = po.linkedSalesOrderId ? jstore.readOne('SalesOrder', cid, po.linkedSalesOrderId) : null;
    const endClient = propSo ? (propSo.customerName || propSo.party || '') : '';
    const dvs = divertsOf(po.interco);
    const olds = dvs.map(d => ({ poNo: d.poNo || '', poDate: d.poDate || '', vendorName: d.vendorName || '', vendorGstin: d.vendorGstin || '' }));
    const link = {
      kind: 'from-partner', fromCid: cid, fromCompany: propCo.companyName || cid, fromPoId: String(poId), fromPoNo: po.poNo || '', fromPoDate: po.poDate || '',
      fromSoNo: propSo ? propSo.orderNo || '' : '', endClient,
      ...(olds.length ? { oldPo: olds[0], oldPos: olds } : {}),
      approvedBy: by.name || '', approvedAt: now,
    };
    const tot = totalsOf(po, propCo, partCo);
    const shipTo = { shipToName: po.deliverySiteName || '', shipToAddress: po.deliveryAddr || po.deliveryAddress || '' };

    const exId = po.interco.partnerSoId;
    const ex = exId ? readFileJ(soFile(pcid, exId)) : null;
    if (ex && !isOff(ex.status)) {
      const vp = vendorPosOf(pcid, exId);
      const upd = {
        ...ex, ...tot, ...shipTo, items: soItemsOf(po), charges: soChargesOf(po),
        customerPO: po.poNo || ex.customerPO, poDate: po.poDate || ex.poDate, deliveryDate: po.deliveryDate || ex.deliveryDate, paymentTerms: po.paymentTerms || ex.paymentTerms,
        status: 'approved', interco: { ...(ex.interco || {}), ...link,
          ...(vp.length ? { changed: { at: now, text: `${propCo.companyName || 'Prop'} changed this order (PO ${po.poNo}) — check the vendor PO${vp.length > 1 ? 's' : ''} ${vp.map(p => p.poNo || p.orderId).join(', ')}.` } } : {}) },
        updatedAt: now,
        audit: [...(Array.isArray(ex.audit) ? ex.audit : []), { action: 'edited', by: { name: byText }, at: now }],
      };
      saveJson(soFile(pcid, exId), upd);
      dvs.forEach(d => carryVendorPo(cid, poId, pcid, exId, req, d, { status: 'approved', byText }));   // an old PO added since: its vendor PO too
      return;
    }

    const sos = jstore.readAll('SalesOrder', pcid);
    const orderId = jstore.nextId('SalesOrder', pcid, 300001);
    const client = jstore.readAll('Client', pcid).find(c => gstOf(propCo) && gstOf(c) === gstOf(propCo) && !isOff(c.status));
    const orderNo = nextSoNo(sos, po.poDate) || `SO/${po.poNo || poId}`;
    const data = {
      orderId, status: 'approved', orderNo, orderDate: po.poDate || now.slice(0, 10), orderType: 'Bought Out', salesPerson: '',
      customerName: client ? client.companyName || client.clientName : propCo.companyName || cid, customerCode: client ? String(client.clientId) : '',
      customerGstin: gstOf(propCo), customerState: (client && client.state) || propCo.state || '', customerCity: (client && client.city) || propCo.city || '', customerPincode: String((client && client.pincode) || propCo.pincode || ''),
      address: (client && client.address) || propCo.address || '', billToName: propCo.companyName || '',
      ...shipTo, shipToCity: '', shipToState: '', shipToPincode: '',
      contactPerson: '', mobile: '', email: '',
      customerPO: po.poNo || '', poDate: po.poDate || '', deliveryDate: po.deliveryDate || '', paymentTerms: po.paymentTerms || '',
      ...tot, overallDiscount: 0, freightCharges: 0, packingCharges: 0,
      party: client ? client.companyName || client.clientName : propCo.companyName || cid, partyGstin: gstOf(propCo), reference: po.poNo || '',
      internalNotes: `Order of ${propCo.companyName || 'Prop'} (PO ${po.poNo || poId}) for ${endClient || 'its client'}.${olds.length ? ` Diverted from their PO${olds.length > 1 ? 's' : ''} ${olds.map(x => `${x.poNo} (${x.vendorName})`).join(', ')}.` : ''}`,
      items: soItemsOf(po), charges: soChargesOf(po), attachments: [], documents: [], scopeItems: [], bomItems: [], tasks: [], materialPlanningItems: [],
      bankGuarantee: {}, warranty: {}, addons: [], deliverySites: [], specFiles: [],
      interco: link,
      createdAt: now, updatedAt: now, clientDetailsAt: now, approvedBy: byText, approvedAt: now,
      audit: [{ action: 'created', by: { name: byText }, at: now }, { action: 'approved', by: { name: byText }, at: now, from: 'pending', to: 'approved' }],
    };
    saveJson(soFile(pcid, orderId), data);
    try { require('./communication').addSystemLog(pcid, orderId, 'System', `Order received from ${propCo.companyName || cid} — PO ${po.poNo || poId} (for ${endClient || 'their client'})`, data.orderDate); } catch { /* log only */ }
    // the PO remembers its Partnership order
    const cur = readFileJ(f) || po;
    saveJson(f, { ...cur, interco: { ...cur.interco, partnerCid: pcid, partnerSoId: String(orderId), partnerSoNo: orderNo } });
    // a diverted order: each old vendor PO moves to the Partnership too, as its own vendor PO (same vendor, items and rates — the Partnership's own number)
    dvs.forEach(d => carryVendorPo(cid, poId, pcid, orderId, req, d, { status: 'approved', byText }));
  } catch (e) { console.error('[interco] onPoApproved:', e.message); }
}

/* ── next PO number of a company: the series used most in the PO date's year, e.g. EPS/PO/26-27/053 ── */
function nextPoNo(pos, date) {
  const fy = fyOf(date); const yy = `${String(fy).slice(2)}-${String(fy + 1).slice(2)}`;
  const RE = /^(.*\/)(\d{2})-(\d{2})\/(\d+)$/; const seen = [];
  [...pos].sort((a, b) => Number(a.orderId) - Number(b.orderId)).forEach(p => {
    const m = String(p.poNo || p.poNumber || '').trim().match(RE);
    if (m && m[4].length <= 4) seen.push({ prefix: m[1], yy: `${m[2]}-${m[3]}`, seq: parseInt(m[4], 10), width: m[4].length });
  });
  const thisYear = seen.filter(x => x.yy === yy); const cnt = {};
  thisYear.forEach(x => { cnt[x.prefix] = (cnt[x.prefix] || 0) + 1; });
  const prefix = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || (seen.length ? seen[seen.length - 1].prefix : 'EPS/PO/');
  const mine = thisYear.filter(x => x.prefix === prefix);
  const used = new Set(pos.map(p => low(p.poNo || p.poNumber)));
  const width = Math.max(3, ...mine.map(x => x.width));
  let seq = mine.reduce((s, x) => Math.max(s, x.seq), 0) + 1;
  while (used.has(low(`${prefix}${yy}/${String(seq).padStart(width, '0')}`))) seq++;
  return `${prefix}${yy}/${String(seq).padStart(width, '0')}`;
}

/* the vendor of the old PO in the Partnership: found by GSTIN (else name); not there → copied from Prop's vendor master */
function partnerVendorOf(cid, pcid, old, byText) {
  const all = jstore.readAll('Vendor', pcid);
  const g = String(old.vendorGstin || '').toUpperCase().trim();
  const hit = all.find(v => g && gstOf(v) === g && !isOff(v.status)) || all.find(v => low(v.vendorName) && low(v.vendorName) === low(old.vendorName) && !isOff(v.status));
  if (hit) return hit;
  const src = (old.vendorId && jstore.readOne('Vendor', cid, old.vendorId)) || {};
  const vendorId = jstore.nextId('Vendor', pcid, 200001); const now = new Date().toISOString();
  const rec = { ...src, vendorId, vendorCode: String(vendorId), vendorName: src.vendorName || old.vendorName || '', gstin: src.gstin || old.vendorGstin || '',
    state: src.state || old.vendorState || '', address: src.address || old.vendorAddress || '', city: src.city || old.vendorCity || '', pincode: src.pincode || old.vendorPincode || '',
    documents: [], status: 'approved', createdAt: now, updatedAt: now,
    audit: [{ action: 'created', by: { name: `${byText} — vendor copied from ${readCo(cid).companyName || cid} (approved there)` }, at: now }] };
  const safe = String(rec.vendorName).replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
  saveJson(path.join(ROOT, 'Database', 'Companies', pcid, 'Vendor', String(vendorId), `${vendorId}-${safe}.json`), rec);
  return rec;
}

/* a diverted order: the Partnership's vendor PO for the qty moved from ONE old vendor PO of Prop (dv) — same vendor, items, rates
   and terms, the Partnership's own number, "against" the old PO. Prop's advance on the old PO stays with Prop.
   status: 'approved' when made on the approval of Prop's PO; 'pending' when a user makes it (another user approves).
   → { poId, poNo } or { error } */
/* the Partnership's vendor PO already made from that old Prop PO for this order */
const carriedOf = (pcid, soId, oldPoId) => vendorPosOf(pcid, soId).find(p => p.interco && p.interco.kind === 'carried' && String(p.interco.fromPoId) === String(oldPoId));
function carryVendorPo(cid, poId, pcid, soId, req, dv, { status = 'pending', byText = '' } = {}) {
  try {
    const po = readFileJ(poFile(cid, poId));
    if (!po || !dv || !dv.poId) return { error: 'This order was not diverted from a vendor PO.' };
    const old = readFileJ(poFile(cid, dv.poId)); if (!old) return { error: `The old PO ${dv.poNo} is not found in ${readCo(cid).companyName || 'Prop'}.` };
    const so = readFileJ(soFile(pcid, soId)); if (!so || isOff(so.status)) return { error: 'The Partnership order is not found.' };
    const had = carriedOf(pcid, soId, dv.poId);
    if (had) return { error: `Vendor PO ${had.poNo || had.orderId} is already made from PO ${dv.poNo}.`, had: true };
    const propCo = readCo(cid), partCo = readCo(pcid); const now = new Date().toISOString();
    const by = byText || `${who(req).name} — from ${propCo.companyName || 'Prop'} PO ${dv.poNo}`;
    // order line of the client (s) → line of the Partnership order (j), through Prop's PO to the Partnership
    const jOf = {}; (po.items || []).forEach((it, j) => { if (Number.isInteger(it.soLine) && jOf[it.soLine] == null) jOf[it.soLine] = j; });
    const items = [];
    (dv.lines || []).forEach(l => {
      let left = n(l.qty);
      const mine = (old.items || []).filter(pl => (Number.isInteger(pl.soLine) ? pl.soLine === l.soLine : low(pl.itemName || pl.description) === low(l.itemName)));
      mine.forEach(pl => {
        if (left <= 0) return; const q = Math.min(left, n(pl.qty)); if (!(q > 0)) return; left -= q;
        const { soLine, ...rest } = pl;
        items.push({ ...rest, qty: q, ...(jOf[l.soLine] != null ? { soLine: jOf[l.soLine] } : {}) });
      });
    });
    if (!items.length) return { error: `No lines of the old PO ${dv.poNo} match the diverted items.` };
    const vendor = partnerVendorOf(cid, pcid, old, by);
    const sub = r2(items.reduce((s, it) => { const g = n(it.qty) * n(it.rate); return s + g - g * Math.min(100, n(it.discount)) / 100; }, 0));
    const gst = r2(items.reduce((s, it) => { const g = n(it.qty) * n(it.rate); return s + (g - g * Math.min(100, n(it.discount)) / 100) * n(it.gstPercent ?? it.gst) / 100; }, 0));
    const intra = gstOf(partCo).slice(0, 2) && gstOf(partCo).slice(0, 2) === String(vendor.gstin || old.vendorGstin || '').toUpperCase().slice(0, 2);
    const raw = r2(sub + gst), grand = Math.round(raw);
    const pos = jstore.readAll('PurchaseOrder', pcid);
    const orderId = jstore.nextId('PurchaseOrder', pcid, 400001);
    const poDate = now.slice(0, 10); const poNo = nextPoNo(pos, poDate);
    const dt = old.poDate ? old.poDate.split('-').reverse().join('-') : '';
    // the commercial terms of the old PO (not its status, approvals, payments or files)
    const KEEP = ['poType', 'purchasePerson', 'deliveryDate', 'incoterms', 'shippingAddr', 'dispatchMode', 'shipFromAddress', 'shipFromCity', 'shipFromState', 'shipFromPincode',
      'shipFromVendorId', 'shipFromVendorName', 'transporterName', 'deliveryInstructions', 'contactPerson', 'mobile', 'email', 'contactPerson2', 'mobile2', 'email2',
      'paymentTerms', 'paymentMode', 'billingTerms', 'creditLimit', 'dueDate', 'vendorRef', 'enquiryRef', 'quotationRef', 'quoteDate', 'freightTerms', 'vendorUnregistered',
      'termsConditions', 'commercialTerms', 'clientScope', 'epsilonScope', 'vendorScope', 'scopeItems'];
    const terms = {}; KEEP.forEach(k => { if (old[k] !== undefined) terms[k] = old[k]; });
    const data = {
      ...terms, orderId, status, poNo, poNumber: poNo, poDate,
      vendorId: String(vendor.vendorId), vendorName: vendor.vendorName || old.vendorName, vendorGstin: vendor.gstin || old.vendorGstin || '',
      vendorCode: String(vendor.vendorCode || vendor.vendorId), vendorState: vendor.state || old.vendorState || '', vendorAddress: vendor.address || old.vendorAddress || '',
      vendorCity: vendor.city || old.vendorCity || '', vendorPincode: String(vendor.pincode || old.vendorPincode || ''),
      linkedSalesOrderId: String(soId), deliveryAddr: po.deliveryAddr || old.deliveryAddr || '', deliveryAddress: po.deliveryAddr || old.deliveryAddress || '',
      deliverySiteId: po.deliverySiteId || '', deliverySiteName: po.deliverySiteName || '',
      items, charges: [], freightCharges: 0, packingCharges: 0, overallDiscount: 0,
      subTotal: sub, totalGST: gst, cgst: intra ? r2(gst / 2) : 0, sgst: intra ? r2(gst - r2(gst / 2)) : 0, igst: intra ? 0 : gst, roundOff: r2(grand - raw), grandTotal: grand,
      vendorNotes: `Against PO No. ${dv.poNo}${dt ? ` dated ${dt}` : ''} issued by ${propCo.companyName || 'us'} — this PO replaces it for the qty below. Any advance paid on that PO is settled with ${propCo.companyName || 'them'} and is not deducted here.${old.vendorNotes ? `\n${old.vendorNotes}` : ''}`,
      internalNotes: `Moved from ${propCo.companyName || 'Prop'} PO ${dv.poNo} (diverted with their PO ${po.poNo} to us).`, notes: '',
      attachments: [], documents: [], specFiles: [],
      interco: { kind: 'carried', fromCid: cid, fromCompany: propCo.companyName || cid, fromPoId: String(dv.poId), fromPoNo: dv.poNo || '', viaPoNo: po.poNo || '' },
      createdAt: now, updatedAt: now,
      ...(status === 'approved' ? { approvedBy: by, approvedAt: now } : {}),
      audit: [{ action: 'created', by: { name: by }, at: now }, ...(status === 'approved' ? [{ action: 'approved', by: { name: by }, at: now, from: 'pending', to: 'approved' }] : [])],
    };
    saveJson(poFile(pcid, orderId), data);
    const so2 = readFileJ(soFile(pcid, soId)) || so; const cp = Array.isArray(so2.interco && so2.interco.carriedPos) ? so2.interco.carriedPos : [];
    saveJson(soFile(pcid, soId), { ...so2, interco: { ...(so2.interco || {}), carriedPo: { poId: String(orderId), poNo }, carriedPos: [...cp, { poId: String(orderId), poNo, fromPoNo: dv.poNo || '' }] }, updatedAt: now });
    const of = poFile(cid, dv.poId); const o2 = readFileJ(of) || old;
    saveJson(of, { ...o2, updatedAt: now, audit: [...(Array.isArray(o2.audit) ? o2.audit : []), { action: 'carried', by: { name: by }, at: now, to: `${partCo.companyName || 'Partnership'} PO ${poNo}` }] });
    if (status === 'pending') {
      try { require('./notifications').notifyApprovers({ companyId: pcid, module: 'purchaseorder', recordId: orderId, recordLabel: `Purchase Order ${poNo} — ${data.vendorName}`,
        message: `Purchase Order ${poNo} (${data.vendorName}) needs your approval`, link: '/purchase-order/pending', createdBy: who(req).name }); } catch { /* notify only */ }
    }
    return { poId: String(orderId), poNo };
  } catch (e) { console.error('[interco] carryVendorPo:', e.message); return { error: e.message }; }
}

/* a Prop PO to the Partnership is cancelled / deleted: refused while the Partnership has vendor POs for it,
   else the Partnership's order is cancelled. Returns an error text, or ''. */
function onPoOff(cid, po, req, { check = false } = {}) {
  try {
    if (!po || !po.interco || po.interco.kind !== 'to-partner' || !po.interco.partnerSoId) return '';
    const pcid = po.interco.partnerCid; if (!exists(pcid)) return '';
    const sid = po.interco.partnerSoId; const so = readFileJ(soFile(pcid, sid));
    if (!so || isOff(so.status)) return '';
    const vp = vendorPosOf(pcid, sid);
    if (vp.length) return `${readCo(pcid).companyName || 'The Partnership'} has already given vendor PO ${vp.map(p => p.poNo || p.orderId).join(', ')} for this order (their SO ${so.orderNo}). Ask them to cancel it first.`;
    if (check) return '';
    const now = new Date().toISOString();
    saveJson(soFile(pcid, sid), { ...so, status: 'cancelled', updatedAt: now,
      audit: [...(Array.isArray(so.audit) ? so.audit : []), { action: 'cancelled', by: { name: `Auto — ${readCo(cid).companyName || cid} cancelled PO ${po.poNo} (${who(req).name})` }, at: now }] });
    return '';
  } catch (e) { console.error('[interco] onPoOff:', e.message); return ''; }
}

/* the interco block a PO form may send — only known keys */
function cleanInterco(raw, cid) {
  let x = raw; if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return null; } }
  if (!x || typeof x !== 'object' || x.kind !== 'to-partner') return null;
  const s = settingsOf(cid); if (!s.partnerCid) return null;
  const out = { kind: 'to-partner', partnerCid: s.partnerCid, margin: r2(n(x.margin)) };
  const seen = new Set();
  const ds = (Array.isArray(x.diverts) ? x.diverts : x.divert ? [x.divert] : []).filter(d => d && typeof d === 'object' && d.poId && !seen.has(String(d.poId)) && seen.add(String(d.poId))).slice(0, 30)
    .map(d => ({ poId: String(d.poId).slice(0, 20), poNo: String(d.poNo || '').slice(0, 60), poDate: String(d.poDate || '').slice(0, 10),
      vendorName: String(d.vendorName || '').slice(0, 200), vendorGstin: String(d.vendorGstin || '').slice(0, 20),
      lines: (Array.isArray(d.lines) ? d.lines : []).filter(l => l && Number.isInteger(l.soLine) && n(l.qty) > 0).map(l => ({ soLine: l.soLine, qty: n(l.qty), itemName: String(l.itemName || '').slice(0, 200) })) }))
    .filter(d => d.lines.length);
  if (ds.length) out.diverts = ds;
  return out;
}
/* a new PO that diverts an old one: note the moved qty on the old PO */
function markDiverted(cid, newPoId, po, req) {
  try {
    divertsOf(po.interco).forEach(d => {
      const f = poFile(cid, d.poId); const old = readFileJ(f); if (!old) return;
      const now = new Date().toISOString(); const by = who(req);
      const list = (Array.isArray(old.diverted) ? old.diverted : []).filter(x => String(x.toPoId) !== String(newPoId));
      list.push({ toPoId: String(newPoId), toPoNo: po.poNo || '', at: now, by, lines: d.lines || [] });
      saveJson(f, { ...old, diverted: list, updatedAt: now,
        audit: [...(Array.isArray(old.audit) ? old.audit : []), { action: 'diverted', by, at: now, to: `PO ${po.poNo || newPoId} to the Partnership` }] });
    });
  } catch (e) { console.error('[interco] markDiverted:', e.message); }
}
/* that PO was deleted: the old PO is no longer diverted to it */
function unmarkDiverted(cid, po) {
  try {
    divertsOf(po && po.interco).forEach(d => {
      const f = poFile(cid, d.poId); const old = readFileJ(f); if (!old || !Array.isArray(old.diverted)) return;
      saveJson(f, { ...old, diverted: old.diverted.filter(x => String(x.toPoId) !== String(po.orderId)) });
    });
  } catch { /* nothing to undo */ }
}

/* bills live in SB000123 / PB000123 folders — read them the way the bills API does */
const readBills = (cid, type) => sqlite.listAnyByDirOrdered(path.join(ROOT, 'Database', 'Companies', cid, type === 'purchase' ? 'PurchaseBills' : 'SalesBills')).filter(b => b && b.billId);

/* ── money on a PO: paid (approved + awaiting approval, like Purchase Dues) and billed ── */
const paidForPo = (p, oid) => (Array.isArray(p.poAllocations) && p.poAllocations.length
  ? p.poAllocations.filter(a => String(a.orderId) === String(oid)).reduce((s, a) => s + n(a.amount), 0)
  : String(p.orderId) === String(oid) ? n(p.amount) : 0);
const countsPaid = p => p && p.type === 'payment' && (p.status === 'confirmed' || p.status === 'pending');
const billOk = b => b && !['rejected', 'cancelled', 'draft', 'deleted'].includes(low(b.status));

/* ── the Partnership bills Prop (sales bill on an order that came from Prop) → Prop's purchase bill, awaiting approval ──
   Made once per bill; changed with it while Prop has not approved it; a deleted bill removes it (or, once approved,
   leaves a note on it). The bill's lines point at Prop's PO (the PO line each Partnership order line came from). */
const billFile = (cid, type, id) => path.join(ROOT, 'Database', 'Companies', cid, type === 'purchase' ? 'PurchaseBills' : 'SalesBills', String(id), `${id}.json`);
const OPEN_BILL = ['draft', 'pending'];
function nextPbNo(bills, date) {
  const y = fyOf(date); const prefix = `PB/${y}-${String(y + 1).slice(2)}/`;
  const max = bills.reduce((m, b) => { const x = String(b.billNo || ''); return x.startsWith(prefix) ? Math.max(m, parseInt(x.slice(prefix.length), 10) || 0) : m; }, 0);
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}
function onPartnerBill(pcid, billId, req, { deleted = null } = {}) {
  try {
    const sb = deleted || readFileJ(billFile(pcid, 'sales', billId));
    if (!sb || !sb.orderId) return;
    const so = jstore.readOne('SalesOrder', pcid, sb.orderId) || readFileJ(soFile(pcid, sb.orderId));
    const ic = so && so.interco;
    if (!ic || ic.kind !== 'from-partner' || !exists(ic.fromCid)) return;
    const cid = ic.fromCid; const s = settingsOf(cid);
    const po = readFileJ(poFile(cid, ic.fromPoId)) || {};
    const partCo = readCo(pcid), propCo = readCo(cid);
    const now = new Date().toISOString();
    const bills = readBills(cid, 'purchase');
    const ex = bills.find(b => b.interco && b.interco.fromCid === pcid && String(b.interco.fromBillId) === String(sb.billId || billId));
    const exFile = ex ? billFile(cid, 'purchase', ex.billId) : '';
    const byText = `Auto — bill ${sb.billNo || billId} of ${partCo.companyName || pcid}`;

    if (deleted || ['cancelled', 'rejected', 'deleted'].includes(low(sb.status))) {
      if (!ex) return;
      if (OPEN_BILL.includes(low(ex.status))) { fs.rmSync(path.dirname(exFile), { recursive: true, force: true }); try { sqlite.removeRecord(cid, 'PurchaseBills', ex.billId); } catch { /* index catches up */ } }
      else saveJson(exFile, { ...ex, interco: { ...ex.interco, changed: { at: now, text: `${partCo.companyName || 'The Partnership'} ${deleted ? 'deleted' : 'cancelled'} its bill ${sb.billNo || billId}.` } } });
      return;
    }
    const soLinesP = so.items || [];
    const items = (sb.items || []).map((li, j) => {
      const pl = Number.isInteger(li.itemIdx) && soLinesP[li.itemIdx] ? soLinesP[li.itemIdx].fromPoLine : undefined;
      return { ...li, poId: String(ic.fromPoId), poNo: ic.fromPoNo || '', ...(Number.isInteger(pl) ? { itemIdx: pl } : {}) };
    });
    const vendor = s.vendorId ? jstore.readOne('Vendor', cid, s.vendorId) : null;
    const body = {
      companyId: cid, type: 'purchase', vendorBillNo: sb.billNo || '', billDate: sb.billDate || now.slice(0, 10),
      remarks: `Bill of ${partCo.companyName || pcid} for our PO ${ic.fromPoNo || ''}${ic.endClient ? ` (${ic.endClient})` : ''} — made by itself, check and approve.`,
      materialMode: 'before-grn', grnDeliveryType: '', grnToVendorId: '', grnRefs: [],
      orderId: String(ic.fromPoId), orderNo: ic.fromPoNo || '', poRefs: [{ orderId: String(ic.fromPoId), poNo: ic.fromPoNo || '' }],
      vendorId: s.vendorId || String(po.vendorId || ''), vendorName: (vendor && vendor.vendorName) || po.vendorName || partCo.companyName || '',
      partyName: (vendor && vendor.vendorName) || po.vendorName || partCo.companyName || '', partyGstin: gstOf(partCo), partyState: partCo.state || '', companyState: propCo.state || '',
      gstType: sb.gstType || '', linkedSalesOrderId: String(po.linkedSalesOrderId || ''), soNo: ic.fromSoNo || '',
      items, charges: sb.charges || [],
      subTotal: sb.subTotal, totalCGST: sb.totalCGST, totalSGST: sb.totalSGST, totalIGST: sb.totalIGST, totalGST: sb.totalGST, grandTotal: sb.grandTotal, roundOff: sb.roundOff,
      interco: { fromCid: pcid, fromCompany: partCo.companyName || pcid, fromBillId: String(sb.billId || billId), fromBillNo: sb.billNo || '' },
    };
    if (ex) {
      if (!OPEN_BILL.includes(low(ex.status))) {   // approved already: only say that the Partnership changed it
        if (n(ex.grandTotal) !== n(sb.grandTotal) || ex.vendorBillNo !== sb.billNo) saveJson(exFile, { ...ex, interco: { ...ex.interco, changed: { at: now, text: `${partCo.companyName || 'The Partnership'} changed its bill ${sb.billNo} (now Rs. ${n(sb.grandTotal)}) after this entry was approved.` } } });
        return;
      }
      saveJson(exFile, { ...ex, ...body, billNo: ex.billNo, billId: ex.billId, status: ex.status, updatedAt: now, audit: [...(ex.audit || []), { action: 'edited', by: { name: byText }, at: now }] });
      return;
    }
    const dir = path.join(ROOT, 'Database', 'Companies', cid, 'PurchaseBills');
    const nums = fs.existsSync(dir) ? fs.readdirSync(dir).map(x => parseInt(x.replace(/\D/g, ''), 10) || 0) : [];
    const newId = `PB${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(6, '0')}`;
    saveJson(billFile(cid, 'purchase', newId), { ...body, billNo: nextPbNo(bills, body.billDate), billId: newId, status: 'pending', createdAt: now, createdBy: { name: byText }, audit: [{ action: 'created', by: { name: byText }, at: now }] });
    try {
      require('./notifications').notifyApprovers({ companyId: cid, module: 'purchasebill', recordId: newId,
        recordLabel: `Purchase Bill ${sb.billNo || newId} — ${body.vendorName}`, message: `Bill ${sb.billNo || ''} of ${partCo.companyName || 'the Partnership'} was entered by itself — check and approve it`,
        link: '/purchase-bill', createdBy: byText, targetUserId: null });
    } catch { /* the entry is there all the same */ }
  } catch (e) { console.error('[interco] onPartnerBill:', e.message); }
}

/* ────────── routes ────────── */

/* GET /api/interco/settings — this company's partner settings, the companies on the server, who sends orders here */
router.get('/settings', (req, res) => {
  const cid = tenant.cidNow();
  const companies = tenant.companyIds().filter(c => c !== cid).map(c => { const co = readCo(c); return { companyId: c, companyName: co.companyName || c, gstin: gstOf(co) }; });
  const s = settingsOf(cid);
  let suggestVendor = '';
  if (s.partnerCid && !s.vendorId) { const g = gstOf(readCo(s.partnerCid)); const v = g && jstore.readAll('Vendor', cid).find(x => gstOf(x) === g); suggestVendor = v ? String(v.vendorId) : ''; }
  res.json({ ...s, companies, suggestVendor, props: propsOf(cid).map(c => ({ companyId: c, companyName: readCo(c).companyName || c })) });
});

/* PUT /api/interco/settings — admin only */
router.put('/settings', (req, res) => {
  const u = resolveUser(req);
  if (!u || u.role !== 'admin') return res.status(403).json({ error: 'Only an Admin can change the Partnership settings.' });
  const cid = tenant.cidNow();
  const b = req.body || {};
  const partnerCid = b.partnerCid && exists(b.partnerCid) && b.partnerCid !== cid ? b.partnerCid : '';
  const vendorId = partnerCid ? String(b.vendorId || '') : '';
  if (partnerCid && !vendorId) return res.status(400).json({ error: 'Choose the Partnership in your vendor list (add it as a vendor first).' });
  if (vendorId && !jstore.readOne('Vendor', cid, vendorId)) return res.status(400).json({ error: 'That vendor is not in this company.' });
  const margin = r2(n(b.margin));
  if (margin < 0 || margin >= 100) return res.status(400).json({ error: 'Margin must be between 0 and 99 %.' });
  const co = readCo(cid);
  saveJson(coPath(cid), { ...co, interco: partnerCid ? { partnerCid, vendorId, margin, updatedBy: u.name || u.username, updatedAt: new Date().toISOString() } : {} });
  res.json({ success: true, ...settingsOf(cid) });
});

/* advance left with a vendor on Prop's diverted POs: paid − billed */
function advancesOf(cid, filter) {
  const pos = jstore.readAll('PurchaseOrder', cid).filter(p => Array.isArray(p.diverted) && p.diverted.length && (!filter || filter(p)));
  if (!pos.length) return [];
  const pays = sqlite.listAny(cid, 'Payments').filter(countsPaid);
  const bills = readBills(cid, 'purchase').filter(billOk);
  return pos.map(p => {
    const paid = r2(pays.reduce((s, x) => s + paidForPo(x, p.orderId), 0));
    const billed = r2(bills.filter(b => String(b.orderId) === String(p.orderId)).reduce((s, b) => s + n(b.grandTotal), 0));
    return { poId: String(p.orderId), poNo: p.poNo || '', vendorId: String(p.vendorId || ''), vendorName: p.vendorName || '', paid, billed, left: r2(Math.max(0, paid - billed)) };
  }).filter(x => x.left > 0.5);
}
/* GET /api/interco/vendor-advance?vendorId= — Prop advance still with this vendor on diverted POs */
router.get('/vendor-advance', (req, res) => {
  const cid = tenant.cidNow(); const vid = String(req.query.vendorId || '');
  if (!vid) return res.json([]);
  res.json(advancesOf(cid, p => String(p.vendorId) === vid || String(p.vendorCode) === vid));
});

/* GET /api/interco/via — sales orders of this company (as Partnership) that are Prop's orders → the end client, for our lists only
   (documents keep Prop as the customer). Auto-made orders carry interco; orders typed in by hand are matched by
   customer = the Prop firm and Customer PO = a Prop PO number. → { [orderId]: { endClient, fromCompany, fromSoNo, fromPoNo } } */
const keyNo = v => low(v).replace(/[\s\-_/.]/g, '');
router.get('/via', (req, res) => {
  try { res.json(viaMap(tenant.cidNow())); } catch (e) { res.status(500).json({ error: e.message }); }
});
function viaMap(cid) {
  {
    const out = {};
    const props = propsOf(cid); if (!props.length) return out;
    const sos = jstore.readAll('SalesOrder', cid);
    const byPo = {}; const propCos = props.map(p => ({ cid: p, co: readCo(p) }));
    propCos.forEach(({ cid: p, co }) => {
      const sosP = {}; jstore.readAll('SalesOrder', p).forEach(s => { sosP[String(s.orderId)] = s; });
      jstore.readAll('PurchaseOrder', p).forEach(po => {
        if (isOff(po.status) || !po.poNo) return;
        const so = po.linkedSalesOrderId ? sosP[String(po.linkedSalesOrderId)] : null;
        if (!so) return;
        byPo[`${p}|${keyNo(po.poNo)}`] = { endClient: so.customerName || so.party || '', fromCompany: co.companyName || p, fromSoNo: so.orderNo || '', fromPoNo: po.poNo };
      });
    });
    sos.forEach(o => {
      const ic = o.interco;
      if (ic && ic.kind === 'from-partner') { out[String(o.orderId)] = { endClient: ic.endClient || '', fromCompany: ic.fromCompany || '', fromSoNo: ic.fromSoNo || '', fromPoNo: ic.fromPoNo || '' }; return; }
      if (!o.customerPO) return;
      const g = String(o.customerGstin || o.partyGstin || o.gstin || '').toUpperCase().trim();
      const from = propCos.find(({ co }) => (g && g === gstOf(co)) || (low(co.companyName) && low(o.customerName || o.party) === low(co.companyName)));
      const hit = from && byPo[`${from.cid}|${keyNo(o.customerPO)}`];
      if (hit) out[String(o.orderId)] = hit;
    });
    return out;
  }
}

/* GET /api/interco/tracking — every order with its chain across both companies */
router.get('/tracking', (req, res) => {
  try { res.json(trackingOf(tenant.cidNow())); } catch (e) { res.status(500).json({ error: e.message }); }
});
function trackingOf(cid) {
  {
    const s = settingsOf(cid);
    const out = { settings: s, prop: null, partner: [] };

    if (s.partnerCid) {
      const pcid = s.partnerCid; const partName = readCo(pcid).companyName || pcid;
      const sos = jstore.readAll('SalesOrder', cid).filter(o => !['draft', 'cancelled', 'rejected'].includes(low(o.status)));
      const pos = jstore.readAll('PurchaseOrder', cid);
      const posById = Object.fromEntries(pos.map(p => [String(p.orderId), p]));
      const pBills = readBills(cid, 'purchase').filter(billOk);
      const sBills = readBills(cid, 'sales').filter(billOk);
      const dcs = jstore.readAll('DeliveryChallan', cid).filter(d => !['cancelled', 'rejected', 'draft'].includes(low(d.status)));
      const adv = Object.fromEntries(advancesOf(cid).map(a => [a.poId, a]));
      const partSos = Object.fromEntries(jstore.readAll('SalesOrder', pcid).map(o => [String(o.orderId), o]));
      const partPos = jstore.readAll('PurchaseOrder', pcid).filter(p => !isOff(p.status));
      const partBills = readBills(pcid, 'sales').filter(billOk);
      const live = id => { const p = posById[String(id)]; return p && !isOff(p.status); };
      out.prop = sos.map(o => {
        const mine = pos.filter(p => String(p.linkedSalesOrderId) === String(o.orderId) && !isOff(p.status) && p.status !== 'draft');
        const drafts = pos.filter(p => String(p.linkedSalesOrderId) === String(o.orderId) && p.status === 'draft');
        const toPart = mine.filter(p => p.interco && p.interco.kind === 'to-partner');
        const direct = mine.filter(p => !(p.interco && p.interco.kind === 'to-partner'));
        const qOf = p => (p.items || []).reduce((a, it) => a + n(it.qty), 0);
        const divQ = p => (Array.isArray(p.diverted) ? p.diverted : []).filter(d => live(d.toPoId)).reduce((a, d) => a + (d.lines || []).reduce((b, l) => b + n(l.qty), 0), 0);
        const directLeft = direct.reduce((a, p) => a + Math.max(0, qOf(p) - divQ(p)), 0);
        const route = toPart.length && directLeft > 0 ? 'split' : toPart.length ? 'partner' : direct.length ? 'direct' : 'none';
        const soQty = (o.items || []).reduce((a, it) => a + n(it.qty), 0);
        const onPo = toPart.reduce((a, p) => a + qOf(p), 0) + directLeft;
        const chain = toPart.map(p => {
          const psid = p.interco.partnerSoId; const pso = psid ? partSos[String(psid)] : null;
          const vps = psid ? partPos.filter(x => String(x.linkedSalesOrderId) === String(psid)) : [];
          const pb = psid ? partBills.filter(b => String(b.orderId) === String(psid)) : [];
          const myPb = pBills.filter(b => String(b.orderId) === String(p.orderId));
          return {
            poId: String(p.orderId), poNo: p.poNo || '', poDate: p.poDate || '', status: p.status, value: n(p.grandTotal), margin: n(p.interco.margin), qty: qOf(p),
            diverts: divertsOf(p.interco).map(d => ({ poId: String(d.poId), poNo: d.poNo, poDate: d.poDate || '', vendorName: d.vendorName,
              qty: (d.lines || []).reduce((a, l) => a + n(l.qty), 0), advanceLeft: adv[String(d.poId)] ? adv[String(d.poId)].left : 0 })),
            partnerSo: pso ? { orderId: String(pso.orderId), orderNo: pso.orderNo || '', status: pso.status, changed: pso.interco && pso.interco.changed ? pso.interco.changed.text : '' } : null,
            vendorPos: vps.map(x => ({ poNo: x.poNo || String(x.orderId), vendorName: x.vendorName || '', status: x.status, value: n(x.grandTotal), qty: qOf(x),
              fromPoNo: x.interco && x.interco.kind === 'carried' ? x.interco.fromPoNo || '' : '' })),
            partnerBills: pb.map(b => ({ billNo: b.billNo || b.invoiceNo || b.billId || '', date: b.billDate || '', value: n(b.grandTotal) })),
            purchaseBills: myPb.map(b => ({ billNo: b.vendorBillNo || b.billNo || '', date: b.billDate || '', value: n(b.grandTotal), status: b.status })),
          };
        });
        const oldPos = direct.filter(p => Array.isArray(p.diverted) && p.diverted.some(d => live(d.toPoId))).map(p => ({
          poId: String(p.orderId), poNo: p.poNo || '', vendorName: p.vendorName || '', divertedQty: divQ(p), qty: qOf(p), advanceLeft: adv[String(p.orderId)] ? adv[String(p.orderId)].left : 0,
        }));
        const clientBills = sBills.filter(b => String(b.orderId) === String(o.orderId)).map(b => ({ billNo: b.billNo || b.invoiceNo || '', date: b.billDate || '', value: n(b.grandTotal) }));
        const clientDcs = dcs.filter(d => String(d.linkedSalesOrderId || d.orderId) === String(o.orderId)).map(d => ({ dcNo: d.dcNo || '', date: d.dcDate || '' }));
        const step = route === 'none' ? 'route'
          : chain.some(c => !c.partnerSo && c.status !== 'approved') ? 'approval'
          : chain.some(c => !c.vendorPos.length) ? 'vendorpo'
          : chain.some(c => !c.partnerBills.length) ? 'partnerbill'
          : !clientBills.length ? 'clientbill' : 'done';
        return {
          orderId: String(o.orderId), orderNo: o.orderNo || '', orderDate: o.orderDate || '', client: o.customerName || o.party || '', status: o.status,
          value: n(o.grandTotal), subTotal: n(o.subTotal), soQty, onPo, route, step, drafts: drafts.map(p => p.poNo || p.orderId),
          direct: direct.map(p => ({ poId: String(p.orderId), poNo: p.poNo || '', vendorName: p.vendorName || '', vendorId: String(p.vendorId || ''), status: p.status, qty: qOf(p), divertedQty: divQ(p), value: n(p.grandTotal) })),
          chain, oldPos, advanceLeft: r2(oldPos.reduce((a, x) => a + x.advanceLeft, 0)), clientBills, clientDcs,
        };
      });
      out.partnerName = partName;
    }

    /* orders that came here from a Prop company (no client rate / margin in them) */
    const mySos = jstore.readAll('SalesOrder', cid).filter(o => o.interco && o.interco.kind === 'from-partner');
    if (mySos.length) {
      const pos = jstore.readAll('PurchaseOrder', cid).filter(p => !isOff(p.status));
      const bills = readBills(cid, 'sales').filter(billOk);
      const dcs = jstore.readAll('DeliveryChallan', cid).filter(d => !['cancelled', 'rejected', 'draft'].includes(low(d.status)));
      const qOf = p => (p.items || []).reduce((a, it) => a + n(it.qty), 0);
      const propPb = {};   // Prop company → its purchase bills (to show that Prop booked our bill)
      const pbOf = pc => { if (!propPb[pc]) propPb[pc] = exists(pc) ? readBills(pc, 'purchase').filter(b => b.interco && b.interco.fromCid === cid) : []; return propPb[pc]; };
      out.partner = mySos.map(o => {
        const vps = pos.filter(p => String(p.linkedSalesOrderId) === String(o.orderId));
        const bs = bills.filter(b => String(b.orderId) === String(o.orderId));
        const ds = dcs.filter(d => String(d.linkedSalesOrderId || d.orderId) === String(o.orderId));
        const ic = o.interco;
        return {
          orderId: String(o.orderId), orderNo: o.orderNo || '', orderDate: o.orderDate || '', status: o.status, value: n(o.grandTotal),
          from: ic.fromCompany || '', fromPoNo: ic.fromPoNo || '', fromSoNo: ic.fromSoNo || '', endClient: ic.endClient || '', oldPos: Array.isArray(ic.oldPos) ? ic.oldPos : ic.oldPo ? [ic.oldPo] : [], changed: ic.changed ? ic.changed.text : '',
          fromPoDate: ic.fromPoDate || '', qty: qOf(o),
          vendorPos: vps.map(p => ({ poNo: p.poNo || String(p.orderId), vendorName: p.vendorName || '', status: p.status, value: n(p.grandTotal), qty: qOf(p),
            fromPoNo: p.interco && p.interco.kind === 'carried' ? p.interco.fromPoNo || '' : '' })),
          toCarry: (() => { if (isOff(o.status) || !exists(ic.fromCid)) return []; const pp = readFileJ(poFile(ic.fromCid, ic.fromPoId)); const done = new Set(vps.filter(p => p.interco && p.interco.kind === 'carried').map(p => String(p.interco.fromPoId)));
            return divertsOf(pp && pp.interco).filter(d => !done.has(String(d.poId))).map(d => d.poNo); })(),
          bills: bs.map(b => { const e = pbOf(ic.fromCid).find(x => String(x.interco.fromBillId) === String(b.billId));
            return { billNo: b.billNo || b.invoiceNo || '', date: b.billDate || '', value: n(b.grandTotal), propEntry: e ? { billNo: e.billNo || '', status: e.status || '' } : null }; }),
          dcs: ds.map(d => ({ dcNo: d.dcNo || '', date: d.dcDate || '' })),
          step: isOff(o.status) ? 'cancelled' : !vps.length ? 'vendorpo' : !bs.length ? 'partnerbill' : 'done',
        };
      });
    }
    return out;
  }
}

/* GET /api/interco/summary — counts for the dashboard (empty when this company has no partner link) */
router.get('/summary', (req, res) => {
  try {
    const t = trackingOf(tenant.cidNow());
    const c = {};
    (t.prop || []).forEach(r => { c[r.step] = (c[r.step] || 0) + 1; if (n(r.advanceLeft) > 0.5) { c.advance = (c.advance || 0) + 1; c.advanceAmt = r2((c.advanceAmt || 0) + n(r.advanceLeft)); } if (r.chain.some(x => x.partnerSo && x.partnerSo.changed)) c.changed = (c.changed || 0) + 1; });
    const p = {};
    (t.partner || []).forEach(r => { p[r.step] = (p[r.step] || 0) + 1; if (r.changed) p.changed = (p.changed || 0) + 1; });
    res.json({ isProp: !!t.prop, partnerName: t.partnerName || '', prop: t.prop ? c : null, partner: (t.partner || []).length ? { total: t.partner.length, ...p } : null });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* the two companies of the link, seen from this one: { prop, part } (or null) */
function pairOf(cid, withCid) {
  const s = settingsOf(cid);
  if (s.partnerCid) return { prop: cid, part: s.partnerCid };
  const props = propsOf(cid);
  const p = props.includes(withCid) ? withCid : props[0];
  return p ? { prop: p, part: cid } : null;
}

/* GET /api/interco/reconcile — the Partnership's bills to Prop and receipts from it, against Prop's purchase entries
   and payments to it. Balance as per Prop (it owes) and as per the Partnership (it is owed) should be the same. */
router.get('/reconcile', (req, res) => {
  try {
    const pr = pairOf(tenant.cidNow(), req.query.with);
    if (!pr) return res.json({ rows: [] });
    const { prop, part } = pr; const propCo = readCo(prop), partCo = readCo(part); const sp = settingsOf(prop);
    const gProp = gstOf(propCo), gPart = gstOf(partCo);
    const partSos = jstore.readAll('SalesOrder', part); const fromSo = new Set(partSos.filter(o => o.interco && o.interco.kind === 'from-partner' && o.interco.fromCid === prop).map(o => String(o.orderId)));
    const soById = Object.fromEntries(partSos.map(o => [String(o.orderId), o]));
    const sBills = readBills(part, 'sales').filter(billOk).filter(b => fromSo.has(String(b.orderId)) || (gProp && String(b.partyGstin || '').toUpperCase() === gProp));
    const vendor = sp.vendorId ? jstore.readOne('Vendor', prop, sp.vendorId) : null;
    const propPos = jstore.readAll('PurchaseOrder', prop); const toPartPo = new Set(propPos.filter(p => p.interco && p.interco.kind === 'to-partner').map(p => String(p.orderId)));
    const pBills = readBills(prop, 'purchase').filter(billOk).filter(b => (b.interco && b.interco.fromCid === part) || (gPart && String(b.partyGstin || '').toUpperCase() === gPart) || (sp.vendorId && String(b.vendorId) === sp.vendorId));
    const used = new Set();
    const rows = sBills.map(b => {
      const m = pBills.find(x => !used.has(x.billId) && x.interco && String(x.interco.fromBillId) === String(b.billId))
        || pBills.find(x => !used.has(x.billId) && low(x.vendorBillNo) && low(x.vendorBillNo) === low(b.billNo));
      if (m) used.add(m.billId);
      const so = soById[String(b.orderId)]; const ic = so && so.interco;
      const d = r2(n(b.grandTotal) - n(m && m.grandTotal));
      return { partnerBill: { billId: b.billId, billNo: b.billNo || '', date: b.billDate || '', value: n(b.grandTotal) },
        propBill: m ? { billId: m.billId, billNo: m.billNo || '', vendorBillNo: m.vendorBillNo || '', date: m.billDate || '', value: n(m.grandTotal), status: m.status || '' } : null,
        poNo: (ic && ic.fromPoNo) || '', endClient: (ic && ic.endClient) || '', diff: m ? d : n(b.grandTotal),
        note: !m ? 'Not entered in Prop' : Math.abs(d) > 0.5 ? 'Amount differs' : OPEN_BILL.includes(low(m.status)) ? 'Awaiting approval in Prop' : '' };
    });
    pBills.filter(x => !used.has(x.billId)).forEach(m => rows.push({ partnerBill: null, propBill: { billId: m.billId, billNo: m.billNo || '', vendorBillNo: m.vendorBillNo || '', date: m.billDate || '', value: n(m.grandTotal), status: m.status || '' },
      poNo: m.orderNo || '', endClient: '', diff: -n(m.grandTotal), note: 'No such bill in the Partnership' }));
    rows.sort((a, b) => String((b.partnerBill || b.propBill).date).localeCompare(String((a.partnerBill || a.propBill).date)));

    // money: Prop's payments to the Partnership, the Partnership's receipts from Prop (approved only)
    const vName = low(vendor && vendor.vendorName);
    const pays = sqlite.listAny(prop, 'Payments').filter(p => p.type === 'payment' && p.status === 'confirmed').filter(p =>
      (sp.vendorId && (String(p.entityId) === sp.vendorId || String(p.vendorId) === sp.vendorId)) || [...toPartPo].some(id => paidForPo(p, id) > 0) || (vName && [p.party, p.entityName, p.vendorName].some(x => low(x) === vName)));
    const client = jstore.readAll('Client', part).find(c => gProp && gstOf(c) === gProp);
    const pName = low(propCo.companyName);
    const recs = sqlite.listAny(part, 'Payments').filter(p => p.type === 'receipt' && p.status === 'confirmed').filter(p =>
      fromSo.has(String(p.orderId)) || (client && String(p.entityId) === String(client.clientId)) || (pName && [p.party, p.entityName].some(x => low(x) === pName)));
    const paid = r2(pays.reduce((a, p) => a + n(p.amount), 0)), received = r2(recs.reduce((a, p) => a + n(p.amount), 0));
    const billed = r2(sBills.reduce((a, b) => a + n(b.grandTotal), 0)), booked = r2(pBills.reduce((a, b) => a + n(b.grandTotal), 0));
    const money = l => l.map(p => ({ id: String(p.paymentId || ''), date: p.transactionDate || p.date || '', value: n(p.amount), ref: p.referenceNo || p.reference || '', mode: p.paymentMode || '' }))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    res.json({ prop: { cid: prop, name: propCo.companyName || prop }, part: { cid: part, name: partCo.companyName || part }, rows,
      payments: money(pays), receipts: money(recs),
      totals: { billed, booked, paid, received, balPart: r2(billed - received), balProp: r2(booked - paid), diff: r2((billed - received) - (booked - paid)) } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* GET /api/interco/margin — Prop only: per PO to the Partnership, the client's value of those lines and the PO value */
router.get('/margin', (req, res) => {
  try {
    const cid = tenant.cidNow();
    if (!settingsOf(cid).partnerCid) return res.json([]);
    const sos = Object.fromEntries(jstore.readAll('SalesOrder', cid).map(o => [String(o.orderId), o]));
    const rows = jstore.readAll('PurchaseOrder', cid).filter(p => p.interco && p.interco.kind === 'to-partner' && !isOff(p.status) && p.status !== 'draft').map(p => {
      const so = sos[String(p.linkedSalesOrderId)] || null; const sl = (so && so.items) || [];
      let client = 0, cost = 0;
      (p.items || []).forEach(it => {
        const q = n(it.qty); const pr = n(it.rate) * (1 - n(it.discount) / 100); cost += q * pr;
        const s0 = Number.isInteger(it.soLine) ? sl[it.soLine] : sl.find(x => low(x.description || x.itemName) === low(it.itemName));
        client += q * (s0 ? n(s0.rate) * (1 - n(s0.discount) / 100) : pr);
      });
      client = r2(client); cost = r2(cost);
      return { poId: String(p.orderId), poNo: p.poNo || '', poDate: p.poDate || '', status: p.status, orderNo: so ? so.orderNo || '' : '', client: so ? so.customerName || '' : '',
        clientValue: client, poValue: cost, margin: r2(client - cost), pct: n(p.interco.margin), actualPct: client ? r2((client - cost) * 100 / client) : 0 };
    }).sort((a, b) => String(b.poDate).localeCompare(String(a.poDate)));
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* the PO to the Partnership already given for a client order (one per order) — not rejected / cancelled */
function livePartnerPoOf(cid, soId, skipId) {
  if (!soId) return null;
  return jstore.readAll('PurchaseOrder', cid).find(p => p.interco && p.interco.kind === 'to-partner' && String(p.linkedSalesOrderId) === String(soId)
    && !isOff(p.status) && String(p.orderId) !== String(skipId || '')) || null;
}

/* POST /api/interco/undo-divert { orderId } — Prop, Admin: take a client order back from the Partnership so it can be
   sent again. Deletes Prop's PO(s) to the Partnership for the order, the Partnership's order and its vendor POs, and gives
   the qty back to Prop's old vendor POs. Refused once money, a bill or a DC is on any of them. A copy of every deleted
   record is kept in Database/_undo/<time>/. */
router.post('/undo-divert', (req, res) => {
  try {
    const cid = tenant.cidNow(); const u = resolveUser(req);
    if (!u || u.role !== 'admin') return res.status(403).json({ error: 'Only an Admin can undo a divert.' });
    const soId = String((req.body || {}).orderId || '');
    const so = soId && jstore.readOne('SalesOrder', cid, soId); if (!so) return res.status(404).json({ error: 'Order not found.' });
    const pos = jstore.readAll('PurchaseOrder', cid);
    const toPart = pos.filter(p => p.interco && p.interco.kind === 'to-partner' && String(p.linkedSalesOrderId) === soId);
    if (!toPart.length) return res.status(400).json({ error: 'This order has no PO to the Partnership.' });
    // the Partnership's orders for them, and their vendor POs
    const parts = [];   // { pcid, so, vps }
    toPart.forEach(p => {
      const pcid = exists(p.interco.partnerCid) ? p.interco.partnerCid : settingsOf(cid).partnerCid; if (!pcid) return;
      jstore.readAll('SalesOrder', pcid).filter(o => o.interco && o.interco.kind === 'from-partner' && o.interco.fromCid === cid
        && (String(o.interco.fromPoId) === String(p.orderId) || String(o.orderId) === String(p.interco.partnerSoId || '')))
        .forEach(o => { if (!parts.some(x => x.pcid === pcid && String(x.so.orderId) === String(o.orderId)))
          parts.push({ pcid, so: o, vps: jstore.readAll('PurchaseOrder', pcid).filter(v => String(v.linkedSalesOrderId) === String(o.orderId)) }); });
    });
    // anything already done on them stops it
    const stop = [];
    const payOn = (c, ids) => { const live = sqlite.listAny(c, 'Payments').filter(x => x && !['rejected', 'cancelled', 'deleted'].includes(low(x.status)));
      return ids.filter(id => live.some(x => paidForPo(x, id) > 0)); };
    const pb = readBills(cid, 'purchase').filter(b => b && !['rejected', 'cancelled', 'deleted'].includes(low(b.status)));
    toPart.forEach(p => { const b = pb.find(x => String(x.orderId) === String(p.orderId)); if (b) stop.push(`our purchase bill ${b.billNo || b.billId} is on PO ${p.poNo}`); });
    payOn(cid, toPart.map(p => String(p.orderId))).forEach(id => stop.push(`a payment is on our PO ${(toPart.find(p => String(p.orderId) === id) || {}).poNo || id}`));
    parts.forEach(({ pcid, so: o, vps }) => {
      const nm = readCo(pcid).companyName || 'the Partnership';
      const sb = readBills(pcid, 'sales').filter(b => b && !['rejected', 'cancelled', 'deleted'].includes(low(b.status)) && String(b.orderId) === String(o.orderId));
      if (sb.length) stop.push(`${nm} has billed order ${o.orderNo} (${sb.map(b => b.billNo || b.billId).join(', ')})`);
      const dc = jstore.readAll('DeliveryChallan', pcid).filter(d => !['cancelled', 'rejected'].includes(low(d.status)) && String(d.linkedSalesOrderId || d.orderId) === String(o.orderId));
      if (dc.length) stop.push(`${nm} has a DC on order ${o.orderNo} (${dc.map(d => d.dcNo).join(', ')})`);
      const vb = readBills(pcid, 'purchase').filter(b => b && !['rejected', 'cancelled', 'deleted'].includes(low(b.status)) && vps.some(v => String(v.orderId) === String(b.orderId)));
      if (vb.length) stop.push(`${nm} has a vendor bill on its PO (${vb.map(b => b.billNo || b.billId).join(', ')})`);
      payOn(pcid, vps.map(v => String(v.orderId))).forEach(id => stop.push(`${nm} has paid on its vendor PO ${(vps.find(v => String(v.orderId) === id) || {}).poNo || id}`));
    });
    if (stop.length) return res.status(400).json({ error: `Cannot undo — ${stop.join('; ')}. Remove those first.` });

    // keep a copy, then delete
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const bak = path.join(ROOT, 'Database', '_undo', `${stamp}-${cid}-SO${soId}`);
    fs.mkdirSync(bak, { recursive: true });
    const keep = (c, mod, rec, id) => { try { fs.writeFileSync(path.join(bak, `${c}-${mod}-${id}.json`), JSON.stringify(rec, null, 2)); } catch { /* copy only */ } };
    const gone = [];
    parts.forEach(({ pcid, so: o, vps }) => {
      vps.forEach(v => { keep(pcid, 'PurchaseOrder', v, v.orderId); jstore.deleteOne('PurchaseOrder', pcid, v.orderId); gone.push(`${readCo(pcid).companyName || pcid} PO ${v.poNo}`); });
      keep(pcid, 'SalesOrder', o, o.orderId); jstore.deleteOne('SalesOrder', pcid, o.orderId); gone.push(`${readCo(pcid).companyName || pcid} order ${o.orderNo}`);
    });
    const by = who(req); const now = new Date().toISOString();
    const goneIds = new Set(toPart.map(p => String(p.orderId)));
    toPart.forEach(p => { keep(cid, 'PurchaseOrder', p, p.orderId); jstore.deleteOne('PurchaseOrder', cid, p.orderId); gone.push(`our PO ${p.poNo}`); });
    // the old vendor POs get their qty back
    pos.filter(p => Array.isArray(p.diverted) && p.diverted.some(d => goneIds.has(String(d.toPoId)))).forEach(p => {
      const f = poFile(cid, p.orderId); const cur = readFileJ(f) || p;
      saveJson(f, { ...cur, diverted: (cur.diverted || []).filter(d => !goneIds.has(String(d.toPoId))), updatedAt: now,
        audit: [...(Array.isArray(cur.audit) ? cur.audit : []), { action: 'divert undone', by, at: now, to: `PO ${toPart.map(x => x.poNo).join(', ')} to the Partnership deleted` }] });
    });
    try { require('./communication').addSystemLog(cid, soId, 'System', `${by.name || 'User'}: divert to the Partnership undone — deleted: ${gone.join(', ')}`, now.slice(0, 10)); } catch { /* log only */ }
    res.json({ success: true, deleted: gone, backup: path.relative(ROOT, bak) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* POST /api/interco/carry-po — the Partnership makes its vendor POs from Prop's old vendor POs (each its own PO; for approval) */
router.post('/carry-po', (req, res) => {
  const pcid = tenant.cidNow(); const soId = String((req.body || {}).soId || '');
  const so = readFileJ(soFile(pcid, soId));
  const ic = so && so.interco; if (!ic || ic.kind !== 'from-partner' || !exists(ic.fromCid)) return res.status(400).json({ error: 'This order did not come from Prop.' });
  const pp = readFileJ(poFile(ic.fromCid, ic.fromPoId)); const dvs = divertsOf(pp && pp.interco);
  if (!dvs.length) return res.status(400).json({ error: 'This order was not diverted from a vendor PO.' });
  const made = [], errs = [];
  dvs.forEach(d => { const r = carryVendorPo(ic.fromCid, ic.fromPoId, pcid, soId, req, d, { status: 'pending' }); if (r.poNo) made.push(r.poNo); else if (!r.had) errs.push(r.error); });
  if (!made.length) return res.status(400).json({ error: errs.join(' ') || 'The vendor POs are already made.' });
  res.json({ success: true, poNos: made, poNo: made.join(', '), errors: errs });
});

/* POST /api/interco/seen-change — the Partnership has looked at Prop's change to an order */
router.post('/seen-change', (req, res) => {
  const cid = tenant.cidNow(); const id = String((req.body || {}).orderId || '');
  const f = soFile(cid, id); const so = readFileJ(f);
  if (!so || !so.interco || !so.interco.changed) return res.json({ success: true });
  const { changed, ...rest } = so.interco;
  saveJson(f, { ...so, interco: rest, audit: [...(Array.isArray(so.audit) ? so.audit : []), { action: 'change seen', by: who(req), at: new Date().toISOString(), note: changed.text }] });
  res.json({ success: true });
});

module.exports = { router, viaMap, onPartnerBill, onPoApproved, onPoOff, cleanInterco, markDiverted, unmarkDiverted, settingsOf, livePartnerPoOf };
