/* Beta — Journal (Account → Journal), /api/accounts/journals — the same records as the classic Journal page.
 * Form: date, type (Office / Manufacturing / Order — an order journal is linked to a SO or PO), ref no, narration,
 * Dr / Cr lines over clients, vendors and ledger accounts (must balance), documents. Draft or Post.
 * List: search + status, Print list, Print voucher, Post a draft, Edit, Delete. */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../utils/permissions';
import { Svg } from '../../components/ui/Icon';
import { CSS as SALES_CSS, useClearSel } from './BetaSales';
import { PX_CSS } from './BetaPurchaseParts';
import { printDepList, printVoucher, inWords, dmy } from './BetaCertPrint';
import { ACC_CSS, amt, r2, today, words, hit, Pill, Picker, AttachBox, uploadAttach, loadLedgerGroups } from './BetaAccKit';

const TYPES = [['office', 'Office'], ['manufacturing', 'Manufacturing'], ['order', 'Order']];
const JO_CSS = `
.jo-pk { position:relative; } .jo-pk input { width:100%; }
.jo-list { position:absolute; left:0; top:calc(100% + 2px); z-index:70; width:min(1100px, 92vw); max-height:380px; overflow:auto; background:#fff; border:1px solid #DCE6E8; border-radius:6px; box-shadow:0 12px 28px rgba(16,24,40,.18); }
.jo-list table { width:100%; border-collapse:collapse; font:12px Inter, Arial, sans-serif; }
.jo-list th { position:sticky; top:0; background:#F2F7F8; color:#475467; font-size:10.5px; font-weight:700; text-transform:uppercase; letter-spacing:.3px; text-align:left; padding:6px 8px; border-bottom:1px solid #DCE6E8; white-space:nowrap; }
.jo-list td { padding:6px 8px; border-bottom:1px solid #EEF2F4; color:#101828; vertical-align:top; cursor:pointer; }
.jo-list tr.on td { background:#E6F2F4; } .jo-list tr.mine td:first-child { box-shadow:inset 3px 0 0 #1F7A8C; }
.jo-list td.b { font-weight:700; white-space:nowrap; } .jo-list td.nw { white-space:nowrap; } .jo-list td.pr { color:#344054; min-width:220px; }
.jo-list small { color:#667085; } .jo-list .r { text-align:right; } .jo-none { padding:10px 12px; color:#98A2B3; font-size:12.5px; }
.jo-k { display:inline-block; padding:1px 6px; border-radius:4px; font-size:10.5px; font-weight:800; } .jo-k.SO { background:#ECFDF3; color:#067647; } .jo-k.PO { background:#EFF8FF; color:#175CD3; }
.jo-kv { display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:1px; background:#E4ECEE; border-bottom:1px solid #E4ECEE; }
.jo-kv > div { background:#fff; padding:6px 10px; } .jo-kv small { display:block; font-size:10.5px; color:#667085; } .jo-kv b { font-size:12.5px; color:#101828; }
`;
const typeLabel = t => (TYPES.find(x => x[0] === t) || TYPES[0])[1];
let rid = 1;
const newRow = () => ({ k: rid++, ledger: '', dr: '', cr: '' });
const num = v => String(v).replace(/[^\d.]/g, '');
const pnorm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export default function BetaJournal() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const tab = new URLSearchParams(search).get('tab') === 'create' ? 'create' : 'list';
  const { selectedCompany } = useCompany() || {};
  const { user } = useAuth() || {};
  const companyId = selectedCompany?.companyId;
  const [rows, setRows] = useState(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState(null);
  const [slot, setSlot] = useState(null);
  const canAdd = can(user, 'accJournal', 'create');
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/accounts/journals', { params: { companyId } }).then(r => setRows(Array.isArray(r.data) ? r.data : [])).catch(() => setRows([]));
  }, [companyId, reload]);
  const cur = editing ? 'create' : (tab === 'create' && canAdd ? 'create' : 'list');
  const go = k => { setEditing(null); navigate(`/beta/account/journal?tab=${k}`); };
  return (
    <div className="sb">
      <style>{SALES_CSS + PX_CSS + ACC_CSS + JO_CSS}</style>
      <div className="sb-tabs" role="tablist">
        {[['list', 'Journals'], ...(canAdd || editing ? [['create', editing ? `Edit Journal #${editing.journalId}` : 'Add Journal']] : [])].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={cur === k} className={`sb-tab${cur === k ? ' on' : ''}`} onClick={() => go(k)}>{l}{k === 'list' && rows && <span className="n">{rows.length}</span>}</button>
        ))}
        <div className="sb-slot" ref={setSlot} />
      </div>
      {note && <div className="sb-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      {cur === 'create'
        ? <div className="sb-body"><JournalForm key={editing ? editing.journalId : 'new'} companyId={companyId} edit={editing} onCancel={() => go('list')} onSaved={t => { setReload(x => x + 1); setNote(t); go('list'); }} /></div>
        : <JournalList rows={rows} company={selectedCompany} user={user} slot={slot} companyId={companyId} onEdit={j => { setNote(null); setEditing(j); }} onChanged={t => { setReload(x => x + 1); setNote(t); }} />}
    </div>
  );
}

const voucherOf = (j, company, user) => printVoucher({
  title: 'JOURNAL VOUCHER', sub: `${typeLabel(j.type)} journal`, company, user,
  kv: [['Journal No.', `#${j.journalId}`], ['Date', dmy(j.date)], ['Ref. No.', j.refNo], ['Order', j.orderNo ? `${j.orderLinkType || ''} ${j.orderNo}`.trim() : ''], ['Status', String(j.status || 'draft').toUpperCase()]],
  heads: [['Sl', '30px', 'c'], ['Particulars (Ledger)'], ['Debit ₹', '120px', 'r'], ['Credit ₹', '120px', 'r']],
  rows: (j.entries || []).map((e, i) => [String(i + 1), e.ledger, e.debit ? amt(e.debit) : '', e.credit ? amt(e.credit) : '']),
  totals: [['Total Debit', amt(j.totalDebit)], ['Total Credit', amt(j.totalCredit)]],
  words: inWords(Number(j.totalDebit) || 0), narration: j.narration, signs: ['Checked by (Accounts)', `For ${company?.companyName || ''}`],
});

function JournalList({ rows, company, user, slot, companyId, onEdit, onChanged }) {
  const [q, setQ] = useState('');
  const [st, setSt] = useState('');
  const [selId, setSelId] = useState(null);
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  useClearSel(ask ? null : selId, setSelId, '.sb-t tbody tr, .sb-tools, .sb-ask, .cpv-ov');
  const w = words(q);
  const list = useMemo(() => (rows || []).filter(j => (!st || (j.status || 'draft') === st)
    && hit(`${j.journalId} ${j.narration} ${j.refNo} ${j.orderNo} ${typeLabel(j.type)} ${(j.entries || []).map(e => e.ledger).join(' ')}`, w))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.journalId - a.journalId), [rows, st, w.join(' ')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list.find(j => j.journalId === selId) || null;
  const canEdit = can(user, 'accJournal', 'edit'), canDel = can(user, 'accJournal', 'delete');
  const all = rows || [];
  const act = async (j, what) => {
    setBusy(true);
    try {
      if (what === 'delete') await axios.delete(`/api/accounts/journals/${j.journalId}`, { params: { companyId } });
      else await axios.put(`/api/accounts/journals/${j.journalId}`, { status: 'posted' }, { params: { companyId } });
      setAsk(null); setSelId(null); onChanged(`${what === 'delete' ? 'Deleted' : 'Posted'} journal #${j.journalId}.`);
    } catch (e) { onChanged(e.response?.data?.error || 'Could not do that.'); } finally { setBusy(false); }
  };
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search no, narration, ledger, order…" aria-label="Search journals" />
        <select className="sb-search" style={{ width: 130 }} value={st} onChange={e => setSt(e.target.value)} aria-label="Status"><option value="">All</option><option value="draft">Draft</option><option value="posted">Posted</option><option value="pending">Pending</option></select>
        <button type="button" className="sb-tbtn" onClick={() => printDepList({ title: 'JOURNAL LIST', company, user, filter: st || 'All', total: list.reduce((t, j) => t + (Number(j.totalDebit) || 0), 0),
          heads: ['Journal No.', 'Date', 'Type', 'Narration', 'Debit Ledgers', 'Credit Ledgers', 'Ref No.', 'Order', 'Amount ₹', 'Status'],
          rows: list.map(j => [`#${j.journalId}`, dmy(j.date), typeLabel(j.type), j.narration, (j.entries || []).filter(e => e.debit).map(e => e.ledger).join(', '), (j.entries || []).filter(e => e.credit).map(e => e.ledger).join(', '), j.refNo, j.orderNo, amt(j.totalDebit), j.status || 'draft']) })}><Svg name="file" size={13} />Print list</button>
        <div className="sb-tools">
          <span className="sb-picked">{sel ? <b>#{sel.journalId}</b> : 'Select a journal'}</span>
          <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => voucherOf(sel, company, user)}><Svg name="file" size={13} />Print</button>
          {canEdit && <button type="button" className="sb-tbtn" disabled={!sel || sel.status === 'posted'} onClick={() => act(sel, 'post')} title="Post a draft journal"><Svg name="check" size={13} />Post</button>}
          {canEdit && <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => onEdit(sel)}><Svg name="settings" size={13} />Edit</button>}
          {canDel && <button type="button" className="sb-tbtn del" disabled={!sel} onClick={() => setAsk(sel)}><Svg name="x" size={13} />Delete</button>}
        </div>
      </>, slot)}
      {ask && <div className="sb-ask" role="alertdialog" aria-label="Confirm delete"><span><b>Delete journal #{ask.journalId}</b> ({ask.narration})? The ledger entries go too.</span>
        <button type="button" className="sb-abtn" onClick={() => setAsk(null)} disabled={busy}>Keep</button><button type="button" className="sb-abtn danger" onClick={() => act(ask, 'delete')} disabled={busy}>{busy ? 'Deleting…' : 'Yes, delete'}</button></div>}
      <div className="ac-sum">
        <div>Journals<b>{all.length}</b></div>
        <div>Posted<b style={{ color: '#067647' }}>{all.filter(j => j.status === 'posted').length}</b></div>
        <div>Draft<b>{all.filter(j => (j.status || 'draft') === 'draft').length}</b></div>
        <div>Total posted ₹<b>{amt(all.filter(j => j.status === 'posted').reduce((t, j) => t + (Number(j.totalDebit) || 0), 0))}</b></div>
      </div>
      <div className="sb-list">
        <table className="sb-t px acx">
          <colgroup>{[3, 8, 7, 8, 22, 15, 15, 8, 8, 6].map((x, i) => <col key={i} style={{ width: `${x}%` }} />)}</colgroup>
          <thead><tr><th className="r">Sr</th><th>Journal No.</th><th>Date</th><th>Type</th><th>Narration</th><th>Debit</th><th>Credit</th><th>Ref / Order</th><th className="r">Amount ₹</th><th>Status</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={10} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={10} className="sb-empty">{q || st ? 'Nothing matches.' : 'No journal yet — click “Add Journal”.'}</td></tr>
                : list.map((j, i) => (
                  <tr key={j.journalId} className={selId === j.journalId ? 'sel' : ''} onClick={() => setSelId(j.journalId)} onDoubleClick={() => canEdit && onEdit(j)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td>
                    <td><b className="mono">#{j.journalId}</b>{(j.attachments || []).length > 0 && <span className="sm">{j.attachments.length} file{j.attachments.length === 1 ? '' : 's'}</span>}</td>
                    <td className="d">{dmy(j.date)}</td>
                    <td>{typeLabel(j.type)}</td>
                    <td>{j.narration}</td>
                    <td>{(j.entries || []).filter(e => e.debit).map(e => <span key={e.ledger} className="sm" style={{ color: '#101828' }}>{e.ledger} <b>{amt(e.debit)}</b></span>)}</td>
                    <td>{(j.entries || []).filter(e => e.credit).map(e => <span key={e.ledger} className="sm" style={{ color: '#101828' }}>{e.ledger} <b>{amt(e.credit)}</b></span>)}</td>
                    <td>{j.refNo || ''}{j.orderNo && <span className="sm">{j.orderLinkType} {j.orderNo}</span>}</td>
                    <td className="r b d">{amt(j.totalDebit)}</td>
                    <td><Pill s={j.status || 'draft'} /></td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* one order as a row for the journal order picker */
const itemName = it => it.itemName || it.description || it.name || it.itemCode || '';
const itemAmt = it => { const b = (Number(it.qty) || 0) * (Number(it.rate) || 0); const d = it.discountType === '%' ? b * (Number(it.discount) || 0) / 100 : Number(it.discount) || 0; return r2(b - d); };
function orderRow(kind, o) {
  const items = (o.items || []).filter(it => itemName(it));
  const no = kind === 'SO' ? String(o.orderNo || '').trim() || String(o.orderId) : o.poNo || o.poNumber || String(o.orderId);
  return { key: `${kind}:${o.orderId}`, kind, o, id: String(o.orderId), no, label: no,
    party: (kind === 'SO' ? o.customerName || o.party : o.vendorName) || '',
    ref: kind === 'SO' ? o.customerPO || '' : o.vendorRef || o.quotationRef || '',
    date: kind === 'SO' ? o.orderDate || o.poDate : o.poDate || o.createdAt,
    value: Number(o.grandTotal) || 0, items,
    text: `${no} ${o.orderId} ${kind === 'SO' ? o.customerName : o.vendorName} ${o.customerPO || ''} ${o.vendorRef || ''} ${items.map(it => `${itemName(it)} ${it.rate}`).join(' ')}` };
}
const prodText = x => (x.items.length ? `${x.items.slice(0, 2).map(it => `${itemName(it)} @ ${amt(it.rate)}`).join(', ')}${x.items.length > 2 ? ` +${x.items.length - 2} more` : ''}` : '—');

/* type-to-search order box: a wide list with order no., id, party, client PO / PO no., date, products with rate and value */
function OrderPicker({ value, list, onPick }) {
  const [q, setQ] = useState(value || '');
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const ref = React.useRef(null);
  useEffect(() => { setQ(value || ''); }, [value]);
  useEffect(() => {
    if (!open) return;
    const down = e => { if (!ref.current?.contains(e.target)) { setOpen(false); setQ(value || ''); } };
    document.addEventListener('mousedown', down); return () => document.removeEventListener('mousedown', down);
  }, [open, value]);
  const w = words(open ? q : '');
  const shown = list.filter(x => hit(x.text, w)).slice(0, 80);
  const pick = x => { onPick(x); setQ(x.label); setOpen(false); };
  const key = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setIdx(i => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && open && shown[idx]) { e.preventDefault(); pick(shown[idx]); }
    else if (e.key === 'Escape') { setOpen(false); setQ(value || ''); }
  };
  return (
    <div className="jo-pk" ref={ref}>
      <input value={q} placeholder="Search order no., client / vendor, client PO, product, rate…" aria-label="Order" autoComplete="off"
        onFocus={() => { setOpen(true); setIdx(0); }} onChange={e => { setQ(e.target.value); setOpen(true); setIdx(0); }} onKeyDown={key} />
      {open && (
        <div className="jo-list" role="listbox">
          {!shown.length ? <div className="jo-none">No order matches.</div> : (
            <table><thead><tr><th>Type</th><th>Order No.</th><th>Order ID</th><th>Client / Vendor</th><th>Client PO / Ref.</th><th>Date</th><th>Products @ rate</th><th className="r">Value ₹</th></tr></thead>
              <tbody>{shown.map((x, i) => (
                <tr key={x.key} role="option" aria-selected={i === idx} className={`${i === idx ? 'on' : ''}${x.mine ? ' mine' : ''}`} onMouseEnter={() => setIdx(i)} onMouseDown={e => { e.preventDefault(); pick(x); }}>
                  <td><span className={`jo-k ${x.kind}`}>{x.kind}</span></td><td className="b">{x.no}</td><td>{x.id}</td>
                  <td>{x.party || '—'}{x.mine && <small> · in the entries</small>}</td><td>{x.ref || '—'}{x.file && <small> · SO {x.file}</small>}</td>
                  <td className="nw">{dmy(x.date) || '—'}</td><td className="pr">{prodText(x)}</td><td className="r nw">{amt(x.value)}</td>
                </tr>))}</tbody></table>)}
        </div>
      )}
    </div>
  );
}

/* the linked order in full: header details and every product with qty, rate, GST and amount */
function OrderCard({ x }) {
  const o = x.o, so = x.kind === 'SO';
  const kv = [['Order No.', x.no], ['Order ID', x.id], [so ? 'Client' : 'Vendor', x.party], [so ? 'Client PO' : 'Vendor ref.', x.ref],
    [so ? 'Client PO date' : 'Sales order', so ? dmy(o.poDate) : x.file], [so ? 'Order date' : 'PO date', dmy(x.date)], ['Status', String(o.status || '').toUpperCase()], ['Order value ₹', amt(x.value)]].filter(r => r[1]);
  return (
    <div className="sf-card">
      <div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>{so ? 'Sales order' : 'Purchase order'} {x.no}</b><span className="grow" /><span style={{ fontSize: 11.5 }}>{x.items.length} product{x.items.length === 1 ? '' : 's'}</span></div>
      <div className="jo-kv">{kv.map(([k, val]) => <div key={k}><small>{k}</small><b>{val}</b></div>)}</div>
      <table className="ac-lines jo-it"><thead><tr><th style={{ width: 34 }}>#</th><th>Product</th><th>HSN</th><th className="r">Qty</th><th>Unit</th><th className="r">Rate ₹</th><th className="r">GST %</th><th className="r">Amount ₹</th></tr></thead>
        <tbody>{x.items.length ? x.items.map((it, i) => (
          <tr key={i}><td style={{ textAlign: 'center', color: '#667085' }}>{i + 1}</td><td>{itemName(it)}{it.description && it.itemName && it.description !== it.itemName && <small style={{ display: 'block', color: '#667085' }}>{it.description}</small>}</td>
            <td>{it.hsnCode || '—'}</td><td className="r">{it.qty}</td><td>{it.unit || ''}</td><td className="r">{amt(it.rate)}</td><td className="r">{it.gstPercent ?? it.gst ?? ''}</td><td className="r">{amt(itemAmt(it))}</td></tr>))
          : <tr><td colSpan={8} style={{ textAlign: 'center', color: '#98A2B3', padding: 10 }}>No products on this order.</td></tr>}</tbody>
        <tfoot><tr><td /><td colSpan={6} style={{ textAlign: 'right' }}>Taxable {amt(x.items.reduce((t, it) => t + itemAmt(it), 0))} · GST {amt(o.totalGST)} · Order value</td><td className="r">{amt(x.value)}</td></tr></tfoot>
      </table>
    </div>
  );
}

function JournalForm({ companyId, edit, onSaved, onCancel }) {
  const e0 = edit || {};
  const [v, setV] = useState(() => ({ date: e0.date || today(), type: e0.type || 'office', refNo: e0.refNo || '', narration: e0.narration || '',
    orderKey: e0.orderId ? `${e0.orderLinkType || 'PO'}:${e0.orderId}` : '' }));
  const [lines, setLines] = useState(() => ((e0.entries || []).length >= 2 ? e0.entries.map(e => ({ k: rid++, ledger: e.ledger, dr: e.debit ? String(e.debit) : '', cr: e.credit ? String(e.credit) : '' })) : [newRow(), newRow(), newRow()]));
  const [groups, setGroups] = useState([]);
  const [orders, setOrders] = useState({ so: [], po: [] });
  const [files, setFiles] = useState([]);
  const [atts, setAtts] = useState(e0.attachments || []);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (companyId) loadLedgerGroups(companyId).then(r => setGroups(r.groups)); }, [companyId]);
  useEffect(() => {
    if (!companyId || orders.so.length || orders.po.length) return;
    Promise.all([axios.get('/api/sales-orders', { params: { companyId } }).catch(() => ({ data: [] })), axios.get('/api/purchase-orders', { params: { companyId } }).catch(() => ({ data: [] }))])
      .then(([s, p]) => setOrders({ so: Array.isArray(s.data) ? s.data : [], po: Array.isArray(p.data) ? p.data : [] }));
  }, [companyId, orders.so.length, orders.po.length]);
  const set = k => e => { const x = e.target.value; setV(o => ({ ...o, [k]: x })); setMsg(null); };
  const setLine = (k, f, x) => setLines(ls => ls.map(l => (l.k !== k ? l : f === 'dr' ? { ...l, dr: x, cr: x ? '' : l.cr } : f === 'cr' ? { ...l, cr: x, dr: x ? '' : l.dr } : { ...l, [f]: x })));
  const dr = r2(lines.reduce((t, l) => t + (Number(l.dr) || 0), 0)), cr = r2(lines.reduce((t, l) => t + (Number(l.cr) || 0), 0));
  const diff = r2(dr - cr), balanced = Math.abs(diff) < 0.01 && dr > 0;
  /* orders to link (with party, client PO / PO no., date, products) — the orders of the client / vendor in the entries come first */
  const partyKey = lines.map(l => pnorm(l.ledger)).filter(Boolean).join('|');
  const orderList = useMemo(() => {
    const parties = new Set(partyKey.split('|').filter(Boolean));
    const soNo = {}; orders.so.forEach(o => { soNo[String(o.orderId)] = String(o.orderNo || '').trim(); });
    const so = orders.so.filter(o => o.status !== 'cancelled').map(o => orderRow('SO', o));
    const po = orders.po.filter(o => o.status !== 'cancelled').map(o => ({ ...orderRow('PO', o), file: soNo[String(o.linkedSalesOrderId)] || '' }));
    return [...so, ...po].map(x => ({ ...x, mine: parties.has(pnorm(x.party)) }))
      .sort((p, q) => (q.mine - p.mine) || String(q.date || '').localeCompare(String(p.date || '')));
  }, [orders, partyKey]);
  const order = orderList.find(o => o.key === v.orderKey) || (v.orderKey && e0.orderId ? { key: v.orderKey, label: e0.orderNo, no: e0.orderNo, kind: v.orderKey.split(':')[0], items: [] } : null);

  const save = async status => {
    if (!v.date || !v.narration.trim()) return setMsg({ k: 'err', t: 'Enter the date and the narration.' });
    if (v.type === 'order' && !order) return setMsg({ k: 'err', t: 'Link the sales order or purchase order for an Order journal.' });
    const filled = lines.filter(l => l.ledger.trim() && (Number(l.dr) || 0) + (Number(l.cr) || 0) > 0);
    if (filled.length < 2) return setMsg({ k: 'err', t: 'Fill at least 2 lines (a ledger with a debit or credit amount).' });
    if (lines.some(l => !l.ledger.trim() && (Number(l.dr) || Number(l.cr)))) return setMsg({ k: 'err', t: 'A line has an amount but no ledger.' });
    if (!balanced) return setMsg({ k: 'err', t: `Debit and credit do not match — difference ₹ ${amt(Math.abs(diff))}.` });
    setBusy(true);
    const [lt, oid] = order ? order.key.split(':') : ['', ''];
    const payload = { companyId, date: v.date, narration: v.narration.trim(), refNo: v.refNo.trim(), type: v.type, status,
      entries: filled.map(l => ({ ledger: l.ledger.trim(), debit: Number(l.dr) || 0, credit: Number(l.cr) || 0 })), totalDebit: dr, totalCredit: cr,
      ...(v.type === 'order' ? { orderId: oid, orderNo: order.no, orderLinkType: lt } : { orderId: '', orderNo: '', orderLinkType: '' }) };
    try {
      const r = edit ? await axios.put(`/api/accounts/journals/${edit.journalId}`, payload, { params: { companyId } }) : await axios.post('/api/accounts/journals', payload, { params: { companyId } });
      const id = edit ? edit.journalId : r.data.journalId;
      const up = await uploadAttach('journal', id, files, companyId);
      onSaved(`Journal #${id} ${edit ? 'updated' : status === 'pending' ? 'sent for approval' : 'saved as draft'}.${up}`);
    } catch (e) { setMsg({ k: 'err', t: e.response?.data?.error || 'Could not save the journal.' }); }
    finally { setBusy(false); }
  };
  return (
    <div className="sf">
      <div className="sf-hero"><span className="ic"><Svg name="ledger" size={15} /></span><h1>{edit ? `Edit Journal #${edit.journalId}` : 'Add Journal'}</h1><span className="grow" /></div>
      <div className="sf-2" style={{ marginTop: 10 }}>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>Journal</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Date <i>*</i></th><td><input type="date" value={v.date} onChange={set('date')} /></td></tr>
            <tr><th>Type</th><td><select value={v.type} onChange={e => { const t = e.target.value; setV(o => ({ ...o, type: t, orderKey: t === 'order' ? o.orderKey : '' })); setMsg(null); }}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td></tr>
            <tr><th>Order {v.type === 'order' && <i>*</i>}</th><td><div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><div style={{ flex: 1 }}><OrderPicker value={order ? order.label : ''} list={orderList} onPick={o => { setV(x => ({ ...x, orderKey: o.key, type: 'order' })); setMsg(null); }} /></div>
              {order && <button type="button" className="ac-x" title="Remove the order link" aria-label="Remove the order link" onClick={() => setV(x => ({ ...x, orderKey: '', type: x.type === 'order' ? 'office' : x.type }))}>×</button>}</div>
              {order && <small style={{ color: '#667085' }}>{order.kind === 'SO' ? 'Sales order — counts as received on this order' : 'Purchase order — counts as paid on this PO'}</small>}</td></tr>
            <tr><th>Ref. No.</th><td><input value={v.refNo} onChange={set('refNo')} placeholder="Optional" /></td></tr>
          </tbody></table></div>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="info" size={13} /></span><b>Narration <i style={{ color: '#fff' }}>*</i></b></div>
          <div style={{ padding: 8 }}><textarea className="ac-ta" style={{ minHeight: 96 }} value={v.narration} onChange={set('narration')} placeholder="e.g. Being TDS deducted on contractor bill…" autoFocus={!edit} /></div></div>
      </div>
      {order && order.o && <OrderCard x={order} />}
      <div className="sf-card">
        <div className="sf-ch"><span className="ico"><Svg name="swap" size={13} /></span><b>Entries</b><span className="grow" />
          <span className="ac-bal" style={{ background: balanced ? '#ECFDF3' : '#FEF3F2', color: balanced ? '#067647' : '#B42318' }}>{balanced ? '✓ Balanced' : dr || cr ? `Difference ₹ ${amt(Math.abs(diff))}` : 'Not balanced'}</span>
          <button type="button" className="sf-lnk" style={{ marginLeft: 8 }} onClick={() => setLines(ls => [...ls, newRow()])}>+ Add line</button></div>
        <table className="ac-lines"><thead><tr><th style={{ width: 34 }}>#</th><th>Ledger (client / vendor / account)</th><th className="r" style={{ width: 150 }}>Debit ₹</th><th className="r" style={{ width: 150 }}>Credit ₹</th><th style={{ width: 34 }} /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={l.k}><td style={{ textAlign: 'center', color: '#667085' }}>{i + 1}</td>
              <td><Picker value={l.ledger} groups={groups} placeholder="Type to search ledger…" ariaLabel={`Ledger ${i + 1}`} onPick={o => setLine(l.k, 'ledger', o.label)} /></td>
              <td><input className="num" inputMode="decimal" value={l.dr} onChange={e => setLine(l.k, 'dr', num(e.target.value))} aria-label={`Debit ${i + 1}`} /></td>
              <td><input className="num" inputMode="decimal" value={l.cr} onChange={e => setLine(l.k, 'cr', num(e.target.value))} aria-label={`Credit ${i + 1}`} /></td>
              <td><button type="button" className="ac-x" disabled={lines.length <= 2} onClick={() => setLines(ls => ls.filter(x => x.k !== l.k))} aria-label="Remove line">×</button></td></tr>
          ))}</tbody>
          <tfoot><tr><td /><td style={{ textAlign: 'right' }}>Total</td><td className="r">{amt(dr)}</td><td className="r">{amt(cr)}</td><td /></tr></tfoot>
        </table>
      </div>
      <AttachBox entity="journal" rec={edit ? { ...edit, attachments: atts } : null} idKey="journalId" companyId={companyId} files={files} setFiles={setFiles} onRemoved={setAtts} />
      {msg && <div className={`sf-msg ${msg.k}`} role="status">{msg.t}</div>}
      <div className="sf-bar">
        <div className="info">{typeLabel(v.type)} journal · Dr ₹ {amt(dr)} · Cr ₹ {amt(cr)}</div>
        <button type="button" className="sf-b ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="sf-b ghost" onClick={() => save('draft')} disabled={busy}>{edit ? 'Update as draft' : 'Save draft'}</button>
        <button type="button" className="sf-b pri" onClick={() => save('pending')} disabled={busy || !balanced}>{busy ? 'Saving…' : 'Send for approval'}</button>
      </div>
    </div>
  );
}
