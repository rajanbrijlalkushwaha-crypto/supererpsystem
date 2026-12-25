/* Beta — Manufacturing locations (workshop / factory / job-work unit): the full address form and the list.
 * Same records as the classic Locations page (/api/manufacturing/locations); the address is kept in parts
 * (address, area, city, district, state + code, pincode, country), with GSTIN, contact person, phone and e-mail. */
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { Svg } from '../../components/ui/Icon';
import { useClearSel } from './BetaSales';
import { STATE_NAMES, stateCode } from './BetaEwayJson';
import { words, hit } from './BetaAccKit';
import { GSTIN_CHECK } from '../../utils/gstin';

const TYPES = ['Factory', 'Workshop', 'Job work (vendor)', 'Warehouse', 'Site'];
const GSTIN_RE = GSTIN_CHECK;

/* one line of the address, for lists and prints */
export const locAddress = l => [l.address, l.address2, l.city, l.district && l.district !== l.city ? l.district : '', l.state, l.pincode].map(x => String(x || '').trim()).filter(Boolean).join(', ');

export function LocationForm({ companyId, edit, onSaved, onCancel, compact }) {
  const e0 = edit || {};
  const [v, setV] = useState(() => ({ name: e0.name || '', type: e0.type || 'Factory', address: e0.address || '', address2: e0.address2 || '', city: e0.city || '', district: e0.district || '',
    state: e0.state || '', pincode: e0.pincode || '', country: e0.country || 'India', gstin: e0.gstin || '', contactPerson: e0.contactPerson || '', phone: e0.phone || '', email: e0.email || '',
    capacity: e0.capacity || '', status: e0.status || 'active', notes: e0.notes || '' }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = k => e => { const x = e.target.value; setV(o => ({ ...o, [k]: x })); setMsg(null); };
  const setGstin = e => {
    const g = e.target.value.toUpperCase().replace(/\s/g, '').slice(0, 15);
    setV(o => { const c = parseInt(g.slice(0, 2), 10), st = STATE_NAMES.find(([k]) => k === c); return { ...o, gstin: g, state: !o.state && st ? st[1] : o.state }; });
    setMsg(null);
  };
  const save = async () => {
    const t = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x).trim()]));
    if (!t.name) return setMsg('Give the location a name.');
    if (!t.address) return setMsg('Write the address (building, street).');
    if (!t.city) return setMsg('Write the city.');
    if (!t.state) return setMsg('Choose the state.');
    if (t.pincode && !/^\d{6}$/.test(t.pincode)) return setMsg('The pincode has 6 digits.');
    if (t.gstin && !GSTIN_RE.test(t.gstin)) return setMsg('The GSTIN does not look right (15 characters, e.g. 24ABCDE1234F1Z5).');
    if (t.phone && t.phone.replace(/\D/g, '').length < 10) return setMsg('The phone number looks short.');
    if (t.email && !/^\S+@\S+\.\S+$/.test(t.email)) return setMsg('The e-mail does not look right.');
    const code = stateCode(t.state, t.gstin);
    const body = { ...t, stateCode: code ? String(code).padStart(2, '0') : '', companyId };
    setBusy(true);
    try {
      const r = edit ? await axios.put(`/api/manufacturing/locations/${edit.id}`, body, { params: { companyId } }) : await axios.post('/api/manufacturing/locations', body, { params: { companyId } });
      onSaved({ ...e0, ...body, id: edit ? edit.id : r.data?.id }, `${edit ? 'Updated' : 'Added'} location ${t.name}.`);
    } catch (e) { setMsg(e.response?.data?.error || 'Could not save the location.'); }
    finally { setBusy(false); }
  };
  const row = (label, el, req) => <tr><th>{label}{req && <span style={{ color: '#B42318' }}> *</span>}</th><td>{el}</td></tr>;
  return (
    <div className={compact ? '' : 'sf'}>
      {!compact && <div className="sf-hero"><span className="ic"><Svg name="factory" size={15} /></span><h1>{edit ? `Edit location ${e0.name}` : 'Add manufacturing location'}</h1><span className="grow" /></div>}
      <div className="sf-2" style={{ marginTop: compact ? 0 : 10 }}>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="factory" size={13} /></span><b>Location</b></div>
          <table className="sf-kv"><tbody>
            {row('Name', <input value={v.name} onChange={set('name')} placeholder="e.g. Main factory, Changodar" autoFocus aria-label="Location name" />, true)}
            {row('Type', <select value={v.type} onChange={set('type')} aria-label="Type">{[...new Set([...TYPES, v.type])].map(t => <option key={t}>{t}</option>)}</select>)}
            {row('GSTIN', <input value={v.gstin} onChange={setGstin} placeholder="If the unit has its own GST no." aria-label="GSTIN" style={{ textTransform: 'uppercase' }} />)}
            {row('Contact person', <input value={v.contactPerson} onChange={set('contactPerson')} placeholder="Supervisor / in-charge" aria-label="Contact person" />)}
            {row('Phone', <input value={v.phone} onChange={set('phone')} inputMode="tel" placeholder="Mobile / landline" aria-label="Phone" />)}
            {row('E-mail', <input value={v.email} onChange={set('email')} inputMode="email" aria-label="E-mail" />)}
            {row('Capacity', <input value={v.capacity} onChange={set('capacity')} placeholder="e.g. 10 units / day" aria-label="Capacity" />)}
            {row('Status', <select value={v.status} onChange={set('status')} aria-label="Status"><option value="active">Active</option><option value="inactive">Inactive</option></select>)}
          </tbody></table></div>
        <div className="sf-card"><div className="sf-ch"><span className="ico"><Svg name="globe" size={13} /></span><b>Address</b></div>
          <table className="sf-kv"><tbody>
            {row('Address', <input value={v.address} onChange={set('address')} placeholder="Plot / shed no., building, street" aria-label="Address line 1" />, true)}
            {row('Area / landmark', <input value={v.address2} onChange={set('address2')} placeholder="GIDC, industrial estate, near…" aria-label="Address line 2" />)}
            {row('City', <input value={v.city} onChange={set('city')} aria-label="City" />, true)}
            {row('District', <input value={v.district} onChange={set('district')} aria-label="District" />)}
            {row('State', <select value={v.state} onChange={set('state')} aria-label="State"><option value="">— choose —</option>
              {v.state && !STATE_NAMES.some(([, nm]) => nm.toLowerCase() === v.state.toLowerCase()) && <option value={v.state}>{v.state}</option>}
              {STATE_NAMES.map(([c, nm]) => <option key={c} value={nm}>{nm} ({String(c).padStart(2, '0')})</option>)}</select>, true)}
            {row('Pincode', <input value={v.pincode} onChange={e => { const x = e.target.value.replace(/\D/g, '').slice(0, 6); setV(o => ({ ...o, pincode: x })); setMsg(null); }} inputMode="numeric" aria-label="Pincode" />)}
            {row('Country', <input value={v.country} onChange={set('country')} aria-label="Country" />)}
            {row('Notes', <input value={v.notes} onChange={set('notes')} placeholder="Optional" aria-label="Notes" />)}
          </tbody></table></div>
      </div>
      {msg && <div className="sf-msg err" role="status">{msg}</div>}
      <div className="sf-bar">
        <div className="info">{locAddress(v) || 'Address not filled yet'}</div>
        <button type="button" className="sf-b ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="sf-b pri" onClick={save} disabled={busy}>{busy ? 'Saving…' : edit ? 'Update location' : 'Save location'}</button>
      </div>
    </div>
  );
}

export function LocationList({ rows, companyId, slot, canAdd, canEdit, canDel, onAdd, onEdit, onChanged }) {
  const [qs, setQ] = useState('');
  const [selId, setSelId] = useState(null);
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  useClearSel(ask ? null : selId, setSelId, '.sb-t tbody tr, .sb-tools, .sb-ask');
  const w = words(qs);
  const list = useMemo(() => (rows || []).filter(l => hit(`${l.name} ${l.type} ${locAddress(l)} ${l.gstin || ''} ${l.contactPerson || ''} ${l.phone || ''}`, w)), [rows, w.join(' ')]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sel = list.find(l => l.id === selId) || null;
  const del = async l => {
    setBusy(true);
    try { await axios.delete(`/api/manufacturing/locations/${l.id}`, { params: { companyId } }); setAsk(null); setSelId(null); onChanged(`Deleted location ${l.name}.`); }
    catch (e) { onChanged(e.response?.data?.error || 'Could not delete.'); } finally { setBusy(false); }
  };
  return (
    <>
      {slot && createPortal(<>
        <input className="sb-search" value={qs} onChange={e => setQ(e.target.value)} placeholder="Search name, city, GSTIN…" aria-label="Search locations" style={{ width: 200 }} />
        <div className="sb-tools">
          <span className="sb-picked">{sel ? <>Selected: <b>{sel.name}</b></> : 'Click a location to select'}</span>
          {canAdd && <button type="button" className="sb-tbtn" onClick={onAdd}><Svg name="plus" size={13} />Add location</button>}
          {canEdit && <button type="button" className="sb-tbtn" disabled={!sel} onClick={() => onEdit(sel)}><Svg name="settings" size={13} />Edit</button>}
          {canDel && <button type="button" className="sb-tbtn del" disabled={!sel} onClick={() => setAsk(sel)}><Svg name="x" size={13} />Delete</button>}
        </div>
      </>, slot)}
      {ask && <div className="sb-ask" role="alertdialog" aria-label="Confirm delete"><span>Delete location <b>{ask.name}</b>? Job sheets keep the name already written on them.</span>
        <button type="button" className="sb-abtn" onClick={() => setAsk(null)} disabled={busy}>Keep</button>
        <button type="button" className="sb-abtn danger" onClick={() => del(ask)} disabled={busy}>{busy ? 'Deleting…' : 'Yes, delete'}</button></div>}
      <div className="sb-list">
        <table className="sb-t">
          <thead><tr><th className="r" style={{ width: 40 }}>Sr</th><th>Name</th><th>Type</th><th>Address</th><th>State</th><th>GSTIN</th><th>Contact</th><th>Capacity</th><th>Status</th></tr></thead>
          <tbody>
            {rows === null ? <tr><td colSpan={9} className="sb-empty">Loading…</td></tr>
              : !list.length ? <tr><td colSpan={9} className="sb-empty">{qs ? `No location matches “${qs}”.` : 'No location yet — add the factory / workshop where jobs are made.'}</td></tr>
                : list.map((l, i) => (
                  <tr key={l.id} className={selId === l.id ? 'sel' : ''} onClick={() => setSelId(l.id)} onDoubleClick={() => canEdit && onEdit(l)} style={{ cursor: 'pointer' }}>
                    <td className="r">{i + 1}</td><td><b>{l.name}</b></td><td>{l.type || '—'}</td>
                    <td style={{ whiteSpace: 'normal' }}>{locAddress(l) || <span style={{ color: '#B54708' }}>Address not filled — Edit to add it</span>}</td>
                    <td>{l.state ? `${l.state}${l.stateCode ? ` (${l.stateCode})` : ''}` : '—'}</td><td>{l.gstin || '—'}</td>
                    <td>{[l.contactPerson, l.phone].filter(Boolean).join(' · ') || '—'}</td><td>{l.capacity || '—'}</td>
                    <td><span className="ac-pill" style={l.status === 'inactive' ? { background: '#F2F4F7', color: '#667085' } : { background: '#ECFDF3', color: '#067647' }}>{l.status === 'inactive' ? 'Inactive' : 'Active'}</span></td>
                  </tr>))}
          </tbody>
        </table>
      </div>
    </>
  );
}
