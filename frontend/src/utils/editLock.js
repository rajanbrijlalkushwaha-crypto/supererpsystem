/* "Being edited by …" — an open edit form tells the server every 20 s; the others who have the same record open come
   back. useEditing(module) gives a list page every record of that module open now (refreshed every 20 s). */
import { useEffect, useState } from 'react';
import axios from 'axios';
import { useChat } from '../context/ChatContext';

const tokenOf = () => { try { return sessionStorage.getItem('erp_token') || ''; } catch { return ''; } };

const BEAT = 20000;

/* in an edit form: returns the other users who have this record open [{ userName, since }] */
export function useEditLock(module, id) {
  const [others, setOthers] = useState([]);
  const { socketRef } = useChat() || {};
  useEffect(() => {
    if (!module || !id) return undefined;
    let on = true;
    // the socket id ties the mark to this tab: closing the tab / window drops the socket and the mark ends at once
    const beat = () => axios.post('/api/edit-lock', { module, id: String(id), sid: socketRef?.current?.id || '' })
      .then(r => { if (on) setOthers(Array.isArray(r.data?.others) ? r.data.others : []); }).catch(() => {});
    beat();
    const t = setInterval(beat, BEAT);
    const bye = () => { try { fetch(`/api/edit-lock?module=${encodeURIComponent(module)}&id=${encodeURIComponent(id)}`, { method: 'DELETE', keepalive: true, credentials: 'include', headers: tokenOf() ? { Authorization: `Bearer ${tokenOf()}` } : {} }); } catch { /* gone */ } };
    // someone else opened / closed it: ask again now
    const s = socketRef?.current, onChg = x => { if (x && x.module === module) beat(); };
    if (s) { s.on('edit:changed', onChg); s.on('connect', beat); }   // reconnected = a new socket id: tell it now
    window.addEventListener('pagehide', bye);
    return () => {
      on = false; clearInterval(t); window.removeEventListener('pagehide', bye); if (s) { s.off('edit:changed', onChg); s.off('connect', beat); }
      axios.delete('/api/edit-lock', { params: { module, id: String(id) } }).catch(() => {});
    };
  }, [module, id]);   // eslint-disable-line react-hooks/exhaustive-deps
  return others;
}

/* in a list: { [id]: [{ userName, since, mine }] } of the records open for editing now */
export function useEditing(module) {
  const [map, setMap] = useState({});
  const { socketRef } = useChat() || {};
  useEffect(() => {
    let on = true, t = null;
    const load = () => {
      if (document.hidden) { t = setTimeout(load, BEAT); return; }
      axios.get('/api/edit-lock', { params: { module } }).then(r => {
        if (!on) return;
        const m = {};
        (Array.isArray(r.data) ? r.data : []).forEach(x => { (m[x.id] = m[x.id] || []).push(x); });
        setMap(m);
      }).catch(() => {}).finally(() => { if (on) t = setTimeout(load, BEAT); });
    };
    load();
    // a form opened / closed anywhere: read again at once (the 20 s check stays as a fallback)
    const s = socketRef?.current, onChg = x => { if (x && x.module === module) { clearTimeout(t); load(); } };
    if (s) s.on('edit:changed', onChg);
    return () => { on = false; clearTimeout(t); if (s) s.off('edit:changed', onChg); };
  }, [module]);   // eslint-disable-line react-hooks/exhaustive-deps
  return map;
}

export const sinceText = iso => { try { return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
