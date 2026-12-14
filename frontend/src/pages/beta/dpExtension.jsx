/* Delivery period (DP) extension of a sales order — the client allowed more time.
 * Shows the original / current due date and every extension (reason, client letter, by whom),
 * and records a new one with the client's approval letter. Used in the order pop-up. */
import React, { useState } from 'react';
import axios from 'axios';
import { Svg } from '../../components/ui/Icon';

const TEAL = '#03444f';
const fdate = d => {
  if (!d) return '—';
  const x = new Date(d);
  return isNaN(x) ? String(d) : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const days = (a, b) => (a && b ? Math.round((new Date(b) - new Date(a)) / 86400000) : null);

export const dpListOf = o => (Array.isArray(o?.dpExtensions) ? o.dpExtensions : []);

/* small tag for lists: "Ext ×2" with the original date in the tooltip */
export function DpTag({ o }) {
  const xs = dpListOf(o);
  if (!xs.length) return null;
  return (
    <span title={`Delivery period extended ${xs.length} time${xs.length === 1 ? '' : 's'} · original due ${fdate(o.originalDueDate || xs[0].fromDate)}`}
      style={{ display: 'inline-block', marginTop: 2, padding: '0 5px', border: '1px solid #F79009', borderRadius: 3, color: '#B54708', fontSize: 9.5, fontWeight: 700, lineHeight: '15px', whiteSpace: 'nowrap' }}>
      EXT ×{xs.length}
    </span>
  );
}

const CSS = `
.dpx-f { display:grid; grid-template-columns:150px 1fr 170px 150px; gap:10px; padding:10px 12px; background:#FFFBF3; border-bottom:1px solid #F3E6CC; }
.dpx-f label { display:block; font-size:11px; font-weight:600; color:#475467; } .dpx-f label span { display:block; margin-bottom:3px; } .dpx-f label i { color:#D92D20; font-style:normal; }
.dpx-f input { width:100%; box-sizing:border-box; height:30px; padding:0 8px; border:1px solid #C9D7DA; border-radius:2px; font:12.5px inherit; }
.dpx-f input[type=file] { padding:4px; height:30px; }
.dpx-f .w2 { grid-column:span 2; }
.dpx-f .acts { grid-column:1 / -1; display:flex; gap:8px; justify-content:flex-end; align-items:center; }
.dpx-f .acts .err { flex:1; color:#B42318; font-size:12px; font-weight:600; }
.dpx-b { height:28px; padding:0 12px; border:1px solid ${TEAL}; border-radius:2px; background:#fff; color:${TEAL}; cursor:pointer; font-weight:600; font-size:12px; }
.dpx-b.pri { background:${TEAL}; color:#fff; } .dpx-b:disabled { opacity:.55; cursor:default; }
.dpx-sum { display:flex; flex-wrap:wrap; gap:18px; padding:9px 12px; font-size:12.5px; color:#344054; border-bottom:1px solid #EDF2F3; }
.dpx-sum b { color:#101828; } .dpx-sum .late { color:#B54708; font-weight:700; }
@media (max-width: 900px) { .dpx-f { grid-template-columns:1fr 1fr; } .dpx-f .w2 { grid-column:1 / -1; } }
`;

export default function DpExtension({ o, companyId, onSaved, onView, head, disabled }) {
  const xs = dpListOf(o);
  const cur = o.dueDate || o.deliveryDate || '';
  const orig = o.originalDueDate || (xs[0] && xs[0].fromDate) || cur;
  const [form, setForm] = useState(null);   // { toDate, reason, letterRef, letterDate, file }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = k => e => { const v = k === 'file' ? e.target.files[0] || null : e.target.value; setForm(f => ({ ...f, [k]: v })); };
  const letterUrl = (name, dl) => `/api/sales-orders/${o.orderId}/dp-letter/${encodeURIComponent(name)}?companyId=${companyId}${dl ? '&download=1' : ''}`;

  const save = async () => {
    setErr('');
    if (!form.toDate) return setErr('Enter the new due date.');
    if (cur && form.toDate <= String(cur).slice(0, 10)) return setErr(`The new due date must be after the current one (${fdate(cur)}).`);
    if (!form.reason.trim()) return setErr('Enter the reason.');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('companyId', companyId);
      ['toDate', 'reason', 'letterRef', 'letterDate'].forEach(k => fd.append(k, form[k] || ''));
      if (form.file) fd.append('letter', form.file);
      const r = await axios.post(`/api/sales-orders/${o.orderId}/dp-extension`, fd, { params: { companyId }, headers: { 'Content-Type': 'multipart/form-data' } });
      const fresh = await axios.get(`/api/sales-orders/${o.orderId}`, { params: { companyId } }).then(x => x.data).catch(() => null);
      onSaved(fresh && fresh.orderId != null ? fresh : { ...o, dueDate: r.data.dueDate, deliveryDate: r.data.dueDate, originalDueDate: orig, dpExtensions: [...xs, r.data.entry] },
        `Delivery period extended to ${fdate(r.data.dueDate)}.`);
      setForm(null);
    } catch (e) { setErr(e.response?.data?.error || 'Could not save the extension. Try again.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="ov-card">
      <style>{CSS}</style>
      {head('clock', 'Delivery Period (DP) Extension', <><span className="grow" /><small>{xs.length ? `${xs.length} extension${xs.length === 1 ? '' : 's'}` : 'none'}</small>
        {!form && <button type="button" className="ov-btn" style={{ height: 26 }} disabled={disabled} onClick={() => { setErr(''); setForm({ toDate: '', reason: '', letterRef: '', letterDate: '', file: null }); }}>+ Extend DP</button>}</>)}
      <div className="dpx-sum">
        <span>Original due: <b>{fdate(orig)}</b></span>
        <span>Current due: <b>{fdate(cur)}</b></span>
        {xs.length > 0 && <span className="late">Extended by {days(orig, cur)} day{days(orig, cur) === 1 ? '' : 's'} in all</span>}
      </div>
      {form && (
        <div className="dpx-f">
          <label><span>New due date <i>*</i></span><input type="date" value={form.toDate} min={cur ? String(cur).slice(0, 10) : undefined} onChange={set('toDate')} /></label>
          <label className="w2"><span>Reason <i>*</i></span><input value={form.reason} onChange={set('reason')} placeholder="e.g. site not ready, client asked to hold dispatch…" maxLength={500} /></label>
          <label><span>Client letter ref. no.</span><input value={form.letterRef} onChange={set('letterRef')} /></label>
          <label><span>Letter date</span><input type="date" value={form.letterDate} onChange={set('letterDate')} /></label>
          <label className="w2"><span>Client approval letter (PDF / image)</span><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" onChange={set('file')} /></label>
          <div className="acts">
            <span className="err" role="alert">{err}</span>
            <button type="button" className="dpx-b" onClick={() => setForm(null)} disabled={busy}>Cancel</button>
            <button type="button" className="dpx-b pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Extension'}</button>
          </div>
        </div>
      )}
      {xs.length ? (
        <table className="ov-t">
          <thead><tr><th>#</th><th>Extended on</th><th>From</th><th>To</th><th className="r">Days</th><th>Reason</th><th>Client letter</th><th>By</th></tr></thead>
          <tbody>{xs.map((x, i) => (
            <tr key={x.id || i}>
              <td className="sn">{i + 1}</td>
              <td>{fdate(x.at)}</td>
              <td>{fdate(x.fromDate)}</td>
              <td><b>{fdate(x.toDate)}</b></td>
              <td className="r">{days(x.fromDate, x.toDate) ?? '—'}</td>
              <td>{x.reason || '—'}</td>
              <td>{[x.letterRef, x.letterDate && `dt. ${fdate(x.letterDate)}`].filter(Boolean).join(' ') || (x.letter ? '' : '—')}
                {x.letter && <div style={{ marginTop: 3 }}><button type="button" className="ov-link" style={{ height: 24 }}
                  onClick={() => onView({ url: letterUrl(x.letter.fileName), download: letterUrl(x.letter.fileName, true), name: x.letter.name || x.letter.fileName, file: x.letter.fileName })}>
                  <Svg name="file" size={12} />{x.letter.name || 'Letter'}</button></div>}</td>
              <td>{x.by || '—'}</td>
            </tr>))}</tbody>
        </table>
      ) : !form && <div className="ov-empty">No extension. Use “+ Extend DP” when the client allows more time — attach their approval letter.</div>}
    </div>
  );
}
