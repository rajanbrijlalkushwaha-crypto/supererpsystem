/* Top bar: who is using the company's e-way bill / GST portal login right now. One login can be open in one place
   at a time, so a job waits while another user's job has it — everyone sees whose it is. Hidden when nobody uses it. */
import React, { useEffect, useState } from 'react';
import axios from 'axios';

const KIND = { generate: 'generating e-way bill', cancel: 'cancelling e-way bill', check: 'checking e-way bill', gstret: 'downloading GST returns' };
const hm = iso => { try { return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

const CSS = `
.pu { display:inline-flex; align-items:center; gap:6px; height:26px; padding:0 10px; border-radius:13px; font-size:11.5px; font-weight:600; white-space:nowrap; max-width:340px; overflow:hidden; text-overflow:ellipsis; cursor:default; }
.pu.oth { background:#FFFAEB; color:#B54708; border:1px solid #FEC84B; }
.pu.me { background:#E8F3F4; color:#03444f; border:1px solid #B9D0D3; }
.pu i { width:8px; height:8px; border-radius:50%; background:currentColor; flex-shrink:0; animation:pu-b 1.4s ease-in-out infinite; }
@keyframes pu-b { 50% { opacity:.25; } }
@media (prefers-reduced-motion: reduce) { .pu i { animation:none; } }`;

export default function PortalUse() {
  const [list, setList] = useState([]);
  useEffect(() => {
    let on = true, t = null;
    const load = () => {
      if (document.hidden) { t = setTimeout(load, 15000); return; }
      axios.get('/api/eway-helper/portal-use').then(r => { if (on) setList(Array.isArray(r.data) ? r.data : []); }).catch(() => { if (on) setList([]); })
        .finally(() => { if (on) t = setTimeout(load, 15000); });
    };
    load();
    return () => { on = false; clearTimeout(t); };
  }, []);
  if (!list.length) return null;
  return (
    <>
      <style>{CSS}</style>
      {list.map(u => {
        const what = `${KIND[u.kind] || 'using it'}${u.docs?.length ? ` — ${u.docs.join(', ')}` : u.ewbNo ? ` ${u.ewbNo}` : ''}`;
        const tip = `The ${u.name} login is in use by ${u.mine ? 'you' : u.userName} since ${hm(u.since)} (${what}).`
          + (u.waiting?.length ? ` Waiting next: ${u.waiting.join(', ')}.` : '')
          + (u.mine ? '' : ' Your e-way / GST job waits and starts by itself when it is free.');
        return (
          <span key={u.portal} className={`pu ${u.mine ? 'me' : 'oth'}`} role="status" title={tip}>
            <i />{u.portal === 'gst' ? 'GST portal' : 'E-Way portal'}: {u.mine ? 'in use by you' : `in use by ${u.userName || 'another user'}`}
            {u.waiting?.length ? ` · ${u.waiting.length} waiting` : ''}
          </span>
        );
      })}
    </>
  );
}
