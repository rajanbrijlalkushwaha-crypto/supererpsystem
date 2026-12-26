/* Beta — Courier (side nav → Courier), /api/couriers.
 * Every courier we send: against a sales order, or without any order.
 * Add: pick the order (or "Without order"), the courier company (full list, or Other → type the name), docket no.,
 * and attach the booking receipt (many files). When it is delivered: mark Delivered, the date, and attach the POD (many files).
 * List: search, against order / without order, in transit / delivered. Order-wise: how many times sent for each order. */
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
.cx-pill.sent { background:#FFFAEB; color:#B54708; } .cx-pill.delivered { background:#ECFDF3; color:#067647; } .cx-pill.none { background:#F2F4F7; color:#475467; }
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
const orderText = c => (c.orderId ? String(c.orderNo || c.orderId).trim() : WITHOUT);

export default function BetaCourier() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const qs = new URLSearchParams(search);
  const tabQ = qs.get('tab');
  const { selectedCompany } = useCompany() || {};
  const { user } = useAuth() || {};
  const companyId = selectedCompany?.companyId;
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState(null);
  const [slot, setSlot] = useState(null);
  const [orderFilter, setOrderFilter] = useState('');   // from the order-wise view
  const canAdd = can(user, 'courier', 'create');

  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/couriers', { params: { companyId } }).then(r => setRows(Array.isArray(r.data) ? r.data : [])).catch(() => setRows([]));
  }, [companyId, reload]);
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/sales-orders', { params: { companyId } }).then(r => setOrders(Array.isArray(r.data) ? r.data : [])).catch(() => setOrders([]));
  }, [companyId]);

  const cur = editing ? 'create' : tabQ === 'create' && canAdd ? 'create' : tabQ === 'orders' ? 'orders' : 'list';
  const go = k => { setEditing(null); navigate(`/beta/courier?tab=${k}`); };
  const byOrder = useMemo(() => (rows || []).filter(r => r.orderId).length, [rows]);
  const tabs = [['list', 'Couriers'], ['orders', 'Order-wise'], ...(canAdd || editing ? [['create', editing ? `Edit ${editing.docketNo}` : 'Add Courier']] : [])];

  return (
    <div className="sb">
      <style>{SALES_CSS + PX_CSS + EXTRA_CSS}</style>
      <div className="sb-tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={cur === k} className={`sb-tab${cur === k ? ' on' : ''}`} onClick={() => go(k)}>
            {label}{k === 'list' && rows && <span className="n">{rows.length}</span>}
          </button>
        ))}
        <div className="sb-slot" ref={setSlot} />
      </div>
      {note && <div className="sb-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      {cur === 'create'
        ? <div className="sb-body"><CourierForm key={editing ? editing.courierId : 'new'} companyId={companyId} edit={editing} orders={orders} rows={rows || []}
            onCancel={() => go('list')} onSaved={t => { setReload(x => x + 1); setNote(t); go('list'); }} /></div>
        : cur === 'orders'
          ? <OrderWise rows={rows} orders={orders} slot={slot} byOrder={byOrder} onOpen={id => { setOrderFilter(id); go('list'); }} />
          : <CourierList rows={rows} user={user} slot={slot} companyId={companyId} setNote={setNote} orderFilter={orderFilter} setOrderFilter={setOrderFilter}
              onEdit={c => { setNote(null); setEditing(c); }} onChanged={() => setReload(x => x + 1)} />}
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

function CourierList({ rows, user, slot, companyId, setNote, orderFilter, setOrderFilter, onEdit, onChanged }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [st, setSt] = useState('');
  const [selId, setSelId] = useState(null);
  const [askDel, setAskDel] = useState(null);
  const [busy, setBusy] = useState(false);
  useClearSel(askDel ? null : selId, setSelId, '.sb-t tbody tr, .sb-tools, .sb-ask, .cx-chip');
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = rows || [];
  const list = useMemo(() => all.filter(c => (!kind || (kind === 'order' ? !!c.orderId : !c.orderId)) && (!st || c.status === st)
    && (!orderFilter || String(c.orderId) === orderFilter)
    && (!words.length || words.every(w => `${c.docketNo} ${c.courierName} ${orderText(c)} ${c.clientName} ${c.sentTo} ${c.address} ${c.contents} ${c.remarks}`.toLowerCase().includes(w)))),
  [all, kind, st, orderFilter, words.join(' ')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list.find(c => c.courierId === selId) || null;
  const canEdit = can(user, 'courier', 'edit'), canDel = can(user, 'courier', 'delete');
  const nOrder = all.filter(c => c.orderId).length, nNone = all.length - nOrder, nDel = all.filter(c => c.status === 'delivered').length;
  const fo = orderFilter && all.find(c => String(c.orderId) === orderFilter);
  const doDelete = async c => {
    setBusy(true);
    try { await axios.delete(`/api/couriers/${c.courierId}`, { params: { companyId } }); setAskDel(null); setSelId(null); setNote(`Deleted courier ${c.docketNo}.`); onChanged(); }
    catch (e) { setNote(e.response?.data?.error || 'Could not delete.'); }
    finally { setBusy(false); }
  };
  const files = (c, list) => (list || []).length
    ? <span className="cx-fn" title={(list || []).map(f => f.name).join('\n')} onClick={e => { e.stopPropagation(); (list || []).forEach(f => openFile(companyId, c, f)); }} style={{ cursor: 'pointer' }}>{list.length}</span>
    : <span className="cx-fn zero">0</span>;
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search docket, courier, order, sent to, contents…" aria-label="Search couriers" />
        <select className="sb-search" style={{ width: 128 }} value={kind} onChange={e => setKind(e.target.value)} aria-label="Against order">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="sb-search" style={{ width: 108 }} value={st} onChange={e => setSt(e.target.value)} aria-label="Status">{STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {fo && <button type="button" className="sb-tbtn" onClick={() => setOrderFilter('')} title="Show all orders">Order {orderText(fo)} ×</button>}
        <span className="cx-kpi" title="Against order · Without order · Delivered · In transit">Order <b>{nOrder}</b> · No order <b>{nNone}</b> · Delivered <b>{nDel}</b> · Transit <b>{all.length - nDel}</b></span>
        <div className="sb-tools">
          {sel && <span className="sb-picked">Selected: <b>{sel.docketNo}</b></span>}
          {canEdit && <button type="button" className="sb-tbtn" disabled={!sel || sel.status === 'delivered'} onClick={() => onEdit({ ...sel, _deliver: true })}><Svg name="check" size={13} />Delivered + POD</button>}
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
          <colgroup><col style={{ width: '4%' }} /><col style={{ width: '8%' }} /><col style={{ width: '14%' }} /><col style={{ width: '13%' }} /><col style={{ width: '19%' }} /><col style={{ width: '17%' }} /><col style={{ width: '11%' }} /><col style={{ width: '7%' }} /><col style={{ width: '7%' }} /></colgroup>
          <thead><tr><th className="r">#</th><th>Sent on</th><th>Docket / Courier</th><th>Order</th><th>Sent to</th><th>Contents</th><th>Status</th><th className="c">Receipt</th><th className="c">POD</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={9} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={9} className="sb-empty">{q || kind || st || orderFilter ? 'Nothing matches.' : 'No courier yet — click “Add Courier”.'}</td></tr>
                : list.map((c, i) => (
                  <tr key={c.courierId} className={selId === c.courierId ? 'sel' : ''} onClick={() => setSelId(c.courierId)} onDoubleClick={() => canEdit && onEdit(c)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td>
                    <td>{dmy(c.sentDate)}</td>
                    <td title={`${c.docketNo} · ${c.courierName}`}><b className="mono">{c.docketNo}</b><span className="sm">{c.courierName}</span></td>
                    <td title={c.clientName}>{c.orderId ? <><b className="mono">{orderText(c)}</b><span className="sm">{c.clientName}</span></> : <span className="cx-pill none">{WITHOUT}</span>}</td>
                    <td title={[c.sentTo, c.address, c.phone].filter(Boolean).join('\n')}><b>{c.sentTo}</b>{c.address && <span className="sm">{c.address}</span>}</td>
                    <td title={c.contents}>{c.contents || '—'}{(c.packets || c.weight) ? <span className="sm">{[c.packets ? `${c.packets} pkt` : '', c.weight].filter(Boolean).join(' · ')}</span> : null}</td>
                    <td>{c.status === 'delivered'
                      ? <><span className="cx-pill delivered">Delivered</span><span className="sm">{dmy(c.deliveredOn)}{c.receivedBy ? ` · ${c.receivedBy}` : ''}</span></>
                      : <span className="cx-pill sent">In transit</span>}</td>
                    <td className="c">{files(c, c.receipts)}</td>
                    <td className="c">{files(c, c.pods)}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* how many times a courier went for each order */
function OrderWise({ rows, orders, slot, byOrder, onOpen }) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const m = new Map();
    (rows || []).filter(c => c.orderId).forEach(c => {
      const k = String(c.orderId);
      const g = m.get(k) || { orderId: k, orderNo: orderText(c), clientName: c.clientName, n: 0, del: 0, last: '' };
      g.n += 1; if (c.status === 'delivered') g.del += 1; if (String(c.sentDate) > g.last) g.last = c.sentDate;
      m.set(k, g);
    });
    return [...m.values()].map(g => { const o = orders.find(x => String(x.orderId) === g.orderId); return { ...g, orderNo: o ? String(o.orderNo || g.orderNo).trim() : g.orderNo, clientName: (o && (o.customerName || o.party)) || g.clientName }; })
      .sort((a, b) => String(b.last).localeCompare(String(a.last)));
  }, [rows, orders]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = groups.filter(g => !words.length || words.every(w => `${g.orderNo} ${g.clientName}`.toLowerCase().includes(w)));
  const none = (rows || []).length - byOrder;
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search order no., client…" aria-label="Search orders" />
        <span className="cx-kpi">Orders <b>{groups.length}</b> | Couriers against orders <b>{byOrder}</b> | {WITHOUT} <b>{none}</b></span>
      </>, slot)}
      <div className="sb-list">
        <table className="sb-t px cx">
          <colgroup><col style={{ width: '5%' }} /><col style={{ width: '17%' }} /><col style={{ width: '38%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /></colgroup>
          <thead><tr><th className="r">#</th><th>Order No.</th><th>Client</th><th className="r">Times sent</th><th className="r">Delivered</th><th className="r">In transit</th><th>Last sent</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={7} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={7} className="sb-empty">{q ? 'Nothing matches.' : 'No courier against any order yet.'}</td></tr>
                : list.map((g, i) => (
                  <tr key={g.orderId} onClick={() => onOpen(g.orderId)} style={{ cursor: 'pointer' }} title="Click to see its couriers">
                    <td className="r">{i + 1}</td><td><b className="mono">{g.orderNo}</b></td><td>{g.clientName}</td>
                    <td className="r"><b>{g.n}</b></td><td className="r">{g.del}</td><td className="r">{g.n - g.del}</td><td>{dmy(g.last)}</td>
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

function CourierForm({ companyId, edit, orders, rows, onSaved, onCancel }) {
  const e0 = edit || {};
  const known = c => COURIERS.includes(c);
  const [v, setV] = useState(() => ({
    kind: edit ? (e0.orderId ? 'order' : 'none') : 'order', orderId: e0.orderId ? String(e0.orderId) : '',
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
  const set = k => e => { const x = e.target.value; setV(o => ({ ...o, [k]: x })); setMsg(null); };
  const so = orders.find(o => String(o.orderId) === v.orderId) || null;
  const sentBefore = v.orderId ? rows.filter(r => String(r.orderId) === v.orderId && r.courierId !== e0.courierId).length : 0;
  const openOrders = useMemo(() => orders.filter(o => !['cancelled', 'rejected', 'draft'].includes(o.status) || String(o.orderId) === v.orderId)
    .sort((a, b) => String(b.orderDate || '').localeCompare(String(a.orderDate || ''))), [orders, v.orderId]);
  const pickOrder = id => {
    const o = orders.find(x => String(x.orderId) === id);
    setV(p => ({ ...p, orderId: id,
      sentTo: o ? (o.customerName || o.party || p.sentTo) : p.sentTo,
      address: o ? [o.shipToAddress || o.address, o.shipToCity || o.customerCity, o.shipToState || o.customerState, o.shipToPincode || o.customerPincode].filter(Boolean).join(', ') : p.address,
      phone: o ? (o.contactPhone || o.customerPhone || o.phone || p.phone) : p.phone }));
    setMsg(null);
  };
  const courierName = v.courierPick === OTHER ? v.courierOther.trim() : v.courierPick;

  const save = async () => {
    if (v.kind === 'order' && !v.orderId) return setMsg({ k: 'err', t: `Pick the sales order — or choose “${WITHOUT}”.` });
    if (!courierName) return setMsg({ k: 'err', t: v.courierPick === OTHER ? 'Type the courier company name.' : 'Pick the courier company.' });
    if (!v.docketNo.trim()) return setMsg({ k: 'err', t: 'Enter the docket / AWB no.' });
    if (!v.sentTo.trim()) return setMsg({ k: 'err', t: 'Enter who it is sent to.' });
    if (v.status === 'delivered' && !v.deliveredOn) return setMsg({ k: 'err', t: 'Enter the delivery date.' });
    const withOrder = v.kind === 'order';
    const data = {
      sentDate: v.sentDate, orderId: withOrder ? (so ? so.orderId : e0.orderId) : '', orderNo: withOrder ? (so ? String(so.orderNo || '').trim() : e0.orderNo) : '',
      orderDate: withOrder ? (so ? so.orderDate : e0.orderDate) : '', clientName: withOrder ? (so ? (so.customerName || so.party) : e0.clientName) : '',
      sentTo: v.sentTo, address: v.address, phone: v.phone, courierName, docketNo: v.docketNo, contents: v.contents, packets: v.packets, weight: v.weight,
      charges: v.charges, remarks: v.remarks, status: v.status, deliveredOn: v.deliveredOn, receivedBy: v.receivedBy,
      removeReceipts: goneRec, removePods: gonePod,
    };
    const fd = new FormData();
    fd.append('companyId', companyId);
    fd.append('data', JSON.stringify(data));
    newRec.forEach(f => fd.append('receipt', f));
    if (v.status === 'delivered') newPod.forEach(f => fd.append('pod', f));
    setBusy(true);
    try {
      const r = edit ? await axios.put(`/api/couriers/${e0.courierId}`, fd, { params: { companyId } }) : await axios.post('/api/couriers', fd, { params: { companyId } });
      const c = r.data || {};
      onSaved(`${edit ? 'Updated' : 'Saved'} courier ${c.docketNo} (${c.courierName}) — ${c.orderId ? `order ${c.orderNo}` : WITHOUT.toLowerCase()}${c.status === 'delivered' ? ', delivered' : ''}. Receipt files ${(c.receipts || []).length}, POD files ${(c.pods || []).length}.`);
    } catch (e) { setMsg({ k: 'err', t: e.response?.data?.error || 'Could not save the courier.' }); }
    finally { setBusy(false); }
  };

  return (
    <div className="sf">
      <div className="sf-hero"><span className="ic"><Svg name="truck" size={15} /></span><h1>{edit ? `Edit courier ${e0.docketNo}` : 'Add Courier'}</h1><span className="grow" /></div>
      <div className="sf-2" style={{ marginTop: 10 }}>
        <div className="sf-card">
          <div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>Order &amp; sent to</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Sent for</th><td>
              <div className="cx-seg" role="radiogroup" aria-label="Sent for">
                <button type="button" role="radio" aria-checked={v.kind === 'order'} className={v.kind === 'order' ? 'on' : ''} onClick={() => setV(o => ({ ...o, kind: 'order' }))}>Against an order</button>
                <button type="button" role="radio" aria-checked={v.kind === 'none'} className={v.kind === 'none' ? 'on' : ''} onClick={() => setV(o => ({ ...o, kind: 'none', orderId: '' }))}>{WITHOUT}</button>
              </div>
            </td></tr>
            {v.kind === 'order' && <tr><th>Sales Order <i>*</i></th><td>
              <div className="sf-srch">
                <input readOnly value={so ? `${String(so.orderNo || '').trim()} · ${so.customerName || so.party || ''}${so.customerPO ? ` · PO ${so.customerPO}` : ''}` : e0.orderId && v.orderId === String(e0.orderId) ? `${e0.orderNo || ''} · ${e0.clientName || ''}` : ''}
                  placeholder="Search order no., client, client PO…" onClick={() => setOrderPick(true)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOrderPick(true); } }} />
                <button type="button" className="sf-sbtn" onClick={() => setOrderPick(true)} aria-label="Search sales order"><Svg name="search" size={14} /></button>
              </div>
              {v.orderId && <div className="cx-hint">{sentBefore ? `${sentBefore} courier${sentBefore === 1 ? '' : 's'} already sent for this order — this is no. ${sentBefore + 1}.` : 'First courier for this order.'}</div>}
              {orderPick && <ListPicker title="Pick the sales order" placeholder="Search order no., client, client PO…"
                cols={[['Order No.'], ['Date'], ['Client'], ['Client PO'], ['Couriers', 'r']]}
                rows={openOrders.map(o => ({ key: String(o.orderId), search: `${o.orderNo} ${o.customerName || o.party || ''} ${o.customerPO || ''}`,
                  cells: [String(o.orderNo || o.orderId).trim(), dmy(o.orderDate) || '—', o.customerName || o.party || '—', o.customerPO || '—', rows.filter(r => String(r.orderId) === String(o.orderId)).length || '—'] }))}
                onClose={() => setOrderPick(false)} onPick={k => { setOrderPick(false); pickOrder(k); }} />}
            </td></tr>}
            <tr><th>Sent to <i>*</i></th><td><input value={v.sentTo} onChange={set('sentTo')} placeholder="Name of the party / person" /></td></tr>
            <tr><th>Address</th><td><input value={v.address} onChange={set('address')} placeholder="Where it is sent" /></td></tr>
            <tr><th>Phone</th><td><input value={v.phone} onChange={set('phone')} placeholder="Optional" /></td></tr>
            <tr><th>Contents</th><td><input value={v.contents} onChange={set('contents')} placeholder="e.g. Tax invoice, DC, test certificate, spare parts" /></td></tr>
          </tbody></table>
        </div>
        <div className="sf-card">
          <div className="sf-ch"><span className="ico"><Svg name="truck" size={13} /></span><b>Courier</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Sent on <i>*</i></th><td><input type="date" value={v.sentDate} onChange={set('sentDate')} /></td></tr>
            <tr><th>Courier company <i>*</i></th><td>
              <select value={v.courierPick} onChange={set('courierPick')}>
                <option value="">— pick —</option>
                {COURIERS.map(c => <option key={c} value={c}>{c}</option>)}
                <option value={OTHER}>Other (type the name)</option>
              </select>
              {v.courierPick === OTHER && <input style={{ marginTop: 5 }} value={v.courierOther} onChange={set('courierOther')} placeholder="Courier company name" autoFocus aria-label="Other courier name" />}
            </td></tr>
            <tr><th>Docket / AWB no. <i>*</i></th><td><input value={v.docketNo} onChange={set('docketNo')} className="mono" placeholder="Tracking no. on the receipt" /></td></tr>
            <tr><th>Packets · Weight</th><td style={{ display: 'flex', gap: 6 }}>
              <input value={v.packets} onChange={e => setV(o => ({ ...o, packets: e.target.value.replace(/\D/g, '') }))} inputMode="numeric" placeholder="Packets" aria-label="Packets" />
              <input value={v.weight} onChange={set('weight')} placeholder="e.g. 1.5 kg" aria-label="Weight" /></td></tr>
            <tr><th>Charges (₹)</th><td><input value={v.charges} onChange={e => setV(o => ({ ...o, charges: e.target.value.replace(/[^\d.]/g, '') }))} inputMode="decimal" className="num" placeholder="0" /></td></tr>
            <tr><th>Remarks</th><td><input value={v.remarks} onChange={set('remarks')} placeholder="Optional" /></td></tr>
          </tbody></table>
        </div>
      </div>
      <div className="sf-card">
        <div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>Courier receipt</b><span className="grow" /><small className="cx-sub">Booking slip — attach as many files as needed</small></div>
        <Files label="Add receipt files" saved={e0.receipts || []} gone={goneRec} setGone={setGoneRec} picked={newRec} setPicked={setNewRec}
          onOpen={f => openFile(companyId, e0, f)} hint="PDF, photo, Word, Excel or mail — up to 25 MB each. Files upload when you Save." />
      </div>
      <div className="sf-card">
        <div className="sf-ch"><span className="ico"><Svg name="check" size={13} /></span><b>Delivery</b></div>
        <table className="sf-kv"><tbody>
          <tr><th>Status</th><td>
            <div className="cx-seg" role="radiogroup" aria-label="Status">
              <button type="button" role="radio" aria-checked={v.status === 'sent'} className={v.status === 'sent' ? 'on' : ''} onClick={() => setV(o => ({ ...o, status: 'sent' }))}>In transit</button>
              <button type="button" role="radio" aria-checked={v.status === 'delivered'} className={v.status === 'delivered' ? 'on' : ''} onClick={() => setV(o => ({ ...o, status: 'delivered', deliveredOn: o.deliveredOn || today() }))}>Delivered</button>
            </div>
          </td></tr>
          {v.status === 'delivered' && <>
            <tr><th>Delivered on <i>*</i></th><td><input type="date" value={v.deliveredOn} onChange={set('deliveredOn')} /></td></tr>
            <tr><th>Received by</th><td><input value={v.receivedBy} onChange={set('receivedBy')} placeholder="Name on the POD (optional)" /></td></tr>
          </>}
        </tbody></table>
        {v.status === 'delivered'
          ? <><div className="sf-ch" style={{ borderTop: '1px solid #DCE6E8' }}><b>POD — proof of delivery</b><span className="grow" /><small className="cx-sub">Attach as many files as needed</small></div>
            <Files label="Add POD files" saved={e0.pods || []} gone={gonePod} setGone={setGonePod} picked={newPod} setPicked={setNewPod} onOpen={f => openFile(companyId, e0, f)} /></>
          : (e0.pods || []).length > 0 && <div className="cx-hint" style={{ padding: '0 10px 8px' }}>{e0.pods.length} POD file(s) saved — they stay; mark Delivered to see them.</div>}
      </div>
      {msg && <div className={`sf-msg ${msg.k}`} role="status">{msg.t}</div>}
      <div className="sf-bar">
        <div className="info">{v.kind === 'order' ? (so ? `Order ${String(so.orderNo || '').trim()}` : 'Pick the order') : WITHOUT} · {courierName || 'courier —'} · Receipt {(e0.receipts || []).length - goneRec.length + newRec.length} file(s){v.status === 'delivered' ? ` · POD ${(e0.pods || []).length - gonePod.length + newPod.length} file(s)` : ''}</div>
        <button type="button" className="sf-b ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="sf-b pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : edit ? 'Update' : 'Save'}</button>
      </div>
    </div>
  );
}
