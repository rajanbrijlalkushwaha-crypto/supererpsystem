/* Beta — Courier (side nav → Courier), /api/couriers.
 * Outward — every courier we send: against a sales order, or without any order. The booking receipt (many files);
 *   when it is delivered: mark Delivered, the date, and attach the POD (many files).
 * Inward — every courier we receive: against a sales order, a purchase order, or without any order; who it came from,
 *   who took it in the office, and the courier slip / photo of the packet (many files).
 * Courier company: full list, or Other → type the name. Order-wise: how many couriers went / came for each order.
 * Print: the courier with the order, client and products; the files can be added as pages. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../utils/permissions';
import { Svg } from '../../components/ui/Icon';
import { CSS as SALES_CSS, useClearSel } from './BetaSales';
import { PX_CSS, ListPicker } from './BetaPurchaseParts';
import { dmy } from './BetaCertPrint';
import { printCourier } from './BetaCourierPrint';
import { endLabel, viaWords } from './endClient';

/* courier companies — India and international; "Other" lets the name be typed */
export const COURIERS = [
  'Akash Ganga Couriers', 'Amazon Shipping', 'Aramex', 'Blue Dart', 'By Hand', 'DHL Express', 'DTDC', 'Delhivery', 'Ecom Express', 'Ekart',
  'FedEx', 'First Flight Couriers', 'Franch Express', 'Gati', 'India Post — Registered Post', 'India Post — Speed Post', 'Madhur Couriers',
  'Mark Express', 'Nandan Courier', 'Overnite Express', 'Professional Couriers', 'Rivigo', 'ST Courier', 'Safexpress', 'Shadowfax',
  'Shree Anjani Courier', 'Shree Mahavir Courier', 'Shree Maruti Courier', 'Shree Tirupati Courier', 'Spoton Logistics', 'TCI Express',
  'TNT', 'Trackon Couriers', 'UPS', 'V-Xpress', 'VRL Logistics', 'Xpressbees',
];
const OTHER = 'Other';
const WITHOUT = 'Without order';
const KINDS = [['', 'All couriers'], ['order', 'Against order'], ['none', WITHOUT]];
const STATES = [['', 'Any status'], ['sent', 'In transit'], ['delivered', 'Delivered']];
const ACCEPT = '.pdf,image/*,.doc,.docx,.xls,.xlsx,.txt,.eml,.msg,.zip';
const EXTRA_CSS = `
.cx td { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; } .cx .sm { display:block; font-size:11px; color:#667085; }
.cx-pill { display:inline-block; padding:2px 8px; border-radius:99px; font-size:11px; font-weight:700; }
.cx-pill.sent { background:#FFFAEB; color:#B54708; } .cx-pill.delivered, .cx-pill.received { background:#ECFDF3; color:#067647; } .cx-pill.none { background:#F2F4F7; color:#475467; }
.cx-tag { display:inline-block; margin-right:5px; padding:0 5px; border-radius:3px; font-size:10px; font-weight:800; vertical-align:1px; }
.cx-tag.so { background:#EFF8FF; color:#175CD3; } .cx-tag.po { background:#FEF6EE; color:#B93815; }
.cx-kpi { display:flex; align-items:center; gap:4px; padding:0 10px; font-size:12px; color:#475467; white-space:nowrap; }
.cx-kpi b { color:#03444f; }
.cx-seg { display:inline-flex; border:1px solid #B9D0D3; border-radius:5px; overflow:hidden; }
.cx-seg button { border:0; background:#fff; padding:6px 14px; font:600 12.5px inherit; font-family:inherit; color:#344054; cursor:pointer; }
.cx-seg button + button { border-left:1px solid #B9D0D3; }
.cx-seg button.on { background:#03444f; color:#fff; }
.cx-files { display:flex; flex-wrap:wrap; gap:6px; padding:8px 10px; }
.cx-chip { display:inline-flex; align-items:center; gap:6px; max-width:260px; padding:4px 6px 4px 9px; border:1px solid #C9D7DA; border-radius:5px; background:#F4F8F8; font-size:12px; color:#03444f; }
.cx-chip.new { background:#EFF8FF; border-color:#B2DDFF; color:#175CD3; }
.cx-chip.gone { text-decoration:line-through; opacity:.55; }
.cx-chip span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:pointer; } .cx-chip span:hover { text-decoration:underline; }
.cx-chip button { border:0; background:none; cursor:pointer; color:#667085; font-size:14px; line-height:1; padding:0 2px; } .cx-chip button:hover { color:#B42318; }
.cx-add { display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border:1px dashed #03444f; border-radius:5px; background:#fff; color:#03444f; font:600 12px inherit; font-family:inherit; cursor:pointer; }
.cx-add:hover { background:#EAF4F5; }
.cx-hint { font-size:11px; color:#667085; margin-top:3px; }
.cx-fn { display:inline-block; min-width:18px; padding:1px 6px; border-radius:99px; background:#EAF4F5; color:#03444f; font-size:11px; font-weight:700; text-align:center; }
.cx-sub { color:rgba(255,255,255,.82); font-size:11.5px; }
.cx-fn.zero { background:#F2F4F7; color:#98A2B3; }
`;
const today = () => new Date().toISOString().slice(0, 10);
const kb = n => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const dirOf = c => (c.direction === 'in' ? 'in' : 'out');
const kindOf = c => (c.orderId ? (c.orderKind === 'po' ? 'po' : 'so') : '');
const okey = c => `${kindOf(c)}:${c.orderId}`;
const orderText = c => (c.orderId ? String(c.orderNo || c.orderId).trim() : WITHOUT);
const OrderCell = ({ c }) => (c.orderId
  ? <><b className="mono"><span className={`cx-tag ${kindOf(c)}`}>{kindOf(c).toUpperCase()}</span>{orderText(c)}</b><span className="sm">{c.clientName}</span></>
  : <span className="cx-pill none">{WITHOUT}</span>);
const poNo = p => String(p.poNumber || p.poNo || p.orderId || '').trim();

export default function BetaCourier() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const tabQ = new URLSearchParams(search).get('tab');
  const { selectedCompany } = useCompany() || {};
  const { user } = useAuth() || {};
  const companyId = selectedCompany?.companyId;
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [pos, setPos] = useState([]);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState(null);
  const [slot, setSlot] = useState(null);
  const [orderFilter, setOrderFilter] = useState('');   // "so:300210" — from the order-wise view
  const [lastDir, setLastDir] = useState('out');        // a new courier starts as the list it was added from
  const canAdd = can(user, 'courier', 'create');

  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/couriers', { params: { companyId } }).then(r => setRows(Array.isArray(r.data) ? r.data : [])).catch(() => setRows([]));
  }, [companyId, reload]);
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/sales-orders', { params: { companyId } }).then(r => setOrders(Array.isArray(r.data) ? r.data : [])).catch(() => setOrders([]));
    axios.get('/api/purchase-orders', { params: { companyId } }).then(r => setPos(Array.isArray(r.data) ? r.data.filter(p => p && p.status !== 'deleted') : [])).catch(() => setPos([]));
  }, [companyId]);

  const cur = editing ? 'create' : tabQ === 'create' && canAdd ? 'create' : tabQ === 'orders' ? 'orders' : tabQ === 'in' ? 'in' : 'list';
  useEffect(() => { if (cur === 'in') setLastDir('in'); else if (cur === 'list') setLastDir('out'); }, [cur]);
  const go = k => { setEditing(null); navigate(`/beta/courier?tab=${k}`); };
  const nOut = (rows || []).filter(c => dirOf(c) === 'out').length, nIn = (rows || []).length - nOut;
  const tabs = [['list', 'Outward', nOut], ['in', 'Inward', nIn], ['orders', 'Order-wise'], ...(canAdd || editing ? [['create', editing ? `Edit ${editing.docketNo || 'courier'}` : 'Add Courier']] : [])];
  const orderOf = c => (c.orderId ? (kindOf(c) === 'po' ? pos : orders).find(o => String(o.orderId) === String(c.orderId)) : null);

  return (
    <div className="sb">
      <style>{SALES_CSS + PX_CSS + EXTRA_CSS}</style>
      <div className="sb-tabs" role="tablist">
        {tabs.map(([k, label, n]) => (
          <button key={k} type="button" role="tab" aria-selected={cur === k} className={`sb-tab${cur === k ? ' on' : ''}`} onClick={() => go(k)}>
            {label}{rows && n != null && <span className="n">{n}</span>}
          </button>
        ))}
        <div className="sb-slot" ref={setSlot} />
      </div>
      {note && <div className="sb-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      {cur === 'create'
        ? <div className="sb-body"><CourierForm key={editing ? editing.courierId : `new-${lastDir}`} companyId={companyId} edit={editing} startDir={lastDir} orders={orders} pos={pos} rows={rows || []}
            onCancel={() => go(lastDir === 'in' ? 'in' : 'list')} onSaved={(t, c) => { setReload(x => x + 1); setNote(t); go(dirOf(c) === 'in' ? 'in' : 'list'); }} /></div>
        : cur === 'orders'
          ? <OrderWise rows={rows} orders={orders} pos={pos} slot={slot} onOpen={(key, dir) => { setOrderFilter(key); go(dir === 'in' ? 'in' : 'list'); }} />
          : <CourierList key={cur} dir={cur === 'in' ? 'in' : 'out'} rows={rows} orderOf={orderOf} company={selectedCompany} user={user} slot={slot} companyId={companyId} setNote={setNote}
              orderFilter={orderFilter} setOrderFilter={setOrderFilter} onEdit={c => { setNote(null); setEditing(c); }} onChanged={() => setReload(x => x + 1)} />}
    </div>
  );
}

/* open an attached file in a new tab */
const openFile = async (companyId, c, f) => {
  const w = window.open('', '_blank');
  try {
    const r = await axios.get(`/api/couriers/${c.courierId}/file/${encodeURIComponent(f.file)}`, { params: { companyId }, responseType: 'blob' });
    const isPdf = /\.pdf$/i.test(f.name || f.file);
    const url = URL.createObjectURL(new Blob([r.data], { type: isPdf ? 'application/pdf' : (r.data.type || 'application/octet-stream') }));
    if (w) w.location.href = url; else window.open(url, '_blank');
  } catch { if (w) w.close(); window.alert('Could not open the file.'); }
};

function CourierList({ dir, rows, orderOf, company, user, slot, companyId, setNote, orderFilter, setOrderFilter, onEdit, onChanged }) {
  const inward = dir === 'in';
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [st, setSt] = useState('');
  const [selId, setSelId] = useState(null);
  const [askDel, setAskDel] = useState(null);
  const [busy, setBusy] = useState(false);
  useClearSel(askDel ? null : selId, setSelId, '.sb-t tbody tr, .sb-tools, .sb-ask, .cx-chip');
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = useMemo(() => (rows || []).filter(c => dirOf(c) === dir), [rows, dir]);
  const list = useMemo(() => all.filter(c => (!kind || (kind === 'order' ? !!c.orderId : !c.orderId)) && (inward || !st || c.status === st)
    && (!orderFilter || okey(c) === orderFilter)
    && (!words.length || words.every(w => `${c.docketNo} ${c.courierName} ${orderText(c)} ${c.clientName} ${c.sentTo} ${c.address} ${c.contents} ${c.remarks} ${c.receivedBy}`.toLowerCase().includes(w)))),
  [all, kind, st, orderFilter, inward, words.join(' ')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list.find(c => c.courierId === selId) || null;
  const canEdit = can(user, 'courier', 'edit'), canDel = can(user, 'courier', 'delete');
  const nOrder = all.filter(c => c.orderId).length, nNone = all.length - nOrder, nDel = all.filter(c => c.status === 'delivered').length;
  const fo = orderFilter && (rows || []).find(c => okey(c) === orderFilter);
  const doDelete = async c => {
    setBusy(true);
    try { await axios.delete(`/api/couriers/${c.courierId}`, { params: { companyId } }); setAskDel(null); setSelId(null); setNote(`Deleted courier ${c.docketNo || ''}.`); onChanged(); }
    catch (e) { setNote(e.response?.data?.error || 'Could not delete.'); }
    finally { setBusy(false); }
  };
  const files = (c, fl) => ((fl || []).length
    ? <span className="cx-fn" title={fl.map(f => f.name).join('\n')} onClick={e => { e.stopPropagation(); fl.forEach(f => openFile(companyId, c, f)); }} style={{ cursor: 'pointer' }}>{fl.length}</span>
    : <span className="cx-fn zero">0</span>);
  const cols = inward ? 8 : 9;
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder={inward ? 'Search docket, courier, order, from, contents…' : 'Search docket, courier, order, sent to, contents…'} aria-label="Search couriers" />
        <select className="sb-search" style={{ width: 128 }} value={kind} onChange={e => setKind(e.target.value)} aria-label="Against order">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {!inward && <select className="sb-search" style={{ width: 108 }} value={st} onChange={e => setSt(e.target.value)} aria-label="Status">{STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        {fo && <button type="button" className="sb-tbtn" onClick={() => setOrderFilter('')} title="Show all orders">Order {orderText(fo)} ×</button>}
        {inward
          ? <span className="cx-kpi" title="Against order · Without order">Received <b>{all.length}</b> · Order <b>{nOrder}</b> · No order <b>{nNone}</b></span>
          : <span className="cx-kpi" title="Against order · Without order · Delivered · In transit">Order <b>{nOrder}</b> · No order <b>{nNone}</b> · Delivered <b>{nDel}</b> · Transit <b>{all.length - nDel}</b></span>}
        <div className="sb-tools">
          {sel && <span className="sb-picked">Selected: <b>{sel.docketNo || sel.courierName}</b></span>}
          <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => printCourier({ courier: sel, order: orderOf(sel), company, user, companyId })}><Svg name="file" size={13} />Print</button>
          {canEdit && !inward && <button type="button" className="sb-tbtn" disabled={!sel || sel.status === 'delivered'} onClick={() => onEdit({ ...sel, _deliver: true })}><Svg name="check" size={13} />Delivered + POD</button>}
          {canEdit && <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => onEdit(sel)}><Svg name="settings" size={13} />Edit</button>}
          {canDel && <button type="button" className="sb-tbtn del" disabled={!sel} onClick={() => setAskDel(sel)}><Svg name="x" size={13} />Delete</button>}
        </div>
      </>, slot)}
      {askDel && (
        <div className="sb-ask" role="alertdialog" aria-label="Confirm delete">
          <span><b>Delete courier {askDel.docketNo}</b> ({askDel.courierName}, {orderText(askDel)})?</span>
          <button type="button" className="sb-abtn" onClick={() => setAskDel(null)} disabled={busy}>Keep</button>
          <button type="button" className="sb-abtn danger" onClick={() => doDelete(askDel)} disabled={busy}>{busy ? 'Deleting…' : 'Yes, delete'}</button>
        </div>
      )}
      <div className="sb-list">
        <table className="sb-t px cx">
          {inward
            ? <colgroup><col style={{ width: '4%' }} /><col style={{ width: '8%' }} /><col style={{ width: '14%' }} /><col style={{ width: '14%' }} /><col style={{ width: '22%' }} /><col style={{ width: '20%' }} /><col style={{ width: '11%' }} /><col style={{ width: '7%' }} /></colgroup>
            : <colgroup><col style={{ width: '4%' }} /><col style={{ width: '8%' }} /><col style={{ width: '14%' }} /><col style={{ width: '13%' }} /><col style={{ width: '19%' }} /><col style={{ width: '17%' }} /><col style={{ width: '11%' }} /><col style={{ width: '7%' }} /><col style={{ width: '7%' }} /></colgroup>}
          <thead><tr><th className="r">#</th><th>{inward ? 'Received on' : 'Sent on'}</th><th>Docket / Courier</th><th>Order</th><th>{inward ? 'Received from' : 'Sent to'}</th><th>Contents</th>
            <th>{inward ? 'Taken in by' : 'Status'}</th><th className="c">{inward ? 'Files' : 'Receipt'}</th>{!inward && <th className="c">POD</th>}</tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={cols} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={cols} className="sb-empty">{q || kind || st || orderFilter ? 'Nothing matches.' : inward ? 'No inward courier yet — click “Add Courier” and choose Inward.' : 'No courier yet — click “Add Courier”.'}</td></tr>
                : list.map((c, i) => (
                  <tr key={c.courierId} className={selId === c.courierId ? 'sel' : ''} onClick={() => setSelId(c.courierId)} onDoubleClick={() => canEdit && onEdit(c)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td>
                    <td>{dmy(c.sentDate)}</td>
                    <td title={`${c.docketNo} · ${c.courierName}`}><b className="mono">{c.docketNo || '—'}</b><span className="sm">{c.courierName}</span></td>
                    <td title={c.clientName}><OrderCell c={c} /></td>
                    <td title={[c.sentTo, c.address, c.phone].filter(Boolean).join('\n')}><b>{c.sentTo}</b>{c.address && <span className="sm">{c.address}</span>}</td>
                    <td title={c.contents}>{c.contents || '—'}{(c.packets || c.weight) ? <span className="sm">{[c.packets ? `${c.packets} pkt` : '', c.weight].filter(Boolean).join(' · ')}</span> : null}</td>
                    {inward
                      ? <td>{c.receivedBy || '—'}</td>
                      : <td>{c.status === 'delivered'
                        ? <><span className="cx-pill delivered">Delivered</span><span className="sm">{dmy(c.deliveredOn)}{c.receivedBy ? ` · ${c.receivedBy}` : ''}</span></>
                        : <span className="cx-pill sent">In transit</span>}</td>}
                    <td className="c">{files(c, c.receipts)}</td>
                    {!inward && <td className="c">{files(c, c.pods)}</td>}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* how many couriers went / came for each order */
function OrderWise({ rows, orders, pos, slot, onOpen }) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const m = new Map();
    (rows || []).filter(c => c.orderId).forEach(c => {
      const k = okey(c);
      const g = m.get(k) || { key: k, kind: kindOf(c), orderId: String(c.orderId), orderNo: orderText(c), party: c.clientName, out: 0, del: 0, inn: 0, last: '' };
      if (dirOf(c) === 'in') g.inn += 1; else { g.out += 1; if (c.status === 'delivered') g.del += 1; }
      if (String(c.sentDate) > g.last) g.last = c.sentDate;
      m.set(k, g);
    });
    return [...m.values()].map(g => {
      const o = (g.kind === 'po' ? pos : orders).find(x => String(x.orderId) === g.orderId);
      return { ...g, orderNo: o ? (g.kind === 'po' ? poNo(o) : String(o.orderNo || g.orderNo).trim()) : g.orderNo, party: (o && (g.kind === 'po' ? o.vendorName : (o.customerName || o.party))) || g.party };
    }).sort((a, b) => String(b.last).localeCompare(String(a.last)));
  }, [rows, orders, pos]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = groups.filter(g => !words.length || words.every(w => `${g.orderNo} ${g.party}`.toLowerCase().includes(w)));
  const all = rows || [], withOrder = all.filter(c => c.orderId).length;
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search order no., client, vendor…" aria-label="Search orders" />
        <span className="cx-kpi">Orders <b>{groups.length}</b> · Couriers against orders <b>{withOrder}</b> · {WITHOUT} <b>{all.length - withOrder}</b></span>
      </>, slot)}
      <div className="sb-list">
        <table className="sb-t px cx">
          <colgroup><col style={{ width: '4%' }} /><col style={{ width: '17%' }} /><col style={{ width: '33%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '10%' }} /></colgroup>
          <thead><tr><th className="r">#</th><th>Order No.</th><th>Client / Vendor</th><th className="r">Sent</th><th className="r">Delivered</th><th className="r">In transit</th><th className="r">Received</th><th>Last</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={8} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={8} className="sb-empty">{q ? 'Nothing matches.' : 'No courier against any order yet.'}</td></tr>
                : list.map((g, i) => (
                  <tr key={g.key} onClick={() => onOpen(g.key, g.out ? 'out' : 'in')} style={{ cursor: 'pointer' }} title="Click to see its couriers">
                    <td className="r">{i + 1}</td><td><b className="mono"><span className={`cx-tag ${g.kind}`}>{g.kind.toUpperCase()}</span>{g.orderNo}</b></td><td>{g.party}</td>
                    <td className="r"><b>{g.out || '—'}</b></td><td className="r">{g.out ? g.del : '—'}</td><td className="r">{g.out ? g.out - g.del : '—'}</td><td className="r"><b>{g.inn || '—'}</b></td><td>{dmy(g.last)}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* files already saved (open / remove) and new ones picked (upload on Save) */
function Files({ label, hint, saved, gone, setGone, picked, setPicked, onOpen }) {
  const ref = useRef(null);
  const add = e => { const fl = [...(e.target.files || [])]; e.target.value = ''; if (fl.length) setPicked(p => [...p, ...fl]); };
  return (
    <div>
      <div className="cx-files">
        {saved.map(f => (
          <span key={f.file} className={`cx-chip${gone.includes(f.file) ? ' gone' : ''}`} title={`${f.name} · ${kb(f.size || 0)}${f.by ? ` · ${f.by}` : ''}`}>
            <span onClick={() => onOpen(f)}>{f.name}</span>
            <button type="button" onClick={() => setGone(g => (g.includes(f.file) ? g.filter(x => x !== f.file) : [...g, f.file]))} aria-label={gone.includes(f.file) ? `Keep ${f.name}` : `Remove ${f.name}`}>{gone.includes(f.file) ? '↺' : '×'}</button>
          </span>
        ))}
        {picked.map((f, i) => (
          <span key={`${f.name}-${i}`} className="cx-chip new" title={`${f.name} · ${kb(f.size)} — uploads on Save`}>
            <span>{f.name}</span>
            <button type="button" onClick={() => setPicked(p => p.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>×</button>
          </span>
        ))}
        <button type="button" className="cx-add" onClick={() => ref.current?.click()}><Svg name="plus" size={12} />{label}</button>
        <input ref={ref} type="file" multiple accept={ACCEPT} onChange={add} style={{ display: 'none' }} />
      </div>
      {hint && <div className="cx-hint" style={{ padding: '0 10px 8px' }}>{hint}</div>}
    </div>
  );
}

const Seg = ({ value, options, onChange, label }) => (
  <div className="cx-seg" role="radiogroup" aria-label={label}>
    {options.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}
  </div>
);

function CourierForm({ companyId, edit, startDir, orders, pos, rows, onSaved, onCancel }) {
  const e0 = edit || {};
  const known = c => COURIERS.includes(c);
  const [v, setV] = useState(() => ({
    dir: edit ? dirOf(e0) : startDir, kind: edit ? (kindOf(e0) || 'none') : 'so', orderId: e0.orderId ? String(e0.orderId) : '',
    sentDate: e0.sentDate || today(), sentTo: e0.sentTo || '', address: e0.address || '', phone: e0.phone || '',
    courierPick: e0.courierName ? (known(e0.courierName) ? e0.courierName : OTHER) : '', courierOther: e0.courierName && !known(e0.courierName) ? e0.courierName : '',
    docketNo: e0.docketNo || '', contents: e0.contents || '', packets: e0.packets ? String(e0.packets) : '', weight: e0.weight || '', charges: e0.charges ? String(e0.charges) : '', remarks: e0.remarks || '',
    status: e0._deliver ? 'delivered' : (e0.status === 'delivered' ? 'delivered' : 'sent'), deliveredOn: e0.deliveredOn || (e0._deliver ? today() : ''), receivedBy: e0.receivedBy || '',
  }));
  const [newRec, setNewRec] = useState([]), [newPod, setNewPod] = useState([]);
  const [goneRec, setGoneRec] = useState([]), [gonePod, setGonePod] = useState([]);
  const [orderPick, setOrderPick] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const inward = v.dir === 'in';
  const set = k => e => { const x = e.target.value; setV(o => ({ ...o, [k]: x })); setMsg(null); };
  const isPo = v.kind === 'po';
  const so = !isPo && v.kind === 'so' ? orders.find(o => String(o.orderId) === v.orderId) || null : null;
  const po = isPo ? pos.find(o => String(o.orderId) === v.orderId) || null : null;
  const picked = so || po;
  const sameKey = `${v.kind}:${v.orderId}`;
  const before = v.orderId ? rows.filter(r => okey(r) === sameKey && r.courierId !== e0.courierId) : [];
  const nOut = before.filter(r => dirOf(r) === 'out').length, nIn = before.length - nOut;
  const openOrders = useMemo(() => orders.filter(o => !['cancelled', 'rejected', 'draft'].includes(o.status) || String(o.orderId) === v.orderId)
    .sort((a, b) => String(b.orderDate || '').localeCompare(String(a.orderDate || ''))), [orders, v.orderId]);
  const openPos = useMemo(() => pos.filter(p => !['cancelled', 'rejected'].includes(p.status) || String(p.orderId) === v.orderId)
    .sort((a, b) => String(b.poDate || '').localeCompare(String(a.poDate || ''))), [pos, v.orderId]);
  const pickOrder = id => {
    if (isPo) {
      const p = pos.find(x => String(x.orderId) === id);
      setV(o => ({ ...o, orderId: id, sentTo: p ? (p.vendorName || o.sentTo) : o.sentTo,
        address: p ? [p.vendorAddress, p.vendorCity, p.vendorState, p.vendorPincode].filter(Boolean).join(', ') : o.address, phone: p ? (p.mobile || o.phone) : o.phone }));
    } else {
      const s = orders.find(x => String(x.orderId) === id);
      setV(o => ({ ...o, orderId: id, sentTo: s ? (s.customerName || s.party || o.sentTo) : o.sentTo,
        address: s ? [s.shipToAddress || s.address, s.shipToCity || s.customerCity, s.shipToState || s.customerState, s.shipToPincode || s.customerPincode].filter(Boolean).join(', ') : o.address,
        phone: s ? (s.contactPhone || s.customerPhone || s.phone || o.phone) : o.phone }));
    }
    setMsg(null);
  };
  const setKind = k => setV(o => ({ ...o, kind: k, orderId: k === o.kind ? o.orderId : '' }));
  const setDir = d => setV(o => ({ ...o, dir: d, kind: d === 'out' && o.kind === 'po' ? 'so' : o.kind, orderId: d === 'out' && o.kind === 'po' ? '' : o.orderId }));
  const courierName = v.courierPick === OTHER ? v.courierOther.trim() : v.courierPick;
  const orderLabel = picked ? (isPo ? `${poNo(picked)} · ${picked.vendorName || ''}` : `${String(picked.orderNo || '').trim()} · ${endLabel(picked)}${picked.customerPO ? ` · PO ${picked.customerPO}` : ''}`)
    : e0.orderId && v.orderId === String(e0.orderId) && v.kind === kindOf(e0) ? `${e0.orderNo || ''} · ${e0.clientName || ''}` : '';

  const save = async () => {
    if (v.kind !== 'none' && !v.orderId) return setMsg({ k: 'err', t: `Pick the ${isPo ? 'purchase' : 'sales'} order — or choose “${WITHOUT}”.` });
    if (!courierName) return setMsg({ k: 'err', t: v.courierPick === OTHER ? 'Type the courier company name.' : 'Pick the courier company.' });
    if (!v.docketNo.trim() && courierName !== 'By Hand') return setMsg({ k: 'err', t: 'Enter the docket / AWB no.' });
    if (!v.sentTo.trim()) return setMsg({ k: 'err', t: inward ? 'Enter who it came from.' : 'Enter who it is sent to.' });
    if (!inward && v.status === 'delivered' && !v.deliveredOn) return setMsg({ k: 'err', t: 'Enter the delivery date.' });
    const withOrder = v.kind !== 'none', same = e0.orderId && v.orderId === String(e0.orderId) && v.kind === kindOf(e0);
    const data = {
      direction: v.dir, orderKind: withOrder ? v.kind : '', sentDate: v.sentDate,
      orderId: withOrder ? v.orderId : '',
      orderNo: withOrder ? (picked ? (isPo ? poNo(picked) : String(picked.orderNo || '').trim()) : same ? e0.orderNo : '') : '',
      orderDate: withOrder ? (picked ? (isPo ? picked.poDate : picked.orderDate) : same ? e0.orderDate : '') : '',
      clientName: withOrder ? (picked ? (isPo ? picked.vendorName : (picked.customerName || picked.party)) : same ? e0.clientName : '') : '',
      sentTo: v.sentTo, address: v.address, phone: v.phone, courierName, docketNo: v.docketNo, contents: v.contents, packets: v.packets, weight: v.weight,
      charges: v.charges, remarks: v.remarks, status: inward ? 'received' : v.status, deliveredOn: v.deliveredOn, receivedBy: v.receivedBy,
      removeReceipts: goneRec, removePods: gonePod,
    };
    const fd = new FormData();
    fd.append('companyId', companyId);
    fd.append('data', JSON.stringify(data));
    newRec.forEach(f => fd.append('receipt', f));
    if (!inward && v.status === 'delivered') newPod.forEach(f => fd.append('pod', f));
    setBusy(true);
    try {
      const r = edit ? await axios.put(`/api/couriers/${e0.courierId}`, fd, { params: { companyId } }) : await axios.post('/api/couriers', fd, { params: { companyId } });
      const c = r.data || {};
      const what = c.orderId ? `${kindOf(c) === 'po' ? 'PO' : 'order'} ${c.orderNo}` : WITHOUT.toLowerCase();
      onSaved(dirOf(c) === 'in'
        ? `${edit ? 'Updated' : 'Saved'} inward courier ${c.docketNo || ''} (${c.courierName}) from ${c.sentTo} — ${what}. Files ${(c.receipts || []).length}.`
        : `${edit ? 'Updated' : 'Saved'} courier ${c.docketNo || ''} (${c.courierName}) — ${what}${c.status === 'delivered' ? ', delivered' : ''}. Receipt files ${(c.receipts || []).length}, POD files ${(c.pods || []).length}.`, c);
    } catch (e) { setMsg({ k: 'err', t: e.response?.data?.error || 'Could not save the courier.' }); }
    finally { setBusy(false); }
  };

  const kinds = inward ? [['so', 'Sales order'], ['po', 'Purchase order'], ['none', WITHOUT]] : [['so', 'Against an order'], ['none', WITHOUT]];
  return (
    <div className="sf">
      <div className="sf-hero"><span className="ic"><Svg name="truck" size={15} /></span><h1>{edit ? `Edit ${inward ? 'inward ' : ''}courier ${e0.docketNo || ''}` : inward ? 'Add Inward Courier' : 'Add Courier'}</h1><span className="grow" />
        {!edit && <Seg label="Outward or inward" value={v.dir} onChange={setDir} options={[['out', 'Outward — we send'], ['in', 'Inward — we receive']]} />}</div>
      <div className="sf-2" style={{ marginTop: 10 }}>
        <div className="sf-card">
          <div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>{inward ? 'Order & received from' : 'Order & sent to'}</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>{inward ? 'Received for' : 'Sent for'}</th><td><Seg label="Against" value={v.kind} onChange={setKind} options={kinds} /></td></tr>
            {v.kind !== 'none' && <tr><th>{isPo ? 'Purchase Order' : 'Sales Order'} <i>*</i></th><td>
              <div className="sf-srch">
                <input readOnly value={orderLabel} placeholder={isPo ? 'Search PO no., vendor…' : 'Search order no., client, client PO…'}
                  onClick={() => setOrderPick(true)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOrderPick(true); } }} />
                <button type="button" className="sf-sbtn" onClick={() => setOrderPick(true)} aria-label="Search order"><Svg name="search" size={14} /></button>
              </div>
              {v.orderId && <div className="cx-hint">{before.length ? `Already for this ${isPo ? 'PO' : 'order'}: ${nOut} sent, ${nIn} received.` : `First courier for this ${isPo ? 'PO' : 'order'}.`}</div>}
              {orderPick && (isPo
                ? <ListPicker title="Pick the purchase order" placeholder="Search PO no., vendor…"
                    cols={[['PO No.'], ['Date'], ['Vendor'], ['Couriers', 'r']]}
                    rows={openPos.map(p => ({ key: String(p.orderId), search: `${poNo(p)} ${p.vendorName || ''}`,
                      cells: [poNo(p), dmy(p.poDate) || '—', p.vendorName || '—', rows.filter(r => okey(r) === `po:${p.orderId}`).length || '—'] }))}
                    onClose={() => setOrderPick(false)} onPick={k => { setOrderPick(false); pickOrder(k); }} />
                : <ListPicker title="Pick the sales order" placeholder="Search order no., client, client PO…"
                    cols={[['Order No.'], ['Date'], ['Client'], ['Client PO'], ['Couriers', 'r']]}
                    rows={openOrders.map(o => ({ key: String(o.orderId), search: `${o.orderNo} ${o.customerName || o.party || ''}${viaWords(o)} ${o.customerPO || ''}`,
                      cells: [String(o.orderNo || o.orderId).trim(), dmy(o.orderDate) || '—', endLabel(o) || '—', o.customerPO || '—', rows.filter(r => okey(r) === `so:${o.orderId}`).length || '—'] }))}
                    onClose={() => setOrderPick(false)} onPick={k => { setOrderPick(false); pickOrder(k); }} />)}
            </td></tr>}
            <tr><th>{inward ? 'Received from' : 'Sent to'} <i>*</i></th><td><input value={v.sentTo} onChange={set('sentTo')} placeholder={inward ? 'Who sent it — party / person' : 'Name of the party / person'} /></td></tr>
            <tr><th>{inward ? 'From address' : 'Address'}</th><td><input value={v.address} onChange={set('address')} placeholder={inward ? 'Where it came from (optional)' : 'Where it is sent'} /></td></tr>
            <tr><th>Phone</th><td><input value={v.phone} onChange={set('phone')} placeholder="Optional" /></td></tr>
            <tr><th>Contents</th><td><input value={v.contents} onChange={set('contents')} placeholder={inward ? 'e.g. Signed PO, cheque, samples, spare parts' : 'e.g. Tax invoice, DC, test certificate, spare parts'} /></td></tr>
          </tbody></table>
        </div>
        <div className="sf-card">
          <div className="sf-ch"><span className="ico"><Svg name="truck" size={13} /></span><b>Courier</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>{inward ? 'Received on' : 'Sent on'} <i>*</i></th><td><input type="date" value={v.sentDate} onChange={set('sentDate')} /></td></tr>
            <tr><th>Courier company <i>*</i></th><td>
              <select value={v.courierPick} onChange={set('courierPick')}>
                <option value="">— pick —</option>
                {COURIERS.map(c => <option key={c} value={c}>{c}</option>)}
                <option value={OTHER}>Other (type the name)</option>
              </select>
              {v.courierPick === OTHER && <input style={{ marginTop: 5 }} value={v.courierOther} onChange={set('courierOther')} placeholder="Courier company name" autoFocus aria-label="Other courier name" />}
            </td></tr>
            <tr><th>Docket / AWB no. {courierName !== 'By Hand' && <i>*</i>}</th><td><input value={v.docketNo} onChange={set('docketNo')} className="mono" placeholder={courierName === 'By Hand' ? 'Optional for By Hand' : 'Tracking no. on the slip'} /></td></tr>
            <tr><th>Packets · Weight</th><td style={{ display: 'flex', gap: 6 }}>
              <input value={v.packets} onChange={e => setV(o => ({ ...o, packets: e.target.value.replace(/\D/g, '') }))} inputMode="numeric" placeholder="Packets" aria-label="Packets" />
              <input value={v.weight} onChange={set('weight')} placeholder="e.g. 1.5 kg" aria-label="Weight" /></td></tr>
            {inward
              ? <tr><th>Taken in by</th><td><input value={v.receivedBy} onChange={set('receivedBy')} placeholder="Who received it in the office" /></td></tr>
              : <tr><th>Charges (₹)</th><td><input value={v.charges} onChange={e => setV(o => ({ ...o, charges: e.target.value.replace(/[^\d.]/g, '') }))} inputMode="decimal" className="num" placeholder="0" /></td></tr>}
            <tr><th>Remarks</th><td><input value={v.remarks} onChange={set('remarks')} placeholder="Optional" /></td></tr>
          </tbody></table>
        </div>
      </div>
      <div className="sf-card">
        <div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>{inward ? 'Courier slip / photos' : 'Courier receipt'}</b><span className="grow" /><small className="cx-sub">{inward ? 'The slip, photo of the packet or what came — as many files as needed' : 'Booking slip — attach as many files as needed'}</small></div>
        <Files label={inward ? 'Add files' : 'Add receipt files'} saved={e0.receipts || []} gone={goneRec} setGone={setGoneRec} picked={newRec} setPicked={setNewRec}
          onOpen={f => openFile(companyId, e0, f)} hint="PDF, photo, Word, Excel or mail — up to 25 MB each. Files upload when you Save." />
      </div>
      {!inward && <div className="sf-card">
        <div className="sf-ch"><span className="ico"><Svg name="check" size={13} /></span><b>Delivery</b></div>
        <table className="sf-kv"><tbody>
          <tr><th>Status</th><td><Seg label="Status" value={v.status} onChange={k => setV(o => ({ ...o, status: k, deliveredOn: k === 'delivered' ? (o.deliveredOn || today()) : o.deliveredOn }))} options={[['sent', 'In transit'], ['delivered', 'Delivered']]} /></td></tr>
          {v.status === 'delivered' && <>
            <tr><th>Delivered on <i>*</i></th><td><input type="date" value={v.deliveredOn} onChange={set('deliveredOn')} /></td></tr>
            <tr><th>Received by</th><td><input value={v.receivedBy} onChange={set('receivedBy')} placeholder="Name on the POD (optional)" /></td></tr>
          </>}
        </tbody></table>
        {v.status === 'delivered'
          ? <><div className="sf-ch" style={{ borderTop: '1px solid #DCE6E8' }}><b>POD — proof of delivery</b><span className="grow" /><small className="cx-sub">Attach as many files as needed</small></div>
            <Files label="Add POD files" saved={e0.pods || []} gone={gonePod} setGone={setGonePod} picked={newPod} setPicked={setNewPod} onOpen={f => openFile(companyId, e0, f)} /></>
          : (e0.pods || []).length > 0 && <div className="cx-hint" style={{ padding: '0 10px 8px' }}>{e0.pods.length} POD file(s) saved — they stay; mark Delivered to see them.</div>}
      </div>}
      {msg && <div className={`sf-msg ${msg.k}`} role="status">{msg.t}</div>}
      <div className="sf-bar">
        <div className="info">{inward ? 'Inward' : 'Outward'} · {v.kind === 'none' ? WITHOUT : picked ? orderLabel.split(' · ')[0] : `Pick the ${isPo ? 'PO' : 'order'}`} · {courierName || 'courier —'} · Files {(e0.receipts || []).length - goneRec.length + newRec.length}{!inward && v.status === 'delivered' ? ` · POD ${(e0.pods || []).length - gonePod.length + newPod.length}` : ''}</div>
        <button type="button" className="sf-b ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="sf-b pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : edit ? 'Update' : 'Save'}</button>
      </div>
    </div>
  );
}
