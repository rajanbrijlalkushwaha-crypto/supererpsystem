/* Beta — Books → Cheque Books.
 *  • Cheque register: every leaf of every cheque book — issued (to whom, payment no., amount, date), unused or cancelled —
 *    plus cheque payments whose no. is in no book. Cancel a spoilt / torn leaf (with the reason), or undo it.
 *  • Cheque books: add the books received from the bank — bank account, book no., first and last cheque no.
 * Which cheque went to whom is read from the payments (mode Cheque, bank, cheque no.), see chequeKit. */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../utils/permissions';
import { Svg } from '../../components/ui/Icon';
import { CSS as SALES_CSS, useClearSel } from './BetaSales';
import { PX_CSS } from './BetaPurchaseParts';
import { printDepList, dmy } from './BetaCertPrint';
import { ACC_CSS, amt, today, words, hit } from './BetaAccKit';
import { chqNum, chqPad, chequeUse, isChequePay } from './chequeKit';

const ST = { issued: ['Issued', '#EFF8FF', '#175CD3'], unused: ['Unused', '#ECFDF3', '#067647'], cancelled: ['Cancelled', '#FEF3F2', '#B42318'], nobook: ['Issued · no book', '#FFFAEB', '#B54708'] };
const PAY_ST = { pending: 'Pending approval', pending_approval: 'Pending approval', draft: 'Draft', confirmed: 'Approved', approved: 'Approved', paid: 'Approved' };
const CSS = `
.cq-back { position:fixed; inset:0; z-index:1600; background:rgba(2,24,28,.45); display:flex; align-items:flex-start; justify-content:center; padding:9vh 16px; }
.cq-box { width:min(560px, 100%); background:#fff; border-radius:8px; box-shadow:0 20px 48px rgba(16,24,40,.3); overflow:hidden; font-family:Inter, Arial, sans-serif; }
.cq-box h2 { margin:0; padding:12px 16px; font-size:15px; color:#fff; background:#03444f; }
.cq-box .sf-kv { width:100%; } .cq-box .ft { display:flex; justify-content:flex-end; gap:8px; padding:10px 16px; border-top:1px solid #DCE6E8; background:#FAFCFC; }
.cq-bar { height:6px; background:#EEF4F5; border-radius:3px; overflow:hidden; margin-top:3px; } .cq-bar i { display:block; height:100%; background:#03444f; }`;

export default function BetaChequeBooks() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const tab = new URLSearchParams(search).get('tab') === 'books' ? 'books' : 'register';
  const { selectedCompany } = useCompany() || {};
  const { user } = useAuth() || {};
  const companyId = selectedCompany?.companyId;
  const [data, setData] = useState(null);
  const [reload, setReload] = useState(0);
  const [note, setNote] = useState(null);
  const [slot, setSlot] = useState(null);
  useEffect(() => {
    if (!companyId) return;
    const get = u => axios.get(u, { params: { companyId } }).then(r => (Array.isArray(r.data) ? r.data : [])).catch(() => []);
    Promise.all([get('/api/accounts/cheque-books'), get('/api/accounts/banks'), get('/api/accounts/payments')])
      .then(([books, banks, pays]) => setData({ books, banks, pays }));
  }, [companyId, reload]);
  if (!can(user, 'accBank', 'view')) return <div className="sb"><style>{SALES_CSS}</style><div className="sb-empty" style={{ padding: 30 }}>You are not authorized to see the cheque books.</div></div>;
  const changed = t => { setNote(t); setReload(x => x + 1); };
  return (
    <div className="sb">
      <style>{SALES_CSS + PX_CSS + ACC_CSS + CSS}</style>
      <div className="sb-tabs" role="tablist">
        {[['register', 'Cheque register'], ['books', 'Cheque books']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`sb-tab${tab === k ? ' on' : ''}`} onClick={() => navigate(`/beta/books/cheques?tab=${k}`)}>{l}{k === 'books' && data && <span className="n">{data.books.length}</span>}</button>
        ))}
        <div className="sb-slot" ref={setSlot} />
      </div>
      {note && <div className="sb-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      {tab === 'books'
        ? <Books key="b" data={data} user={user} slot={slot} companyId={companyId} company={selectedCompany} onChanged={changed} />
        : <Register key="r" data={data} user={user} slot={slot} companyId={companyId} company={selectedCompany} onChanged={changed} />}
    </div>
  );
}

const bankText = (banks, id) => { const b = (banks || []).find(x => String(x.bankId) === String(id)); return b ? `${b.bankName} — A/c ${b.accountNumber}` : ''; };

/* one row per leaf (and per cheque payment that is in no book) */
function leaves({ books, banks, pays }) {
  const use = chequeUse(pays), out = [], seen = new Set();
  books.forEach(b => {
    for (let x = chqNum(b.from); x <= chqNum(b.to); x += 1) {
      const key = `${b.bankId}|${x}`, ps = use.get(key) || [], c = (b.cancelled || {})[String(x)];
      seen.add(key);
      out.push({ key: `${b.id}-${x}`, n: x, no: chqPad(x, b.from), book: b, bankId: b.bankId, bank: bankText(banks, b.bankId) || b.bankName || '—', p: ps[0] || null, dup: ps.length > 1 ? ps : null, cancel: c || null,
        st: ps.length ? 'issued' : c ? 'cancelled' : 'unused' });
    }
  });
  pays.filter(isChequePay).forEach(p => {
    const key = `${p.bankId}|${chqNum(p.referenceNo)}`;
    if (seen.has(key)) return; seen.add(key);
    out.push({ key: `p-${p.paymentId}`, n: chqNum(p.referenceNo), no: String(p.referenceNo).trim(), book: null, bankId: p.bankId, bank: bankText(banks, p.bankId) || '—', p, st: 'nobook' });
  });
  return out.sort((a, b) => a.bank.localeCompare(b.bank) || a.n - b.n);
}
const payTo = p => (p ? p.entityName || p.party || '—' : '');
const payDate = p => (p ? p.transactionDate || p.date : '');

function Register({ data, user, slot, companyId, company, onChanged }) {
  const [q, setQ] = useState('');
  const [bank, setBank] = useState('');
  const [st, setSt] = useState('');
  const [selKey, setSelKey] = useState(null);
  const [ask, setAsk] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useClearSel(ask ? null : selKey, setSelKey, '.sb-t tbody tr, .sb-tools, .sb-ask');
  const all = useMemo(() => (data ? leaves(data) : []), [data]);
  const w = words(q);
  const list = useMemo(() => all.filter(r => (!bank || String(r.bankId) === bank) && (!st || r.st === st || (st === 'issued' && r.st === 'nobook'))
    && hit(`${r.no} ${r.n} ${r.bank} ${r.book ? r.book.bookNo : ''} ${payTo(r.p)} ${r.p ? r.p.paymentId : ''} ${r.p ? r.p.amount : ''} ${r.cancel ? r.cancel.reason : ''} ${ST[r.st][0]}`, w)), [all, bank, st, w.join(' ')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list.find(r => r.key === selKey) || null;
  const canEdit = can(user, 'accBank', 'edit') || can(user, 'accBank', 'create');
  const banksUsed = useMemo(() => [...new Map(all.map(r => [String(r.bankId), r.bank])).entries()], [all]);
  const cnt = k => all.filter(r => r.st === k || (k === 'issued' && r.st === 'nobook')).length;
  const issuedAmt = all.filter(r => r.p).reduce((t, r) => t + (Number(r.p.amount) || 0), 0);
  const cancel = async (r, undo) => {
    setBusy(true);
    try {
      await axios.post(`/api/accounts/cheque-books/${r.book.id}/cancel`, { companyId, no: r.no, reason: reason.trim(), undo: !!undo }, { params: { companyId } });
      setAsk(null); setReason(''); onChanged(undo ? `Cheque ${r.no} is unused again.` : `Cheque ${r.no} cancelled.`);
    } catch (e) { onChanged(e.response?.data?.error || 'Could not change the cheque.'); } finally { setBusy(false); }
  };
  const heads = ['Bank', 'Book', 'Cheque No.', 'Status', 'Date', 'Paid to', 'Payment No.', 'Amount ₹', 'Payment status', 'Remarks'];
  const rowOf = r => [r.bank, r.book ? r.book.bookNo || r.book.id : '—', r.no, ST[r.st][0], dmy(payDate(r.p)), payTo(r.p), r.p ? String(r.p.paymentId) : '', r.p ? amt(r.p.amount) : '',
    r.p ? PAY_ST[r.p.status] || r.p.status || '' : '', r.cancel ? `Cancelled${r.cancel.reason ? `: ${r.cancel.reason}` : ''}` : r.dup ? `Used ${r.dup.length} times: ${r.dup.map(x => x.paymentId).join(', ')}` : r.p ? r.p.notes || r.p.purpose || '' : ''];
  const filter = [bank ? bankText(data?.banks, bank) : 'All banks', st ? ST[st][0] : 'All cheques', q ? `"${q}"` : ''].filter(Boolean).join(' · ');
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search cheque no., party, payment no…" aria-label="Search cheques" style={{ width: 210 }} />
        <select className="sb-search" style={{ width: 200 }} value={bank} onChange={e => setBank(e.target.value)} aria-label="Bank"><option value="">All banks</option>{banksUsed.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="sb-search" style={{ width: 120 }} value={st} onChange={e => setSt(e.target.value)} aria-label="Status"><option value="">All cheques</option><option value="issued">Issued</option><option value="unused">Unused</option><option value="cancelled">Cancelled</option></select>
        <button type="button" className="sb-tbtn" disabled={!list.length} onClick={() => printDepList({ title: 'CHEQUE REGISTER', company, user, filter, total: list.filter(r => r.p).reduce((t, r) => t + (Number(r.p.amount) || 0), 0), heads, rows: list.map(rowOf) })}><Svg name="file" size={13} />Print</button>
        <button type="button" className="sb-tbtn" disabled={!list.length} onClick={() => {
          const ws = XLSX.utils.aoa_to_sheet([heads, ...list.map(r => { const x = rowOf(r); x[7] = r.p ? Number(r.p.amount) || 0 : ''; return x; })]);
          ws['!cols'] = heads.map(h => ({ wch: /Bank|Paid to|Remarks/.test(h) ? 30 : 13 }));
          const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Cheques'); XLSX.writeFile(wb, `Cheque_register_${today()}.xlsx`);
        }}><Svg name="arrow" size={13} />Excel</button>
        <div className="sb-tools">
          <span className="sb-picked">{sel ? <>Cheque <b>{sel.no}</b></> : 'Select a cheque'}</span>
          {canEdit && (sel && sel.st === 'cancelled'
            ? <button type="button" className="sb-tbtn" disabled={busy} onClick={() => cancel(sel, true)}><Svg name="refresh" size={13} />Undo cancel</button>
            : <button type="button" className="sb-tbtn del" disabled={!sel || sel.st !== 'unused'} title={sel && sel.st !== 'unused' ? 'Only an unused cheque can be cancelled' : ''} onClick={() => { setReason(''); setAsk(sel); }}><Svg name="x" size={13} />Cancel cheque</button>)}
        </div>
      </>, slot)}
      {ask && <div className="sb-ask" role="alertdialog" aria-label="Cancel cheque"><span><b>Cancel cheque {ask.no}</b> ({ask.bank}) — reason:</span>
        <input value={reason} onChange={e => setReason(e.target.value)} onKeyDown={e => e.key === 'Enter' && cancel(ask)} autoFocus placeholder="Spoilt / torn / signature mistake…" style={{ width: 240, height: 28, border: '1px solid #C9D7DA', borderRadius: 4, padding: '0 8px' }} aria-label="Reason" />
        <button type="button" className="sb-abtn" onClick={() => setAsk(null)} disabled={busy}>Keep</button><button type="button" className="sb-abtn danger" onClick={() => cancel(ask)} disabled={busy}>{busy ? 'Saving…' : 'Cancel cheque'}</button></div>}
      <div className="ac-sum">
        <div>Cheque leaves<b>{all.filter(r => r.book).length}</b></div>
        <div>Issued<b style={{ color: '#175CD3' }}>{cnt('issued')} · ₹ {amt(issuedAmt)}</b></div>
        <div>Unused<b style={{ color: '#067647' }}>{cnt('unused')}</b></div>
        <div>Cancelled<b style={{ color: '#B42318' }}>{cnt('cancelled')}</b></div>
        <div>Issued without a book<b style={{ color: '#B54708' }}>{all.filter(r => r.st === 'nobook').length}</b></div>
      </div>
      <div className="sb-list">
        <table className="sb-t px acx">
          <colgroup>{[3, 15, 6, 8, 9, 7, 17, 7, 9, 8, 11].map((x, i) => <col key={i} style={{ width: `${x}%` }} />)}</colgroup>
          <thead><tr><th className="r">Sr</th><th>Bank</th><th>Book</th><th>Cheque No.</th><th>Status</th><th>Date</th><th>Paid to</th><th>Payment No.</th><th className="r">Amount ₹</th><th>Payment status</th><th>Remarks</th></tr></thead>
          <tbody>
            {data === null ? <tr><td colSpan={11} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={11} className="sb-empty">{all.length ? 'Nothing matches.' : 'No cheque book yet — add one in the “Cheque books” tab.'}</td></tr>
                : list.slice(0, 3000).map((r, i) => { const [l, bg, fg] = ST[r.st]; return (
                  <tr key={r.key} className={selKey === r.key ? 'sel' : ''} onClick={() => setSelKey(r.key)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td>
                    <td title={r.bank}>{r.bank}</td>
                    <td>{r.book ? r.book.bookNo || r.book.id : '—'}</td>
                    <td className="mono b">{r.no}</td>
                    <td><span className="ac-pill" style={{ background: bg, color: fg }}>{l}</span></td>
                    <td className="d">{r.p ? dmy(payDate(r.p)) : r.cancel ? dmy(r.cancel.at) : '—'}</td>
                    <td className="b" title={payTo(r.p)}>{r.p ? payTo(r.p) : '—'}</td>
                    <td className="mono">{r.p ? r.p.paymentId : '—'}</td>
                    <td className="r d">{r.p ? amt(r.p.amount) : '—'}</td>
                    <td>{r.p ? PAY_ST[r.p.status] || r.p.status || '—' : '—'}</td>
                    <td title={rowOf(r)[9]} style={{ color: r.dup ? '#B42318' : undefined }}>{rowOf(r)[9] || '—'}</td>
                  </tr>); })}
            {list.length > 3000 && <tr><td colSpan={11} className="sb-empty">Showing the first 3000 — pick a bank or a status to see the rest.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Books({ data, user, slot, companyId, company, onChanged }) {
  const [selId, setSelId] = useState(null);
  const [form, setForm] = useState(null);   // {} new / book being edited
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  useClearSel(ask || form ? null : selId, setSelId, '.sb-t tbody tr, .sb-tools, .sb-ask, .cq-back');
  const books = data ? data.books : null;
  const use = useMemo(() => (data ? chequeUse(data.pays) : new Map()), [data]);
  const rows = useMemo(() => (books || []).map(b => {
    const total = chqNum(b.to) - chqNum(b.from) + 1;
    let issued = 0;
    for (let x = chqNum(b.from); x <= chqNum(b.to); x += 1) if (use.has(`${b.bankId}|${x}`)) issued += 1;
    const cancelled = Object.keys(b.cancelled || {}).length;
    const free = total - issued - cancelled;
    let next = '';
    for (let x = chqNum(b.from); x <= chqNum(b.to); x += 1) if (!use.has(`${b.bankId}|${x}`) && !(b.cancelled || {})[String(x)]) { next = chqPad(x, b.from); break; }
    return { b, bank: bankText(data.banks, b.bankId) || b.bankName || '—', total, issued, cancelled, free, next };
  }).sort((a, b) => a.bank.localeCompare(b.bank) || chqNum(a.b.from) - chqNum(b.b.from)), [books, use, data]);
  const sel = rows.find(r => r.b.id === selId) || null;
  const canAdd = can(user, 'accBank', 'create') || can(user, 'accBank', 'edit'), canDel = can(user, 'accBank', 'delete');
  const del = async r => {
    setBusy(true);
    try { await axios.delete(`/api/accounts/cheque-books/${r.b.id}`, { params: { companyId } }); setAsk(null); setSelId(null); onChanged(`Cheque book ${r.b.bookNo || r.b.id} removed.`); }
    catch (e) { onChanged(e.response?.data?.error || 'Could not remove it.'); } finally { setBusy(false); }
  };
  return (
    <>
      {slot && createPortal(<>
        {canAdd && <button type="button" className="sb-tbtn" onClick={() => setForm({})}><Svg name="plus" size={13} />Add cheque book</button>}
        <button type="button" className="sb-tbtn" disabled={!rows.length} onClick={() => printDepList({ title: 'CHEQUE BOOKS', company, user, filter: 'All banks',
          heads: ['Bank', 'Book No.', 'From', 'To', 'Leaves', 'Issued', 'Cancelled', 'Unused', 'Next cheque', 'Received on'],
          rows: rows.map(r => [r.bank, r.b.bookNo || r.b.id, r.b.from, r.b.to, r.total, r.issued, r.cancelled, r.free, r.next || '—', dmy(r.b.receivedOn)]) })}><Svg name="file" size={13} />Print</button>
        <div className="sb-tools">
          <span className="sb-picked">{sel ? <>Book <b>{sel.b.bookNo || sel.b.id}</b></> : 'Select a cheque book'}</span>
          {canAdd && <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => setForm(sel.b)}><Svg name="settings" size={13} />Edit</button>}
          {canDel && <button type="button" className="sb-tbtn del" disabled={!sel || sel.issued > 0} title={sel && sel.issued ? 'Cheques of this book are already issued' : ''} onClick={() => setAsk(sel)}><Svg name="x" size={13} />Remove</button>}
        </div>
      </>, slot)}
      {ask && <div className="sb-ask" role="alertdialog" aria-label="Confirm remove"><span><b>Remove cheque book {ask.b.bookNo || ask.b.id}</b> ({ask.b.from}–{ask.b.to})?</span>
        <button type="button" className="sb-abtn" onClick={() => setAsk(null)} disabled={busy}>Keep</button><button type="button" className="sb-abtn danger" onClick={() => del(ask)} disabled={busy}>{busy ? 'Removing…' : 'Yes, remove'}</button></div>}
      <div className="sb-list">
        <table className="sb-t px acx">
          <colgroup>{[3, 22, 9, 9, 9, 7, 7, 7, 7, 10, 10].map((x, i) => <col key={i} style={{ width: `${x}%` }} />)}</colgroup>
          <thead><tr><th className="r">Sr</th><th>Bank account</th><th>Book No.</th><th>From</th><th>To</th><th className="r">Leaves</th><th className="r">Issued</th><th className="r">Cancelled</th><th className="r">Unused</th><th>Next cheque</th><th>Received on</th></tr></thead>
          <tbody>
            {books === null ? <tr><td colSpan={11} className="sb-empty">Loading…</td></tr>
              : !rows.length ? <tr><td colSpan={11} className="sb-empty">No cheque book yet — click “Add cheque book”.</td></tr>
                : rows.map((r, i) => (
                  <tr key={r.b.id} className={selId === r.b.id ? 'sel' : ''} onClick={() => setSelId(r.b.id)} onDoubleClick={() => canAdd && setForm(r.b)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td>
                    <td className="b" title={r.bank}>{r.bank}{r.b.remarks && <span className="sm">{r.b.remarks}</span>}</td>
                    <td className="mono">{r.b.bookNo || '—'}</td>
                    <td className="mono">{r.b.from}</td>
                    <td className="mono">{r.b.to}</td>
                    <td className="r">{r.total}</td>
                    <td className="r">{r.issued}<div className="cq-bar" title={`${r.issued + r.cancelled} of ${r.total} used`}><i style={{ width: `${Math.round((r.issued + r.cancelled) * 100 / r.total)}%` }} /></div></td>
                    <td className="r">{r.cancelled || '—'}</td>
                    <td className="r b" style={{ color: r.free <= 5 ? '#B42318' : '#067647' }}>{r.free}</td>
                    <td className="mono b">{r.next || <span style={{ color: '#B42318' }}>Finished</span>}</td>
                    <td className="d">{dmy(r.b.receivedOn) || '—'}</td>
                  </tr>))}
          </tbody>
        </table>
      </div>
      {form && <BookForm book={form} banks={data ? data.banks : []} companyId={companyId} onCancel={() => setForm(null)} onSaved={t => { setForm(null); onChanged(t); }} />}
    </>
  );
}

function BookForm({ book: e0, banks, companyId, onCancel, onSaved }) {
  const [v, setV] = useState({ bankId: e0.bankId ? String(e0.bankId) : (banks.length === 1 ? String(banks[0].bankId) : ''), bookNo: e0.bookNo || '', from: e0.from || '', to: e0.to || '', receivedOn: e0.receivedOn || today(), remarks: e0.remarks || '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = k => e => { const x = e.target.value; setV(o => ({ ...o, [k]: x })); setErr(''); };
  const leavesN = chqNum(v.to) - chqNum(v.from) + 1;
  const save = async () => {
    if (!v.bankId) return setErr('Pick the bank account.');
    if (!Number.isFinite(chqNum(v.from)) || !Number.isFinite(chqNum(v.to))) return setErr('Enter the first and the last cheque no.');
    setBusy(true);
    const body = { companyId, ...v, bankName: bankText(banks, v.bankId) };
    try {
      if (e0.id) await axios.put(`/api/accounts/cheque-books/${e0.id}`, body, { params: { companyId } });
      else await axios.post('/api/accounts/cheque-books', body, { params: { companyId } });
      onSaved(`${e0.id ? 'Updated' : 'Added'} cheque book ${v.bookNo || ''} — cheques ${v.from} to ${v.to}.`);
    } catch (e) { setErr(e.response?.data?.error || 'Could not save the cheque book.'); setBusy(false); }
  };
  return createPortal(
    <div className="cq-back" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div className="cq-box" role="dialog" aria-modal="true" aria-label="Cheque book" onKeyDown={e => { if (e.key === 'Escape' && !busy) onCancel(); }}>
        <h2>{e0.id ? `Edit cheque book ${e0.bookNo || e0.id}` : 'Add cheque book'}</h2>
        <table className="sf-kv"><tbody>
          <tr><th>Bank account <i>*</i></th><td><select value={v.bankId} onChange={set('bankId')} autoFocus>
            <option value="">Choose our bank account…</option>{banks.filter(b => b.status !== 'inactive').map(b => <option key={b.bankId} value={String(b.bankId)}>{b.bankName} — A/c {b.accountNumber}</option>)}</select></td></tr>
          <tr><th>Book No.</th><td><input value={v.bookNo} onChange={set('bookNo')} className="mono" placeholder="As printed on the cover (optional)" /></td></tr>
          <tr><th>First cheque no. <i>*</i></th><td><input value={v.from} onChange={set('from')} className="mono" inputMode="numeric" placeholder="e.g. 000101" /></td></tr>
          <tr><th>Last cheque no. <i>*</i></th><td><input value={v.to} onChange={set('to')} className="mono" inputMode="numeric" placeholder="e.g. 000150" />
            {leavesN > 0 && <div style={{ fontSize: 11, color: '#667085', marginTop: 3 }}>{leavesN} cheque{leavesN === 1 ? '' : 's'} in this book</div>}</td></tr>
          <tr><th>Received on</th><td><input type="date" value={v.receivedOn} onChange={set('receivedOn')} /></td></tr>
          <tr><th>Remarks</th><td><input value={v.remarks} onChange={set('remarks')} placeholder="Optional" /></td></tr>
        </tbody></table>
        {err && <div className="sf-msg err" role="alert" style={{ margin: '0 16px 8px' }}>{err}</div>}
        <div className="ft"><button type="button" className="sf-b ghost" onClick={onCancel} disabled={busy}>Cancel</button><button type="button" className="sf-b pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </div>
    </div>, document.body);
}

