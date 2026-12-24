/* Notification panel (Beta top bar bell): every entry made, edited, deleted, approved or rejected in the company —
 * date & time, what (transaction type + no. / ID), client / vendor, amount and who entered it.
 * Reads /api/activity (written by the server for every save), checks again every 30 seconds.
 * "New" = entries by other people since this user last opened the panel (kept in this browser). */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { currentPath } from '../../erpRouter';
import { Svg } from '../ui/Icon';

const TEAL = '#03444f';
export const ACT = {   // action → badge colours (always shown with the word)
  Created: ['#E0F2F4', '#03444f'], Edited: ['#EEF4FF', '#3538CD'], Deleted: ['#FEE4E2', '#B42318'],
  Approved: ['#DCFAE6', '#067647'], 'Changed & sent again for approval': ['#FEF0C7', '#B54708'], Rejected: ['#FEE4E2', '#B42318'], Cancelled: ['#F2F4F7', '#475467'], 'Sent for approval': ['#FEF0C7', '#B54708'],
};
export const actKey = a => (/^Created/.test(a) ? 'Created' : a);
export const PATH = {
  'Sales Order': '/beta/order', 'Purchase Order': '/beta/po?tab=list', 'Sales Bill': '/beta/sales?tab=list', 'Purchase Bill': '/beta/purchase-bill',
  'Delivery Challan': '/beta/delivery-challan', 'Proforma Invoice': '/beta/proforma', 'GRN (Material Receipt)': '/beta/grn', 'Return Note': '/beta/return-note',
  'Return to Vendor': '/beta/return-vendor', 'BG / Deposit': '/beta/bank-guarantee', Client: '/beta/client', Vendor: '/beta/vendor',
  Receipt: '/beta/account/receipt?tab=list', Payment: '/beta/account/payment?tab=list', 'Credit Note': '/beta/account/credit-note', 'Debit Note': '/beta/account/debit-note',
  Journal: '/beta/account/journal', Expense: '/beta/account/expense',
};
export const GROUP = {
  Sales: ['Sales Order', 'Sales Bill', 'Delivery Challan', 'Proforma Invoice', 'Return Note', 'BG / Deposit'],
  Purchase: ['Purchase Order', 'Purchase Bill', 'GRN (Material Receipt)', 'Return to Vendor'],
  Accounts: ['Receipt', 'Payment', 'Credit Note', 'Debit Note', 'Journal', 'Expense'],
  Masters: ['Client', 'Vendor'],
};
const TABS = ['All', 'Approvals', 'Sales', 'Purchase', 'Accounts', 'Masters'];
const inr = v => '₹ ' + (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayOf = iso => { const t = new Date(iso); if (isNaN(t)) return ''; const d = new Date(); d.setHours(0, 0, 0, 0); const x = new Date(t); x.setHours(0, 0, 0, 0);
  const diff = Math.round((d - x) / 864e5); return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : t.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }); };
const timeOf = iso => { const t = new Date(iso); return isNaN(t) ? '' : t.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); };
const seenKey = (cid, uid) => `erp-act-seen-${cid}-${uid}`;
const getSeen = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const setSeenLs = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };
/* the notifications page was opened: all shown up to `at` is seen (the side-nav count goes to 0) */
export const markSeen = (cid, user, at) => {
  const k = seenKey(cid, String(user?.id ?? user?.userId ?? ''));
  setSeenLs(k, at || new Date().toISOString());
  window.dispatchEvent(new Event('erp-act-seen'));
};

/* the bell + the panel; place it in the top bar */
/* side: the trigger is a side-nav item ("Notifications" with the new count) instead of the top-bar bell */
export default function BetaActivity({ companyId, user, side = false }) {
  const navigate = useNavigate();
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('All');
  const [q, setQ] = useState('');
  const [err, setErr] = useState(false);
  const uid = String(user?.id ?? user?.userId ?? '');
  const key = seenKey(companyId, uid);
  const [seen, setSeen] = useState(() => getSeen(key));
  useEffect(() => { setSeen(getSeen(key)); }, [key]);
  useEffect(() => { const f = () => setSeen(getSeen(key)); window.addEventListener('erp-act-seen', f); return () => window.removeEventListener('erp-act-seen', f); }, [key]);

  const load = useCallback(() => {
    if (!companyId) return;
    axios.get('/api/activity', { params: { companyId, limit: 400 } })
      .then(r => { setList(Array.isArray(r.data) ? r.data : []); setErr(false); }).catch(() => setErr(true));
  }, [companyId]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (open) load(); }, [open, load]);
  useEffect(() => {
    if (!open) return undefined;
    const k = e => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);

  const isNew = x => (!seen || String(x.at) > seen) && String(x.byId) !== uid;
  const unread = useMemo(() => list.filter(isNew).length, [list, seen, uid]);   // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = () => {
    setOpen(o => {
      if (o) { const now = list[0]?.at || new Date().toISOString(); setSeen(now); setSeenLs(key, now); }   // closing: everything shown is now seen
      return !o;
    });
  };
  const close = () => { if (open) toggle(); };

  const shown = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    return list.filter(x => (tab === 'All' || (tab === 'Approvals' ? /Approved|Rejected|approval/.test(x.action) : (GROUP[tab] || []).includes(x.type)))
      && (!w.length || w.every(s => `${x.action} ${x.type} ${x.no} ${x.recId} ${x.party} ${x.by} ${x.amount ?? ''}`.toLowerCase().includes(s))));
  }, [list, tab, q]);
  const days = useMemo(() => { const m = []; shown.forEach(x => { const d = dayOf(x.at); const g = m[m.length - 1]; if (g && g.d === d) g.items.push(x); else m.push({ d, items: [x] }); }); return m; }, [shown]);

  return (
    <>
      <style>{CSS}</style>
      {side ? (
        <button type="button" className={`bx-g ba-sideb${currentPath().startsWith('/beta/notifications') ? ' on' : ''}`} onClick={() => navigate('/beta/notifications')} aria-label={`Notifications${unread ? `, ${unread} new` : ''}`} title="Notifications — every entry, edit, delete and approval (opens the page)">
          <span className="ico" style={{ '--c': '#D92D20' }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg></span>
          <span className="lbl">Notifications</span>
          {unread > 0 && <span className="ba-scnt">{unread > 99 ? '99+' : unread}</span>}
        </button>
      ) : (
      <button type="button" className={`ba-bell${open ? ' on' : ''}`} onClick={toggle} aria-label={`Notifications${unread ? `, ${unread} new` : ''}`} aria-expanded={open} title="Notifications — every entry, edit, delete and approval">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {unread > 0 && <span className="ba-cnt">{unread > 99 ? '99+' : unread}</span>}
      </button>
      )}
      {open && <div className="ba-scrim" onMouseDown={close} />}
      <aside className={`ba-panel${open ? ' open' : ''}`} aria-label="Notifications" aria-hidden={!open}>
        <div className="ba-hd">
          <span className="ic"><Svg name="file" size={14} /></span>
          <div className="tt"><b>Notifications</b><small>{list.length} recent entries{unread ? ` · ${unread} new` : ''}</small></div>
          <button type="button" className="ba-x" onClick={load} title="Refresh" aria-label="Refresh"><Svg name="refresh" size={14} /></button>
          <button type="button" className="ba-x" onClick={close} aria-label="Close">×</button>
        </div>
        <div className="ba-tabs" role="tablist">
          {TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        <div className="ba-s"><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search no., client, vendor, user, amount…" aria-label="Search notifications" /></div>
        <div className="ba-list">
          {err && <div className="ba-empty">Could not load — the server may need a restart after the update.</div>}
          {!err && !shown.length && <div className="ba-empty">{list.length ? 'Nothing matches.' : 'No entries yet. Every new entry, edit, delete and approval shows here.'}</div>}
          {days.map(g => (
            <div key={g.d}>
              <div className="ba-day">{g.d}</div>
              {g.items.map(x => {
                const [bg, fg] = ACT[actKey(x.action)] || ACT.Edited;
                const to = PATH[x.type];
                return (
                  <button key={x.id} type="button" className={`ba-it${isNew(x) ? ' new' : ''}`} onClick={() => { if (to) { close(); navigate(to); } }} title={to ? `Open ${x.type}` : ''}>
                    <div className="r1">
                      <span className="ac" style={{ background: bg, color: fg }}>{x.action}</span>
                      <span className="ty">{x.type}</span>
                      <span className="tm">{timeOf(x.at)}</span>
                    </div>
                    <div className="r2">
                      <span className="no">{x.no || x.recId || '—'}</span>
                      {x.amount != null && x.amount !== '' && Number(x.amount) !== 0 && <span className="am">{inr(x.amount)}</span>}
                    </div>
                    {x.party && <div className="r3"><span className={`pk ${x.partyKind || ''}`}>{x.partyKind === 'vendor' ? 'Vendor' : x.partyKind === 'client' ? 'Client' : 'Party'}</span><span className="pt">{x.party}</span></div>}
                    {x.changes && x.changes.length > 0 && (
                      <div className="ch">{x.changes.slice(0, 6).map((c, k) => <div key={k}><b>{c.f}</b>: <s>{c.from || '—'}</s> → <em>{c.to || '—'}</em></div>)}
                        {x.changes.length > 6 && <div className="more">+ {x.changes.length - 6} more change{x.changes.length - 6 === 1 ? '' : 's'}</div>}</div>)}
                    <div className="r4">by <b>{x.by || '—'}</b>{x.recId && x.recId !== x.no ? <> · ID {x.recId}</> : null}{x.status ? <> · status {x.status}</> : null}</div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </aside>
    </>
  );
}

const CSS = `
.ba-bell { position:relative; width:32px; height:30px; display:grid; place-items:center; border:1px solid transparent; border-radius:6px; background:none; color:#344054; cursor:pointer; flex-shrink:0; }
.ba-bell:hover, .ba-bell.on { background:#E8F3F4; color:${TEAL}; }
.ba-cnt { position:absolute; top:-3px; right:-4px; min-width:17px; height:17px; padding:0 4px; border-radius:99px; background:#D92D20; color:#fff; font-size:10px; font-weight:700; line-height:17px; text-align:center; border:2px solid #fff; }
.ba-sideb { position:relative; }
.ba-scnt { flex-shrink:0; min-width:20px; height:18px; padding:0 5px; border-radius:99px; background:#D92D20; color:#fff; font-size:10.5px; font-weight:700; line-height:18px; text-align:center; }
@media (max-width:900px) { .ba-scnt { position:absolute; top:3px; right:3px; min-width:15px; height:15px; line-height:15px; font-size:9px; padding:0 3px; } }
.ba-scrim { position:fixed; inset:0; z-index:90; background:rgba(16,24,40,.18); }
.ba-panel { position:fixed; top:0; right:0; bottom:0; z-index:91; width:400px; max-width:100vw; display:flex; flex-direction:column; background:#fff; border-left:1px solid #D0D9DC;
  box-shadow:-12px 0 32px rgba(16,24,40,.16); transform:translateX(105%); transition:transform .2s ease; font-family:'Inter', -apple-system, 'Segoe UI', Roboto, sans-serif; }
.ba-panel.open { transform:none; }
.ba-hd { display:flex; align-items:center; gap:10px; padding:12px 12px 10px 14px; border-bottom:1px solid #E3E9EB; }
.ba-hd .ic { width:28px; height:28px; display:grid; place-items:center; border-radius:7px; background:${TEAL}; color:#fff; }
.ba-hd .tt { flex:1; min-width:0; } .ba-hd b { display:block; font-size:14px; color:#0B1F24; } .ba-hd small { font-size:11.5px; color:#667085; }
.ba-x { width:30px; height:30px; display:grid; place-items:center; border:1px solid #E3E9EB; border-radius:6px; background:#fff; color:#475467; cursor:pointer; font-size:18px; line-height:1; }
.ba-x:hover { background:#F2F7F8; }
.ba-tabs { display:flex; gap:4px; padding:8px 12px 0; flex-wrap:wrap; }
.ba-tabs button { height:26px; padding:0 10px; border:1px solid #D0D9DC; border-radius:99px; background:#fff; color:#475467; font:600 11.5px inherit; font-family:inherit; cursor:pointer; }
.ba-tabs button.on { background:${TEAL}; border-color:${TEAL}; color:#fff; }
.ba-s { padding:8px 12px; border-bottom:1px solid #EEF2F4; }
.ba-s input { width:100%; height:30px; padding:0 10px; border:1px solid #D0D9DC; border-radius:6px; font:400 12.5px inherit; font-family:inherit; outline:none; box-sizing:border-box; }
.ba-s input:focus { border-color:${TEAL}; }
.ba-list { flex:1; min-height:0; overflow-y:auto; padding:0 8px 12px; }
.ba-day { position:sticky; top:0; z-index:1; padding:8px 6px 4px; background:#fff; font-size:11px; font-weight:700; color:#667085; text-transform:uppercase; letter-spacing:.5px; }
.ba-it { display:block; width:100%; text-align:left; margin:0 0 6px; padding:8px 10px; border:1px solid #EEF2F4; border-radius:8px; background:#fff; cursor:pointer; font-family:inherit; color:#101828; }
.ba-it:hover { border-color:#9FCFD6; background:#F7FBFB; }
.ba-it.new { border-left:3px solid #D92D20; background:#FFFBFA; }
.ba-it .r1 { display:flex; align-items:center; gap:6px; }
.ba-it .ac { padding:1px 7px; border-radius:4px; font-size:10.5px; font-weight:700; white-space:nowrap; }
.ba-it .ty { flex:1; min-width:0; font-size:12.5px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ba-it .tm { font-size:11px; color:#8A979B; white-space:nowrap; }
.ba-it .r2 { display:flex; align-items:baseline; justify-content:space-between; gap:8px; margin-top:4px; }
.ba-it .no { font-size:12.5px; font-weight:700; color:${TEAL}; font-variant-numeric:tabular-nums; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ba-it .am { font-size:13px; font-weight:700; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ba-it .r3 { display:flex; align-items:center; gap:6px; margin-top:3px; font-size:12px; color:#344054; min-width:0; }
.ba-it .pk { flex-shrink:0; padding:0 5px; border-radius:3px; font-size:9.5px; font-weight:700; text-transform:uppercase; background:#F2F4F7; color:#475467; }
.ba-it .pk.client { background:#E0F2F4; color:#03444f; } .ba-it .pk.vendor { background:#FDEAD7; color:#B93815; }
.ba-it .pt { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ba-it .r4 { margin-top:3px; font-size:11px; color:#8A979B; } .ba-it .r4 b { color:#475467; font-weight:600; }
.ba-it .ch { margin-top:5px; padding:5px 7px; border-radius:5px; background:#FFF8EC; border:1px solid #F5DDB0; font-size:11.5px; color:#344054; line-height:1.45; }
.ba-it .ch b { font-weight:600; } .ba-it .ch s { color:#B42318; } .ba-it .ch em { font-style:normal; color:#067647; font-weight:600; } .ba-it .ch .more { color:#8A4B00; font-weight:600; }
.ba-empty { padding:24px 12px; text-align:center; font-size:12.5px; color:#667085; }
@media (max-width:480px) { .ba-panel { width:100vw; } }
`;
