/* Sales bill print in our own format (Tax Invoice), A4 portrait, from a hidden frame on the same page.
 * Thin black lines, no black fills. Reads only the saved bill (+ its order for PO / payment terms). */
import axios from 'axios';
import { brandLine } from '../../utils/printBranding';
import { inWords } from './BetaProforma';
import { fillPage } from './BetaDCPrint';
import { previewFrame, prodText, partyMeta, jurLine } from './printKit';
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

async function logoOf(co) {
  if (!co?.logoFileName) return '';
  try {
    const b = (await axios.get(`/api/companies/logo/${encodeURIComponent(co.logoFileName)}`, { params: { companyId: co.companyId }, responseType: 'blob' })).data;
    return await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(b); });
  } catch { return ''; }
}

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
export async function billFull(bill, co = {}) {
  const b = { ...bill };
  const hasPdf = (bill.attachments || []).some(a => /\.pdf$/i.test(a.fileName || ''));
  if (hasPdf && (!b.einvoiceQr || (b.ewayBillNo && !b.ewayQr) || !b.ewayFromName)) {
    try {
      const e = (await axios.get(`/api/bills/${bill.billId}/pdf-details`, { params: { companyId: co.companyId, type: 'sales' } })).data || {};
      Object.keys(e).forEach(k => { if ((b[k] == null || b[k] === '') && e[k] && typeof e[k] === 'string') b[k] = e[k]; });
    } catch { /* print without them */ }
  }
  return b;
}

/* ewayPage: the e-way bill (when the bill has one) as a separate page after the invoice — false when it is printed elsewhere */
export async function printSalesBill({ b: bill, order, company, user, collect, ewayPage = true, addons: aoGiven }) {
  const co = company || {}, o = order || {};
  const showAo = await askAddons((bill.addons || []).filter(a => n(a.qty) > 0).length, 'tax invoice', { given: aoGiven, collect });
  if (showAo === null) return undefined;   // cancelled
  const b = await billFull(bill, co);
  const logo = await logoOf(co);
  /* e-way bill no. on the invoice: the bill's own, else the e-way bill(s) of the DC(s) made against this bill */
  let ewb = { no: b.ewayBillNo || '', date: b.ewayGenDate || '', vehicle: b.vehicleNo || '' };
  if (!ewb.no && b.billId) {
    try {
      const r = await axios.get('/api/delivery-challans', { params: { companyId: co.companyId || b.companyId } });
      const ds = (Array.isArray(r.data) ? r.data : []).filter(x => x && String(x.linkedBillId || '') === String(b.billId) && x.ewayBillNo && x.status !== 'deleted');
      if (ds.length) ewb = { no: ds.map(x => x.ewayBillNo).join(', '), date: ds.length === 1 ? ds[0].ewayGenDate || '' : '', vehicle: ewb.vehicle || [...new Set(ds.map(x => x.vehicleNo).filter(Boolean))].join(', ') };
    } catch { /* printed without it */ }
  }
  const intra = b.gstType === 'intrastate' || (!b.gstType && n(b.totalCGST) > 0);
  const items = b.items || [];
  const coAddr = tidy([co.address, co.city, [co.state, co.pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));
  const billAddr = tidy([b.billToAddress, b.billToCity, [b.billToState, b.billToPincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));
  // a bill whose bill-to / ship-to was set on the bill form (addrSet) prints those; older bills: the e-way "To" first
  const own = !!b.addrSet;
  const shipJoined = [b.shipToAddress, b.shipToCity, [b.shipToState, b.shipToPincode].filter(Boolean).join(' - ')].filter(Boolean).join(', ');
  const shipName = own ? (b.shipToName || b.partyName) : (b.ewayToName || b.shipToName || b.partyName);
  const shipAddr = tidy(own ? shipJoined : (b.ewayShipTo || shipJoined));
  const shipGstin = own ? (b.shipToGstin || '') : (b.ewayToGstin || b.shipToGstin || '');
  const shipState = own ? (b.shipToState || '') : (b.ewayToState || b.shipToState || '');
  const qtyTot = items.filter(li => li.unit !== 'LOT' || li.itemIdx != null).reduce((s, li) => s + n(li.qty), 0);
  const roundOff = Math.round(n(b.grandTotal)) - n(b.grandTotal);
  const payable = n(b.grandTotal) + roundOff;
  const kv = (k, v) => (v ? `<tr><td>${k}</td><td>:</td><td><b>${v}</b></td></tr>` : '');
  const taxCols = intra ? '<th>CGST</th><th>SGST</th>' : '<th>IGST</th>';
  const cols = intra ? 11 : 10;

  const mainHsn = String((items.find(li => !(li.unit === 'LOT' && li.itemIdx == null) && String(li.hsnCode || '').trim()) || {}).hsnCode || '').trim();
  // add-on items right under the product they go with (older bills: the link is read from the order); the rest after all lines
  const ads = (showAo ? b.addons || [] : []).filter(a => n(a.qty) > 0).map(a => {
    let fi = a.forItemIdx != null && a.forItemIdx !== '' ? Number(a.forItemIdx) : -1;
    if (a.forItemIdx == null && a.addonIdx != null && (o.addons || [])[Number(a.addonIdx)]) fi = addonOwner(o.addons[Number(a.addonIdx)], o.items || []);
    return { a, fi: fi >= 0 && items.some(li => li.itemIdx != null && Number(li.itemIdx) === fi) ? fi : -1 };
  });
  const aoRow = (a, no, sub) => `<tr class="it${sub ? ' sub' : ''}">
      <td class="c">${no}</td>
      <td>${sub ? '↳ ' : ''}<b>${esc(a.description)}</b> <span class="mut">(add-on${sub ? '' : ' with the order'} — price included)</span>${a.remarks ? `<div class="mut">${esc(a.remarks)}</div>` : ''}</td>
      <td class="c"></td><td class="r">${QTY.format(n(a.qty))}</td><td class="c">${esc(a.unit || '')}</td>
      <td class="r">—</td><td class="r">—</td><td class="c"></td>${intra ? '<td class="r"></td><td class="r"></td>' : '<td class="r"></td>'}<td class="r">—</td></tr>`;
  let sl = 0;
  const rows = items.map((li, i) => {
    const g = n(li.gstAmt ?? (n(li.cgst) + n(li.sgst) + n(li.igst)));
    const charge = li.unit === 'LOT' && li.itemIdx == null;
    sl += 1;
    const nx = items[i + 1], lastOfLine = li.itemIdx != null && !(nx && nx.itemIdx != null && Number(nx.itemIdx) === Number(li.itemIdx));
    const mine = lastOfLine ? ads.filter(x => x.fi === Number(li.itemIdx)) : [];
    const no = sl;
    return `<tr class="it">
      <td class="c">${no}</td>
      <td><b>${esc(li.description)}</b>${li.chargePct ? ` <span class="mut">(${QTY.format(li.chargePct)}% of taxable)</span>` : ''}</td>
      <td class="c">${esc(String(li.hsnCode || '').trim() || (charge ? mainHsn : ''))}</td>
      <td class="r">${charge ? '' : QTY.format(n(li.qty))}</td><td class="c">${charge ? '' : esc(li.unit || '')}</td>
      <td class="r">${charge ? '' : amt(li.rate)}</td><td class="r">${amt(li.taxable)}</td><td class="c">${QTY.format(n(li.gstPct))}%</td>
      ${intra ? `<td class="r">${amt(li.cgst ?? g / 2)}</td><td class="r">${amt(li.sgst ?? g / 2)}</td>` : `<td class="r">${amt(li.igst ?? g)}</td>`}
      <td class="r">${amt(n(li.taxable) + g)}</td></tr>${mine.map((x, j) => aoRow(x.a, `${no}.${j + 1}`, true)).join('')}`;
  }).join('') + ads.filter(x => x.fi < 0).map(x => { sl += 1; return aoRow(x.a, sl, false); }).join('');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">${partyMeta(b.billToName || b.partyName)}<title>Tax Invoice ${esc(b.billNo || b.billId)}</title>
<style>
* { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
body { font-family:Arial, Helvetica, sans-serif; font-size:8.6pt; color:#000; background:#fff; line-height:1.35; }
table { width:100%; border-collapse:collapse; font-size:inherit; }
.doc { padding:0 1px 1px; }   /* keeps the outer border lines (half outside the table) inside the page */
.doc > table { margin-top:-1px; } .doc > table:first-child { margin-top:0; }
.doc > table > tbody > tr > td, .doc > table > thead > tr > th { border:1px solid #000; padding:4px 6px; vertical-align:top; }
.c { text-align:center; } .r { text-align:right; white-space:nowrap; }
.lbl { font-size:7.2pt; color:#333; text-transform:uppercase; letter-spacing:.4px; margin-bottom:2px; }
.pn { font-size:10pt; font-weight:bold; margin-bottom:1px; }
.mut { color:#333; font-size:7.8pt; }
.kv td { border:0 !important; padding:1px 4px 1px 0 !important; vertical-align:top; }
.kv td:first-child { width:96px; color:#333; white-space:nowrap; } .kv td:nth-child(2) { width:8px; }
.co { display:flex; gap:10px; align-items:center; }
.co img { width:56px; height:56px; object-fit:contain; flex-shrink:0; }
.co .nm { font-size:13pt; font-weight:bold; }
.ttl { text-align:center; font-size:13pt; font-weight:bold; letter-spacing:3px; padding:2px 0; }
.irn { margin-top:3px; } .irn b { font-family:Consolas, monospace; font-size:7.8pt; word-break:break-all; }
.qr { text-align:center; vertical-align:middle !important; font-size:7pt; }
.qr img { width:27mm; height:27mm; image-rendering:pixelated; display:block; margin:0 auto 2px; }
.sec { font-weight:bold; font-size:8.4pt; background:#F5F5F5; padding:3px 6px !important; }
.kv.ew td:first-child { width:84px; }
.hd th { background:#F5F5F5; font-weight:bold; font-size:7.8pt; text-align:center; padding:4px 3px !important; }
tr.it td { border-top:0 !important; border-bottom:0 !important; }
tr.sub td:nth-child(2) { padding-left:18px; }
tr.fill td { height:10mm; border-top:0 !important; }
tr.tot td { font-weight:bold; background:#F2F2F2; }
.sum td { border:0 !important; padding:2px 0 !important; } .sum td:last-child { text-align:right; white-space:nowrap; }
.sum tr.gt td { font-weight:bold; font-size:10pt; border-top:1px solid #000 !important; padding-top:4px !important; }
.sig { height:22mm; text-align:right; vertical-align:top !important; }
.sig.cust { text-align:left; } .sig.cust span { font-size:7.6pt; color:#333; }
.foot { display:flex; flex-direction:column; align-items:center; gap:1px; padding:4px 0 0; font-size:8pt; }
.foot span { font-size:7.6pt; color:#333; }
.pby { display:flex; justify-content:space-between; font-size:7pt; color:#555; margin-top:3px; }
@media print { @page { margin:8mm; size:A4 portrait; } tr { break-inside:avoid; } }
</style></head><body>
<div class="doc">
<table>
  <colgroup><col>${b.einvoiceQr ? '<col style="width:33mm">' : ''}</colgroup>
  <tbody><tr>
    <td style="vertical-align:middle"><div class="ttl">TAX INVOICE</div>
      ${b.irnNo || b.acknNo ? `<table class="kv irn">
        ${kv('IRN', esc(b.irnNo || ''))}${kv('Ack No.', esc(b.acknNo || ''))}${kv('Ack Date', d(b.acknDate))}
      </table>` : ''}</td>
    ${b.einvoiceQr ? `<td class="qr"><img src="${b.einvoiceQr}" alt=""><div>e-Invoice QR</div></td>` : ''}
  </tr></tbody>
</table>
<table>
  <colgroup><col style="width:52%"><col></colgroup>
  <tbody><tr>
    <td><div class="co">${logo ? `<img src="${logo}" alt="">` : ''}<div>
      <div class="nm">${esc(co.companyName || co.name || '')}</div>
      ${coAddr ? `<div>${esc(coAddr)}</div>` : ''}
      <div>${[co.gstin && `GSTIN: <b>${esc(co.gstin)}</b>`, co.state && `State: ${esc(co.state)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div>
      <div>${[co.phone && `Ph: ${esc(co.phone)}`, co.email && `Email: ${esc(co.email)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div>
    </div></div></td>
    <td><table class="kv">
      ${kv('Invoice No.', esc(b.billNo || b.billId))}
      ${kv('Invoice Date', d(b.billDate))}
      ${kv('Sales Order', esc(b.orderNo || ''))}
      ${kv("Buyer's Order No.", esc(o.customerPO || '') + (o.poDate ? ` <span class="mut">dt. ${d(o.poDate)}</span>` : ''))}
      ${kv('Payment Terms', esc(o.paymentTerms || ''))}
      ${kv('E-Way Bill No.', ewb.no ? `<b>${esc(ewb.no)}</b>${ewb.date ? ` <span class="mut">dt. ${esc(ewb.date)}</span>` : ''}` : '')}
      ${ewb.vehicle ? kv('Vehicle No.', esc(ewb.vehicle)) : ''}
    </table></td>
  </tr></tbody>
</table>
<table>
  <colgroup><col style="width:50%"><col></colgroup>
  <tbody><tr>
    <td><div class="lbl">Buyer (Bill to)</div>
      <div class="pn">${esc(b.billToName || b.partyName || '')}</div>
      ${billAddr ? `<div>${esc(billAddr)}</div>` : ''}
      <div>${[b.partyGstin && `GSTIN: <b>${esc(b.partyGstin)}</b>`, b.partyState && `State: ${esc(b.partyState)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div></td>
    <td><div class="lbl">Consignee (Ship to)</div>
      <div class="pn">${esc(shipName || '')}</div>
      ${shipAddr ? `<div>${esc(shipAddr)}</div>` : ''}
      ${b.siteName && !String(shipAddr || '').includes(b.siteName) ? `<div>Site: <b>${esc(b.siteName)}</b></div>` : ''}
      ${(own || b.siteId) && (b.shipToContact || b.shipToMobile) ? `<div>Contact: ${esc([b.shipToContact, b.shipToMobile].filter(Boolean).join(', '))}</div>` : ''}
      ${(shipGstin || shipState) ? `<div>${[shipGstin && `GSTIN: <b>${esc(shipGstin)}</b>`, shipState && `State: ${esc(shipState)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div>` : ''}</td>
  </tr>
  ${b.dispatchFrom ? `<tr><td colspan="2"><span class="lbl">Dispatch From:</span> ${esc(tidy(b.dispatchFrom))}</td></tr>` : ''}
  </tbody>
</table>
<table>
  <colgroup><col style="width:24px"><col><col style="width:58px"><col style="width:44px"><col style="width:34px"><col style="width:72px"><col style="width:78px"><col style="width:36px">${intra ? '<col style="width:64px"><col style="width:64px">' : '<col style="width:70px">'}<col style="width:82px"></colgroup>
  <thead><tr class="hd"><th>Sl</th><th>Description of Goods / Services</th><th>HSN/SAC</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Taxable</th><th>GST</th>${taxCols}<th>Amount (₹)</th></tr></thead>
  <tbody>
    ${rows}
    <tr class="fill" id="fillrow">${'<td></td>'.repeat(cols)}</tr>
    <tr class="tot"><td></td><td class="r">Total</td><td></td><td class="r">${QTY.format(qtyTot)}</td><td></td><td></td><td class="r">${amt(b.subTotal)}</td><td></td>
      ${intra ? `<td class="r">${amt(b.totalCGST)}</td><td class="r">${amt(b.totalSGST)}</td>` : `<td class="r">${amt(b.totalIGST)}</td>`}<td class="r">${amt(b.grandTotal)}</td></tr>
  </tbody>
</table>
<table>
  <colgroup><col style="width:60%"><col></colgroup>
  <tbody><tr>
    <td><div class="lbl">Amount chargeable (in words)</div><b>${esc(inWords(payable))}</b></td>
    <td><table class="sum">
      <tr><td>Taxable value</td><td>${amt(b.subTotal)}</td></tr>
      ${intra ? `<tr><td>CGST</td><td>${amt(b.totalCGST)}</td></tr><tr><td>SGST</td><td>${amt(b.totalSGST)}</td></tr>` : `<tr><td>IGST</td><td>${amt(b.totalIGST)}</td></tr>`}
      ${Math.abs(roundOff) >= 0.005 ? `<tr><td>Round off</td><td>${roundOff > 0 ? '+' : '−'} ${amt(Math.abs(roundOff))}</td></tr>` : ''}
      <tr class="gt"><td>Invoice Total</td><td>₹ ${amt(payable)}</td></tr>
    </table></td>
  </tr></tbody>
</table>
<table>
  <colgroup><col style="width:46%"><col style="width:27%"><col></colgroup>
  <tbody><tr>
    <td>${co.bankName || co.bankAccount ? `<div class="lbl">Company's bank details</div>
      <table class="kv">${kv('Bank', esc(co.bankName || ''))}${kv('A/c No.', esc(co.bankAccount || ''))}${kv('Branch &amp; IFSC', esc([co.bankBranch, co.bankIfsc].filter(Boolean).join(' & ')))}</table>` : ''}
      ${co.pan ? `<div style="margin-top:3px">Company's PAN: <b>${esc(co.pan)}</b></div>` : ''}
      <div class="lbl" style="margin-top:5px">Declaration</div>
      <div class="mut">We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.</div></td>
    <td class="sig cust"><div style="min-height:22mm; display:flex; flex-direction:column; justify-content:space-between;"><b>Customer's Seal &amp; Signature</b><span></span></div></td>
    <td class="sig"><div style="min-height:22mm; display:flex; flex-direction:column; justify-content:space-between;"><b>for ${esc(co.companyName || co.name || '')}</b><span>Authorised Signatory</span></div></td>
  </tr></tbody>
</table>
<div class="foot">${jurLine(co) ? `<b>${esc(jurLine(co))}</b>` : ''}<span>This is a Computer Generated Invoice</span></div>
</div>
<div class="pby"><span>${brandLine(user)}</span><span>Printed: ${esc(now())}</span></div>
</body></html>`;
  // e-mail and e-signatures
  const goods = items.filter(li => !(li.unit === 'LOT' && li.itemIdx == null));
  const poRef = [o.customerPO, o.poDate && `dt. ${d(o.poDate)}`].filter(Boolean).join(' ');
  const meta = {
    sign: bill.billId ? { type: 'salesBill', id: bill.billId, perm: 'salesBill' } : null,
    reprint: () => printSalesBill({ b: bill, order, company, user, addons: showAo }),
    to: o.billToEmail || o.email || undefined,
    mail: {
      subject: `Tax Invoice ${b.billNo || b.billId}${o.customerPO ? ` against your PO ${poRef}` : ''} – ${prodText(goods.map(li => li.description))}`,
      message: `Dear ${o.billToContact || o.contactPerson || 'Sir / Madam'},\n\nPlease find attached our Tax Invoice ${b.billNo || b.billId}${b.billDate ? ` dated ${d(b.billDate)}` : ''}${o.customerPO ? ` against your purchase order ${poRef}` : ''}.\n\nKindly arrange the payment of ₹ ${amt(payable)} as per the agreed terms and share the payment details with us.`,
      summary: [['Invoice', `${b.billNo || b.billId}${b.billDate ? `  ·  ${d(b.billDate)}` : ''}`], ['Your PO', poRef], ['Our sales order', o.orderNo || ''],
        ['Products', goods.map(li => `${li.description} — ${n(li.qty)} ${li.unit || ''}`.trim()).join('\n')], ['Invoice amount', `₹ ${amt(payable)}`], ['E-way bill', b.ewayBillNo || ''], ['Payment terms', o.paymentTerms || '']],
    },
  };
  return printHtml(withEwayPage(html, ewayPage ? ewayOfBill(b, co) : null), `sb-bill-frame${collect ? '-c' : ''}`, collect, meta);
}
