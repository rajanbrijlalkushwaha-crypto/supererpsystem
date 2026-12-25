/* Sales bill print in our own format (Tax Invoice), A4 portrait, from a hidden frame on the same page.
 * Thin black lines, no black fills. Reads only the saved bill (+ its order for PO / payment terms). */
import axios from 'axios';
import { brandLine } from '../../utils/printBranding';
import { inWords } from './BetaProforma';
import { fillPage } from './BetaDCPrint';
import { previewFrame, prodText, partyMeta, jurLine, logoData, bankImgData, qrHtml, chequeToggle, withChequePage } from './printKit';
import { ewayOfBill, withEwayPage } from './BetaEwayPrint';
import { addonOwner, askAddons } from './addonLink';

const n = v => parseFloat(v) || 0;
const AMT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amt = v => AMT.format(Number(v) || 0);
const QTY = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const d = v => { const x = v ? new Date(v) : null; return x && !isNaN(x) ? `${String(x.getDate()).padStart(2, '0')}-${MON[x.getMonth()]}-${x.getFullYear()}` : (v ? esc(v) : ''); };
const tidy = t => String(t || '').replace(/\r?\n/g, ', ').replace(/\s+,/g, ',').replace(/,(\s*,)+/g, ',').replace(/\s{2,}/g, ' ').replace(/,\s*$/, '').trim();
const now = () => new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const logoOf = co => logoData(co);

/* HSN / SAC-wise tax summary under the items: on unless switched off in the print preview (kept per browser) */
const HSN_KEY = 'erp-sb-hsn2';   // the HSN summary is off unless ticked on the preview
const hsnOn = () => { try { return localStorage.getItem(HSN_KEY) === '1'; } catch { return false; } };   // read once per company logo (printKit keeps it)

/* the signature boxes stand as tall as their row (the bank details beside them are often taller), so
   "Customer's Seal & Signature" / "for <company>" stay at the top and "Authorised Signatory" at the bottom */
function sigFill(doc) {
  doc.querySelectorAll('td.sig > div').forEach(d => {
    const td = d.parentElement, cs = doc.defaultView.getComputedStyle(td);
    const h = td.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    if (h > 0) d.style.minHeight = `${Math.floor(h)}px`;
  });
}

/* laid out at the printable A4 size so the blank item row can stretch the invoice to the bottom of the page */
function printHtml(html, id, collect, meta) {
  document.getElementById(id)?.remove();
  const fr = document.createElement('iframe');
  fr.id = id;
  fr.setAttribute('aria-hidden', 'true');
  fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:194mm;height:281mm;border:0;visibility:hidden';
  document.body.appendChild(fr);
  const w = fr.contentWindow;
  w.document.open(); w.document.write(html); w.document.close();
  // collect: give back the laid-out page (for one PDF with other documents) instead of printing it
  return new Promise(res => setTimeout(() => {
    sigFill(w.document);
    fillPage(w.document);
    if (collect) { const page = '<!DOCTYPE html>' + w.document.documentElement.outerHTML; fr.remove(); res({ page, meta: meta || {} }); return; }   // for one PDF with other documents
    previewFrame(fr, undefined, meta); res();
  }, 400));
}

/* the bill with what its attached PDF adds: older bills have no QR saved — read them (and the e-way / transport
   details) from the PDF; nothing is saved */
/* the PDF's details, read once per bill (a print asks for them more than once; the server keeps them too) */
const pdfInfo = new Map();
const pdfDetails = (bill, co) => {
  const k = `${co.companyId}|${bill.billId}|${bill.updatedAt || ''}|${(bill.attachments || []).map(a => a.fileName).join(',')}`;
  if (!pdfInfo.has(k)) {
    const p = axios.get(`/api/bills/${bill.billId}/pdf-details`, { params: { companyId: co.companyId, type: 'sales' } }).then(r => r.data || {});
    p.catch(() => pdfInfo.delete(k));
    pdfInfo.set(k, p);
  }
  return pdfInfo.get(k);
};
export async function billFull(bill, co = {}) {
  const b = { ...bill };
  const hasPdf = (bill.attachments || []).some(a => /\.pdf$/i.test(a.fileName || ''));
  if (hasPdf && (!b.einvoiceQr || (b.ewayBillNo && !b.ewayQr) || !b.ewayFromName)) {
    try {
      const e = (await pdfDetails(bill, co)) || {};
      Object.keys(e).forEach(k => { if ((b[k] == null || b[k] === '') && e[k] && typeof e[k] === 'string') b[k] = e[k]; });
    } catch { /* print without them */ }
  }
  return b;
}

/* ewayPage: the e-way bill (when the bill has one) as a separate page after the invoice — false when it is printed elsewhere */
export async function printSalesBill({ b: bill, order, company, user, collect, ewayPage = true, addons: aoGiven, dcs: dcsGiven }) {
  const co = company || {}, o = order || {};
  const showAo = await askAddons((bill.addons || []).filter(a => n(a.qty) > 0).length, 'tax invoice', { given: aoGiven, collect });
  if (showAo === null) return undefined;   // cancelled
  const [b, logo, qr] = await Promise.all([billFull(bill, co), logoOf(co), bankImgData(co, 'qr')]);   // at the same time
  /* e-way bill no. on the invoice: the bill's own, else the e-way bill(s) of the DC(s) made against this bill */
  let ewb = { no: b.ewayBillNo || '', date: b.ewayGenDate || '', vehicle: b.vehicleNo || '' };
  let dcl = [];   // the DCs made against this bill (Delivery Note)
  if (b.billId) {
    try {
      // the DC list the page already has; read from the server only when not given
      const all = Array.isArray(dcsGiven) && dcsGiven.length ? dcsGiven : (await axios.get('/api/delivery-challans', { params: { companyId: co.companyId || b.companyId } })).data;
      dcl = (Array.isArray(all) ? all : []).filter(x => x && String(x.linkedBillId || '') === String(b.billId) && x.status !== 'deleted');
    } catch { /* printed without it */ }
  }
  if (!ewb.no) {
    const ds = dcl.filter(x => x.ewayBillNo);
    if (ds.length) ewb = { no: ds.map(x => x.ewayBillNo).join(', '), date: ds.length === 1 ? ds[0].ewayGenDate || '' : '', vehicle: ewb.vehicle || [...new Set(ds.map(x => x.vehicleNo).filter(Boolean))].join(', ') };
  }
  const intra = b.gstType === 'intrastate' || (!b.gstType && n(b.totalCGST) > 0);
  const items = b.items || [];
  const billAddr = tidy([b.billToAddress, b.billToCity, [b.billToState, b.billToPincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));
  // a bill whose bill-to / ship-to was set on the bill form (addrSet) prints those; older bills: the e-way "To" first
  const own = !!b.addrSet;
  const shipJoined = [b.shipToAddress, b.shipToCity, [b.shipToState, b.shipToPincode].filter(Boolean).join(' - ')].filter(Boolean).join(', ');
  const shipName = own ? (b.shipToName || b.partyName) : (b.ewayToName || b.shipToName || b.partyName);
  const shipAddr = tidy(own ? shipJoined : (b.ewayShipTo || shipJoined));
  const shipGstin = own ? (b.shipToGstin || '') : (b.ewayToGstin || b.shipToGstin || '');
  const shipState = own ? (b.shipToState || '') : (b.ewayToState || b.shipToState || '');
  const roundOff = Math.round(n(b.grandTotal)) - n(b.grandTotal);
  const payable = n(b.grandTotal) + roundOff;
  /* Tally-style layout (the format the accounts team is used to) */
  const code = g => (/^\d{2}/.test(String(g || '')) ? String(g).slice(0, 2) : '');
  const stLine = (st, g) => (st ? `State Name : ${esc(st)}${code(g) ? `, Code : ${code(g)}` : ''}` : '');
  const lines = t => tidy(t).split(/,\s*/).filter(Boolean);
  const party = (title, name, addr, gstin, st) => `<div class="pt"><div class="cap">${title}</div><div class="pn">${esc(name || '')}</div>
      ${addr ? `<div>${esc(lines(addr).join(', '))}</div>` : ''}
      ${gstin ? `<table class="kv"><tr><td>GSTIN/UIN</td><td>: ${esc(gstin)}</td></tr>${st ? `<tr><td>State Name</td><td>: ${esc(st)}${code(gstin) ? `, Code : ${code(gstin)}` : ''}</td></tr>` : ''}</table>` : (st ? `<div>${stLine(st, '')}</div>` : '')}</div>`;
  const cell = (k, v, extra = '') => `<td${extra}><div class="k">${k}</div><div class="v">${v || '&nbsp;'}</div></td>`;
  const dcNos = dcl.map(x => x.dcNo || x.dcId).filter(Boolean).join(', ');
  const dcDate = dcl.length === 1 ? d(dcl[0].dcDate || dcl[0].date || '') : '';
  const road = /road|^1$/i.test(String(b.ewayMode || '')) || (!b.ewayMode && ewb.vehicle);
  const through = [road ? 'BY ROAD' : String(b.ewayMode || '').toUpperCase(), b.transporterName].filter(Boolean).join(' — ');
  const ct = o.commercialTerms && typeof o.commercialTerms === 'object' ? o.commercialTerms : {};
  const goods = items.filter(li => !(li.unit === 'LOT' && li.itemIdx == null));
  const charges = items.filter(li => li.unit === 'LOT' && li.itemIdx == null);
  const goodsTaxable = goods.reduce((t, li) => t + n(li.taxable), 0);
  const mainHsn = String((goods.find(li => String(li.hsnCode || '').trim()) || {}).hsnCode || '').trim();
  // add-on items right under the product they go with (older bills: the link is read from the order); the rest after all lines
  const ads = (showAo ? b.addons || [] : []).filter(x => n(x.qty) > 0).map(x => {
    let fi = x.forItemIdx != null && x.forItemIdx !== '' ? Number(x.forItemIdx) : -1;
    if (x.forItemIdx == null && x.addonIdx != null && (o.addons || [])[Number(x.addonIdx)]) fi = addonOwner(o.addons[Number(x.addonIdx)], o.items || []);
    return { a: x, fi: fi >= 0 && items.some(li => li.itemIdx != null && Number(li.itemIdx) === fi) ? fi : -1 };
  });
  const aoRow = (x, no, sub) => `<tr class="it">
      <td class="c">${no}</td>
      <td class="${sub ? 'sb' : ''}"><b>${sub ? '↳ ' : ''}${esc(x.description)}</b><div class="ds">Add-on — price included${x.remarks ? ` · ${esc(x.remarks)}` : ''}</div></td>
      <td></td><td class="r"><b>${QTY.format(n(x.qty))} ${esc(x.unit || '')}</b></td><td></td><td></td><td></td><td></td></tr>`;
  let sl = 0;
  const goodRows = goods.map((li, i) => {
    sl += 1;
    const nx = goods[i + 1], lastOfLine = li.itemIdx != null && !(nx && nx.itemIdx != null && Number(nx.itemIdx) === Number(li.itemIdx));
    const mine = lastOfLine ? ads.filter(x => x.fi === Number(li.itemIdx)) : [];
    const no = sl;
    const [head, ...rest] = String(li.description || '').split(/\r?\n/);
    return `<tr class="it">
      <td class="c">${no}</td>
      <td><b>${esc(head)}</b>${rest.length ? `<div class="ds">${rest.map(esc).join('<br>')}</div>` : ''}</td>
      <td class="c">${esc(String(li.hsnCode || '').trim())}</td>
      <td class="r nw"><b>${QTY.format(n(li.qty))} ${esc(li.unit || '')}</b></td>
      <td class="r nw">${amt(li.rate)}</td><td class="c nw">${esc(li.unit || '')}</td><td></td>
      <td class="r nw"><b>${amt(li.taxable)}</b></td></tr>${mine.map((x, j) => aoRow(x.a, `${no}.${j + 1}`, true)).join('')}`;
  }).join('') + ads.filter(x => x.fi < 0).map(x => { sl += 1; return aoRow(x.a, sl, false); }).join('');
  /* GST rate of each line (older bills: the bill's own rate) and the HSN / SAC-wise tax summary */
  const taxTotal = intra ? n(b.totalCGST) + n(b.totalSGST) : n(b.totalIGST);
  const allTaxable = items.reduce((t, li) => t + n(li.taxable), 0);
  const billRate = allTaxable ? Math.round(taxTotal * 10000 / allTaxable) / 100 : 0;
  const rateOf = li => (li.gstPct != null && li.gstPct !== '' ? n(li.gstPct) : billRate);
  const rates = [...new Set(items.filter(li => n(li.taxable)).map(rateOf))];
  const pct = r => `${QTY.format(r)}%`;
  const one = rates.length === 1 ? rates[0] : null;   // one rate on the whole bill: it goes next to CGST / SGST / IGST
  const hsnRows = (() => {
    const g = new Map();
    items.filter(li => n(li.taxable)).forEach(li => {
      const h = String(li.hsnCode || '').trim() || mainHsn || '—', r = rateOf(li), k = `${h}|${r}`;
      const x = g.get(k) || { h, r, taxable: 0, tax: 0 };
      x.taxable += n(li.taxable); x.tax += li.gstAmt != null && li.gstAmt !== '' ? n(li.gstAmt) : n(li.taxable) * r / 100;
      g.set(k, x);
    });
    const list = [...g.values()];
    // the summary adds up to the bill's own tax (a paisa of rounding goes to the biggest line)
    const diff = Math.round((taxTotal - list.reduce((t, x) => t + x.tax, 0)) * 100) / 100;
    if (list.length && Math.abs(diff) < 1) list.sort((a, c) => c.tax - a.tax)[0].tax += diff;
    return list;
  })();
  const half = v => Math.round(v * 50) / 100;   // CGST = SGST = half the tax
  const hsnTable = !hsnOn() || !hsnRows.length || !taxTotal ? '' : `<table class="hs"><colgroup><col><col style="width:84px">${intra ? '<col style="width:44px"><col style="width:74px"><col style="width:44px"><col style="width:74px">' : '<col style="width:48px"><col style="width:84px">'}<col style="width:84px"></colgroup>
  <thead><tr><th rowspan="2">HSN/SAC</th><th rowspan="2">Taxable<br>Value</th>${intra ? '<th colspan="2">Central Tax (CGST)</th><th colspan="2">State Tax (SGST)</th>' : '<th colspan="2">Integrated Tax (IGST)</th>'}<th rowspan="2">Total<br>Tax Amount</th></tr>
    <tr>${intra ? '<th>Rate</th><th>Amount</th><th>Rate</th><th>Amount</th>' : '<th>Rate</th><th>Amount</th>'}</tr></thead>
  <tbody>${hsnRows.map(x => `<tr><td>${esc(x.h)}</td><td class="r">${amt(x.taxable)}</td>${intra
    ? `<td class="c">${pct(x.r / 2)}</td><td class="r">${amt(half(x.tax))}</td><td class="c">${pct(x.r / 2)}</td><td class="r">${amt(x.tax - half(x.tax))}</td>`
    : `<td class="c">${pct(x.r)}</td><td class="r">${amt(x.tax)}</td>`}<td class="r">${amt(x.tax)}</td></tr>`).join('')}
  <tr class="ht"><td class="r">Total</td><td class="r">${amt(hsnRows.reduce((t, x) => t + x.taxable, 0))}</td>${intra
    ? `<td></td><td class="r">${amt(n(b.totalCGST))}</td><td></td><td class="r">${amt(n(b.totalSGST))}</td>`
    : `<td></td><td class="r">${amt(n(b.totalIGST))}</td>`}<td class="r">${amt(taxTotal)}</td></tr></tbody></table>
<div class="tw">Tax Amount (in words) : <b>INR ${esc(String(inWords(Math.round(taxTotal * 100) / 100)).replace(/^(INR|Rupees)\s*/i, ''))}</b></div>`;
  const taxLine = (label, v, hsn = '') => `<tr class="it tx"><td></td><td class="r"><b><i>${label}</i></b></td><td class="c">${esc(hsn)}</td><td></td><td class="r"></td><td></td><td></td><td class="r"><b>${amt(v)}</b></td></tr>`;
  const chargeRows = charges.map(li => taxLine(`${esc(li.description)}${li.chargePct ? ` (${QTY.format(li.chargePct)}%)` : ''}`, li.taxable, String(li.hsnCode || '').trim() || mainHsn)).join('');
  const taxRows = (intra ? taxLine(`CGST${one != null ? ` @ ${pct(one / 2)}` : ''}`, b.totalCGST) + taxLine(`SGST${one != null ? ` @ ${pct(one / 2)}` : ''}`, b.totalSGST) : taxLine(`IGST${one != null ? ` @ ${pct(one)}` : ''}`, b.totalIGST))
    + (Math.abs(roundOff) >= 0.005 ? taxLine('Round Off', roundOff) : '');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">${partyMeta(b.billToName || b.partyName)}<title>Tax Invoice ${esc(b.billNo || b.billId)}</title>
<style>
* { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
:root { --ln:0.9pt; --fr:1.5pt; }
body { font-family:Arial, Helvetica, sans-serif; font-size:9pt; color:#000; background:#fff; line-height:1.3; }
table { width:100%; border-collapse:collapse; font-size:inherit; table-layout:fixed; }
td, th, div, b, span { overflow-wrap:anywhere; word-break:break-word; }
.doc { padding:1px; }
/* the outer frame: everything sits inside it; inner lines meet it without a gap */
.frame { border:var(--fr) solid #000; }
.c { text-align:center; } .r { text-align:right; }
.nw { white-space:nowrap; }
.top { display:flex; align-items:flex-start; gap:8px; padding:5px 6px 6px; border-bottom:var(--ln) solid #000; }
.top .l { flex:1; min-width:0; } .top .ttl { position:relative; text-align:center; font-size:14pt; font-weight:bold; letter-spacing:2px; margin:0 0 6px; }
.top .ttl .cp { position:absolute; right:0; top:3px; font-size:7.4pt; font-weight:bold; letter-spacing:.3px; font-style:italic; }
.top .q { width:30mm; flex-shrink:0; text-align:center; font-size:7.8pt; font-weight:bold; }
.top .q img { width:30mm; height:30mm; image-rendering:pixelated; display:block; margin-top:2px; }
.irn { table-layout:auto; } .irn td { padding:0 4px 1px 0; vertical-align:top; } .irn td:first-child { width:52px; white-space:nowrap; } .irn b { word-break:break-all; }
.box > tbody > tr > td { border-left:var(--ln) solid #000; vertical-align:top; padding:0; }
.box > tbody > tr > td:first-child { border-left:0; }
.pt { padding:4px 6px 5px; } .pt + .pt { border-top:var(--ln) solid #000; }
.cap { font-size:8pt; color:#222; } .pn { font-weight:bold; font-size:9.8pt; }
.co .pn { font-size:10.5pt; letter-spacing:.2px; }
.co { display:flex; gap:8px; align-items:center; } .co .lg { flex-shrink:0; width:19mm; height:16mm; display:flex; align-items:center; justify-content:center; }
.co .lg img { max-width:19mm; max-height:16mm; object-fit:contain; display:block; } .co .tx { flex:1; min-width:0; }
.kv { table-layout:auto; } .kv td { padding:0 4px 0 0; vertical-align:top; } .kv td:first-child { width:62px; white-space:nowrap; }
.rt td { border-left:var(--ln) solid #000; border-bottom:var(--ln) solid #000; padding:3px 6px 4px; vertical-align:top; width:50%; }
.rt tr > td:first-child { border-left:0; }
.rt .k { font-size:8pt; color:#222; } .rt .v { font-weight:bold; min-height:12px; font-size:9.2pt; } .rt .big { font-size:10.2pt; }
.rt .en { display:flex; flex-wrap:wrap; justify-content:space-between; column-gap:6px; } .rt .en span { font-size:7.6pt; color:#222; }
.it-t { border-top:var(--ln) solid #000; }
.it-t th { border-left:var(--ln) solid #000; border-bottom:var(--ln) solid #000; font-weight:bold; font-size:8.4pt; padding:4px 3px; text-align:center; vertical-align:middle; background:#F0F0F0; }
.it-t td { border-left:var(--ln) solid #000; padding:2px 5px; vertical-align:top; }
.it-t th:first-child, .it-t td:first-child { border-left:0; }
tr.it td { padding-top:3px; padding-bottom:3px; } .ds { font-style:italic; font-size:8.4pt; padding-left:10px; } td.sb { padding-left:16px !important; }
tr.st td:last-child { border-top:var(--ln) solid #000; }
tr.fill td { height:8mm; }
tr.tot td { border-top:var(--ln) solid #000; padding:4px 5px; font-weight:bold; } tr.tot td.gt { font-size:10pt; white-space:nowrap; }
.wd { display:flex; justify-content:space-between; gap:10px; border-top:var(--ln) solid #000; padding:4px 6px 5px; }
.wd b { display:block; font-size:9.6pt; } .wd i { white-space:nowrap; }
.hs { border-top:var(--ln) solid #000; font-size:7.8pt; }
.hs th { border-left:var(--ln) solid #000; border-bottom:var(--ln) solid #000; font-weight:bold; padding:2px 3px; text-align:center; background:#F0F0F0; }
.hs td { border-left:var(--ln) solid #000; padding:2px 5px; } .hs th:first-child, .hs td:first-child { border-left:0; }
.hs tr.ht td { border-top:var(--ln) solid #000; font-weight:bold; }
.tw { border-top:var(--ln) solid #000; padding:3px 6px 4px; }
.bt { border-top:var(--ln) solid #000; }
.bt > tbody > tr > td { border-left:var(--ln) solid #000; vertical-align:top; padding:4px 6px; }
.bt > tbody > tr > td:first-child { border-left:0; }
.bt tr.sgr td { border-top:var(--ln) solid #000; height:22mm; padding:5px 8px 5px; }
.bt td.sig > div { min-height:20mm; height:100%; display:flex; flex-direction:column; justify-content:space-between; }
.sig .hd { font-weight:bold; font-size:9.4pt; } .sig .sub { font-size:7.4pt; font-style:italic; color:#222; margin-top:1px; }
.sig .ln { font-size:8.2pt; font-weight:bold; }
.sig .ln[data-esig-wrap] { border-top:0; display:block; text-align:center; } /* e-signed: signature, label, name, date */
.sig.cust .ln { display:flex; justify-content:space-between; gap:8px; } .sig.co2 > div { text-align:right; } .sig.co2 .ln { text-align:right; }
.sig.cust .ln span:last-child { min-width:28mm; text-align:left; }
.bk { table-layout:auto; } .bk td { padding:0 4px 0 0; vertical-align:top; } .bk td:first-child { width:96px; white-space:nowrap; }
.dc u { text-decoration:underline; }
.foot { text-align:center; padding:4px 0; font-size:8.6pt; border-top:var(--ln) solid #000; }
.pby { display:flex; justify-content:space-between; gap:10px; font-size:7.8pt; font-weight:bold; color:#000; margin-top:4px; letter-spacing:.1px; }
@media print { @page { margin:8mm; size:A4 portrait; } tr { break-inside:avoid; } }
</style></head><body>
<div class="doc"><div class="frame">
<div class="top">
  <div class="l"><div class="ttl">TAX INVOICE<span class="cp">(ORIGINAL FOR RECIPIENT)</span></div>
    ${b.irnNo || b.acknNo ? `<table class="irn"><tr><td>IRN</td><td>: <b>${esc(b.irnNo || '')}</b></td></tr><tr><td>Ack No.</td><td>: <b>${esc(b.acknNo || '')}</b></td></tr><tr><td>Ack Date</td><td>: <b>${d(b.acknDate)}</b></td></tr></table>` : ''}</div>
  ${b.einvoiceQr ? `<div class="q">e-Invoice<img src="${b.einvoiceQr}" alt=""></div>` : ''}
</div>
<table class="box"><colgroup><col style="width:50%"><col></colgroup><tbody><tr>
  <td>
    <div class="pt co">${logo ? `<div class="lg"><img src="${logo}" alt=""></div>` : ''}<div class="tx"><div class="pn">${esc(String(co.companyName || co.name || '').toUpperCase())}</div>
      <div>${esc(lines([co.address, co.city, co.pincode].filter(Boolean).join(', ')).join(', '))}</div>
      ${co.gstin ? `<div>GSTIN/UIN: ${esc(co.gstin)}</div>` : ''}${co.state ? `<div>${stLine(co.state, co.gstin)}</div>` : ''}
      ${co.phone || co.email ? `<div>${[co.phone && `Ph : ${esc(co.phone)}`, co.email && `E-Mail : ${esc(co.email)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div>` : ''}</div></div>
    ${party('Consignee (Ship to)', shipName, shipAddr, shipGstin, shipState)}
    ${party('Buyer (Bill to)', b.billToName || b.partyName, billAddr, b.partyGstin, b.partyState)}
  </td>
  <td><table class="rt"><tbody>
    ${(() => {
      /* only the details that have a value, two to a row (a detail and its date stay side by side) */
      const pairs = [[['Invoice No.', `<span class="big">${esc(b.billNo || b.billId)}</span>`], ['Dated', `<span class="big">${d(b.billDate)}</span>`]],
        [['e-Way Bill No.', esc(ewb.no || '')], ['e-Way Bill Date', ewb.date ? d(ewb.date) : '']],
        [['Delivery Note (DC No.)', esc(dcNos)], ['Delivery Note Date', dcDate]],
        [['Buyer’s Order No.', esc(o.customerPO || '')], ['Dated', o.poDate ? d(o.poDate) : '']],
        [['Other References (Our Order)', esc(b.orderNo || '')], ['Mode/Terms of Payment', esc(o.paymentTerms || '')]],
        [['Dispatched through', esc(through)], ['Destination', esc(String(own ? b.shipToCity || '' : b.shipToCity || b.billToCity || '').toUpperCase())]],
        [['Bill of Lading/LR-RR No.', esc(b.lrNo || '')], ['Motor Vehicle No.', esc(ewb.vehicle || '')]]];
      // an empty detail is left out; a date goes with its number (no DC no. → no DC date)
      const isDate = k => /^Dated$|Date$/.test(k);
      const kept = pairs.flatMap(([a, c], i) => (i === 0 ? [a, c] : [a[1] ? a : null, c[1] && (a[1] || !isDate(c[0])) ? c : null].filter(Boolean)));
      const rows = [];
      for (let i = 0; i < kept.length; i += 2) rows.push(`<tr>${cell(kept[i][0], kept[i][1])}${kept[i + 1] ? cell(kept[i + 1][0], kept[i + 1][1]) : '<td></td>'}</tr>`);
      const tod = [ct.delivery, ct.freight && `Freight: ${ct.freight}`].filter(Boolean).map(esc).join('<br>');
      return rows.join('') + (tod ? `<tr><td colspan="2"><div class="k">Terms of Delivery</div><div class="v">${tod}</div></td></tr>` : '');
    })()}
  </tbody></table></td>
</tr></tbody></table>
<table class="it-t"><colgroup><col style="width:26px"><col><col style="width:72px"><col style="width:68px"><col style="width:72px"><col style="width:36px"><col style="width:34px"><col style="width:92px"></colgroup>
  <thead><tr><th>Sr.</th><th>Description of Goods and Services</th><th>HSN/SAC</th><th>Quantity</th><th>Rate</th><th>per</th><th>Disc. %</th><th>Amount</th></tr></thead>
  <tbody>
    ${goodRows}
    <tr class="fill" id="fillrow"><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
    <tr class="st"><td></td><td class="r"><i>Total Taxable Value</i></td><td></td><td></td><td></td><td></td><td></td><td class="r">${amt(goodsTaxable)}</td></tr>
    ${chargeRows}${taxRows}
    <tr class="tot"><td></td><td class="r">Total</td><td></td><td class="r">${QTY.format(goods.reduce((t, li) => t + n(li.qty), 0))}</td><td></td><td></td><td></td><td class="r gt">₹ ${amt(payable)}</td></tr>
  </tbody></table>
<div class="wd"><div>Amount Chargeable (in words)<b>INR ${esc(String(inWords(payable)).replace(/^(INR|Rupees)\s*/i, ''))}</b></div><i>E. &amp; O.E</i></div>
${hsnTable}
<table class="bt"><colgroup><col style="width:50%"><col></colgroup><tbody>
<tr>
  <td class="dc">${co.pan ? `<div>Company’s PAN : <b>${esc(co.pan)}</b></div>` : ''}<div style="margin-top:${co.pan ? 4 : 0}px"><u>Declaration</u></div>
    <div>We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.</div></td>
  <td>${co.bankName || co.bankAccount ? `<div style="display:flex;gap:6px;align-items:flex-start"><div style="flex:1"><div>Company’s Bank Details</div><table class="bk"><tr><td>Bank Name</td><td>: <b>${esc(co.bankName || '')}</b></td></tr><tr><td>A/c No.</td><td>: <b>${esc(co.bankAccount || '')}</b></td></tr><tr><td>Branch &amp; IFS Code</td><td>: <b>${esc([co.bankBranch, co.bankIfsc].filter(Boolean).join(' & '))}</b></td></tr></table></div>${qrHtml(qr)}</div>` : ''}</td>
</tr>
<tr class="sgr">
  <td class="sig cust"><div><div><div class="hd">For, ${esc([b.billToName, b.partyName, shipName].find(x => /[A-Za-z]/.test(String(x || ''))) || '')}</div></div>
    <div class="ln"><span>Receiver’s Name &amp; Signature</span><span>Date :</span></div></div></td>
  <td class="sig co2"><div><div class="hd">for ${esc(String(co.companyName || co.name || '').toUpperCase())}</div><div class="ln">Authorised Signatory</div></div></td>
</tr>
</tbody></table>
<div class="foot">${jurLine(co) ? `<b>${esc(jurLine(co))}</b> &nbsp;|&nbsp; ` : ''}This is a Computer Generated Invoice</div>
</div></div>
<div class="pby"><span>${brandLine(user)}</span><span>Printed: ${esc(now())}</span></div>
</body></html>`;
  // e-mail and e-signatures (goods: the products, from above)
  const poRef = [o.customerPO, o.poDate && `dt. ${d(o.poDate)}`].filter(Boolean).join(' ');
  const meta = {
    sign: bill.billId ? { type: 'salesBill', id: bill.billId, perm: 'salesBill' } : null,
    reprint: () => printSalesBill({ b: bill, order, company, user, addons: showAo }),
    toggles: [{ label: 'HSN summary', on: hsnOn(), set: v => { try { localStorage.setItem(HSN_KEY, v ? '1' : '0'); } catch { /* storage blocked */ } } }, ...chequeToggle(co)],
    to: o.billToEmail || o.email || undefined,
    mail: {
      subject: `Tax Invoice ${b.billNo || b.billId}${o.customerPO ? ` against your PO ${poRef}` : ''} – ${prodText(goods.map(li => li.description))}`,
      message: `Dear ${o.billToContact || o.contactPerson || 'Sir / Madam'},\n\nPlease find attached our Tax Invoice ${b.billNo || b.billId}${b.billDate ? ` dated ${d(b.billDate)}` : ''}${o.customerPO ? ` against your purchase order ${poRef}` : ''}.\n\nKindly arrange the payment of ₹ ${amt(payable)} as per the agreed terms and share the payment details with us.`,
      summary: [['Invoice', `${b.billNo || b.billId}${b.billDate ? `  ·  ${d(b.billDate)}` : ''}`], ['Your PO', poRef], ['Our sales order', o.orderNo || ''],
        ['Products', goods.map(li => `${li.description} — ${n(li.qty)} ${li.unit || ''}`.trim()).join('\n')], ['Invoice amount', `₹ ${amt(payable)}`], ['E-way bill', b.ewayBillNo || ''], ['Payment terms', o.paymentTerms || '']],
    },
  };
  return printHtml(await withChequePage(withEwayPage(html, ewayPage ? ewayOfBill(b, co) : null), co), `sb-bill-frame${collect ? '-c' : ''}`, collect, meta);
}
