/* Beta — Account › Ledger: every party / account ledger the same as the classic General Ledger
 * (/api/accounts/ledger) — group filter, search, cleared ledgers, each ledger's statement — and the
 * classic Ledger Statement print (one page per ledger) / summary print, shown in the print preview. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { Svg } from '../../components/ui/Icon';
import { CSS as SALES_CSS } from './BetaSales';
import { PX_CSS } from './BetaPurchaseParts';
import { ACC_CSS } from './BetaAccKit';
import { BK_CSS } from './BetaBooksLib';
import { previewHtml } from './printKit';
import {
  classify, ALL_GROUPS, balanceStatus, srcLabel, printNarration, fmtD,
  ledgerStatementsHtml, ledgerSummaryHtml, withPrintDetails,
} from '../account/ledger/View';

const amt = v => (parseFloat(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* every ledger of the books (Books → Ledger) that this list does not have yet — Sales, Purchase, GST, Round Off,
   employees, expense heads … — added from the posted books, so both screens show the same ledgers.
   Banks are not added again (they are here as "Bank - …"). */
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const SRC = { Sales: 'sales-bill', Purchase: 'purchase-bill', Receipt: 'receipt', Payment: 'payment', 'Credit Note': 'credit-note', 'Debit Note': 'debit-note', Expense: 'expense', Payroll: 'payroll' };
const PTYPE = { client: 'client', vendor: 'vendor', employee: 'employee', bank: 'bank', cash: 'bank' };
function fromBooks(list, books) {
  if (!books || !Array.isArray(books.ledgers)) return list;
  const have = new Set();
  list.forEach(l => { have.add(norm(l.ledger)); if (l.bankType || l.partyType === 'bank') have.add(norm(String(l.ledger).replace(/^bank\s*-\s*/i, ''))); });
  const byLed = {};
  (books.postings || []).forEach(p => { (byLed[p.led] = byLed[p.led] || []).push(p); });
  const extra = [];
  books.ledgers.forEach(b => {
    const ps = byLed[b.name] || [];
    if (!ps.length) return;
    if (have.has(norm(b.name)) || ((b.kind === 'bank' || b.kind === 'cash') && have.has(norm(String(b.name).replace(/\s*·\s*\d+$/, ''))))) return;
    const entries = ps.map(p => ({ date: p.date, narration: p.narr || '', refNo: p.no || '', debit: n(p.dr), credit: n(p.cr), source: SRC[p.vt] || 'journal',
      against: p.other || '', mode: p.mode || '', vendorBillNo: p.ref || '', fileNo: '', status: 'posted', fromBooks: true }));
    const dr = entries.reduce((t, e) => t + e.debit, 0), cr = entries.reduce((t, e) => t + e.credit, 0);
    extra.push({ ledger: b.name, totalDebit: dr, totalCredit: cr, balance: +(n(b.opening) + dr - cr).toFixed(2), entries,
      partyType: PTYPE[b.kind] || null, fromBooks: true, party: b.gstin || b.phone ? { gstin: b.gstin || '', mobile: b.phone || '', city: b.city || '', state: b.state || '' } : undefined });
  });
  return [...list, ...extra.sort((x, y) => x.ledger.localeCompare(y.ledger))];
}
const n = v => parseFloat(v) || 0;
/* the summary print in the Beta colours (teal) instead of the classic blue */
const TEAL_MAP = { '#133d80': '#03444f', '#e0e7ff': '#D4EBEE', '#c7d2fe': '#A9CDD2', '#f0f4ff': '#F0F7F7', '#1e40af': '#03444f', '#7c3aed': '#0E7490', '#6d28d9': '#0E7490' };
const toTeal = html => html.replace(/#(133d80|e0e7ff|c7d2fe|f0f4ff|1e40af|7c3aed|6d28d9)\b/gi, m => TEAL_MAP[m.toLowerCase()] || m);

const CSS = `
.al-pills { display:flex; gap:6px; padding:6px 12px; flex-wrap:wrap; align-items:center; background:#fff; border-bottom:1px solid #DCE6E8; flex-shrink:0; }
.al-pill { display:inline-flex; align-items:center; gap:5px; padding:2px 10px; border-radius:20px; border:1px solid #DCE6E8; background:#fff; color:#344054; font-size:11.5px; cursor:pointer; }
.al-pill .d { width:6px; height:6px; border-radius:50%; background:#D0D5DD; }
.al-pill .c { background:#EAECF0; color:#475467; border-radius:10px; padding:0 5px; font-size:10px; font-weight:700; }
.al-pill.on { font-weight:700; background:#E1EFF0; color:#03444f; border-color:#03444f; }
.al-pill.on .d { background:#03444f; } .al-pill.on .c { background:#03444f; color:#fff; }
.al-grp { display:inline-block; background:#EEF4F4; color:#03444f; border-radius:4px; padding:1px 7px; font-size:10.5px; font-weight:600; }
/* thin black lines between the columns — the same as the other lists */
.al .bk td { border-right:1px solid #000; }
.al .bk td.ck, .al .bk th.ck { width:34px; text-align:center; }
.al .bk td.ck input, .al .bk th.ck input { width:14px; height:14px; cursor:pointer; accent-color:#03444f; }
.al .bk tr.l.on td { background:#EAF4F5; }
.al-st { display:inline-block; padding:1px 8px; border-radius:4px; border:1px solid; font-size:10.5px; font-weight:700; }
.al-pend { display:inline-block; margin-right:5px; padding:1px 6px; border-radius:3px; background:#B54708; color:#fff; font-size:9.5px; font-weight:800; }
.al-x > td { padding:0 !important; height:auto !important; white-space:normal !important; max-width:none !important; background:#F7FAFA; border-right:0 !important; }
.al-xin { padding:10px 14px 14px 46px; }
.al-xh { display:flex; align-items:center; gap:12px; margin-bottom:6px; font-size:11.5px; color:#344054; }
.al-xh b.t { font-size:11px; text-transform:uppercase; letter-spacing:.4px; color:#03444f; }
.al-xh .grow { flex:1; }
.al-xt { width:100%; border-collapse:collapse; font-size:11.5px; background:#fff; }
.al-xt th { background:#D4EBEE; color:#000; font-weight:700; padding:5px 8px; border:1px solid #A9CDD2; text-align:left; white-space:nowrap; }
.al-xt td { padding:4px 8px; border-left:1px solid #000; border-right:1px solid #000; border-bottom:1px solid #EDF2F3; vertical-align:top; }
.al-xt .r { text-align:right; white-space:nowrap; } .al-xt th.r { text-align:right; } .al-xt .c { text-align:center; }
.al-xt tfoot td { background:#E6F2F3; font-weight:800; color:#03444f; border:1px solid #A9CDD2; }
.al-src { display:inline-block; padding:0 6px; border-radius:3px; background:#EEF4F4; color:#03444f; font-size:10px; font-weight:700; white-space:nowrap; }
`;

export default function BetaAccLedger() {
  const { selectedCompany: company } = useCompany() || {};
  const { user } = useAuth() || {};
  const cid = company?.companyId;
  const [slot, setSlot] = useState(null);
  const [ledgers, setLedgers] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('All');
  const [cleared, setCleared] = useState(false);
  const [open, setOpen] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!cid) return;
    setErr(''); setLedgers(null);
    try {
      const [{ data }, books] = await Promise.all([axios.get('/api/accounts/ledger', { params: { companyId: cid } }),
        axios.get('/api/books', { params: { companyId: cid } }).then(r => r.data).catch(() => null)]);
      setLedgers(fromBooks(Array.isArray(data) ? data : [], books)); setSel(new Set());
    } catch (e) { setErr(e.response?.data?.error || 'Could not load the ledgers.'); setLedgers([]); }
  }, [cid]);
  useEffect(() => { load(); }, [load]);

  const all = useMemo(() => (ledgers || []).map(l => ({ ...l, group: classify(l.ledger, l.partyType) })), [ledgers]);
  const base = useMemo(() => (cleared ? all : all.filter(l => l.bankType || n(l.balance) !== 0)), [all, cleared]);
  const rows = useMemo(() => {
    const w = q.trim().toLowerCase();
    let list = w ? all : base;   // a search looks at every ledger, cleared ones too
    if (group !== 'All') list = list.filter(l => l.group === group);
    if (w) list = list.filter(l => `${l.ledger} ${l.party?.gstin || ''}`.toLowerCase().includes(w));
    return list;
  }, [all, base, group, q]);
  const tot = useMemo(() => rows.reduce((t, l) => ({ dr: t.dr + n(l.totalDebit), cr: t.cr + n(l.totalCredit), en: t.en + (l.entries || []).length }), { dr: 0, cr: 0, en: 0 }), [rows]);

  const toggle = name => setSel(s => { const x = new Set(s); if (x.has(name)) x.delete(name); else x.add(name); return x; });
  const allOn = rows.length > 0 && rows.every(l => sel.has(l.ledger));
  const picked = all.filter(l => sel.has(l.ledger));

  const printStatements = async list => {
    if (!list.length) return;
    setBusy(true);
    try {
      const full = await withPrintDetails(list, cid);
      previewHtml(ledgerStatementsHtml(full, company, user, { button: false }), list.length === 1 ? `Ledger — ${list[0].ledger}` : `Ledger Statements (${list.length})`);
    } finally { setBusy(false); }
  };
  const printSummary = list => previewHtml(toTeal(ledgerSummaryHtml(list, company, user, { button: false })), `Ledger Summary (${list.length})`);

  return (
    <div className="sb al">
      <style>{SALES_CSS + PX_CSS + ACC_CSS + BK_CSS + CSS}</style>
      <div className="sb-tabs" role="tablist">
        <button type="button" role="tab" aria-selected="true" className="sb-tab on">Ledger</button>
        <div className="sb-slot" ref={setSlot} />
      </div>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search ledger, GSTIN…" aria-label="Search ledgers" />
        <div className="sb-tools">
          <span className="sb-picked">{sel.size ? <b>{sel.size} selected</b> : 'Tick ledgers to print'}</span>
          <button type="button" className="sb-tbtn" disabled={!sel.size || busy} onClick={() => printStatements(picked)}><Svg name="file" size={13} />{busy ? 'Preparing…' : 'Print Ledger'}</button>
          <button type="button" className="sb-tbtn" disabled={!rows.length} onClick={() => printSummary(sel.size ? picked : rows)}><Svg name="file" size={13} />Print Summary{sel.size ? '' : ` (${rows.length})`}</button>
          {sel.size > 0 && <button type="button" className="sb-tbtn" onClick={() => setSel(new Set())}>Clear</button>}
          <button type="button" className="sb-tbtn" onClick={load} title="Refresh" aria-label="Refresh"><Svg name="refresh" size={13} /></button>
        </div>
      </>, slot)}
      {err && <div className="bk-info">{err}</div>}
      <div className="bk-bar">
        <div className="ac-sum"><div>Ledgers<b>{rows.length}</b></div><div>Total Dr ₹<b>{amt(tot.dr)}</b></div><div>Total Cr ₹<b>{amt(tot.cr)}</b></div><div>Entries<b>{tot.en}</b></div></div>
        <label><input type="checkbox" checked={cleared} onChange={e => setCleared(e.target.checked)} />Show cleared (no dues) ledgers</label>
      </div>
      <div className="al-pills" role="group" aria-label="Ledger group">
        {ALL_GROUPS.map(g => {
          const c = g === 'All' ? base.length : base.filter(l => l.group === g).length;
          if (!c && g !== 'All') return null;
          const on = group === g;
          return (
            <button key={g} type="button" className={`al-pill${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setGroup(g)}>
              {g !== 'All' && <span className="d" />}{g}<span className="c">{c}</span>
            </button>
          );
        })}
      </div>
      <div className="bk-wrap">
        <table className="bk">
          <colgroup><col style={{ width: 34 }} /><col /><col style={{ width: 130 }} /><col style={{ width: 130 }} /><col style={{ width: 130 }} /><col style={{ width: 140 }} /><col style={{ width: 190 }} /><col style={{ width: 70 }} /></colgroup>
          <thead><tr>
            <th className="ck"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(rows.map(l => l.ledger)))} aria-label="Select all ledgers" /></th>
            <th>Ledger / Account Name</th><th>Group</th><th className="r">Total Debit (₹)</th><th className="r">Total Credit (₹)</th><th className="r">Balance (₹)</th><th className="r">Status</th><th className="c">Entries</th>
          </tr></thead>
          <tbody>
            {ledgers === null ? <tr><td colSpan={8} className="sb-empty">Loading ledgers…</td></tr>
              : !rows.length ? <tr><td colSpan={8} className="sb-empty">No ledgers found.</td></tr>
              : rows.map(l => {
                const isOpen = open === l.ledger, bal = Math.abs(n(l.balance)), st = balanceStatus(l.partyType, l.balance, l.bankType);
                const pending = !l.bankType && bal > 0 && ((l.partyType === 'client' && n(l.balance) > 0) || (l.partyType === 'vendor' && n(l.balance) < 0));
                return (
                  <React.Fragment key={l.ledger}>
                    <tr className={`l${sel.has(l.ledger) ? ' on' : ''}${isOpen ? ' sel' : ''}`} onClick={() => setOpen(isOpen ? null : l.ledger)} title="Click to see the statement">
                      <td className="ck" onClick={e => e.stopPropagation()}><input type="checkbox" checked={sel.has(l.ledger)} onChange={() => toggle(l.ledger)} aria-label={`Select ${l.ledger}`} /></td>
                      <td><b>{l.ledger}</b>
                        {l.bankType && l.accountNumber && <span className="mut"> · ••{String(l.accountNumber).slice(-4)}</span>}</td>
                      <td><span className="al-grp">{l.group}</span></td>
                      <td className="r">{n(l.totalDebit) > 0 ? amt(l.totalDebit) : <span className="mut">—</span>}</td>
                      <td className="r">{n(l.totalCredit) > 0 ? amt(l.totalCredit) : <span className="mut">—</span>}</td>
                      <td className="r"><b>{l.bankType && l.currentBalance !== undefined ? amt(l.currentBalance) : bal === 0 ? 'Nil' : `${amt(bal)} ${n(l.balance) >= 0 ? 'Dr' : 'Cr'}`}</b></td>
                      <td className="r">{pending && <span className="al-pend">PENDING</span>}<span className="al-st" style={{ background: st.bg, color: st.color, borderColor: st.border }}>{st.label}</span></td>
                      <td className="c">{(l.entries || []).length}</td>
                    </tr>
                    {isOpen && <tr className="al-x"><td colSpan={8}><Statement l={l} busy={busy} onPrint={() => printStatements([l])} /></td></tr>}
                  </React.Fragment>
                );
              })}
          </tbody>
          {rows.length > 0 && <tfoot><tr><td /><td>Total — {rows.length} ledger{rows.length === 1 ? '' : 's'}</td><td /><td className="r">{amt(tot.dr)}</td><td className="r">{amt(tot.cr)}</td><td /><td /><td className="c">{tot.en}</td></tr></tfoot>}
        </table>
      </div>
    </div>
  );
}

/* one ledger's statement — the same columns, opening balance and narration as the printed statement */
function Statement({ l, busy, onPrint }) {
  const ents = (l.entries || []).slice().sort((x, y) => new Date(x.date) - new Date(y.date));
  const opening = +(n(l.balance) - ents.reduce((t, e) => t + n(e.debit) - n(e.credit), 0)).toFixed(2);
  const sumDr = ents.reduce((t, e) => t + n(e.debit), 0), sumCr = ents.reduce((t, e) => t + n(e.credit), 0);
  let run = opening;
  return (
    <div className="al-xin">
      <div className="al-xh">
        <b className="t">All transactions — {ents.length}</b>
        {l.bankType && l.openingBalance !== undefined && <span>Opening ₹<b>{amt(l.openingBalance)}</b> · Current ₹<b>{amt(l.currentBalance)}</b></span>}
        <span className="grow" />
        <button type="button" className="sb-tbtn" disabled={busy} onClick={onPrint}><Svg name="file" size={13} />Print this ledger</button>
      </div>
      {!ents.length ? <div className="mut" style={{ fontSize: 12, fontStyle: 'italic' }}>No transactions recorded for this ledger.</div> : (
        <table className="al-xt">
          <thead><tr><th className="c" style={{ width: 44 }}>Sr No.</th><th style={{ width: 86 }}>Date</th><th style={{ width: 120 }}>File No.</th><th>Narration / Description</th><th style={{ width: 110 }}>Transaction Type</th>
            <th className="r" style={{ width: 110 }}>Debit (₹)</th><th className="r" style={{ width: 110 }}>Credit (₹)</th><th className="r" style={{ width: 130 }}>Closing Bal. (₹)</th></tr></thead>
          <tbody>
            <tr><td /><td>{fmtD(ents[0].date)}</td><td /><td><b>Opening Balance</b></td><td /><td /><td /><td className="r"><b>{amt(Math.abs(opening))} {opening >= 0 ? 'Dr' : 'Cr'}</b></td></tr>
            {ents.map((e, i) => {
              run += n(e.debit) - n(e.credit);
              return (
                <tr key={i}>
                  <td className="c">{i + 1}</td><td>{fmtD(e.date)}</td><td>{e.fileNo || '—'}</td><td>{printNarration(e)}</td>
                  <td><span className="al-src">{srcLabel(e.source)}</span></td>
                  <td className="r">{n(e.debit) > 0 ? amt(e.debit) : ''}</td><td className="r">{n(e.credit) > 0 ? amt(e.credit) : ''}</td>
                  <td className="r">{amt(Math.abs(run))} {run >= 0 ? 'Dr' : 'Cr'}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr><td colSpan={5} className="r">Total ({ents.length} transaction{ents.length === 1 ? '' : 's'})</td><td className="r">{amt(sumDr)}</td><td className="r">{amt(sumCr)}</td>
            <td className="r">{amt(Math.abs(n(l.balance)))} {n(l.balance) >= 0 ? 'Dr' : 'Cr'}</td></tr></tfoot>
        </table>
      )}
    </div>
  );
}
