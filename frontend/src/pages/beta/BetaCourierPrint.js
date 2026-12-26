/* Courier — print one courier (A4 portrait): our company, the courier details, the order and client, the order's
 * products, who it was sent to, and the list of attached files. The receipt and POD files can be added as pages
 * (ticks on the print preview, remembered): photos as they are, each page of a PDF; other files are only listed. */
import axios from 'axios';
import { openPreview, logoData, partyMeta, jurLine } from './printKit';
import { printBusyStart, printBusyDone } from '../../printBusy';
import { brandLine } from '../../utils/printBranding';
import { soItems, fmtQty } from './BetaClients';
import { loadPdfjs } from './BetaOffice';
import { dmy } from './BetaCertPrint';

const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nl = v => esc(v).replace(/\r?\n/g, '<br>');
const nowText = () => new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const inr = n => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const KEY = { receipt: 'print-courier-receipt', pod: 'print-courier-pod' };
const isOn = k => { try { return localStorage.getItem(KEY[k]) === '1'; } catch { return false; } };
const setOn = (k, v) => { try { localStorage.setItem(KEY[k], v ? '1' : '0'); } catch { /* storage blocked */ } };
const IMG = /\.(jpe?g|png|gif|webp|bmp)$/i;
const PDF = /\.pdf$/i;

const CSS = `
* { box-sizing:border-box; } body { margin:0; font:9pt Arial, Helvetica, sans-serif; color:#000; }
table { width:100%; border-collapse:collapse; } td, th { border:1px solid #000; padding:4px 6px; vertical-align:top; text-align:left; }
.doc > table + table { border-top:0; } .doc > table + table td, .doc > table + table th { border-top:0; }
.ttl { text-align:center; font-size:13pt; font-weight:bold; letter-spacing:1px; padding:6px; }
.ttl small { display:block; font-size:9pt; font-weight:normal; letter-spacing:0; margin-top:2px; }
.co { display:flex; gap:10px; align-items:flex-start; } .co img { max-width:30mm; max-height:18mm; object-fit:contain; }
.co .nm { font-size:12pt; font-weight:bold; margin-bottom:2px; }
.kv td { border:0; padding:1.5px 3px; } .kv td:first-child { white-space:nowrap; color:#333; width:1%; } .kv td:nth-child(2) { width:1%; }
.lbl { font-size:7.6pt; font-weight:bold; text-transform:uppercase; color:#333; letter-spacing:.4px; margin-bottom:2px; }
.pn { font-size:10.5pt; font-weight:bold; margin-bottom:2px; }
th { background:#EAF4F5; font-size:8.4pt; } .c { text-align:center; } .r { text-align:right; } .nw { white-space:nowrap; }
.st { display:inline-block; padding:1px 7px; border:1px solid #000; border-radius:9px; font-weight:bold; font-size:8.4pt; }
.files td { font-size:8.4pt; } .muted { color:#555; }
.sg { height:24mm; } .sg .sp { height:13mm; } .sg .r { text-align:right; }
.foot { text-align:center; font-size:8.2pt; padding-top:3px; }
.pby { display:flex; justify-content:space-between; font-size:7.4pt; color:#444; margin-top:4px; }
.att { text-align:center; } .att .ah { text-align:left; font-size:8.6pt; font-weight:bold; border:1px solid #000; padding:4px 6px; margin-bottom:3mm; }
.att img { max-width:100%; max-height:255mm; object-fit:contain; }
.pb { break-before:page; page-break-before:always; }
@media screen { html { background:#E4E7EC; } body { width:210mm; min-height:297mm; margin:14px auto; padding:8mm; background:#fff; box-shadow:0 2px 10px rgba(0,0,0,.25); }
  .pb { margin:8mm -8mm; border-top:10px solid #E4E7EC; padding:8mm 8mm 0; } }
@media print { @page { margin:8mm 8mm 10mm; size:A4 portrait; @bottom-right { content:"Page " counter(page) " of " counter(pages); font:7.5pt Arial, sans-serif; color:#444; } }
  thead { display:table-header-group; } tr { break-inside:avoid; } }
`;

const blobOf = async (companyId, c, f) => (await axios.get(`/api/couriers/${c.courierId}/file/${encodeURIComponent(f.file)}`, { params: { companyId }, responseType: 'blob' })).data;
const dataUrl = b => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(b); });
/* one attached file → page images (a photo as it is; each page of a PDF drawn at print size) */
async function pagesOf(companyId, c, f) {
  const name = f.name || f.file;
  if (IMG.test(name)) return [await dataUrl(await blobOf(companyId, c, f))];
  if (PDF.test(name)) {
    const lib = await loadPdfjs();
    const pdf = await lib.getDocument({ data: new Uint8Array(await (await blobOf(companyId, c, f)).arrayBuffer()) }).promise;
    const out = [];
    for (let i = 1; i <= pdf.numPages; i += 1) {
      const pg = await pdf.getPage(i), v1 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 1400 / v1.width });
      const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
      await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      out.push(cv.toDataURL('image/png'));
    }
    return out;
  }
  return [];   // Word, Excel, mail… are listed, not printed
}
async function attachPages(companyId, c, kind, label) {
  const list = (kind === 'receipt' ? c.receipts : c.pods) || [];
  let html = '';
  for (let i = 0; i < list.length; i += 1) {
    const f = list[i];
    let imgs = [];
    try { imgs = await pagesOf(companyId, c, f); } catch { imgs = null; }
    const head = `${label} ${i + 1} of ${list.length} — ${esc(f.name || f.file)}`;
    if (imgs === null) html += `<div class="pb att"><div class="ah">${head}</div><p class="muted">This file could not be opened for printing.</p></div>`;
    else imgs.forEach((src, j) => { html += `<div class="pb att"><div class="ah">${head}${imgs.length > 1 ? ` · page ${j + 1} of ${imgs.length}` : ''}</div><img src="${src}" alt=""></div>`; });
  }
  return html;
}

/* c = the courier entry (outward or inward), order = its sales order or purchase order (if any, for the products) */
export async function printCourier({ courier: c, order: o, company, user, companyId }) {
  printBusyStart('Preparing the courier print');
  try {
    const co = company || {}, logo = await logoData(co);
    const coName = esc(co.companyName || co.name);
    const coAddr = esc([co.address, co.city, [co.state, co.pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', '));
    const kv = (k, v) => (v ? `<tr><td>${k}</td><td>:</td><td><b>${v}</b></td></tr>` : '');
    const items = o ? soItems(o) : [];
    const inward = c.direction === 'in', isPo = c.orderKind === 'po';
    const delivered = !inward && c.status === 'delivered';
    const recLabel = inward ? 'Slip / photo' : 'Receipt';
    const fileRow = (f, kind) => `<tr><td>${kind}</td><td>${esc(f.name || f.file)}</td><td class="nw">${dmy(f.at)}</td><td>${esc(f.by || '')}</td></tr>`;
    const files = [...(c.receipts || []).map(f => fileRow(f, recLabel)), ...(c.pods || []).map(f => fileRow(f, 'POD'))].join('');
    const orderBox = !c.orderId
      ? `<div class="lbl">Order</div><b>${inward ? 'Received' : 'Sent'} without an order</b>`
      : isPo
        ? `<div class="lbl">Against purchase order</div><table class="kv">${kv('PO No.', esc(c.orderNo))}${kv('PO date', dmy(c.orderDate || (o && o.poDate)))}${kv('Vendor', esc((o && o.vendorName) || c.clientName))}</table>`
        : `<div class="lbl">Against order</div><table class="kv">${kv('Sales Order', esc(c.orderNo))}${kv('Order date', dmy(c.orderDate || (o && o.orderDate)))}${kv('Client', esc((o && (o.customerName || o.party)) || c.clientName))}${kv('Client PO No.', esc(o && o.customerPO))}${kv('PO date', dmy(o && o.poDate))}</table>`;
    let html = `<div class="doc">
<table><tbody><tr><td class="ttl">${inward ? 'COURIER INWARD' : 'COURIER DETAILS'}<small>Docket / AWB No. <b>${esc(c.docketNo)}</b> · ${esc(c.courierName)}</small></td></tr></tbody></table>
<table><colgroup><col style="width:56%"><col></colgroup><tbody><tr>
  <td><div class="co">${logo ? `<img src="${logo}" alt="">` : ''}<div>
    <div class="nm">${coName}</div>${coAddr ? `<div>${coAddr}</div>` : ''}
    <div>${[co.gstin && `GSTIN: <b>${esc(co.gstin)}</b>`, co.phone && `Ph: ${esc(co.phone)}`].filter(Boolean).join(' &nbsp;|&nbsp; ')}</div></div></div></td>
  <td><table class="kv">${kv(inward ? 'Received on' : 'Sent on', dmy(c.sentDate))}${kv('Courier', esc(c.courierName))}${kv('Docket / AWB No.', esc(c.docketNo))}
    ${kv('Status', `<span class="st">${inward ? 'Received' : delivered ? 'Delivered' : 'In transit'}</span>`)}${kv('Delivered on', delivered ? dmy(c.deliveredOn) : '')}${kv('Received by', delivered ? esc(c.receivedBy) : '')}</table></td>
</tr></tbody></table>
<table><colgroup><col style="width:56%"><col></colgroup><tbody><tr>
  <td><div class="lbl">${inward ? 'Received from' : 'Sent to'}</div><div class="pn">${esc(c.sentTo)}</div>${c.address ? `<div>${nl(c.address)}</div>` : ''}${c.phone ? `<div>Ph: ${esc(c.phone)}</div>` : ''}</td>
  <td>${orderBox}</td>
</tr></tbody></table>
<table><colgroup><col style="width:25%"><col style="width:25%"><col style="width:25%"><col></colgroup><tbody><tr>
  <td><div class="lbl">Contents</div>${esc(c.contents) || '—'}</td><td><div class="lbl">Packets</div>${c.packets || '—'}</td>
  <td><div class="lbl">Weight</div>${esc(c.weight) || '—'}</td><td><div class="lbl">${inward ? 'Taken in by' : 'Charges'}</div>${inward ? (esc(c.receivedBy) || '—') : Number(c.charges) ? `₹ ${inr(c.charges)}` : '—'}</td>
</tr>${c.remarks ? `<tr><td colspan="4"><div class="lbl">Remarks</div>${nl(c.remarks)}</td></tr>` : ''}</tbody></table>`;
    if (c.orderId) {
      html += `<table><colgroup><col style="width:34px"><col><col style="width:80px"><col style="width:70px"></colgroup>
<thead><tr><th class="c">Sr.</th><th>Products of the ${isPo ? 'purchase order' : 'order'}</th><th class="r">Qty</th><th class="c">Unit</th></tr></thead>
<tbody>${items.length ? items.map((it, i) => `<tr><td class="c">${i + 1}</td><td>${esc(it.name)}</td><td class="r">${fmtQty(it.qty)}</td><td class="c">${esc(it.unit)}</td></tr>`).join('')
  : '<tr><td colspan="4" class="c muted">The order has no products.</td></tr>'}</tbody></table>`;
    }
    html += `<table class="files"><colgroup><col style="width:70px"><col><col style="width:80px"><col style="width:22%"></colgroup>
<thead><tr><th>Attached</th><th>File</th><th>Uploaded</th><th>By</th></tr></thead>
<tbody>${files || '<tr><td colspan="4" class="c muted">No files attached.</td></tr>'}</tbody></table>
<table><colgroup><col style="width:50%"><col></colgroup><tbody><tr>
  <td class="sg"><div class="lbl">Entered by</div>${esc(c.createdBy || '')}</td>
  <td class="sg"><div class="r"><b>For ${coName}</b></div><div class="sp"></div><div class="r">Authorised Signatory</div></td>
</tr></tbody></table>
<div class="foot">${esc(jurLine(co))}</div></div>
<div class="pby"><span>${brandLine(user)}</span><span>${esc(nowText())}</span></div>`;
    if (isOn('receipt') && (c.receipts || []).length) html += await attachPages(companyId, c, 'receipt', inward ? 'Courier slip / photo' : 'Courier receipt');
    if (isOn('pod') && (c.pods || []).length) html += await attachPages(companyId, c, 'pod', 'POD');
    const docTitle = `${inward ? 'Inward courier' : 'Courier'} ${c.docketNo || ''}`.trim();
    const doc = `<!DOCTYPE html><html><head><meta charset="utf-8">${partyMeta(c.sentTo)}<title>${esc(docTitle)}</title><style>${CSS}</style></head><body>${html}</body></html>`;
    const again = () => printCourier({ courier: c, order: o, company, user, companyId });
    const toggles = [
      ...((c.receipts || []).length ? [{ label: `${recLabel} files (${c.receipts.length})`, on: isOn('receipt'), set: v => setOn('receipt', v) }] : []),
      ...((c.pods || []).length ? [{ label: `POD files (${c.pods.length})`, on: isOn('pod'), set: v => setOn('pod', v) }] : []),
    ];
    openPreview(docTitle, { html: doc, toggles, reprint: again });
  } catch (e) { printBusyDone(); window.alert(e.message || 'Could not prepare the print.'); }
}
