/* Beta — Notifications page: every entry made, edited, deleted, approved or rejected in the company, one row each:
 * Date · Time · Action · Type · No. / ID · Client / Vendor · Amount · Status · Entered by · Changes (before → after).
 * Filters: date (presets or from–to), type group, action, user, and a search over everything in the row
 * (also the changed fields). Click a row to see its changes; double-click opens the module.
 * Reads /api/activity (written by the server for every save). Print list prints the rows shown. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { Svg } from '../../components/ui/Icon';
import { ACT, actKey, PATH, GROUP, markSeen } from '../../components/beta/BetaActivity';

const TEAL = '#03444f';
const F = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
const pad = v => String(v).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localDay = at => { const t = new Date(at); return isNaN(t) ? '' : iso(t); };
const fdate = at => { const t = new Date(at); return isNaN(t) ? '—' : t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
const ftime = at => { const t = new Date(at); return isNaN(t) ? '' : t.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); };
const money = v => (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ACTIONS = ['Created', 'Edited', 'Deleted', 'Approved', 'Rejected', 'Cancelled', 'Sent for approval', 'Changed & sent again for approval'];

/* date presets → [from, to] (local days, inclusive); '' = open */
function range(p) {
  const t = new Date(); const d = (y, m, dd) => iso(new Date(y, m, dd));
  const y = t.getFullYear(), m = t.getMonth(), day = t.getDate();
  switch (p) {
    case 'today': return [iso(t), iso(t)];
    case 'yesterday': { const x = new Date(y, m, day - 1); return [iso(x), iso(x)]; }
    case '7': return [d(y, m, day - 6), iso(t)];
    case '30': return [d(y, m, day - 29), iso(t)];
    case 'month': return [d(y, m, 1), iso(t)];
    case 'lastmonth': return [d(y, m - 1, 1), d(y, m, 0)];
    case 'fy': { const fy = m >= 3 ? y : y - 1; return [d(fy, 3, 1), iso(t)]; }
    default: return ['', ''];
  }
}
const PRESETS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['fy', 'This FY'], ['all', 'All dates'], ['custom', 'Custom…']];

const COLS = [['Date', '8%'], ['Time', '5%'], ['Action', '11%'], ['Type', '10%'], ['No. / ID', '10%'], ['Client / Vendor', '17%'], ['Amount', '9%', 'r'], ['Status', '7%'], ['Entered by', '9%'], ['Changes', '14%']];

export default function BetaNotifications() {
  const { selectedCompany } = useCompany() || {};
  const companyId = selectedCompany?.companyId;
  const { user } = useAuth() || {};
  const navigate = useNavigate();
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [preset, setPreset] = useState('7');
  const [from, setFrom] = useState(() => range('7')[0]);
  const [to, setTo] = useState(() => range('7')[1]);
  const [grp, setGrp] = useState('');
  const [act, setAct] = useState('');
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);   // row whose changes are shown

  const load = useCallback(() => {
    if (!companyId) return;
    axios.get('/api/activity', { params: { companyId, limit: 5000 } })
      .then(r => { setList(Array.isArray(r.data) ? r.data : []); setErr(''); markSeen(companyId, user, (r.data || [])[0]?.at); })
      .catch(() => { setList([]); setErr('Could not load the notifications — the server may need a restart after the update.'); });
  }, [companyId, user]);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  const pick = p => { setPreset(p); if (p !== 'custom') { const [a, b] = range(p); setFrom(a); setTo(b); } };
  const users = useMemo(() => [...new Set((list || []).map(x => x.by).filter(Boolean))].sort(), [list]);
  const shown = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (list || []).filter(x => {
      const dd = localDay(x.at);
      if (from && dd < from) return false;
      if (to && dd > to) return false;
      if (grp && !(GROUP[grp] || []).includes(x.type)) return false;
      if (act && actKey(x.action) !== act && x.action !== act) return false;
      if (who && x.by !== who) return false;
      if (!w.length) return true;
      const text = `${fdate(x.at)} ${ftime(x.at)} ${localDay(x.at)} ${x.action} ${x.type} ${x.no} ${x.recId} ${x.party} ${x.partyKind} ${x.amount ?? ''} ${x.amount ? money(x.amount) : ''} ${x.status} ${x.by} ${(x.changes || []).map(c => `${c.f} ${c.from} ${c.to}`).join(' ')}`.toLowerCase();
      return w.every(s => text.includes(s));
    });
  }, [list, from, to, grp, act, who, q]);
  const total = shown.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const count = k => shown.filter(x => actKey(x.action) === k || (k === 'Approved' && x.action === 'Approved')).length;
  const clear = () => { pick('7'); setGrp(''); setAct(''); setWho(''); setQ(''); };

  return (
    <div className="nt">
      <style>{CSS}</style>
      <div className="nt-bar">
        <span className="nt-ttl"><span className="ic"><Svg name="file" size={14} /></span>Notifications</span>
        <select className="nt-sel" value={preset} onChange={e => pick(e.target.value)} aria-label="Date">{PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="nt-d"><span>From</span><input type="date" value={from} onChange={e => { setFrom(e.target.value); setPreset('custom'); }} /></label>
        <label className="nt-d"><span>To</span><input type="date" value={to} onChange={e => { setTo(e.target.value); setPreset('custom'); }} /></label>
        <select className="nt-sel" value={grp} onChange={e => setGrp(e.target.value)} aria-label="Type"><option value="">All types</option>{Object.keys(GROUP).map(g => <option key={g} value={g}>{g}</option>)}</select>
        <select className="nt-sel" value={act} onChange={e => setAct(e.target.value)} aria-label="Action"><option value="">All actions</option>{ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}</select>
        <select className="nt-sel" value={who} onChange={e => setWho(e.target.value)} aria-label="Entered by"><option value="">All users</option>{users.map(u => <option key={u} value={u}>{u}</option>)}</select>
        <input className="nt-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Search anything — no., client, vendor, amount, user, changed field…" aria-label="Search notifications" />
        <button type="button" className="nt-btn" onClick={clear} title="Clear the filters">Clear</button>
        <button type="button" className="nt-btn" onClick={load} title="Refresh"><Svg name="refresh" size={13} /></button>
      </div>
      <div className="nt-kpi">
        <div><small>Entries shown</small><b>{shown.length}</b></div>
        <div><small>Created</small><b>{count('Created')}</b></div>
        <div><small>Edited</small><b>{count('Edited') + count('Changed & sent again for approval')}</b></div>
        <div><small>Approved</small><b className="ok">{count('Approved')}</b></div>
        <div><small>Rejected / Deleted</small><b className="bad">{count('Rejected') + count('Deleted')}</b></div>
        <div><small>Amount of these entries</small><b>₹ {money(total)}</b></div>
      </div>
      {err && <div className="nt-err">{err}</div>}
      <div className="nt-body">
        <table className="nt-t">
          <colgroup>{COLS.map(([h, w]) => <col key={h} style={{ width: w }} />)}</colgroup>
          <thead><tr>{COLS.map(([h, , a]) => <th key={h} className={a || ''}>{h}</th>)}</tr></thead>
          <tbody>
            {list === null ? <tr><td colSpan={COLS.length} className="nt-empty">Loading…</td></tr>
              : !shown.length ? <tr><td colSpan={COLS.length} className="nt-empty">{list.length ? 'Nothing matches these filters.' : 'No entries yet — every new entry, edit, delete and approval shows here.'}</td></tr>
                : shown.map(x => {
                  const [bg, fg] = ACT[actKey(x.action)] || ACT[x.action] || ACT.Edited;
                  const ch = x.changes || [], isOpen = open === x.id, to2 = PATH[x.type];
                  return (
                    <React.Fragment key={x.id}>
                      <tr className={isOpen ? 'on' : ''} onClick={() => setOpen(isOpen ? null : x.id)} onDoubleClick={() => to2 && navigate(to2)} title={to2 ? 'Click for the changes · double-click to open' : ''}>
                        <td className="nw">{fdate(x.at)}</td>
                        <td className="nw mut">{ftime(x.at)}</td>
                        <td><span className="nt-ac" style={{ background: bg, color: fg }}>{x.action}</span></td>
                        <td>{x.type}</td>
                        <td className="no">{x.no || x.recId || '—'}{x.recId && x.recId !== x.no ? <small>ID {x.recId}</small> : null}</td>
                        <td>{x.party ? <><span className={`nt-pk ${x.partyKind || ''}`}>{x.partyKind === 'vendor' ? 'Vendor' : x.partyKind === 'client' ? 'Client' : 'Party'}</span>{x.party}</> : <span className="mut">—</span>}</td>
                        <td className="r">{x.amount != null && Number(x.amount) !== 0 ? money(x.amount) : <span className="mut">—</span>}</td>
                        <td className="cap">{x.status || <span className="mut">—</span>}</td>
                        <td>{x.by || '—'}</td>
                        <td>{ch.length ? <span className="nt-chg">{ch.length} change{ch.length === 1 ? '' : 's'} <span className="mut">{isOpen ? '▲' : '▼'}</span><span className="nt-pr">{ch.map(c => `${c.f}: ${c.from || '—'} → ${c.to || '—'}`).join('; ')}</span></span> : <span className="mut">—</span>}</td>
                      </tr>
                      {isOpen && ch.length > 0 && (
                        <tr className="nt-x"><td colSpan={COLS.length}>
                          <table className="nt-ct"><thead><tr><th>Field</th><th>Before</th><th>Now</th></tr></thead>
                            <tbody>{ch.map((c, k) => <tr key={k}><td><b>{c.f}</b></td><td className="was">{c.from || '—'}</td><td className="now">{c.to || '—'}</td></tr>)}</tbody></table>
                        </td></tr>)}
                    </React.Fragment>
                  );
                })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const CSS = `
.nt { display:flex; flex-direction:column; height:100%; min-height:0; font-family:${F}; background:#EEF4F4; }
.nt-bar { display:flex; align-items:stretch; flex-wrap:wrap; min-height:40px; flex-shrink:0; background:#E3EEEF; border-bottom:1px solid #C9DCDE; }
.nt-bar > * { border-right:1px solid #C9DCDE; }
.nt-ttl { display:flex; align-items:center; gap:7px; padding:0 14px 0 10px; font:700 13.5px ${F}; color:${TEAL}; white-space:nowrap; }
.nt-ttl .ic { width:24px; height:24px; display:grid; place-items:center; background:${TEAL}; color:#fff; border-radius:5px; }
.nt-sel { height:40px; border:0; padding:0 10px; font:500 12.5px ${F}; color:#344054; background:#fff; cursor:pointer; outline:none; }
.nt-d { display:flex; align-items:center; gap:6px; padding:0 8px; background:#fff; font-size:11px; font-weight:700; color:#667085; }
.nt-d input { height:28px; border:1px solid #D0D9DC; border-radius:4px; padding:0 6px; font:500 12px ${F}; color:#344054; }
.nt-q { flex:1; min-width:220px; height:40px; border:0; padding:0 12px; font:400 12.5px ${F}; outline:none; background:#fff; }
.nt-q:focus { box-shadow:inset 0 -2px 0 ${TEAL}; }
.nt-btn { display:inline-flex; align-items:center; gap:5px; padding:0 14px; border:0; background:#fff; color:${TEAL}; font:600 12px ${F}; cursor:pointer; }
.nt-btn:hover { background:${TEAL}; color:#fff; }
.nt-kpi { display:grid; grid-template-columns:repeat(6, 1fr); gap:1px; background:#C9DCDE; border-bottom:1px solid #C9DCDE; flex-shrink:0; }
.nt-kpi div { background:#fff; padding:5px 14px; display:flex; align-items:baseline; justify-content:space-between; gap:10px; }
.nt-kpi small { font-size:10px; font-weight:700; color:#667085; text-transform:uppercase; letter-spacing:.5px; }
.nt-kpi b { font-size:13.5px; color:#101828; font-variant-numeric:tabular-nums; } .nt-kpi b.ok { color:#067647; } .nt-kpi b.bad { color:#B42318; }
.nt-err { padding:8px 14px; background:#FEF3F2; color:#B42318; font-size:12.5px; border-bottom:1px solid #FECDCA; }
.nt-body { flex:1; min-height:0; overflow:auto; background:#fff; }
.nt-t { width:100%; table-layout:fixed; border-collapse:collapse; font-size:12px; }
.nt-t th { position:sticky; top:0; z-index:2; background:#D4EBEE; color:#000; font-weight:700; font-size:11px; text-align:left; padding:7px 6px; border-bottom:1px solid #A9CDD2; border-right:1px solid #A9CDD2; white-space:nowrap; }
.nt-t th.r, .nt-t td.r { text-align:right; }
.nt-t > tbody > tr > td { padding:6px; border-bottom:1px solid #EDF2F3; border-right:1px solid #E3E9EB; vertical-align:top; overflow-wrap:anywhere; cursor:pointer; }
.nt-t > tbody > tr:hover > td { background:#F2F8F8; }
.nt-t > tbody > tr.on > td { background:#E8F3F4; }
.nt-t .nw { white-space:nowrap; } .nt-t .mut, .nt .mut { color:#98A2B3; } .nt-t .cap { text-transform:capitalize; }
.nt-t td.no { font-weight:700; color:${TEAL}; } .nt-t td.no small { display:block; font-weight:500; color:#98A2B3; font-size:10.5px; }
.nt-t td.r { font-variant-numeric:tabular-nums; white-space:nowrap; font-weight:600; }
.nt-ac { display:inline-block; padding:1px 7px; border-radius:4px; font-size:10.5px; font-weight:700; }
.nt-pk { display:inline-block; margin-right:6px; padding:0 5px; border-radius:3px; font-size:9.5px; font-weight:700; text-transform:uppercase; background:#F2F4F7; color:#475467; vertical-align:1px; }
.nt-pk.client { background:#E0F2F4; color:#03444f; } .nt-pk.vendor { background:#FDEAD7; color:#B93815; }
.nt-chg { color:#8A4B00; font-weight:600; }
.nt-pr { display:none; }
.nt-x > td { background:#FFFBF3 !important; padding:8px 12px 10px !important; cursor:default; }
.nt-ct { border-collapse:collapse; font-size:12px; min-width:60%; background:#fff; border:1px solid #F3E6CC; }
.nt-ct th { text-align:left; padding:5px 10px; background:#FFF4E0; color:#8A4B00; font-size:11px; }
.nt-ct td { padding:5px 10px; border-top:1px solid #F3E6CC; }
.nt-ct .was { color:#B42318; text-decoration:line-through; } .nt-ct .now { color:#067647; font-weight:600; }
.nt-empty { padding:24px !important; text-align:center; color:#98A2B3; cursor:default !important; }
@media print { .nt-pr { display:inline; font-weight:400; color:#000; } }
@media (max-width:1100px) { .nt-kpi { grid-template-columns:repeat(3, 1fr); } }
`;
