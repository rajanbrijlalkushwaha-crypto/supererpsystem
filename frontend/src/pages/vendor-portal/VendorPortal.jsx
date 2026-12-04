import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { useVendorAuth } from '../../context/VendorAuthContext';
import { VP_CSS, DashboardTab, PosTab, DuesTab, GrnTab, BillsTab, PaymentsTab, RejectedTab, ProfileTab, money } from './VendorLedger';

const F  = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const P  = '#1D4ED8';
const BD = '#E2E8F0';
const G  = '#059669';
const R  = '#DC2626';
const O  = '#D97706';


const fmtSz= b => b>1048576?`${(b/1048576).toFixed(1)} MB`:`${Math.round(b/1024)} KB`;

/* ─── Create Bill Modal ─── */
function CreateBillModal({ po, token, onClose, onCreated }) {
  // build already-billed qty map from existing bills
  const billedMap = {};
  (po.vendorBills || []).forEach(b => {
    (b.billItems || []).forEach(bi => {
      const k = (bi.itemName || '').toLowerCase().trim();
      billedMap[k] = (billedMap[k] || 0) + (parseFloat(bi.billedQty) || 0);
    });
  });

  // initialise rows — one per PO item, pre-filled with remaining qty
  const initRows = po.items.map(it => {
    const k = (it.itemName || '').toLowerCase().trim();
    const alreadyBilled = billedMap[k] || 0;
    const remaining = Math.max(0, (parseFloat(it.qty) || 0) - alreadyBilled);
    return { itemName: it.itemName, hsnCode: it.hsnCode || '', poQty: it.qty, unit: it.unit || 'NOS', rate: it.rate, gstPercent: it.gstPercent, alreadyBilled, billedQty: remaining };
  });

  const allCovered = po.items.length > 0 && po.items.every(it => {
    const k = (it.itemName || '').toLowerCase().trim();
    return (billedMap[k] || 0) >= (parseFloat(it.qty) || 0);
  });

  const [invoiceNo,   setInvoiceNo]   = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [description, setDescription]= useState('');
  const [notes,       setNotes]       = useState('');
  const [rows,        setRows]        = useState(initRows);
  const [file,        setFile]        = useState(null);
  const [saving,      setSaving]      = useState(false);
  const [err,         setErr]         = useState('');
  const fileRef = useRef();

  const setQty = (i, v) => setRows(p => p.map((r,idx) => idx===i ? {...r, billedQty: v} : r));

  // calculate totals from rows
  const totals = rows.reduce((acc, r) => {
    const qty  = parseFloat(r.billedQty) || 0;
    const rate = parseFloat(r.rate)      || 0;
    const gstP = parseFloat(r.gstPercent)|| 0;
    const net  = qty * rate;
    const gst  = net * gstP / 100;
    acc.net  += net;
    acc.gst  += gst;
    acc.total+= net + gst;
    return acc;
  }, { net:0, gst:0, total:0 });

  const submit = async () => {
    if (!invoiceNo.trim()) { setErr('Invoice number is required.'); return; }
    if (!invoiceDate)      { setErr('Invoice date is required.'); return; }
    const hasQty = rows.some(r => parseFloat(r.billedQty) > 0);
    if (!hasQty) { setErr('Enter qty for at least one item.'); return; }
    // Validate no item exceeds remaining
    for (const r of rows) {
      const max = (parseFloat(r.poQty) || 0) - (r.alreadyBilled || 0);
      if ((parseFloat(r.billedQty) || 0) > max + 0.0001) {
        setErr(`Qty for "${r.itemName}" exceeds remaining balance (${max} ${r.unit}).`);
        return;
      }
    }
    setSaving(true); setErr('');
    try {
      const billItems = rows
        .filter(r => parseFloat(r.billedQty) > 0)
        .map(r => ({ itemName:r.itemName, hsnCode:r.hsnCode, billedQty:parseFloat(r.billedQty), unit:r.unit, rate:parseFloat(r.rate)||0, gstPercent:parseFloat(r.gstPercent)||0 }));
      const fd = new FormData();
      fd.append('invoiceNo',   invoiceNo);
      fd.append('invoiceDate', invoiceDate);
      fd.append('description', description);
      fd.append('notes',       notes);
      fd.append('billItems',   JSON.stringify(billItems));
      if (file) fd.append('billFile', file);
      const r = await fetch(`/api/vendor-portal/purchase-orders/${po.orderId}/create-bill`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await r.json();
      if (data.success) onCreated(data.bill);
      else setErr(data.error || 'Failed to submit bill.');
    } catch { setErr('Network error. Please try again.'); }
    setSaving(false);
  };

  const inpSt = { height:30, padding:'0 8px', border:`1px solid ${BD}`, borderRadius:4, fontSize:12, fontFamily:F, outline:'none', width:'100%', boxSizing:'border-box' };
  const lbl = (t, req) => <div style={{ fontSize:11, fontWeight:600, color:'#374151', marginBottom:3 }}>{t}{req&&<span style={{color:R}}> *</span>}</div>;

  if (allCovered) return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.55)', zIndex:2000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
      <div style={{ background:'#fff', width:'100%', maxWidth:440, borderRadius:10, overflow:'hidden', boxShadow:'0 20px 60px rgba(0,0,0,0.35)', fontFamily:F }}>
        <div style={{ background:`linear-gradient(135deg,#1E293B,${P})`, padding:'14px 20px', display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          <div style={{ fontSize:14, fontWeight:800, color:'#fff' }}>🧾 Create Bill</div>
          <button onClick={onClose} style={{ background:'rgba(255,255,255,0.15)', border:'1px solid rgba(255,255,255,0.3)', color:'#fff', width:28, height:28, borderRadius:6, cursor:'pointer', fontSize:16 }}>✕</button>
        </div>
        <div style={{ padding:'28px 24px', textAlign:'center' }}>
          <div style={{ fontSize:36, marginBottom:12 }}>✅</div>
          <div style={{ fontSize:14, fontWeight:700, color:'#065F46', marginBottom:8 }}>All Items Fully Billed</div>
          <div style={{ fontSize:12, color:'#374151', lineHeight:1.7 }}>All quantities for this PO have already been billed. No further bill can be submitted.</div>
          <button onClick={onClose} style={{ marginTop:18, padding:'8px 24px', background:P, color:'#fff', border:'none', borderRadius:6, cursor:'pointer', fontSize:12, fontWeight:700, fontFamily:F }}>Close</button>
        </div>
      </div>
    </div>
  );

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.55)', zIndex:2000, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
      <div style={{ background:'#fff', width:'100%', maxWidth:680, maxHeight:'92vh', display:'flex', flexDirection:'column', borderRadius:10, overflow:'hidden', boxShadow:'0 20px 60px rgba(0,0,0,0.35)', fontFamily:F }}>
        <div style={{ background:`linear-gradient(135deg,#1E293B,${P})`, padding:'13px 20px', display:'flex', alignItems:'center', justifyContent:'space-between', flexShrink:0 }}>
          <div>
            <div style={{ fontSize:14, fontWeight:800, color:'#fff' }}>🧾 Create Bill / Invoice</div>
            <div style={{ fontSize:11, color:'rgba(255,255,255,0.7)', marginTop:2 }}>for {po.poNumber}</div>
          </div>
          <button onClick={onClose} style={{ background:'rgba(255,255,255,0.15)', border:'1px solid rgba(255,255,255,0.3)', color:'#fff', width:28, height:28, borderRadius:6, cursor:'pointer', fontSize:16 }}>✕</button>
        </div>

        <div style={{ flex:1, overflowY:'auto', padding:'16px 20px', display:'flex', flexDirection:'column', gap:12 }}>
          {/* Invoice header */}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
            <div>{lbl('Invoice No.',true)}<input value={invoiceNo} onChange={e=>setInvoiceNo(e.target.value)} placeholder="e.g. INV-2026-001" style={inpSt}/></div>
            <div>{lbl('Invoice Date',true)}<input type="date" value={invoiceDate} onChange={e=>setInvoiceDate(e.target.value)} style={inpSt}/></div>
          </div>

          {/* Item qty table */}
          <div>
            <div style={{ fontSize:11, fontWeight:700, color:P, marginBottom:6 }}>Item Quantities Being Billed <span style={{color:R}}>*</span></div>
            <div style={{ border:`1px solid ${BD}`, borderRadius:4, overflowX:'auto' }}>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11 }}>
                <thead>
                  <tr style={{ background:P }}>
                    {['Item','PO Qty','Already Billed','Remaining','Qty to Bill','Unit','Rate','GST%','Amount'].map(h=>(
                      <th key={h} style={{ padding:'5px 7px', color:'#fff', fontWeight:700, whiteSpace:'nowrap', textAlign:['PO Qty','Already Billed','Remaining','Qty to Bill','Rate','Amount'].includes(h)?'right':'left', borderRight:'1px solid #3B82F6' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r,i)=>{
                    const qty  = parseFloat(r.billedQty)||0;
                    const net  = qty*(parseFloat(r.rate)||0);
                    const gst  = net*(parseFloat(r.gstPercent)||0)/100;
                    const remaining = Math.max(0,(parseFloat(r.poQty)||0)-(r.alreadyBilled||0));
                    const overQty = qty > remaining + 0.0001;
                    return(
                      <tr key={i} style={{ background:i%2===0?'#fff':'#F8FAFC' }}>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, fontWeight:600 }}>{r.itemName}</td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, textAlign:'right' }}>{r.poQty} {r.unit}</td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, textAlign:'right', color:r.alreadyBilled>0?O:'#9CA3AF' }}>{r.alreadyBilled}</td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, textAlign:'right', fontWeight:700, color:remaining>0?G:R }}>{remaining}</td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, width:80 }}>
                          <input type="number" min="0" max={remaining} step="any" value={r.billedQty}
                            onChange={e=>setQty(i,e.target.value)}
                            style={{ width:'100%', height:26, padding:'0 5px', border:`1px solid ${overQty?R:BD}`, borderRadius:3, fontSize:11, fontFamily:F, textAlign:'right', outline:'none', background:overQty?'#FEF2F2':'#fff' }}/>
                        </td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, color:'#6B7280' }}>{r.unit}</td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, textAlign:'right' }}>{money(Number(r.rate||0))}</td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, textAlign:'right' }}>{r.gstPercent}%</td>
                        <td style={{ padding:'4px 7px', border:`1px solid ${BD}`, textAlign:'right', fontWeight:700, color:P }}>{money((net+gst))}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ background:'#EFF6FF' }}>
                    <td colSpan={8} style={{ padding:'5px 7px', fontWeight:700, textAlign:'right', fontFamily:F }}>Total</td>
                    <td style={{ padding:'5px 7px', fontWeight:800, textAlign:'right', color:P, fontFamily:F }}>{money(totals.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {/* Summary */}
            {totals.net > 0 && (
              <div style={{ display:'flex', gap:16, marginTop:6, fontSize:11, color:'#374151', fontFamily:F }}>
                <span>Net: <strong>{money(totals.net)}</strong></span>
                <span>GST: <strong style={{color:O}}>{money(totals.gst)}</strong></span>
                <span>Total: <strong style={{color:G}}>{money(totals.total)}</strong></span>
              </div>
            )}
          </div>

          <div>{lbl('Description / Work Done',false)}
            <textarea value={description} onChange={e=>setDescription(e.target.value)} placeholder="Describe goods / work supplied…" rows={2}
              style={{ width:'100%', padding:'5px 8px', border:`1px solid ${BD}`, borderRadius:4, fontSize:12, fontFamily:F, resize:'vertical', outline:'none', boxSizing:'border-box' }}/>
          </div>

          <div>
            {lbl('Attach Invoice PDF / Image (optional)',false)}
            <input ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.doc,.docx"
              onChange={e=>setFile(e.target.files[0]||null)} style={{ fontSize:11, fontFamily:F, width:'100%' }}/>
            {file && <div style={{ fontSize:10, color:G, marginTop:3 }}>✓ {file.name} ({fmtSz(file.size)})</div>}
          </div>

          <div>{lbl('Notes / Remarks',false)}
            <textarea value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Any remarks…" rows={2}
              style={{ width:'100%', padding:'5px 8px', border:`1px solid ${BD}`, borderRadius:4, fontSize:12, fontFamily:F, resize:'vertical', outline:'none', boxSizing:'border-box' }}/>
          </div>

          {err && <div style={{ padding:'8px 12px', background:'#FEF2F2', border:`1px solid #FCA5A5`, borderRadius:5, fontSize:12, color:R, fontWeight:600 }}>{err}</div>}
        </div>

        <div style={{ padding:'10px 20px', borderTop:`1px solid ${BD}`, display:'flex', gap:10, justifyContent:'flex-end', flexShrink:0, background:'#F8FAFC' }}>
          <button onClick={onClose} style={{ padding:'7px 18px', borderRadius:6, border:`1px solid ${BD}`, background:'#fff', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:F }}>Cancel</button>
          <button onClick={submit} disabled={saving}
            style={{ padding:'7px 22px', borderRadius:6, border:'none', background:saving?'#9CA3AF':G, color:'#fff', fontSize:12, fontWeight:700, cursor:saving?'default':'pointer', fontFamily:F }}>
            {saving?'Submitting…':'✓ Submit Bill'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════ ACTIVATION PENDING ════════════════════════ */
function ActivationPending({ vendor, vendorLogout }) {
  return (
    <div style={{ fontFamily:F, background:'linear-gradient(135deg,#1E293B,#2563EB)', minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
      <div style={{ background:'#fff', borderRadius:16, boxShadow:'0 24px 60px rgba(0,0,0,0.3)', width:'100%', maxWidth:480, overflow:'hidden' }}>
        <div style={{ background:'linear-gradient(135deg,#1E293B,#2563EB)', padding:'24px 28px' }}>
          <div style={{ fontSize:11, color:'rgba(255,255,255,0.6)', fontWeight:600, letterSpacing:'1.5px', textTransform:'uppercase', marginBottom:6 }}>Epsilon Enterprise</div>
          <div style={{ fontSize:20, fontWeight:800, color:'#fff' }}>Vendor Portal</div>
        </div>
        <div style={{ padding:'32px 28px', textAlign:'center' }}>
          <div style={{ fontSize:48, marginBottom:12 }}>⏳</div>
          <div style={{ fontSize:18, fontWeight:800, color:'#1E293B', marginBottom:8 }}>Activation In Progress</div>
          <div style={{ fontSize:13, color:'#64748B', lineHeight:1.7, marginBottom:20 }}>
            Welcome, <strong>{vendor?.name}</strong>! Your registration is under review. You'll be notified once activated.
          </div>
          {vendor?.trackingNo && (
            <div style={{ background:'#EFF6FF', border:'2px dashed #93C5FD', borderRadius:8, padding:'14px', marginBottom:20 }}>
              <div style={{ fontSize:10, color:P, fontWeight:700, letterSpacing:'2px', textTransform:'uppercase', marginBottom:4 }}>Tracking No.</div>
              <div style={{ fontSize:18, fontWeight:900, color:'#1D4ED8', letterSpacing:3 }}>{vendor.trackingNo}</div>
            </div>
          )}
          <button onClick={vendorLogout} style={{ width:'100%', padding:'10px 0', borderRadius:8, cursor:'pointer', background:'#fff', border:'1px solid #D1D5DB', color:'#374151', fontSize:13, fontWeight:600, fontFamily:F }}>Sign Out</button>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════ MAIN PORTAL ════════════════════════ */
const EMPTY = { pos: [], grns: [], bills: [], payments: [], returns: [], totals: {} };
export default function VendorPortal() {
  const { vendor, vendorLogout } = useVendorAuth();
  const [tab, setTab] = useState('dashboard');
  const [pos, setPOs] = useState([]);
  const [st, setSt] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const token = localStorage.getItem('vendorToken') || '';

  useEffect(() => {
    const headers = { Authorization: `Bearer ${token}` };
    setLoading(true); setErr('');
    Promise.all([
      axios.get('/api/vendor-portal/purchase-orders', { headers }),
      axios.get('/api/vendor-portal/statement', { headers }),
    ])
      .then(([r1, r2]) => { setPOs(Array.isArray(r1.data) ? r1.data : []); setSt(r2.data && r2.data.totals ? r2.data : EMPTY); })
      .catch(e => setErr(e.response?.data?.error || 'Could not load your data. Please sign in again.'))
      .finally(() => setLoading(false));
  }, [token]);

  if (vendor?.pending) return <ActivationPending vendor={vendor} vendorLogout={vendorLogout}/>;

  const T = st.totals || {};
  const toDeliver = (st.pos || []).filter(p => !p.cancelled && p.items.some(i => i.pending > 0)).length;
  const TABS = [
    ['dashboard', 'Dashboard'],
    ['pos', 'Purchase orders', toDeliver || null],
    ['grn', 'Material received', (st.grns || []).length || null],
    ['bills', 'Bills', (st.bills || []).length || null],
    ['payments', 'Payments', (st.payments || []).length || null],
    ['dues', 'Dues', T.dues > 0.5 ? money(T.dues) : null],
    ['rejected', 'Material rejected', (st.returns || []).length || null, true],
    ['profile', 'Profile'],
  ];

  return (
    <div className="vp">
      <style>{VP_CSS}</style>
      <header className="vp-top">
        <div className="vp-brand"><i aria-hidden="true">S</i>Super ERP<small>Vendor Portal</small></div>
        <div className="vp-who"><b>{vendor?.name}</b><small>ID {vendor?.vendorId} · {vendor?.email}</small></div>
        <button type="button" className="vp-out" onClick={vendorLogout}>Logout</button>
      </header>
      <nav className="vp-nav" aria-label="Sections">
        {TABS.map(([id, label, n, alert]) => (
          <button key={id} type="button" className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            {label}{n != null && <span className={`n${alert ? ' alert' : ''}`}>{n}</span>}
          </button>
        ))}
      </nav>
      <main className="vp-main">
        {loading ? <div className="vp-loading">Loading your data…</div>
          : err ? <div className="vp-loading" style={{ color: 'var(--bad)' }}>{err}</div>
            : <>
              {tab === 'dashboard' && <DashboardTab vendor={vendor} st={st} go={setTab}/>}
              {tab === 'pos' && <PosTab pos={pos} st={st} token={token}
                renderBill={(po, onClose, onCreated) => <CreateBillModal po={po} token={token} onClose={onClose} onCreated={onCreated}/>}/>}
              {tab === 'grn' && <GrnTab st={st}/>}
              {tab === 'bills' && <BillsTab st={st}/>}
              {tab === 'payments' && <PaymentsTab st={st}/>}
              {tab === 'dues' && <DuesTab st={st}/>}
              {tab === 'rejected' && <RejectedTab st={st}/>}
              {tab === 'profile' && <ProfileTab vendor={vendor}/>}
            </>}
      </main>
    </div>
  );
}
