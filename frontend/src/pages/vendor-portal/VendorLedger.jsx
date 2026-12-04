/* Vendor Portal — the vendor's own view of their business with us (read-only except "Create Bill").
 * Data: GET /api/vendor-portal/purchase-orders (PO details, attachments, bills they submitted)
 *       GET /api/vendor-portal/statement (received / rejected qty, our bills, payments, dues — only this vendor's records)
 * One look for every tab: summary tiles on top, a search bar, one clean table. Amounts in Indian format, dates as 23 Oct 2026. */
import React, { useMemo, useState } from 'react';

export const F = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const INR = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = v => `₹ ${INR.format(Number(v) || 0)}`;
export const qty = v => (Number(v) || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const DF = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
export const fdate = d => { if (!d) return '—'; const x = new Date(String(d).length === 10 ? `${d}T00:00:00` : d); return isNaN(x) ? String(d) : DF.format(x); };
const today = () => new Date().toISOString().slice(0, 10);

export const VP_CSS = `
.vp { --ink:#0F172A; --mut:#64748B; --bd:#E2E8F0; --bg:#F4F6FA; --pri:#1D4ED8; --pri2:#EEF2FF; --ok:#047857; --okb:#ECFDF5; --warn:#B45309; --warnb:#FFFBEB; --bad:#B91C1C; --badb:#FEF2F2;
  font-family:${F}; color:var(--ink); background:var(--bg); min-height:100vh; display:flex; flex-direction:column; }
.vp * { box-sizing:border-box; }
.vp-top { display:flex; align-items:center; gap:14px; padding:0 24px; height:58px; background:#0F172A; color:#fff; flex-shrink:0; }
.vp-brand { display:flex; align-items:center; gap:10px; font-weight:800; font-size:15px; letter-spacing:-.2px; }
.vp-brand i { width:30px; height:30px; border-radius:8px; background:var(--pri); display:grid; place-items:center; font-style:normal; font-size:15px; }
.vp-brand small { font-weight:500; color:#94A3B8; font-size:12.5px; margin-left:4px; }
.vp-who { margin-left:auto; text-align:right; line-height:1.25; } .vp-who b { font-size:13.5px; } .vp-who small { display:block; color:#94A3B8; font-size:11.5px; }
.vp-out { height:32px; padding:0 14px; border-radius:8px; border:1px solid #334155; background:transparent; color:#fff; font:600 12.5px ${F}; cursor:pointer; } .vp-out:hover { background:#1E293B; }
.vp-nav { display:flex; gap:2px; padding:0 18px; background:#fff; border-bottom:1px solid var(--bd); overflow-x:auto; flex-shrink:0; }
.vp-nav button { display:flex; align-items:center; gap:7px; height:46px; padding:0 14px; border:0; border-bottom:2px solid transparent; background:none; color:var(--mut); font:600 13px ${F}; cursor:pointer; white-space:nowrap; }
.vp-nav button:hover { color:var(--ink); } .vp-nav button.on { color:var(--pri); border-bottom-color:var(--pri); }
.vp-nav .n { min-width:20px; height:19px; padding:0 6px; border-radius:99px; background:#F1F5F9; color:var(--mut); font-size:11px; display:grid; place-items:center; }
.vp-nav button.on .n { background:var(--pri2); color:var(--pri); } .vp-nav .n.alert { background:var(--badb); color:var(--bad); }
.vp-main { flex:1; padding:20px 24px 32px; max-width:1500px; width:100%; margin:0 auto; }
.vp-h { display:flex; align-items:flex-end; justify-content:space-between; gap:12px; flex-wrap:wrap; margin-bottom:14px; }
.vp-h h2 { margin:0; font-size:19px; letter-spacing:-.3px; } .vp-h p { margin:3px 0 0; color:var(--mut); font-size:13px; }
.vp-kpis { display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:10px; margin-bottom:14px; }
.vp-k { background:#fff; border:1px solid var(--bd); border-radius:10px; padding:12px 14px; }
.vp-k.go { cursor:pointer; } .vp-k.go:hover { border-color:#BFCBE0; box-shadow:0 2px 8px rgba(15,23,42,.06); }
.vp-k small { display:block; font-size:11.5px; font-weight:600; color:var(--mut); }
.vp-k b { display:block; margin-top:4px; font-size:19px; letter-spacing:-.3px; font-variant-numeric:tabular-nums; }
.vp-k em { display:block; margin-top:2px; font-style:normal; font-size:11.5px; color:var(--mut); }
.vp-k.ok b { color:var(--ok); } .vp-k.warn b { color:var(--warn); } .vp-k.bad b { color:var(--bad); } .vp-k.pri b { color:var(--pri); }
.vp-bar { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px; }
.vp-search { flex:1; min-width:220px; max-width:420px; height:36px; border:1px solid var(--bd); border-radius:8px; padding:0 12px; font:13px ${F}; background:#fff; outline:none; }
.vp-search:focus { border-color:var(--pri); box-shadow:0 0 0 3px rgba(29,78,216,.12); }
.vp-seg { display:flex; background:#fff; border:1px solid var(--bd); border-radius:8px; padding:2px; }
.vp-seg button { height:30px; padding:0 12px; border:0; border-radius:6px; background:none; color:var(--mut); font:600 12.5px ${F}; cursor:pointer; white-space:nowrap; }
.vp-seg button.on { background:var(--pri2); color:var(--pri); }
.vp-box { background:#fff; border:1px solid var(--bd); border-radius:10px; overflow-x:auto; }
.vp-t { width:100%; border-collapse:collapse; font-size:13px; min-width:820px; }
.vp-t th { position:sticky; top:0; background:#F8FAFC; color:#475569; font-size:11.5px; font-weight:700; text-align:left; padding:10px 12px; border-bottom:1px solid var(--bd); white-space:nowrap; }
.vp-t td { padding:10px 12px; border-bottom:1px solid #EEF2F6; vertical-align:middle; }
.vp-t tbody tr:last-child td { border-bottom:0; }
.vp-t .r { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; } .vp-t .c { text-align:center; }
.vp-t .no { font-weight:700; color:var(--pri); white-space:nowrap; }
.vp-t .s { display:block; color:var(--mut); font-size:12px; margin-top:2px; font-weight:400; }
.vp-t tr.row { cursor:pointer; } .vp-t tr.row:hover td { background:#F8FAFF; } .vp-t tr.row.open td { background:#F5F8FF; }
.vp-t tr.cx td { color:#94A3B8; } .vp-t tr.cx .no { color:#94A3B8; text-decoration:line-through; }
.vp-t tfoot td { background:#F8FAFC; font-weight:700; border-top:1px solid var(--bd); }
.vp-t .chev { display:inline-block; width:14px; color:var(--mut); transition:transform .15s; } .vp-t tr.open .chev { transform:rotate(90deg); }
.vp-t td.det { padding:0 12px 14px 38px; background:#F5F8FF; }
.vp-pill { display:inline-flex; align-items:center; gap:5px; height:22px; padding:0 9px; border-radius:99px; font-size:11.5px; font-weight:700; white-space:nowrap; }
.vp-pill::before { content:''; width:6px; height:6px; border-radius:50%; background:currentColor; }
.vp-pill.ok { background:var(--okb); color:var(--ok); } .vp-pill.warn { background:var(--warnb); color:var(--warn); } .vp-pill.bad { background:var(--badb); color:var(--bad); }
.vp-pill.pri { background:var(--pri2); color:var(--pri); } .vp-pill.mut { background:#F1F5F9; color:var(--mut); }
.vp-bar2 { height:6px; border-radius:99px; background:#E2E8F0; overflow:hidden; min-width:70px; margin-top:5px; } .vp-bar2 i { display:block; height:100%; background:var(--ok); border-radius:99px; }
.vp-sub { width:100%; border-collapse:collapse; font-size:12.5px; background:#fff; border:1px solid var(--bd); border-radius:8px; overflow:hidden; margin-top:10px; }
.vp-sub th { background:#F8FAFC; color:#475569; font-size:11px; font-weight:700; text-align:left; padding:7px 10px; border-bottom:1px solid var(--bd); white-space:nowrap; }
.vp-sub td { padding:7px 10px; border-bottom:1px solid #EEF2F6; } .vp-sub tr:last-child td { border-bottom:0; }
.vp-sub .r { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.vp-dh { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:12px; font-size:12px; font-weight:700; color:#475569; }
.vp-files { display:flex; flex-wrap:wrap; gap:6px; } .vp-files a { display:inline-flex; align-items:center; gap:5px; height:26px; padding:0 10px; border-radius:6px; background:#fff; border:1px solid var(--bd); color:var(--pri); font-size:12px; font-weight:600; text-decoration:none; max-width:320px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.vp-files a:hover { border-color:var(--pri); }
.vp-btn { display:inline-flex; align-items:center; gap:6px; height:32px; padding:0 14px; border-radius:8px; border:1px solid var(--bd); background:#fff; color:var(--ink); font:600 12.5px ${F}; cursor:pointer; white-space:nowrap; }
.vp-btn.pri { background:var(--pri); border-color:var(--pri); color:#fff; } .vp-btn:hover { filter:brightness(.97); }
.vp-empty { text-align:center; padding:46px 20px; color:var(--mut); font-size:13px; }
.vp-grid2 { display:grid; grid-template-columns:repeat(auto-fit, minmax(360px, 1fr)); gap:14px; }
.vp-card { background:#fff; border:1px solid var(--bd); border-radius:10px; overflow:hidden; }
.vp-card h3 { margin:0; padding:12px 14px; font-size:13.5px; border-bottom:1px solid var(--bd); display:flex; align-items:center; justify-content:space-between; }
.vp-card h3 button { border:0; background:none; color:var(--pri); font:600 12px ${F}; cursor:pointer; }
.vp-card .vp-t { min-width:0; }
.vp-hero { display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; padding:18px 20px; border-radius:12px; background:linear-gradient(120deg,#0F172A,#1E3A8A); color:#fff; margin-bottom:14px; }
.vp-hero h2 { margin:0; font-size:20px; letter-spacing:-.3px; } .vp-hero p { margin:4px 0 0; color:#CBD5E1; font-size:13px; }
.vp-hero .big { text-align:right; } .vp-hero .big small { color:#CBD5E1; font-size:12px; } .vp-hero .big b { display:block; font-size:24px; letter-spacing:-.4px; }
.vp-loading { text-align:center; padding:70px 20px; color:var(--mut); }
@media (max-width:700px) { .vp-top { padding:0 14px; } .vp-brand small, .vp-who small { display:none; } .vp-main { padding:14px 12px 24px; } .vp-hero .big { text-align:left; } }
`;

const words = q => q.toLowerCase().split(/\s+/).filter(Boolean);
const hit = (w, text) => !w.length || w.every(x => text.toLowerCase().includes(x));
export const Kpis = ({ list, go }) => (
  <div className="vp-kpis">{list.filter(Boolean).map(([l, v, k, sub, to]) => (
    <div key={l} className={`vp-k ${k || ''}${to && go ? ' go' : ''}`} onClick={to && go ? () => go(to) : undefined} role={to && go ? 'button' : undefined} tabIndex={to && go ? 0 : undefined}
      onKeyDown={to && go ? e => { if (e.key === 'Enter') go(to); } : undefined}><small>{l}</small><b>{v}</b>{sub && <em>{sub}</em>}</div>))}
  </div>
);
const Head = ({ title, sub, children }) => <div className="vp-h"><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>{children}</div>;
const Seg = ({ value, set, opts }) => <div className="vp-seg" role="group">{opts.map(([k, l]) => <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => set(k)}>{l}</button>)}</div>;

/* delivery and payment state of one PO (statement row) */
export const delivery = p => {
  if (!p) return ['mut', '—'];
  if (p.cancelled) return ['mut', 'Cancelled'];
  const ord = p.items.reduce((s, i) => s + i.qty, 0), rec = p.items.reduce((s, i) => s + Math.min(i.qty, i.received), 0);
  if (ord > 0 && rec >= ord) return ['ok', 'Delivered'];
  const late = p.deliveryDate && p.deliveryDate < today();
  return rec > 0 ? [late ? 'bad' : 'warn', late ? 'Part · overdue' : 'Part delivered'] : [late ? 'bad' : 'warn', late ? 'Overdue' : 'To deliver'];
};
export const payState = p => (!p || p.cancelled ? ['mut', '—'] : p.dues <= 0.5 ? ['ok', 'Paid'] : p.paid > 0.005 ? ['warn', 'Part paid'] : ['bad', 'Unpaid']);
const progress = p => { const ord = p.items.reduce((s, i) => s + i.qty, 0), rec = p.items.reduce((s, i) => s + Math.min(i.qty, i.received), 0); return ord ? Math.round((rec / ord) * 100) : 0; };

/* ════════ Dashboard ════════ */
export function DashboardTab({ vendor, st, go }) {
  const T = st.totals || {};
  const live = (st.pos || []).filter(p => !p.cancelled);
  const toDeliver = live.filter(p => p.items.some(i => i.pending > 0)).sort((a, b) => String(a.deliveryDate || '9').localeCompare(String(b.deliveryDate || '9'))).slice(0, 6);
  const late = live.filter(p => p.items.some(i => i.pending > 0) && p.deliveryDate && p.deliveryDate < today()).length;
  return (
    <>
      <div className="vp-hero">
        <div><h2>Welcome, {vendor?.name}</h2><p>Vendor ID {vendor?.vendorId} · {fdate(today())}</p></div>
        <div className="big"><small>Amount due to you</small><b>{money(T.dues)}</b></div>
      </div>
      <Kpis go={go} list={[
        ['Purchase orders', qty(T.pos), 'pri', `${toDeliver.length ? live.filter(p => p.items.some(i => i.pending > 0)).length : 0} with material to deliver`, 'pos'],
        ['Qty to deliver', qty(T.pendingQty), T.pendingQty ? 'warn' : '', late ? `${late} PO${late > 1 ? 's' : ''} overdue` : 'ordered, not yet received', 'pos'],
        ['PO value', money(T.value), '', 'POs not cancelled', 'dues'],
        ['Received from us', money(T.paid), 'ok', T.inProcess ? `+ ${money(T.inProcess)} in process` : 'approved payments', 'payments'],
        ['Outstanding', money(T.dues), T.dues > 0.5 ? 'bad' : 'ok', 'PO value − paid', 'dues'],
        ['Material rejected', qty(T.rejectedQty), T.rejectedQty ? 'bad' : '', 'qty sent back to you', 'rejected'],
      ]} />
      <div className="vp-grid2">
        <div className="vp-card">
          <h3>Material to deliver<button type="button" onClick={() => go('pos')}>All POs →</button></h3>
          <table className="vp-t"><thead><tr><th>PO</th><th>Delivery by</th><th className="r">Pending qty</th><th>Status</th></tr></thead>
            <tbody>{!toDeliver.length ? <tr><td colSpan={4} className="vp-empty">Nothing pending — all material is delivered.</td></tr>
              : toDeliver.map(p => { const [k, l] = delivery(p); return (
                <tr key={p.orderId}><td><span className="no">{p.poNo}</span><span className="s">{p.items.map(i => i.name).join(', ')}</span></td>
                  <td>{fdate(p.deliveryDate)}</td><td className="r"><b>{qty(p.items.reduce((s, i) => s + i.pending, 0))}</b></td><td><span className={`vp-pill ${k}`}>{l}</span></td></tr>); })}
            </tbody></table>
        </div>
        <div className="vp-card">
          <h3>Latest payments<button type="button" onClick={() => go('payments')}>All payments →</button></h3>
          <table className="vp-t"><thead><tr><th>Date</th><th>For PO</th><th className="r">Amount</th><th>Status</th></tr></thead>
            <tbody>{!(st.payments || []).length ? <tr><td colSpan={4} className="vp-empty">No payment yet.</td></tr>
              : st.payments.slice(0, 6).map(p => (
                <tr key={p.id}><td>{fdate(p.date)}<span className="s">{p.mode || ''}{p.ref ? ` · ${p.ref}` : ''}</span></td><td>{p.allocs.map(a => a.poNo).join(', ') || '—'}</td>
                  <td className="r"><b>{money(p.amount)}</b></td><td><span className={`vp-pill ${p.status === 'paid' ? 'ok' : 'pri'}`}>{p.status === 'paid' ? 'Paid' : 'In process'}</span></td></tr>))}
            </tbody></table>
        </div>
      </div>
    </>
  );
}

/* ════════ Purchase Orders ════════ */
export function PosTab({ pos, st, token, renderBill }) {
  const [q, setQ] = useState('');
  const [f, setF] = useState('open');
  const [open, setOpen] = useState(null);
  const [billFor, setBillFor] = useState(null);
  const [extraBills, setExtraBills] = useState({});
  const stOf = useMemo(() => Object.fromEntries((st.pos || []).map(p => [String(p.orderId), p])), [st]);
  const rows = useMemo(() => {
    const w = words(q);
    return (pos || []).map(po => ({ po, s: stOf[String(po.orderId)] })).filter(({ po, s }) => {
      const pend = s ? s.items.some(i => i.pending > 0) : true;
      const keep = f === 'all' || (f === 'open' ? !s?.cancelled && pend : f === 'done' ? !s?.cancelled && !pend : s?.cancelled);
      return keep && hit(w, `${po.poNumber} ${po.siteName} ${po.items.map(i => `${i.itemName} ${i.description}`).join(' ')}`);
    }).sort((a, b) => String(b.po.date || '').localeCompare(String(a.po.date || '')));
  }, [pos, stOf, q, f]);
  const count = k => (pos || []).filter(po => { const s = stOf[String(po.orderId)]; const pend = s ? s.items.some(i => i.pending > 0) : true; return k === 'open' ? !s?.cancelled && pend : k === 'done' ? !s?.cancelled && !pend : s?.cancelled; }).length;
  const dl = (po, type, fn) => `/api/vendor-portal/purchase-orders/${po.orderId}/${type}/${encodeURIComponent(fn)}?token=${token}`;
  return (
    <>
      <Head title="Purchase orders" sub="Click a PO to see its items, delivery, files and your bills." />
      <div className="vp-bar">
        <input className="vp-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search PO no., item, site…" aria-label="Search POs" />
        <Seg value={f} set={setF} opts={[['open', `To deliver (${count('open')})`], ['done', `Delivered (${count('done')})`], ['cx', `Cancelled (${count('cx')})`], ['all', 'All']]} />
      </div>
      <div className="vp-box">
        <table className="vp-t">
          <thead><tr><th>PO No. / Date</th><th>Delivery by</th><th>Items</th><th>Delivery</th><th className="r">PO value</th><th className="r">Paid</th><th className="r">Dues</th><th>Payment</th></tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={8} className="vp-empty">{q ? `No PO matches “${q}”.` : 'No purchase order here.'}</td></tr>
              : rows.map(({ po, s }) => {
                const id = String(po.orderId), isOpen = open === id, [dk, dlb] = delivery(s), [pk, plb] = payState(s), pct = s ? progress(s) : 0;
                const bills = [...(po.vendorBills || []), ...(extraBills[id] || [])];
                return (
                  <React.Fragment key={id}>
                    <tr className={`row${isOpen ? ' open' : ''}${s?.cancelled ? ' cx' : ''}`} onClick={() => setOpen(isOpen ? null : id)} aria-expanded={isOpen}>
                      <td><span className="chev">›</span> <span className="no">{po.poNumber}</span><span className="s" style={{ marginLeft: 18 }}>{fdate(po.date)}</span></td>
                      <td>{fdate(po.deliveryDate)}</td>
                      <td>{po.items.length === 1 ? po.items[0].itemName : `${po.items.length} items`}<span className="s">{po.items.length > 1 ? po.items.map(i => i.itemName).slice(0, 2).join(', ') + (po.items.length > 2 ? '…' : '') : `${qty(po.items[0]?.qty)} ${po.items[0]?.unit || ''}`}</span></td>
                      <td><span className={`vp-pill ${dk}`}>{dlb}</span>{s && !s.cancelled && <div className="vp-bar2" title={`${pct}% received`}><i style={{ width: `${pct}%` }} /></div>}</td>
                      <td className="r"><b>{money(po.totalAmount)}</b></td>
                      <td className="r" style={{ color: 'var(--ok)' }}>{money(s?.paid)}</td>
                      <td className="r"><b style={{ color: s && s.dues > 0.5 ? 'var(--bad)' : 'var(--ok)' }}>{money(s?.dues)}</b></td>
                      <td><span className={`vp-pill ${pk}`}>{plb}</span></td>
                    </tr>
                    {isOpen && (
                      <tr><td colSpan={8} className="det">
                        <table className="vp-sub">
                          <thead><tr><th>#</th><th>Item</th><th>HSN</th><th className="r">Ordered</th><th className="r">Received</th><th className="r">Pending</th><th className="r">Rejected</th><th className="r">Rate</th><th className="r">GST</th><th className="r">Amount</th></tr></thead>
                          <tbody>{po.items.map((it, i) => { const si = s?.items[i]; const amt = (it.qty || 0) * (it.rate || 0) * (1 + (it.gstPercent || 0) / 100); return (
                            <tr key={i}><td>{i + 1}</td><td><b>{it.itemName}</b>{it.description && it.description !== it.itemName && <span className="s" style={{ display: 'block' }}>{it.description}</span>}</td><td>{it.hsnCode || '—'}</td>
                              <td className="r">{qty(it.qty)} {it.unit}</td><td className="r" style={{ color: 'var(--ok)' }}>{si ? qty(si.received) : '—'}</td>
                              <td className="r"><b style={{ color: si && si.pending > 0 ? 'var(--warn)' : 'var(--ok)' }}>{si ? qty(si.pending) : '—'}</b></td>
                              <td className="r" style={{ color: si && si.returned ? 'var(--bad)' : undefined }}>{si && si.returned ? qty(si.returned) : '—'}</td>
                              <td className="r">{money(it.rate)}</td><td className="r">{it.gstPercent || 0}%</td><td className="r"><b>{money(amt)}</b></td></tr>); })}
                          </tbody>
                        </table>
                        <div className="vp-dh">
                          {po.paymentTerms && <span>Payment terms: <b style={{ color: 'var(--ink)' }}>{po.paymentTerms}</b></span>}
                          {po.siteName && <span>· Deliver to: <b style={{ color: 'var(--ink)', fontWeight: 600 }}>{[po.siteName, po.siteCity].filter(Boolean).join(', ')}</b></span>}
                          {s && <span>· Billed by us: <b style={{ color: 'var(--ink)' }}>{money(s.billed)}</b>{s.inProcess ? <> · In process: <b style={{ color: 'var(--pri)' }}>{money(s.inProcess)}</b></> : null}</span>}
                          <span style={{ marginLeft: 'auto' }} />
                          {!s?.cancelled && <button type="button" className="vp-btn pri" onClick={e => { e.stopPropagation(); setBillFor(po); }}>+ Create bill</button>}
                        </div>
                        {po.attachments.length > 0 && <><div className="vp-dh">PO files</div><div className="vp-files" style={{ marginTop: 6 }}>{po.attachments.map((a, i) => <a key={i} href={dl(po, 'attachment', a.fileName)} target="_blank" rel="noreferrer" title={a.name || a.fileName}>📎 {a.name || a.fileName}</a>)}</div></>}
                        {bills.length > 0 && <><div className="vp-dh">Bills you submitted ({bills.length})</div>
                          <table className="vp-sub"><thead><tr><th>Invoice No.</th><th>Invoice date</th><th>Submitted</th><th className="r">Net</th><th className="r">GST</th><th className="r">Total</th><th>Status</th><th>File</th></tr></thead>
                            <tbody>{bills.map((b, i) => (
                              <tr key={i}><td><b>{b.invoiceNo}</b>{b.description && <span className="s" style={{ display: 'block' }}>{b.description}</span>}</td><td>{fdate(b.invoiceDate)}</td><td>{fdate(b.submittedAt)}</td>
                                <td className="r">{money(b.netAmount)}</td><td className="r">{money(b.gstAmount)}</td><td className="r"><b>{money(b.totalAmount)}</b></td>
                                <td><span className={`vp-pill ${b.status === 'approved' ? 'ok' : b.status === 'rejected' ? 'bad' : 'pri'}`}>{b.status === 'approved' ? 'Accepted' : b.status === 'rejected' ? 'Rejected' : 'Submitted'}</span></td>
                                <td>{b.fileName ? <a href={dl(po, 'bills', b.fileName)} target="_blank" rel="noreferrer">Open</a> : '—'}</td></tr>))}
                            </tbody></table></>}
                      </td></tr>)}
                  </React.Fragment>
                );
              })}
          </tbody>
        </table>
      </div>
      {billFor && renderBill(billFor, () => setBillFor(null), bill => { setExtraBills(m => ({ ...m, [String(billFor.orderId)]: [...(m[String(billFor.orderId)] || []), bill] })); setBillFor(null); })}
    </>
  );
}

/* ════════ Dues: one line per PO, click for its items ════════ */
export function DuesTab({ st }) {
  const [q, setQ] = useState('');
  const [f, setF] = useState('due');
  const [open, setOpen] = useState(null);
  const rows = useMemo(() => {
    const w = words(q);
    return (st.pos || []).filter(p => (f === 'all' || (f === 'due' ? !p.cancelled && p.dues > 0.5 : !p.cancelled && p.dues <= 0.5)) && hit(w, `${p.poNo} ${p.items.map(i => i.name).join(' ')}`));
  }, [st, q, f]);
  const t = k => rows.filter(p => !p.cancelled).reduce((s, p) => s + p[k], 0);
  const T = st.totals || {};
  return (
    <>
      <Head title="Dues" sub="Dues = PO value − paid. Payments awaiting our approval show as “in process”." />
      <Kpis list={[['PO value', money(T.value)], ['Billed by us', money(T.billed)], ['Paid', money(T.paid), 'ok'], ['In process', money(T.inProcess), 'pri'], ['Dues', money(T.dues), T.dues > 0.5 ? 'bad' : 'ok']]} />
      <div className="vp-bar">
        <input className="vp-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search PO no. or item…" aria-label="Search" />
        <Seg value={f} set={setF} opts={[['due', 'With dues'], ['paid', 'Fully paid'], ['all', 'All']]} />
      </div>
      <div className="vp-box">
        <table className="vp-t">
          <thead><tr><th>PO No. / Date</th><th>Items</th><th>Delivery</th><th className="r">PO value</th><th className="r">Billed</th><th className="r">Paid</th><th className="r">In process</th><th className="r">Dues</th><th>Payment</th></tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={9} className="vp-empty">{q ? `No PO matches “${q}”.` : f === 'due' ? 'No dues — every PO is paid.' : 'Nothing here.'}</td></tr>
              : rows.map(p => { const [dk, dlb] = delivery(p), [pk, plb] = payState(p), isOpen = open === p.orderId; return (
                <React.Fragment key={p.orderId}>
                  <tr className={`row${isOpen ? ' open' : ''}${p.cancelled ? ' cx' : ''}`} onClick={() => setOpen(isOpen ? null : p.orderId)} aria-expanded={isOpen}>
                    <td><span className="chev">›</span> <span className="no">{p.poNo}</span><span className="s" style={{ marginLeft: 18 }}>{fdate(p.date)}</span></td>
                    <td>{p.items.length === 1 ? p.items[0].name : `${p.items.length} items`}</td>
                    <td><span className={`vp-pill ${dk}`}>{dlb}</span></td>
                    <td className="r">{money(p.value)}</td><td className="r">{money(p.billed)}</td><td className="r" style={{ color: 'var(--ok)' }}>{money(p.paid)}</td>
                    <td className="r">{p.inProcess ? money(p.inProcess) : '—'}</td><td className="r"><b style={{ color: p.dues > 0.5 ? 'var(--bad)' : 'var(--ok)' }}>{money(p.dues)}</b></td>
                    <td><span className={`vp-pill ${pk}`}>{plb}</span></td>
                  </tr>
                  {isOpen && <tr><td colSpan={9} className="det">
                    <table className="vp-sub"><thead><tr><th>Item</th><th className="r">Ordered</th><th className="r">Received</th><th className="r">Pending</th><th className="r">Rejected</th><th className="r">Rate</th></tr></thead>
                      <tbody>{p.items.map((it, i) => <tr key={i}><td><b>{it.name}</b></td><td className="r">{qty(it.qty)} {it.unit}</td><td className="r" style={{ color: 'var(--ok)' }}>{qty(it.received)}</td>
                        <td className="r"><b style={{ color: it.pending > 0 ? 'var(--warn)' : 'var(--ok)' }}>{qty(it.pending)}</b></td><td className="r">{it.returned ? qty(it.returned) : '—'}</td><td className="r">{money(it.rate)}</td></tr>)}</tbody></table>
                  </td></tr>}
                </React.Fragment>); })}
          </tbody>
          {rows.length > 0 && <tfoot><tr><td colSpan={3}>Total · {rows.filter(p => !p.cancelled).length} POs</td><td className="r">{money(t('value'))}</td><td className="r">{money(t('billed'))}</td><td className="r">{money(t('paid'))}</td><td className="r">{money(t('inProcess'))}</td><td className="r">{money(t('dues'))}</td><td /></tr></tfoot>}
        </table>
      </div>
    </>
  );
}

/* ════════ Material Received (our GRNs) ════════ */
export function GrnTab({ st }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => { const w = words(q); return (st.grns || []).filter(g => hit(w, `${g.grnNo} ${g.poNo} ${g.vendorDcNo} ${g.vehicleNo} ${g.items.map(i => i.name).join(' ')}`)); }, [st, q]);
  const total = rows.reduce((s, g) => s + g.items.reduce((a, i) => a + i.received, 0), 0);
  return (
    <>
      <Head title="Material received" sub="What we received against your POs (our GRN)." />
      <Kpis list={[['GRNs', qty(rows.length), 'pri'], ['Qty received', qty(total), 'ok'], ['Qty still to deliver', qty(st.totals?.pendingQty), st.totals?.pendingQty ? 'warn' : '']]} />
      <div className="vp-bar"><input className="vp-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search GRN, PO, your DC no., vehicle, item…" aria-label="Search" /></div>
      <div className="vp-box">
        <table className="vp-t">
          <thead><tr><th>GRN No. / Date</th><th>PO No.</th><th>Your DC No.</th><th>Vehicle</th><th>Delivered to</th><th>Item</th><th className="r">Qty received</th></tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={7} className="vp-empty">{q ? `No GRN matches “${q}”.` : 'No material received yet.'}</td></tr>
              : rows.map((g, gi) => g.items.map((it, i) => (
                <tr key={`${gi}-${i}`}>
                  {i === 0 && <><td rowSpan={g.items.length}><span className="no">{g.grnNo}</span><span className="s">{fdate(g.date)}</span></td>
                    <td rowSpan={g.items.length}>{g.poNo || '—'}</td><td rowSpan={g.items.length}>{g.vendorDcNo || '—'}</td>
                    <td rowSpan={g.items.length}>{g.vehicleNo || '—'}</td><td rowSpan={g.items.length}>{g.deliveredTo}</td></>}
                  <td>{it.name}</td><td className="r"><b>{qty(it.received)}</b> {it.unit}</td>
                </tr>)))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ════════ Bills (our purchase bills of your invoices) ════════ */
export function BillsTab({ st }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => { const w = words(q); return (st.bills || []).filter(b => hit(w, `${b.billNo} ${b.invoiceNo} ${b.poNos.join(' ')}`)); }, [st, q]);
  const t = k => rows.reduce((s, b) => s + b[k], 0);
  return (
    <>
      <Head title="Bills" sub="Your invoices as booked in our books." />
      <Kpis list={[['Bills', qty(rows.length), 'pri'], ['Taxable', money(t('taxable'))], ['GST', money(t('gst'))], ['Total billed', money(t('total')), 'ok']]} />
      <div className="vp-bar"><input className="vp-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search your invoice no., our bill no., PO…" aria-label="Search" /></div>
      <div className="vp-box">
        <table className="vp-t">
          <thead><tr><th>Your invoice No.</th><th>Invoice date</th><th>Our bill No.</th><th>PO No.</th><th className="r">Taxable</th><th className="r">GST</th><th className="r">Total</th></tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={7} className="vp-empty">{q ? `No bill matches “${q}”.` : 'No bill booked yet.'}</td></tr>
              : rows.map((b, i) => (
                <tr key={i}><td><span className="no">{b.invoiceNo || '—'}</span></td><td>{fdate(b.date)}</td><td>{b.billNo}</td><td>{b.poNos.join(', ') || '—'}</td>
                  <td className="r">{money(b.taxable)}</td><td className="r">{money(b.gst)}</td><td className="r"><b>{money(b.total)}</b></td></tr>))}
          </tbody>
          {rows.length > 0 && <tfoot><tr><td colSpan={4}>Total · {rows.length} bills</td><td className="r">{money(t('taxable'))}</td><td className="r">{money(t('gst'))}</td><td className="r">{money(t('total'))}</td></tr></tfoot>}
        </table>
      </div>
    </>
  );
}

/* ════════ Payments ════════ */
export function PaymentsTab({ st }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => { const w = words(q); return (st.payments || []).filter(p => hit(w, `${p.ref} ${p.mode} ${p.allocs.map(a => a.poNo).join(' ')}`)); }, [st, q]);
  const t = s2 => rows.filter(p => (s2 ? p.status === s2 : true)).reduce((s, p) => s + p.amount, 0);
  return (
    <>
      <Head title="Payments" sub="Money we paid you, and the PO each amount was for." />
      <Kpis list={[['Paid', money(t('paid')), 'ok'], ['In process', money(t('in-process')), 'pri', 'awaiting our approval'], ['Outstanding', money(st.totals?.dues), st.totals?.dues > 0.5 ? 'bad' : 'ok']]} />
      <div className="vp-bar"><input className="vp-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search UTR / reference, mode, PO…" aria-label="Search" /></div>
      <div className="vp-box">
        <table className="vp-t">
          <thead><tr><th>Date</th><th>Mode</th><th>UTR / Reference</th><th>For PO</th><th className="r">Amount</th><th>Status</th></tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={6} className="vp-empty">{q ? `No payment matches “${q}”.` : 'No payment yet.'}</td></tr>
              : rows.map(p => (
                <tr key={p.id}><td><b>{fdate(p.date)}</b></td><td>{p.mode || '—'}</td><td>{p.ref || '—'}</td>
                  <td>{p.allocs.length ? p.allocs.map((a, i) => <div key={i}>{a.poNo}{p.allocs.length > 1 && <span className="s" style={{ display: 'inline', marginLeft: 6 }}>{money(a.amount)}</span>}</div>) : '—'}</td>
                  <td className="r"><b>{money(p.amount)}</b></td>
                  <td><span className={`vp-pill ${p.status === 'paid' ? 'ok' : 'pri'}`}>{p.status === 'paid' ? 'Paid' : 'In process'}</span></td></tr>))}
          </tbody>
          {rows.length > 0 && <tfoot><tr><td colSpan={4}>Total · {rows.length} payments</td><td className="r">{money(t())}</td><td /></tr></tfoot>}
        </table>
      </div>
    </>
  );
}

/* ════════ Material Rejected (sent back to you) ════════ */
export function RejectedTab({ st }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => { const w = words(q); return (st.returns || []).filter(r => hit(w, `${r.returnNo} ${r.poNo} ${r.reason} ${r.reasonText} ${r.items.map(i => i.name).join(' ')}`)); }, [st, q]);
  return (
    <>
      <Head title="Material rejected" sub="Material we did not accept and sent back to you, with the reason." />
      <Kpis list={[['Returns', qty(rows.length), 'pri'], ['Qty sent back', qty(st.totals?.rejectedQty), st.totals?.rejectedQty ? 'bad' : '']]} />
      <div className="vp-bar"><input className="vp-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search return no., PO, item, reason…" aria-label="Search" /></div>
      <div className="vp-box">
        <table className="vp-t">
          <thead><tr><th>Return No. / Date</th><th>PO No.</th><th>Reason</th><th>Item</th><th className="r">Qty sent back</th><th>Remarks</th><th>Vehicle / E-way bill</th></tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={7} className="vp-empty">{q ? `No return matches “${q}”.` : 'No material has been rejected.'}</td></tr>
              : rows.map((r, ri) => r.items.map((it, i) => (
                <tr key={`${ri}-${i}`}>
                  {i === 0 && <><td rowSpan={r.items.length}><span className="no">{r.returnNo}</span><span className="s">{fdate(r.date)}</span></td>
                    <td rowSpan={r.items.length}>{r.poNo || '—'}</td>
                    <td rowSpan={r.items.length}><span className="vp-pill bad">{r.reason || 'Rejected'}</span>{(r.reasonText || r.remarks) && <span className="s">{[r.reasonText, r.remarks].filter(Boolean).join(' · ')}</span>}</td></>}
                  <td>{it.name}</td><td className="r"><b>{qty(it.qty)}</b> {it.unit}</td><td>{it.remarks || '—'}</td>
                  {i === 0 && <td rowSpan={r.items.length}>{r.vehicleNo || '—'}{r.ewayBillNo && <span className="s">EWB {r.ewayBillNo}</span>}</td>}
                </tr>)))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ════════ Profile ════════ */
export function ProfileTab({ vendor }) {
  return (
    <>
      <Head title="Profile" />
      <div className="vp-card" style={{ maxWidth: 560 }}>
        <table className="vp-t"><tbody>
          {[['Vendor name', vendor?.name], ['Vendor ID', vendor?.vendorId], ['Login email', vendor?.email], ['Portal access', 'Active']].map(([l, v]) => (
            <tr key={l}><td style={{ width: 180, color: 'var(--mut)', fontWeight: 600 }}>{l}</td><td><b>{v || '—'}</b></td></tr>))}
        </tbody></table>
      </div>
    </>
  );
}
