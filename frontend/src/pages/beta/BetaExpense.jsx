/* Beta — Expense entry (Account → Expense), /api/accounts/expenses — the same records as the classic Expense page.
 * Three kinds, as on the classic page: Office (no order), Manufacturing (vendor required, order optional) and
 * Order (against a sales order, "Expense by" ledger required — goes for approval). Amount + GST → total, bill no,
 * documents. List: kind switch, search + status, Print list, Print voucher, Approve, Edit, Delete.
 * RCM (reverse charge — transport/GTA, rent, legal, security…): the supplier charges no GST, so the bill total is
 * the amount; we pay the GST ourselves (rcmRate % of the amount) and take the same as ITC — see GSTR-3B 3.1(d) / 4(A)(3). */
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
import { vendorCode, withCode, VCode } from './vendorCode';
import { soLines, soItemName, DIRECT_CAT } from './BetaPOForm';
import { EndClient, endLabel, viaWords } from './endClient';

const GST_RATES = ['0', '5', '12', '18', '28'];
const RCM_RATES = ['5', '12', '18', '28'];
/* the usual RCM rate for a category: GTA / transport 5 %, rent, legal, security, sub-contract etc. 18 % */
const rcmRateFor = cat => (/transport|freight|courier|conveyance/i.test(cat || '') ? '5' : '18');
export const rcmTaxOf = e => (e && e.rcm ? r2((Number(e.amount) || 0) * (Number(e.rcmRate) || 0) / 100) : 0);
const KINDS = {
  office: { label: 'Office', note: 'Admin, rent, utilities, travel — no order link',
    cats: ['Rent', 'Utilities', 'Internet / Telephone', 'Office Supplies', 'Travel & Conveyance', 'Printing & Stationery', 'Meals & Entertainment', 'Salaries & Wages', 'Insurance', 'Maintenance & Repairs', 'Advertisement', 'Professional Fees', 'Miscellaneous'] },
  manufacturing: { label: 'Manufacturing', note: 'Production costs — vendor required, order optional',
    cats: ['Raw Material Handling', 'Labour', 'Machine Maintenance', 'Fuel & Power', 'Quality Control', 'Tooling & Consumables', 'Transport', 'Subcontracting', 'Factory Overheads', 'Testing', 'Material — direct purchase', 'Miscellaneous'] },
  order: { label: 'Order', note: 'Against a sales order — goes for approval',
    cats: ['Site Visit', 'Installation', 'Labour', 'Transport & Freight', 'Packaging', 'Testing & Commissioning', 'Documentation', 'Tools & Consumables', 'Freight & Courier', 'Sub-Contractor', 'Miscellaneous'] },
};
const kindOf = e => KINDS[e.expenseType] ? e.expenseType : 'office';
const partyOf = e => (e.expenseType === 'order' ? e.ledgerName : e.expenseType === 'manufacturing' ? e.vendorName : e.vendor) || '';
/* party / client details from the vendor or client master */
const addrOf = x => [x.address || x.billingAddr, x.city, [x.state, x.pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', ').replace(/\s+/g, ' ').replace(/(\s*,)+/g, ',').replace(/,(?=\S)/g, ', ').replace(/^,\s*|,\s*$/g, '').trim();
const infoOf = x => (x ? { gstin: x.gstin || x.gst || '', address: addrOf(x),
  phone: x.mobile || x.phone || (x.contactPersons || []).map(c => c && (c.mobileNumber || c.mobile)).find(Boolean) || '' } : { gstin: '', address: '', phone: '' });
/* the vendor's code when the party is a vendor (an order expense keeps its vendor in ledgerId) */
const codeOf = e => vendorCode({ vendorId: e.vendorId || (e.partyKind === 'vendor' ? e.ledgerId : ''), vendorName: partyOf(e) });
const isPending = e => e.status === 'pending' || e.status === 'pending_approval';

export default function BetaExpense() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const tab = new URLSearchParams(search).get('tab') === 'create' ? 'create' : 'list';
  const { selectedCompany } = useCompany() || {};
  const { user } = useAuth() || {};
  const companyId = selectedCompany?.companyId;
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState([]);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState(null);
  const [slot, setSlot] = useState(null);
  const canAdd = can(user, 'accExpense', 'create');
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/accounts/expenses', { params: { companyId } }).then(r => setRows(Array.isArray(r.data) ? r.data.filter(e => e.status !== 'deleted') : [])).catch(() => setRows([]));
  }, [companyId, reload]);
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/sales-orders', { params: { companyId } }).then(r => setOrders(Array.isArray(r.data) ? r.data.filter(o => o.status !== 'cancelled') : [])).catch(() => setOrders([]));
  }, [companyId]);
  const cur = editing ? 'create' : (tab === 'create' && canAdd ? 'create' : 'list');
  const go = k => { setEditing(null); navigate(`/beta/account/expense?tab=${k}`); };
  return (
    <div className="sb">
      <style>{SALES_CSS + PX_CSS + ACC_CSS}</style>
      <div className="sb-tabs" role="tablist">
        {[['list', 'Expenses'], ...(canAdd || editing ? [['create', editing ? `Edit EXP-${editing.expenseId}` : 'Add Expense']] : [])].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={cur === k} className={`sb-tab${cur === k ? ' on' : ''}`} onClick={() => go(k)}>{l}{k === 'list' && rows && <span className="n">{rows.length}</span>}</button>
        ))}
        <div className="sb-slot" ref={setSlot} />
      </div>
      {note && <div className="sb-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      {cur === 'create'
        ? <div className="sb-body"><ExpenseForm key={editing ? editing.expenseId : 'new'} companyId={companyId} edit={editing} orders={orders} onCancel={() => go('list')} onSaved={t => { setReload(x => x + 1); setNote(t); go('list'); }} /></div>
        : <ExpenseList rows={rows} orders={orders} company={selectedCompany} user={user} slot={slot} companyId={companyId} onEdit={e => { setNote(null); setEditing(e); }} onChanged={t => { setReload(x => x + 1); setNote(t); }} />}
    </div>
  );
}

/* the voucher with the party's and the order's details, and every attached bill / document after it.
   An expense saved before these details were kept gets them from the order and the vendor / client master. */
const printExp = async (e0, company, user, companyId, orders = []) => {
  let e = e0;
  try {
    const so = orders.find(o => (e.soId && String(o.orderId) === String(e.soId)) || (e.orderNo && String(o.orderNo || '').trim() === String(e.orderNo).trim()));
    if (so && !e.clientAddress) {
      const c = infoOf({ address: so.address, city: so.customerCity, state: so.customerState, pincode: so.customerPincode, gstin: so.customerGstin });
      e = { ...e, clientName: e.clientName || so.customerName || so.party || '', clientAddress: c.address, clientGstin: c.gstin, customerPO: e.customerPO || so.customerPO || '', poDate: e.poDate || so.poDate || '', orderDate: e.orderDate || so.orderDate || '' };
    }
    const nm = partyOf(e).trim().toLowerCase();
    if (nm && !e.partyAddress && !e.partyGstin) {
      const get = u => axios.get(u, { params: { companyId } }).then(r => (Array.isArray(r.data) ? r.data : [])).catch(() => []);
      const [vs, cs] = await Promise.all([get('/api/vendors'), get('/api/clients')]);
      // by its code; by name only when one vendor has that name (two can share it)
      const same = vs.filter(x => String(x.vendorName || x.companyName || '').trim().toLowerCase() === nm);
      const hitV = vs.find(x => codeOf(e) && String(x.vendorId) === codeOf(e)) || (same.length === 1 ? same[0] : null);
      const hitC = !hitV && cs.find(x => String(x.clientName || x.companyName || '').trim().toLowerCase() === nm);
      const i = infoOf(hitV || hitC || null);
      e = { ...e, partyGstin: i.gstin, partyAddress: i.address, partyPhone: i.phone };
    }
  } catch { /* print with what the expense has */ }
  return printVoucher({
  title: 'EXPENSE VOUCHER', sub: `${KINDS[kindOf(e)].label} expense — ${e.expenseCategory || e.category || ''}`, company, user, partyName: partyOf(e) || e.clientName,
  kv: [['Expense No.', `EXP-${e.expenseId}`], ['Date', dmy(e.date)], ['Bill / Invoice No.', e.invoiceNo], ['Sales Order', e.orderNo], ['Order Date', dmy(e.orderDate)],
    ['Client PO', [e.customerPO, e.poDate && `dt. ${dmy(e.poDate)}`].filter(Boolean).join(' ')], ['Status', String(e.status || '').replace('_', ' ').toUpperCase()]],
  party: partyOf(e) ? { label: e.expenseType === 'order' ? 'Expense by' : e.expenseType === 'manufacturing' ? 'Vendor / paid to' : 'Paid to', name: partyOf(e),
    lines: [codeOf(e) && `Vendor Code: ${codeOf(e)}`, e.partyAddress, e.partyGstin && `GSTIN: ${e.partyGstin}`, e.partyPhone && `Phone: ${e.partyPhone}`] } : null,
  party2: e.clientName ? { label: `Client${e.orderNo ? ` — order ${e.orderNo}` : ''}`, name: e.clientName,
    lines: [e.clientAddress, e.clientGstin && `GSTIN: ${e.clientGstin}`] } : null,
  files: e.attachments || [],
  getFile: a => axios.get(`/api/accounts/expenses/${e.expenseId}/download/${encodeURIComponent(a.fileName)}`, { params: { companyId, inline: 1 }, responseType: 'blob' }).then(r => r.data),
  heads: [['Sl', '30px', 'c'], ['Particulars'], ['Category', '160px'], ['Amount ₹', '110px', 'r'], ['GST %', '60px', 'c'], ['Total ₹', '110px', 'r']],
  rows: [['1', e.description || e.expenseCategory || '', e.expenseCategory || e.category || '', amt(e.amount), `${e.taxRate || 0}%`, amt(e.grandTotal || e.amount)]],
  totals: [['Total', amt(e.grandTotal || e.amount)]], words: inWords(Number(e.grandTotal || e.amount) || 0), narration: e.notes,
  signs: ['Received by', `For ${company?.companyName || ''}`],
  });
};

function ExpenseList({ rows, orders = [], company, user, slot, companyId, onEdit, onChanged }) {
  const [q, setQ] = useState('');
  const [st, setSt] = useState('');
  const [kind, setKind] = useState('');
  const [selId, setSelId] = useState(null);
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  useClearSel(ask ? null : selId, setSelId, '.sb-t tbody tr, .sb-tools, .sb-ask, .cpv-ov, .ac-seg');
  const w = words(q);
  const all = rows || [];
  const soOfE = e => (e.soId && orders.find(o => String(o.orderId) === String(e.soId))) || null;   // its order — Prop's orders show the end client
  const list = useMemo(() => all.filter(e => (!kind || kindOf(e) === kind) && (!st || (st === 'pending' ? isPending(e) : e.status === st))
    && hit(`EXP-${e.expenseId} ${e.description} ${e.expenseCategory} ${e.category} ${partyOf(e)} ${e.orderNo} ${e.clientName}${viaWords(soOfE(e))} ${e.invoiceNo} ${e.notes}`, w))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.expenseId - a.expenseId), [all, kind, st, w.join(' ')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list.find(e => e.expenseId === selId) || null;
  const canEdit = can(user, 'accExpense', 'edit'), canDel = can(user, 'accExpense', 'delete'), canAppr = can(user, 'accExpense', 'approve');
  const tot = arr => arr.reduce((t, e) => t + (Number(e.grandTotal || e.amount) || 0), 0);
  const act = async (e, what) => {
    setBusy(true);
    try {
      if (what === 'delete') await axios.delete(`/api/accounts/expenses/${e.expenseId}`, { params: { companyId } });
      else await axios.put(`/api/accounts/expenses/${e.expenseId}`, { ...e, status: 'approved', approvedBy: user?.name || user?.username || '', approvedAt: new Date().toISOString() }, { params: { companyId } });
      setAsk(null); setSelId(null); onChanged(`${what === 'delete' ? 'Deleted' : 'Approved'} expense EXP-${e.expenseId}.`);
    } catch (er) { onChanged(er.response?.data?.error || 'Could not do that.'); } finally { setBusy(false); }
  };
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search no, description, party, order, bill…" aria-label="Search expenses" />
        <select className="sb-search" style={{ width: 150 }} value={st} onChange={e => setSt(e.target.value)} aria-label="Status"><option value="">All</option><option value="approved">Approved</option><option value="pending">Pending approval</option><option value="rejected">Rejected</option><option value="draft">Draft</option></select>
        <button type="button" className="sb-tbtn" onClick={() => printDepList({ title: 'EXPENSE LIST', company, user, filter: [kind && KINDS[kind].label, st].filter(Boolean).join(' · ') || 'All', total: tot(list),
          heads: ['Exp No.', 'Date', 'Kind', 'Category', 'Description', 'Paid to / By', 'Order', 'Bill No.', 'Amount ₹', 'GST %', 'Total ₹', 'Status'],
          rows: list.map(e => [`EXP-${e.expenseId}`, dmy(e.date), KINDS[kindOf(e)].label, e.expenseCategory || e.category, e.description, withCode(partyOf(e), codeOf(e)), e.orderNo, e.invoiceNo, amt(e.amount), `${e.taxRate || 0}%`, amt(e.grandTotal || e.amount), String(e.status || '').replace('_', ' ')]) })}><Svg name="file" size={13} />Print list</button>
        <div className="sb-tools">
          <span className="sb-picked">{sel ? <b>EXP-{sel.expenseId}</b> : 'Select an expense'}</span>
          <button type="button" className="sb-tbtn" disabled={!sel} onClick={async () => { const left = await printExp(sel, company, user, companyId, orders); if (left && left.length) onChanged(`Printed with the attached files. Not printable here (open them separately): ${left.join(', ')}.`); }}><Svg name="file" size={13} />Print{(sel?.attachments || []).length ? ` + ${sel.attachments.length} file${sel.attachments.length === 1 ? '' : 's'}` : ''}</button>
          {canAppr && <button type="button" className="sb-tbtn" disabled={!sel || !isPending(sel)} onClick={() => act(sel, 'approve')}><Svg name="check" size={13} />Approve</button>}
          {canEdit && <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => onEdit(sel)}><Svg name="settings" size={13} />Edit</button>}
          {canDel && <button type="button" className="sb-tbtn del" disabled={!sel} onClick={() => setAsk(sel)}><Svg name="x" size={13} />Delete</button>}
        </div>
      </>, slot)}
      {ask && <div className="sb-ask" role="alertdialog" aria-label="Confirm delete"><span><b>Delete expense EXP-{ask.expenseId}</b> ({ask.description || ask.expenseCategory}, ₹ {amt(ask.grandTotal || ask.amount)})?</span>
        <button type="button" className="sb-abtn" onClick={() => setAsk(null)} disabled={busy}>Keep</button><button type="button" className="sb-abtn danger" onClick={() => act(ask, 'delete')} disabled={busy}>{busy ? 'Deleting…' : 'Yes, delete'}</button></div>}
      <div className="ac-seg" role="group" aria-label="Kind">
        {[['', 'All'], ...Object.entries(KINDS).map(([k, x]) => [k, x.label])].map(([k, l]) => (
          <button key={k || 'all'} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}<span>{k ? all.filter(e => kindOf(e) === k).length : all.length}</span></button>))}
      </div>
      <div className="ac-sum">
        <div>Expenses (shown)<b>{list.length} · ₹ {amt(tot(list))}</b></div>
        <div>Approved<b style={{ color: '#067647' }}>₹ {amt(tot(list.filter(e => e.status === 'approved')))}</b></div>
        <div>Pending approval<b style={{ color: '#B54708' }}>{list.filter(isPending).length} · ₹ {amt(tot(list.filter(isPending)))}</b></div>
      </div>
      <div className="sb-list">
        <table className="sb-t px acx">
          <colgroup>{[3, 8, 7, 8, 11, 17, 13, 9, 7, 8, 9].map((x, i) => <col key={i} style={{ width: `${x}%` }} />)}</colgroup>
          <thead><tr><th className="r">Sr</th><th>Exp No.</th><th>Date</th><th>Kind</th><th>Category</th><th>Description</th><th>Paid to / By</th><th>Order</th><th>Bill No.</th><th className="r">Total ₹</th><th>Status</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={11} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={11} className="sb-empty">{q || st || kind ? 'Nothing matches.' : 'No expense yet — click “Add Expense”.'}</td></tr>
                : list.map((e, i) => (
                  <tr key={e.expenseId} className={selId === e.expenseId ? 'sel' : ''} onClick={() => setSelId(e.expenseId)} onDoubleClick={() => canEdit && onEdit(e)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td>
                    <td><b className="mono">EXP-{e.expenseId}</b>{(e.attachments || []).length > 0 && <span className="sm">{e.attachments.length} file{e.attachments.length === 1 ? '' : 's'}</span>}</td>
                    <td className="d">{dmy(e.date)}</td><td>{KINDS[kindOf(e)].label}</td><td>{e.expenseCategory || e.category}</td>
                    <td>{e.description || '—'}{e.notes && <span className="sm">{e.notes}</span>}</td>
                    <td>{partyOf(e) || '—'}<VCode c={codeOf(e)} />{e.partyGstin && <span className="sm mono">{e.partyGstin}</span>}</td>
                    <td className="mono">{e.orderNo || '—'}{soOfE(e) ? <span className="sm" style={{ fontFamily: 'inherit' }}><EndClient so={soOfE(e)} /></span> : e.clientName && <span className="sm">{e.clientName}</span>}</td>
                    <td className="mono">{e.invoiceNo || '—'}</td>
                    <td className="r b d">{amt(e.grandTotal || e.amount)}{Number(e.taxRate) > 0 && <span className="sm">incl. {e.taxRate}% GST</span>}{e.rcm && <span className="sm" style={{ color: '#B54708' }}>RCM {e.rcmRate}% · ₹ {amt(rcmTaxOf(e))}</span>}</td>
                    <td><Pill s={e.status} /></td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ExpenseForm({ companyId, edit, orders, onSaved, onCancel }) {
  const e0 = edit || {};
  const [v, setV] = useState(() => ({ kind: edit ? kindOf(e0) : 'office', date: e0.date || today(), category: e0.expenseCategory || e0.category || '', description: e0.description || '',
    amount: e0.amount ? String(e0.amount) : '', gst: String(e0.taxRate ?? '0'), invoiceNo: e0.invoiceNo || '', notes: e0.notes || '',
    paidTo: e0.vendor || '', vendorId: e0.vendorId ? String(e0.vendorId) : '', vendorName: e0.vendorName || '', soId: e0.soId ? String(e0.soId) : '',
    ledgerId: e0.ledgerId ? String(e0.ledgerId) : '', ledgerName: e0.ledgerName || '',
    rcm: !!e0.rcm, rcmRate: String(e0.rcmRate || '18'), rcmInter: !!e0.rcmInter,
    pGstin: e0.partyGstin || '', pAddress: e0.partyAddress || '', pPhone: e0.partyPhone || '', pKind: e0.partyKind || '', empId: e0.employeeId ? String(e0.employeeId) : '',
    // material bought for one product of the order (e.g. from an unregistered seller) — counts as bought for that product, no PO due for it
    dbLine: e0.directBuy && Number.isInteger(Number(e0.directBuy.soLine)) ? String(e0.directBuy.soLine) : '', dbQty: e0.directBuy ? String(e0.directBuy.qty || '') : '', dbRate: e0.directBuy ? String(e0.directBuy.rate || '') : '' }));
  const [lg, setLg] = useState({ groups: [], vendors: [] });
  const [files, setFiles] = useState([]);
  const [atts, setAtts] = useState(e0.attachments || []);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (companyId) loadLedgerGroups(companyId, { employees: true, partiesFirst: true }).then(setLg); }, [companyId]);
  const set = k => e => { const x = e.target.value; setV(o => ({ ...o, [k]: x })); setMsg(null); };
  const K = KINDS[v.kind];
  const base = Number(v.amount) || 0, gstAmt = v.rcm ? 0 : r2(base * (Number(v.gst) || 0) / 100), total = r2(base + gstAmt);
  const rcmTax = v.rcm ? r2(base * (Number(v.rcmRate) || 0) / 100) : 0;
  const toggleRcm = on => { setV(o => ({ ...o, rcm: on, gst: on ? '0' : o.gst, rcmRate: on && !o.rcm ? rcmRateFor(o.category) : o.rcmRate })); setMsg(null); };
  const so = orders.find(o => String(o.orderId) === v.soId) || null;
  const soGroups = useMemo(() => [{ group: 'Sales orders', items: [...orders].sort((a, b) => String(b.orderDate || '').localeCompare(String(a.orderDate || '')))
    .map(o => ({ key: String(o.orderId), label: `${String(o.orderNo || o.orderId).trim()} — ${endLabel(o)}`, sub: o.customerPO ? `PO ${o.customerPO}` : '' })) }], [orders]);
  const vendorGroups = useMemo(() => [{ group: 'Vendors', items: lg.vendors.map(x => ({ key: String(x.vendorId), label: x.vendorName || x.companyName || '', sub: x.city || '' })).filter(x => x.label) }], [lg.vendors]);
  const soLabel = so ? `${String(so.orderNo || so.orderId).trim()} — ${endLabel(so)}` : (v.soId && e0.orderNo ? `${e0.orderNo} — ${e0.clientName || ''}` : '');
  const switchKind = k => { setV(o => ({ ...o, kind: k, category: '', pGstin: '', pAddress: '', pPhone: '', pKind: '' })); setMsg(null); };
  const fillParty = (raw, kind) => { const i = infoOf(raw); setV(x => ({ ...x, pGstin: i.gstin, pAddress: i.address, pPhone: i.phone, pKind: kind, empId: kind === 'employee' ? String(raw?.id || raw?.employeeId || '') : '' })); };
  /* a party typed by hand (not in any list — e.g. an unregistered shop): no GSTIN, kind 'other' */
  const typed = (k, val) => setV(o => ({ ...o, [k]: val, vendorId: '', ledgerId: '', empId: '', pKind: 'other', ...(o.pKind && o.pKind !== 'other' ? { pGstin: '', pAddress: '', pPhone: '' } : {}) }));
  const lines = so ? soLines(so) : [];
  const dbIt = v.dbLine !== '' ? lines[Number(v.dbLine)] || null : null;
  const setDb = (k, val) => setV(o => { const x = { ...o, [k]: val }; const q = Number(x.dbQty) || 0, r = Number(x.dbRate) || 0; return q > 0 && r > 0 ? { ...x, amount: String(r2(q * r)) } : x; });
  const cl = so ? infoOf({ address: so.address, city: so.customerCity, state: so.customerState, pincode: so.customerPincode, gstin: so.customerGstin }) : null;

  const save = async () => {
    if (!v.date) return setMsg({ k: 'err', t: 'Enter the date.' });
    if (!v.category) return setMsg({ k: 'err', t: 'Pick the category.' });
    if (!(base > 0)) return setMsg({ k: 'err', t: 'Enter the amount.' });
    if (v.kind === 'manufacturing' && !v.vendorName.trim()) return setMsg({ k: 'err', t: 'Pick the vendor / party for a manufacturing expense.' });
    if (v.kind === 'order' && !v.soId) return setMsg({ k: 'err', t: 'Pick the sales order.' });
    if (v.kind === 'order' && !v.ledgerName.trim()) return setMsg({ k: 'err', t: 'Pick “Expense by” (vendor, employee, ledger or client) — or type the shop / person.' });
    if (dbIt && !(Number(v.dbQty) > 0)) return setMsg({ k: 'err', t: `Enter the qty of ${soItemName(dbIt)} bought.` });
    if (dbIt && !(Number(v.dbRate) > 0)) return setMsg({ k: 'err', t: `Enter the rate of ${soItemName(dbIt)}.` });
    // the bill copy and supporting documents go with the expense (and print with its voucher)
    if (!files.length && !atts.length && !window.confirm('No bill copy or supporting document is attached.\n\nAttach them with “+ Attach file” — they print with the expense voucher.\n\nSave without documents?')) return setMsg({ k: 'err', t: 'Attach the bill copy / supporting documents below, then save.' });
    setBusy(true);
    const status = 'pending';   // every expense — new or edited — goes for approval (Approvals page); only approved ones count in the books
    const payload = {
      companyId, expenseType: v.kind, expenseCategory: v.category, category: v.category, date: v.date, description: v.description.trim(), amount: v.amount,
      taxRate: v.rcm ? '0' : v.gst, grandTotal: total,
      rcm: v.rcm, rcmRate: v.rcm ? v.rcmRate : '', rcmInter: v.rcm ? v.rcmInter : false, rcmTax, invoiceNo: v.invoiceNo.trim(), notes: v.notes.trim(), status,
      vendor: v.kind === 'office' ? v.paidTo.trim() : '',
      // a vendor's bill — on any kind of expense — is owed to that vendor (books: the vendor's account)
      vendorId: v.kind === 'manufacturing' ? v.vendorId : v.kind === 'office' && v.pKind === 'vendor' ? v.vendorId : '',
      vendorName: v.kind === 'manufacturing' ? v.vendorName.trim() : v.kind === 'office' && v.pKind === 'vendor' ? v.paidTo.trim() : '',
      soId: v.kind === 'office' ? '' : v.soId, orderNo: v.kind === 'office' ? '' : (so ? String(so.orderNo || '').trim() : (v.soId ? e0.orderNo || '' : '')),
      clientName: v.kind === 'office' ? '' : (so ? so.customerName || so.clientName || '' : (v.soId ? e0.clientName || '' : '')),
      ledgerId: v.kind === 'order' ? v.ledgerId : v.kind === 'office' && v.pKind === 'ledger' ? v.ledgerId : '',
      ledgerName: v.kind === 'order' ? v.ledgerName.trim() : v.kind === 'office' && (v.pKind === 'ledger' || v.pKind === 'employee') ? v.paidTo.trim() : '',
      // full details kept on the expense (printed on the voucher)
      partyKind: v.kind === 'manufacturing' ? (v.pKind === 'other' || v.pKind === 'employee' ? v.pKind : 'vendor') : v.kind === 'office' ? (v.pKind === 'employee' ? 'employee' : 'other') : v.pKind || 'ledger',
      employeeId: v.pKind === 'employee' ? v.empId : '',
      // material for one product of the order (unregistered seller etc.) — counted as bought for that product
      directBuy: v.kind !== 'office' && so && dbIt ? { soLine: Number(v.dbLine), itemName: soItemName(dbIt), itemCode: dbIt.itemCode || '', qty: Number(v.dbQty) || 0, unit: dbIt.unit || 'NOS', rate: Number(v.dbRate) || 0 } : null,
      sellerName: v.kind !== 'office' && so && dbIt ? (v.kind === 'order' ? v.ledgerName : v.vendorName).trim() : '',
      partyGstin: v.pGstin.trim().toUpperCase(), partyAddress: v.pAddress.trim(), partyPhone: v.pPhone.trim(),
      ...(v.kind === 'office' ? { clientAddress: '', clientGstin: '', customerPO: '', poDate: '', orderDate: '' }
        : so ? { clientAddress: cl.address, clientGstin: cl.gstin, customerPO: so.customerPO || '', poDate: so.poDate || '', orderDate: so.orderDate || '' } : {}),
    };
    try {
      const r = edit ? await axios.put(`/api/accounts/expenses/${edit.expenseId}`, payload, { params: { companyId } }) : await axios.post('/api/accounts/expenses', payload, { params: { companyId } });
      const id = edit ? edit.expenseId : r.data.expenseId;
      const up = await uploadAttach('expense', id, files, companyId);
      onSaved(`Expense EXP-${id} ${edit ? 'updated — sent for approval again' : 'saved — sent for approval'}.${up}`);
    } catch (e) { setMsg({ k: 'err', t: e.response?.data?.error || 'Could not save the expense.' }); }
    finally { setBusy(false); }
  };
  return (
    <div className="sf">
      <div className="sf-hero"><span className="ic"><Svg name="wallet" size={15} /></span><h1>{edit ? `Edit expense EXP-${edit.expenseId}` : 'Add Expense'}</h1><span className="grow" /></div>
      <div className="ac-seg" style={{ marginTop: 10, border: '1px solid #DCE6E8' }} role="group" aria-label="Kind">
        {Object.entries(KINDS).map(([k, x]) => <button key={k} type="button" className={v.kind === k ? 'on' : ''} aria-pressed={v.kind === k} onClick={() => switchKind(k)} title={x.note}>{x.label} expense</button>)}
        <span style={{ alignSelf: 'center', fontSize: 12, color: '#667085', marginLeft: 8 }}>{K.note}</span>
      </div>
      <div className="sf-2" style={{ marginTop: 10 }}>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>Expense</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Date <i>*</i></th><td><input type="date" value={v.date} onChange={set('date')} /></td></tr>
            <tr><th>Category <i>*</i></th><td><select value={v.category} onChange={set('category')} autoFocus={!edit}><option value="">Choose…</option>{[...new Set([...K.cats, ...(v.category ? [v.category] : [])])].map(c => <option key={c}>{c}</option>)}</select></td></tr>
            <tr><th>Description</th><td><input value={v.description} onChange={set('description')} placeholder="What was it for" /></td></tr>
            <tr><th>Bill / invoice no.</th><td><input value={v.invoiceNo} onChange={set('invoiceNo')} placeholder="Optional" /></td></tr>
            <tr><th>Notes</th><td><input value={v.notes} onChange={set('notes')} placeholder="Optional" /></td></tr>
          </tbody></table></div>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="wallet" size={13} /></span><b>Amount &amp; party</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Amount ₹ <i>*</i></th><td><input className="num" inputMode="decimal" value={v.amount} onChange={e => setV(o => ({ ...o, amount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="Before GST" /></td></tr>
            <tr><th>RCM</th><td><label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={v.rcm} onChange={e => toggleRcm(e.target.checked)} style={{ width: 'auto', height: 'auto' }} />Reverse charge — we pay the GST (transport, rent, legal…)</label></td></tr>
            {v.rcm ? <>
              <tr><th>RCM GST %</th><td style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <select value={v.rcmRate} onChange={set('rcmRate')} style={{ width: 90 }}>{[...new Set([...RCM_RATES, v.rcmRate])].map(g => <option key={g} value={g}>{g}%</option>)}</select>
                <select value={v.rcmInter ? 'i' : 'l'} onChange={e => setV(o => ({ ...o, rcmInter: e.target.value === 'i' }))} style={{ width: 'auto', flex: 1 }} aria-label="RCM tax type">
                  <option value="l">Same state — CGST + SGST</option><option value="i">Other state — IGST</option></select>
                <div style={{ fontSize: 11, color: '#B54708', width: '100%' }}>RCM tax ₹ {amt(rcmTax)} (we pay in cash, then claim as ITC) · <b style={{ color: '#101828' }}>Bill total ₹ {amt(total)}</b></div></td></tr>
            </> : <tr><th>GST %</th><td><select value={v.gst} onChange={set('gst')}>{[...new Set([...GST_RATES, v.gst])].map(g => <option key={g} value={g}>{g}%</option>)}</select>
              <div style={{ fontSize: 11, color: '#667085', marginTop: 3 }}>GST ₹ {amt(gstAmt)} · <b>Total ₹ {amt(total)}</b></div></td></tr>}
            {v.kind === 'office' && <tr><th>Paid to</th><td>
              <Picker value={v.paidTo} groups={lg.groups} placeholder="Vendor, employee, ledger or client — type to search…" ariaLabel="Paid to"
                onPick={o => { setV(x => ({ ...x, paidTo: o.label, vendorId: o.kind === 'vendor' ? String(o.raw?.vendorId || '') : '', ledgerId: o.kind === 'ledger' ? String(o.raw?.id || '') : '' })); if (o.kind === 'vendor' || o.kind === 'client' || o.kind === 'employee') fillParty(o.raw, o.kind); else setV(x => ({ ...x, pKind: 'ledger', empId: '' })); }} />
              <input value={v.paidTo} onChange={e => typed('paidTo', e.target.value)} placeholder="Not in the list? Type the shop / person (unregistered)" style={{ marginTop: 4 }} aria-label="Paid to — not in the list" /></td></tr>}
            {v.kind === 'manufacturing' && <tr><th>Vendor <i>*</i></th><td><Picker value={v.vendorName} groups={[...vendorGroups, ...lg.groups.filter(g => g.group !== 'Vendors')]} placeholder="Type vendor name…" ariaLabel="Vendor" onPick={o => { const isV = !o.kind || o.kind === 'vendor'; setV(x => ({ ...x, vendorId: isV ? String(o.raw?.vendorId || o.key).replace(/^V/, '') : '', vendorName: o.label, ledgerId: o.kind === 'ledger' ? String(o.raw?.id || '') : x.ledgerId })); fillParty(isV ? lg.vendors.find(y => String(y.vendorId) === String(o.raw?.vendorId || o.key).replace(/^V/, '')) : o.raw, isV ? 'vendor' : o.kind); }} />
              <input value={v.vendorName} onChange={e => typed('vendorName', e.target.value)} placeholder="Not in the list? Type the seller (unregistered)" style={{ marginTop: 4 }} aria-label="Vendor — not in the list" /></td></tr>}
            {v.kind !== 'office' && <tr><th>Sales order{v.kind === 'order' && <i> *</i>}</th><td><Picker value={soLabel} groups={soGroups} placeholder={v.kind === 'order' ? 'Type order no. or client…' : 'Optional'} ariaLabel="Sales order" onPick={o => setV(x => ({ ...x, soId: o.key, dbLine: x.soId === o.key ? x.dbLine : '' }))} />
              {v.kind === 'manufacturing' && v.soId && <button type="button" className="sf-lnk" style={{ marginTop: 4 }} onClick={() => setV(x => ({ ...x, soId: '', dbLine: '' }))}>Remove order</button>}</td></tr>}
            {v.kind === 'order' && <tr><th>Expense by <i>*</i></th><td><Picker value={v.ledgerName} groups={lg.groups} placeholder="Vendor, employee, ledger or client…" ariaLabel="Expense by" onPick={o => { setV(x => ({ ...x, ledgerId: o.kind === 'employee' ? '' : String(o.raw?.id || o.raw?.vendorId || o.raw?.clientId || ''), ledgerName: o.label })); if (o.kind === 'vendor' || o.kind === 'client' || o.kind === 'employee') fillParty(o.raw, o.kind); else setV(x => ({ ...x, pKind: 'ledger', empId: '' })); }} />
              <input value={v.ledgerName} onChange={e => typed('ledgerName', e.target.value)} placeholder="Not in the list? Type the shop / person (unregistered)" style={{ marginTop: 4 }} aria-label="Expense by — not in the list" /></td></tr>}
          </tbody></table></div>
      </div>
      <div className="sf-2" style={{ marginTop: 10 }}>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="user" size={13} /></span><b>{v.kind === 'order' ? 'Expense by — details' : v.kind === 'manufacturing' ? 'Vendor details' : 'Paid to — details'}</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Name</th><td><b>{(v.kind === 'order' ? v.ledgerName : v.kind === 'manufacturing' ? v.vendorName : v.paidTo) || <span style={{ color: '#98A2B3' }}>— pick / type above —</span>}</b></td></tr>
            {codeOf({ ...v, expenseType: v.kind, vendor: v.paidTo, partyKind: v.pKind }) && <tr><th>Vendor Code</th><td className="mono"><b>{codeOf({ ...v, expenseType: v.kind, vendor: v.paidTo, partyKind: v.pKind })}</b></td></tr>}
            <tr><th>GSTIN</th><td><input value={v.pGstin} onChange={e => setV(o => ({ ...o, pGstin: e.target.value.toUpperCase().replace(/\s/g, '').slice(0, 15) }))} className="mono" placeholder="Optional" /></td></tr>
            <tr><th>Address</th><td><input value={v.pAddress} onChange={set('pAddress')} placeholder="Filled from the vendor / client master — or type" /></td></tr>
            <tr><th>Phone</th><td><input value={v.pPhone} onChange={set('pPhone')} placeholder="Optional" /></td></tr>
          </tbody></table></div>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>Order &amp; client</b></div>
          {v.kind === 'office' ? <div className="sf-empty">Office expense — not tied to an order.</div> : !so ? <div className="sf-empty">{v.kind === 'order' ? 'Pick the sales order above.' : 'No order — optional for a manufacturing expense.'}</div> : (
            <table className="sf-kv"><tbody>
              <tr><th>Order</th><td><b>{String(so.orderNo || so.orderId).trim()}</b>{so.orderDate ? ` · ${dmy(so.orderDate)}` : ''}</td></tr>
              <tr><th>Client</th><td><EndClient so={so} /></td></tr>
              <tr><th>Address</th><td>{cl.address || '—'}</td></tr>
              <tr><th>GSTIN</th><td className="mono">{cl.gstin || '—'}</td></tr>
              <tr><th>Client PO</th><td>{so.customerPO || '—'}{so.poDate ? ` · ${dmy(so.poDate)}` : ''}</td></tr>
              <tr><th>Material for</th><td>
                <select value={v.dbLine} onChange={e => { const x = e.target.value; setV(o => ({ ...o, dbLine: x, category: x !== '' && v.kind === 'manufacturing' && !o.category ? DIRECT_CAT : o.category })); setMsg(null); }} aria-label="Material bought for a product of the order">
                  <option value="">— Not material for a product —</option>
                  {lines.map((it, i) => soItemName(it) ? <option key={i} value={String(i)}>{soItemName(it)} · order qty {Number(it.qty) || 0} {it.unit || ''}{it.addon ? ' (add-on)' : ''}</option> : null)}
                </select>
                <div style={{ fontSize: 11, color: '#667085', marginTop: 3 }}>Bought without a PO (e.g. from an unregistered seller)? Pick the product — the qty counts as bought for it in Order Pending.</div></td></tr>
              {dbIt && <tr><th>Qty × rate <i>*</i></th><td style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <input className="num" inputMode="decimal" value={v.dbQty} onChange={e => setDb('dbQty', e.target.value.replace(/[^\d.]/g, ''))} placeholder="Qty" style={{ width: 90 }} aria-label="Qty bought" />
                <span style={{ fontSize: 12, color: '#667085' }}>{dbIt.unit || 'NOS'} ×</span>
                <input className="num" inputMode="decimal" value={v.dbRate} onChange={e => setDb('dbRate', e.target.value.replace(/[^\d.]/g, ''))} placeholder="Rate ₹" style={{ width: 110 }} aria-label="Rate" />
                <span style={{ fontSize: 12, color: '#344054' }}>= ₹ {amt(r2((Number(v.dbQty) || 0) * (Number(v.dbRate) || 0)))} <span style={{ color: '#667085' }}>(fills the amount)</span></span></td></tr>}
            </tbody></table>)}
        </div>
      </div>
      <AttachBox entity="expense" rec={edit ? { ...edit, attachments: atts } : null} idKey="expenseId" companyId={companyId} files={files} setFiles={setFiles} onRemoved={setAtts} />
      {msg && <div className={`sf-msg ${msg.k}`} role="status">{msg.t}</div>}
      <div className="sf-bar">
        <div className="info">{K.label} expense · {v.rcm ? <>₹ {amt(base)} (no GST from supplier) = <b>₹ {amt(total)}</b> · RCM {v.rcmRate}% ₹ {amt(rcmTax)}</> : <>₹ {amt(base)} + GST ₹ {amt(gstAmt)} = <b>₹ {amt(total)}</b></>}{v.kind === 'order' ? ' · goes for approval' : ''}</div>
        <button type="button" className="sf-b ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="sf-b pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : edit ? 'Update & send for approval' : 'Save & send for approval'}</button>
      </div>
    </div>
  );
}
