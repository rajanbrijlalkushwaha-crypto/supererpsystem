/* Delivery Challan print (our format), A4 portrait, from a hidden frame on the same page.
 * Thin black lines, no black fills. Shows products sent on this DC, the add-on items sent with them,
 * the e-way bill / transport details and the bill it relates to. */
import axios from 'axios';
import { ewayOfDc, withEwayPage } from './BetaEwayPrint';
import { addonOwner, askAddons } from './addonLink';
import { previewFrame, previewPdf, withTeal, prodText, signHtml, finalPdf, partyMeta, jurLine } from './printKit';

const n = v => parseFloat(v) || 0;
const AMT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amt = v => AMT.format(Number(v) || 0);
const QTY = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const d = v => { const x = v ? new Date(v) : null; return x && !isNaN(x) ? `${String(x.getDate()).padStart(2, '0')}-${MON[x.getMonth()]}-${x.getFullYear()}` : (v ? esc(v) : ''); };
const tidy = t => String(t || '').replace(/\r?\n/g, ', ').replace(/\s+,/g, ',').replace(/,(\s*,)+/g, ',').replace(/\s{2,}/g, ' ').replace(/,\s*$/, '').trim();
const now = () => new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export async function logoOf(co) {
  if (!co?.logoFileName) return '';
  try {
    const b = (await axios.get(`/api/companies/logo/${encodeURIComponent(co.logoFileName)}`, { params: { companyId: co.companyId }, responseType: 'blob' })).data;
    return await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(b); });
  } catch { return ''; }
}
export function printHtml(html, id, collect, meta) {
  document.getElementById(id)?.remove();
  const fr = document.createElement('iframe');
  fr.id = id; fr.setAttribute('aria-hidden', 'true');
  // laid out at the printable A4 width (210 − 2×8 mm) so the measured heights match the printed page
  fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:194mm;height:281mm;border:0;visibility:hidden';
  document.body.appendChild(fr);
  const w = fr.contentWindow;
  w.document.open(); w.document.write(html); w.document.close();
  // collect: give back the laid-out page (for one PDF with other documents) instead of printing it
  return new Promise(res => setTimeout(() => {
    fillPage(w.document);
    if (collect) { const page = '<!DOCTYPE html>' + w.document.documentElement.outerHTML; fr.remove(); res({ page, meta: meta || {} }); return; }   // for one PDF with other documents
    previewFrame(fr, undefined, meta); res();
  }, 400));
}

/* print several documents (each a laid-out page from collect: true) as ONE PDF — made on the server */
export async function printMerged(pages, pdfs = []) {   // pdfs: ready PDFs (base64) added after the pages — e.g. the portal e-way bill
  // pages: laid-out pages from collect: true — { page, meta } (each document keeps its own signatures)
  const docs = pages.map(p => (typeof p === 'string' ? { page: p, meta: {} } : p));
  const signs = docs.map(x => x.meta?.sign && { ...x.meta.sign, label: ((String(x.page).match(/<title>([^<]*)<\/title>/) || [])[1] || '').replace(/&amp;/g, '&') }).filter(Boolean);
  const build = async (o = {}) => {   // o.noSign: the same PDF without any signature
    const htmls = await Promise.all(docs.map(x => signHtml(withTeal(x.page), o.noSign ? null : x.meta?.sign)));
    const r = await axios.post('/api/print-merge', { htmls, ...(pdfs.length ? { pdfs } : {}), sign: o.noSign ? null : signs[0] || null }, { responseType: 'blob' });
    return o.noSign || r.headers['x-signed'] ? r.data : finalPdf(r.data, signs[0]);
  };
  const title = [...docs.map(x => ((String(x.page).match(/<title>([^<]*)<\/title>/) || [])[1] || '').replace(/&amp;/g, '&')), ...(pdfs.length ? ['Portal E-Way Bill'] : [])].filter(Boolean).join(' + ') || 'Documents';
  previewPdf(await build(), title, undefined, { html: docs.map(x => x.page).join(''), mail: docs[0]?.meta?.mail, sign: signs[0], signs, rebuild: build });
}
/* grow the blank row under the goods so a one-page challan reaches the bottom of the A4 page */
/* the delivery challans of a sales bill: made against it, or made first and tied to it later */
export const dcsOfBill = (bill, dcs) => (dcs || []).filter(d => d && d.status !== 'deleted' && bill
  && (String(d.linkedBillId || '') === String(bill.billId) || String(d.linkedInvoiceId || '') === String(bill.billId)));
/* the sales bill of a delivery challan (if any) */
export const billOfDc = (dc, bills) => {
  const id = String((dc && (dc.linkedBillId || dc.linkedInvoiceId)) || '');
  return id ? (bills || []).find(b => b && String(b.billId) === id) || null : null;
};

export function fillPage(doc) {
  const fill = doc.getElementById('fillrow'), body = doc.querySelector('.doc'), foot = doc.querySelector('.pby');
  if (!fill || !body) return;
  const probe = doc.createElement('div'); probe.style.cssText = 'position:absolute;visibility:hidden;height:281mm;width:1px';
  doc.body.appendChild(probe);
  const page = probe.getBoundingClientRect().height; probe.remove();
  const used = body.getBoundingClientRect().height + (foot ? foot.getBoundingClientRect().height + 4 : 0);
  const spare = Math.floor(page - used - 14);
  if (spare <= 0 || used >= page) return;
  const h = fill.getBoundingClientRect().height + spare;   // measured once — growing one cell grows the whole row
  fill.querySelectorAll('td').forEach(td => { td.style.height = h + 'px'; });
}

/* grow the #fillrow blank row so the WHOLE page (document + footer lines) reaches the bottom of the A4 page.
   pageMm = paper height minus the @page top + bottom margins. Laid out in a frame as wide as the printable area. */
export function fillBody(doc, pageMm = 281) {
  try {
    const fill = doc.getElementById('fillrow'); if (!fill) return;
    const probe = doc.createElement('div'); probe.style.cssText = `position:absolute;visibility:hidden;height:${pageMm}mm;width:1px`;
    doc.body.appendChild(probe); const page = probe.getBoundingClientRect().height; probe.remove();
    const kids = [...doc.body.children].filter(el => !['STYLE', 'SCRIPT'].includes(el.tagName));
    if (!kids.length) return;
    const last = kids[kids.length - 1];
    const used = last.getBoundingClientRect().bottom + (parseFloat(doc.defaultView.getComputedStyle(last).marginBottom) || 0) - kids[0].getBoundingClientRect().top;
    const spare = Math.floor(page - used - 14);
    if (spare <= 0) return;
    const h = fill.getBoundingClientRect().height + spare;
    fill.querySelectorAll('td').forEach(td => { td.style.height = `${h}px`; });
  } catch { /* print as is */ }
}

/* one A4 page when it nearly fits: shrink the whole document (up to 25%) if it is a little taller than the page;
   a much longer document is left as it is and runs on to more pages instead of becoming unreadably small */
export function fitPage(doc, pageMm = 281) {
  try {
    const probe = doc.createElement('div'); probe.style.cssText = `position:absolute;visibility:hidden;height:${pageMm}mm;width:1px`;
    doc.body.appendChild(probe);
    const page = probe.getBoundingClientRect().height; probe.remove();
    const h = doc.body.scrollHeight;
    if (page > 0 && h > page && page / h >= 0.75) doc.body.style.zoom = String(Math.floor((page - 4) / h * 1000) / 1000);
  } catch { /* print as is */ }
}

/* withValue (chosen at print time): true → rate, taxable, GST and amount; false → quantities only */
/* ewayBlock: true → the e-way bill (when there is one) is printed as a separate page after the DC;
   false → no e-way page (e.g. printed with the portal's e-way bill, or the bill + DC PDF already has it) */
export async function printDC({ dc, company, user, withValue: wv, collect, ewayBlock = true, ewayFrom = null, addons: aoGiven }) {
  const co = company || {};
  const showAo = await askAddons((dc.addons || []).filter(a => n(a.qty) > 0).length, 'delivery challan', { given: aoGiven, collect });
  if (showAo === null) return undefined;   // cancelled
  const logo = await logoOf(co);
  const items = (dc.items || []).filter(it => n(it.qty) > 0);
  let addons = showAo ? (dc.addons || []).filter(a => n(a.qty) > 0) : [];
  // an older DC does not keep which product an add-on goes with — take it from the order
  if (addons.some(a => a.forItemIdx == null) && dc.linkedSalesOrderId && co.companyId) {
    try {
      const o = (await axios.get(`/api/sales-orders/${dc.linkedSalesOrderId}`, { params: { companyId: co.companyId } })).data || {};
      addons = addons.map(a => {
        if (a.forItemIdx != null) return a;
        const oa = a.addonIdx != null ? (o.addons || [])[Number(a.addonIdx)] : (o.addons || []).find(x => x && String(x.description || '').toLowerCase().trim() === String(a.description || '').toLowerCase().trim());
        const fi = oa ? addonOwner(oa, o.items || []) : -1;
        return fi >= 0 ? { ...a, forItemIdx: fi } : a;
      });
    } catch { /* printed with the add-ons after the products */ }
  }
  /* rows in print order: each product line, its add-ons right under it (after its last line), then the rest of the add-ons */
  const ownerOf = a => (a.forItemIdx != null && a.forItemIdx !== '' && items.some(it => it.itemIdx != null && Number(it.itemIdx) === Number(a.forItemIdx)) ? Number(a.forItemIdx) : null);
  const seq = [];
  let sl = 0;
  items.forEach((it, k) => {
    sl += 1; seq.push({ it, k, no: sl });
    const nx = items[k + 1];
    if (it.itemIdx == null || (nx && nx.itemIdx != null && Number(nx.itemIdx) === Number(it.itemIdx))) return;
    addons.filter(a => ownerOf(a) === Number(it.itemIdx)).forEach((a, j) => seq.push({ a, no: `${sl}.${j + 1}`, sub: true }));
  });
  addons.filter(a => ownerOf(a) == null).forEach(a => { sl += 1; seq.push({ a, no: sl, sub: false }); });
  // misc items: sent with this DC but not in the order — free of cost, listed last
  const misc = (dc.miscItems || []).filter(m => m && n(m.qty) > 0);
  misc.forEach(m => { sl += 1; seq.push({ m, no: sl }); });
  const miscName = m => `<b>${esc(m.itemName || '')}</b> <span class="ao">(Misc — not in the order · free of cost)</span>${m.reason ? `<div class="ao">${esc(m.reason)}</div>` : ''}`;
  const aoName = x => `${x.sub ? '↳ ' : ''}<b>${esc(x.a.description)}</b> <span class="ao">(Add-on${x.sub ? '' : ' · with the order'})</span>${x.a.remarks ? `<div class="ao">${esc(x.a.remarks)}</div>` : ''}`;
  const coAddr = tidy([co.address, co.city, [co.state, co.pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));
  const billAddr = tidy([dc.billingAddress, dc.billingCity, [dc.billingState, dc.billingPincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));
  const shipAddr = tidy([dc.shippingAddress, dc.shippingCity, [dc.shippingState, dc.shippingPincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));
  const kv = (k, v) => (v ? `<tr><td>${k}</td><td>:</td><td><b>${v}</b></td></tr>` : '');
  const qtyTot = items.reduce((s, it) => s + n(it.qty), 0) + addons.reduce((s, a) => s + n(a.qty), 0) + misc.reduce((s, m) => s + n(m.qty), 0);
  const withValue = wv == null ? dc.withValue !== false : !!wv;
  const coSt = String(co.state || '').trim().toLowerCase(), toSt = String(dc.billingState || '').trim().toLowerCase();
  const intra = dc.gstSplit ? dc.gstSplit === 'intra' : !!(coSt && toSt && coSt === toSt);
  const lines = items.map(it => { const t = n(it.qty) * n(it.rate), g = t * n(it.gst) / 100; return { it, t, g }; });
  const valTot = lines.reduce((s, l) => s + l.t, 0), gstTot = lines.reduce((s, l) => s + l.g, 0);
  // the tax invoice is shown only when it was made before / with this DC
  const billFirst = (dc.dcType === 'against-bill' || dc.dcType === 'with-bill') && dc.invoiceNo;
  const dispatchFrom = tidy(dc.dispatchFrom || [co.address, dc.dispatchPlace || co.city, [dc.dispatchState || co.state, dc.dispatchPincode || co.pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));

  const who = u => (u ? (typeof u === 'string' ? u : u.name || u.username || '') : '');
  const createdBy = who(dc.createdBy) || who(dc.audit && dc.audit[0] && dc.audit[0].by) || '—';
  const printedBy = (user && (user.name || user.username)) || '—';
  const transportLine = [
    dc.transporterName && `Transporter: <b>${esc(dc.transporterName)}</b>`,
    dc.transporterId && `Transporter ID: <b>${esc(dc.transporterId)}</b>`, (dc.transDocNo || dc.transDocDate) && `LR / Doc No.: <b>${esc([dc.transDocNo, dc.transDocDate].filter(Boolean).join(' / '))}</b>`,
    dc.dispatchThrough && `Dispatched By: <b>${esc(dc.dispatchThrough)}</b>`,
  ].filter(Boolean).join(' &nbsp;|&nbsp; ');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">${partyMeta(dc.customerName)}<title>Delivery Challan ${esc(dc.dcNo || dc.dcId)}</title>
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
.kv td:first-child { width:92px; color:#333; white-space:nowrap; } .kv td:nth-child(2) { width:8px; }
.co { display:flex; gap:10px; align-items:center; } .co img { width:56px; height:56px; object-fit:contain; flex-shrink:0; }
.co .nm { font-size:13pt; font-weight:bold; }
.ttl { text-align:center; font-size:13pt; font-weight:bold; letter-spacing:3px; padding:5px !important; }
.sec { font-weight:bold; font-size:8.4pt; background:#F5F5F5; padding:3px 6px !important; }
.sec .cx { color:#000; font-weight:bold; letter-spacing:.5px; }
.ttl small { display:block; margin-top:2px; font-size:7.6pt; font-weight:normal; letter-spacing:1.5px; }
.qr { text-align:center; vertical-align:middle !important; font-size:7pt; }
.qr img { width:26mm; height:26mm; display:block; margin:0 auto 2px; }
.hd th { background:#F5F5F5; font-weight:bold; font-size:7.8pt; text-align:center; padding:4px 3px !important; }
tr.it td { border-top:0 !important; border-bottom:0 !important; }
tr.fill td { height:8mm; border-top:0 !important; }
tr.tot td { font-weight:bold; background:#F2F2F2; }
.notes { min-height:12mm; color:#000; font-weight:bold; font-size:8.4pt; }
.sg { vertical-align:top !important; } .sg b { font-size:9pt; } .sg .sp { height:16mm; }
.sg .sl { font-size:8.4pt; color:#000; font-weight:bold; }
/* signature box: names on top, a fixed signing space, then every label on one line at the bottom.
   The space already fits a digital signature + name + date, so signing does not make the challan taller. */
.sgt td.top { border-bottom:0 !important; padding-bottom:0 !important; }
.sgt td.bot { border-top:0 !important; height:36mm; vertical-align:bottom !important; padding-top:2px !important; }
.sg .tri { display:flex; align-items:flex-end; gap:6px; font-size:8.4pt; color:#000; font-weight:bold; }
.sg .tri span { flex:1 1 0; text-align:center; white-space:nowrap; }
.sg .tri span.auth { flex:1.35 1 0; }
tr:has(.esig-n) .rcv { padding-bottom:calc(11pt + 9pt + 4px); }   /* in line with the signed labels (name and date lines under them) */
.sec.c { text-align:center; }
.foot { text-align:center; padding:4px 0 0; font-size:8.4pt; color:#000; font-weight:bold; }
.pby { display:flex; justify-content:space-between; font-size:7.6pt; color:#000; font-weight:bold; margin-top:3px; }
.inc { font-style:italic; color:#333; } .ao { font-size:7.6pt; color:#444; font-weight:normal; }
tr.sub td:nth-child(2) { padding-left:18px; } tr.sub td { font-size:8.2pt; }
@media print { @page { margin:8mm; size:A4 portrait; } tr { break-inside:avoid; } }
</style></head><body data-sign-room="1">
<div class="doc">
<table><tbody><tr><td class="ttl">DELIVERY CHALLAN</td></tr></tbody></table>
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
      ${kv('DC No.', esc(dc.dcNo || dc.dcId))}${kv('DC Date', d(dc.dcDate))}${kv('Sales Order', esc(dc.orderNo || ''))}
      ${kv("Buyer's Order No.", esc(dc.clientOrderNo || '') + (dc.clientPoDate ? ` <span class="mut">dt. ${d(dc.clientPoDate)}</span>` : ''))}${kv('Vehicle No.', esc(dc.vehicleNo || ''))}
      ${billFirst ? kv('Tax Invoice No.', esc(dc.invoiceNo)) + kv('Invoice Date', d(dc.invoiceDate)) : ''}

    </table></td>
  </tr>
  </tbody>
</table>
<table>
  <colgroup><col style="width:50%"><col></colgroup>
  <tbody><tr>
    <td><div class="lbl">Buyer (Bill to)</div><div class="pn">${esc(dc.customerName || '')}</div>${billAddr ? `<div>${esc(billAddr)}</div>` : ''}
      <div>${[dc.customerGstin && `GSTIN: <b>${esc(dc.customerGstin)}</b>`, dc.billingState && `State: ${esc(dc.billingState)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div></td>
    <td><div class="lbl">Consignee (Ship to)</div><div class="pn">${esc(dc.shippingName || dc.customerName || '')}</div>${shipAddr ? `<div>${esc(shipAddr)}</div>` : ''}
      ${dc.siteName ? `<div>Site: <b>${esc(dc.siteName)}</b></div>` : ''}
      ${dc.shippingContact || dc.shippingMobile ? `<div>Contact: ${esc([dc.shippingContact, dc.shippingMobile].filter(Boolean).join(', '))}</div>` : ''}</td>
  </tr>
  ${dispatchFrom ? `<tr><td colspan="2"><span class="lbl">Dispatch From:</span> ${esc(dispatchFrom)}</td></tr>` : ''}</tbody>
</table>
${transportLine ? `<table><tbody><tr><td><span class="lbl">Transport Details:</span> ${transportLine}</td></tr></tbody></table>` : ''}
${withValue ? `<table>
  <colgroup><col style="width:24px"><col><col style="width:58px"><col style="width:44px"><col style="width:34px"><col style="width:72px"><col style="width:78px"><col style="width:36px">${intra ? '<col style="width:62px"><col style="width:62px">' : '<col style="width:70px">'}<col style="width:82px"></colgroup>
  <thead><tr class="hd"><th>Sl</th><th>Description of Goods</th><th>HSN/SAC</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Taxable</th><th>GST</th>${intra ? '<th>CGST</th><th>SGST</th>' : '<th>IGST</th>'}<th>Amount (₹)</th></tr></thead>
  <tbody>
    ${seq.map(x => {
      if (x.m) return `<tr class="it"><td class="c">${x.no}</td><td>${miscName(x.m)}</td><td></td>
      <td class="c">${QTY.format(n(x.m.qty))}</td><td class="c">${esc(x.m.unit || '')}</td><td colspan="${intra ? 6 : 5}" class="c inc">Free of cost</td></tr>`;
      if (x.a) {
        return `<tr class="it${x.sub ? ' sub' : ''}"><td class="c">${x.no}</td><td>${aoName(x)}</td><td></td>
      <td class="c">${QTY.format(n(x.a.qty))}</td><td class="c">${esc(x.a.unit || '')}</td><td colspan="${intra ? 6 : 5}" class="c inc">Included</td></tr>`;
      }
      const { it, t, g } = lines[x.k];
      return `<tr class="it"><td class="c">${x.no}</td><td><b>${esc(it.description || it.itemName || '')}</b></td><td class="c">${esc(String(it.hsnCode || '').trim())}</td>
      <td class="c">${QTY.format(n(it.qty))}</td><td class="c">${esc(it.unit || '')}</td><td class="r">${amt(it.rate)}</td><td class="r">${amt(t)}</td><td class="c">${QTY.format(n(it.gst))}%</td>
      ${intra ? `<td class="r">${amt(g / 2)}</td><td class="r">${amt(g / 2)}</td>` : `<td class="r">${amt(g)}</td>`}<td class="r">${amt(t + g)}</td></tr>`;
    }).join('')}
    <tr class="fill" id="fillrow">${'<td></td>'.repeat(intra ? 11 : 10)}</tr>
    <tr class="tot"><td></td><td class="r">Total</td><td></td><td class="c">${QTY.format(qtyTot)}</td><td></td><td></td><td class="r">${amt(valTot)}</td><td></td>
      ${intra ? `<td class="r">${amt(gstTot / 2)}</td><td class="r">${amt(gstTot / 2)}</td>` : `<td class="r">${amt(gstTot)}</td>`}<td class="r">${amt(valTot + gstTot)}</td></tr>
  </tbody>
</table>` : `<table>
  <colgroup><col style="width:26px"><col><col style="width:70px"><col style="width:70px"><col style="width:52px"></colgroup>
  <thead><tr class="hd"><th>Sl</th><th>Description of Goods</th><th>HSN/SAC</th><th>Qty</th><th>Unit</th></tr></thead>
  <tbody>
    ${seq.map(x => (x.m ? `<tr class="it"><td class="c">${x.no}</td><td>${miscName(x.m)}</td><td></td><td class="c">${QTY.format(n(x.m.qty))}</td><td class="c">${esc(x.m.unit || '')}</td></tr>` : x.a
    ? `<tr class="it${x.sub ? ' sub' : ''}"><td class="c">${x.no}</td><td>${aoName(x)}</td><td></td><td class="c">${QTY.format(n(x.a.qty))}</td><td class="c">${esc(x.a.unit || '')}</td></tr>`
    : `<tr class="it"><td class="c">${x.no}</td><td><b>${esc(x.it.description || x.it.itemName || '')}</b></td><td class="c">${esc(String(x.it.hsnCode || '').trim())}</td><td class="c">${QTY.format(n(x.it.qty))}</td><td class="c">${esc(x.it.unit || '')}</td></tr>`)).join('')}
    <tr class="fill" id="fillrow"><td></td><td></td><td></td><td></td><td></td></tr>
    <tr class="tot"><td></td><td class="r">Total</td><td></td><td class="c">${QTY.format(qtyTot)}</td><td></td></tr>
  </tbody>
</table>`}
<table><tbody><tr><td class="notes"><b>Notes:</b> ${dc.remarks ? `${esc(dc.remarks)}<br>` : ''}Goods are sent for delivery as per the sales order above. Please check the material and sign this challan on receipt.</td></tr></tbody></table>
<table class="sgt">
  <colgroup><col style="width:50%"><col></colgroup>
  <tbody>
  <tr><td class="sg top"><b>For, ${esc(dc.customerName || '')}</b></td><td class="sg top"><b style="display:block; text-align:right">For ${esc(co.companyName || co.name || '')}</b></td></tr>
  <tr><td class="sg bot"><div class="sl rcv">Receiver's Signature</div></td>
    <td class="sg bot"><div class="tri"><span>Prepared By</span><span>Verified By</span><span class="auth">Authorised Signatory</span></div></td></tr>
  </tbody>
</table>
<div class="foot">${[esc(jurLine(co)), 'This is a Computer Generated Delivery Challan'].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div>
</div>
<div class="pby"><span>Printed by Super ERP System &nbsp;|&nbsp; Created by : ${esc(createdBy)} &nbsp;|&nbsp; Printed by : ${esc(printedBy)}  &nbsp;|&nbsp; ${esc(now())}</span></div>
</body></html>`;
  // e-mail and e-signatures
  const poRef = [dc.clientOrderNo, dc.clientPoDate && `dt. ${d(dc.clientPoDate)}`].filter(Boolean).join(' ');
  const meta = {
    sign: dc.dcId ? { type: 'deliveryChallan', id: dc.dcId, perm: 'salesBill' } : null,
    reprint: () => printDC({ dc, company, user, withValue: wv, addons: showAo }),
    mail: {
      subject: `Material Dispatched – Delivery Challan ${dc.dcNo || dc.dcId}${dc.clientOrderNo ? ` against your PO ${poRef}` : ''} – ${prodText(items.map(it => it.description || it.itemName))}`,
      message: `Dear Sir / Madam,\n\nWe have dispatched the material${dc.clientOrderNo ? ` against your purchase order ${poRef}` : ''} under our Delivery Challan ${dc.dcNo || dc.dcId}${dc.dcDate ? ` dated ${d(dc.dcDate)}` : ''}${dc.vehicleNo ? `, vehicle no. ${dc.vehicleNo}` : ''}.\n\nThe delivery challan is attached. Kindly arrange to receive the material and share the signed copy / receipt with us.`,
      summary: [['Delivery challan', `${dc.dcNo || dc.dcId}${dc.dcDate ? `  ·  ${d(dc.dcDate)}` : ''}`], ['Your PO', poRef], ['Our sales order', dc.orderNo || ''],
        ['Material', items.map(it => `${it.description || it.itemName} — ${QTY.format(n(it.qty))} ${it.unit || ''}`.trim()).join('\n')], ['Vehicle', dc.vehicleNo || ''], ['E-way bill', dc.ewayBillNo || '']],
    },
  };
  // the e-way bill: a separate page after the challan (not inside it)
  // ewayFrom: the bill's e-way when the DC has none — the DC's own vehicle / transporter fill what the bill lacks
  const ewb = ewayBlock ? (await ewayOfDc(dc, co)) || (ewayFrom && { ...ewayFrom, vehicle: ewayFrom.vehicle || dc.vehicleNo || '',
    transporterId: ewayFrom.transporterId || dc.transporterId || '', transporterName: ewayFrom.transporterName || dc.transporterName || '',
    transDoc: ewayFrom.transDoc || [dc.transDocNo, dc.transDocDate].filter(Boolean).join(' / ') }) : null;
  return printHtml(withEwayPage(html, ewb), `dc-print-frame${collect ? `-${dc.dcId}` : ''}`, collect, meta);
}

/* ── the e-way bill PDF from the portal (kept with the DC) ── */
export const blobB64 = b => new Promise((res, rej) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result).split(',')[1] || ''); rd.onerror = rej; rd.readAsDataURL(b); });
async function portalPdf(dc) {
  return (await axios.get(`/api/delivery-challans/${dc.dcId}/eway-pdf`, { params: { companyId: dc.companyId }, responseType: 'blob' })).data;
}
const ewbMail = (dc, co) => ({
  subject: `E-Way Bill ${dc.ewayBillNo || ''} – Delivery Challan ${dc.dcNo || dc.dcId}${dc.clientOrderNo ? ` against your PO ${dc.clientOrderNo}` : ''}`,
  message: `Dear Sir / Madam,\n\nPlease find attached the e-way bill ${dc.ewayBillNo || ''} for the material dispatched under our Delivery Challan ${dc.dcNo || dc.dcId}${dc.vehicleNo ? `, vehicle no. ${dc.vehicleNo}` : ''}.`,
  summary: [['E-way bill', dc.ewayBillNo || ''], ['Delivery challan', dc.dcNo || String(dc.dcId)], ['Vehicle', dc.vehicleNo || ''], ['From', (co && (co.companyName || co.name)) || '']],
});
/* only the portal's e-way bill */
export async function printPortalEwb({ dc, company }) {
  const blob = await portalPdf(dc);
  previewPdf(blob, `E-Way Bill ${dc.ewayBillNo || ''}`.trim(), `EwayBill-${dc.ewayBillNo || dc.dcNo || dc.dcId}`, { mail: ewbMail(dc, company) });
}
/* the DC (with or without value) and then the portal's e-way bill — one PDF */
export async function printDcWithPortal({ dc, company, user, withValue }) {
  // the portal page carries the e-way bill, so the DC leaves out its own e-way bill section
  const [page, blob] = await Promise.all([printDC({ dc, company, user, withValue, collect: true, ewayBlock: false }), portalPdf(dc)]);
  await printMerged([page], [await blobB64(blob)]);
}
/* upload the PDF saved from the e-way portal */
export async function uploadPortalPdf(dc, file) {
  if (!file) return null;
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) throw new Error('Choose the PDF saved from the e-way portal.');
  const r = await axios.post(`/api/delivery-challans/${dc.dcId}/eway-pdf`, { companyId: dc.companyId, data: await blobB64(file) });
  return r.data.ewayPdf;
}
