/* printKit.js — the print preview used by every beta print: Email (To / CC / files, sent as PDF) · Save PDF · Print.
 * Every page shown here gets the beta teal print look (withTeal).
 *  openPreview(title, { html } | { pdfUrl, fileName })   previewPdf(blob, title)   logoData(company) */
import axios from 'axios';
import { isAppMode } from '../../appBridge';
import { printBusyDone } from '../../printBusy';

const TEAL = '#03444f';

/* what the preview adds on screen only: the page as an A4 sheet on grey */
const sheetCss = landscape => `@media screen {
  html { background:#E4E7EC; }
  body { width:${landscape ? '297mm' : '210mm'}; min-height:${landscape ? '210mm' : '297mm'}; margin:14px auto !important; padding:8mm !important; background:#fff; box-shadow:0 2px 10px rgba(0,0,0,.25); }
}`;

/* the company logo as a data URL — fetched once per logo file and kept for the session (every print used to fetch it) */
const LOGOS = new Map();
export function logoData(co) {
  if (!co?.logoFileName) return Promise.resolve('');
  const k = `${co.companyId}|${co.logoFileName}`;
  if (!LOGOS.has(k)) {
    LOGOS.set(k, (async () => {
      try {
        const b = (await axios.get(`/api/companies/logo/${encodeURIComponent(co.logoFileName)}`, { params: { companyId: co.companyId }, responseType: 'blob' })).data;
        const u = await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = () => res(''); rd.readAsDataURL(b); });
        if (!u) LOGOS.delete(k);
        return u;
      } catch { LOGOS.delete(k); return ''; }
    })());
  }
  return LOGOS.get(k);
}

/* the company bank's payment QR / cancelled cheque (Admin → Company) as a data URL — kept for the session like the logo */
export function bankImgData(co, kind) {
  const name = co && (kind === 'qr' ? co.qrFileName : co.chequeFileName);
  if (!name) return Promise.resolve('');
  const k = `bank|${co.companyId}|${name}`;
  if (!LOGOS.has(k)) {
    LOGOS.set(k, (async () => {
      try {
        const b = (await axios.get(`/api/companies/bankfile/${kind}`, { params: { companyId: co.companyId, f: name }, responseType: 'blob' })).data;
        const u = await new Promise(res => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.onerror = () => res(''); rd.readAsDataURL(b); });
        if (!u) LOGOS.delete(k);
        return u;
      } catch { LOGOS.delete(k); return ''; }
    })());
  }
  return LOGOS.get(k);
}
/* "Cancelled cheque" tick on the preview bar of the sales order / bill / PI (remembered); the cheque then prints as the last page */
const CHQ_KEY = 'print-cancelled-cheque';
export const chequeOn = () => { try { return localStorage.getItem(CHQ_KEY) === '1'; } catch { return false; } };
export const chequeToggle = co => (co && co.chequeFileName ? [{ label: 'Cancelled cheque', on: chequeOn(), set: v => { try { localStorage.setItem(CHQ_KEY, v ? '1' : '0'); } catch { /* storage blocked */ } } }] : []);
/* the QR beside the bank details */
export const qrHtml = qr => (qr ? `<div style="text-align:center;font-size:8.5px;font-weight:700;line-height:1.2"><img src="${qr}" alt="Payment QR" style="width:24mm;height:24mm;object-fit:contain;display:block;margin:0 auto 1px">Scan to pay</div>` : '');
/* adds the cancelled cheque page (when ticked and uploaded) at the end of a printed document */
const CHQ_CSS = '.pb { break-before:page; page-break-before:always; } @media screen { .pb { margin:8mm -8mm 0; border-top:10px solid #E4E7EC; padding:8mm 8mm 0; } }';
export const chequeCss = CHQ_CSS;
export async function chequePage(co) {
  if (!co || !co.chequeFileName || !chequeOn()) return '';
  const img = await bankImgData(co, 'cheque');
  if (!img) return '';
  const row = (k, v) => (v ? `<tr><td style="padding:3px 10px 3px 0;color:#475467">${k}</td><td style="padding:3px 0"><b>${escH(v)}</b></td></tr>` : '');
  const page = `<div class="pb chq-pg" style="font-family:Arial, sans-serif;font-size:12px;color:#000">
  <div style="font-size:15px;font-weight:800;letter-spacing:.5px;border-bottom:1.5px solid #000;padding-bottom:5px;margin-bottom:10px">BANK DETAILS — ${escH(String(co.companyName || '').toUpperCase())}</div>
  <table style="border-collapse:collapse;margin-bottom:12px">${row('Account name', co.companyName)}${row('Bank', co.bankName)}${row('Account no.', co.bankAccount)}${row('IFSC', co.bankIfsc)}${row('Branch', co.bankBranch)}</table>
  <div style="font-weight:700;margin-bottom:6px">Cancelled cheque</div>
  <img src="${img}" alt="Cancelled cheque" style="max-width:100%;max-height:150mm;border:1px solid #98A2B3;display:block">
</div>`;
  return page;
}
/* a page string with the cheque page (and its page-break style) added */
export async function withChequePage(html, co) {
  const page = await chequePage(co);
  if (!page) return html;
  const h = /\.pb\s*\{/.test(html) ? String(html) : String(html).replace('</style>', `${CHQ_CSS}\n</style>`);
  return h.replace(/<\/body>\s*<\/html>\s*$/i, `${page}\n</body></html>`);
}

/* ── preview: Save PDF / Print / Close ── */
const PV_CSS = `
.cpv-ov { position:fixed; inset:0; background:rgba(16,24,40,.6); z-index:100000; display:flex; align-items:center; justify-content:center; }
.cpv { width:min(1240px, 96vw); height:94vh; background:#fff; border-radius:10px; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 20px 50px rgba(0,0,0,.35); font:13px Inter, Arial, sans-serif; }
.cpv-bar { display:flex; align-items:center; gap:8px; padding:9px 12px; background:${TEAL}; color:#fff; }
.cpv-bar b { font-size:14px; flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.cpv-bar button { border:1px solid rgba(255,255,255,.5); background:transparent; color:#fff; font:600 13px Inter, Arial, sans-serif; padding:6px 14px; border-radius:6px; cursor:pointer; }
.cpv-tg { display:inline-flex; align-items:center; gap:6px; color:#fff; font:600 13px Inter, Arial, sans-serif; padding:5px 10px; border:1px solid rgba(255,255,255,.5); border-radius:6px; cursor:pointer; white-space:nowrap; user-select:none; } .cpv-tg input { width:15px; height:15px; margin:0; accent-color:#fff; cursor:pointer; }
.cpv-bar button.pri { background:#fff; color:${TEAL}; border-color:#fff; }
.cpv-bar button.ic { display:inline-flex; align-items:center; justify-content:center; min-width:40px; padding:5px 9px; } .cpv-bar button.ic svg { flex-shrink:0; display:block; }
.cpv-bar button:hover:not(:disabled) { filter:brightness(1.1); } .cpv-bar button:disabled { opacity:.6; cursor:default; }
.cpv-bar .x { font-size:18px; line-height:1; padding:4px 10px; }
.cpv-msg { padding:6px 12px; background:#FFFAEB; color:#B54708; font-size:12px; border-bottom:1px solid #FEDF89; }
.cpv iframe { flex:1; border:0; width:100%; background:#E4E7EC; }
.cpv-main { flex:1; min-height:0; display:flex; position:relative; }
.cpv { position:relative; }`;
/* the client / vendor a printed document is for: <meta name="party" content="…"> in its page */
/* "SUBJECT TO <city> JURISDICTION" — the same on every document: the company's jurisdiction (Company master), else its city */
export const jurLine = co => { const c = String(co?.jurisdiction || co?.city || '').trim(); return c ? `SUBJECT TO ${c.toUpperCase()} JURISDICTION` : ''; };
export const partyMeta = name => (name ? `<meta name="party" content="${String(name).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">` : '');
const partyOf = html => ((String(html || '').match(/<meta name="party" content="([^"]*)"/) || [])[1] || '')
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&').trim();
/* the saved / e-mailed PDF's name: "<client or vendor> - <document> <no.>", e.g. "Indian Navy - Tax Invoice EE-TI-26-27-0018" */
const docBase = (opts, title) => {
  if (opts.fileName) return String(opts.fileName).replace(/\.pdf$/i, '');
  const party = opts.party || partyOf(opts.html || opts.mailHtml), t = String(title || 'document');
  return (party && !t.toLowerCase().includes(party.toLowerCase()) ? `${party} - ${t}` : t).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 150);
};
const saveBlob = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const titleOf = html => ((String(html).match(/<title>([\s\S]*?)<\/title>/) || [])[1] || 'Print').replace(/&amp;/g, '&');


/* Full page: on each printed page (pages are split by .pb), grow the element marked data-fill so the document
   reaches the bottom of the A4 page — the same as the Delivery Challan. A page that is already full is left alone. */
export function fillPages(doc, pageMm = 279) {
  try {
    const probe = doc.createElement('div'); probe.style.cssText = `position:absolute;visibility:hidden;height:${pageMm}mm;width:1px`;
    doc.body.appendChild(probe); const pageH = probe.getBoundingClientRect().height; probe.remove();
    const kids = [...doc.body.children].filter(el => !['STYLE', 'SCRIPT'].includes(el.tagName));
    const segs = [[]];
    kids.forEach(el => { if (el.classList.contains('pb')) segs.push([]); else segs[segs.length - 1].push(el); });
    segs.forEach(seg => {
      if (!seg.length) return;
      const fill = seg.map(el => (el.matches('[data-fill]') ? el : el.querySelector('[data-fill]'))).find(Boolean);
      if (!fill) return;
      const last = seg[seg.length - 1];
      const used = last.getBoundingClientRect().bottom + (parseFloat(doc.defaultView.getComputedStyle(last).marginBottom) || 0) - seg[0].getBoundingClientRect().top;
      const spare = Math.floor(pageH - used - 14);
      if (spare <= 0) return;
      const h = fill.getBoundingClientRect().height + spare;
      (fill.tagName === 'TR' ? [...fill.children] : [fill]).forEach(c => { c.style.height = `${h}px`; });
    });
  } catch { /* print as is */ }
}

/* One page when it nearly fits: a one-page document (no .pb page breaks) a little taller than the A4 page first loses
   its blank fill rows, then is shrunk (down to 72%) so it prints — and saves as PDF — on ONE page, without a near-empty
   second page. Much longer documents run on to more pages as they are. The blank row then fills the page again. */
export function fitOne(doc, html) {
  try {
    if (doc.querySelector('.pb') || /size:\s*A4\s+landscape/i.test(html)) return;
    const mm = parseFloat((String(html).match(/@page\s*\{[^}]*margin:\s*([\d.]+)mm/) || [])[1]);
    const probe = doc.createElement('div'); probe.style.cssText = `position:absolute;visibility:hidden;height:${297 - 2 * (mm >= 0 ? mm : 9)}mm;width:1px`;
    doc.body.appendChild(probe); const page = probe.getBoundingClientRect().height - 14; probe.remove();
    const kids = [...doc.body.children].filter(el => !['STYLE', 'SCRIPT'].includes(el.tagName) && el.id !== 'cpv-view');
    if (!kids.length || page <= 0) return;
    const used = () => kids[kids.length - 1].getBoundingClientRect().bottom - kids[0].getBoundingClientRect().top;
    if (used() <= page) return;
    const fill = doc.querySelector('[data-fill], #fillrow, tr.fill');
    const cells = fill ? (fill.tagName === 'TR' ? [...fill.children] : [fill]) : [];
    cells.forEach(c => { c.style.height = ''; });
    let z = 1;
    if (used() > page) {
      z = Math.floor(page / used() * 1000) / 1000;
      if (z < 0.72) return;
      kids.forEach(k => { k.style.zoom = String(z); });
    }
    const spare = Math.floor(page - used());
    if (spare > 0 && cells.length) { const h = (fill.getBoundingClientRect().height + spare) / z; cells.forEach(c => { c.style.height = `${h}px`; }); }
  } catch { /* print as is */ }
}

/* ── the beta print look: the same bordered layouts, coloured in the beta teal ──
   One sheet over every print (it only recolours the shared parts: title / section bars, column headings, totals).
   Borders stay black and the text dark, so a black-and-white print still reads well. */
export const TEAL_PRINT_CSS = `
* { -webkit-print-color-adjust:exact !important; print-color-adjust:exact !important; }
.ttl, td.ttl, .hdr .ttl .t, .title, .head, .doc-title { background:#03444f !important; color:#fff !important; }
.ttl *, .hdr .ttl .t *, .title *, .head * { color:#fff !important; }
.sec td, div.sec, td.sec, th.sec, tr.sec > td { background:#03444f !important; color:#fff !important; }
.hd th, .hd td, .doc > table > thead > tr > th, .doc > table > tbody > tr.hd > th, .lst th, .rep th, table.items thead th, thead.hd th { background:#D4EBEE !important; color:#03444f !important; }
.kv th, .doc > table > tbody > tr > th { background:#EEF6F7 !important; color:#023840 !important; }
tr.tot td, tr.gt td, tr.due td, tr.tt td, tr.g1 td, .rep tr.tot td, .lst tr.tot td { background:#E3F1F3 !important; color:#023840 !important; }
.co .nm, .hdr .co .nm, .nm.co { color:#03444f !important; }
.lbl { color:#2C6670 !important; }
`;
/* the teal colouring is switched off — prints keep their plain bordered black-and-white look (owner's choice) */
export const withTeal = html => html;

/* ── e-mail panel (inside the preview) ── */
const MAIL_CSS = `
.cpv-main { flex:1; min-height:0; display:flex; }
.cpv-main iframe { flex:1; min-width:0; }
.cpm { width:400px; flex-shrink:0; border-left:1px solid #DCE6E8; background:#F7FAFA; display:flex; flex-direction:column; min-height:0; }
.cpm-h { display:flex; align-items:center; gap:8px; padding:12px 14px; border-bottom:1px solid #E4ECEE; background:#fff; }
.cpm-h b { flex:1; font-size:14px; color:#101828; } .cpm-h button { border:0; background:none; font-size:18px; cursor:pointer; color:#667085; }
.cpm-b { flex:1; overflow:auto; padding:12px 14px; display:flex; flex-direction:column; gap:10px; }
.cpm label { display:block; font-size:11.5px; font-weight:700; color:#475467; margin-bottom:4px; letter-spacing:.2px; }
.cpm input[type=text], .cpm textarea { width:100%; box-sizing:border-box; border:1px solid #C9D7DA; border-radius:6px; padding:8px 10px; font:13px Inter, Arial, sans-serif; color:#101828; background:#fff; }
.cpm textarea { min-height:150px; resize:vertical; line-height:1.5; }
.cpm input:focus, .cpm textarea:focus { outline:none; border-color:#2A9DAA; box-shadow:0 0 0 3px rgba(42,157,170,.15); }
.cpm .fld { position:relative; }
.cpm .sug { position:absolute; left:0; right:0; top:100%; z-index:5; background:#fff; border:1px solid #C9D7DA; border-radius:6px; box-shadow:0 8px 20px rgba(16,24,40,.12); max-height:220px; overflow:auto; margin-top:2px; }
.cpm .sug button { display:block; width:100%; text-align:left; border:0; background:none; padding:7px 10px; cursor:pointer; font:12.5px Inter, Arial, sans-serif; color:#101828; }
.cpm .sug button:hover, .cpm .sug button.on { background:#E8F3F4; } .cpm .sug small { display:block; color:#667085; font-size:11px; }
.cpm .hint { font-size:11px; color:#667085; margin-top:3px; }
.cpm .att { display:flex; align-items:center; gap:8px; padding:7px 9px; background:#fff; border:1px solid #DCE6E8; border-radius:6px; margin-bottom:6px; }
.cpm .att i { font-style:normal; width:30px; height:30px; border-radius:5px; background:#03444f; color:#fff; font:700 9.5px Arial, sans-serif; display:grid; place-items:center; flex-shrink:0; }
.cpm .att input { border:0 !important; padding:2px 0 !important; box-shadow:none !important; font-weight:600 !important; background:transparent !important; }
.cpm .att span { flex:1; min-width:0; font-size:12.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.cpm .att button { border:0; background:none; color:#B42318; cursor:pointer; font-size:15px; }
.cpm .add { border:1px dashed #9FC3C9; background:#fff; color:#03444f; border-radius:6px; padding:7px; width:100%; cursor:pointer; font:600 12.5px Inter, Arial, sans-serif; }
.cpm-f { padding:10px 14px; border-top:1px solid #E4ECEE; background:#fff; display:flex; gap:8px; align-items:center; }
.cpm-f .st { flex:1; font-size:12px; color:#667085; } .cpm-f .st.err { color:#B42318; } .cpm-f .st.ok { color:#067647; font-weight:600; }
.cpm-f button { border:0; background:#03444f; color:#fff; font:600 13px Inter, Arial, sans-serif; padding:9px 18px; border-radius:6px; cursor:pointer; }
.cpm-f button:disabled { opacity:.6; cursor:default; }
@media (max-width:900px) { .cpm { position:absolute; inset:46px 0 0 auto; width:min(400px, 100%); box-shadow:-8px 0 24px rgba(16,24,40,.18); } .cpv { position:relative; } }`;

let contactsCache = null;
const loadContacts = () => contactsCache || (contactsCache = axios.get('/api/mail/contacts').then(r => r.data).catch(() => ({ company: {}, contacts: [] })));
const toB64 = blob => new Promise(res => { const rd = new FileReader(); rd.onload = () => res(String(rd.result).split(',')[1] || ''); rd.onerror = () => res(''); rd.readAsDataURL(blob); });
const emailsIn = html => [...new Set((String(html).replace(/<[^>]+>/g, ' ').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).map(e => e.toLowerCase()))];

function mailPanel(box, getDoc, title, opts) {
  box.querySelector('.cpm')?.remove();
  const pn = document.createElement('div'); pn.className = 'cpm';
  pn.innerHTML = `<div class="cpm-h"><b>E-mail this document</b><button type="button" data-m="x" aria-label="Close e-mail">×</button></div>
  <div class="cpm-b">
    <div class="fld"><label for="cpm-to">To</label><input type="text" id="cpm-to" autocomplete="off" placeholder="name@company.com, …"><div class="hint">Separate several addresses with a comma.</div></div>
    <div class="fld"><label for="cpm-cc">CC</label><input type="text" id="cpm-cc" autocomplete="off" placeholder="Anyone to copy (optional)"></div>
    <div><label for="cpm-sub">Subject</label><input type="text" id="cpm-sub"></div>
    <div><label for="cpm-msg">Message</label><textarea id="cpm-msg"></textarea></div>
    <div><label>Attachments</label><div class="atts"></div><input type="file" multiple hidden><button type="button" class="add" data-m="add">+ Add files</button></div>
  </div>
  <div class="cpm-f"><span class="st" role="status"></span><button type="button" data-m="send">Send e-mail</button></div>`;
  box.querySelector('.cpv-main').appendChild(pn);
  const $ = s => pn.querySelector(s);
  const st = (t, k = '') => { const e = $('.st'); e.textContent = t; e.className = `st ${k}`; };
  const docName = docBase(opts, title);
  let extra = [];
  const drawAtts = () => {
    $('.atts').innerHTML = `<div class="att"><i>PDF</i><input type="text" value="${docName.replace(/"/g, '&quot;')}" aria-label="Attachment name"><span style="flex:0;color:#667085">.pdf</span></div>`
      + extra.map((f, i) => `<div class="att"><i>${(f.name.split('.').pop() || 'FILE').slice(0, 4).toUpperCase()}</i><span title="${f.name}">${f.name}</span><small style="color:#667085">${Math.ceil(f.size / 1024)} KB</small><button type="button" data-rm="${i}" aria-label="Remove">×</button></div>`).join('');
  };
  drawAtts();
  $('#cpm-sub').value = title;
  loadContacts().then(({ company, contacts }) => {
    const coMail = String(company?.email || '').toLowerCase();
    const found = opts.to ? [].concat(opts.to) : emailsIn(opts.html || opts.mailHtml || '').filter(e => e !== coMail).slice(0, 1);
    if (!$('#cpm-to').value) $('#cpm-to').value = found.join(', ');
    if ($('#cpm-sub').value === title) $('#cpm-sub').value = opts.mail?.subject || (company?.name ? `${title} — ${company.name}` : title);
    if (!$('#cpm-msg').value) $('#cpm-msg').value = opts.mail?.message || `Dear Sir / Madam,\n\nPlease find attached ${title}.\n\nKindly acknowledge receipt. For any query, please reply to this e-mail.`;
    // suggestions for To / CC: the word being typed after the last comma
    ['#cpm-to', '#cpm-cc'].forEach(sel => {
      const inp = $(sel), wrap = inp.parentElement;
      const close = () => wrap.querySelector('.sug')?.remove();
      const show = () => {
        close();
        const parts = inp.value.split(','), q = parts[parts.length - 1].trim().toLowerCase();
        if (q.length < 2) return;
        const hits = contacts.filter(c => `${c.email} ${c.name} ${c.party}`.toLowerCase().includes(q)).slice(0, 8);
        if (!hits.length) return;
        const s = document.createElement('div'); s.className = 'sug';
        s.innerHTML = hits.map((c, i) => `<button type="button" data-i="${i}">${c.email}<small>${[c.name, c.party].filter(Boolean).join(' · ')}</small></button>`).join('');
        s.addEventListener('mousedown', e => { const b = e.target.closest('button'); if (!b) return; e.preventDefault();
          parts[parts.length - 1] = ` ${hits[+b.dataset.i].email}`; inp.value = parts.join(',').replace(/^\s+/, '') + ', '; close(); inp.focus(); });
        wrap.appendChild(s);
      };
      inp.addEventListener('input', show); inp.addEventListener('blur', () => setTimeout(close, 150));
    });
  });
  const fileIn = pn.querySelector('input[type=file]');
  fileIn.addEventListener('change', () => { extra = [...extra, ...fileIn.files].slice(0, 10); fileIn.value = ''; drawAtts(); });
  pn.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.rm != null) { extra.splice(+b.dataset.rm, 1); drawAtts(); return; }
    if (b.dataset.m === 'x') { pn.remove(); return; }
    if (b.dataset.m === 'add') { fileIn.click(); return; }
    if (b.dataset.m !== 'send') return;
    const to = $('#cpm-to').value, cc = $('#cpm-cc').value;
    if (!to.trim()) { st('Enter the e-mail address in To.', 'err'); $('#cpm-to').focus(); return; }
    b.disabled = true; st('Making the PDF and sending…');
    try {
      const doc = await getDoc();
      const files = await Promise.all(extra.map(async f => ({ name: f.name, data: await toB64(f) })));
      const name = ($('.att input')?.value || docName).trim() || docName;
      const r = await axios.post('/api/mail/send', { to, cc, subject: $('#cpm-sub').value, message: $('#cpm-msg').value, docTitle: title, fileName: `${name}.pdf`, document: doc, files, summary: opts.mail?.summary || [] });
      st(r.data?.message || 'Sent.', 'ok'); b.textContent = 'Sent ✓';
    } catch (err) { st(err.response?.data?.error || 'Could not send the e-mail.', 'err'); b.disabled = false; }
  });
  setTimeout(() => $('#cpm-to').focus(), 50);
}


/* ── send the document on the user's own WhatsApp (linked on the WhatsApp page) ──
   the party's mobile numbers (client / vendor contact persons) are ticked; any chat or group can be ticked too */
const WA_CSS = `
.cpw .tg { display:flex; align-items:center; gap:8px; padding:6px 8px; border:1px solid #DCE6E8; border-radius:6px; background:#fff; margin-bottom:5px; cursor:pointer; font-size:12.5px; }
.cpw .tg:hover { background:#F2F7F8; } .cpw .tg input { margin:0; accent-color:#00A884; }
.cpw .tg span { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.cpw .tg small { color:#667085; font-size:11px; white-space:nowrap; }
.cpw .tg em { font-style:normal; font-size:10px; font-weight:700; color:#fff; background:#00A884; border-radius:3px; padding:1px 5px; }
.cpw .lst { max-height:240px; overflow:auto; }
.cpw .pick { font-size:12px; color:#067647; font-weight:600; }
.cpw .sg { display:flex; gap:14px; font-size:12.5px; } .cpw .sg label { display:flex; align-items:center; gap:5px; font-weight:600; color:#101828; margin:0; }
.cpw .off { padding:14px; border:1px solid #FEDF89; background:#FFFAEB; color:#7A4A00; border-radius:8px; font-size:13px; line-height:1.5; }
.cpw .off a { color:#03444f; font-weight:700; }
.cpw .cpm-f button { background:#00A884; }`;
const escH = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
async function waPanel(box, title, opts, { makePdf, hasSign }) {
  box.querySelector('.cpm')?.remove();
  if (!document.getElementById('cpw-css')) { const s = document.createElement('style'); s.id = 'cpw-css'; s.textContent = WA_CSS; document.head.appendChild(s); }
  const pn = document.createElement('div'); pn.className = 'cpm cpw';
  pn.innerHTML = `<div class="cpm-h"><b>Send on WhatsApp</b><button type="button" data-w="x" aria-label="Close">×</button></div><div class="cpm-b"><div class="hint">Checking your WhatsApp…</div></div>`;
  box.querySelector('.cpv-main').appendChild(pn);
  const $ = s => pn.querySelector(s);
  pn.addEventListener('click', e => { if (e.target.closest('[data-w="x"]')) pn.remove(); });
  let st = {}; try { st = (await axios.get('/api/whatsapp/status')).data || {}; } catch { st = {}; }
  if (st.status !== 'open') {
    $('.cpm-b').innerHTML = `<div class="off">Your WhatsApp is not connected${st.status === 'connecting' ? ' yet — it is connecting, try again in a moment' : ''}.<br>Open <a href="/beta/whatsapp" target="_blank" rel="noopener">WhatsApp</a> and scan the QR code once with your phone, then send from here.</div>`;
    return;
  }
  const party = opts.party || partyOf(opts.html || opts.mailHtml);
  const [phones, chats, signed] = await Promise.all([
    party ? axios.get('/api/whatsapp/party-phones', { params: { name: party } }).then(r => r.data || []).catch(() => []) : [],
    axios.get('/api/whatsapp/chats').then(r => r.data || []).catch(() => []),
    hasSign(),
  ]);
  const docName = docBase(opts, title);
  $('.cpm-b').innerHTML = `
    <div><label>${party ? `Numbers of ${escH(party)}` : 'Party numbers'}</label>
      ${phones.length ? phones.map((p, i) => `<label class="tg"><input type="checkbox" data-ph="${p.phone}" ${i === 0 ? 'checked' : ''}><span>${escH(p.name || party)}</span><small>+${p.phone}</small></label>`).join('')
        : '<div class="hint">No mobile number saved for this party — write one below or pick a chat.</div>'}</div>
    <div><label for="cpw-no">Other number</label><input type="text" id="cpw-no" inputmode="tel" placeholder="e.g. 98765 43210 (several: separate with a comma)"></div>
    <div><label for="cpw-q">Your chats &amp; groups <span class="pick"></span></label><input type="text" id="cpw-q" placeholder="Search a chat or group…" autocomplete="off">
      <div class="lst" style="margin-top:6px"></div></div>
    ${signed ? '<div><label>Signature</label><div class="sg"><label><input type="radio" name="cpw-sg" value="with" checked> With signature</label><label><input type="radio" name="cpw-sg" value="without"> Without signature</label></div></div>' : ''}
    <div><label for="cpw-msg">Message</label><textarea id="cpw-msg" style="min-height:90px"></textarea></div>
    <div><label>Document</label><div class="att"><i>PDF</i><input type="text" value="${escH(docName)}" aria-label="File name"><span style="flex:0;color:#667085">.pdf</span></div></div>`;
  const foot = document.createElement('div'); foot.className = 'cpm-f';
  foot.innerHTML = '<span class="st" role="status"></span><button type="button" data-w="send">Send on WhatsApp</button>';
  pn.appendChild(foot);
  $('#cpw-msg').value = `Dear Sir / Madam,\n\nPlease find attached ${title}.`;
  const picked = new Set();
  const draw = () => {
    const w = $('#cpw-q').value.toLowerCase().split(/\s+/).filter(Boolean);
    const list = chats.filter(c => !w.length || w.every(x => `${c.name} ${c.id.split('@')[0]}`.toLowerCase().includes(x)));
    // ticked ones first, then groups and chats as they are (newest first)
    const show = [...list.filter(c => picked.has(c.id)), ...list.filter(c => !picked.has(c.id))].slice(0, 200);
    $('.lst').innerHTML = show.length ? show.map(c => `<label class="tg"><input type="checkbox" data-jid="${escH(c.id)}" ${picked.has(c.id) ? 'checked' : ''}><span>${escH(c.name)}</span>${c.group ? '<em>GROUP</em>' : `${c.num ? `<small>+${escH(c.num)}</small>` : ''}`}</label>`).join('')
      : '<div class="hint">No chat matches.</div>';
    $('.pick').textContent = picked.size ? `· ${picked.size} picked` : '';
  };
  draw();
  $('#cpw-q').addEventListener('input', draw);
  $('.lst').addEventListener('change', e => { const j = e.target.dataset?.jid; if (!j) return; if (e.target.checked) picked.add(j); else picked.delete(j); $('.pick').textContent = picked.size ? `· ${picked.size} picked` : ''; });
  const say = (t, k = '') => { const e = foot.querySelector('.st'); e.textContent = t; e.className = `st ${k}`; };
  foot.querySelector('button').addEventListener('click', async ev => {
    const b = ev.currentTarget;
    const nums = [...pn.querySelectorAll('input[data-ph]:checked')].map(x => x.dataset.ph)
      .concat($('#cpw-no').value.split(/[,;]+/).map(x => x.replace(/\D/g, '')).filter(x => x.length >= 10));
    if (!nums.length && !picked.size) { say('Tick a number, write one, or pick a chat / group.', 'err'); return; }
    b.disabled = true;
    try {
      say('Finding the numbers on WhatsApp…');
      const jids = new Set(picked), bad = [];
      for (const ph of nums) {
        try { jids.add((await axios.post('/api/whatsapp/number', { phone: ph })).data.jid); }
        catch (e2) { bad.push(e2.response?.data?.error || `+${ph}: not found`); }
      }
      if (!jids.size) { say(bad.join(' '), 'err'); b.disabled = false; return; }
      say('Making the PDF…');
      const noSign = signed && pn.querySelector('input[name="cpw-sg"]:checked')?.value === 'without';
      const blob = await makePdf(noSign);
      const name = `${($('.att input').value || docName).trim() || docName}.pdf`;
      let ok = 0; const fail = [...bad];
      for (const jid of jids) {
        say(`Sending ${ok + 1} of ${jids.size}…`);
        const fd = new FormData();
        fd.append('jid', jid); fd.append('caption', $('#cpw-msg').value);
        fd.append('file', new File([blob], name, { type: 'application/pdf' }));
        try { await axios.post('/api/whatsapp/send-file', fd); ok += 1; }
        catch (e3) { fail.push(e3.response?.data?.error || 'Could not send.'); }
      }
      say(ok ? `Sent to ${ok} chat${ok > 1 ? 's' : ''}.${fail.length ? ` Not sent: ${fail.join(' ')}` : ''}` : fail.join(' '), ok && !fail.length ? 'ok' : 'err');
      if (ok) b.textContent = 'Sent ✓';
      if (!ok || fail.length) b.disabled = false;
    } catch (e4) { say(e4.response?.data?.error || e4.message || 'Could not send.', 'err'); b.disabled = false; }
  });
}

/* products for an e-mail subject: "A, B + 3 more" */
export const prodText = names => { const l = names.map(x => String(x || '').trim()).filter(Boolean); return l.length ? l.slice(0, 2).join(', ') + (l.length > 2 ? ` + ${l.length - 2} more` : '') : ''; };

/* ── e-signatures on a print ──
   opts.sign = { type, id, perm }: who signed this document (prepared / reviewed / approved) — each signature image is
   put above its label on the page ("Prepared By", "Verified / Checked / Reviewed By", "Authorised Signatory"). */
const SIGN_ROLES = [
  ['prepared', 'Prepared by', /^\s*(prepared|created|made)\s*by\s*:?\s*$/i],
  ['reviewed', 'Reviewed / verified by', /^\s*(verified|checked|reviewed)\s*by\s*:?\s*$/i],
  ['approved', 'Approved (authorised signatory)', /^\s*(authori[sz]ed\s+signatory|approved\s+by)\s*:?\s*$/i],
];
const SIG_CSS = `
/* each signature column: the signature (fitted) · the label · the name in bold · the date — all three columns the same size */
.esig-i { display:flex !important; align-items:flex-end; justify-content:center; height:22mm; margin:0 0 2px; }
.esig-i img { display:block; max-height:22mm; max-width:100%; object-fit:contain; }
.esig-n { display:block !important; font:bold 8.6pt Arial, sans-serif !important; color:#000 !important; margin-top:2px; min-height:11pt; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.esig-d { display:block !important; font:normal 7.6pt Arial, sans-serif !important; color:#000 !important; min-height:9pt; }
.sig .row3 b, .sg .tri span { display:flex !important; flex-direction:column; justify-content:flex-end; text-align:center; flex:1 1 0; min-width:0; }`;
const sdmy = v => { const x = new Date(v); return isNaN(x) ? '' : `${String(x.getDate()).padStart(2, '0')}-${String(x.getMonth() + 1).padStart(2, '0')}-${x.getFullYear()}`; };
export async function loadSigns(sign) {
  if (!sign?.type || !sign?.id) return {};
  try { return (await axios.get('/api/sign/doc', { params: { type: sign.type, id: sign.id } })).data || {}; } catch { return {}; }
}
/* A page stretched to exactly one A4 (its blank #fillrow under the goods) can get taller when signatures go in (the
   signature, name and date in the signature boxes) — which would push the footer on to a second page. So the blank row
   gives back exactly what the page grew by — measured, not guessed: a page whose signature boxes have a fixed height
   (Sales Order, PO…) does not grow, and its blank row stays as it is (it used to shrink and leave the page short). */
const SIGN_ADD_PX = 135;   // only when the page cannot be measured (not laid out): 22 mm signature + name + date lines
function fillCells(doc) {
  if (doc.body && doc.body.dataset.signRoom) return null;   // the page keeps a fixed space for signatures (Delivery Challan)
  const fill = doc.getElementById('fillrow'); if (!fill) return null;
  const tds = [...fill.querySelectorAll('td')]; if (!tds.length) return null;
  if (!tds[0].dataset.fillH) {
    const h = parseFloat(tds[0].style.height);
    if (!h) return null;   // not stretched to the page — nothing to give back
    tds.forEach(td => { td.dataset.fillH = String(h); });
  }
  return tds;
}
const usedH = doc => { const b = doc.body; if (!b) return 0; const r = b.getBoundingClientRect(); return r.height ? b.scrollHeight : 0; };
function withRefit(doc, signed, put) {
  let tds = null;
  try { tds = fillCells(doc); } catch { tds = null; }
  if (!tds) { put(); return; }
  const orig = parseFloat(tds[0].dataset.fillH);
  tds.forEach(td => { td.style.height = `${orig}px`; });
  const before = usedH(doc);
  put();
  if (!signed) return;
  const after = usedH(doc);
  const z = parseFloat(tds[0].closest('body > *')?.style.zoom) || 1;   // a page shrunk to fit one page measures smaller
  const grow = before && after ? Math.max(0, after - before) / z : SIGN_ADD_PX;
  if (grow) tds.forEach(td => { td.style.height = `${Math.max(30, orig - grow)}px`; });
}
export function applySigns(doc, signs) {
  try {
    const any = SIGN_ROLES.some(([role]) => signs?.[role]?.img);
    withRefit(doc, any, () => {
      doc.querySelectorAll('.esig, .esig-i, .esig-n, .esig-d').forEach(e => e.remove());
      doc.querySelectorAll('[data-esig-wrap]').forEach(e => e.removeAttribute('data-esig-wrap'));
      if (!any) return;
      if (!doc.getElementById('esig-css')) { const st = doc.createElement('style'); st.id = 'esig-css'; st.textContent = SIG_CSS; doc.head.appendChild(st); }
      const labels = [...doc.body.querySelectorAll('b, span, div, td, p, strong, th')].filter(e => !e.children.length);
      SIGN_ROLES.forEach(([role, , rx]) => {
        const s = signs?.[role] && signs[role].img ? signs[role] : null;
        labels.filter(e => rx.test(e.textContent || '')).forEach(el => {
          // signed or not, every column gets the same parts so the three boxes are the same size
          const top = doc.createElement('span'); top.className = 'esig-i';
          if (s) { const img = doc.createElement('img'); img.src = s.img; img.alt = ''; top.appendChild(img); }
          const nm = doc.createElement('span'); nm.className = 'esig-n'; nm.textContent = s ? s.name : '\u00a0';
          const dt = doc.createElement('span'); dt.className = 'esig-d'; dt.textContent = s && s.at ? sdmy(s.at) : '\u00a0';
          el.insertBefore(top, el.firstChild); el.appendChild(nm); el.appendChild(dt);
          el.setAttribute('data-esig-wrap', '1');
        });
      });
    });
  } catch { /* the page as it is */ }
}
/* a page (html text) with the signatures put in — for PDFs made on the server */
export async function signHtml(html, sign) {
  const signs = await loadSigns(sign);
  if (!Object.keys(signs).length) return html;
  // laid out in a hidden A4-wide frame, so the blank row gives back exactly what the signatures add
  const fr = document.createElement('iframe');
  fr.setAttribute('aria-hidden', 'true');
  fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0;visibility:hidden';
  document.body.appendChild(fr);
  try {
    await new Promise(res => { fr.onload = res; fr.srcdoc = String(html); setTimeout(res, 4000); });
    const d = fr.contentDocument;
    await Promise.all([...d.images].filter(i => !i.complete).map(i => new Promise(r => { i.onload = r; i.onerror = r; setTimeout(r, 2000); })));
    applySigns(d, signs);
    await Promise.all([...d.images].filter(i => !i.complete).map(i => new Promise(r => { i.onload = r; i.onerror = r; setTimeout(r, 2000); })));
    applySigns(d, signs);   // again, now that the signature pictures have their size
    return '<!DOCTYPE html>' + d.documentElement.outerHTML;
  } catch {
    const d = new DOMParser().parseFromString(String(html), 'text/html');
    applySigns(d, signs);
    return '<!DOCTYPE html>' + d.documentElement.outerHTML;
  } finally { fr.remove(); }
}
const SIGN_CSS = `
.cpq { position:absolute; inset:0; z-index:8; display:flex; align-items:center; justify-content:center; background:rgba(16,24,40,.35); }
.cpq .w { width:340px; max-width:calc(100% - 32px); background:#fff; border-radius:12px; padding:18px; box-shadow:0 18px 40px rgba(16,24,40,.3); font:13px Inter, Arial, sans-serif; color:#101828; }
.cpq b { display:block; font-size:15px; }
.cpq small { display:block; margin-top:4px; color:#475467; font-size:13px; }
.cpq .b { display:flex; flex-wrap:wrap; gap:8px; margin-top:14px; }
.cpq button { height:34px; padding:0 14px; border-radius:8px; border:1px solid #D0D5DD; background:#fff; color:#101828; font:600 13px Inter, Arial, sans-serif; cursor:pointer; }
.cpq button.pri { background:#03444f; border-color:#03444f; color:#fff; }
.cpq button.gh { border-color:transparent; color:#667085; margin-left:auto; }
.cpq button:hover { filter:brightness(.96); }
.cps { position:absolute; right:12px; top:46px; z-index:6; width:330px; background:#fff; border:1px solid #DCE6E8; border-radius:10px; box-shadow:0 14px 34px rgba(16,24,40,.22); padding:10px; font:13px Inter, Arial, sans-serif; color:#101828; }
.cps h4 { margin:2px 4px 8px; font-size:13px; }
.cps .r { display:flex; align-items:center; gap:10px; padding:8px; border-radius:8px; }
.cps .r + .r { border-top:1px solid #EEF2F3; }
.cps .r .t { flex:1; min-width:0; } .cps .r .t b { display:block; font-size:12.5px; } .cps .r .t small { display:block; font-size:11.5px; color:#667085; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.cps .r .t small.ok { color:#067647; font-weight:600; }
.cps .r img { height:26px; max-width:70px; object-fit:contain; }
.cps button { border:1px solid #03444f; background:#03444f; color:#fff; font:600 12px Inter, Arial, sans-serif; padding:5px 10px; border-radius:6px; cursor:pointer; white-space:nowrap; }
.cps button.gh { background:#fff; color:#B42318; border-color:#F3C3BE; }
.cps button:disabled { opacity:.5; cursor:default; }
.cps .m { margin:6px 4px 2px; font-size:11.5px; color:#667085; } .cps .m.err { color:#B42318; }
.cps .m a { color:#03444f; font-weight:600; }
.cps .pg { margin-top:6px; padding:10px 8px 4px; border-top:1px solid #EEF2F3; }
.cps .pg > b { display:block; font-size:12.5px; }
.cps .plc { width:100%; padding:8px !important; font-size:12.5px !important; } .cps .pg > small { display:block; font-size:11px; color:#667085; margin:2px 0 8px; }
.cps .pgr { display:flex; align-items:center; gap:8px; margin-bottom:8px; font-size:12.5px; }
.cps .pgr label { display:inline-flex; align-items:center; gap:4px; cursor:pointer; white-space:nowrap; }
.cps .pgr input[type=text], .cps .pgr select { flex:1; min-width:0; height:30px; border:1px solid #C9D7DA; border-radius:6px; padding:0 8px; font:12.5px Inter, Arial, sans-serif; }
.cps .pgr input:disabled { background:#F2F4F7; }
.cps .st { display:flex; align-items:center; gap:8px; font-size:11.5px; color:#067647; font-weight:600; padding:4px 0; } .cps .st span { flex:1; }
.cpb { position:absolute; inset:0; z-index:5; background:rgba(255,255,255,.55); display:grid; place-items:center; backdrop-filter:blur(1px); }
.cpb .w { width:min(380px, 86%); background:#fff; border:1px solid #CFD8DC; border-radius:8px; padding:16px 18px; box-shadow:0 12px 30px rgba(16,24,40,.22); font:13px Inter, Arial, sans-serif; }
.cpb .w b { display:block; color:#101828; margin-bottom:10px; } .cpb .w small { display:block; margin-top:8px; color:#667085; font-size:11.5px; }
/* a Windows 7 style progress bar: green, glossy, moving shine */
.cpb .bar { position:relative; height:16px; border:1px solid #8E8F8F; border-radius:3px; background:linear-gradient(#F3F3F3, #DCDCDC); overflow:hidden; box-shadow:inset 0 1px 2px rgba(0,0,0,.15); }
.cpb .bar i { position:absolute; inset:0; background:linear-gradient(#6FE36B, #2DB52A 48%, #10A00E 52%, #3CC738); }
.cpb .bar i::after { content:''; position:absolute; top:0; bottom:0; width:40%; left:-40%; background:linear-gradient(90deg, transparent, rgba(255,255,255,.75), transparent); animation:cpbsh 1.4s linear infinite; }
@keyframes cpbsh { to { left:110%; } }`;

/* ── place signatures by clicking on the pages of the PDF (client PO, drawings…: their sign spaces differ page to page) ── */
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const loadPdfJs = () => (window.pdfjsLib ? Promise.resolve(window.pdfjsLib) : new Promise((res, rej) => {
  const sc = document.createElement('script'); sc.src = PDFJS + 'pdf.min.js';
  sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; res(window.pdfjsLib); };
  sc.onerror = () => rej(new Error('The page viewer could not load — check the internet connection.'));
  document.head.appendChild(sc);
}));
const PLACE_CSS = `
.cpp { position:absolute; inset:0; z-index:7; background:#525659; display:flex; flex-direction:column; font:13px Inter, Arial, sans-serif; }
.cpp-t { display:flex; align-items:center; gap:12px; padding:9px 14px; background:#fff; border-bottom:1px solid #DCE6E8; flex-wrap:wrap; }
.cpp-t .h { flex:1; min-width:220px; } .cpp-t .h b { display:block; font-size:13.5px; color:#101828; } .cpp-t .h small { color:#667085; font-size:12px; }
.cpp-t label { display:inline-flex; align-items:center; gap:6px; font-size:12.5px; color:#344054; }
.cpp-t input[type=range] { width:120px; accent-color:#03444f; }
.cpp-t button { border:1px solid #C9D7DA; background:#fff; color:#03444f; font:600 12.5px Inter, Arial, sans-serif; padding:7px 12px; border-radius:6px; cursor:pointer; }
.cpp-t button.pri { background:#03444f; color:#fff; border-color:#03444f; } .cpp-t button:disabled { opacity:.5; cursor:default; }
.cpp-b { flex:1; overflow:auto; padding:18px 0 40px; }
.cpp-p { position:relative; margin:0 auto 18px; background:#fff; box-shadow:0 2px 10px rgba(0,0,0,.35); cursor:crosshair; }
.cpp-p canvas { display:block; width:100%; height:auto; }
.cpp-p .no { position:absolute; left:-2px; top:-24px; color:#E4E7EC; font-size:12px; }
.cpp-m { position:absolute; border:1.5px dashed #2A9DAA; background:rgba(42,157,170,.06); cursor:move; text-align:center; touch-action:none; }
.cpp-m img { display:block; width:100%; height:auto; pointer-events:none; }
.cpp-m b { display:block; font:bold 10px Arial, sans-serif; color:#000; white-space:nowrap; overflow:hidden; } .cpp-m i { display:block; font:normal 9px Arial, sans-serif; color:#000; font-style:normal; }
.cpp-m .x { position:absolute; right:-10px; top:-10px; width:20px; height:20px; border-radius:50%; border:0; background:#B42318; color:#fff; font-size:13px; line-height:20px; cursor:pointer; padding:0; }
.cpp-msg { color:#fff; text-align:center; padding:40px; }`;

function openPlacer(box, opts, sigUrl, onSave) {
  box.querySelector('.cpp')?.remove();
  const main = box.querySelector('.cpv-main');
  const el = document.createElement('div'); el.className = 'cpp';
  el.innerHTML = `<div class="cpp-t"><div class="h"><b>Click on a page where you want to sign</b><small>Drag a signature to move it · × to remove it · each page can have its own place</small></div>
    <label>Size <input type="range" min="10" max="40" value="22" aria-label="Signature size"></label>
    <button type="button" data-p="all" disabled>Same place on all pages</button>
    <span class="cnt" style="font-size:12.5px;color:#475467">0 places</span>
    <button type="button" data-p="cancel">Cancel</button><button type="button" class="pri" data-p="save" disabled>Sign</button></div>
    <div class="cpp-b"><div class="cpp-msg">Opening the pages…</div></div>`;
  main.appendChild(el);
  const body = el.querySelector('.cpp-b'), size = el.querySelector('input[type=range]');
  const today = sdmy(new Date()), myName = opts.__me?.name || '';
  let marks = [], pageEls = [], ratio = 0.5, last = null;
  const img = new Image(); img.onload = () => { ratio = img.naturalHeight / img.naturalWidth || 0.5; }; img.src = sigUrl;
  const count = () => { el.querySelector('.cnt').textContent = `${marks.length} place${marks.length === 1 ? '' : 's'}`; el.querySelector('[data-p=save]').disabled = !marks.length; el.querySelector('[data-p=all]').disabled = !last || pageEls.length < 2; };
  const draw = () => {
    pageEls.forEach(p => p.querySelectorAll('.cpp-m').forEach(m => m.remove()));
    marks.forEach((m, i) => {
      const pg = pageEls[m.page - 1]; if (!pg) return;
      const d = document.createElement('div'); d.className = 'cpp-m';
      d.style.left = `${m.x * 100}%`; d.style.top = `${m.y * 100}%`; d.style.width = `${m.w * 100}%`;
      d.innerHTML = `<img src="${sigUrl}" alt=""><b>${myName}</b><i>${today}</i><button type="button" class="x" aria-label="Remove">×</button>`;
      d.querySelector('.x').addEventListener('click', e => { e.stopPropagation(); marks.splice(i, 1); if (last === m) last = marks[marks.length - 1] || null; draw(); count(); });
      d.addEventListener('pointerdown', e => {
        if (e.target.closest('.x')) return;
        e.preventDefault(); e.stopPropagation(); d.setPointerCapture(e.pointerId);
        const r = pg.getBoundingClientRect(), sx = e.clientX, sy = e.clientY, ox = m.x, oy = m.y;
        const mv = ev => { m.x = Math.min(1 - m.w, Math.max(0, ox + (ev.clientX - sx) / r.width)); m.y = Math.min(0.97, Math.max(0, oy + (ev.clientY - sy) / r.height)); d.style.left = `${m.x * 100}%`; d.style.top = `${m.y * 100}%`; };
        const up = () => { d.removeEventListener('pointermove', mv); d.removeEventListener('pointerup', up); last = m; count(); };
        d.addEventListener('pointermove', mv); d.addEventListener('pointerup', up);
      });
      pg.appendChild(d);
    });
  };
  size.addEventListener('input', () => { const w = +size.value / 100; marks.forEach(m => { m.w = w; m.x = Math.min(m.x, 1 - w); }); draw(); });
  el.addEventListener('click', async e => {
    const b = e.target.closest('button[data-p]'); if (!b) return;
    if (b.dataset.p === 'cancel') { el.remove(); return; }
    if (b.dataset.p === 'all' && last) {
      pageEls.forEach((_, i) => { if (!marks.some(m => m.page === i + 1 && Math.abs(m.x - last.x) < 0.02 && Math.abs(m.y - last.y) < 0.02)) marks.push({ ...last, page: i + 1 }); });
      draw(); count(); return;
    }
    if (b.dataset.p === 'save') { b.disabled = true; const ok = await onSave(marks.map(m => ({ page: m.page, x: m.x, y: m.y, w: m.w }))); if (ok) el.remove(); else b.disabled = false; }
  });
  (async () => {
    try {
      const lib = await loadPdfJs();
      const data = new Uint8Array(await (await fetch(opts.pdfUrl)).arrayBuffer());
      const doc = await lib.getDocument({ data }).promise;
      body.innerHTML = '';
      const W = Math.min(860, body.clientWidth - 60);
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n), vp0 = page.getViewport({ scale: 1 }), sc = (W / vp0.width) * (window.devicePixelRatio || 1);
        const vp = page.getViewport({ scale: sc });
        const wrap = document.createElement('div'); wrap.className = 'cpp-p'; wrap.style.width = `${W}px`; wrap.style.marginTop = '26px';
        const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
        wrap.innerHTML = `<span class="no">Page ${n} of ${doc.numPages}</span>`; wrap.appendChild(cv); body.appendChild(wrap);
        await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
        // eslint-disable-next-line no-loop-func -- the click uses the current size / last mark on purpose
        wrap.addEventListener('click', ev => {
          if (ev.target.closest('.cpp-m')) return;
          const r = wrap.getBoundingClientRect(), w = +size.value / 100;
          const fx = (ev.clientX - r.left) / r.width, fy = (ev.clientY - r.top) / r.height;
          const hFrac = (w * r.width * ratio) / r.height;
          const m = { page: n, w, x: Math.min(1 - w, Math.max(0, fx - w / 2)), y: Math.min(0.97, Math.max(0, fy - hFrac / 2)) };
          marks.push(m); last = m; draw(); count();
        });
        pageEls.push(wrap);
      }
      count();
    } catch (err) { body.innerHTML = `<div class="cpp-msg">${err.message || 'The pages could not be opened.'}</div>`; }
  })();
}

/* opts: { html } for a page, or { pdfUrl, fileName } for a ready PDF.
   { to } fills the e-mail address · { mail: { subject, message, summary } } the e-mail · { sign: { type, id, perm } } e-signatures
   · { rebuild } (PDF made on the server) makes it again after signing — shown in place with a progress bar */
export function openPreview(title, opts) {
  printBusyDone();   // the "Preparing to print" window
  document.getElementById('cpv-root')?.remove();
  if (!document.getElementById('cpv-css')) { const s = document.createElement('style'); s.id = 'cpv-css'; s.textContent = PV_CSS + MAIL_CSS + SIGN_CSS + PLACE_CSS; document.head.appendChild(s); }
  if (opts.html) opts = { ...opts, html: withTeal(opts.html) };
  const ov = document.createElement('div'); ov.id = 'cpv-root'; ov.className = 'cpv-ov';
  ov.innerHTML = `<div class="cpv" role="dialog" aria-modal="true" aria-label="Print preview"><div class="cpv-bar"><b></b>
    ${(opts.toggles || []).map((t, i) => `<label class="cpv-tg" title="Show or hide on this document (remembered)"><input type="checkbox" data-tg="${i}" ${t.on ? 'checked' : ''}> ${t.label}</label>`).join('')}${opts.html ? '<button type="button" data-a="zoom" title="See the whole page / read at full size">100%</button>' : ''}${opts.sign ? '<button type="button" data-a="sign">✍ Sign</button>' : ''}<button type="button" class="ic" data-a="mail" title="Email" aria-label="Email"><svg width="20" height="16" viewBox="0 0 52 42" aria-hidden="true"><path fill="#4285F4" d="M3.6 42h8.4V21.6L0 12.6v25.8C0 40.4 1.6 42 3.6 42z"/><path fill="#34A853" d="M40 42h8.4c2 0 3.6-1.6 3.6-3.6V12.6l-12 9z"/><path fill="#FBBC04" d="M40 6v15.6l12-9V7.8c0-4.4-5-7-8.6-4.3z"/><path fill="#EA4335" d="M12 21.6V6l14 10.5L40 6v15.6L26 32.1z"/><path fill="#C5221F" d="M0 7.8v4.8l12 9V6L8.6 3.5C5 .8 0 3.4 0 7.8z"/></svg></button><button type="button" class="ic" data-a="wa" title="WhatsApp" aria-label="Send on WhatsApp"><svg class="wa-ic" width="20" height="20" viewBox="0 0 32 32" aria-hidden="true"><path fill="#25D366" d="M16 2.7C8.7 2.7 2.8 8.6 2.8 15.9c0 2.3.6 4.6 1.8 6.6L2.7 29.3l7-1.8c1.9 1 4.1 1.6 6.3 1.6 7.3 0 13.2-5.9 13.2-13.2S23.3 2.7 16 2.7z"/><path fill="#fff" d="M23.4 19.3c-.3-.2-1.9-.9-2.2-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.3.3-.6.1-.2.1-.4 0-.6-.1-.2-.7-1.8-1-2.4-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.8s1.2 3.2 1.4 3.5c.2.2 2.4 3.6 5.7 5 .8.3 1.4.5 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.1-.3-.2-.6-.4z"/></svg></button><button type="button" class="ic" data-a="save" title="Save PDF" aria-label="Save PDF"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M6 1.5h9.5L21 7v15.5H6z"/><path fill="#F3B4B5" d="M15.5 1.5V7H21z"/><rect x="2.5" y="11" width="16" height="8.5" rx="1.6" fill="#E5252A"/><text x="10.5" y="17.6" font-size="6.4" font-weight="700" text-anchor="middle" fill="#fff" font-family="Arial, sans-serif">PDF</text></svg></button><button type="button" class="pri ic" data-a="print" title="Print" aria-label="Print"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg></button><button type="button" class="x" data-a="close" aria-label="Close">×</button></div>
    <div class="cpv-main"><iframe title="Preview"></iframe></div></div>`;
  const docTitle = title || titleOf(opts.html);
  let signsP = loadSigns(opts.sign);
  ov.querySelector('b').textContent = docTitle;
  document.body.appendChild(ov);
  const fr = ov.querySelector('iframe'), box = ov.querySelector('.cpv');
  /* on screen the whole A4 page is shown at once (a ready PDF opens page-fit); "100%" reads it at full size.
     Screen only — the print and the PDF are not changed. */
  let fit = true;
  const fitView = () => {
    try {
      const d = fr.contentDocument; if (!d || !d.body) return;
      let st = d.getElementById('cpv-view'); if (!st) { st = d.createElement('style'); st.id = 'cpv-view'; d.head.appendChild(st); }
      st.textContent = '';
      const land = /size:\s*A4\s+landscape/i.test(opts.html || '');
      const pr = d.createElement('div'); pr.style.cssText = `position:absolute;visibility:hidden;width:${land ? 297 : 210}mm;height:${land ? 210 : 297}mm`;
      d.body.appendChild(pr); const r = pr.getBoundingClientRect(); pr.remove();
      const z = Math.min(1, (fr.clientHeight - 30) / r.height, (fr.clientWidth - 40) / r.width);
      if (fit && z < 1) st.textContent = `@media screen { html { zoom:${Math.floor(z * 1000) / 1000}; } }`;
      const zb = ov.querySelector('[data-a="zoom"]'); if (zb) { zb.textContent = fit ? '100%' : 'Fit page'; zb.style.display = z < 1 ? '' : 'none'; }
    } catch { /* shown as is */ }
  };
  if (opts.html) {
    fr.onload = () => {
      try {
        const d = fr.contentDocument, land = /size:\s*A4\s+landscape/i.test(opts.html), st = d.createElement('style');
        st.textContent = sheetCss(land); d.head.appendChild(st);
        if (!land) setTimeout(() => { fillPages(d); fitOne(d, opts.html); fitView(); }, 60);   // after the fonts / logo are laid out
        else setTimeout(fitView, 60);
        // a page with signature boxes but no document id given: sign it under its title (each document has its own)
        if (!opts.sign && SIGN_ROLES.some(([, , rx]) => [...d.body.querySelectorAll('b, span, div, td, p, strong, th')].some(e => !e.children.length && rx.test(e.textContent || '')))) {
          opts.sign = { type: 'print', id: String(docTitle).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) };
          signsP = loadSigns(opts.sign);
          if (!ov.querySelector('[data-a="sign"]')) { const b = document.createElement('button'); b.type = 'button'; b.dataset.a = 'sign'; b.textContent = '✍ Sign'; ov.querySelector('[data-a="mail"]').before(b); }
        }
        signsP.then(sg => applySigns(d, sg));
      } catch { /* shown as is */ }
    };
    fr.srcdoc = opts.html;
  } else fr.src = opts.pdfUrl + '#view=Fit';
  const msg = t => { let m = ov.querySelector('.cpv-msg'); if (!m) { m = document.createElement('div'); m.className = 'cpv-msg'; box.insertBefore(m, box.querySelector('.cpv-main')); } m.textContent = t; };
  const close = () => { ov.remove(); document.removeEventListener('keydown', key); if (opts.pdfUrl) URL.revokeObjectURL(opts.pdfUrl); };
  const key = e => {
    if (e.key !== 'Escape') return;
    const q = ov.querySelector('.cpq'); if (q) { q.querySelector('[data-q="cancel"]').click(); return; }
    if (!ov.querySelector('.cpm')) close();
  };
  document.addEventListener('keydown', key);
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  // a show / hide option of the document (e.g. HSN summary): remembered, and the document is made again
  ov.querySelectorAll('input[data-tg]').forEach(cb => cb.addEventListener('change', () => {
    const t = opts.toggles[Number(cb.dataset.tg)];
    t.set(cb.checked);
    if (opts.reprint) { close(); opts.reprint(); }
  }));
  const pageHtml = () => { try { return '<!DOCTYPE html>' + fr.contentDocument.documentElement.outerHTML; } catch { return opts.html; } };
  /* is anything signed on this document? (page: the signatures on it · PDF made here: its signatures / signed pages) */
  const hasSign = async () => {
    if (opts.html) { await signsP; try { return !!fr.contentDocument.querySelector('.esig-i img'); } catch { return false; } }
    if (!opts.rebuild) return false;   // a ready PDF that cannot be made again without signatures
    const all = await Promise.all((opts.signs && opts.signs.length ? opts.signs : [opts.sign]).map(loadSigns));
    return all.some(sg => SIGN_ROLES.some(([r]) => sg?.[r]?.img) || (sg?.stamps || []).length > 0);
  };
  /* → false: with the signature · true: without · null: cancelled. Not signed → no question. */
  const askSign = async verb => {
    if (!(await hasSign())) return false;
    return new Promise(res => {
      const q = document.createElement('div'); q.className = 'cpq';
      q.innerHTML = `<div class="w" role="dialog" aria-modal="true" aria-label="With or without signature"><b>This document is signed</b>
        <small>${verb} it with the signature or without it?</small>
        <div class="b"><button type="button" class="pri" data-q="with">With signature</button><button type="button" data-q="without">Without signature</button><button type="button" class="gh" data-q="cancel">Cancel</button></div></div>`;
      box.appendChild(q);
      q.addEventListener('click', ev => { const k = ev.target.closest('button[data-q]')?.dataset.q; if (!k) return; q.remove(); res(k === 'cancel' ? null : k === 'without'); });
      q.addEventListener('mousedown', ev => { if (ev.target === q) { q.remove(); res(null); } });
      q.querySelector('.pri').focus();
    });
  };
  /* the PDF without signatures (made once, then kept) */
  let plain = null;
  const plainPdf = async () => {
    if (plain) return plain;
    msg('Making the copy without signature…');
    try { plain = await opts.rebuild({ noSign: true }); } finally { box.querySelector('.cpv-msg')?.remove(); }
    return plain;
  };
  /* print a PDF from a hidden frame (the preview stays as it is) */
  const printBlob = blob => {
    const u = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
    const pf = document.createElement('iframe'); pf.setAttribute('aria-hidden', 'true');
    pf.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    pf.onload = () => setTimeout(() => { try { pf.contentWindow.focus(); pf.contentWindow.print(); } catch { window.open(u); } }, 300);
    pf.src = u; document.body.appendChild(pf);
    setTimeout(() => { pf.remove(); URL.revokeObjectURL(u); }, 120000);
  };
  /* the page with its signatures taken off for a moment (put back right after) */
  const withoutSigns = async run => {
    const d = fr.contentDocument, sg = await signsP;
    applySigns(d, {});
    try { return await run(); } finally { setTimeout(() => { try { applySigns(d, sg); } catch { /* frame gone */ } }, 1500); }
  };
  const doPrint = async noSign => {
    if (!noSign) { fr.contentWindow.focus(); fr.contentWindow.print(); return; }
    if (opts.html) { await withoutSigns(() => { fr.contentWindow.focus(); fr.contentWindow.print(); }); return; }
    try { printBlob(await plainPdf()); } catch { msg('Could not make the copy without signature.'); }
  };
  const makePdf = async noSign => {
    if (!opts.html) return noSign ? plainPdf() : (await fetch(opts.pdfUrl)).blob();
    const html = noSign ? await withoutSigns(async () => pageHtml()) : pageHtml();
    return (await axios.post('/api/print-merge', { htmls: [html] }, { responseType: 'blob' })).data;
  };
  const doSave = async (noSign, btn) => {
    const name = `${docBase(opts, ov.querySelector('b').textContent)}.pdf`;
    if (!opts.html) {
      try { saveBlob(noSign ? await plainPdf() : await (await fetch(opts.pdfUrl)).blob(), name); } catch { msg('Could not make the copy without signature.'); }
      return;
    }
    const icon = btn.innerHTML; btn.disabled = true; btn.textContent = '…'; btn.title = 'Making PDF…';
    try {
      const html = noSign ? await withoutSigns(async () => pageHtml()) : pageHtml();
      const r = await axios.post('/api/print-merge', { htmls: [html] }, { responseType: 'blob' });
      saveBlob(r.data, name);
    } catch {
      msg('Could not make the PDF here — in the print window choose "Save as PDF" as the printer.');
      await doPrint(noSign);
    } finally { btn.disabled = false; btn.innerHTML = icon; btn.title = 'Save PDF'; }
  };
  ov.addEventListener('click', async e => {
    const a = e.target.closest('.cpv-bar button')?.dataset.a;
    if (a === 'close') close();
    if (a === 'zoom') { fit = !fit; fitView(); }
    if (a === 'print' || a === 'save') {
      if (ov.querySelector('.cpq')) return;
      const noSign = await askSign(a === 'save' ? 'Save the PDF' : 'Print');
      if (noSign === null) return;
      if (a === 'print' && !isAppMode()) await doPrint(noSign);
      else await doSave(noSign, ov.querySelector('.cpv-bar [data-a="save"]'));   // the app: Print gives a PDF to share
      return;
    }
    if (a === 'sign') {
      if (box.querySelector('.cps')) { box.querySelector('.cps').remove(); return; }
      const pn = document.createElement('div'); pn.className = 'cps'; box.appendChild(pn);
      let me = null;
      const pdfMode = !opts.html && !!opts.rebuild;
      const docs = opts.signs && opts.signs.length > 1 ? opts.signs : null;   // e.g. delivery challan + tax invoice in one PDF
      let target = opts.sign;
      const draw = async (note, err) => {
        const [sg, mine] = await Promise.all([signsP, me || (me = axios.get('/api/sign/my').then(r => r.data).catch(() => ({})))]);
        const stamps = sg.stamps || [];
        pn.innerHTML = `<h4>Sign this document</h4>${docs ? `<div class="pgr"><select class="doc" aria-label="Document to sign">${docs.map((x, i) => `<option value="${i}" ${x.id === target.id && x.type === target.type ? 'selected' : ''}>${x.label || `${x.type} ${x.id}`}</option>`).join('')}</select></div>` : ''}${SIGN_ROLES.map(([r, label]) => { const s = sg[r]; return `<div class="r"><div class="t"><b>${label}</b>${s ? `<small class="ok">✓ ${s.name} · ${sdmy(s.at)}</small>` : '<small>Not signed</small>'}</div>
          ${s && s.img ? `<img src="${s.img}" alt="">` : ''}${s ? `<button type="button" class="gh" data-sg="del" data-r="${r}">Remove</button>` : `<button type="button" data-sg="add" data-r="${r}" ${mine?.has ? '' : 'disabled'}>Sign</button>`}</div>`; }).join('')}
          ${pdfMode ? `<div class="pg"><b>Sign pages of this PDF</b><small>The order and the files uploaded with it (client PO, drawings…).</small>
            <button type="button" class="plc" data-sg="place" ${mine?.has ? '' : 'disabled'}>🖊 Place by clicking on the pages…</button>
            <small style="margin:8px 0 6px">Or the same corner on many pages:</small>
            <div class="pgr"><label><input type="radio" name="cps-pg" value="all" checked> All pages</label><label><input type="radio" name="cps-pg" value="some"> Pages</label>
              <input type="text" class="pgs" placeholder="e.g. 2-4, 6" disabled></div>
            <div class="pgr"><select class="pos" aria-label="Where on the page"><option value="br">Bottom right</option><option value="bc">Bottom centre</option><option value="bl">Bottom left</option></select>
              <button type="button" data-sg="stamp" ${mine?.has ? '' : 'disabled'}>Sign pages</button></div>
            ${stamps.map(st => `<div class="st"><span>✓ ${st.name} · ${st.pos === 'xy' ? `page ${st.pages} · placed` : `pages ${st.pages === 'all' ? 'all' : st.pages} · ${({ br: 'bottom right', bc: 'bottom centre', bl: 'bottom left' })[st.pos] || ''}`}</span><button type="button" class="gh" data-sg="unstamp" data-sid="${st.sid}">Remove</button></div>`).join('')}
          </div>` : ''}
          <div class="m ${err ? 'err' : ''}">${note || (mine?.has ? 'Your saved signature is used.' : 'Add your signature first: <a href="/beta/profile?tab=signature">My Profile → Signature</a>.')}</div>`;
        pn.querySelector('select.doc')?.addEventListener('change', e => { target = docs[+e.target.value]; signsP = loadSigns(target); draw(); });
        pn.querySelectorAll('input[name="cps-pg"]').forEach(r => r.addEventListener('change', () => { const t = pn.querySelector('.pgs'); t.disabled = r.value !== 'some' || !r.checked; if (!t.disabled) t.focus(); }));
      };
      /* the document stays on screen while it is signed: a progress bar over it, then the page / PDF is refreshed in place */
      const busy = text => {
        const main = box.querySelector('.cpv-main');
        let b = main.querySelector('.cpb');
        if (!text) { if (b) b.remove(); return; }
        if (!b) { b = document.createElement('div'); b.className = 'cpb'; b.innerHTML = '<div class="w"><b></b><div class="bar"><i></i></div><small>Please wait — the document is updated here.</small></div>'; main.appendChild(b); }
        b.querySelector('b').textContent = text;
      };
      const refresh = async sg => {
        signsP = (act0 => (act0 ? loadSigns(target) : Promise.resolve(sg || {})))(docs);
        if (opts.html) { try { applySigns(fr.contentDocument, sg || {}); } catch { /* frame gone */ } await new Promise(r => setTimeout(r, 500)); return; }
        if (!opts.rebuild) return;
        const blob = await opts.rebuild();
        const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        await new Promise(res => { fr.onload = () => res(); fr.src = url + '#view=Fit'; setTimeout(res, 8000); });
        if (opts.pdfUrl) URL.revokeObjectURL(opts.pdfUrl);
        opts.pdfUrl = url;
      };
      pn.addEventListener('click', async ev => {
        const bt = ev.target.closest('button[data-sg]'); if (!bt) return;
        const act = bt.dataset.sg;
        if (act === 'place') {
          const mine = await me;
          opts.__me = { name: mine?.name || '' };
          pn.remove();
          openPlacer(box, opts, mine.dataUrl, async place => {
            busy('Signing the pages…');
            try { const r = await axios.post('/api/sign/stamp', { ...opts.sign, place }); await refresh(r.data); return true; }
            catch (e3) { alert(e3.response?.data?.error || 'Could not sign the pages.'); return false; }
            finally { busy(''); }
          });
          return;
        }
        let body = null;
        if (act === 'stamp') {
          const some = pn.querySelector('input[name="cps-pg"][value="some"]').checked, pages = some ? pn.querySelector('.pgs').value.trim() : 'all';
          if (some && !/^\d+(-\d+)?([,\s]+\d+(-\d+)?)*$/.test(pages)) { await draw('Write the pages like 2-4, 6.', true); return; }
          body = { pages, pos: pn.querySelector('.pos').value };
        }
        pn.querySelectorAll('button').forEach(x => { x.disabled = true; });
        busy(act === 'add' || act === 'stamp' ? 'Signing the document…' : 'Removing the signature…');
        try {
          const r = act === 'add' ? await axios.post('/api/sign/doc', { ...target, label: undefined, role: bt.dataset.r })
            : act === 'del' ? await axios.delete('/api/sign/doc', { params: { type: target.type, id: target.id, role: bt.dataset.r } })
              : act === 'stamp' ? await axios.post('/api/sign/stamp', { ...opts.sign, ...body })
                : await axios.delete('/api/sign/stamp', { params: { type: opts.sign.type, id: opts.sign.id, sid: bt.dataset.sid } });
          await refresh(r.data);
          await draw(act === 'add' || act === 'stamp' ? 'Signed — the document is updated.' : 'Removed — the document is updated.');
        } catch (e2) { await draw(e2.response?.data?.error || 'Could not sign.', true); }
        finally { busy(''); }
      });
      draw();
      return;
    }
    if (a === 'wa') {
      if (box.querySelector('.cpw')) { box.querySelector('.cpw').remove(); return; }
      waPanel(box, docTitle, opts, { makePdf, hasSign });
      return;
    }
    if (a === 'mail') {
      if (box.querySelector('.cpm:not(.cpw)')) { box.querySelector('.cpm').remove(); return; }
      mailPanel(box, async () => (!opts.html ? { pdf: await toB64(await (await fetch(opts.pdfUrl)).blob()) } : { html: pageHtml() }), docTitle, opts);
    }
  });
}

/* ── "Please wait" bar along the bottom of the open preview (Windows XP style), while more pages are being made / loaded.
   Gives back { text(t), pct(0–100 | null), fail(t), done() }: no % = the green blocks run; with % = the bar fills. ── */
const XP_CSS = `
.cxp { position:absolute; left:0; right:0; bottom:0; z-index:6; display:flex; align-items:center; gap:12px; padding:8px 14px;
  background:linear-gradient(#F5F4EA, #E3E1D2); border-top:1px solid #A9A79A; box-shadow:0 -2px 8px rgba(0,0,0,.12); font:12px Tahoma, Verdana, 'Segoe UI', sans-serif; color:#000; }
.cxp-ic { width:26px; height:26px; flex-shrink:0; display:grid; place-items:center; }
.cxp-ic svg { animation:cxpspin 2.4s steps(8) infinite; }
@keyframes cxpspin { to { transform:rotate(360deg); } }
.cxp-tx { min-width:0; flex:0 1 330px; } .cxp-tx b { display:block; font-weight:bold; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.cxp-tx small { display:block; color:#444; font-size:11px; }
.cxp-bar { position:relative; flex:1; min-width:140px; height:16px; padding:2px; border:1px solid #686868; border-radius:3px; background:#fff;
  box-shadow:inset 1px 1px 2px rgba(0,0,0,.18); overflow:hidden; }
.cxp-run { position:absolute; top:2px; bottom:2px; left:-48px; display:flex; gap:2px; animation:cxprun 1.6s linear infinite; }
.cxp-run i, .cxp-fill { background:linear-gradient(#C8F5C3, #34C629 45%, #1E9E15 55%, #5BDA4F); }
.cxp-run i { width:8px; border-radius:1px; }
@keyframes cxprun { to { left:100%; } }
.cxp-fill { position:absolute; top:2px; bottom:2px; left:2px; width:0; transition:width .3s;
  -webkit-mask:repeating-linear-gradient(90deg, #000 0 8px, transparent 8px 10px); mask:repeating-linear-gradient(90deg, #000 0 8px, transparent 8px 10px); }
.cxp.pct .cxp-run { display:none; }
.cxp-pc { width:38px; text-align:right; font-weight:bold; }
.cxp.bad { background:linear-gradient(#FFF4E5, #F6DEBF); } .cxp.bad .cxp-bar, .cxp.bad .cxp-ic svg { display:none; }
@media (prefers-reduced-motion: reduce) { .cxp-run { animation-duration:4s; } .cxp-ic svg { animation:none; } }`;
export function previewProgress(text) {
  const box = document.getElementById('cpv-root')?.querySelector('.cpv');
  const none = { text() {}, pct() {}, fail() {}, done() {} };
  if (!box) return none;
  if (!document.getElementById('cxp-css')) { const s = document.createElement('style'); s.id = 'cxp-css'; s.textContent = XP_CSS; document.head.appendChild(s); }
  box.querySelector('.cxp')?.remove();
  const el = document.createElement('div');
  el.className = 'cxp'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
  el.innerHTML = `<span class="cxp-ic"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2h10v4l-3.5 4 3.5 4v4H7v-4l3.5-4L7 6z" fill="#FFD966" stroke="#8A6D1F" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 18h6l-3-3z" fill="#C79A2B"/></svg></span>
    <div class="cxp-tx"><b></b><small>Please wait…</small></div><div class="cxp-bar"><span class="cxp-run"><i></i><i></i><i></i></span><span class="cxp-fill"></span></div><span class="cxp-pc"></span>`;
  el.querySelector('b').textContent = text;
  box.appendChild(el);
  const t0 = Date.now();
  const tick = setInterval(() => {
    if (!el.isConnected) { clearInterval(tick); return; }
    if (!el.classList.contains('bad')) el.querySelector('small').textContent = `Please wait… ${Math.round((Date.now() - t0) / 1000)} s`;
  }, 1000);
  return {
    text: t => { el.querySelector('b').textContent = t; },
    pct: p => {
      if (p == null) { el.classList.remove('pct'); el.querySelector('.cxp-pc').textContent = ''; return; }
      const v = Math.max(0, Math.min(100, Math.round(p)));
      el.classList.add('pct'); el.querySelector('.cxp-fill').style.width = `calc(${v}% - 4px)`; el.querySelector('.cxp-pc').textContent = `${v}%`;
    },
    fail: t => { el.classList.add('bad'); el.querySelector('b').textContent = t; el.querySelector('small').textContent = 'Only the first part is shown.'; clearInterval(tick); setTimeout(() => el.remove(), 8000); },
    done: () => { clearInterval(tick); el.remove(); },
  };
}

/* a hidden print frame that is already laid out (fill rows sized) → preview it */
export function previewFrame(fr, title, extra = {}) {
  const doc = fr.contentWindow.document;
  const html = '<!DOCTYPE html>' + doc.documentElement.outerHTML;
  fr.remove();
  openPreview(title || doc.title, { html, ...extra });
}
export function previewHtml(html, title, extra = {}) { openPreview(title, { html, ...extra }); }
export function previewPdf(blob, title, name, extra = {}) {
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
  openPreview(title, { pdfUrl: url, fileName: name || '', mailHtml: extra.html || '', to: extra.to, mail: extra.mail, sign: extra.sign, signs: extra.signs, rebuild: extra.rebuild });
}
/* a PDF with the page signatures saved for this document drawn on it */
export async function finalPdf(blob, sign) {
  if (!sign?.type || !sign?.id) return blob;
  try {
    const pdf = await toB64(blob instanceof Blob ? blob : new Blob([blob], { type: 'application/pdf' }));
    return (await axios.post('/api/sign/apply', { ...sign, pdf }, { responseType: 'blob' })).data;
  } catch { return blob; }
}
