/* Order Tracking (beta) — client orders of this company (Prop) and how each one is carried out:
 *   Direct (our own vendor PO) | Via Partnership (PO to the partner company, which buys and bills us) | Split.
 * Per order: PO to the Partnership → its sales order → its vendor PO → its bill to us → our bill to the client.
 * "PO to Partnership" opens the PO form with the partner, the order's items and rates = client rate − margin %.
 * "Divert" moves the qty of an old vendor PO to the Partnership: the old PO keeps what it supplied, its advance
 * stays here (shown until billed / refunded), and the Partnership's new vendor PO names the old PO.
 * In the partner company the tab "Orders from …" lists the orders that came from Prop (no client rate / margin).
 * Reconciliation: the Partnership's bills to Prop and receipts against Prop's purchase entries and payments.
 * Margin (Prop only): per PO to the Partnership — client value, PO value, margin. */
import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Svg } from '../../components/ui/Icon';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../utils/permissions';
import { CSS as SALES_CSS } from './BetaSales';
import POForm, { soLines, soItemName, onSoLine } from './BetaPOForm';

const n = v => parseFloat(v) || 0;
const money = v => (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fdate = d => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : (d || '—'); };
const low = s => String(s || '').toLowerCase();
const cap = s => String(s || '').replace(/^./, c => c.toUpperCase());

const ROUTE = { none: ['Not decided', '#B42318', '#FEF3F2'], direct: ['Direct', '#344054', '#F2F4F7'], partner: ['Via Partnership', '#5925DC', '#F4F3FF'], split: ['Split', '#B54708', '#FFFAEB'] };
const STEP = {
  route: 'Route not decided — give a PO', approval: 'PO to Partnership awaiting approval', vendorpo: 'Partnership: vendor PO pending',
  partnerbill: 'Partnership: material / bill to us pending', clientbill: 'Our bill to the client pending', done: 'Done', cancelled: 'Cancelled',
};
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'route', label: 'Route not decided' },
  { key: 'vendorpo', label: 'Vendor PO pending' },
  { key: 'partnerbill', label: 'Partnership bill pending' },
  { key: 'clientbill', label: 'Client bill pending' },
  { key: 'diverted', label: 'Diverted' },
  { key: 'advance', label: 'Advance with vendor' },
  { key: 'done', label: 'Done' },
];

const CSS = `
.ot { height:100%; display:flex; flex-direction:column; background:#F5F7FA; font-size:12.5px; color:#101828; }
.ot-top { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px 14px; background:#fff; border-bottom:1px solid #EAECF0; }
.ot-top h1 { margin:0 10px 0 0; font-size:16px; font-weight:800; color:#03444f; display:flex; align-items:center; gap:7px; }
.ot-tab { height:30px; padding:0 12px; border:1px solid #D0D5DD; background:#fff; border-radius:6px; font:600 12.5px inherit; cursor:pointer; color:#344054; }
.ot-tab.on { background:#03444f; color:#fff; border-color:#03444f; }
.ot-grow { flex:1; }
.ot-srch { height:30px; width:240px; padding:0 10px; border:1px solid #D0D5DD; border-radius:6px; font:inherit; }
.ot-b { height:30px; padding:0 12px; border:1px solid #D0D5DD; background:#fff; border-radius:6px; font:600 12px inherit; cursor:pointer; color:#344054; display:inline-flex; align-items:center; gap:5px; white-space:nowrap; }
.ot-b:hover { background:#F9FAFB; } .ot-b.pri { background:#5925DC; border-color:#5925DC; color:#fff; } .ot-b.pri:hover { background:#4A1FB8; }
.ot-b.warn { background:#fff; border-color:#F79009; color:#B54708; } .ot-b:disabled { opacity:.5; cursor:not-allowed; }
.ot-fl { display:flex; flex-wrap:wrap; gap:6px; padding:8px 14px; background:#fff; border-bottom:1px solid #EAECF0; }
.ot-chip { height:26px; padding:0 10px; border-radius:13px; border:1px solid #D0D5DD; background:#fff; font:600 11.5px inherit; cursor:pointer; color:#475467; }
.ot-chip.on { background:#E8F3F4; border-color:#03444f; color:#03444f; } .ot-chip i { font-style:normal; margin-left:5px; padding:0 6px; border-radius:8px; background:#F2F4F7; }
.ot-cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:8px; padding:10px 14px 0; }
.ot-card { background:#fff; border:1px solid #EAECF0; border-radius:8px; padding:9px 12px; }
.ot-card small { display:block; color:#667085; font-weight:600; } .ot-card b { font-size:18px; }
.ot-body { flex:1; min-height:0; overflow:auto; background:#fff; margin-top:8px; border-top:1px solid #A9CDD2; }
.ot-tbl { width:100%; border-collapse:separate; border-spacing:0; background:#fff; font-size:11.5px; }
.ot-tbl th { position:sticky; top:0; z-index:2; background:#D4EBEE; color:#000; font-weight:700; font-size:11px; text-align:left; padding:7px 6px; border-bottom:1px solid #A9CDD2; border-right:1px solid #A9CDD2; white-space:nowrap; }
.ot-tbl td { padding:5px 6px; border-bottom:1px solid #9FC3C8; border-right:1px solid #000; vertical-align:middle; background:#fff; line-height:1.35; }
.ot-tbl th:last-child, .ot-tbl td:last-child { border-right:none; }
.ot-tbl tr.rw { cursor:pointer; } .ot-tbl tr.rw:hover td { background:#EAF4F5 !important; } .ot-tbl tr.open td { background:#E3F1F3 !important; }
.ot-tbl tr.det > td { background:#F8FBFB; padding:8px 10px; }
.ot-tbl .ot-b { height:24px; padding:0 9px; font-size:11px; }
.ot-tbl td.no b { color:#03444f; } .ot-tbl td.no .mut { margin-left:6px; font-size:10.5px; }
.ot-tbl .r { text-align:right; white-space:nowrap; } .ot-tbl .mut { color:#98A2B3; }
.ot-rt { display:inline-block; padding:2px 8px; border-radius:10px; font-weight:700; font-size:11px; white-space:nowrap; }
.ot-st { font-weight:600; } .ot-st.done { color:#067647; } .ot-st.warn { color:#B54708; } .ot-st.bad { color:#B42318; }
.ot-adv { display:inline-block; margin-top:3px; padding:1px 7px; border-radius:9px; background:#FEF0C7; color:#93370D; font-weight:700; font-size:11px; }
.ot-chg { margin-top:3px; padding:2px 7px; font-size:11px; border-radius:6px; background:#FEF3F2; color:#B42318; font-weight:600; }
.ot-chain { display:flex; align-items:stretch; gap:5px; padding:4px 0 8px; overflow-x:auto; }
.ot-box { flex:1 1 0; min-width:128px; max-width:250px; padding:7px 9px; overflow-wrap:anywhere; border-radius:8px; border:1px solid #D0D5DD; background:#fff; }
.ot-box small { display:block; color:#667085; font-weight:700; font-size:10.5px; text-transform:uppercase; letter-spacing:.3px; }
.ot-box.ok { border-color:#75E0A7; background:#F6FEF9; } .ot-box.wait { border-color:#FEC84B; background:#FFFCF5; } .ot-box.no { border-style:dashed; color:#98A2B3; }
.ot-arr { align-self:center; color:#98A2B3; font-weight:800; }
.ot-sub { margin:8px 0 2px; font-weight:800; color:#344054; }
.ot-empty { padding:40px; text-align:center; color:#667085; }
.ot-note { margin:8px 14px 0; padding:8px 12px; border-radius:8px; background:#ECFDF3; border:1px solid #ABEFC6; color:#067647; font-weight:600; display:flex; gap:8px; }
.ot-note.err { background:#FEF3F2; border-color:#FECDCA; color:#B42318; } .ot-note button { margin-left:auto; border:0; background:none; font-size:16px; cursor:pointer; color:inherit; }
.ot-ov { position:fixed; inset:0; z-index:300; background:rgba(16,24,40,.45); display:flex; align-items:flex-start; justify-content:center; padding:3vh 2vw; }
.ot-dlg { background:#fff; border-radius:10px; width:min(760px,96vw); max-height:94vh; overflow:auto; box-shadow:0 20px 50px rgba(0,0,0,.3); }
.ot-dlg.big { width:min(1280px,98vw); height:94vh; display:flex; flex-direction:column; }
.ot-dh { display:flex; align-items:center; gap:8px; padding:12px 16px; border-bottom:1px solid #EAECF0; font-weight:800; font-size:14px; }
.ot-dh button { margin-left:auto; border:0; background:none; font-size:20px; cursor:pointer; }
.ot-db { padding:14px 16px; } .ot-df { display:flex; justify-content:flex-end; gap:8px; padding:12px 16px; border-top:1px solid #EAECF0; }
.ot-db label { display:block; font-weight:700; margin:10px 0 4px; } .ot-db select, .ot-db input[type=number], .ot-db input[type=text] { width:100%; height:32px; padding:0 9px; border:1px solid #D0D5DD; border-radius:6px; font:inherit; }
.ot-db table input { width:90px; height:28px; padding:0 6px; border:1px solid #D0D5DD; border-radius:6px; text-align:right; font:inherit; }
.ot-hint { color:#667085; margin-top:4px; }
.ot-steps { display:flex; align-items:center; margin:1px 0 4px; } .ot-steps i { width:10px; height:10px; border-radius:50%; background:#D0D5DD; flex:none; }
.ot-steps i.d { background:#12B76A; } .ot-steps i.c { background:#F79009; box-shadow:0 0 0 3px #FEF0C7; } .ot-steps b { width:14px; height:2px; background:#D0D5DD; flex:none; } .ot-steps b.d { background:#12B76A; }
.ot-steps span { margin-left:8px; color:#667085; font-size:11px; font-weight:600; white-space:nowrap; }
.ot-tbl tr.rw > td:first-child { white-space:nowrap; } .ot-car { display:inline-block; width:14px; color:#667085; font-weight:800; }
.ot-box.moved { border-color:#FDB022; background:#FFFAEB; } .ot-box .ln { margin-top:3px; }
.ot-tbl tr.rw > td:nth-child(2) { min-width:210px; } .ot-tbl tr.rw > td:nth-child(3) { min-width:150px; }
.ot-tbl td.ot-c { min-width:90px; font-weight:600; } .ot-c .nw { white-space:nowrap; display:inline-block; }
.ot-c i { font-style:normal; font-weight:800; margin-right:4px; } .ot-c b { font-weight:600; }
.ot-c small { display:block; color:#667085; font-size:10.5px; margin-top:2px; font-weight:500; }
.ot-c em { display:block; font-style:normal; font-size:10.5px; font-weight:700; margin-top:3px; }
.ot-tbl td.ot-c.d { background:#F3FCF6; color:#067647; } .ot-tbl td.ot-c.d b { color:#101828; font-weight:600; }
.ot-tbl td.ot-c.c { background:#FFF1D6; color:#B54708; } .ot-tbl td.ot-c.c b { color:#B54708; font-weight:700; }
.ot-tbl td.ot-c.l, .ot-tbl td.ot-c.na { text-align:center; color:#D0D5DD; } .ot-c .dot { font-size:20px; line-height:12px; }
.ot-tbl th.stp { text-align:center; white-space:normal; min-width:90px; line-height:1.25; vertical-align:middle; }
.ot-tbl th.stp span { color:#3E7C86; margin-right:3px; }
.ot-nt { margin-top:4px; }
.ot-tbl tr.rw > td:first-child, .ot-tbl tr.det > td { border-left:4px solid var(--sc, #D0D5DD); padding-left:8px; }
.ot-tbl tr.sc-bad { --sc:#F04438; } .ot-tbl tr.sc-warn { --sc:#F79009; } .ot-tbl tr.sc-us { --sc:#2E90FA; } .ot-tbl tr.sc-done { --sc:#12B76A; } .ot-tbl tr.sc-off { --sc:#D0D5DD; }
.ot-tip { padding:0 14px 6px; background:#fff; color:#667085; font-size:11.5px; border-bottom:1px solid #EAECF0; }
`;

const Box = ({ title, ok, wait, children }) => <div className={`ot-box ${ok ? 'ok' : wait ? 'wait' : 'no'}`}><small>{title}</small>{children}</div>;
const Arr = () => <span className="ot-arr">→</span>;
/* one step of an order = one cell: done (green ✓ and its number), waiting now (orange ▶ and who has to do it),
   later (grey ·), or not for this order (—) */
const Cell = ({ s }) => {
  if (!s || s.na) return <td className="ot-c na">—</td>;
  return (
    <td className={`ot-c ${s.st}`} title={[s.sub, s.st === 'c' && s.who ? `Who: ${s.who}` : ''].filter(Boolean).join(' · ') || undefined}>
      {s.st === 'l' ? <span className="dot">·</span> : <><i>{s.st === 'd' ? '✓' : '▶'}</i><b>{String(s.val || (s.st === 'd' ? 'Done' : 'Pending')).split(', ').map((x, i, a) => <span key={i} className="nw">{x}{i < a.length - 1 ? ', ' : ''}</span>)}</b></>}
    </td>
  );
};
/* the first step not done is the one waiting now */
const mark = steps => { let cur = false; return steps.map(x => { if (!x || x.na) return x; if (x.ok) return { ...x, st: 'd' }; if (!cur) { cur = true; return { ...x, st: 'c', val: x.now || '' }; } return { ...x, st: 'l' }; }); };
const nos = (l, k) => l.map(x => x && x[k]).filter(Boolean).join(', ');
const vpTxt = vs => vs.map(v => `${v.poNo}${v.status !== 'approved' ? ` (${v.status})` : ''}`).join(', ');
const scOf = step => (step === 'done' ? 'sc-done' : step === 'route' ? 'sc-bad' : step === 'cancelled' ? 'sc-off' : step === 'clientbill' ? 'sc-us' : 'sc-warn');
/* Prop: PO to Partnership | approved | Partnership order | Partnership vendor PO | Partnership bill to us | our bill to client */
function propCells(r) {
  const ch = r.chain; const all = f => ch.length > 0 && ch.every(f);
  const cb = { ok: r.clientBills.length > 0, val: nos(r.clientBills, 'billNo'), now: 'Pending', who: 'Us — make the bill' };
  if (!ch.length && r.route === 'none') return mark([{ ok: false, now: 'Give a PO', who: 'Us — divert to Partnership or our own vendor' }, {}, {}, {}, {}, cb]);
  if (!ch.length) return mark([{ ok: true, val: nos(r.direct, 'poNo'), sub: 'Direct — our own vendor' }, { na: true }, { na: true }, { na: true }, { na: true }, cb]);
  const vps = ch.flatMap(c => c.vendorPos);
  const moved = ch.flatMap(c => c.diverts);
  return mark([
    { ok: true, val: nos(ch, 'poNo'), sub: `${ch.map(c => c.margin).join(' / ')}% margin${moved.length ? ` · moved from ${nos(moved, 'poNo')}` : ''}` },
    { ok: all(c => c.status === 'approved'), val: 'Approved', now: 'Pending', who: 'Approver — another user' },
    { ok: all(c => !!c.partnerSo), val: nos(ch.map(c => c.partnerSo), 'orderNo'), now: 'Pending', who: 'Made by itself on approval' },
    { ok: all(c => c.vendorPos.some(v => v.status === 'approved')), val: vpTxt(vps), now: vps.length ? vpTxt(vps) : 'Pending', who: 'Partnership has to do' },
    { ok: all(c => c.partnerBills.length > 0), val: nos(ch.flatMap(c => c.partnerBills), 'billNo'), now: 'Pending', who: 'Partnership has to do' },
    cb,
  ]);
}
/* Partnership: our vendor PO | material sent (DC) | our bill to Prop | booked in Prop */
function partCells(r) {
  const from = r.from || 'Prop';
  if (r.step === 'cancelled') return [{ na: true }, { na: true }, { na: true }, { na: true }];
  const carry = (r.toCarry || []).length;
  const booked = r.bills.length > 0 && r.bills.every(b => b.propEntry && b.propEntry.status === 'approved');
  return mark([
    { ok: r.vendorPos.some(v => v.status === 'approved') && !carry, val: vpTxt(r.vendorPos), now: r.vendorPos.length ? vpTxt(r.vendorPos) : 'Pending',
      who: carry ? 'Us — press "Make vendor PO"' : r.vendorPos.length ? 'Approver — another user' : 'Us — PO › Order Pending' },
    { ok: r.dcs.length > 0, val: nos(r.dcs, 'dcNo'), now: 'Pending', who: 'Us — send the material' },
    { ok: r.bills.length > 0, val: nos(r.bills, 'billNo'), now: 'Pending', who: `Us — bill ${from}` },
    { ok: booked, val: nos(r.bills.map(b => b.propEntry), 'billNo'), now: r.bills.some(b => b.propEntry) ? 'Awaiting approval' : 'Not booked', who: `${from} has to do` },
  ]);
}

export default function BetaOrderTracking() {
  const { selectedCompany } = useCompany();
  const { user } = useAuth() || {};
  const companyId = selectedCompany?.companyId;
  const isAdmin = user?.role === 'admin';
  const canPo = can(user, 'purchaseOrder', 'create') || isAdmin;

  const [data, setData] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [err, setErr] = useState('');
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('prop');
  const [flt, setFlt] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState({});
  const [note, setNote] = useState(null);
  // for the PO form
  const [vendors, setVendors] = useState([]);
  const [orders, setOrders] = useState([]);
  const [pos, setPos] = useState([]);
  const [poFor, setPoFor] = useState(null);     // { orderId, diverts? }
  const [divert, setDivert] = useState(null);   // { row, groups: [{ po, lines: [{ soLine, itemName, poQty, left, qty }] }] }
  const [setup, setSetup] = useState(null);     // settings form
  const [rec, setRec] = useState(null);         // reconciliation
  const [mg, setMg] = useState(null);           // margin rows

  useEffect(() => {
    if (!companyId) return;
    setErr('');
    const p = { params: { companyId } };
    axios.get('/api/interco/tracking', p).then(r => setData(r.data)).catch(e => { setData({ prop: null, partner: [] }); setErr(e.response?.data?.error || 'Could not load the orders.'); });
    axios.get('/api/interco/settings', p).then(r => setCfg(r.data)).catch(() => setCfg(null));
    axios.get('/api/purchase-orders', p).then(r => setPos(Array.isArray(r.data) ? r.data : [])).catch(() => setPos([]));
    axios.get('/api/sales-orders', p).then(r => setOrders(Array.isArray(r.data) ? r.data : [])).catch(() => setOrders([]));
    axios.get('/api/vendors', p).then(r => setVendors(Array.isArray(r.data) ? r.data : [])).catch(() => setVendors([]));
  }, [companyId, reload]);
  useEffect(() => {
    if (!companyId) return;
    const p = { params: { companyId } };
    if (tab === 'rec') { setRec(null); axios.get('/api/interco/reconcile', p).then(r => setRec(r.data)).catch(() => setRec({ rows: [], err: true })); }
    if (tab === 'margin') { setMg(null); axios.get('/api/interco/margin', p).then(r => setMg(Array.isArray(r.data) ? r.data : [])).catch(() => setMg([])); }
  }, [companyId, tab, reload]);

  const isProp = !!(data && data.prop);
  const partnerRows = (data && data.partner) || [];
  useEffect(() => { if (data && !data.prop && partnerRows.length) setTab('partner'); }, [data]);   // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const list = (tab === 'prop' ? (data?.prop || []) : partnerRows);
    const s = low(q).trim();
    return list.filter(r => {
      if (s && ![r.orderNo, r.client, r.endClient, r.from, r.fromPoNo, ...(r.chain || []).map(c => c.poNo), ...(r.direct || []).map(d => `${d.poNo} ${d.vendorName}`), ...(r.vendorPos || []).map(v => `${v.poNo} ${v.vendorName}`)].some(x => low(x).includes(s))) return false;
      if (flt === 'all') return true;
      if (flt === 'diverted') return (r.oldPos || []).length > 0;
      if (flt === 'advance') return n(r.advanceLeft) > 0.5;
      return r.step === flt;
    }).sort((a, b) => String(b.orderDate || '').localeCompare(String(a.orderDate || '')) || n(b.orderId) - n(a.orderId));
  }, [data, tab, flt, q, partnerRows]);

  const counts = useMemo(() => {
    const list = tab === 'prop' ? (data?.prop || []) : partnerRows; const c = { all: list.length };
    list.forEach(r => { c[r.step] = (c[r.step] || 0) + 1; if ((r.oldPos || []).length) c.diverted = (c.diverted || 0) + 1; if (n(r.advanceLeft) > 0.5) c.advance = (c.advance || 0) + 1; });
    return c;
  }, [data, tab, partnerRows]);
  const advTotal = useMemo(() => (data?.prop || []).reduce((s, r) => s + n(r.advanceLeft), 0), [data]);

  const soMap = useMemo(() => Object.fromEntries(orders.map(o => [String(o.orderId), o])), [orders]);
  const posMap = useMemo(() => Object.fromEntries(pos.map(p => [String(p.orderId), p])), [pos]);
  const partnerName = data?.partnerName || '';

  /* PO to the Partnership for an order — one PO for the whole order */
  const startPo = (row, dvs) => {
    if (!cfg?.partnerCid || !cfg?.vendorId) { setNote({ err: true, text: 'Set the Partnership first (Settings, Admin).' }); return; }
    setPoFor({ orderId: row.orderId, diverts: dvs && dvs.length ? dvs : null, k: Date.now() });
  };
  /* divert the whole order: every vendor PO we gave for it moves to the Partnership (each becomes its own vendor PO there) */
  const startDivert = row => {
    const so = soMap[row.orderId];
    if (!so) { setNote({ err: true, text: 'The order could not be loaded — refresh the page.' }); return; }
    const sl = soLines(so);
    const groups = (row.direct || []).map(d => posMap[d.poId]).filter(Boolean).map(po => ({ po, lines: sl.map((it, i) => {
      const poQty = (po.items || []).filter(pl => onSoLine(pl, it, i)).reduce((a, pl) => a + n(pl.qty), 0);
      const done = (po.diverted || []).filter(x => posMap[x.toPoId] && !['rejected', 'cancelled'].includes(posMap[x.toPoId].status))
        .reduce((a, x) => a + (x.lines || []).filter(l => l.soLine === i).reduce((b, l) => b + n(l.qty), 0), 0);
      const left = Math.max(0, poQty - done);
      return { soLine: i, itemName: soItemName(it), poQty, left, qty: String(left) };
    }).filter(l => l.poQty > 0) })).filter(g => g.lines.some(l => l.left > 0));
    if (!groups.length) { startPo(row); return; }
    setDivert({ row, groups });
  };
  const goDivert = () => {
    const { row, groups } = divert; const out = [];
    for (const g of groups) {
      const bad = g.lines.find(l => n(l.qty) < 0 || n(l.qty) > l.left + 0.0001);
      if (bad) { setNote({ err: true, text: `PO ${g.po.poNo} — ${bad.itemName}: at most ${bad.left} can move.` }); return; }
      const ls = g.lines.filter(l => n(l.qty) > 0).map(l => ({ soLine: l.soLine, qty: n(l.qty), itemName: l.itemName }));
      if (ls.length) out.push({ poId: String(g.po.orderId), poNo: g.po.poNo || '', poDate: g.po.poDate || '', vendorName: g.po.vendorName || '', vendorGstin: g.po.vendorGstin || '', lines: ls });
    }
    setDivert(null);
    startPo(row, out);
  };
  /* undo: delete our PO to the Partnership for this order, the Partnership's order and its vendor POs — to start again */
  const [undoing, setUndoing] = useState('');
  const undo = async r => {
    const pos2 = r.chain.map(c => c.poNo).join(', ');
    const theirs = r.chain.flatMap(c => [c.partnerSo && `order ${c.partnerSo.orderNo}`, ...c.vendorPos.map(v => `PO ${v.poNo}`)]).filter(Boolean).join(', ');
    if (!window.confirm(`Undo the divert of ${r.orderNo}?\n\nThis deletes:\n• our PO ${pos2} to the Partnership${theirs ? `\n• in the Partnership: ${theirs}` : ''}\n\nOur old vendor POs get their qty back. You can then divert the order again.`)) return;
    setUndoing(r.orderId);
    try { const x = await axios.post('/api/interco/undo-divert', { orderId: r.orderId }, { params: { companyId } }); setNote({ text: `Undone — deleted ${(x.data.deleted || []).join(', ')}. Divert ${r.orderNo} again when ready.` }); setReload(v => v + 1); }
    catch (e) { setNote({ err: true, text: e.response?.data?.error || 'Could not undo.' }); }
    setUndoing('');
  };

  /* an order diverted from Prop's old vendor PO: that PO is made here (same vendor, items, rates) — for orders diverted
     before this was done by itself; it goes for approval (another user approves) */
  const [carrying, setCarrying] = useState('');
  const carry = async r => {
    if (!window.confirm(`Make our vendor PO${r.toCarry.length > 1 ? 's' : ''} for ${r.orderNo} — one for each of their old PO${r.toCarry.length > 1 ? 's' : ''} ${r.toCarry.join(', ')} (same vendor, items and rates)? ${r.toCarry.length > 1 ? 'They go' : 'It goes'} for approval.`)) return;
    setCarrying(r.orderId);
    try { const x = await axios.post('/api/interco/carry-po', { soId: r.orderId }, { params: { companyId } }); setNote({ text: `Vendor PO ${x.data.poNo} made for ${r.orderNo} — sent for approval.` }); setReload(v => v + 1); }
    catch (e) { setNote({ err: true, text: e.response?.data?.error || 'Could not make the vendor PO.' }); }
    setCarrying('');
  };

  const seen = async r => {
    try { await axios.post('/api/interco/seen-change', { orderId: r.orderId }, { params: { companyId } }); setReload(x => x + 1); } catch { /* try later */ }
  };

  const saveSetup = async () => {
    try {
      await axios.put('/api/interco/settings', { partnerCid: setup.partnerCid, vendorId: setup.vendorId, margin: setup.margin }, { params: { companyId } });
      setSetup(null); setNote({ text: 'Partnership settings saved.' }); setReload(x => x + 1);
    } catch (e) { setNote({ err: true, text: e.response?.data?.error || 'Could not save.' }); }
  };
  const openSetup = () => setSetup({ partnerCid: cfg?.partnerCid || '', vendorId: cfg?.vendorId || cfg?.suggestVendor || '', margin: String(cfg?.margin ?? 5) });

  const vendorsOk = vendors.filter(v => !['rejected'].includes(v.status)).sort((a, b) => String(a.vendorName || '').localeCompare(String(b.vendorName || '')));

  if (!companyId) return <div className="ot-empty">Choose a company.</div>;
  return (
    <div className="ot">
      <style>{SALES_CSS}{CSS}</style>
      <div className="ot-top">
        <h1><Svg name="folder" size={17} />Order Tracking</h1>
        {isProp && <button type="button" className={`ot-tab ${tab === 'prop' ? 'on' : ''}`} onClick={() => setTab('prop')}>Our client orders{partnerName ? ` · Partnership: ${partnerName}` : ''}</button>}
        {(partnerRows.length > 0 || (cfg?.props || []).length > 0) && <button type="button" className={`ot-tab ${tab === 'partner' ? 'on' : ''}`} onClick={() => setTab('partner')}>Orders from {(cfg?.props || []).map(x => x.companyName).join(', ') || 'Prop'}</button>}
        {(isProp || partnerRows.length > 0 || (cfg?.props || []).length > 0) && <button type="button" className={`ot-tab ${tab === 'rec' ? 'on' : ''}`} onClick={() => setTab('rec')}>Reconciliation</button>}
        {isProp && <button type="button" className={`ot-tab ${tab === 'margin' ? 'on' : ''}`} onClick={() => setTab('margin')}>Margin</button>}
        <span className="ot-grow" />
        <input className="ot-srch" placeholder="Search order, client, PO, vendor…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" />
        <button type="button" className="ot-b" onClick={() => setReload(x => x + 1)}><Svg name="refresh" size={13} />Refresh</button>
        {isAdmin && <button type="button" className="ot-b" onClick={openSetup}><Svg name="settings" size={13} />Partnership settings</button>}
      </div>
      {note && <div className={`ot-note ${note.err ? 'err' : ''}`} role="status">{note.text}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      {err && <div className="ot-note err">{err}</div>}

      {data && !isProp && !partnerRows.length && (
        <div className="ot-empty">
          <p><b>No Partnership is set for this company.</b></p>
          <p>Set the partner company (and its entry in your vendor list) to send client orders to it and track them here.</p>
          {isAdmin ? <button type="button" className="ot-b pri" onClick={openSetup}>Partnership settings</button> : <p>Ask an Admin to set it.</p>}
        </div>
      )}

      {tab === 'rec' && <Reconcile rec={rec} q={q} />}
      {tab === 'margin' && <Margin rows={mg} q={q} />}

      {data && (isProp || partnerRows.length > 0) && (tab === 'prop' || tab === 'partner') && <>
        {tab === 'prop' && isProp && (
          <div className="ot-cards">
            <div className="ot-card"><small>Client orders</small><b>{counts.all || 0}</b></div>
            <div className="ot-card"><small>Route not decided</small><b style={{ color: '#B42318' }}>{counts.route || 0}</b></div>
            <div className="ot-card"><small>Via Partnership — in progress</small><b style={{ color: '#5925DC' }}>{(counts.approval || 0) + (counts.vendorpo || 0) + (counts.partnerbill || 0)}</b></div>
            <div className="ot-card"><small>Client bill pending</small><b style={{ color: '#B54708' }}>{counts.clientbill || 0}</b></div>
            <div className="ot-card"><small>Our advance with vendors (diverted)</small><b style={{ color: '#93370D' }}>₹ {money(advTotal)}</b></div>
          </div>
        )}
        <div className="ot-fl" role="tablist" aria-label="Filter">
          {FILTERS.filter(f => tab === 'prop' || ['all', 'vendorpo', 'partnerbill', 'diverted', 'done'].includes(f.key)).map(f => (
            <button key={f.key} type="button" className={`ot-chip ${flt === f.key ? 'on' : ''}`} onClick={() => setFlt(f.key)}>{f.label}<i>{counts[f.key] || 0}</i></button>
          ))}
        </div>
        <div className="ot-body">
          {!rows.length ? <div className="ot-empty">No orders here.</div> : tab === 'prop' ? (
            <table className="ot-tbl">
              <thead><tr><th>Order</th><th>Client</th><th className="r">Order value</th>
                <th className="stp"><span>1</span>Our PO to Partnership</th><th className="stp"><span>2</span>PO approved</th><th className="stp"><span>3</span>Partnership order</th>
                <th className="stp"><span>4</span>Partnership vendor PO</th><th className="stp"><span>5</span>Partnership bill to us</th><th className="stp"><span>6</span>Our bill to client</th><th className="r">Action</th></tr></thead>
              <tbody>
                {rows.map(r => {
                  const o = open[r.orderId]; const rt = ROUTE[r.route] || ROUTE.none;
                  const freeQty = Math.max(0, n(r.soQty) - n(r.onPo));
                  const tog = () => setOpen(x => ({ ...x, [r.orderId]: !x[r.orderId] }));
                  const sc = scOf(r.step);
                  return (
                    <React.Fragment key={r.orderId}>
                      <tr className={`rw ${sc} ${o ? 'open' : ''}`} onClick={tog}>
                        <td className="no"><span className="ot-car">{o ? '▾' : '▸'}</span><b>{r.orderNo || r.orderId}</b><span className="mut">{fdate(r.orderDate)}</span></td>
                        <td>{r.client || '—'}
                          {r.drafts.length > 0 && <div className="mut ot-nt">Draft PO: {r.drafts.join(', ')}</div>}
                          {r.chain.length > 1 && <div className="ot-chg">{r.chain.length} POs to the Partnership for one order — undo and divert again as one PO</div>}
                          {n(r.advanceLeft) > 0.5 && <div className="ot-nt"><span className="ot-adv">Advance with vendor ₹ {money(r.advanceLeft)}</span></div>}
                          {r.chain.some(c => c.partnerSo?.changed) && <div className="ot-chg">Changed after the Partnership gave its vendor PO</div>}</td>
                        <td className="r">₹ {money(r.value)}</td>
                        {propCells(r).map((x, i) => <Cell key={i} s={x} />)}
                        <td className="r" onClick={e => e.stopPropagation()}>
                          {!r.chain.length && canPo && (r.direct.some(d => d.qty - d.divertedQty > 0)
                            ? <button type="button" className="ot-b warn" onClick={() => startDivert(r)} title={`The whole order on one PO to the Partnership — our vendor PO${r.direct.length > 1 ? 's' : ''} ${r.direct.map(d => d.poNo).join(', ')} move${r.direct.length > 1 ? '' : 's'} with it`}>Divert order to Partnership</button>
                            : freeQty > 0 && <button type="button" className="ot-b pri" onClick={() => startPo(r)} title={`${freeQty} qty of this order is on no PO yet`}>PO to Partnership</button>)}
                          {r.chain.length > 0 && isAdmin && <button type="button" className="ot-b" disabled={undoing === r.orderId} onClick={() => undo(r)} title="Delete our PO to the Partnership, its order and its vendor POs — to divert again">{undoing === r.orderId ? 'Undoing…' : 'Undo divert'}</button>}
                        </td>
                      </tr>
                      {o && <tr className={`det ${sc}`}><td colSpan={10}>
                        {r.chain.length === 0 && r.direct.length === 0 && <div className="mut">No PO yet for this order.</div>}
                        {r.chain.map(c => (
                          <div key={c.poId}>
                            <div className="ot-sub">{c.diverts.length ? <>Diverted — our PO{c.diverts.length > 1 ? 's' : ''} {c.diverts.map(d => `${d.poNo} (${d.vendorName})`).join(', ')} moved to the Partnership with PO {c.poNo}</> : <>Via Partnership — PO {c.poNo}</>}</div>
                            <div className="ot-chain">
                              <Box title="Client order" ok>{r.orderNo}<div className="mut">{r.client}</div><div className="mut">₹ {money(r.value)}</div></Box><Arr />
                              {c.diverts.length > 0 && <><div className="ot-box moved"><small>Our old vendor PO{c.diverts.length > 1 ? 's' : ''} — moved</small>{c.diverts.map(d => <div key={d.poId} className="ln">{d.poNo}<div className="mut">{d.vendorName}{d.poDate ? ` · ${fdate(d.poDate)}` : ''}</div>
                                <div className="mut">{d.qty} qty moved</div>
                                {n(d.advanceLeft) > 0.5 ? <div><span className="ot-adv">Advance stays with us ₹ {money(d.advanceLeft)}</span></div> : null}</div>)}</div><Arr /></>}
                              <Box title="Our PO to Partnership" ok={c.status === 'approved'} wait={c.status !== 'approved'}>{c.poNo}<div className="mut">{cap(c.status)} · {c.qty} qty · ₹ {money(c.value)}</div><div className="mut">Margin {c.margin}%</div></Box><Arr />
                              <Box title="Partnership order" ok={!!c.partnerSo} wait={false}>{c.partnerSo ? <>{c.partnerSo.orderNo}<div className="mut">{cap(c.partnerSo.status)}</div></> : 'After approval'}</Box><Arr />
                              <Box title="Partnership vendor PO" ok={c.vendorPos.some(v => v.status === 'approved')} wait={c.vendorPos.length > 0 && !c.vendorPos.some(v => v.status === 'approved')}>{c.vendorPos.length ? c.vendorPos.map(v => <div key={v.poNo} className="ln">{v.poNo} · {v.vendorName}<div className="mut">{cap(v.status)} · {v.qty} qty · ₹ {money(v.value)}</div>{v.fromPoNo && <div className="mut">Replaces our PO {v.fromPoNo}</div>}</div>) : 'Not yet'}</Box><Arr />
                              <Box title="Partnership bill to us" ok={c.partnerBills.length > 0}>{c.partnerBills.length ? c.partnerBills.map(b => <div key={b.billNo}>{b.billNo} · {fdate(b.date)}<div className="mut">₹ {money(b.value)}</div></div>) : 'Not yet'}
                                {c.purchaseBills.length > 0 && <div className="mut">Our purchase entry: {c.purchaseBills.map(b => b.billNo).join(', ')}</div>}</Box><Arr />
                              <Box title="Our bill to client" ok={r.clientBills.length > 0}>{r.clientBills.length ? r.clientBills.map(b => <div key={b.billNo}>{b.billNo} · {fdate(b.date)}<div className="mut">₹ {money(b.value)}</div></div>) : 'Not yet'}
                                {r.clientDcs.length > 0 && <div className="mut">DC: {r.clientDcs.map(d => d.dcNo).join(', ')}</div>}</Box>
                            </div>
                            {c.partnerSo?.changed && <div className="ot-chg">{c.partnerSo.changed}</div>}
                          </div>
                        ))}
                        {r.direct.length > 0 && <>
                          <div className="ot-sub">Direct vendor POs</div>
                          <table className="ot-tbl" style={{ width: 'auto' }}><thead><tr><th>PO</th><th>Vendor</th><th>Status</th><th className="r">Qty</th><th className="r">Diverted</th><th className="r">Value</th><th>Advance with vendor</th></tr></thead>
                            <tbody>{r.direct.map(d => {
                              const od = (r.oldPos || []).find(x => x.poId === d.poId);
                              return (<tr key={d.poId}><td><b>{d.poNo}</b></td><td>{d.vendorName}</td><td>{cap(d.status)}</td><td className="r">{d.qty}</td><td className="r">{d.divertedQty || '—'}</td><td className="r">₹ {money(d.value)}</td>
                                <td>{od && od.advanceLeft > 0.5 ? <span className="ot-adv">₹ {money(od.advanceLeft)}</span> : <span className="mut">—</span>}</td></tr>);
                            })}</tbody></table>
                        </>}
                        {(r.chain.length === 0) && r.clientBills.length > 0 && <div className="ot-hint">Our bills to the client: {r.clientBills.map(b => b.billNo).join(', ')}</div>}
                      </td></tr>}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="ot-tbl">
              <thead><tr><th>Our order</th><th>From / their PO</th><th>End client</th><th className="r">Value</th>
                <th className="stp"><span>1</span>Our vendor PO</th><th className="stp"><span>2</span>Material sent (DC)</th><th className="stp"><span>3</span>Our bill to {(cfg?.props || []).map(x => x.companyName).join(', ') || 'Prop'}</th><th className="stp"><span>4</span>Booked in {(cfg?.props || []).map(x => x.companyName).join(', ') || 'Prop'}</th><th className="r">Action</th></tr></thead>
              <tbody>
                {rows.map(r => {
                  const o = open[r.orderId];
                  const vpOk = r.vendorPos.some(v => v.status === 'approved');
                  const tog = () => setOpen(x => ({ ...x, [r.orderId]: !x[r.orderId] }));
                  const cells = partCells(r); const cur = cells.find(x => x && x.st === 'c');
                  const sc = r.step === 'cancelled' ? 'sc-off' : !cur ? 'sc-done' : /^Us/.test(cur.who || '') ? 'sc-us' : 'sc-warn';
                  return (
                    <React.Fragment key={r.orderId}>
                      <tr className={`rw ${sc} ${o ? 'open' : ''}`} onClick={tog}>
                        <td className="no"><span className="ot-car">{o ? '▾' : '▸'}</span><b>{r.orderNo}</b><span className="mut">{fdate(r.orderDate)}</span></td>
                        <td><b>{r.fromPoNo}</b> <span className="mut">{r.from}</span></td>
                        <td>{r.endClient || '—'}
                          {r.changed && <div className="ot-chg" onClick={e => e.stopPropagation()}>{r.changed} <button type="button" className="ot-b" style={{ height: 24, marginTop: 4 }} onClick={() => seen(r)}>Checked</button></div>}</td>
                        <td className="r">₹ {money(r.value)}{n(r.value) === 0 && <div className="mut">No value on their PO</div>}</td>
                        {cells.map((x, i) => <Cell key={i} s={x} />)}
                        <td className="r" onClick={e => e.stopPropagation()}>
                          {(r.toCarry || []).length > 0 && canPo && <button type="button" className="ot-b pri" disabled={carrying === r.orderId} onClick={() => carry(r)} title="Same vendor, items and rates as their old PO — one vendor PO for each">{carrying === r.orderId ? 'Making…' : `Make vendor PO${r.toCarry.length > 1 ? 's' : ''} (from ${r.toCarry.join(', ')})`}</button>}
                        </td>
                      </tr>
                      {o && <tr className={`det ${sc}`}><td colSpan={9}>
                        <div className="ot-chain">
                          <Box title={`Their PO (${r.from || 'Prop'})`} ok>{r.fromPoNo}<div className="mut">{fdate(r.fromPoDate)}</div><div className="mut">For {r.endClient || 'their client'}</div></Box><Arr />
                          {r.oldPos.length > 0 && <><div className="ot-box moved"><small>Their old vendor PO{r.oldPos.length > 1 ? 's' : ''} — moved to us</small>{r.oldPos.map(x => <div key={x.poNo} className="ln">{x.poNo}<div className="mut">{x.vendorName}{x.poDate ? ` · ${fdate(x.poDate)}` : ''}</div></div>)}<div className="mut">Advance stays with {r.from || 'Prop'}</div></div><Arr /></>}
                          <Box title="Our order" ok>{r.orderNo}<div className="mut">{cap(r.status)} · {r.qty} qty · ₹ {money(r.value)}</div></Box><Arr />
                          <Box title="Our vendor PO" ok={vpOk} wait={r.vendorPos.length > 0 && !vpOk}>{r.vendorPos.length ? r.vendorPos.map(v => <div key={v.poNo} className="ln">{v.poNo} · {v.vendorName}<div className="mut">{cap(v.status)} · {v.qty} qty · ₹ {money(v.value)}</div>{v.fromPoNo && <div className="mut">Replaces their PO {v.fromPoNo}</div>}</div>) : 'Not yet'}</Box><Arr />
                          <Box title="Material sent (DC)" ok={r.dcs.length > 0}>{r.dcs.length ? r.dcs.map(d => <div key={d.dcNo}>{d.dcNo} · {fdate(d.date)}</div>) : 'Not yet'}</Box><Arr />
                          <Box title="Our bill to them" ok={r.bills.length > 0}>{r.bills.length ? r.bills.map(b => <div key={b.billNo} className="ln">{b.billNo} · {fdate(b.date)}<div className="mut">₹ {money(b.value)}</div></div>) : 'Not yet'}</Box><Arr />
                          <Box title={`Purchase entry in ${r.from || 'Prop'}`} ok={r.bills.length > 0 && r.bills.every(b => b.propEntry && b.propEntry.status === 'approved')} wait={r.bills.some(b => b.propEntry && b.propEntry.status !== 'approved')}>
                            {r.bills.length ? r.bills.map(b => <div key={b.billNo}>{b.propEntry ? <>{b.propEntry.billNo} <span className="mut">{b.propEntry.status === 'approved' ? 'Approved' : 'Awaiting approval'}</span></> : <span className="mut">Not booked</span>}</div>) : 'After our bill'}</Box>
                        </div>
                      </td></tr>}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </>}

      {/* divert: qty of each line of the old PO */}
      {divert && (
        <div className="ot-ov" onMouseDown={e => { if (e.target === e.currentTarget) setDivert(null); }}>
          <div className="ot-dlg" role="dialog" aria-label="Divert to Partnership">
            <div className="ot-dh">Divert order {divert.row.orderNo} to the Partnership<button type="button" onClick={() => setDivert(null)} aria-label="Close">×</button></div>
            <div className="ot-db">
              <p className="ot-hint">The whole order goes on ONE PO to the Partnership. Each vendor PO below moves to the Partnership as its own vendor PO (same vendor, items and rates). Lower a qty only if that vendor has already supplied it. Any advance paid stays in this company.</p>
              {divert.groups.map((g, gi) => (
                <div key={g.po.orderId} style={{ marginBottom: 12 }}>
                  <div className="ot-sub">PO {g.po.poNo} — {g.po.vendorName}</div>
                  <table className="ot-tbl"><thead><tr><th>Item</th><th className="r">On this PO</th><th className="r">Can move</th><th className="r">Move qty</th></tr></thead>
                    <tbody>{g.lines.map((l, i) => (
                      <tr key={l.soLine}><td>{l.itemName}</td><td className="r">{l.poQty}</td><td className="r">{l.left}</td>
                        <td className="r"><input type="number" min="0" max={l.left} value={l.qty} aria-label={`Move qty of ${l.itemName} on PO ${g.po.poNo}`}
                          onChange={e => { const v = e.target.value; setDivert(x => ({ ...x, groups: x.groups.map((h, k) => (k !== gi ? h : { ...h, lines: h.lines.map((y, j) => (j === i ? { ...y, qty: v } : y)) })) })); }} /></td></tr>
                    ))}</tbody></table>
                </div>
              ))}
            </div>
            <div className="ot-df"><button type="button" className="ot-b" onClick={() => setDivert(null)}>Cancel</button><button type="button" className="ot-b pri" onClick={goDivert}>Next — one PO to Partnership</button></div>
          </div>
        </div>
      )}

      {/* the PO form: to the Partnership, the order's items at client rate − margin */}
      {poFor && (
        <div className="ot-ov">
          <div className="ot-dlg big" role="dialog" aria-label="PO to Partnership">
            <div className="sb-body" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <POForm key={poFor.k} companyId={companyId} company={selectedCompany} vendors={vendors} orders={orders} pos={pos}
                presetOrderId={poFor.orderId}
                interco={{ margin: cfg?.margin ?? 5, vendorId: cfg?.vendorId, partnerName, diverts: poFor.diverts }}
                onClose={() => setPoFor(null)}
                onSaved={(p, text) => { setPoFor(null); setNote({ text: `${text} Once another user approves it, the order is made in ${partnerName || 'the Partnership'} by itself.` }); setReload(x => x + 1); }} />
            </div>
          </div>
        </div>
      )}

      {setup && (
        <div className="ot-ov" onMouseDown={e => { if (e.target === e.currentTarget) setSetup(null); }}>
          <div className="ot-dlg" role="dialog" aria-label="Partnership settings">
            <div className="ot-dh">Partnership settings — {selectedCompany?.companyName}<button type="button" onClick={() => setSetup(null)} aria-label="Close">×</button></div>
            <div className="ot-db">
              <p className="ot-hint">Client orders of this company can be given to the partner company. It buys from its vendors and bills this company. The margin is seen only here.</p>
              <label htmlFor="ot-pc">Partner company (Partnership)</label>
              <select id="ot-pc" value={setup.partnerCid} onChange={e => setSetup(x => ({ ...x, partnerCid: e.target.value }))}>
                <option value="">— None (do not send orders to a partner) —</option>
                {(cfg?.companies || []).map(c => <option key={c.companyId} value={c.companyId}>{c.companyName}{c.gstin ? ` · ${c.gstin}` : ''}</option>)}
              </select>
              {setup.partnerCid && <>
                <label htmlFor="ot-pv">The Partnership in this company's vendor list</label>
                <select id="ot-pv" value={setup.vendorId} onChange={e => setSetup(x => ({ ...x, vendorId: e.target.value }))}>
                  <option value="">— Choose —</option>
                  {vendorsOk.map(v => <option key={v.vendorId} value={v.vendorId}>{v.vendorName}{v.gstin ? ` · ${v.gstin}` : ''}</option>)}
                </select>
                <div className="ot-hint">Not in the list? Add it in Purchase Order › Vendor first (GSTIN {(cfg?.companies || []).find(c => c.companyId === setup.partnerCid)?.gstin || ''}).</div>
                <label htmlFor="ot-mg">Default margin %</label>
                <input id="ot-mg" type="number" min="0" max="99" step="0.01" value={setup.margin} onChange={e => setSetup(x => ({ ...x, margin: e.target.value }))} />
                <div className="ot-hint">Filled in on each PO to the Partnership — it can be changed on every PO.</div>
              </>}
            </div>
            <div className="ot-df"><button type="button" className="ot-b" onClick={() => setSetup(null)}>Cancel</button><button type="button" className="ot-b pri" onClick={saveSetup}>Save</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

/* the Partnership's bills to Prop and money received, against Prop's purchase entries and payments */
function Reconcile({ rec, q }) {
  if (!rec) return <div className="ot-empty">Loading…</div>;
  if (!rec.rows || !rec.totals) return <div className="ot-empty">{rec.err ? 'Could not load.' : 'No partner link for this company.'}</div>;
  const t = rec.totals; const s = low(q).trim();
  const rows = rec.rows.filter(r => !s || [r.partnerBill?.billNo, r.propBill?.billNo, r.propBill?.vendorBillNo, r.poNo, r.endClient].some(x => low(x).includes(s)));
  const bad = rec.rows.filter(r => r.note && r.note !== 'Awaiting approval in Prop').length;
  return (
    <div className="ot-body">
      <div className="ot-cards" style={{ padding: '0 0 10px' }}>
        <div className="ot-card"><small>{rec.part.name} billed to {rec.prop.name}</small><b>₹ {money(t.billed)}</b></div>
        <div className="ot-card"><small>Entered as purchase in {rec.prop.name}</small><b>₹ {money(t.booked)}</b></div>
        <div className="ot-card"><small>Paid by {rec.prop.name} / received by {rec.part.name}</small><b>₹ {money(t.paid)} / ₹ {money(t.received)}</b></div>
        <div className="ot-card"><small>Balance as per {rec.part.name} / as per {rec.prop.name}</small><b>₹ {money(t.balPart)} / ₹ {money(t.balProp)}</b></div>
        <div className="ot-card"><small>Difference</small><b style={{ color: Math.abs(t.diff) > 0.5 ? '#B42318' : '#067647' }}>{Math.abs(t.diff) > 0.5 ? `₹ ${money(t.diff)}` : 'Matched ✓'}</b>{bad > 0 && <div className="mut" style={{ color: '#B42318' }}>{bad} bill(s) to check</div>}</div>
      </div>
      <table className="ot-tbl">
        <thead><tr><th>{rec.part.name} bill</th><th>Date</th><th className="r">Amount</th><th>{rec.prop.name} purchase entry</th><th>Status</th><th className="r">Amount</th><th>For PO / client</th><th className="r">Difference</th><th>Check</th></tr></thead>
        <tbody>
          {!rows.length && <tr><td colSpan={9} className="mut">No bills between the two companies yet.</td></tr>}
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r.partnerBill ? <b>{r.partnerBill.billNo}</b> : <span className="mut">—</span>}</td>
              <td>{fdate((r.partnerBill || r.propBill).date)}</td>
              <td className="r">{r.partnerBill ? `₹ ${money(r.partnerBill.value)}` : '—'}</td>
              <td>{r.propBill ? <><b>{r.propBill.billNo}</b><div className="mut">their no. {r.propBill.vendorBillNo || '—'}</div></> : <span className="mut">—</span>}</td>
              <td>{r.propBill ? cap(r.propBill.status) : '—'}</td>
              <td className="r">{r.propBill ? `₹ ${money(r.propBill.value)}` : '—'}</td>
              <td>{r.poNo || '—'}{r.endClient && <div className="mut">{r.endClient}</div>}</td>
              <td className="r" style={{ color: Math.abs(r.diff) > 0.5 ? '#B42318' : '#067647', fontWeight: 700 }}>{Math.abs(r.diff) > 0.5 ? `₹ ${money(r.diff)}` : '✓'}</td>
              <td><span className={`ot-st ${!r.note ? 'done' : r.note.startsWith('Awaiting') ? 'warn' : 'bad'}`}>{r.note || 'OK'}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
        {[['Paid by ' + rec.prop.name, rec.payments], ['Received by ' + rec.part.name, rec.receipts]].map(([h, l]) => (
          <table key={h} className="ot-tbl"><thead><tr><th colSpan={4}>{h}</th></tr><tr><th>Date</th><th>Mode</th><th>Reference</th><th className="r">Amount</th></tr></thead>
            <tbody>{!l.length ? <tr><td colSpan={4} className="mut">None</td></tr> : l.map((p, i) => <tr key={i}><td>{fdate(p.date)}</td><td>{p.mode || '—'}</td><td>{p.ref || '—'}</td><td className="r">₹ {money(p.value)}</td></tr>)}</tbody></table>
        ))}
      </div>
    </div>
  );
}

/* Prop only: per PO to the Partnership — client value of those lines, PO value, margin */
function Margin({ rows, q }) {
  if (!rows) return <div className="ot-empty">Loading…</div>;
  const s = low(q).trim();
  const list = rows.filter(r => !s || [r.poNo, r.orderNo, r.client].some(x => low(x).includes(s)));
  const sum = k => list.reduce((a, r) => a + n(r[k]), 0);
  return (
    <div className="ot-body">
      <table className="ot-tbl">
        <thead><tr><th>PO to Partnership</th><th>Date</th><th>Client order</th><th>Client</th><th className="r">Client value</th><th className="r">PO value</th><th className="r">Margin ₹</th><th className="r">Margin %</th><th>Status</th></tr></thead>
        <tbody>
          {!list.length && <tr><td colSpan={9} className="mut">No PO to the Partnership yet.</td></tr>}
          {list.map(r => (
            <tr key={r.poId}><td><b>{r.poNo}</b></td><td>{fdate(r.poDate)}</td><td>{r.orderNo || '—'}</td><td>{r.client || '—'}</td>
              <td className="r">₹ {money(r.clientValue)}</td><td className="r">₹ {money(r.poValue)}</td><td className="r" style={{ fontWeight: 700 }}>₹ {money(r.margin)}</td>
              <td className="r">{r.actualPct}%{Math.abs(r.actualPct - r.pct) > 0.05 && <div className="mut">set {r.pct}%</div>}</td><td>{cap(r.status)}</td></tr>
          ))}
        </tbody>
        {list.length > 0 && <tfoot><tr><th colSpan={4}>Total ({list.length})</th><th className="r">₹ {money(sum('clientValue'))}</th><th className="r">₹ {money(sum('poValue'))}</th><th className="r">₹ {money(sum('margin'))}</th>
          <th className="r">{sum('clientValue') ? (sum('margin') * 100 / sum('clientValue')).toFixed(2) : '0'}%</th><th /></tr></tfoot>}
      </table>
      <p className="ot-hint">Values before GST. The margin is seen only in this company.</p>
    </div>
  );
}
