/* Purchase Order → PO (beta): Create PO | PO List | Order Pending | Approval Pending | Reject.
 * Order Pending = sales orders that have no purchase order yet (a rejected PO does not count). Qty our factory
 * makes (job sheets of the order) is not bought, so it is not pending for a PO — shown as "Our factory · job sheet".
 * Approval Pending = POs sent for approval — approve or reject them here. */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { Svg } from '../../components/ui/Icon';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../utils/permissions';
import { CSS as SALES_CSS, BIG, fyOf, FyFilter, fyCounts, useClearSel } from './BetaSales';
import { n, num, money, fdate, dash } from './BetaSalesBill';
import POForm, { PO_OFF, poQtyOf, mfgOf, directOf, DIRECT_CAT, onSoLine, soItemName, soLines, soShowOrder } from './BetaPOForm';
import { printPO } from './BetaPOPrint';
import { printOrderPending } from './BetaCertPrint';
import { vendorCode, VCode } from './vendorCode';
import { endLabel } from './endClient';
import { useEditing, sinceText } from '../../utils/editLock';
const EDT_CSS = `.po-edt { display:inline-flex; align-items:center; gap:4px; margin-top:3px; padding:1px 7px; border-radius:9px; background:#FFFAEB; color:#B54708; border:1px solid #FEC84B; font-size:10.5px; font-weight:700; white-space:nowrap; }
.po-edw { display:flex; align-items:flex-start; gap:8px; margin:0 0 10px; padding:9px 12px; border-radius:8px; background:#FFFAEB; color:#B54708; border:1px solid #FEC84B; font-size:12.5px; }
.po-edw b { color:#93370D; }`;

const TABS = [
  { key: 'create',   label: 'Create PO' },
  { key: 'list',     label: 'PO List' },
  { key: 'orders',   label: 'Order Pending' },
  { key: 'approval', label: 'Approval Pending' },
  { key: 'rejected', label: 'Reject' },
];
const SKIP_SO = ['cancelled', 'draft', 'rejected', 'closed'];
const ST = {
  draft:    ['D', '#667085', 'Draft'],
  pending:  ['P', '#F79009', 'Approval pending'],
  approved: ['A', '#16A34A', 'Approved'],
  rejected: ['R', '#D92D20', 'Rejected'],
  cancelled: ['C', '#98A2B3', 'Cancelled'],
};
const stOf = s => ST[s] || ST.draft;

const PO_LIST_CSS = `
/* thin black lines between columns; headings centred and wrapped */
.sb-t.pl th { white-space:normal; overflow:visible; text-overflow:clip; line-height:1.2; text-align:center; vertical-align:middle; border-right:1px solid #A9CDD2; }
.sb-t.pl td { border-right:1px solid #000; }
/* a cancelled PO: greyed and struck through */
.sb-t.pl tbody.cx td { color:#98A2B3; text-decoration:line-through; }
.sb-t.pl tbody.cx td:last-child { text-decoration:none; }
.sb-t.pl th:last-child { border-right:none; }
.sb-t.pl td.r { text-align:right; }
.sb-tbtn.ok { color:#067647; border-color:#067647; } .sb-tbtn.ok:hover:not(:disabled) { background:#067647; color:#fff; }
.sb-ask.ok { background:#ECFDF3; border-color:#ABEFC6; color:#054F31; }
.sb-ask input { height:28px; width:280px; padding:0 8px; border:1px solid #FECDCA; border-radius:2px; font:inherit; }
.po-items { color:#344054; }
.sb-t.pl td.bno { font-family:inherit; font-size:11.5px; letter-spacing:0; }
/* Order Pending: products of an order, each with the POs made for it */
.sb-t.op td { vertical-align:top; }
.sb-t.op td:first-child { padding-left:5px; }   /* PO lines under a product start at the vendor column */
.sb-t.op td.r { text-align:right; }
.sb-t.op td.ck { text-align:center; padding-left:4px; padding-right:4px; }
.sb-t.op td.ck input { width:15px; height:15px; margin:2px 0 0; accent-color:#03444f; cursor:pointer; }
.sb-t.op .blank { background:#FFFBF5 !important; }
.sb-t.op .dueq { display:block; margin-top:2px; font-size:10.5px; font-weight:700; color:#B42318; }
.sb-t.op td.mfv { background:#F4F3FF !important; color:#5925DC; } .sb-t.op td.mfv small { display:block; font-size:10.5px; font-weight:500; color:#6941C6; }
.sb-t.op td.dbv { background:#FEF6EE !important; color:#B93815; } .sb-t.op td.dbv small { display:block; font-size:10.5px; font-weight:500; color:#C4320A; }
.sb-t.op .okq { display:block; margin-top:2px; font-size:10.5px; font-weight:700; color:#067647; }
.sb-t.op tbody.og.pick td { background:#E8F3F4; }
.sb-t.op tr.chosen td.pr { font-weight:700; color:#03444f; }
.po-ao { display:inline-block; margin-left:6px; padding:0 5px; border:1px solid #F79009; border-radius:3px; color:#B54708; font-size:9.5px; font-weight:700; line-height:15px; text-transform:uppercase; vertical-align:1px; }
.po-items .mut { color:#98A2B3; }
/* missing PO numbers (skipped in the series) */
.sb-t tbody.gap td { background:#FFFBEB; color:#B54708; cursor:pointer; }
.sb-t tbody.gap td.no { color:#B54708; font-weight:600; }
.sb-t tbody.gap .gapmsg { font-style:italic; font-size:11.5px; }
.sb-t tbody.gap:hover td { background:#FEF0C7; }
.po-gapchk { display:flex; align-items:center; gap:6px; padding:0 12px; border-right:1px solid #B9D0D3; background:#fff; cursor:pointer; flex-shrink:0; font-size:12px; font-weight:600; color:#475467; white-space:nowrap; user-select:none; }
.po-gapchk.on { background:#FFFAEB; color:#B54708; } .po-gapchk b { font-weight:700; }
.po-gapchk input { width:14px; height:14px; margin:0; accent-color:#F79009; cursor:pointer; }
`;

/* PO numbers like EPS/PO/26-27/053 → series EPS/PO/26-27/, FY 2026, seq 53 */
const PO_RE = /^(.*\/)(\d{2})-(\d{2})\/(\d+)$/;
const poSeriesOf = no => {
  const m = PO_RE.exec(String(no || '').trim());
  if (!m || m[4].length > 4 || +m[3] !== (+m[2] + 1) % 100) return null;
  return { series: `${m[1]}${m[2]}-${m[3]}/`, fy: `20${m[2]}`, seq: +m[4], width: m[4].length };
};
/* missing PO numbers: gaps inside each series with 5+ POs (rejected / cancelled POs keep their number).
   Each gap sits just below the next higher PO of its series. */
const poGaps = pos => {
  const by = {};
  (pos || []).forEach(p => { const s = poSeriesOf(p.poNo || p.poNumber); if (s) (by[s.series] = by[s.series] || { ...s, nums: new Set() }).nums.add(s.seq); });
  const under = {};
  Object.values(by).forEach(g => {
    if (g.nums.size < 5) return;
    const nums = [...g.nums].sort((a, b) => a - b), pad = k => g.series + String(k).padStart(g.width, '0');
    for (let k = 1; k < nums[nums.length - 1]; k++) {
      if (g.nums.has(k)) continue;
      const above = nums.find(x => x > k);
      (under[pad(above)] = under[pad(above)] || []).push({ no: pad(k), fy: g.fy });
    }
  });
  Object.values(under).forEach(l => l.sort((a, b) => b.no.localeCompare(a.no, undefined, { numeric: true })));
  return under;
};

export default function BetaPO() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const asked = new URLSearchParams(search).get('tab');
  const urlTab = TABS.some(t => t.key === asked) ? asked : 'create';
  const { selectedCompany } = useCompany() || {};
  const companyId = selectedCompany?.companyId;
  const { user } = useAuth() || {};

  const [pos, setPos] = useState(null);
  const [orders, setOrders] = useState(null);
  const [vendors, setVendors] = useState(null);
  const [jobs, setJobs] = useState([]);   // job sheets: qty made in our factory is not bought
  const [buys, setBuys] = useState([]);   // direct purchases (no PO / bill) — expenses with directBuy
  const [direct, setDirect] = useState(null);   // { o, i } — the "Bought directly" pop-up
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(null);
  const [createFor, setCreateFor] = useState(null);   // { orderId, k }  or  { no, k } for a missing PO number
  const [formKey, setFormKey] = useState(1);
  const [note, setNote] = useState(null);
  const [slot, setSlot] = useState(null);

  useEffect(() => {
    if (!companyId) return;
    const p = { params: { companyId } };
    axios.get('/api/purchase-orders', p).then(r => setPos(Array.isArray(r.data) ? r.data : [])).catch(() => setPos([]));
    Promise.all([axios.get('/api/sales-orders', p), axios.get('/api/interco/via', p).then(x => x.data || {}).catch(() => ({}))])
      .then(([r, via]) => setOrders((Array.isArray(r.data) ? r.data : []).map(o => (via[String(o.orderId)] ? { ...o, _via: via[String(o.orderId)] } : o))))
      .catch(() => setOrders([]));
    axios.get('/api/vendors', p).then(r => setVendors(Array.isArray(r.data) ? r.data : [])).catch(() => setVendors([]));
    axios.get('/api/manufacturing/job-sheets', p).then(r => setJobs(Array.isArray(r.data) ? r.data : [])).catch(() => setJobs([]));
    axios.get('/api/accounts/expenses', p).then(r => setBuys(Array.isArray(r.data) ? r.data.filter(e => e && e.directBuy) : [])).catch(() => setBuys([]));
  }, [companyId, reload]);

  const soMap = useMemo(() => { const m = {}; (orders || []).forEach(o => { m[String(o.orderId)] = o; }); return m; }, [orders]);
  const posByOrder = useMemo(() => {
    const m = {};
    (pos || []).forEach(p => { if (p.linkedSalesOrderId && !PO_OFF.includes(p.status)) (m[String(p.linkedSalesOrderId)] = m[String(p.linkedSalesOrderId)] || []).push(p); });
    return m;
  }, [pos]);
  const groups = useMemo(() => {
    const all = [...(pos || [])].sort((a, b) => String(b.poDate || '').localeCompare(String(a.poDate || '')) || Number(b.orderId) - Number(a.orderId));
    return { list: all.filter(p => p.status !== 'rejected'), approval: all.filter(p => p.status === 'pending'), rejected: all.filter(p => p.status === 'rejected') };
  }, [pos]);
  /* every order with its products: SO qty, what is on POs (vendor, PO no., qty, rate …) and what is still due */
  const orderRows = useMemo(() => (orders || []).filter(o => !SKIP_SO.includes(o.status)).map(o => {
    const done = poQtyOf(o, pos, null);
    const mf = mfgOf(o, jobs);
    const dr = directOf(o, buys);
    const mine = posByOrder[String(o.orderId)] || [];
    const sl = soLines(o);   // each product, then its add-ons
    const items = soShowOrder(o).map(i => { const it = sl[i]; return { it, i, done: done[i], mfg: mf.qty[i], jobs: mf.jobs[i], direct: dr.qty[i], buys: dr.list[i], due: Math.max(0, n(it.qty) - done[i] - mf.qty[i] - dr.qty[i]),
      lines: mine.flatMap(p => (p.items || []).filter(pl => onSoLine(pl, it, i)).map(pl => ({ p, pl }))) }; }).filter(x => soItemName(x.it));
    return { o, items, due: items.reduce((a, x) => a + x.due, 0) };
  }).sort((a, b) => String(b.o.orderDate || '').localeCompare(String(a.o.orderDate || ''))), [orders, pos, posByOrder, jobs, buys]);
  const pendingOrders = useMemo(() => orderRows.filter(r => r.due > 0), [orderRows]);
  const gapsUnder = useMemo(() => poGaps(pos), [pos]);

  const loading = pos === null || orders === null || vendors === null;
  const tab = editing ? 'create' : urlTab;
  const go = k => { setEditing(null); navigate(`/beta/po?tab=${k}`); };
  const canApprove = can(user, 'purchaseOrder', 'approve');

  /* approve / reject: only the status changes, everything else on the PO stays */
  const setStatus = async (p, status) => {
    await axios.put(`/api/purchase-orders/${p.orderId}`, { companyId, status }, { params: { companyId } });
    setReload(x => x + 1);
  };

  return (
    <div className="sb">
      <style>{SALES_CSS + PO_LIST_CSS}</style>
      <div className="sb-tabs" role="tablist">
        {TABS.map(t => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`sb-tab${tab === t.key ? ' on' : ''}`} onClick={() => go(t.key)}>
            {t.label}
            {!loading && t.key === 'list' && <span className="n">{groups.list.length}</span>}
            {!loading && t.key === 'orders' && <span className="n">{pendingOrders.length}</span>}
            {!loading && t.key === 'approval' && <span className="n" style={groups.approval.length && tab !== 'approval' ? { background: '#F79009', color: '#fff' } : undefined}>{groups.approval.length}</span>}
            {!loading && t.key === 'rejected' && <span className="n">{groups.rejected.length}</span>}
          </button>
        ))}
        <div className="sb-slot" ref={setSlot} />
      </div>
      {note && <div className="sb-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}

      {tab === 'create' && (
        <div className="sb-body" style={{ display: 'flex', flexDirection: 'column' }}>
          {loading ? <div className="sb-empty">Loading vendors, orders and POs…</div>
            : editing
              ? <POForm key={`edit-${editing.orderId}`} companyId={companyId} company={selectedCompany} vendors={vendors} orders={orders} pos={pos} jobs={jobs} buys={buys} editPo={editing}
                onClose={() => { setEditing(null); navigate('/beta/po?tab=list'); }}
                onSaved={(p, text) => { setEditing(null); setReload(x => x + 1); setNote(text); navigate('/beta/po?tab=list'); }} />
              : <POForm key={createFor ? `for-${createFor.orderId}-${createFor.k}` : `new-${formKey}`} companyId={companyId} company={selectedCompany} vendors={vendors} orders={orders} pos={pos} jobs={jobs} buys={buys}
                presetOrderId={createFor?.orderId} presetItems={createFor?.items} presetNo={createFor?.no}
                onClose={() => { setCreateFor(null); setFormKey(k => k + 1); }}
                onSaved={(p, text) => { setCreateFor(null); setFormKey(k => k + 1); setReload(x => x + 1); setNote(text); }} />}
        </div>
      )}
      {(tab === 'list' || tab === 'approval' || tab === 'rejected') && (
        <POList key={tab} kind={tab} list={groups[tab]} gapsUnder={tab === 'list' ? gapsUnder : null} loading={loading} soMap={soMap} slot={slot} companyId={companyId} canApprove={canApprove}
          onPrint={async p => {
            setNote(`Preparing the print of PO ${p.poNo || p.orderId}…`);
            const r = await printPO({ po: p, company: selectedCompany, companyId, order: soMap[String(p.linkedSalesOrderId)], user });
            setNote(r?.error ? r.error : r?.notPrinted?.length ? `PO ${p.poNo || p.orderId} printed with its files. Not printed (open them separately): ${r.notPrinted.join(', ')}.` : r?.files ? `PO ${p.poNo || p.orderId} printed with its ${r.files} spec / attachment file(s).` : null);
          }}
          onEdit={p => { setNote(null); setEditing(p); }} setNote={setNote}
          onCreateNo={no => { setNote(null); setEditing(null); setCreateFor({ no, k: Date.now() }); navigate('/beta/po?tab=create'); }}
          onStatus={async (p, s) => {
            try { await setStatus(p, s); setNote(`PO ${p.poNo || p.orderId} ${s === 'approved' ? 'approved' : s === 'rejected' ? 'rejected' : s === 'cancelled' ? 'cancelled — its qty is back in Order Pending' : 'updated'}.`); return true; }
            catch (e) { setNote(e.response?.data?.error || 'Could not change the PO status.'); return false; }
          }}
          onDeleted={p => { setReload(x => x + 1); setNote(`Deleted PO ${p.poNo || p.orderId} (${p.vendorName || '—'}).`); }} />
      )}
      {tab === 'orders' && (
        <OrderPending rows={orderRows} loading={loading} slot={slot} company={selectedCompany} user={user}
          onDirect={(o, i) => setDirect({ o, i })}
          onPo={(o, items) => { setNote(null); setCreateFor({ orderId: o.orderId, items, k: Date.now() }); navigate('/beta/po?tab=create'); }} />
      )}
      {direct && <DirectBuy o={direct.o} i={direct.i} row={orderRows.find(r => String(r.o.orderId) === String(direct.o.orderId))} companyId={companyId}
        onClose={() => setDirect(null)} onSaved={t => { setDirect(null); setReload(x => x + 1); setNote(t); }} />}
    </div>
  );
}

/* ── Bought directly (no PO / bill): material taken from an unregistered seller and paid — saved as a
   "direct purchase" expense of the order (goes for approval); paid in cash → a cash payment to the seller too.
   Its qty is no longer due for a PO. ── */
const DB_CSS = `
.db-bg { position:fixed; inset:0; background:rgba(16,24,40,.45); display:flex; align-items:center; justify-content:center; z-index:1000; }
.db { width:560px; max-width:94vw; max-height:92vh; overflow:auto; background:#fff; border-radius:8px; box-shadow:0 20px 50px rgba(0,0,0,.25); font-size:12.5px; }
.db h2 { margin:0; padding:12px 16px; font-size:15px; color:#03444f; border-bottom:1px solid #E4E7EC; }
.db .bd { padding:12px 16px; display:grid; grid-template-columns:130px 1fr; gap:8px 10px; align-items:center; }
.db .bd label { font-weight:600; color:#344054; } .db .bd label i { color:#D92D20; font-style:normal; }
.db .bd input, .db .bd select, .db .bd textarea { height:30px; border:1px solid #B9D0D3; border-radius:4px; padding:0 8px; font:inherit; width:100%; box-sizing:border-box; }
.db .bd textarea { height:52px; padding:6px 8px; resize:vertical; }
.db .row2 { display:flex; gap:8px; } .db .row2 > * { flex:1; }
.db .info { grid-column:1 / -1; padding:8px 10px; border-radius:6px; background:#F4FAFB; border:1px solid #CFE3E6; color:#344054; line-height:1.5; }
.db .tot { font-weight:700; color:#101828; }
.db .err { grid-column:1 / -1; color:#B42318; font-weight:600; }
.db .ft { display:flex; justify-content:flex-end; gap:8px; padding:10px 16px; border-top:1px solid #E4E7EC; }
.db .ft button { height:32px; padding:0 14px; border-radius:4px; border:1px solid #B9D0D3; background:#fff; font:inherit; font-weight:600; cursor:pointer; }
.db .ft button.pri { background:#03444f; color:#fff; border-color:#03444f; }
`;
function DirectBuy({ o, i, row, companyId, onClose, onSaved }) {
  const x = row ? row.items.find(y => y.i === i) : null;
  const it = x ? x.it : soLines(o)[i] || {};
  const name = soItemName(it);
  const [v, setV] = useState(() => ({ date: new Date().toISOString().slice(0, 10), seller: '', mobile: '', place: '', qty: x && x.due > 0 ? String(x.due) : '', rate: '', paid: 'cash', notes: '' }));
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = k => e => { const val = e.target.value; setV(p => ({ ...p, [k]: val })); setErr(''); };
  const total = Math.round(n(v.qty) * n(v.rate) * 100) / 100;
  const save = async () => {
    if (!v.seller.trim()) return setErr('Enter the seller’s name.');
    if (!(n(v.qty) > 0)) return setErr('Enter the qty bought.');
    if (x && n(v.qty) > x.due + 0.0001 && !window.confirm(`Only ${num(x.due)} of ${name} is still due — save ${num(n(v.qty))} anyway?`)) return;
    if (!(n(v.rate) > 0)) return setErr('Enter the rate.');
    setBusy(true);
    const unit = it.unit || 'NOS';
    const desc = `${name} — ${num(n(v.qty))} ${unit} @ ₹ ${money(n(v.rate))} · bought directly, no PO / bill (unregistered seller)`;
    try {
      const r = await axios.post('/api/accounts/expenses', {
        companyId, expenseType: 'manufacturing', expenseCategory: DIRECT_CAT, category: DIRECT_CAT, date: v.date, description: desc,
        amount: String(total), taxRate: '0', grandTotal: total, rcm: false, invoiceNo: '', notes: v.notes.trim(), status: 'pending',
        vendor: '', vendorId: '', vendorName: v.seller.trim(), partyKind: 'other', partyGstin: '', partyAddress: v.place.trim(), partyPhone: v.mobile.trim(),
        soId: String(o.orderId), orderNo: String(o.orderNo || ''), clientName: o.customerName || o.party || '', ledgerId: '', ledgerName: '',
        paidBy: v.paid === 'cash' ? 'Cash' : '',
        directBuy: { soLine: i, itemName: name, itemCode: it.itemCode || '', qty: n(v.qty), unit, rate: n(v.rate) },
      }, { params: { companyId } });
      const id = r.data?.expenseId;
      let up = '';
      if (files.length && id) {
        try { const fd = new FormData(); files.forEach(f => fd.append('files', f)); await axios.post(`/api/accounts/expenses/${id}/upload`, fd, { params: { companyId } }); up = ` ${files.length} file(s) attached.`; }
        catch { up = ' The files could not be attached — attach them on the expense.'; }
      }
      let pay = '';
      if (v.paid === 'cash' && id) {
        try {
          const p = await axios.post('/api/accounts/payments', { companyId, date: v.date, paymentMode: 'Cash', bankId: '', referenceNo: '', notes: `Cash paid for ${desc}`,
            amount: total.toFixed(2), type: 'payment', status: 'pending', entityType: 'ledger', entityId: '', entityName: v.seller.trim(), party: v.seller.trim(),
            orderId: id, orderType: '', linkedExpenses: [{ expenseId: id, expNo: `EXP-${id}`, amount: total }], purpose: desc }, { params: { companyId } });
          pay = ` Cash payment ${p.data?.paymentId || ''} made with it.`;
        } catch { pay = ' The cash payment could not be saved — enter it in Account → Payment against this expense.'; }
      }
      onSaved(`${name} of ${o.orderNo || o.orderId}: ${num(n(v.qty))} bought directly from ${v.seller.trim()} — expense EXP-${id} sent for approval.${pay}${up}`);
    } catch (e) { setErr(e.response?.data?.error || 'Could not save.'); setBusy(false); }
  };
  return (
    <div className="db-bg" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <style>{DB_CSS}</style>
      <div className="db" role="dialog" aria-modal="true" aria-label="Bought directly" onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose(); }}>
        <h2>Bought directly — no PO / bill</h2>
        <div className="bd">
          <div className="info">Order <b>{o.orderNo || o.orderId}</b> · {endLabel(o)}<br /><b>{name}</b> — order {num(n(it.qty))} {it.unit || ''}{x ? <>, still due <b>{num(x.due)}</b></> : null}</div>
          <label>Date <i>*</i></label><input type="date" value={v.date} onChange={set('date')} disabled={busy} />
          <label>Seller name <i>*</i></label><input value={v.seller} onChange={set('seller')} disabled={busy} placeholder="Person / shop (unregistered — no GSTIN)" autoFocus />
          <label>Mobile</label><input value={v.mobile} onChange={set('mobile')} disabled={busy} inputMode="tel" />
          <label>Place / address</label><input value={v.place} onChange={set('place')} disabled={busy} placeholder="Village / town" />
          <label>Qty <i>*</i></label><div className="row2"><input value={v.qty} onChange={set('qty')} disabled={busy} inputMode="decimal" /><input value={it.unit || 'NOS'} readOnly tabIndex={-1} /></div>
          <label>Rate (₹) <i>*</i></label><input value={v.rate} onChange={set('rate')} disabled={busy} inputMode="decimal" />
          <label>Amount</label><span className="tot">₹ {money(total)} <span style={{ fontWeight: 500, color: '#667085' }}>(no GST)</span></span>
          <label>Paid</label><select value={v.paid} onChange={set('paid')} disabled={busy}>
            <option value="cash">Paid in cash — make the cash payment too</option>
            <option value="later">UPI / bank / not paid yet — I will enter it in Payment</option>
          </select>
          <label>Notes</label><textarea value={v.notes} onChange={set('notes')} disabled={busy} placeholder="e.g. delivered at site by tractor" />
          <label>Photo / slip</label><input type="file" multiple onChange={e => setFiles([...(e.target.files || [])])} disabled={busy} style={{ height: 'auto', padding: 4 }} />
          <div className="info">Saved as an expense of this order (<i>{DIRECT_CAT}</i>) and sent for approval. Print its voucher from Account → Expense and get the seller’s signature on it — that is the bill for this purchase. This qty is no longer due for a PO.</div>
          {err && <div className="err">{err}</div>}
        </div>
        <div className="ft">
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save & send for approval'}</button>
        </div>
      </div>
    </div>
  );
}

/* an order that came from Prop (we are its Partnership): the end client and Prop's order no. */
/* _via from /api/interco/via also finds orders typed in by hand (customer = Prop, Customer PO = Prop's PO no.) */
const viaOf = so => { const ic = so && so.interco; return (so && so._via) || (ic && ic.kind === 'from-partner' ? ic : null); };
const viaText = so => { const ic = viaOf(so); return ic ? ` ${ic.endClient || ''} ${ic.fromSoNo || ''} ${ic.fromPoNo || ''}` : ''; };
const ClientCell = ({ so }) => {
  const ic = viaOf(so);
  if (!ic) return <>{(so && (so.customerName || so.party)) || '—'}</>;
  return (<>
    <b style={{ display: 'block', color: '#101828' }}>{ic.endClient || '—'}</b>
    <span style={{ display: 'block', marginTop: 2, fontSize: 11, color: '#5925DC', fontWeight: 600 }}>
      Via {ic.fromCompany || so.customerName || 'Prop'}{ic.fromSoNo ? <> · Order <b>{ic.fromSoNo}</b></> : null}
    </span>
  </>);
};

/* ── PO List / Approval Pending / Reject ── */
/* one line per PO item (like Order Pending); PO columns span its items */
const PCOLS = [['Order No. / File No.', '8.2%'], ['Client', '10%'], ['Vendor', '10.5%'], ['PO Date', '6.2%'], ['PO No.', '8.6%'], ['Product', '13.5%'],
  ['Order Qty', '5%', 'c'], ['PO Qty', '4.6%', 'c'], ['Rate', '6.2%', 'r'], ['Taxable', '7%', 'r'], ['GST', '6%', 'r'], ['Amount', '7%', 'r'], ['Delivery', '6.2%'], ['St.', '3%', 'c']];
/* taxable / GST / total of one PO line */
const lineVal = pl => {
  const gross = n(pl.qty) * n(pl.rate), taxable = gross - gross * Math.min(100, n(pl.discount)) / 100, gst = taxable * n(pl.gstPercent ?? pl.gst) / 100;
  return { taxable, gst, total: taxable + gst };
};

function POList({ kind, list, gapsUnder, loading, soMap, slot, companyId, canApprove, onEdit, onStatus, onDeleted, setNote, onPrint, onCreateNo }) {
  const [fySel, setFySel] = useState(() => (kind === 'list' ? [fyOf(new Date())] : []));   // current FY by default on the PO list
  const [q, setQ] = useState('');
  const [selId, setSelId] = useState(null);
  const editingNow = useEditing('po');   // { poId: [{ userName, since, mine }] } — POs open for editing right now
  const [ask, setAsk] = useState(null);   // { kind: 'delete' | 'reject' | 'approve' | 'cancel', p }
  const [busy, setBusy] = useState(false);
  useClearSel(ask ? null : selId, setSelId, '.sb-t tbody.og, .sb-tools, .sb-ask');
  const all = useMemo(() => list || [], [list]);
  const fyList = useMemo(() => fyCounts(all, p => p.poDate), [all]);
  const shown = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(p => (!fySel.length || fySel.includes(fyOf(p.poDate)))
      && (!w.length || w.every(x => `${p.poNo || ''} ${p.orderId} ${p.vendorName || ''} ${vendorCode(p)} ${p.vendorGstin || ''} ${soMap[String(p.linkedSalesOrderId)]?.orderNo || ''} ${soMap[String(p.linkedSalesOrderId)]?.customerName || ''}${viaText(soMap[String(p.linkedSalesOrderId)])} ${(p.items || []).map(i => i.itemName).join(' ')}`.toLowerCase().includes(x))));
  }, [all, fySel, q, soMap]);
  /* missing PO numbers, each under the next higher PO (FY filter applies; search finds them by number or "missing") */
  const [showGaps, setShowGaps] = useState(true);
  const gapList = useMemo(() => Object.values(gapsUnder || {}).flat().filter(g => !fySel.length || fySel.includes(g.fy)), [gapsUnder, fySel]);
  const display = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    const ok = g => showGaps && (!fySel.length || fySel.includes(g.fy)) && (!w.length || w.every(x => `${g.no} missing not entered`.toLowerCase().includes(x)));
    const out = [], seen = new Set();
    shown.forEach(p => { out.push({ p }); ((gapsUnder || {})[String(p.poNo || p.poNumber || '').trim()] || []).filter(ok).forEach(g => { seen.add(g.no); out.push({ gap: g }); }); });
    if (w.length) gapList.filter(g => !seen.has(g.no) && ok(g)).forEach(g => out.push({ gap: g }));
    return out;
  }, [shown, gapsUnder, gapList, showGaps, fySel, q]);
  const sel = shown.find(p => String(p.orderId) === String(selId)) || null;
  const live = shown.filter(p => p.status !== 'cancelled');
  const sum = k => live.reduce((s, p) => s + n(p[k]), 0);

  const doDelete = async p => {
    setBusy(true);
    try { await axios.delete(`/api/purchase-orders/${p.orderId}`, { params: { companyId } }); setAsk(null); setSelId(null); onDeleted(p); }
    catch (e) { setNote(e.response?.data?.error || 'Could not delete the PO.'); }
    finally { setBusy(false); }
  };
  const doStatus = async (p, s) => { setBusy(true); const ok = await onStatus(p, s); setBusy(false); if (ok) { setAsk(null); setSelId(null); } };

  return (
    <>
      {slot && createPortal(<>
        <FyFilter list={fyList} total={all.length} sel={fySel} setSel={setFySel} />
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search PO no., vendor, order, client, item…" aria-label="Search POs" />
        {gapsUnder && gapList.length > 0 && (
          <label className={`po-gapchk${showGaps ? ' on' : ''}`} title="PO numbers skipped in the series — double-click one to create it">
            <input type="checkbox" checked={showGaps} onChange={e => setShowGaps(e.target.checked)} />Missing nos. <b>{gapList.length}</b>
          </label>
        )}
        <div className="sb-tools">
          <span className="sb-picked">{sel ? <>Selected: <b>{sel.poNo || sel.orderId}</b></> : 'Click a PO to select'}</span>
          {kind === 'approval' && <>
            <button type="button" className="sb-tbtn ok" disabled={!sel || !canApprove || busy} title={canApprove ? 'Approve this PO' : 'You do not have the right to approve POs'} onClick={() => setAsk({ kind: 'approve', p: sel })}><Svg name="check" size={13} />Approve</button>
            <button type="button" className="sb-tbtn del" disabled={!sel || !canApprove || busy} title={canApprove ? 'Reject this PO' : 'You do not have the right to approve POs'} onClick={() => setAsk({ kind: 'reject', p: sel })}><Svg name="x" size={13} />Reject</button>
          </>}
          <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => onPrint(sel)}><Svg name="file" size={13} />Print</button>
          <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => onEdit(sel)}><Svg name="settings" size={13} />Edit</button>
          {kind === 'list' && <button type="button" className="sb-tbtn del" disabled={!sel || busy || sel.status === 'cancelled'} title={sel?.status === 'cancelled' ? 'This PO is already cancelled' : 'Cancel this PO (it stays in the list as Cancelled)'} onClick={() => setAsk({ kind: 'cancel', p: sel })}><Svg name="x" size={13} />Cancel PO</button>}
          <button type="button" className="sb-tbtn del" disabled={!sel || busy} onClick={() => setAsk({ kind: 'delete', p: sel })}><Svg name="x" size={13} />Delete</button>
        </div>
      </>, slot)}
      {ask && (
        <div className={`sb-ask${ask.kind === 'approve' ? ' ok' : ''}`} role="alertdialog" aria-label="Confirm">
          <span>{ask.kind === 'delete' ? <><b>Delete PO {ask.p.poNo || ask.p.orderId}</b> ({ask.p.vendorName || '—'}, ₹ {money(ask.p.grandTotal)})? This cannot be undone.</>
            : ask.kind === 'cancel' ? <><b>Cancel PO {ask.p.poNo || ask.p.orderId}</b> ({ask.p.vendorName || '—'}, ₹ {money(ask.p.grandTotal)})? It stays in the list as Cancelled; its qty goes back to Order Pending and it is left out of dues and totals.</>
            : ask.kind === 'approve' ? <><b>Approve PO {ask.p.poNo || ask.p.orderId}</b> — {ask.p.vendorName || '—'}, ₹ {money(ask.p.grandTotal)}?</>
              : <><b>Reject PO {ask.p.poNo || ask.p.orderId}</b> — {ask.p.vendorName || '—'}? It moves to Reject; it can be edited and sent again.</>}</span>
          <button type="button" className="sb-abtn" onClick={() => setAsk(null)} disabled={busy}>{ask.kind === 'cancel' ? 'No' : 'Cancel'}</button>
          {ask.kind === 'delete' && <button type="button" className="sb-abtn danger" onClick={() => doDelete(ask.p)} disabled={busy}>{busy ? 'Deleting…' : 'Yes, delete'}</button>}
          {ask.kind === 'approve' && <button type="button" className="sb-abtn" style={{ background: '#067647', borderColor: '#067647', color: '#fff' }} onClick={() => doStatus(ask.p, 'approved')} disabled={busy}>{busy ? 'Approving…' : 'Yes, approve'}</button>}
          {ask.kind === 'cancel' && <button type="button" className="sb-abtn danger" onClick={() => doStatus(ask.p, 'cancelled')} disabled={busy}>{busy ? 'Cancelling…' : 'Yes, cancel PO'}</button>}
          {ask.kind === 'reject' && <button type="button" className="sb-abtn danger" onClick={() => doStatus(ask.p, 'rejected')} disabled={busy}>{busy ? 'Rejecting…' : 'Yes, reject'}</button>}
        </div>
      )}
      <div className="sb-kpi">
        <div className="sb-k"><small>POs</small><b>{live.length}{live.length < shown.length ? <small style={{ fontWeight: 500 }}> + {shown.length - live.length} cancelled</small> : null}</b></div>
        <div className="sb-k"><small>Taxable</small><b>₹ {BIG.format(sum('subTotal'))}</b></div>
        <div className="sb-k"><small>GST</small><b>₹ {BIG.format(sum('totalGST'))}</b></div>
        <div className="sb-k ok"><small>PO Amount</small><b>₹ {BIG.format(sum('grandTotal'))}</b></div>
      </div>
      <div className="sb-list">
        <table className="sb-t pl op">
          <colgroup>{PCOLS.map(([h, w]) => <col key={h} style={{ width: w }} />)}</colgroup>
          <thead><tr>{PCOLS.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
          {loading ? <tbody><tr><td colSpan={PCOLS.length} className="sb-empty">Loading…</td></tr></tbody>
            : !display.length ? <tbody><tr><td colSpan={PCOLS.length} className="sb-empty">{q ? `No PO matches “${q}”.` : kind === 'approval' ? 'No PO is waiting for approval.' : kind === 'rejected' ? 'No rejected PO.' : 'No purchase orders.'}</td></tr></tbody>
              : display.map(d => {
                if (d.gap) return (
                  <tbody key={`gap-${d.gap.no}`} className="gap" onClick={() => setSelId(null)} onDoubleClick={() => onCreateNo(d.gap.no)} title="Not entered — double-click to create this PO">
                    <tr>
                      <td colSpan={4} className="gapmsg">Not entered — double-click to create</td>
                      <td className="no">{d.gap.no}</td>
                      {PCOLS.slice(5, -1).map(([c]) => <td key={c} />)}
                      <td className="c"><span className="sb-dot" style={{ background: '#F79009' }} title="Missing">M</span></td>
                    </tr>
                  </tbody>
                );
                const p = d.p;
                const so = soMap[String(p.linkedSalesOrderId)];
                const st = stOf(p.status);
                const id = String(p.orderId);
                const items = (p.items || []).filter(i => i && (i.itemName || i.description));
                const rowsOf = items.length ? items : [null];
                const span = rowsOf.length;
                /* the order line of this product (its SO qty) */
                const soQty = pl => { const it = so && soLines(so).find((x, i) => onSoLine(pl, x, i)); return it ? `${num(n(it.qty))} ${it.unit || ''}` : null; };
                return (
                  <tbody key={id} className={`og${selId === id ? ' sel' : ''}${p.status === 'cancelled' ? ' cx' : ''}`} onClick={() => setSelId(id)} onDoubleClick={() => { setSelId(id); onEdit(p); }}
                    title="Click to select · double-click to edit" aria-selected={selId === id}>
                    {rowsOf.map((pl, i) => {
                      const v = pl ? lineVal(pl) : null, oq = pl ? soQty(pl) : null;
                      return (
                        <tr key={i}>
                          {i === 0 && <>
                            <td rowSpan={span} className="no">{so ? so.orderNo : p.linkedSalesOrderId ? <span className="mut">{p.linkedSalesOrderId}</span> : <span className="mut">—</span>}</td>
                            <td rowSpan={span}>{so ? <ClientCell so={so} /> : '—'}</td>
                            <td rowSpan={span} className="cl">{dash(p.vendorName)}<VCode c={vendorCode(p)} /></td>
                            <td rowSpan={span} className="nw">{fdate(p.poDate)}</td>
                            <td rowSpan={span} className="bno">{p.poNo || p.poNumber || p.orderId}
                              {(() => { const o = (editingNow[id] || []).filter(x => !x.mine); return o.length ? <><style>{EDT_CSS}</style><div className="po-edt" title={`Open for editing by ${o.map(x => `${x.userName} since ${sinceText(x.since)}`).join(', ')}`}>✎ {o.map(x => x.userName).join(', ')}</div></> : null; })()}</td>
                          </>}
                          {pl ? <>
                            <td>{pl.itemName || pl.description}</td>
                            <td className="c">{oq || <span className="mut">—</span>}</td>
                            <td className="c">{num(n(pl.qty))} {pl.unit || ''}</td>
                            <td className="r">{money(pl.rate)}</td>
                            <td className="r">{money(v.taxable)}</td>
                            <td className="r">{money(v.gst)}</td>
                            <td className="r"><b>{money(v.total)}</b></td>
                          </> : <td colSpan={7} className="mut">No items</td>}
                          {i === 0 && <>
                            <td rowSpan={span} className="nw">{p.deliveryDate ? fdate(p.deliveryDate) : <span className="mut">—</span>}</td>
                            <td rowSpan={span} className="c"><span className="sb-dot" style={{ background: st[1] }} title={st[2]}>{st[0]}</span></td>
                          </>}
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
          {!loading && shown.length > 0 && <tfoot><tr>
            <td colSpan={9}>Total ({live.length} POs{live.length < shown.length ? ', cancelled left out' : ''} — PO amounts incl. freight / round off)</td><td className="r">{money(sum('subTotal'))}</td><td className="r">{money(sum('totalGST'))}</td><td className="r">{money(sum('grandTotal'))}</td><td colSpan={2} />
          </tr></tfoot>}
        </table>
      </div>
    </>
  );
}

/* how a product with nothing due is covered: on PO / our factory / bought directly */
const coverText = x => '✓ ' + [x.lines.length && 'on PO', x.mfg > 0 && 'factory', x.direct > 0 && 'direct buy'].filter(Boolean).join(' + ');
/* ── Order Pending: each order's products — SO qty, the POs made for it (vendor, PO no., qty, rate, value),
   blank where no PO is made yet. Tick products of one order → Create PO. ── */
const OCOLS = [['', '2.6%'], ['Order ID', '8.4%'], ['Client', '11.5%'], ['Product', '15.5%'], ['SO Qty', '5%', 'c'], ['Vendor', '11%'], ['PO No.', '9.4%'], ['PO Date', '6.6%'],
  ['Qty', '4.4%', 'c'], ['Rate', '6%', 'r'], ['Taxable', '6.8%', 'r'], ['GST', '5.8%', 'r'], ['PO Value', '7%', 'r']];

function OrderPending({ rows, loading, slot, onPo, onDirect, company, user }) {
  const [fySel, setFySel] = useState(() => [fyOf(new Date())]);
  const [q, setQ] = useState('');
  const [onlyDue, setOnlyDue] = useState(false);   // only orders that still have qty without a PO (all are shown by default)
  const [pick, setPick] = useState(null);          // { orderId, items: [item positions] }
  useClearSel(pick, setPick, '.sb-t tbody.og, .sb-tools');
  const base = useMemo(() => rows.filter(r => !onlyDue || r.due > 0), [rows, onlyDue]);
  const fyList = useMemo(() => fyCounts(base, r => r.o.orderDate), [base]);
  const shown = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    return base.filter(r => (!fySel.length || fySel.includes(fyOf(r.o.orderDate)))
      && (!w.length || w.every(x => `${r.o.orderNo} ${r.o.customerName || ''}${viaText(r.o)} ${r.o.customerPO || ''} ${r.items.map(i => soItemName(i.it) + ' ' + i.lines.map(l => `${l.p.vendorName} ${l.p.poNo}`).join(' ')).join(' ')}`.toLowerCase().includes(x))));
  }, [base, fySel, q]);
  const picked = pick ? rows.find(r => String(r.o.orderId) === String(pick.orderId)) : null;
  const toggle = (r, i) => setPick(p => {
    if (!p || String(p.orderId) !== String(r.o.orderId)) return { orderId: r.o.orderId, items: [i] };   // another order: start again
    const items = p.items.includes(i) ? p.items.filter(x => x !== i) : [...p.items, i];
    return items.length ? { ...p, items } : null;
  });
  const products = shown.reduce((s2, r) => s2 + r.items.filter(i => i.due > 0).length, 0);
  /* the printed Order Pending: company header, summary, each order with its products and how each is covered */
  const doPrint = () => {
    const orders = shown.map(r => ({
      no: String(r.o.orderNo || r.o.orderId), date: fdate(r.o.orderDate), client: viaOf(r.o) ? `${viaOf(r.o).endClient || '—'} (via ${viaOf(r.o).fromCompany || r.o.customerName || 'Prop'}${viaOf(r.o).fromSoNo ? ` · Order ${viaOf(r.o).fromSoNo}` : ''})` : r.o.customerName || r.o.party || '—',
      items: r.items.map(x => ({
        name: soItemName(x.it), addon: !!x.it.addon, qty: num(n(x.it.qty)), unit: x.it.unit || '', due: x.due,
        status: x.due > 0 ? `Due ${num(x.due)}` : coverText(x),
        lines: [
          ...x.lines.map(l => { const v = lineVal(l.pl); return { vendor: l.p.vendorName || '—', code: vendorCode(l.p), poNo: l.p.poNo || l.p.poNumber || String(l.p.orderId), poDate: fdate(l.p.poDate), qty: num(n(l.pl.qty)), rate: n(l.pl.rate), taxable: v.taxable, gst: v.gst, total: v.total }; }),
          ...(x.mfg > 0 ? [{ factory: true, jobs: x.jobs.map(j => j.jobNo).join(', '), note: `Job sheet${x.jobs.length === 1 && x.jobs[0].status ? ` · ${x.jobs[0].status}` : ''}`, qty: num(x.mfg) }] : []),
          ...(x.buys || []).map(e => ({ direct: true, seller: e.vendorName || e.sellerName || '—', note: `EXP-${e.expenseId} · ${fdate(e.date)} · ₹ ${money(e.grandTotal || e.amount)}`, qty: num(n(e.directBuy.qty)) })),
        ],
      })),
    }));
    const fy = fySel.length ? fySel.map(k => `FY ${String(k).slice(2)}-${String(+k + 1).slice(2)}`).join(', ') : 'All years';
    printOrderPending({ orders, company, user, filter: [fy, onlyDue ? 'Only pending' : 'All orders', q && `“${q}”`].filter(Boolean).join(' · '),
      stats: [['Orders shown', shown.length], ['Orders with qty left for PO', shown.filter(r => r.due > 0).length], ['Products left for PO', products],
        ['Made in our factory', shown.reduce((t, r) => t + r.items.filter(i => i.mfg > 0).length, 0)]] });
  };
  // the top bar's "Print list" prints this format on this page
  useEffect(() => { window.__erpPagePrint = doPrint; return () => { if (window.__erpPagePrint === doPrint) delete window.__erpPagePrint; }; });

  return (
    <>
      {slot && createPortal(<>
        <FyFilter list={fyList} total={base.length} sel={fySel} setSel={setFySel} />
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search order, client, product, vendor, PO…" aria-label="Search orders" />
        <label className={`sb-chk${onlyDue ? ' on' : ''}`}><input type="checkbox" checked={onlyDue} onChange={e => setOnlyDue(e.target.checked)} />Only pending</label>
        <div className="sb-tools">
          <span className="sb-picked">{picked ? <>Selected: <b>{picked.o.orderNo}</b> · {pick.items.length} product(s)</> : 'Tick products, or double-click an order'}</span>
          <button type="button" className="sb-tbtn" disabled={loading || !shown.length} onClick={doPrint}><Svg name="file" size={13} />Print</button>
          <button type="button" className="sb-tbtn" disabled={!picked || pick.items.length !== 1} title="Tick one product bought without a PO (e.g. from an unregistered seller, paid in cash)" onClick={() => onDirect(picked.o, pick.items[0])}><Svg name="wallet" size={13} />Bought directly (no PO)</button>
          <button type="button" className="sb-tbtn" disabled={!picked} onClick={() => onPo(picked.o, pick.items)}><Svg name="cart" size={13} />Create PO</button>
        </div>
      </>, slot)}
      <div className="sb-kpi" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <div className="sb-k due"><small>Orders with qty left for PO</small><b>{shown.filter(r => r.due > 0).length}</b></div>
        <div className="sb-k due"><small>Products left for PO</small><b>{products}</b></div>
      </div>
      <div className="sb-list">
        <table className="sb-t pl op">
          <colgroup>{OCOLS.map(([h, w], i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead><tr>{OCOLS.map(([h], i) => <th key={i}>{h}</th>)}</tr></thead>
          {loading ? <tbody><tr><td colSpan={OCOLS.length} className="sb-empty">Loading…</td></tr></tbody>
            : !shown.length ? <tbody><tr><td colSpan={OCOLS.length} className="sb-empty">{q ? `No order matches “${q}”.` : 'Every product of every order is on a purchase order.'}</td></tr></tbody>
              : shown.map(r => {
                const id = String(r.o.orderId);
                const mine = pick && String(pick.orderId) === id;
                const subOf = x => [...x.lines, ...(x.mfg > 0 ? [{ factory: true, jobs: x.jobs, qty: x.mfg }] : []), ...(x.buys || []).map(e => ({ direct: true, e }))];
                const span = r.items.reduce((s2, x) => s2 + Math.max(1, subOf(x).length), 0) || 1;
                let first = true;
                return (
                  <tbody key={id} className={`og${mine ? ' pick' : ''}`} onDoubleClick={() => onPo(r.o, mine ? pick.items : null)} title="Tick products and press Create PO · double-click to make the PO for this order">
                    {(r.items.length ? r.items : [null]).map((x, xi) => {
                      if (!x) return <tr key="none"><td /><td className="no">{r.o.orderNo}</td><td className="cl"><ClientCell so={r.o} /></td><td colSpan={10} className="mut">No products</td></tr>;
                      const sub = subOf(x).length ? subOf(x) : [null];
                      const chosen = mine && pick.items.includes(x.i);
                      return sub.map((l, li) => {
                        const head = first; first = false;
                        const v = l && l.pl ? lineVal(l.pl) : null;   // a PO line only (not factory / bought directly)
                        return (
                          <tr key={`${xi}-${li}`} className={chosen ? 'chosen' : ''}>
                            {li === 0 && <td rowSpan={sub.length} className="ck" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                              <input type="checkbox" checked={!!chosen} onChange={() => toggle(r, x.i)} aria-label={`Take ${soItemName(x.it)} of ${r.o.orderNo}`} /></td>}
                            {head && <>
                              <td rowSpan={span} className="no">{r.o.orderNo || r.o.orderId}<small style={{ display: 'block', fontWeight: 500, color: '#667085' }}>{fdate(r.o.orderDate)}</small></td>
                              <td rowSpan={span} className="cl"><ClientCell so={r.o} /></td>
                            </>}
                            {li === 0 && <>
                              <td rowSpan={sub.length} className="pr">{soItemName(x.it)}{x.it.addon ? <span className="po-ao">Add-on</span> : null}</td>
                              <td rowSpan={sub.length} className="c">{num(n(x.it.qty))} {x.it.unit || ''}
                                {x.due > 0 ? <span className="dueq">Due {num(x.due)}</span> : <span className="okq">{coverText(x)}</span>}</td>
                            </>}
                            {l && l.direct ? <>
                              <td className="cl dbv">{l.e.vendorName || l.e.sellerName || '—'}<small>Direct purchase · no PO / bill</small></td>
                              <td className="bno dbv">EXP-{l.e.expenseId}<small>{String(l.e.status || '').replace('_', ' ')}</small></td>
                              <td className="nw">{fdate(l.e.date)}</td>
                              <td className="c">{num(n(l.e.directBuy.qty))}</td>
                              <td className="r">{money(l.e.directBuy.rate)}</td>
                              <td className="r">{money(l.e.amount)}</td>
                              <td className="r">0.00</td>
                              <td className="r"><b>{money(l.e.grandTotal || l.e.amount)}</b></td>
                            </> : l && l.factory ? <>
                              <td className="cl mfv">Our factory <small>made in-house</small></td>
                              <td className="bno mfv" colSpan={2}>{l.jobs.map(j => j.jobNo).join(', ')}<small>Job sheet{l.jobs.length > 1 ? 's' : ''}{l.jobs.length === 1 && l.jobs[0].status ? ` · ${l.jobs[0].status}` : ''}</small></td>
                              <td className="c">{num(l.qty)}</td>
                              <td className="mfv" colSpan={4}><small>Not bought — no PO needed</small></td>
                            </> : l ? <>
                              <td className="cl">{l.p.vendorName || '—'}<VCode c={vendorCode(l.p)} /></td>
                              <td className="bno">{l.p.poNo || l.p.poNumber || l.p.orderId}</td>
                              <td className="nw">{fdate(l.p.poDate)}</td>
                              <td className="c">{num(n(l.pl.qty))}</td>
                              <td className="r">{money(l.pl.rate)}</td>
                              <td className="r">{money(v.taxable)}</td>
                              <td className="r">{money(v.gst)}</td>
                              <td className="r"><b>{money(v.total)}</b></td>
                            </> : <>
                              <td className="blank" /><td className="blank" /><td className="blank" /><td className="blank" /><td className="blank" /><td className="blank" /><td className="blank" /><td className="blank" />
                            </>}
                          </tr>
                        );
                      });
                    })}
                  </tbody>
                );
              })}
        </table>
      </div>
    </>
  );
}
