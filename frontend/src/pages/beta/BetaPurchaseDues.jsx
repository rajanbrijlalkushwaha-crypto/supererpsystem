/* Beta — Purchase Dues: purchase orders (not draft / rejected) with what is paid to the vendor and what is still due.
 * One line per PO item; PO-level columns span the item lines.
 *   Taxable = qty × rate (less discount) · Other = additional charges · GST = GST on items + charges
 *   PO Value = PO total · Paid = approved + pending-approval payments for this PO · Dues = PO Value − Paid
 * Cleared POs are hidden unless "Show cleared" is ticked. FY filter on the PO date.
 * Double-click "Paid" → the payment pop-up for that PO's vendor. Double-click anywhere else on a PO → its details pop-up.
 * Tick boxes pick several POs → "Print Selected" prints only those. */
import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { printPoAdvice, jvByOrder } from './BetaDuesPrint';
import { printDuesReport } from './BetaCertPrint';
import { vendorCode, VCode } from './vendorCode';
import { EndClient, endLabel, viaWords } from './endClient';
import { Svg } from '../../components/ui/Icon';
import { DU_CSS } from './BetaDues';
import { FyFilter, fyOf, fyCounts } from './BetaSales';
import BetaPayment, { paidForPo, countsPaid } from './BetaPayment';

const n = v => parseFloat(v) || 0;
const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const PLAIN = new Intl.NumberFormat('en-IN', { useGrouping: false, maximumFractionDigits: 2 });
const num = v => PLAIN.format(Number(v) || 0);
const BIG = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const DATE_FMT = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
const fdate = d => { if (!d) return '—'; const x = new Date(d); return isNaN(x) ? String(d) : DATE_FMT.format(x); };
const dash = v => (v == null || String(v).trim() === '' ? '—' : v);
const DOT = { paid: ['C', '#16A34A', 'Cleared'], part: ['P', '#F79009', 'Part Paid'], unpaid: ['U', '#D92D20', 'Unpaid'] };

/* one PO → its item lines and money columns */
const build = (p, paid, pending) => {
  const items = (p.items || []).filter(it => it && (it.itemName || it.description)).map(it => {
    const gross = n(it.qty) * n(it.rate), taxable = gross - gross * Math.min(100, n(it.discount)) / 100, g = n(it.gstPercent ?? it.gst);
    return { name: it.itemName || it.description, qty: n(it.qty), unit: it.unit || '', rate: n(it.rate), taxable, gstPct: g, gst: taxable * g / 100 };
  });
  const charges = (p.charges || []).filter(Boolean);
  const other = charges.reduce((s, c) => s + n(c.amount), 0) + n(p.freightCharges) + n(p.packingCharges);
  const gst = n(p.totalGST) || items.reduce((s, it) => s + it.gst, 0) + charges.reduce((s, c) => s + n(c.amount) * n(c.gstPercent ?? c.gst) / 100, 0);
  const value = n(p.grandTotal) > 0 ? n(p.grandTotal) : items.reduce((s, it) => s + it.taxable, 0) + other + gst;
  const dues = r2(value - paid);
  return { p, items, other: r2(other), gst: r2(gst), value: r2(value), paid: r2(paid), pending: r2(pending), dues, pay: paid <= 0.005 ? 'unpaid' : dues <= 0.5 ? 'paid' : 'part' };
};

const COLS = [
  ['', '2.4%', 'c'], ['Order No.', '8%'], ['Client', '10%'], ['Vendor', '10.5%'], ['PO Date', '5.6%'], ['PO No.', '8%'], ['Product', '10.6%'], ['Qty', '4.4%', 'r'], ['Rate', '5.6%', 'r'],
  ['Taxable', '6.4%', 'r'], ['Other', '4.6%', 'r'], ['GST', '5.4%', 'r'], ['PO Value', '6.4%', 'r'], ['Paid', '5.8%', 'r'], ['Dues', '6.2%', 'r'], ['St.', '2.9%', 'c'],
];
const PD_CSS = `
.du .sb-fyb { height:29px; } .du .sb-fyp { top:34px; }
.sb-fy { position:relative; }
.sb-fyb { display:flex; align-items:center; gap:7px; padding:0 10px; border:1px solid #B9D0D3; border-radius:6px; background:#fff; cursor:pointer; font:500 12.5px inherit; font-family:inherit; color:#344054; white-space:nowrap; }
.sb-fyb.set { background:#E8F3F4; border-color:#03444f; } .sb-fyb .lb { font-size:11px; font-weight:700; color:#667085; } .sb-fyb b { font-weight:600; color:#03444f; } .sb-fyb .cv { color:#98A2B3; font-size:10px; }
.sb-fyp { position:absolute; left:0; z-index:30; min-width:180px; max-height:320px; overflow-y:auto; padding:5px; border-radius:8px; background:#fff; border:1px solid #D0D5DD; box-shadow:0 10px 28px rgba(16,24,40,.16); }
.sb-fyi { display:flex; align-items:center; gap:9px; padding:7px 9px; border-radius:5px; cursor:pointer; font-size:12.5px; color:#344054; }
.sb-fyi:hover { background:#F0F7F7; } .sb-fyi.on { color:#03444f; font-weight:600; }
.sb-fyi input { width:15px; height:15px; margin:0; accent-color:#03444f; cursor:pointer; } .sb-fyi span { flex:1; } .sb-fyi small { font-size:11px; color:#98A2B3; font-weight:500; }
.sb-fysep { height:1px; background:#EDF2F3; margin:3px 0; }
.du-t td.ck, .du-t th.ck { text-align:center; padding-left:0; padding-right:0; }
.du-t td.ck input, .du-t th.ck input { width:15px; height:15px; margin:0; accent-color:#03444f; cursor:pointer; vertical-align:middle; }
.du-t tbody.og.pk { background:#F3FAFA; }
/* PO details pop-up */
.pd-back { position:fixed; inset:0; z-index:1600; background:rgba(2,24,28,.55); display:flex; align-items:center; justify-content:center; padding:2vh 2vw; }
.pd { width:100%; max-width:1000px; max-height:94vh; display:flex; flex-direction:column; background:#fff; border:1px solid #9DBDC1; box-shadow:0 20px 60px rgba(0,0,0,.4); font-size:12.5px; color:#101828; }
.pd:focus { outline:none; }
.pd-hd { display:flex; align-items:center; gap:10px; padding:9px 12px; background:#03444f; color:#fff; flex-shrink:0; }
.pd-hd b { font-size:14.5px; } .pd-hd .grow { flex:1; }
.pd-hd .du-dot { width:auto; padding:0 8px; border-radius:10px; font-size:11px; }
.pd-x { width:30px; height:30px; border:0; border-radius:4px; background:rgba(255,255,255,.15); color:#fff; font-size:18px; cursor:pointer; }
.pd-body { overflow:auto; padding:12px 14px 14px; }
.pd-info { display:grid; grid-template-columns:repeat(auto-fill, minmax(190px, 1fr)); gap:8px 16px; padding-bottom:12px; border-bottom:1px solid #E4ECEE; }
.pd-info small { display:block; font-size:10.5px; font-weight:700; letter-spacing:.03em; text-transform:uppercase; color:#667085; margin-bottom:2px; }
.pd-info div > span { font-weight:600; overflow-wrap:anywhere; }
.pd h4 { margin:14px 0 6px; font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:#03444f; }
.pd table { width:100%; border-collapse:collapse; }
.pd th, .pd td { padding:6px 8px; border:1px solid #DCE6E8; text-align:left; vertical-align:top; }
.pd th { background:#E8F3F4; font-size:11px; font-weight:700; color:#344054; }
.pd .r { text-align:right; white-space:nowrap; } .pd .c { text-align:center; } .pd .mut { color:#98A2B3; }
.pd tfoot td { font-weight:700; background:#F7FAFA; }
.pd-sum { display:grid; grid-template-columns:repeat(auto-fill, minmax(140px, 1fr)); gap:0; margin-top:12px; border:1px solid #DCE6E8; }
.pd-sum div { padding:8px 10px; border-right:1px solid #DCE6E8; } .pd-sum small { display:block; font-size:10.5px; font-weight:700; text-transform:uppercase; color:#667085; }
.pd-sum b { font-size:14px; } .pd-sum .due b { color:#B42318; } .pd-sum .ok b { color:#067647; }
.pd-ft { display:flex; gap:8px; justify-content:flex-end; padding:10px 12px; border-top:1px solid #E4ECEE; background:#F7FAFA; flex-shrink:0; flex-wrap:wrap; }
.pd-ft button { height:34px; padding:0 14px; border:1px solid #03444f; border-radius:4px; background:#fff; color:#03444f; font:600 12.5px inherit; font-family:inherit; cursor:pointer; display:inline-flex; align-items:center; gap:6px; }
.pd-ft button.pri { background:#03444f; color:#fff; }
`;

/* PO details: the PO, its products and charges, every payment counted against it, what is still due */
function PoDetail({ r, so, pays, onClose, onPay, onAdvice }) {
  const p = r.p, dot = DOT[r.pay];
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [onClose]);
  const charges = (p.charges || []).filter(c => c && n(c.amount));
  const info = [
    ['PO No.', p.poNo || p.poNumber || p.orderId], ['PO Date', fdate(p.poDate)], ['Vendor', <>{dash(p.vendorName)}<VCode c={vendorCode(p)} /></>],
    ['Vendor GSTIN', dash(p.vendorGstin)], ['Against Order', so ? so.orderNo : (p.poType === 'Stock' ? 'Stock' : '—')], ['Client', so ? <EndClient so={so} /> : '—'],
    ['Delivery Date', fdate(p.deliveryDate)], ['Payment Terms', dash(p.paymentTerms)], ['PO Status', p.status ? String(p.status).replace(/^./, c => c.toUpperCase()) : '—'],
  ];
  const taxable = r.items.reduce((t, it) => t + it.taxable, 0);
  return (
    <div className="pd-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="pd" role="dialog" aria-modal="true" aria-label={`PO ${p.poNo || p.orderId} details`} tabIndex={-1} ref={el => el && !el.contains(document.activeElement) && el.focus()}>
        <div className="pd-hd">
          <Svg name="file" size={15} /><b>PO {p.poNo || p.poNumber || p.orderId}</b>
          <span className="du-dot" style={{ background: dot[1] }}>{dot[2]}</span>
          <span className="grow" />
          <button type="button" className="pd-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="pd-body">
          <div className="pd-info">{info.map(([k, v]) => <div key={k}><small>{k}</small><span>{v}</span></div>)}</div>

          <h4>Products</h4>
          <table>
            <thead><tr><th className="c" style={{ width: 34 }}>Sr</th><th>Product</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Taxable</th><th className="r">GST %</th><th className="r">GST</th></tr></thead>
            <tbody>
              {r.items.length ? r.items.map((it, i) => (
                <tr key={i}><td className="c">{i + 1}</td><td>{it.name}</td><td className="r">{num(it.qty)}{it.unit ? <span className="mut"> {it.unit}</span> : ''}</td>
                  <td className="r">{num(it.rate)}</td><td className="r">{num(it.taxable)}</td><td className="r">{num(it.gstPct)}%</td><td className="r">{num(it.gst)}</td></tr>
              )) : <tr><td colSpan={7} className="c mut">No products on this PO.</td></tr>}
              {charges.map((c, i) => (
                <tr key={`c${i}`}><td className="c mut">—</td><td>{c.description || c.chargeType || 'Other charge'}</td><td /><td />
                  <td className="r">{num(c.amount)}</td><td className="r">{num(c.gstPercent ?? c.gst)}%</td><td className="r">{num(n(c.amount) * n(c.gstPercent ?? c.gst) / 100)}</td></tr>
              ))}
            </tbody>
          </table>

          <div className="pd-sum">
            <div><small>Taxable</small><b>₹ {num(taxable)}</b></div>
            <div><small>Other</small><b>₹ {num(r.other)}</b></div>
            <div><small>GST</small><b>₹ {num(r.gst)}</b></div>
            <div><small>PO Value</small><b>₹ {num(r.value)}</b></div>
            <div className="ok"><small>Paid</small><b>₹ {num(r.paid)}</b></div>
            <div className={r.dues > 0.5 ? 'due' : 'ok'}><small>Dues</small><b>₹ {num(r.dues)}</b></div>
          </div>

          <h4>Payments against this PO</h4>
          <table>
            <thead><tr><th className="c" style={{ width: 34 }}>Sr</th><th>Date</th><th>Voucher</th><th>Mode</th><th>Reference</th><th>Status</th><th className="r">Amount</th></tr></thead>
            <tbody>
              {pays.length ? pays.map((x, i) => (
                <tr key={i}><td className="c">{i + 1}</td><td>{fdate(x.transactionDate || x.date)}</td><td>{x.paymentId}</td><td>{dash(x.paymentMode)}</td>
                  <td>{dash(x.referenceNo || x.utr || x.chequeNo)}</td><td>{x.status === 'pending' ? 'Awaiting approval' : x.status ? String(x.status).replace(/^./, c => c.toUpperCase()) : '—'}</td><td className="r">{num(x.forPo)}</td></tr>
              )) : <tr><td colSpan={7} className="c mut">No payment made yet.</td></tr>}
            </tbody>
            {pays.length > 0 && <tfoot><tr><td colSpan={6}>Total paid</td><td className="r">{num(pays.reduce((t, x) => t + n(x.forPo), 0))}</td></tr></tfoot>}
          </table>
        </div>
        <div className="pd-ft">
          <button type="button" onClick={onAdvice}><Svg name="file" size={13} />PO Advice</button>
          <button type="button" className="pri" onClick={onPay}><Svg name="wallet" size={13} />Make Payment</button>
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export default function BetaPurchaseDues() {
  const { selectedCompany } = useCompany() || {};
  const companyId = selectedCompany?.companyId;
  const { user } = useAuth() || {};
  const [banks, setBanks] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [pos, setPos] = useState(null);
  const [orders, setOrders] = useState([]);
  const [payments, setPayments] = useState([]);
  const [jvs, setJvs] = useState([]);   // journals — an order journal on a PO (TDS on payment etc.) counts as paid
  const [q, setQ] = useState('');
  const [showCleared, setShowCleared] = useState(false);
  const [selId, setSelId] = useState(null);
  const [payFor, setPayFor] = useState(null);   // PO whose payment pop-up is open
  const [viewId, setViewId] = useState(null);   // PO whose details pop-up is open
  const [picked, setPicked] = useState(() => new Set());   // ticked POs → Print Selected
  const [note, setNote] = useState(null);
  const [reload, setReload] = useState(0);
  const [fySel, setFySel] = useState(() => [fyOf(new Date())]);   // current FY by default

  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/purchase-orders', { params: { companyId } }).then(r => setPos(Array.isArray(r.data) ? r.data : [])).catch(() => setPos([]));
    axios.get('/api/sales-orders', { params: { companyId } }).then(r => setOrders(Array.isArray(r.data) ? r.data : [])).catch(() => setOrders([]));
  }, [companyId, reload]);
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/accounts/payments', { params: { companyId } }).then(r => setPayments(Array.isArray(r.data) ? r.data : [])).catch(() => setPayments([]));
    axios.get('/api/accounts/journals', { params: { companyId } }).then(r => setJvs(Array.isArray(r.data) ? r.data : [])).catch(() => setJvs([]));
  }, [companyId, reload]);
  const jvOf = useMemo(() => jvByOrder(jvs, pos || [], 'PO'), [jvs, pos]);
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/accounts/banks', { params: { companyId } }).then(r => setBanks(Array.isArray(r.data) ? r.data : [])).catch(() => setBanks([]));
    axios.get('/api/vendors', { params: { companyId } }).then(r => setVendors(Array.isArray(r.data) ? r.data : [])).catch(() => setVendors([]));
  }, [companyId]);
  const soMap = useMemo(() => { const m = {}; orders.forEach(o => { m[String(o.orderId)] = o; }); return m; }, [orders]);

  const all = useMemo(() => {
    const paysOk = payments.filter(countsPaid);
    return (pos || []).filter(p => !['draft', 'rejected', 'cancelled'].includes(p.status)).map(p => {
      const jv = jvOf[String(p.orderId)] || { amount: 0, pending: 0, list: [] };
      const paid = paysOk.reduce((s, x) => s + paidForPo(x, p.orderId), 0) + jv.amount;
      const pending = paysOk.filter(x => x.status === 'pending').reduce((s, x) => s + paidForPo(x, p.orderId), 0) + jv.pending;
      return { ...build(p, paid, pending), jv: jv.amount, jvList: jv.list };
    }).sort((a, b) => String(b.p.poDate || '').localeCompare(String(a.p.poDate || '')) || n(b.p.orderId) - n(a.p.orderId));
  }, [pos, payments, jvOf]);
  const fyList = useMemo(() => fyCounts(all, r => r.p.poDate), [all]);
  const inFy = useMemo(() => all.filter(r => !fySel.length || fySel.includes(fyOf(r.p.poDate))), [all, fySel]);
  const clearedCount = inFy.filter(r => r.dues <= 0.5).length;
  const rows = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    return inFy.filter(r => (showCleared || r.dues > 0.5)
      && (!w.length || w.every(x => `${r.p.poNo || ''} ${r.p.vendorName || ''} ${vendorCode(r.p)} ${soMap[String(r.p.linkedSalesOrderId)]?.orderNo || ''} ${soMap[String(r.p.linkedSalesOrderId)]?.customerName || ''}${viaWords(soMap[String(r.p.linkedSalesOrderId)])} ${r.items.map(it => it.name).join(' ')} ${DOT[r.pay][2]}`.toLowerCase().includes(x))));
  }, [inFy, q, showCleared, soMap]);
  const sum = k => rows.reduce((s, r) => s + r[k], 0);
  const sel = rows.find(r => String(r.p.orderId) === selId) || null;
  const pickedRows = rows.filter(r => picked.has(String(r.p.orderId)));
  const allPicked = rows.length > 0 && pickedRows.length === rows.length;
  const togglePick = id => setPicked(s => { const x = new Set(s); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const view = viewId ? all.find(r => String(r.p.orderId) === viewId) : null;

  useEffect(() => {
    if (!selId) return undefined;
    const down = e => { if (!e.target.closest?.('.du-t tbody.og, .du-tools, .pd-back')) setSelId(null); };
    const key = e => { if (e.key === 'Escape' && payFor == null && viewId == null) setSelId(null); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [selId, payFor, viewId]);

  const openPay = id => { setNote(null); setPayFor(id); };
  /* the printed list: company header, totals, each PO with its items — the top bar's "Print list" prints it too */
  const printDues = (list = rows) => printDuesReport({
    kind: 'vendor', company: selectedCompany, user,
    filter: list !== rows ? `${list.length} selected PO${list.length === 1 ? '' : 's'}` : [fySel.length ? [...fySel].sort().reverse().map(k => `FY ${String(k).slice(2)}-${String(+k + 1).slice(2)}`).join(', ') : 'All FY', showCleared ? 'incl. cleared' : 'with dues only', q.trim() && `“${q.trim()}”`].filter(Boolean).join(' · '),
    rows: list.map(r => { const so = soMap[String(r.p.linkedSalesOrderId)]; return {
      no: String(r.p.poNo || r.p.poNumber || r.p.orderId), date: fdate(r.p.poDate), party: r.p.vendorName || '—', code: vendorCode(r.p),
      ref: so ? String(so.orderNo || '').trim() : (r.p.poType === 'Stock' ? 'Stock' : ''), refSub: so ? endLabel(so) : '',
      items: r.items.map(it => ({ name: it.name, qty: `${num(it.qty)}${it.unit ? ` ${it.unit}` : ''}`, rate: it.rate, taxable: it.taxable })),
      other: r.other, gst: r.gst, value: r.value, paid: r.paid, dues: r.dues, status: DOT[r.pay][2] }; }),
    stats: [['POs', list.length], ...[['PO value', 'value'], ['Paid', 'paid'], ['Dues', 'dues']].map(([h, k]) => [h, `₹ ${BIG.format(list.reduce((t, r) => t + r[k], 0))}`])],
  });
  const printAll = () => printDues();
  useEffect(() => { window.__erpPagePrint = printAll; return () => { if (window.__erpPagePrint === printAll) delete window.__erpPagePrint; }; });
  // PO Advice: the PO, every payment counted against it (amount for this PO only), balance payable
  const paysOf = r => [...payments.filter(countsPaid).map(x => ({ ...x, forPo: paidForPo(x, r.p.orderId) })).filter(x => x.forPo > 0.005),
    ...(r.jvList || []).map(j => ({ paymentId: `JV #${j.journalId}`, transactionDate: j.date, paymentMode: 'Journal', referenceNo: j.narration, forPo: j.amount, status: j.status }))]
    .sort((a, b) => String(a.transactionDate || a.date || '').localeCompare(String(b.transactionDate || b.date || '')));
  const advice = r => printPoAdvice({
    r, so: soMap[String(r.p.linkedSalesOrderId)],
    payments: paysOf(r),
    vendor: vendors.find(v => String(v.vendorId) === String(r.p.vendorId)), company: selectedCompany, user, banks,
  });

  return (
    <div className="du">
      <style>{DU_CSS + PD_CSS}</style>
      <div className="du-bar">
        <span className="du-ttl"><span className="ic"><Svg name="wallet" size={14} /></span>Purchase Dues</span>
        <span className="du-sep" />
        <FyFilter list={fyList} total={all.length} sel={fySel} setSel={setFySel} />
        <input className="du-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search PO, vendor, order, client, product…" aria-label="Search purchase dues" />
        <label className={`du-chk${showCleared ? ' on' : ''}`} title="Show POs that are fully paid">
          <input type="checkbox" checked={showCleared} onChange={e => setShowCleared(e.target.checked)} />Show cleared <small>{clearedCount}</small>
        </label>
        <div className="du-tools">
          <span className="du-picked">{sel ? <>Selected: <b>{sel.p.poNo || sel.p.orderId}</b></> : 'Click a PO to select'}</span>
          <button type="button" className="du-tbtn" disabled={!sel} onClick={() => openPay(sel.p.orderId)}><Svg name="wallet" size={13} />Make Payment</button>
          <button type="button" className="du-tbtn" disabled={!sel} onClick={() => advice(sel)}><Svg name="file" size={13} />PO Advice</button>
          <button type="button" className="du-tbtn" disabled={!pickedRows.length} onClick={() => printDues(pickedRows)} title="Tick the POs to print, then press this">
            <Svg name="file" size={13} />Print Selected{pickedRows.length ? ` (${pickedRows.length})` : ''}</button>
          <button type="button" className="du-tbtn" disabled={!rows.length} onClick={printAll}><Svg name="file" size={13} />Print List</button>
        </div>
      </div>

      {note && <div className="du-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      <div className="du-kpi" aria-label="Totals of the POs shown">
        <div className="du-k"><small>POs</small><b>{rows.length}</b></div>
        <div className="du-k"><small>PO Value</small><b>₹ {BIG.format(sum('value'))}</b></div>
        <div className="du-k rec"><small>Paid</small><b>₹ {BIG.format(sum('paid'))}</b></div>
        <div className="du-k due"><small>Dues</small><b>₹ {BIG.format(sum('dues'))}</b></div>
      </div>

      <div className="du-body">
        <table className="du-t">
          <colgroup>{COLS.map(([h, w]) => <col key={h} style={{ width: w }} />)}</colgroup>
          <thead><tr>{COLS.map(([h, , a], k) => (k === 0
            ? <th key="ck" className="ck"><input type="checkbox" checked={allPicked} disabled={!rows.length} aria-label="Tick every PO shown"
                onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map(r => String(r.p.orderId))))} /></th>
            : <th key={h} className={a || ''}>{h}</th>))}</tr></thead>
          {pos === null ? <tbody><tr><td colSpan={COLS.length} className="du-empty">Loading…</td></tr></tbody>
            : !rows.length ? <tbody><tr><td colSpan={COLS.length} className="du-empty">{q ? `No PO matches “${q}”.` : showCleared ? 'No purchase orders.' : 'No dues — every PO is fully paid. Tick “Show cleared” to see them.'}</td></tr></tbody>
              : rows.map(r => {
                const lines = r.items.length ? r.items : [null];
                const span = lines.length, id = String(r.p.orderId), dot = DOT[r.pay], so = soMap[String(r.p.linkedSalesOrderId)];
                return (
                  <tbody key={id} className={`og${selId === id ? ' sel' : ''}${picked.has(id) ? ' pk' : ''}`} onClick={() => setSelId(id)}
                    onDoubleClick={() => { setSelId(id); setViewId(id); }} title="Click to select · double-click to see the PO details · double-click Paid to make a payment">
                    {lines.map((it, i) => (
                      <tr key={i}>
                        {i === 0 && <>
                          <td rowSpan={span} className="top ck" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                            <input type="checkbox" checked={picked.has(id)} onChange={() => togglePick(id)} aria-label={`Tick PO ${r.p.poNo || id} to print`} />
                          </td>
                          <td rowSpan={span} className="top no">{so ? so.orderNo : <span className="mut">—</span>}</td>
                          <td rowSpan={span} className="top">{so ? <EndClient so={so} /> : <span className="mut">—</span>}</td>
                          <td rowSpan={span} className="top cl">{dash(r.p.vendorName)}<VCode c={vendorCode(r.p)} /></td>
                          <td rowSpan={span} className="top nw">{fdate(r.p.poDate)}</td>
                          <td rowSpan={span} className="top" style={{ fontWeight: 700, color: '#03444f' }}>{r.p.poNo || r.p.poNumber || r.p.orderId}</td>
                        </>}
                        {it ? <>
                          <td>{it.name}</td><td className="r">{num(it.qty)}{it.unit ? <span className="mut"> {it.unit}</span> : ''}</td><td className="r">{num(it.rate)}</td><td className="r">{num(it.taxable)}</td>
                        </> : <td colSpan={4} className="c mut">—</td>}
                        {i === 0 && <>
                          <td rowSpan={span} className="top r">{r.other ? num(r.other) : <span className="mut">—</span>}</td>
                          <td rowSpan={span} className="top r">{num(r.gst)}</td>
                          <td rowSpan={span} className="top r"><b>{num(r.value)}</b></td>
                          <td rowSpan={span} className="top r">
                            <button type="button" className={`du-rc${r.pending > 0 ? ' pend' : ''}`} title={r.pending > 0 ? `Includes ₹ ${num(r.pending)} awaiting approval · double-click to make a payment` : 'Double-click to make a payment'}
                              aria-label={`Double-click to make a payment for ${r.p.poNo || id}`}
                              onDoubleClick={e => { e.stopPropagation(); openPay(r.p.orderId); }}
                              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); openPay(r.p.orderId); } }}>
                              {num(r.paid)}
                            </button>
                            {r.jv > 0.005 && <div className="du-cn" style={{ whiteSpace: 'normal' }} title={`Included in paid — order journals (TDS etc.): ${r.jvList.map(x => `JV #${x.journalId} ₹ ${num(x.amount)}${x.status === 'pending' ? ' (awaiting approval)' : ''}`).join(', ')}`}>incl. TDS Rs. {num(r.jv)}</div>}
                          </td>
                          <td rowSpan={span} className={`top r ${r.dues > 0.5 ? 'due' : 'clear'}`}>{num(r.dues)}</td>
                          <td rowSpan={span} className="top c"><span className="du-dot" style={{ background: dot[1] }} title={dot[2]}>{dot[0]}</span></td>
                        </>}
                      </tr>
                    ))}
                  </tbody>
                );
              })}
          {rows.length > 0 && <tfoot><tr>
            <td colSpan={9}>Total ({rows.length} POs)</td>
            <td className="r">{num(rows.reduce((s, r) => s + r.items.reduce((t, it) => t + it.taxable, 0), 0))}</td>
            <td className="r">{num(sum('other'))}</td><td className="r">{num(sum('gst'))}</td><td className="r">{num(sum('value'))}</td>
            <td className="r">{num(sum('paid'))}</td><td className="r">{num(sum('dues'))}</td><td />
          </tr></tfoot>}
        </table>
      </div>
      {view && <PoDetail r={view} so={soMap[String(view.p.linkedSalesOrderId)]} pays={paysOf(view)} onClose={() => setViewId(null)}
        onPay={() => { setViewId(null); openPay(view.p.orderId); }} onAdvice={() => advice(view)} />}
      {payFor != null && <BetaPayment preset={{ poId: payFor }} onClose={() => setPayFor(null)}
        onSaved={text => { setPayFor(null); setReload(x => x + 1); setNote(text); }} />}
    </div>
  );
}
