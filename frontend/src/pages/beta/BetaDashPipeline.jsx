/* Dashboard — order pipeline, sales and purchase side by side:
 *   Sales:    Order book → Dispatched (DC qty only) → Billed → Received → Dues on bills → Dues on the order
 *   Purchase: PO book → Material received (GRN) → Billed → Paid → Dues on bills → Dues on the PO
 * For the orders / POs dated in the chosen period. Same rules as the Dues pages:
 *   receipts / payments = approved + awaiting approval · sales dues = order value − credit notes − received
 *   · purchase dues = PO value − paid · only a DC counts as sent (a bill never does).
 * Also: month-by-month chart of the year, and the upcoming dispatches / material receipts by their due date.
 * Reads existing APIs only, nothing is written. */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { Svg } from '../../components/ui/Icon';
import { dispatchOf } from './BetaDispatch';
import { loadGrns, poStatusOf, poLines, ownerIdx, billItemsFor, billCounts, SKIP_PO, grnQtyOf } from './BetaPurchaseLib';
import { paidForPo, countsPaid } from './BetaPayment';
import { cnCounts, cnOrderOf } from './BetaDuesPrint';

const MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
/* categorical slots 1–4 (validated: CVD + normal-vision pass; values are also given in the legend and tooltip) */
const S1 = '#2a78d6', S2 = '#eb6834', S3 = '#1baf7a', S4 = '#eda100';
const DUE = '#B42318';
const SKIP_SO = ['cancelled', 'draft', 'rejected'];

const n = v => parseFloat(v) || 0;
const inr = v => '₹' + Math.round(v).toLocaleString('en-IN');
const short = v => {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)} L`;
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(1)} K`;
  return `${s}₹${Math.round(a)}`;
};
const fyOf = d => { const t = new Date(d); if (isNaN(t)) return null; return t.getMonth() >= 3 ? t.getFullYear() : t.getFullYear() - 1; };
const monthIdx = d => (new Date(d).getMonth() + 9) % 12;
const day = d => String(d || '').slice(0, 10);
const inR = (d, [a, b]) => { const s = day(d); return s >= a && s <= b; };
const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const daysTo = d => { const t = new Date(day(d)); if (!d || isNaN(t)) return null; return Math.round((t - new Date(todayIso())) / 864e5); };
const fmtDay = d => { const t = new Date(d); return !d || isNaN(t) ? 'No date' : t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }); };
const niceMax = v => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
const BUCKETS = [['Overdue', x => x != null && x < 0], ['This week', x => x != null && x >= 0 && x <= 7], ['8–30 days', x => x != null && x > 7 && x <= 30], ['Later', x => x != null && x > 30], ['No date', x => x == null]];

/* ── pipeline: the six figures as tiles + one bar each against the order value ── */
function Pipeline({ title, sub, steps, to }) {
  const max = Math.max(1, ...steps.map(s => Math.abs(s.v)));
  return (
    <section className="db-card dp-pipe">
      <div className="db-ch"><div><h2>{title}</h2><small>{sub}</small></div>{to && <Link className="db-lnk" to={to}>Open</Link>}</div>
      <div className="dp-tiles">
        {steps.map(s => (
          <Link key={s.t} to={s.to} className={`dp-tile${s.due ? ' due' : ''}`} title={`${s.t}: ${inr(s.v)}${s.h ? ` — ${s.h}` : ''}`}>
            <span className="t">{s.due && <Svg name="alert" size={11} />}{s.t}</span>
            <b>{short(s.v)}</b>
            {s.note && <small>{s.note}</small>}
          </Link>
        ))}
      </div>
      <div className="dp-bars" role="img" aria-label={`${title}: ${steps.map(s => `${s.t} ${inr(s.v)}`).join(', ')}`}>
        {steps.map(s => (
          <div key={s.t} className="dp-br" title={`${s.t}: ${inr(s.v)}`}>
            <span className="l">{s.t}</span>
            <span className="bar"><i style={{ width: `${Math.max(0, (Math.abs(s.v) / max) * 100)}%`, background: s.due ? DUE : s.c }} /></span>
            <span className="v">{s.pct != null ? `${s.pct}%` : ''}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ── month by month: grouped bars, one per series, hover tooltip ── */
function MonthBars({ series, fy, cut, label }) {
  const [hov, setHov] = useState(null);
  const W = 760, H = 220, L = 46, R = 10, T = 10, B = 24;
  const max = niceMax(Math.max(1, ...series.flatMap(s => s.vals)));
  const cw = (W - L - R) / 12, gap = 2, bw = Math.max(3, Math.min(9, (cw - 10 - gap * (series.length - 1)) / series.length));
  const y = v => T + (H - T - B) * (1 - v / max);
  const bar = (x, v, c, k) => { const h = H - B - y(v); if (h < 0.5) return null; const r = Math.min(3, h, bw / 2);
    return <path key={k} d={`M${x},${H - B} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z`} fill={c} />; };
  const tick = v => short(v).replace('₹', '');
  return (
    <div className="db-chart" onMouseLeave={() => setHov(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {[0, 0.25, 0.5, 0.75, 1].map(f => <g key={f}><line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke={f ? '#EEF2F4' : '#D9E2E5'} /><text x={L - 8} y={y(max * f) + 3.5} textAnchor="end" className="ax">{tick(max * f)}</text></g>)}
        {MONTHS.map((m, i) => { const gw = series.length * bw + (series.length - 1) * gap, x0 = L + i * cw + (cw - gw) / 2; return (
          <g key={m}>
            {hov === i && <rect x={L + i * cw + 2} y={T} width={cw - 4} height={H - T - B} rx="5" fill="#F2F7F8" />}
            {series.map((s, k) => bar(x0 + k * (bw + gap), s.vals[i], s.c, k))}
            <text x={L + i * cw + cw / 2} y={H - 7} textAnchor="middle" className={`ax${i > cut ? ' fut' : ''}`}>{m}</text>
            <rect x={L + i * cw} y={T} width={cw} height={H - T} fill="transparent" onMouseEnter={() => setHov(i)} />
          </g>); })}
      </svg>
      {hov != null && (
        <div className="db-tip" style={{ left: `${Math.min(85, Math.max(15, ((L + hov * cw + cw / 2) / W) * 100))}%` }}>
          <b>{MONTHS[hov]} {hov >= 9 ? fy + 1 : fy}</b>
          {series.map(s => <span key={s.l}><i style={{ background: s.c }} />{s.l}<em>{inr(s.vals[hov])}</em></span>)}
        </div>)}
    </div>
  );
}
const Legend = ({ series }) => (
  <div className="db-leg">{series.map(s => <span key={s.l}><i style={{ background: s.c, height: 8, width: 8 }} />{s.l} <b>{short(s.vals.reduce((t, v) => t + v, 0))}</b></span>)}</div>
);

/* ── upcoming dispatches / receipts: value by due-date bucket + the nearest ones ── */
function Upcoming({ title, sub, rows, to, who, empty }) {
  const b = BUCKETS.map(([l, f]) => { const r = rows.filter(x => f(x.days)); return { l, v: r.reduce((t, x) => t + x.value, 0), c: r.length }; });
  const max = Math.max(1, ...b.map(x => x.v));
  const list = [...rows].sort((p, q) => (p.days == null) - (q.days == null) || (p.days ?? 0) - (q.days ?? 0)).slice(0, 8);
  return (
    <section className="db-card">
      <div className="db-ch"><div><h2>{title}</h2><small>{sub} · {rows.length} pending · {short(rows.reduce((t, x) => t + x.value, 0))}</small></div><Link className="db-lnk" to={to}>Open</Link></div>
      <div className="db-pad">
        <div className="dp-bk" role="img" aria-label={`${title} by due date: ${b.map(x => `${x.l} ${inr(x.v)}`).join(', ')}`}>
          {b.map(x => (
            <div key={x.l} className={`dp-bki${x.l === 'Overdue' && x.c ? ' od' : ''}`} title={`${x.l}: ${x.c} · ${inr(x.v)}`}>
              <span className="bar"><i style={{ height: `${(x.v / max) * 100}%`, background: x.l === 'Overdue' ? DUE : S1 }} /></span>
              <b>{short(x.v)}</b><small>{x.l}<br />{x.c} {x.c === 1 ? 'order' : 'orders'}</small>
            </div>))}
        </div>
      </div>
      <div className="db-list">
        {!list.length ? <div className="db-empty ok"><Svg name="okCircle" size={16} />{empty}</div> : list.map(r => (
          <Link key={r.id} to={to} className="db-row dp-up">
            <span className={`db-days${r.days != null && r.days < 0 ? ' hi' : r.days == null ? ' nd' : ' ok'}`}>{r.days == null ? '—' : r.days < 0 ? `${-r.days}d late` : r.days === 0 ? 'Today' : `${r.days}d`}</span>
            <div className="tx"><b title={r.party}>{r.no} · {r.party || '—'}</b><small title={r.items}>{fmtDay(r.date)} · {r.items}</small></div>
            <span className="amt">{short(r.value)}<small>{who}</small></span>
          </Link>))}
      </div>
    </section>
  );
}

export default function OrderPipeline({ companyId, fy, P, cut, reload }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    if (!companyId) return;
    setD(null);
    const get = (url, params) => axios.get(url, { params: { companyId, ...params } }).then(r => (Array.isArray(r.data) ? r.data : [])).catch(() => []);
    Promise.all([get('/api/sales-orders'), get('/api/delivery-challans'), get('/api/bills', { type: 'sales' }), get('/api/accounts/credit-notes'), get('/api/accounts/payments'),
      get('/api/purchase-orders'), get('/api/bills', { type: 'purchase' }), loadGrns(companyId)])
      .then(([so, dcs, sb, cns, pay, pos, pb, grns]) => setD({ so, dcs, sb, cns, pay, pos, pb, grns }));
  }, [companyId, reload]);

  const m = useMemo(() => {
    if (!d) return null;
    /* ── sales ── */
    const orders = d.so.filter(o => o && !SKIP_SO.includes(o.status));
    const dcs = d.dcs.filter(x => x && x.status !== 'deleted' && x.status !== 'cancelled');
    const sbills = d.sb.filter(b => b && b.type !== 'purchase' && billCounts(b));
    const billOrder = {}; sbills.forEach(b => { if (b.billId != null) billOrder[String(b.billId)] = String(b.orderId || ''); });
    const cns = d.cns.filter(cnCounts);
    const recs = d.pay.filter(p => p.type === 'receipt' && (p.status === 'confirmed' || p.status === 'pending'));
    const by = (arr, k) => { const o = {}; arr.forEach(x => { const id = k(x); if (id) (o[id] = o[id] || []).push(x); }); return o; };
    const dcBy = by(dcs, x => String(x.linkedSalesOrderId || x.orderId || '')), billBy = by(sbills, b => String(b.orderId || ''));
    const cnBy = by(cns, cn => cnOrderOf(cn, billOrder)), recBy = by(recs, p => String(p.orderId || ''));
    const s = { book: 0, sent: 0, billed: 0, credit: 0, received: 0, count: 0 };
    const upSales = [];
    orders.forEach(o => {
      const id = String(o.orderId);
      const dp = dispatchOf(o, dcBy[id] || [], billBy[id] || [], null, [], cnBy[id] || []);
      const unit = l => n(l.rate) * (1 + n(l.gstPct) / 100);
      const pend = dp.lines.filter(l => l.toSend > 0);
      if (pend.length && !['closed', 'completed'].includes(String(o.status || '').toLowerCase())) {
        const date = o.dueDate || o.deliveryDate || '';
        upSales.push({ id, no: o.orderNo || id, party: o.customerName || o.party, date, days: daysTo(date),
          value: pend.reduce((t, l) => t + l.toSend * unit(l), 0), items: pend.map(l => `${l.name} ${Math.round(l.toSend * 100) / 100} ${l.unit}`).join(', ') });
      }
      if (!inR(o.orderDate || o.createdAt, P.cur)) return;
      s.count += 1;
      s.book += n(o.grandTotal);
      s.sent += dp.lines.reduce((t, l) => t + Math.min(l.sent, l.ordered) * unit(l), 0);
      s.billed += (billBy[id] || []).reduce((t, b) => t + n(b.grandTotal), 0);
      s.credit += (cnBy[id] || []).reduce((t, cn) => t + n(cn.grandTotal), 0);
      s.received += (recBy[id] || []).reduce((t, p) => t + n(p.amount), 0);
    });
    /* ── purchase ── */
    const pos = d.pos.filter(p => p && !SKIP_PO.includes(p.status));
    const pbills = d.pb.filter(b => b && b.type !== 'sales' && billCounts(b));
    const grns = d.grns.filter(g => g.status !== 'deleted');
    const pays = d.pay.filter(countsPaid);
    const pu = { book: 0, recv: 0, billed: 0, paid: 0, count: 0 };
    const upPurch = [];
    const poMap = {};
    pos.forEach(po => {
      poMap[String(po.orderId)] = po;
      const st = poStatusOf(po, pbills, grns);
      const unit = l => (l.qty ? l.taxable / l.qty : l.rate) * (1 + l.gstPct / 100);
      const pend = st.filter(l => l.toReceive > 0);
      if (pend.length && !['closed', 'completed'].includes(String(po.status || '').toLowerCase())) {
        const date = po.deliveryDate || '';
        upPurch.push({ id: String(po.orderId), no: po.poNo || po.poNumber || po.orderId, party: po.vendorName, date, days: daysTo(date),
          value: pend.reduce((t, l) => t + l.toReceive * unit(l), 0), items: pend.map(l => `${l.name} ${Math.round(l.toReceive * 100) / 100} ${l.unit}`).join(', ') });
      }
      if (!inR(po.poDate || po.createdAt, P.cur)) return;
      pu.count += 1;
      pu.book += n(po.grandTotal);
      pu.recv += st.reduce((t, l) => t + Math.min(l.received, l.qty) * unit(l), 0);
      pu.billed += pbills.reduce((t, b) => t + billItemsFor(b, po.orderId).reduce((a, { li }) => a + n(li.total ?? n(li.taxable) + n(li.gstAmt)), 0), 0);
      pu.paid += pays.reduce((t, x) => t + paidForPo(x, po.orderId), 0);
    });

    /* ── month by month (the chosen FY) ── */
    const mon = (arr, dateOf, val) => { const o = Array(12).fill(0); arr.forEach(x => { const dt = dateOf(x); if (dt && fyOf(dt) === fy) o[monthIdx(dt)] += n(val(x)); }); return o; };
    const dcVal = x => (x.items || []).reduce((t, li) => t + n(li.qty) * n(li.rate) * (1 + n(li.gst ?? li.gstPct) / 100), 0);
    const grnVal = g => { const po = poMap[String(g.poId)]; if (!po) return 0; const lines = poLines(po);
      return (g.items || []).reduce((t, li, j) => { const i = ownerIdx(li, j, lines); const l = lines.find(x => x.idx === i); return l ? t + grnQtyOf(li) * (l.qty ? l.taxable / l.qty : l.rate) * (1 + l.gstPct / 100) : t; }, 0); };
    const salesSeries = [
      { l: 'Orders booked', c: S1, vals: mon(orders, o => o.orderDate || o.createdAt, o => o.grandTotal) },
      { l: 'Dispatched', c: S2, vals: mon(dcs, x => x.dcDate, dcVal) },
      { l: 'Billed', c: S3, vals: mon(sbills, b => b.billDate, b => b.grandTotal) },
      { l: 'Received', c: S4, vals: mon(recs, p => p.transactionDate || p.date, p => p.amount) },
    ];
    const purchSeries = [
      { l: 'POs placed', c: S1, vals: mon(pos, p => p.poDate || p.createdAt, p => p.grandTotal) },
      { l: 'Material received', c: S2, vals: mon(grns, g => g.receiptDate, grnVal) },
      { l: 'Billed', c: S3, vals: mon(pbills, b => b.billDate, b => b.grandTotal) },
      { l: 'Paid', c: S4, vals: mon(pays.filter(p => p.entityType === 'vendor' || p.orderType === 'purchase' || (p.poAllocations || []).length), p => p.transactionDate || p.date, p => p.amount) },
    ];
    return { s, pu, upSales, upPurch, salesSeries, purchSeries };
  }, [d, fy, P]);

  const sk = <span className="db-sk" />;
  if (!m) return (
    <div className="db-grid dp-g2"><section className="db-card"><div className="db-pad">{sk}{sk}{sk}</div></section><section className="db-card"><div className="db-pad">{sk}{sk}{sk}</div></section></div>
  );
  const pct = (v, of) => (of ? Math.round((v / of) * 100) : 0);
  const { s, pu } = m;
  const sDueBill = s.billed - s.credit - s.received, sDue = s.book - s.credit - s.received;
  const pDueBill = pu.billed - pu.paid, pDue = pu.book - pu.paid;
  const salesSteps = [
    { t: 'Order book', v: s.book, c: S1, note: `${s.count} orders`, to: '/beta/order', pct: 100 },
    { t: 'Dispatched', v: s.sent, c: S2, note: `${pct(s.sent, s.book)}% of orders · by DC`, to: '/beta/delivery-challan', pct: pct(s.sent, s.book) },
    { t: 'Sales billed', v: s.billed, c: S3, note: `${pct(s.billed, s.book)}% of orders`, to: '/beta/sales', pct: pct(s.billed, s.book) },
    { t: 'Received', v: s.received, c: S4, note: s.credit > 0.5 ? `credit notes ${short(s.credit)}` : `${pct(s.received, s.book)}% of orders`, to: '/beta/account/receipt', pct: pct(s.received, s.book) },
    { t: 'Dues on bills', v: sDueBill, due: sDueBill > 0.5, c: S3, note: 'billed − credit − received', h: 'what the client owes on bills already given', to: '/beta/dues' },
    { t: 'Dues (order)', v: sDue, due: sDue > 0.5, c: S1, note: 'order − credit − received', h: 'same as the Dues page', to: '/beta/dues' },
  ];
  const purchSteps = [
    { t: 'PO book', v: pu.book, c: S1, note: `${pu.count} POs`, to: '/beta/po?tab=list', pct: 100 },
    { t: 'Material received', v: pu.recv, c: S2, note: `${pct(pu.recv, pu.book)}% of POs · by GRN`, to: '/beta/grn', pct: pct(pu.recv, pu.book) },
    { t: 'Purchase billed', v: pu.billed, c: S3, note: `${pct(pu.billed, pu.book)}% of POs`, to: '/beta/purchase-bill', pct: pct(pu.billed, pu.book) },
    { t: 'Paid', v: pu.paid, c: S4, note: `${pct(pu.paid, pu.book)}% of POs`, to: '/beta/account/payment', pct: pct(pu.paid, pu.book) },
    { t: 'Dues on bills', v: pDueBill, due: pDueBill > 0.5, c: S3, note: 'billed − paid', h: 'what we owe on bills already received', to: '/beta/purchase-dues' },
    { t: 'Dues (PO)', v: pDue, due: pDue > 0.5, c: S1, note: 'PO value − paid', h: 'same as the Purchase Dues page', to: '/beta/purchase-dues' },
  ];
  return (
    <>
      <style>{CSS}</style>
      <div className="db-grid dp-g2">
        <Pipeline title="Sales — order to cash" sub={`Orders dated ${P.label}`} steps={salesSteps} to="/beta/dues" />
        <Pipeline title="Purchase — PO to payment" sub={`POs dated ${P.label}`} steps={purchSteps} to="/beta/purchase-dues" />
      </div>
      <div className="db-grid dp-g2">
        <section className="db-card">
          <div className="db-ch"><div><h2>Sales by month</h2><small>Value incl. GST · FY {String(fy).slice(2)}-{String(fy + 1).slice(2)}</small></div><Legend series={m.salesSeries} /></div>
          <MonthBars series={m.salesSeries} fy={fy} cut={cut} label="Sales orders booked, dispatched, billed and received by month" />
        </section>
        <section className="db-card">
          <div className="db-ch"><div><h2>Purchase by month</h2><small>Value incl. GST · FY {String(fy).slice(2)}-{String(fy + 1).slice(2)}</small></div><Legend series={m.purchSeries} /></div>
          <MonthBars series={m.purchSeries} fy={fy} cut={cut} label="Purchase orders placed, material received, billed and paid by month" />
        </section>
      </div>
      <div className="db-grid dp-g2">
        <Upcoming title="Upcoming dispatch" sub="Order qty not yet on a DC · by the order's due date" rows={m.upSales} to="/beta/delivery-challan" who="to send" empty="Everything ordered is dispatched." />
        <Upcoming title="Upcoming material receipt" sub="PO qty not yet received (GRN) · by the PO delivery date" rows={m.upPurch} to="/beta/grn" who="to receive" empty="All PO material is received." />
      </div>
    </>
  );
}

const CSS = `
.dp-g2 { grid-template-columns:repeat(2, minmax(0, 1fr)); }
.dp-tiles { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:1px; margin:8px 16px 0; background:#EEF2F4; border:1px solid #EEF2F4; border-radius:10px; overflow:hidden; }
.dp-tile { display:flex; flex-direction:column; gap:2px; padding:10px 12px; background:#fff; text-decoration:none; color:inherit; min-width:0; }
.dp-tile:hover { background:#F8FBFB; }
.dp-tile .t { display:flex; align-items:center; gap:4px; font-size:11.5px; font-weight:600; color:#5B6B70; }
.dp-tile b { font-size:18px; font-weight:700; letter-spacing:-.4px; font-variant-numeric:tabular-nums; color:#0B1F24; }
.dp-tile small { font-size:11px; color:#8A979B; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dp-tile.due .t, .dp-tile.due b { color:${DUE}; }
.dp-bars { padding:12px 16px 16px; display:flex; flex-direction:column; gap:7px; }
.dp-br { display:grid; grid-template-columns:118px minmax(0,1fr) 40px; align-items:center; gap:10px; font-size:12px; color:#475467; }
.dp-br .l { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dp-br .bar { height:10px; border-radius:99px; background:#EEF2F4; overflow:hidden; }
.dp-br .bar i { display:block; height:100%; border-radius:0 4px 4px 0; min-width:2px; transition:width .5s; }
.dp-br .v { text-align:right; font-weight:600; color:#101828; font-variant-numeric:tabular-nums; }
.dp-bk { display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:8px; align-items:end; }
.dp-bki { display:flex; flex-direction:column; align-items:center; gap:4px; text-align:center; min-width:0; }
.dp-bki .bar { width:28px; height:70px; display:flex; align-items:flex-end; background:#F2F5F6; border-radius:4px; overflow:hidden; }
.dp-bki .bar i { display:block; width:100%; min-height:2px; border-radius:4px 4px 0 0; }
.dp-bki b { font-size:12.5px; font-variant-numeric:tabular-nums; color:#101828; }
.dp-bki small { font-size:10.5px; color:#8A979B; line-height:1.3; }
.dp-bki.od b, .dp-bki.od small { color:${DUE}; }
.dp-up { text-decoration:none; color:inherit; } .dp-up:hover { background:#F5F9FA; }
.dp-up .amt { text-align:right; } .dp-up .amt small { display:block; font-size:10.5px; font-weight:400; color:#8A979B; }
.db-days.ok { background:#E0F2F4; color:#03444f; } .db-days.nd { background:#F2F4F7; color:#667085; }
.db-days { white-space:nowrap; }
@media (max-width:1180px) { .dp-g2 { grid-template-columns:minmax(0, 1fr); } }
@media (max-width:640px) { .dp-tiles { grid-template-columns:repeat(2, minmax(0, 1fr)); } .dp-br { grid-template-columns:92px minmax(0,1fr) 34px; } }
`;
