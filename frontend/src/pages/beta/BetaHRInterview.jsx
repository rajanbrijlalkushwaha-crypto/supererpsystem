/* Beta — HR → Interview (/api/hr/candidates): candidates who come for an interview — their details, the position and
 * remuneration, interview date / interviewer / remarks, the result, and what was approved (position, salary, joining).
 * Print the Candidate Application & Interview Form — blank (hand it to a walk-in) or filled from the candidate —
 * and upload the signed copy. */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { Svg } from '../../components/ui/Icon';
import { CSS as SALES_CSS, useClearSel } from './BetaSales';
import { PX_CSS } from './BetaPurchaseParts';
import { printDepList, dmy } from './BetaCertPrint';
import { ACC_CSS, amt, today, words, hit } from './BetaAccKit';
import { hrCan, DEPARTMENTS, viewHrFile, toForm } from './BetaHRKit';
import { printInterviewForm } from './BetaHRPrint';
import { EMP_PM_CSS } from './BetaHREmployees';

export const CAND_STATUS = ['New', 'Interview', 'Selected', 'On hold', 'Rejected', 'Joined'];
const PILL = { New: ['#EFF8FF', '#175CD3'], Shortlisted: ['#F4F3FF', '#5925DC'], Interview: ['#FFFAEB', '#B54708'], Selected: ['#ECFDF3', '#067647'],
  'On hold': ['#F2F4F7', '#475467'], Rejected: ['#FEF3F2', '#B42318'], Joined: ['#ECFDF3', '#05603A'] };
const SOURCES = ['Walk-in', 'Reference', 'Naukri / job portal', 'Indeed', 'LinkedIn', 'Newspaper', 'Consultant', 'Campus', 'Other'];

export default function BetaHRInterview() {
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
  const canAdd = hrCan(user, 'create');
  useEffect(() => {
    if (!companyId) return;
    axios.get('/api/hr/candidates', { params: { companyId } }).then(r => setRows(Array.isArray(r.data) ? r.data : [])).catch(() => setRows([]));
  }, [companyId, reload]);
  if (!hrCan(user, 'view')) return <div className="sb"><style>{SALES_CSS}</style><div className="sb-empty" style={{ padding: 30 }}>You are not authorized to see HR.</div></div>;
  const cur = editing ? 'create' : (tab === 'create' && canAdd ? 'create' : 'list');
  const go = k => { setEditing(null); navigate(`/beta/hr/interview?tab=${k}`); };
  return (
    <div className="sb">
      <style>{SALES_CSS + PX_CSS + ACC_CSS + EMP_PM_CSS}</style>
      <div className="sb-tabs" role="tablist">
        {[['list', 'Candidates'], ...(canAdd || editing ? [['create', editing ? `Edit ${editing.name}` : 'Add Candidate']] : [])].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={cur === k} className={`sb-tab${cur === k ? ' on' : ''}`} onClick={() => go(k)}>{l}{k === 'list' && rows && <span className="n">{rows.length}</span>}</button>
        ))}
        <div className="sb-slot" ref={setSlot} />
      </div>
      {note && <div className="sb-note" role="status">{note}<button type="button" onClick={() => setNote(null)} aria-label="Dismiss">×</button></div>}
      {cur === 'create'
        ? <div className="sb-body"><CandForm key={editing ? editing.id : 'new'} companyId={companyId} edit={editing} company={selectedCompany} user={user}
            onCancel={() => go('list')} onSaved={t => { setReload(x => x + 1); setNote(t); go('list'); }} /></div>
        : <CandList rows={rows} company={selectedCompany} user={user} slot={slot} companyId={companyId}
            onEdit={c => { setNote(null); setEditing(c); }} onChanged={t => { setReload(x => x + 1); setNote(t); }} />}
    </div>
  );
}

function CandList({ rows, company, user, slot, companyId, onEdit, onChanged }) {
  const [q, setQ] = useState('');
  const [st, setSt] = useState('');
  const [selId, setSelId] = useState(null);
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pm, setPm] = useState(false);
  useClearSel(ask ? null : selId, setSelId, '.sb-t tbody tr, .sb-tools, .sb-ask, .cpv-ov');
  useEffect(() => { if (!pm) return undefined; const c = e => { if (!e.target.closest('.emp-pm')) setPm(false); }; document.addEventListener('mousedown', c); return () => document.removeEventListener('mousedown', c); }, [pm]);
  const w = words(q);
  const all = rows || [];
  const list = useMemo(() => all.filter(c => (!st || c.status === st) && hit(`${c.name} ${c.mobile} ${c.email} ${c.position} ${c.department} ${c.qualification} ${c.previousEmployer} ${c.interviewer} ${c.source}`, w)), [all, st, w.join(' ')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list.find(c => c.id === selId) || null;
  const canEdit = hrCan(user, 'edit'), canDel = hrCan(user, 'delete');
  const del = async c => {
    setBusy(true);
    try { await axios.delete(`/api/hr/candidates/${c.id}`, { params: { companyId } }); setAsk(null); setSelId(null); onChanged(`Deleted ${c.name}.`); }
    catch (e) { onChanged(e.response?.data?.error || 'Could not delete.'); } finally { setBusy(false); }
  };
  const upload = async e => {
    const fl = [...(e.target.files || [])]; e.target.value = '';
    if (!fl.length || !sel) return;
    try { await axios.put(`/api/hr/candidates/${sel.id}`, toForm({ companyId, formSignedOn: sel.formSignedOn || today() }, fl, fl.map(f => `Signed interview form — ${f.name}`)), { params: { companyId } }); onChanged(`Signed form uploaded for ${sel.name}.`); }
    catch { onChanged('Could not upload the file.'); }
  };
  const count = s => all.filter(c => c.status === s).length;
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, mobile, position…" aria-label="Search candidates" style={{ width: 190 }} />
        <select className="sb-search" style={{ width: 130 }} value={st} onChange={e => setSt(e.target.value)} aria-label="Status"><option value="">All</option>{CAND_STATUS.map(s => <option key={s}>{s}</option>)}</select>
        <button type="button" className="sb-tbtn" onClick={() => printDepList({ title: 'INTERVIEW REGISTER', company, user, filter: st || 'All',
          heads: ['Date', 'Candidate', 'Mobile', 'Position', 'Qualification', 'Experience', 'Last salary ₹', 'Proposed ₹', 'Interviewed by', 'Status'],
          rows: list.map(c => [dmy(c.interviewDate || c.appliedOn), c.name, c.mobile, c.position, c.qualification, c.experience, Number(c.currentCtc) ? amt(c.currentCtc) : '', Number(c.expectedCtc) ? amt(c.expectedCtc) : '', c.interviewer, c.status]) })}><Svg name="file" size={13} />Print register</button>
        <div className="sb-tools">
          <span className="sb-picked">{sel ? <b>{sel.name}</b> : 'Select a candidate'}</span>
          <div className="emp-pm">
            <button type="button" className="sb-tbtn" onClick={() => setPm(v => !v)} aria-expanded={pm} aria-haspopup="menu"><Svg name="file" size={13} />Print<Svg name="chevDown" size={12} /></button>
            {pm && <div className="emp-pmm" role="menu" onClick={() => setPm(false)}>
              <button type="button" role="menuitem" onClick={() => printInterviewForm({ cand: null, company, user })}><b>Blank interview form</b><small>Hand it to the candidate to fill and sign</small></button>
              <button type="button" role="menuitem" disabled={!sel} onClick={() => printInterviewForm({ cand: sel, company, user })}><b>Interview form — {sel ? sel.name : 'selected candidate'}</b><small>Filled with the candidate's details, for signature</small></button>
            </div>}
          </div>
          {canEdit && <label className="sb-tbtn" style={{ cursor: sel ? 'pointer' : 'default', opacity: sel ? 1 : 0.5 }} title="Upload the signed interview form"><Svg name="file" size={13} />Upload signed<input type="file" hidden accept=".pdf,image/*" disabled={!sel} onChange={upload} /></label>}
          {canEdit && <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => onEdit(sel)}><Svg name="settings" size={13} />Edit</button>}
          {canDel && <button type="button" className="sb-tbtn del" disabled={!sel} onClick={() => setAsk(sel)}><Svg name="x" size={13} />Delete</button>}
        </div>
      </>, slot)}
      {ask && <div className="sb-ask" role="alertdialog" aria-label="Confirm delete"><span><b>Delete candidate {ask.name}</b> and the uploaded files?</span>
        <button type="button" className="sb-abtn" onClick={() => setAsk(null)} disabled={busy}>Keep</button><button type="button" className="sb-abtn danger" onClick={() => del(ask)} disabled={busy}>{busy ? 'Deleting…' : 'Yes, delete'}</button></div>}
      <div className="ac-sum">
        <div>Candidates<b>{all.length}</b></div>
        <div>New / interview<b>{count('New') + count('Interview') + count('Shortlisted')}</b></div>
        <div>Selected<b style={{ color: '#067647' }}>{count('Selected')}</b></div>
        <div>On hold<b>{count('On hold')}</b></div>
        <div>Rejected<b style={{ color: '#B42318' }}>{count('Rejected')}</b></div>
      </div>
      <div className="sb-list">
        <table className="sb-t px acx">
          <colgroup>{[3, 8, 17, 10, 14, 11, 8, 8, 10, 11].map((x, i) => <col key={i} style={{ width: `${x}%` }} />)}</colgroup>
          <thead><tr><th className="r">Sr</th><th>Date</th><th>Candidate</th><th>Mobile</th><th>Position</th><th>Qualification / exp.</th><th className="r">Last ₹</th><th className="r">Proposed ₹</th><th>Interviewed by</th><th>Status</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={10} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={10} className="sb-empty">{q || st ? 'Nothing matches.' : 'No candidate yet — click “Add Candidate”, or print a blank interview form.'}</td></tr>
                : list.map((c, i) => { const [bg, fg] = PILL[c.status] || PILL.New; return (
                  <tr key={c.id} className={selId === c.id ? 'sel' : ''} onClick={() => setSelId(c.id)} onDoubleClick={() => canEdit && onEdit(c)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td>
                    <td className="d">{dmy(c.interviewDate || c.appliedOn)}</td>
                    <td className="b">{c.name}{c.email && <span className="sm">{c.email}</span>}{(c.files || []).length > 0 && <span className="sm" style={{ color: '#067647' }}>✓ signed form</span>}</td>
                    <td className="mono">{c.mobile || '—'}</td>
                    <td>{c.position || '—'}{c.department && <span className="sm">{c.department}</span>}</td>
                    <td>{c.qualification || '—'}{c.experience && <span className="sm">{c.experience}</span>}</td>
                    <td className="r d">{Number(c.currentCtc) ? amt(c.currentCtc) : '—'}</td>
                    <td className="r d">{Number(c.approvedSalary) ? <b>{amt(c.approvedSalary)}</b> : Number(c.expectedCtc) ? amt(c.expectedCtc) : '—'}</td>
                    <td>{c.interviewer || '—'}</td>
                    <td><span className="ac-pill" style={{ background: bg, color: fg }}>{c.status || 'New'}</span>{c.approvedJoining && <span className="sm">Joins {dmy(c.approvedJoining)}</span>}</td>
                  </tr>); })}
          </tbody>
        </table>
      </div>
    </>
  );
}

const FIELDS = ['name', 'mobile', 'email', 'address', 'qualification', 'experience', 'previousEmployer', 'currentCtc', 'position', 'department', 'expectedCtc', 'noticePeriod',
  'skills', 'source', 'referredBy', 'appliedOn', 'interviewDate', 'proposedJoining', 'interviewer', 'rating', 'remarks', 'status', 'approvedPosition', 'approvedSalary', 'approvedJoining'];

function CandForm({ companyId, edit, company, user, onSaved, onCancel }) {
  const e0 = edit || {};
  const [v, setV] = useState(() => {
    const o = Object.fromEntries(FIELDS.map(k => [k, e0[k] != null ? String(e0[k]) : '']));
    return { ...o, appliedOn: o.appliedOn || today(), interviewDate: o.interviewDate || (edit ? '' : today()), status: o.status || 'New', interviewer: o.interviewer || (edit ? '' : user?.name || '') };
  });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = k => e => { const x = e.target.value; setV(o => ({ ...o, [k]: x })); setMsg(null); };
  const setNum = k => e => { const x = e.target.value.replace(/[^\d.]/g, ''); setV(o => ({ ...o, [k]: x })); setMsg(null); };
  const inp = (k, p = {}) => <input value={v[k]} onChange={set(k)} disabled={busy} {...p} />;
  const decided = ['Selected', 'Joined'].includes(v.status);
  const save = async () => {
    if (!v.name.trim()) return setMsg({ k: 'err', t: 'Enter the candidate’s name.' });
    if (v.mobile && !/^[0-9+\-\s]{8,15}$/.test(v.mobile.trim())) return setMsg({ k: 'err', t: 'Check the mobile number.' });
    if (!v.position.trim()) return setMsg({ k: 'err', t: 'Enter the position applied for.' });
    setBusy(true);
    try {
      const fd = toForm({ ...v, companyId }, files, files.map(f => f.name));
      if (edit) await axios.put(`/api/hr/candidates/${edit.id}`, fd, { params: { companyId } }); else await axios.post('/api/hr/candidates', fd, { params: { companyId } });
      onSaved(`${edit ? 'Updated' : 'Added'} candidate ${v.name.trim()}.${edit ? '' : ' Select it and use Print → Interview form for signature.'}`);
    } catch (e) { setMsg({ k: 'err', t: e.response?.data?.error || 'Could not save.' }); }
    finally { setBusy(false); }
  };
  return (
    <div className="sf">
      <div className="sf-hero"><span className="ic"><Svg name="user" size={15} /></span><h1>{edit ? `Edit candidate — ${e0.name}` : 'Add Candidate (Interview)'}</h1><span className="grow" />
        <button type="button" className="sf-b ghost" onClick={() => printInterviewForm({ cand: v.name.trim() ? { ...e0, ...v } : null, company, user })} disabled={busy}>Print interview form</button></div>
      <div className="sf-2" style={{ marginTop: 10 }}>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="user" size={13} /></span><b>Candidate</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Name <i>*</i></th><td>{inp('name', { autoFocus: !edit, placeholder: 'Full name' })}</td></tr>
            <tr><th>Mobile</th><td>{inp('mobile', { inputMode: 'tel', className: 'mono' })}</td></tr>
            <tr><th>E-mail</th><td>{inp('email', { type: 'email' })}</td></tr>
            <tr><th>Address</th><td><textarea rows={2} value={v.address} onChange={set('address')} disabled={busy} /></td></tr>
            <tr><th>Qualification</th><td>{inp('qualification', { placeholder: 'e.g. B.E. Civil, ITI Fitter, B.Com' })}</td></tr>
            <tr><th>Experience</th><td>{inp('experience', { placeholder: 'e.g. 3 years' })}</td></tr>
            <tr><th>Previous employer</th><td>{inp('previousEmployer')}</td></tr>
            <tr><th>Last salary ₹ / month</th><td><input className="num" inputMode="decimal" value={v.currentCtc} onChange={setNum('currentCtc')} disabled={busy} /></td></tr>
            <tr><th>Key skills</th><td>{inp('skills', { placeholder: 'AutoCAD, Tally, welding, site supervision…' })}</td></tr>
            <tr><th>Source</th><td><select value={v.source} onChange={set('source')} disabled={busy}><option value="">—</option>{[...new Set([...SOURCES, v.source].filter(Boolean))].map(s => <option key={s}>{s}</option>)}</select></td></tr>
            {v.source === 'Reference' && <tr><th>Referred by</th><td>{inp('referredBy')}</td></tr>}
          </tbody></table></div>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="file" size={13} /></span><b>Position &amp; interview</b></div>
          <table className="sf-kv"><tbody>
            <tr><th>Position applied for <i>*</i></th><td>{inp('position', { placeholder: 'e.g. Site Engineer' })}</td></tr>
            <tr><th>Department</th><td><select value={v.department} onChange={set('department')} disabled={busy}><option value="">—</option>{[...new Set([...DEPARTMENTS, v.department].filter(Boolean))].map(d => <option key={d}>{d}</option>)}</select></td></tr>
            <tr><th>Proposed remuneration ₹ / month</th><td><input className="num" inputMode="decimal" value={v.expectedCtc} onChange={setNum('expectedCtc')} disabled={busy} /></td></tr>
            <tr><th>Notice period</th><td>{inp('noticePeriod', { placeholder: 'e.g. Immediate, 15 days' })}</td></tr>
            <tr><th>Interview date</th><td><input type="date" value={v.interviewDate} onChange={set('interviewDate')} disabled={busy} /></td></tr>
            <tr><th>Proposed joining</th><td><input type="date" value={v.proposedJoining} onChange={set('proposedJoining')} disabled={busy} /></td></tr>
            <tr><th>Interviewed by</th><td>{inp('interviewer')}</td></tr>
            <tr><th>Rating</th><td><select value={v.rating} onChange={set('rating')} disabled={busy}><option value="">—</option>{['Excellent', 'Good', 'Average', 'Poor'].map(r => <option key={r}>{r}</option>)}</select></td></tr>
            <tr><th>Remarks</th><td><textarea rows={2} value={v.remarks} onChange={set('remarks')} disabled={busy} placeholder="Interviewer's remarks" /></td></tr>
            <tr><th>Result / status</th><td><select value={v.status} onChange={set('status')} disabled={busy}>{[...new Set([...CAND_STATUS, v.status].filter(Boolean))].map(s => <option key={s}>{s}</option>)}</select></td></tr>
            {decided && <>
              <tr><th>Approved position</th><td>{inp('approvedPosition', { placeholder: v.position })}</td></tr>
              <tr><th>Approved remuneration ₹</th><td><input className="num" inputMode="decimal" value={v.approvedSalary} onChange={setNum('approvedSalary')} disabled={busy} /></td></tr>
              <tr><th>Joining date</th><td><input type="date" value={v.approvedJoining} onChange={set('approvedJoining')} disabled={busy} /></td></tr>
            </>}
            <tr><th>Signed form / CV</th><td><label className="sf-lnk" style={{ cursor: 'pointer' }}>+ Attach<input type="file" hidden multiple accept=".pdf,image/*,.doc,.docx" onChange={e => { const l = [...(e.target.files || [])]; e.target.value = ''; setFiles(x => [...x, ...l]); }} /></label>
              {(e0.files || []).map(x => <div key={x.fileName} style={{ fontSize: 12 }}><button type="button" className="sf-lnk" onClick={() => viewHrFile('candidates', e0.id, x, companyId)}>{x.name || x.fileName}</button></div>)}
              {files.map((x, i) => <div key={i} style={{ fontSize: 12, color: '#B54708' }}>{x.name} · uploads on save</div>)}</td></tr>
          </tbody></table></div>
      </div>
      {msg && <div className={`sf-msg ${msg.k}`} role="status">{msg.t}</div>}
      <div className="sf-bar">
        <div className="info">{v.name || 'New candidate'}{v.position ? ` · ${v.position}` : ''}{Number(v.expectedCtc) ? ` · ₹ ${amt(v.expectedCtc)} / month` : ''} · {v.status}</div>
        <button type="button" className="sf-b ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="sf-b pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : edit ? 'Update' : 'Save candidate'}</button>
      </div>
    </div>
  );
}
