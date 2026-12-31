/* Beta — Documents (DMS), side nav → Documents, /api/dms.
 * Every file attached anywhere in the ERP, folder by folder: Sales Order → the order → its files; Purchase Order,
 * Sales Bill, Purchase Bill, DC, GRN, Client, Vendor, Expense … View only — open or download a file.
 * A folder shows only if the login may view that module. Search finds a file by its name, document no. or party. */
import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { Svg } from '../../components/ui/Icon';
import { CSS as SALES_CSS } from './BetaSales';

const TEAL = '#03444f';
const CSS = `
.dm { flex:1; min-height:0; display:grid; grid-template-columns:250px minmax(300px,1fr) minmax(340px,1.15fr); background:#fff; }
.dm-col { min-height:0; overflow:auto; border-right:1px solid #D0D5DD; }
.dm-col:last-child { border-right:0; }
.dm-h { position:sticky; top:0; z-index:1; padding:9px 12px; background:#E8F3F4; border-bottom:1px solid #B9D0D3; font-size:11px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:#344054; display:flex; gap:8px; align-items:center; }
.dm-h .grow { flex:1; }
.dm-h input { flex:1; min-width:0; height:26px; padding:0 8px; border:1px solid #D0D5DD; border-radius:6px; font-size:12px; text-transform:none; letter-spacing:0; font-weight:400; }
.dm-f { width:100%; display:flex; align-items:center; gap:9px; padding:9px 12px; border:0; border-bottom:1px solid #EAECF0; background:#fff; cursor:pointer; text-align:left; font-size:13px; color:#101828; }
.dm-f:hover { background:#F5FAFA; }
.dm-f.on { background:${TEAL}; color:#fff; }
.dm-f.on .dm-s { color:rgba(255,255,255,.75); }
.dm-f.off { color:#98A2B3; }
.dm-f .ic { color:#E9A100; display:flex; }
.dm-f.on .ic { color:#FDE68A; }
.dm-f b { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600; }
.dm-s { font-size:11px; color:#667085; white-space:nowrap; }
.dm-r { width:100%; display:block; padding:8px 12px; border:0; border-bottom:1px solid #EAECF0; background:#fff; cursor:pointer; text-align:left; }
.dm-r:hover { background:#F5FAFA; }
.dm-r.on { background:#E8F3F4; box-shadow:inset 3px 0 0 ${TEAL}; }
.dm-r .t { display:flex; gap:8px; align-items:baseline; font-size:13px; color:#101828; }
.dm-r .t b { font-weight:700; color:${TEAL}; }
.dm-r .t .grow { flex:1; }
.dm-r .p { margin-top:2px; font-size:12px; color:#475467; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dm-file { display:flex; align-items:center; gap:10px; padding:9px 12px; border-bottom:1px solid #EAECF0; font-size:13px; }
.dm-file .ext { flex-shrink:0; width:38px; height:22px; border-radius:4px; font-size:10px; font-weight:800; line-height:22px; text-align:center; color:#fff; background:#667085; }
.dm-file .ext.pdf { background:#D92D20; } .dm-file .ext.img { background:#12B76A; } .dm-file .ext.xls { background:#079455; } .dm-file .ext.doc { background:#1570EF; }
.dm-file .nm { flex:1; min-width:0; }
.dm-file .nm div { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#101828; }
.dm-file .nm small { display:block; font-size:11px; color:#667085; }
.dm-file .nm small i { font-style:normal; color:${TEAL}; font-weight:600; }
.dm-b { flex-shrink:0; height:26px; padding:0 10px; border:1px solid #D0D5DD; border-radius:6px; background:#fff; color:#344054; font-size:12px; font-weight:600; cursor:pointer; }
.dm-b:hover { border-color:${TEAL}; color:${TEAL}; background:#F0F9FA; }
.dm-b.go { background:${TEAL}; border-color:${TEAL}; color:#fff; }
.dm-b.go:hover { background:#02343c; color:#fff; }
.dm-empty { padding:28px 16px; text-align:center; color:#667085; font-size:13px; }
.dm-crumb { padding:8px 14px; border-bottom:1px solid #EAECF0; font-size:12px; color:#667085; background:#FCFCFD; }
.dm-crumb b { color:#101828; }
`;

const size = b => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
const when = t => { if (!t) return ''; const d = new Date(t); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const extOf = n => { const e = (String(n).split('.').pop() || '').toLowerCase(); return e.length > 5 ? '' : e; };
const extCls = e => (e === 'pdf' ? 'pdf' : /^(png|jpe?g|gif|webp|bmp|heic)$/.test(e) ? 'img' : /^(xlsx?|csv)$/.test(e) ? 'xls' : /^(docx?|rtf)$/.test(e) ? 'doc' : '');
const recTitle = r => r.no || (r.id ? `#${r.id}` : 'Not linked to a record');
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', txt: 'text/plain' };

export default function BetaDMS() {
  const { selectedCompany } = useCompany() || {};
  const companyId = selectedCompany?.companyId;
  const [tree, setTree] = useState(null);
  const [err, setErr] = useState('');
  const [fKey, setFKey] = useState('');
  const [rId, setRId] = useState(null);
  const [q, setQ] = useState('');          // search everywhere
  const [rq, setRq] = useState('');        // search inside the folder
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!companyId) return;
    setErr('');
    axios.get('/api/dms/tree', { params: { companyId, ...(reload ? { fresh: 1 } : {}) } })
      .then(r => { const t = Array.isArray(r.data) ? r.data : []; setTree(t); setFKey(k => (t.some(f => f.key === k) ? k : (t.find(f => f.files) || t[0] || {}).key || '')); })
      .catch(e => { setTree([]); setErr(e.response?.data?.error || 'Could not load the documents.'); });
  }, [companyId, reload]);

  const folder = (tree || []).find(f => f.key === fKey) || null;
  const total = useMemo(() => (tree || []).reduce((a, f) => ({ n: a.n + f.files, s: a.s + f.size }), { n: 0, s: 0 }), [tree]);
  const records = useMemo(() => {
    const t = rq.trim().toLowerCase(), list = folder ? folder.records : [];
    return t ? list.filter(r => [r.no, r.party, r.id, ...r.files.map(f => f.name)].join(' ').toLowerCase().includes(t)) : list;
  }, [folder, rq]);
  const rec = folder && rId != null ? folder.records.find(r => r.id === rId) || null : null;
  /* search everywhere: matching files from every folder */
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return null;
    const out = [];
    (tree || []).forEach(f => f.records.forEach(r => {
      const head = [f.label, r.no, r.party, r.id].join(' ').toLowerCase();
      r.files.forEach(x => { if (head.includes(t) || x.name.toLowerCase().includes(t)) out.push({ f, r, x }); });
    }));
    return out.slice(0, 500);
  }, [tree, q]);

  const fetchBlob = path => axios.get('/api/dms/file', { params: { companyId, path }, responseType: 'blob' });
  const open = async x => {
    const w = window.open('', '_blank');
    try {
      const r = await fetchBlob(x.path);
      const url = URL.createObjectURL(new Blob([r.data], { type: MIME[extOf(x.name)] || r.data.type || 'application/octet-stream' }));
      if (w) w.location.href = url; else window.open(url, '_blank');
    } catch { if (w) w.close(); window.alert('Could not open the file.'); }
  };
  const download = async x => {
    try {
      const r = await fetchBlob(x.path);
      const url = URL.createObjectURL(r.data), a = document.createElement('a');
      a.href = url; a.download = x.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch { window.alert('Could not download the file.'); }
  };
  const fileRow = (x, sub) => {
    const e = extOf(x.name);
    return (
      <div className="dm-file" key={x.path}>
        <span className={`ext ${extCls(e)}`}>{(e || 'file').toUpperCase()}</span>
        <div className="nm" title={x.name}><div>{x.name}</div><small>{sub}{size(x.size)} · {when(x.at)}</small></div>
        <button type="button" className="dm-b go" onClick={() => open(x)}>Open</button>
        <button type="button" className="dm-b" onClick={() => download(x)} aria-label={`Download ${x.name}`}>Download</button>
      </div>
    );
  };

  return (
    <div className="sb">
      <style>{SALES_CSS + CSS}</style>
      <div className="sb-tabs" role="tablist">
        <button type="button" role="tab" aria-selected className="sb-tab on">DMS — Documents{tree && <span className="n">{total.n}</span>}</button>
        <div className="sb-slot">
          <input className="sb-search" placeholder="Search all documents — file name, document no., party…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search all documents" />
          <span className="sb-chk" style={{ display: 'flex', alignItems: 'center', fontSize: 12, color: '#475467' }}>{tree ? `${total.n} files · ${size(total.s)}` : 'Loading…'}</span>
          <button type="button" className="sb-chk" style={{ background: '#fff', cursor: 'pointer', fontWeight: 600, color: TEAL }} onClick={() => setReload(x => x + 1)}><Svg name="refresh" size={13} /> Refresh</button>
        </div>
      </div>
      {err && <div className="sb-note" role="alert">{err}</div>}
      {hits ? (
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', background: '#fff' }}>
          <div className="dm-crumb">{hits.length ? <><b>{hits.length}{hits.length === 500 ? '+' : ''}</b> file{hits.length === 1 ? '' : 's'} match “{q}”</> : <>Nothing matches “{q}”.</>}</div>
          {hits.map(({ f, r, x }) => fileRow(x, <><i>{f.label} › {recTitle(r)}</i>{r.party ? ` · ${r.party}` : ''} · </>))}
        </div>
      ) : (
        <div className="dm">
          <div className="dm-col">
            <div className="dm-h">Folders</div>
            {tree === null ? <div className="dm-empty">Loading…</div> : !tree.length ? <div className="dm-empty">No folders you can see.</div>
              : tree.map(f => (
                <button key={f.key} type="button" className={`dm-f${f.key === fKey ? ' on' : ''}${f.files ? '' : ' off'}`} onClick={() => { setFKey(f.key); setRId(null); setRq(''); }} aria-pressed={f.key === fKey}>
                  <span className="ic"><Svg name="folder" size={15} /></span><b>{f.label}</b>
                  <span className="dm-s">{f.files ? `${f.files} · ${size(f.size)}` : 'empty'}</span>
                </button>
              ))}
          </div>
          <div className="dm-col">
            <div className="dm-h">{folder ? folder.label : 'Documents'}<input placeholder="Search in this folder" value={rq} onChange={e => setRq(e.target.value)} aria-label="Search in this folder" /></div>
            {!folder ? null : !folder.records.length ? <div className="dm-empty">No files in {folder.label} yet.</div>
              : !records.length ? <div className="dm-empty">Nothing matches “{rq}”.</div>
                : records.map(r => (
                  <button key={r.id || '_'} type="button" className={`dm-r${rec && rec.id === r.id ? ' on' : ''}`} onClick={() => setRId(r.id)} aria-pressed={!!rec && rec.id === r.id}>
                    <div className="t"><b>{recTitle(r)}</b><span className="grow" /><span className="dm-s">{r.files.length} file{r.files.length === 1 ? '' : 's'} · {size(r.size)}</span></div>
                    <div className="p">{r.party || '—'}{r.date ? ` · ${when(r.date)}` : ''}</div>
                  </button>
                ))}
          </div>
          <div className="dm-col">
            <div className="dm-h">Files<span className="grow" />{rec && <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600 }}>{rec.files.length}</span>}</div>
            {rec ? <>
              <div className="dm-crumb">{folder.label} › <b>{recTitle(rec)}</b>{rec.party ? ` · ${rec.party}` : ''}</div>
              {rec.files.map(x => fileRow(x, ''))}
            </> : <div className="dm-empty">{folder && folder.records.length ? 'Select a document to see its files.' : ''}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
