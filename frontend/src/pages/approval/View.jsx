import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { enteredByMe, SELF_APPROVAL_MSG } from '../../utils/makerChecker';
import axios from 'axios';
import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';

const F  = "'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
const P  = '#133d80';
const BD = '#E5EAF2';

const fmtD   = d => d ? new Date(d).toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'}) : '—';
const fmtAmt = n => n != null && n !== '' ? `₹${Number(n).toFixed(2)}` : '—';
const camel  = k => k.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase()).replace(/Id$/,'').trim();

/* ── Module colours ── */
const MC = {
  deposit:'{bg:#dbeafe,c:#1d4ed8}',
};
const MODULE_COLOR = {
  deposit:      { bg:'#dbeafe', color:'#1d4ed8' },
  payment:      { bg:'#dcfce7', color:'#15803d' },
  receipt:      { bg:'#d1fae5', color:'#065f46' },
  journal:      { bg:'#ede9fe', color:'#7c3aed' },
  expense:      { bg:'#fef9c3', color:'#92400e' },
  creditnote:   { bg:'#fee2e2', color:'#dc2626' },
  debitnote:    { bg:'#fef3c7', color:'#b45309' },
  salesorder:   { bg:'#e0f2fe', color:'#0369a1' },
  purchaseorder:{ bg:'#f0fdf4', color:'#166534' },
  salesbill:    { bg:'#dbeafe', color:'#1d4ed8' },
  purchasebill: { bg:'#f0fdf4', color:'#166534' },
  vendor:       { bg:'#fdf4ff', color:'#7e22ce' },
  client:       { bg:'#fff7ed', color:'#c2410c' },
  jobsheet:     { bg:'#fef3c7', color:'#a16207' },
};

const STATUS_STYLE = {
  pending:   { bg:'#fef3c7', color:'#92400e', border:'#fde68a', label:'Pending'   },
  draft:     { bg:'#f3f4f6', color:'#6b7280', border:'#d1d5db', label:'Draft'     },
  submitted: { bg:'#fef3c7', color:'#92400e', border:'#fde68a', label:'Submitted' },
  'cancel-requested': { bg:'#fee4e2', color:'#b42318', border:'#fecdca', label:'Cancel requested' },
  approved:  { bg:'#dcfce7', color:'#15803d', border:'#86efac', label:'Approved'  },
  active:    { bg:'#dcfce7', color:'#15803d', border:'#86efac', label:'Active'    },
  confirmed: { bg:'#dcfce7', color:'#15803d', border:'#86efac', label:'Confirmed' },
  posted:    { bg:'#dbeafe', color:'#1d4ed8', border:'#bfdbfe', label:'Posted'    },
  rejected:  { bg:'#fee2e2', color:'#dc2626', border:'#fca5a5', label:'Rejected'  },
};

/* permKey must match the user-permission keys in utils/permissions.js (and the
   backend's PERMISSION_MODULE map in api/notifications.js). */
const ALL_MODULES = [
  { key:'deposit',       label:'BG / Deposit',   permKey:'accDeposit'    },
  { key:'payment',       label:'Payment',         permKey:'accPayment'    },
  { key:'receipt',       label:'Receipt',         permKey:'accReceipt'    },
  { key:'journal',       label:'Journal',         permKey:'accJournal'    },
  { key:'expense',       label:'Expense',         permKey:'accExpense'    },
  { key:'creditnote',    label:'Credit Note',     permKey:'accCreditNote' },
  { key:'debitnote',     label:'Debit Note',      permKey:'accDebitNote'  },
  { key:'salesorder',    label:'Sales Order',     permKey:'salesOrder'    },
  { key:'purchaseorder', label:'Purchase Order',  permKey:'purchaseOrder' },
  { key:'salesbill',     label:'Sales Bill',      permKey:'salesBill'     },
  { key:'purchasebill',  label:'Purchase Bill',   permKey:'purchaseBill'  },
  { key:'vendor',        label:'Vendor',          permKey:'vendor'        },
  { key:'client',        label:'Client',          permKey:'client'        },
  { key:'jobsheet',      label:'Job Sheet',       permKey:'jobSheets'     },
];

/* Check if current user can approve a module */
const canApprove = (user, moduleKey) => {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const mod = ALL_MODULES.find(m => m.key === moduleKey);
  if (!mod || !user.permissions) return false;
  return user.permissions[mod.permKey]?.approve === true;
};

/* Attachment URL builder per module */
const attachmentUrl = (module, refId, att, cid) => {
  const f = att.file || att.fileName || att.filename || '';
  if (!f) return null;
  const base = {
    deposit:       `/api/deposits/${refId}/docs/${f}`,
    salesorder:    `/api/sales-orders/${refId}/render-attachment/${f}`,
    purchaseorder: `/api/purchase-orders/${refId}/download/${f}`,
    salesbill:     `/api/bills/${refId}/download/${f}`,
    purchasebill:  `/api/bills/${refId}/download/${f}`,
    vendor:        `/api/vendors/${refId}/download/${f}`,
    client:        `/api/clients/${refId}/download/${f}`,
    jobsheet:      `/api/manufacturing/job-sheets/${refId}/docs/${f}`,
  }[module];
  return base ? `${base}?companyId=${cid}` : null;
};

/* Pull attachments array from any raw record */
const getAttachments = raw =>
  raw.pdfFiles || raw.attachments || raw.documents || raw.files || [];

/* Fields to SKIP in the generic detail grid (handled specially) */
const SKIP_FIELDS = new Set([
  'items','entries','pdfFiles','attachments','documents','files','charges',
  'scopeItems','bomItems','tasks','materialPlanningItems','specSheet',
  'specFiles','addons','customFields','contacts','password','__v',
  'companyId','updatedAt','_id','bankGuarantee','warranty','lines',
]);

/* ════════════════════════════════════════════════
   ORDER CONTEXT — for a payment / receipt / expense, the PO and sales order
   it belongs to: Order ID, PO No, SO File No, client, vendor, material and
   how much of the order is already paid.
════════════════════════════════════════════════ */
function OrderContext({ module, raw, cid }) {
  const [ctx, setCtx] = useState(null);
  useEffect(() => {
    if (!cid) return;
    let alive = true;
    const get = u => axios.get(u).then(r => r.data).catch(() => null);
    (async () => {
      const orderId = String(module === 'expense' ? (raw.soId || raw.orderId || '') : (raw.orderId || ''));
      if (!orderId) { if (alive) setCtx({ none: true }); return; }
      let po = null, so = null;
      const wantPO = module === 'payment' ? raw.orderType !== 'sales' : false;
      if (wantPO || /^4/.test(orderId)) po = await get(`/api/purchase-orders/${orderId}?companyId=${cid}`);
      if (po && po.orderId != null) {
        if (po.linkedSalesOrderId) so = await get(`/api/sales-orders/${po.linkedSalesOrderId}?companyId=${cid}`);
      } else {
        po = null;
        so = await get(`/api/sales-orders/${orderId}?companyId=${cid}`);
        if (!so || so.orderId == null) so = null;
      }
      /* paid so far on this order — confirmed entries of the same type, this one excluded */
      let paidBefore = null;
      if (module === 'payment' || module === 'receipt') {
        const list = await get(`/api/accounts/payments?companyId=${cid}`) || [];
        paidBefore = list.filter(p => p.type === (module === 'receipt' ? 'receipt' : 'payment')
            && String(p.orderId) === orderId && p.status === 'confirmed'
            && String(p.paymentId) !== String(raw.paymentId))
          .reduce((t, p) => t + (parseFloat(p.amount) || 0), 0);
      }
      const banks = raw.bankId ? (await get(`/api/accounts/banks?companyId=${cid}`) || []) : [];
      const bank  = banks.find(b => String(b.bankId) === String(raw.bankId));
      if (alive) setCtx({ po, so, paidBefore, bank });
    })();
    return () => { alive = false; };
  }, [module, raw, cid]);

  if (!ctx) return <div style={{ fontSize:11.5, color:'#9ca3af', padding:'6px 0 12px' }}>Loading order details…</div>;
  if (ctx.none) return null;
  const { po, so, paidBefore, bank } = ctx;
  const order = po || so;
  if (!order) return null;

  const items = (order.items || []).filter(it => it && (it.itemName || it.description || it.material));
  const orderValue = parseFloat(order.grandTotal) || 0;
  const thisAmt = parseFloat(raw.amount || raw.grandTotal) || 0;
  const rows = [
    ['Order ID',     order.orderId],
    po && ['PO No',  po.poNo || po.poNumber],
    po && ['PO Date', fmtD(po.poDate || po.date)],
    so && ['SO File No', so.orderNo],
    so && ['Client', so.customerName || so.clientName],
    so && ['Client PO No', so.customerPO],
    ['Vendor',       po ? po.vendorName : (raw.vendorName || raw.ledgerName || raw.entityName)],
    bank && ['Bank', `${bank.bankName || ''}${bank.accountNumber ? ' — ' + bank.accountNumber : ''}`],
  ].filter(r => r && r[1] != null && r[1] !== '');

  const L = { fontSize:11, color:'#6b7280', fontWeight:500, width:120, minWidth:120 };
  const V = { fontSize:11.5, color:'#111827', fontWeight:700, flex:1, wordBreak:'break-word' };
  return (
    <div style={{ border:`1px solid ${BD}`, borderRadius:10, padding:'10px 12px', marginBottom:14, background:'#F8FAFF' }}>
      <div style={{ fontSize:11, fontWeight:700, color:P, letterSpacing:.5, textTransform:'uppercase', marginBottom:6 }}>
        Order Details{po ? ' — Purchase Order' : ' — Sales Order'}
      </div>
      {rows.map(([l, v]) => (
        <div key={l} style={{ display:'flex', gap:8, padding:'3px 0' }}><div style={L}>{l}</div><div style={V}>{String(v)}</div></div>
      ))}
      {items.length > 0 && (
        <div style={{ display:'flex', gap:8, padding:'3px 0' }}>
          <div style={L}>Material</div>
          <div style={{ ...V, fontWeight:600 }}>
            {items.map((it, i) => (
              <div key={i}>{it.itemName || it.material || it.description}{it.qty ? ` — ${it.qty} ${it.unit || ''}` : ''}</div>
            ))}
          </div>
        </div>
      )}
      {orderValue > 0 && (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(110px, 1fr))', gap:6, marginTop:8 }}>
          {[
            ['Order Value', orderValue, '#111827'],
            paidBefore != null && [module === 'receipt' ? 'Received Before' : 'Paid Before', paidBefore, '#15803d'],
            (module === 'payment' || module === 'receipt') && ['This Entry', thisAmt, P],
            paidBefore != null && ['Balance After', orderValue - paidBefore - thisAmt, (orderValue - paidBefore - thisAmt) < 0 ? '#dc2626' : '#b45309'],
          ].filter(Boolean).map(([l, v, c]) => (
            <div key={l} style={{ background:'#fff', border:`1px solid ${BD}`, borderRadius:8, padding:'6px 8px' }}>
              <div style={{ fontSize:9.5, color:'#6b7280', fontWeight:700, textTransform:'uppercase' }}>{l}</div>
              <div style={{ fontSize:12.5, fontWeight:800, color:c }}>{fmtAmt(v)}</div>
            </div>
          ))}
        </div>
      )}
      {paidBefore != null && orderValue > 0 && orderValue - paidBefore - thisAmt < 0 && (
        <div style={{ marginTop:8, fontSize:11, fontWeight:700, color:'#dc2626' }}>⚠ This entry takes the total above the order value.</div>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════
   PREVIEW MODAL
════════════════════════════════════════════════ */
/* what the last edit changed — "before → after" (from the activity log) */
function ChangesBox({ lc }) {
  if (!lc || !lc.changes || !lc.changes.length) return null;
  return (
    <div style={{ marginBottom:16, border:'1px solid #F5C77E', borderRadius:8, overflow:'hidden' }}>
      <div style={{ padding:'7px 10px', background:'#FFF4E0', fontSize:11.5, fontWeight:700, color:'#8A4B00' }}>
        Changed {lc.changes.length} thing{lc.changes.length === 1 ? '' : 's'} — {lc.action || 'Edited'} by {lc.by || '—'} on {new Date(lc.at).toLocaleString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}
      </div>
      <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11.5 }}>
        <thead><tr style={{ background:'#FFFBF3' }}>
          <th style={{ textAlign:'left', padding:'5px 8px', color:'#374151' }}>Field</th>
          <th style={{ textAlign:'left', padding:'5px 8px', color:'#B42318' }}>Before</th>
          <th style={{ textAlign:'left', padding:'5px 8px', color:'#067647' }}>Now</th></tr></thead>
        <tbody>{lc.changes.map((c, i) => (
          <tr key={i} style={{ borderTop:'1px solid #F3E6CC' }}>
            <td style={{ padding:'5px 8px', fontWeight:600, color:'#111827' }}>{c.f}</td>
            <td style={{ padding:'5px 8px', color:'#B42318', textDecoration: c.from ? 'line-through' : 'none' }}>{c.from || '—'}</td>
            <td style={{ padding:'5px 8px', color:'#067647', fontWeight:600 }}>{c.to || '—'}</td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}

/* ── preview helpers: readable labels, values and sections ── */
const ACR = { Po:'PO', So:'SO', Gst:'GST', Gstin:'GSTIN', Pan:'PAN', Ifsc:'IFSC', Hsn:'HSN', Irn:'IRN', Cgst:'CGST', Sgst:'SGST', Igst:'IGST',
  Bg:'BG', Fd:'FD', Utr:'UTR', No:'No.', Tds:'TDS', Cin:'CIN', Msme:'MSME', Acc:'A/c', Gst2:'GST' };
const LABEL = {
  linkedSalesOrderId:'Linked Sales Order', deliveryAddr:'Delivery Address', shippingAddr:'Shipping Address', subTotal:'Sub Total', totalGST:'Total GST',
  grandTotal:'Grand Total', roundOff:'Round Off', overallDiscount:'Discount', customerPO:'Client PO No.', poDate:'PO Date', orderId:'Order ID',
  paymentId:'Payment ID', expenseId:'Expense ID', journalId:'Journal ID', accountNo:'Account No.', issuingBankAccNo:'Issuing Bank A/c No.',
  mobile2:'Mobile 2', email2:'Email 2', contactPerson2:'Contact Person 2', vendorBillNo:'Vendor Bill No.', bgNo:'BG No.', fdNo:'FD No.',
  customerName:'Client Name', customerCode:'Client Code', customerGstin:'Client GSTIN', customerState:'Client State', customerCity:'Client City', customerPincode:'Client Pincode',
};
const labelOf = k => LABEL[k] || camel(k).split(' ').map(w => ACR[w] || w).join(' ');

const MONEY_K = /(amount|total|subtotal|totalgst|cgst|sgst|igst|charges|discount|roundoff|value|limit|price|balance|debit|credit)$/i;
const isMoneyKey = k => MONEY_K.test(k) && !/(no|id|code|number|percent|rate|type|terms)$/i.test(k);
const inr = n => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 })}`;
const fmtDT = d => new Date(d).toLocaleString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
const showVal = (k, v) => {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.join(', ');
  const s = String(v).replace(/\r\n?/g, '\n').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return fmtD(s);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return fmtDT(s);
  if (isMoneyKey(k) && s !== '' && !isNaN(Number(s))) return inr(s);
  return s;
};

/* never listed: shown elsewhere in the popup, or only for the system */
const HIDE = new Set(['status','createdAt','updatedAt','audit','createdBy','submittedBy','enteredBy','preparedBy','vendorId','ledgerId','bankId',
  'clientId','customerId','itemId','soLine','clientDetailsAt','approvedBy','approvedAt','rejectedBy','rejectedAt','rejectReason']);
/* the money strip at the top */
const AMT_KEYS = [['subTotal','Sub Total'],['overallDiscount','Discount'],['freightCharges','Freight'],['packingCharges','Packing'],
  ['cgst','CGST'],['sgst','SGST'],['igst','IGST'],['totalGST','Total GST'],['totalCGST','CGST'],['totalSGST','SGST'],['totalIGST','IGST'],
  ['roundOff','Round Off'],['totalDebit','Total Debit'],['totalCredit','Total Credit'],['bgAmount','BG Amount'],['amount','Amount'],['grandTotal','Grand Total']];
const AMT_SET = new Set(AMT_KEYS.map(([k]) => k));
const DOC_K = new Set(['customerPO','poDate','orderRef','vendorRef','vendorBillNo','quotationRef','quotationDate','quoteDate','enquiryRef','reference']);

const sectionOf = k => {
  if (DOC_K.has(k)) return 'doc';
  if (/note|narration|remark|reason|instruction|scope|conditions|description|spec|technical/i.test(k)) return 'notes';
  if (/^(vendor|customer|client|party|billTo|shipTo|shipFrom|companyName|clientName|contact|mobile|altMobile|email|website|gstin|gstType|pan|address|city|state|pincode|country|accountHolder|accountNo|bank|ifsc|branch|issuing|issuedTo|business|msme|cin|entityName|ledgerName|paidTo)/i.test(k)) return 'party';
  if (/deliver|dispatch|freight|payment|incoterm|shipping|transport|vehicle|due|billing|credit|destination|shippedBy|warranty|expiry|startDate|endDate/i.test(k)) return 'terms';
  if (/date|no$|number|type|ref|linked|order|id$|category|kind|mode|person|version|drawing|code$/i.test(k)) return 'doc';
  return 'other';
};

const whoOf = b => !b ? '' : typeof b === 'string' ? b : (b.name || b.username || '');
const historyOf = raw => (Array.isArray(raw.audit) ? raw.audit : []).filter(a => a && a.at).map(a => ({ action: a.action || '', by: whoOf(a.by), at: a.at }));

const sk = { fontSize:11, fontWeight:800, color:P, letterSpacing:.6, textTransform:'uppercase' };
const card = { border:`1px solid ${BD}`, borderRadius:10, background:'#fff', overflow:'hidden' };
const cardHead = { ...sk, padding:'9px 14px', background:'#F5F8FD', borderBottom:`1px solid ${BD}` };
const th = (al = 'left') => ({ padding:'8px 10px', textAlign:al, color:'#374151', fontWeight:700, fontSize:11.5, background:'#F5F8FD', borderBottom:`1px solid ${BD}`, whiteSpace:'nowrap' });
const td = (al = 'left') => ({ padding:'8px 10px', textAlign:al, color:'#111827', fontSize:12.5, borderBottom:'1px solid #EEF2F7', verticalAlign:'top' });

function Fields({ pairs }) {
  return (
    <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', columnGap:18, rowGap:12, padding:'12px 14px' }}>
      {pairs.map(([k, v]) => {
        const wide = v.includes('\n') || v.length > 38;
        return (
          <div key={k} style={{ gridColumn: wide ? '1 / -1' : 'auto', minWidth:0 }}>
            <div style={{ fontSize:10.5, color:'#6b7280', fontWeight:600, textTransform:'uppercase', letterSpacing:.3, marginBottom:2 }}>{labelOf(k)}</div>
            <div style={{ fontSize:13, color:'#111827', fontWeight:600, wordBreak:'break-word', whiteSpace:'pre-wrap', lineHeight:1.45 }}>{v}</div>
          </div>
        );
      })}
    </div>
  );
}

function PreviewModal({ item, cid, onClose, onApprove, onReject, canDoApprove, mine }) {
  const raw = item.rawData || {};
  const mc  = MODULE_COLOR[item.module] || { bg:'#f3f4f6', color:'#374151' };
  const sst = STATUS_STYLE[(item.status||'').toLowerCase()] || STATUS_STYLE.pending;
  const isPend = ['pending','draft','submitted','cancel-requested'].includes((item.status||'').toLowerCase());
  const [more, setMore] = useState(false);

  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  /* ── module-specific fields, listed first in their section (actual JSON keys) ── */
  const HIGHLIGHTS = {
    deposit:       ['depositType','bgNo','customerName','customerPO','orderNo','amount','bgAmount','orderDate','startDate','expiryDate','claimExpiryDate','issuingBankName','issuingBankAccNo','issuingBankIfsc','issuedToBankName','fdNo','tenderNo','tenderTitle','paymentMode','paymentRef','paymentBank','endDate','remarks'],
    payment:       ['paymentId','type','party','amount','date','paymentMode','reference','notes','narration','bankName'],
    receipt:       ['paymentId','type','party','amount','date','paymentMode','reference','notes','narration','bankName'],
    journal:       ['refNo','journalId','date','narration','totalDebit','totalCredit'],
    expense:       ['expenseId','expenseNo','category','party','amount','date','narration','reference','paymentMode'],
    creditnote:    ['cnNo','creditNoteNo','party','partyName','amount','date','againstInvoice','narration','reason'],
    debitnote:     ['dnNo','debitNoteNo','party','partyName','amount','date','againstInvoice','narration','reason'],
    salesorder:    ['orderNo','orderType','orderDate','customerPO','poDate','customerName','customerCode','customerGstin','address','customerCity','customerState','shipToName','shipToAddress','shipToCity','shipToState','deliveryDate','paymentTerms'],
    purchaseorder: ['poNo','poDate','poType','linkedSalesOrderId','vendorName','vendorCode','vendorGstin','vendorAddress','vendorCity','vendorState','deliveryDate','deliveryAddress','paymentTerms','paymentMode','freightTerms'],
    salesbill:     ['billNo','billDate','partyName','partyGstin','gstType','billToName','billToAddress','shipToAddress','ewayBillNo','irnNo'],
    purchasebill:  ['billNo','billDate','vendorBillNo','partyName','partyGstin','gstType'],
    vendor:        ['vendorName','vendorCode','businessType','pan','gstin','gstType','address','city','state','pincode','country','contactPerson','mobile','altMobile','email','website','bankName','accountHolder','accountNo','ifsc','branch','paymentTerms','creditLimit','paymentModes','remarks'],
    jobsheet:      ['jobNo','soNumber','customerName','locationName','startDate','dueDate','specifications','workInstructions','notes'],
    client:        ['companyName','clientName','clientCode','gstin','gstType','pan','address','city','state','pincode','contactPerson','mobile','email','paymentTerms','creditLimit','remarks'],
  };
  const hl = HIGHLIGHTS[item.module] || [];

  /* every plain field once, readable, in its section */
  const keys = [...hl.filter(k => k in raw), ...Object.keys(raw).filter(k => !hl.includes(k))];
  const seen = [];
  const groups = { doc:[], party:[], terms:[], notes:[], other:[] };
  keys.forEach(k => {
    const v = raw[k];
    if (SKIP_FIELDS.has(k) || HIDE.has(k) || AMT_SET.has(k)) return;
    if (v === null || v === undefined || v === '' || typeof v === 'object' && !Array.isArray(v)) return;
    if (Array.isArray(v) && (!v.length || typeof v[0] === 'object')) return;
    if (isMoneyKey(k) && !Number(v)) return;                        // ₹0 lines say nothing
    if (/^shipFrom/.test(k) && String(raw[k.replace('shipFrom', 'vendor')] ?? '') === String(v)) return;   // ship-from = the vendor's own address
    const val = showVal(k, v);
    if (!val) return;
    const first = labelOf(k).split(' ')[0];
    if (seen.some(s => s.val === val && s.first === first)) return; // PO No / PO Number, Delivery Addr / Delivery Address …
    seen.push({ val, first });
    groups[sectionOf(k)].push([k, val]);
  });

  const split = ['cgst','sgst','igst','totalCGST','totalSGST','totalIGST'].some(k => Number(raw[k]));
  const amts = AMT_KEYS.filter(([k]) => raw[k] !== undefined && raw[k] !== '' && Number(raw[k]) && !(k === 'totalGST' && split)).map(([k, l]) => [k, l, Number(raw[k])]);
  const items = (raw.items || []).filter(it => it && typeof it === 'object');
  const charges = (raw.charges || []).filter(c => c && Number(c.amount));
  const entries = raw.entries || raw.lines || [];
  const atts = getAttachments(raw);
  const hist = historyOf(raw);
  const made = hist.find(h => /creat/i.test(h.action));
  const enteredBy = (made && made.by) || whoOf(raw.createdBy) || whoOf(raw.submittedBy) || item.submittedBy || '';
  const enteredAt = (made && made.at) || raw.createdAt || item.registeredAt;

  const partyTitle = ['purchaseorder','purchasebill','vendor'].includes(item.module) ? 'Vendor'
    : ['salesorder','salesbill','client','deposit'].includes(item.module) ? 'Client' : 'Party';

  /* items: amount before GST of each line */
  const lineAmt = it => {
    const direct = Number(it.amount || it.total || it.taxableValue || it.taxableAmount);
    if (direct) return direct;
    const q = parseFloat(it.qty || it.quantity) || 0, r = parseFloat(it.rate || it.unitPrice) || 0, d = parseFloat(it.discount) || 0;
    const gross = q * r;
    return it.discountType === '%' || it.discountType === undefined ? gross - gross * d / 100 : gross - d;
  };
  const gstOf = it => it.gstPercent ?? it.gst ?? it.gstRate ?? it.taxRate;
  const hasHsn  = items.some(it => it.hsnCode || it.hsn || it.hsnSac);
  const hasDisc = items.some(it => Number(it.discount));
  const hasGst  = items.some(it => gstOf(it) !== undefined && gstOf(it) !== '');
  const topAmount = Number(raw.grandTotal || raw.amount || raw.bgAmount || item.amount) || 0;

  const Section = ({ title, pairs }) => pairs.length ? (
    <div style={card}><div style={cardHead}>{title}</div><Fields pairs={pairs} /></div>
  ) : null;

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(15,23,42,0.5)', zIndex:9998, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}
      onClick={onClose}>
      <div onClick={e=>e.stopPropagation()}
        style={{ background:'#fff', borderRadius:14, width:'min(1180px,98vw)', height:'min(94vh, 1000px)',
          display:'flex', flexDirection:'column', boxShadow:'0 24px 80px rgba(0,0,0,0.25)', overflow:'hidden', fontFamily:F }}>

        {/* ── Header ── */}
        <div style={{ padding:'16px 22px', borderBottom:`1px solid ${BD}`, display:'flex', alignItems:'flex-start', gap:16, background:'#fafbff' }}>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', marginBottom:6 }}>
              <span style={{ fontFamily:'monospace', fontWeight:900, fontSize:14, color:P }}>{item.approvalId}</span>
              <span style={{ background:mc.bg, color:mc.color, padding:'2px 10px', borderRadius:5, fontSize:11.5, fontWeight:700 }}>{item.moduleLabel}</span>
              {item.subType && <span style={{ background:'#f3f4f6', color:'#374151', padding:'2px 8px', borderRadius:5, fontSize:11, fontWeight:600 }}>{item.subType}</span>}
              <span style={{ background:sst.bg, color:sst.color, border:`1px solid ${sst.border}`, padding:'2px 8px', borderRadius:5, fontSize:11.5, fontWeight:700 }}>{sst.label}</span>
            </div>
            <div style={{ fontSize:18, fontWeight:800, color:'#111827', lineHeight:1.25 }}>{item.party || item.refNo || '—'}</div>
            <div style={{ display:'flex', flexWrap:'wrap', gap:'4px 18px', fontSize:12.5, color:'#4b5563', marginTop:6 }}>
              {item.refNo && <span>Ref <b style={{ color:'#111827' }}>{item.refNo}</b></span>}
              <span>Date <b style={{ color:'#111827' }}>{fmtD(item.date)}</b></span>
              {enteredBy && <span>Entered by <b style={{ color:'#111827' }}>{enteredBy}</b>{enteredAt ? ` · ${fmtDT(enteredAt)}` : ''}</span>}
              {item.registeredAt && <span>Sent for approval <b style={{ color:'#111827' }}>{fmtD(item.registeredAt)}</b></span>}
            </div>
          </div>
          {topAmount > 0 && (
            <div style={{ textAlign:'right', padding:'6px 14px', borderRadius:10, background:'#EEF4FF', border:'1px solid #C7D7F5' }}>
              <div style={{ fontSize:10.5, fontWeight:700, color:'#4b5563', textTransform:'uppercase', letterSpacing:.4 }}>{raw.grandTotal ? 'Grand Total' : 'Amount'}</div>
              <div style={{ fontSize:22, fontWeight:900, color:P, whiteSpace:'nowrap' }}>{inr(topAmount)}</div>
            </div>
          )}
          <button onClick={onClose} title="Close (Esc)"
            style={{ border:'none', background:'#f3f4f6', borderRadius:7, width:32, height:32, cursor:'pointer', fontSize:16, color:'#6b7280', lineHeight:'32px', textAlign:'center', flex:'none' }}>
            ✕
          </button>
        </div>

        {/* ── Body ── */}
        <div className="apv-body" style={{ flex:1, minHeight:0, overflowY:'auto', background:'#F7F9FC' }}>
        <div style={{ padding:'16px 22px 22px', display:'flex', flexDirection:'column', gap:14 }}>

          {isPend && mine && (
            <div style={{ padding:'10px 14px', borderRadius:10, background:'#FEF3F2', border:'1px solid #FECDCA', color:'#B42318', fontSize:13, fontWeight:600 }}>
              {SELF_APPROVAL_MSG}
            </div>
          )}

          {String(item.status).toLowerCase() === 'cancel-requested' && (
            <div style={{ margin:'0 0 12px', padding:'10px 14px', borderRadius:8, background:'#FEF3F2', border:'1px solid #FECDCA', color:'#7A271A', fontSize:13 }}>
              <b>Cancel requested</b>{raw.cancelRequest?.by?.name ? <> by <b>{raw.cancelRequest.by.name}</b></> : null}
              {raw.cancelRequest?.at ? <> on {new Date(raw.cancelRequest.at).toLocaleString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })}</> : null}
              {raw.cancelRequest?.reason ? <> — reason: <b>{raw.cancelRequest.reason}</b></> : null}.
              <div style={{ marginTop:4, fontSize:12 }}>Approve = the order is cancelled. Reject = the order stays as it was ({raw.cancelRequest?.prevStatus || 'approved'}).</div>
            </div>)}
          {String(item.status).toLowerCase() !== 'cancel-requested' && <ChangesBox lc={item.lastChange} />}

          {/* money at a glance */}
          {amts.length > 1 && (
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(130px, 1fr))', gap:8 }}>
              {amts.map(([k, l, v]) => (
                <div key={k} style={{ background: k === 'grandTotal' ? '#EEF4FF' : '#fff', border:`1px solid ${k === 'grandTotal' ? '#C7D7F5' : BD}`, borderRadius:10, padding:'8px 12px' }}>
                  <div style={{ fontSize:10.5, color:'#6b7280', fontWeight:700, textTransform:'uppercase', letterSpacing:.3 }}>{l}</div>
                  <div style={{ fontSize: k === 'grandTotal' ? 16 : 14, fontWeight:800, color: k === 'grandTotal' ? P : '#111827', whiteSpace:'nowrap' }}>{inr(v)}</div>
                </div>
              ))}
            </div>
          )}

          {['payment','receipt','expense'].includes(item.module) && <OrderContext module={item.module} raw={raw} cid={cid} />}

          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(340px, 1fr))', gap:14, alignItems:'start' }}>
            <Section title={`${item.moduleLabel || 'Document'} details`} pairs={groups.doc} />
            <Section title={partyTitle} pairs={groups.party} />
            <Section title="Delivery & payment terms" pairs={groups.terms} />
          </div>

          {/* items */}
          {items.length > 0 && (
            <div style={card}>
              <div style={cardHead}>Items ({items.length})</div>
              <div style={{ overflowX:'auto' }}>
                <table style={{ width:'100%', borderCollapse:'collapse' }}>
                  <thead><tr>
                    <th style={th()}>#</th><th style={{ ...th(), width:'40%' }}>Item / description</th>
                    {hasHsn && <th style={th()}>HSN</th>}
                    <th style={th('right')}>Qty</th><th style={th('right')}>Rate</th>
                    {hasDisc && <th style={th('right')}>Disc.</th>}
                    {hasGst && <th style={th('right')}>GST</th>}
                    <th style={th('right')}>Amount</th>
                  </tr></thead>
                  <tbody>
                    {items.map((it, i) => {
                      const name = it.itemName || it.material || it.description || '—';
                      const sub = it.itemName && it.description && it.description !== it.itemName ? it.description : '';
                      const rate = it.rate || it.unitPrice;
                      return (
                        <tr key={i}>
                          <td style={{ ...td(), color:'#9ca3af' }}>{i + 1}</td>
                          <td style={td()}>
                            <div style={{ fontWeight:600, whiteSpace:'pre-wrap' }}>{name}</div>
                            {sub && <div style={{ fontSize:11.5, color:'#6b7280', whiteSpace:'pre-wrap', marginTop:2 }}>{sub}</div>}
                            {it.itemCode && <div style={{ fontSize:11, color:'#9ca3af', marginTop:2 }}>Code {it.itemCode}</div>}
                          </td>
                          {hasHsn && <td style={td()}>{it.hsnCode || it.hsn || it.hsnSac || '—'}</td>}
                          <td style={{ ...td('right'), whiteSpace:'nowrap' }}>{it.qty || it.quantity || '—'} {it.unit || it.uom || ''}</td>
                          <td style={{ ...td('right'), whiteSpace:'nowrap' }}>{rate ? inr(rate) : '—'}</td>
                          {hasDisc && <td style={td('right')}>{Number(it.discount) ? `${it.discount}${it.discountType === '%' || !it.discountType ? '%' : ''}` : '—'}</td>}
                          {hasGst && <td style={td('right')}>{gstOf(it) !== undefined && gstOf(it) !== '' ? `${gstOf(it)}%` : '—'}</td>}
                          <td style={{ ...td('right'), fontWeight:700, whiteSpace:'nowrap' }}>{inr(lineAmt(it))}</td>
                        </tr>
                      );
                    })}
                    {charges.map((c, i) => (
                      <tr key={`c${i}`} style={{ background:'#FCFCFD' }}>
                        <td style={td()} />
                        <td style={{ ...td(), fontWeight:600 }} colSpan={1 + (hasHsn ? 1 : 0) + 2 + (hasDisc ? 1 : 0)}>{c.chargeType || c.name || 'Charge'} <span style={{ color:'#9ca3af', fontWeight:500 }}>(charge)</span></td>
                        {hasGst && <td style={td('right')}>{c.gstPercent !== undefined && c.gstPercent !== '' ? `${c.gstPercent}%` : '—'}</td>}
                        <td style={{ ...td('right'), fontWeight:700 }}>{inr(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display:'flex', justifyContent:'flex-end', padding:'10px 14px', background:'#F5F8FD', borderTop:`1px solid ${BD}` }}>
                <div style={{ minWidth:280, fontSize:13 }}>
                  {[
                    ['Items total', items.reduce((t, it) => t + lineAmt(it), 0)],
                    charges.length ? ['Charges', charges.reduce((t, c) => t + Number(c.amount), 0)] : null,
                    Number(raw.overallDiscount) ? ['Discount', -Number(raw.overallDiscount)] : null,
                    Number(raw.cgst || raw.totalCGST) ? ['CGST', Number(raw.cgst || raw.totalCGST)] : null,
                    Number(raw.sgst || raw.totalSGST) ? ['SGST', Number(raw.sgst || raw.totalSGST)] : null,
                    Number(raw.igst || raw.totalIGST) ? ['IGST', Number(raw.igst || raw.totalIGST)] : null,
                    !Number(raw.cgst || raw.totalCGST || raw.sgst || raw.totalSGST || raw.igst || raw.totalIGST) && Number(raw.totalGST) ? ['GST', Number(raw.totalGST)] : null,
                    Number(raw.roundOff) ? ['Round off', Number(raw.roundOff)] : null,
                  ].filter(Boolean).map(([l, v]) => (
                    <div key={l} style={{ display:'flex', justifyContent:'space-between', gap:20, padding:'2px 0', color:'#374151' }}><span>{l}</span><b>{inr(v)}</b></div>
                  ))}
                  {Number(raw.grandTotal) > 0 && (
                    <div style={{ display:'flex', justifyContent:'space-between', gap:20, padding:'6px 0 0', marginTop:4, borderTop:`1px solid ${BD}`, fontSize:15 }}>
                      <b>Grand Total</b><b style={{ color:P }}>{inr(raw.grandTotal)}</b>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* journal entries */}
          {entries.length > 0 && (
            <div style={card}>
              <div style={cardHead}>Journal entries</div>
              <table style={{ width:'100%', borderCollapse:'collapse' }}>
                <thead><tr><th style={th()}>Account</th><th style={th()}>Narration</th><th style={th('right')}>Debit</th><th style={th('right')}>Credit</th></tr></thead>
                <tbody>
                  {entries.map((e, i) => (
                    <tr key={i}>
                      <td style={{ ...td(), fontWeight:600 }}>{e.account || e.ledger || e.ledgerName || e.name || '—'}</td>
                      <td style={{ ...td(), color:'#4b5563' }}>{e.narration || e.notes || ''}</td>
                      <td style={{ ...td('right'), color:'#15803d', fontWeight:600 }}>{Number(e.debit || e.dr) ? inr(e.debit || e.dr) : ''}</td>
                      <td style={{ ...td('right'), color:'#dc2626', fontWeight:600 }}>{Number(e.credit || e.cr) ? inr(e.credit || e.cr) : ''}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'#F5F8FD' }}>
                    <td style={{ ...td(), fontWeight:800 }} colSpan={2}>Total</td>
                    <td style={{ ...td('right'), fontWeight:800 }}>{inr(entries.reduce((t, e) => t + (Number(e.debit || e.dr) || 0), 0))}</td>
                    <td style={{ ...td('right'), fontWeight:800 }}>{inr(entries.reduce((t, e) => t + (Number(e.credit || e.cr) || 0), 0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <Section title="Notes & remarks" pairs={groups.notes} />

          {/* attachments */}
          <div style={card}>
            <div style={cardHead}>Attachments ({atts.length})</div>
            {atts.length === 0 ? (
              <div style={{ fontSize:12.5, color:'#9ca3af', padding:'12px 14px' }}>No attachments</div>
            ) : (
              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(300px, 1fr))', gap:10, padding:12 }}>
                {atts.map((att, i) => {
                  const url = attachmentUrl(item.module, item.refId, att, cid);
                  const fname = att.file || att.fileName || att.filename || '';
                  const name = att.originalname || att.originalName || fname.replace(/^\d{10,}-/, '') || att.name || `File ${i+1}`;
                  const tag = att.name && att.name !== name ? att.name : '';
                  const ext = (fname.split('.').pop() || '').toLowerCase();
                  const kind = ext === 'pdf' ? ['PDF', '#B42318', '#FEF3F2'] : ['jpg','jpeg','png','gif','webp'].includes(ext) ? ['IMG', '#175CD3', '#EFF8FF'] : [(ext || 'file').slice(0, 4).toUpperCase(), '#475467', '#F2F4F7'];
                  return (
                    <div key={i} style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', background:'#fff', borderRadius:9, border:`1px solid ${BD}` }}>
                      <span style={{ flex:'none', width:40, height:40, borderRadius:8, background:kind[2], color:kind[1], fontSize:10.5, fontWeight:800, display:'flex', alignItems:'center', justifyContent:'center' }}>{kind[0]}</span>
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:12.5, fontWeight:600, color:'#111827', wordBreak:'break-word', lineHeight:1.35 }} title={name}>{name}</div>
                        {(tag || att.uploadedAt) && <div style={{ fontSize:11, color:'#6b7280', marginTop:2 }}>{[tag, att.uploadedAt && fmtD(att.uploadedAt)].filter(Boolean).join(' · ')}</div>}
                      </div>
                      {url ? (
                        <div style={{ display:'flex', gap:6, flex:'none' }}>
                          <a href={url} target="_blank" rel="noopener noreferrer"
                            style={{ padding:'6px 12px', background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:6, color:P, fontSize:12, fontWeight:700, textDecoration:'none', whiteSpace:'nowrap' }}>
                            View
                          </a>
                          <a href={url} download title="Download"
                            style={{ padding:'6px 10px', background:'#f0fdf4', border:'1px solid #86efac', borderRadius:6, color:'#15803d', fontSize:12, fontWeight:700, textDecoration:'none', whiteSpace:'nowrap' }}>
                            ↓
                          </a>
                        </div>
                      ) : (
                        <span style={{ fontSize:11, color:'#9ca3af' }}>No link</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* who did what */}
          {hist.length > 0 && (
            <div style={card}>
              <div style={cardHead}>Entry history</div>
              <table style={{ width:'100%', borderCollapse:'collapse' }}>
                <tbody>
                  {hist.map((h, i) => (
                    <tr key={i}>
                      <td style={{ ...td(), width:190, color:'#4b5563', whiteSpace:'nowrap' }}>{fmtDT(h.at)}</td>
                      <td style={{ ...td(), width:200, fontWeight:600, textTransform:'capitalize' }}>{h.action.replace(/_/g, ' ')}</td>
                      <td style={td()}>{h.by || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {groups.other.length > 0 && (
            <div style={card}>
              <button type="button" onClick={() => setMore(m => !m)}
                style={{ ...cardHead, width:'100%', textAlign:'left', border:'none', borderBottom: more ? `1px solid ${BD}` : 'none', cursor:'pointer', fontFamily:F, display:'flex', justifyContent:'space-between' }}>
                <span>More details ({groups.other.length})</span><span>{more ? '▲' : '▼'}</span>
              </button>
              {more && <Fields pairs={groups.other} />}
            </div>
          )}
        </div>
        </div>

        {/* ── Footer ── */}
        <div style={{ padding:'14px 22px', borderTop:`1px solid ${BD}`, display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, background:'#fff' }}>
          <button onClick={onClose}
            style={{ padding:'9px 22px', border:`1px solid ${BD}`, borderRadius:7, background:'#fff', fontSize:13, cursor:'pointer', fontFamily:F, color:'#374151' }}>
            Close
          </button>
          {isPend && canDoApprove && (
            <div style={{ display:'flex', gap:10 }}>
              <button onClick={onReject}
                style={{ padding:'9px 22px', background:'#fee2e2', border:'1px solid #fca5a5', borderRadius:7, color:'#dc2626', fontSize:13, fontWeight:700, cursor:'pointer', fontFamily:F }}>
                ✗ Reject
              </button>
              <button onClick={onApprove}
                style={{ padding:'9px 26px', background:'#15803d', border:'none', borderRadius:7, color:'#fff', fontSize:13, fontWeight:800, cursor:'pointer', fontFamily:F }}>
                ✓ Approve{topAmount > 0 ? ` ${inr(topAmount)}` : ''}
              </button>
            </div>
          )}
          {isPend && !canDoApprove && (
            <div style={{ fontSize:12.5, color: mine ? '#b42318' : '#9ca3af', fontWeight: mine ? 600 : 400, maxWidth:460, textAlign:'right' }}>{mine ? 'You entered this entry — another user must approve it.' : 'You do not have approval rights for this module'}</div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════
   REJECT REASON MODAL
════════════════════════════════════════════════ */
function RejectModal({ item, onConfirm, onClose }) {
  const [reason, setReason] = useState('');
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.5)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ background:'#fff', borderRadius:12, padding:28, width:420, boxShadow:'0 20px 60px rgba(0,0,0,0.2)', fontFamily:F }}>
        <div style={{ fontSize:16, fontWeight:800, color:'#111827', marginBottom:4 }}>Reject Entry</div>
        <div style={{ fontSize:12, color:'#6b7280', marginBottom:16 }}>{item.approvalId} · {item.moduleLabel} · {item.party||item.refNo}</div>
        <textarea value={reason} onChange={e=>setReason(e.target.value)}
          placeholder="Reason for rejection (optional)"
          style={{ width:'100%', height:80, border:`1px solid ${BD}`, borderRadius:7, padding:'8px 10px', fontSize:12, fontFamily:F, outline:'none', resize:'none' }}/>
        <div style={{ display:'flex', gap:10, marginTop:14, justifyContent:'flex-end' }}>
          <button onClick={onClose} style={{ padding:'7px 18px', border:`1px solid ${BD}`, borderRadius:7, background:'#fff', fontSize:12, cursor:'pointer', fontFamily:F }}>Cancel</button>
          <button onClick={()=>onConfirm(reason)} style={{ padding:'7px 18px', background:'#dc2626', border:'none', borderRadius:7, color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:F }}>Reject</button>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════
   MAIN PAGE
════════════════════════════════════════════════ */
const TAB_STATUS = ['pending','approved','rejected','all'];

export default function ApprovalView() {
  const { selectedCompany } = useCompany();
  const { user } = useAuth();
  const cid = selectedCompany?.companyId;

  const [items,      setItems]      = useState([]);
  const [stats,      setStats]      = useState({});
  const [loading,    setLoading]    = useState(true);
  const [tab,        setTab]        = useState('pending');
  const [modFilter,  setModFilter]  = useState('all');
  const [search,     setSearch]     = useState('');
  const [preview,    setPreview]    = useState(null);  // item being previewed
  const [rejectFor,  setRejectFor]  = useState(null);  // item being rejected (after preview)
  const [toast,      setToast]      = useState(null);
  const [selected,   setSelected]   = useState(() => new Set()); // "module:refId"
  const [bulkBusy,   setBulkBusy]   = useState(false);
  const [bulkRejectOpen, setBulkRejectOpen] = useState(false);

  const isAdmin = user?.role === 'admin';

  const showToast = (msg, ok=true) => {
    setToast({ msg, ok });
    setTimeout(()=>setToast(null), 3200);
  };

  const load = useCallback(async () => {
    if (!cid) return;
    setLoading(true);
    try {
      const [iRes, sRes] = await Promise.all([
        axios.get(`/api/approvals?companyId=${cid}&status=${tab}`),
        axios.get(`/api/approvals/stats?companyId=${cid}`),
      ]);
      /* Filter items to only modules this user can approve (for pending tab) */
      const all = iRes.data || [];
      setItems(all);
      setStats(sRes.data || {});
    } catch(e) { showToast('Load error: '+e.message, false); }
    setLoading(false);
  }, [cid, tab]);

  useEffect(()=>{ load(); },[load]);

  const totalPending = useMemo(()=>Object.values(stats).reduce((s,m)=>s+(m.pending||0),0),[stats]);

  /* Modules this user can approve */
  const approveableModules = useMemo(()=>
    ALL_MODULES.filter(m=>canApprove(user,m.key)).map(m=>m.key)
  ,[user]);

  const filtered = useMemo(()=>{
    let r = items;
    /* In pending tab, only show items user can approve */
    if (tab === 'pending') r = r.filter(x => approveableModules.includes(x.module));
    if (modFilter !== 'all') r = r.filter(x=>x.module===modFilter);
    if (search) {
      const q = search.toLowerCase();
      r = r.filter(x=>
        String(x.approvalId||'').toLowerCase().includes(q)||
        String(x.refNo||'').toLowerCase().includes(q)||
        String(x.party||'').toLowerCase().includes(q)||
        String(x.moduleLabel||'').toLowerCase().includes(q)
      );
    }
    return r;
  },[items, modFilter, search, tab, approveableModules]);

  const doApprove = async (item) => {
    setPreview(null);
    try {
      if (enteredByMe(item.rawData, user)) { showToast(SELF_APPROVAL_MSG, false); return; }
      await axios.put(`/api/approvals/approve?companyId=${cid}`,{ module:item.module, refId:item.refId, approvedBy: user?.name||'Admin' });
      showToast(`${item.approvalId} approved ✓`);
      load();
    } catch(e){ showToast('Error: '+(e.response?.data?.error || e.message),false); }
  };

  const doReject = async (item, reason) => {
    setPreview(null); setRejectFor(null);
    try {
      await axios.put(`/api/approvals/reject?companyId=${cid}`,{ module:item.module, refId:item.refId, rejectedBy:user?.name||'Admin', reason });
      showToast(`${item.approvalId} rejected`);
      load();
    } catch(e){ showToast('Error: '+e.message,false); }
  };

  const isPending = item => ['pending','draft','submitted','cancel-requested'].includes((item.status||'').toLowerCase());

  /* ── Bulk selection ── */
  const keyOf = it => `${it.module}:${it.refId}`;

  /* Only pending rows the user is allowed to approve can be selected */
  const selectableRows = useMemo(
    () => filtered.filter(it => ['pending','draft','submitted','cancel-requested'].includes((it.status||'').toLowerCase()) && canApprove(user, it.module)),   // own entries: Reject only (Approve skips them)
    [filtered, user]
  );

  /* Any change of tab/filter/company invalidates the current selection */
  useEffect(()=>{ setSelected(new Set()); }, [tab, modFilter, search, cid]);

  const toggleOne = (it) => setSelected(prev => {
    const next = new Set(prev);
    const k = keyOf(it);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });

  const allSelected = selectableRows.length > 0 && selectableRows.every(it => selected.has(keyOf(it)));
  const someSelected = selected.size > 0 && !allSelected;

  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(selectableRows.map(keyOf)));

  const doBulk = async (action, reason='') => {
    const chosen = selectableRows.filter(it => selected.has(keyOf(it)));
    if (!chosen.length) return;
    setBulkBusy(true);
    try {
      const { data } = await axios.put(`/api/approvals/bulk?companyId=${cid}`, {
        action,
        items: chosen.map(it => ({ module: it.module, refId: it.refId })),
        by: user?.name || 'Admin',
        reason,
      });
      const verb = action === 'approve' ? 'approved' : 'rejected';
      if (data.failedCount) {
        const own = (data.failed || []).filter(f => f.selfApproval).length;
        showToast(`${data.approved} ${verb}, ${data.failedCount} failed${own ? ` — ${own} entered by you: another user must approve ${own === 1 ? 'it' : 'them'}` : ''}`, false);
      } else {
        showToast(`${data.approved} ${verb}`);
      }
      setSelected(new Set());
      await load();
    } catch(e){ showToast('Error: '+(e.response?.data?.error || e.message), false); }
    setBulkBusy(false);
  };

  /* Visible modules for filter bar */
  const visibleMods = tab==='pending'
    ? ALL_MODULES.filter(m=>approveableModules.includes(m.key))
    : ALL_MODULES;

  return (
    <div style={{ fontFamily:F, background:'#f0f4fb', minHeight:'100%', padding:'14px 16px' }}>

      {/* Toast */}
      {toast && (
        <div style={{ position:'fixed', top:18, right:18, zIndex:99999, background:toast.ok?'#15803d':'#dc2626',
          color:'#fff', padding:'10px 22px', borderRadius:8, fontSize:13, fontWeight:600, boxShadow:'0 6px 24px rgba(0,0,0,0.2)', fontFamily:F }}>
          {toast.msg}
        </div>
      )}

      {/* Header */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14 }}>
        <div>
          <div style={{ fontSize:11, color:'#6b7280', marginBottom:2 }}>Admin → Approval</div>
          <div style={{ fontSize:18, fontWeight:800, color:'#111827', display:'flex', alignItems:'center', gap:10 }}>
            Approval Queue
            {totalPending>0 && <span style={{ background:'#dc2626', color:'#fff', fontSize:11, fontWeight:700, padding:'2px 9px', borderRadius:20 }}>{totalPending} pending</span>}
          </div>
          <div style={{ fontSize:11, color:'#6b7280', marginTop:2 }}>
            {isAdmin ? 'You can approve all modules' : `You can approve: ${approveableModules.map(k=>ALL_MODULES.find(m=>m.key===k)?.label).filter(Boolean).join(', ')||'none'}`}
          </div>
        </div>
        <button onClick={load} style={{ height:34, padding:'0 16px', background:'#fff', border:`1px solid ${BD}`, borderRadius:7, fontSize:12, cursor:'pointer', fontFamily:F, color:'#374151' }}>
          ↻ Refresh
        </button>
      </div>

      {/* Module stats strip */}
      <div style={{ display:'flex', gap:6, flexWrap:'nowrap', overflowX:'auto', padding:'4px 2px 6px', marginBottom:10 }}>
        {visibleMods.map(m=>{
          const s  = stats[m.key]||{};
          const mc = MODULE_COLOR[m.key]||{ bg:'#f3f4f6', color:'#374151' };
          return (
            <div key={m.key} onClick={()=>setModFilter(modFilter===m.key?'all':m.key)}
              style={{ background:'#fff', border:`2px solid ${modFilter===m.key?P:BD}`, borderRadius:9, padding:'6px 8px',
                cursor:'pointer', boxShadow:'0 1px 3px rgba(0,0,0,0.04)', flex:'1 1 0', minWidth:78, transition:'border-color .15s' }}>
              <div style={{ fontSize:10, color:'#6b7280', marginBottom:2, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }} title={m.label}>{m.label}</div>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:6 }}>
                <span style={{ fontWeight:900, fontSize:18, color:s.pending>0?'#dc2626':'#9ca3af' }}>{s.pending||0}</span>
                <span style={{ fontSize:9, background:mc.bg, color:mc.color, padding:'1px 5px', borderRadius:4, fontWeight:700 }}>pend</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Tabs + search */}
      <div style={{ display:'flex', gap:10, marginBottom:12, alignItems:'center' }}>
        <div style={{ display:'flex', gap:2, background:'#fff', border:`1px solid ${BD}`, borderRadius:8, padding:3 }}>
          {TAB_STATUS.map(t=>(
            <button key={t} onClick={()=>{ setTab(t); setItems([]); }}
              style={{ padding:'4px 16px', borderRadius:6, border:'none', fontSize:12, fontWeight:tab===t?700:400,
                background:tab===t?P:'transparent', color:tab===t?'#fff':'#374151', cursor:'pointer', fontFamily:F, textTransform:'capitalize' }}>
              {t}
            </button>
          ))}
        </div>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search APR ID, ref no, party, module…"
          style={{ height:34, padding:'0 12px', border:`1px solid ${BD}`, borderRadius:7, fontSize:12, fontFamily:F, outline:'none', width:300 }}/>
        <div style={{ marginLeft:'auto', fontSize:11.5, color:'#6b7280' }}>
          {filtered.length} item{filtered.length!==1?'s':''}
        </div>
      </div>

      {/* Table */}
      <div style={{ background:'#fff', border:`1px solid ${BD}`, borderRadius:10, overflow:'hidden', boxShadow:'0 1px 4px rgba(0,0,0,0.05)' }}>
        {loading ? (
          <div style={{ padding:40, textAlign:'center', color:'#6b7280' }}>Loading…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding:48, textAlign:'center', color:'#9ca3af' }}>
            <div style={{ fontSize:32, marginBottom:8 }}>✓</div>
            <div style={{ fontSize:14, fontWeight:600 }}>No {tab} items</div>
            {tab==='pending'&&!isAdmin&&approveableModules.length===0&&(
              <div style={{ fontSize:12, marginTop:4, color:'#dc2626' }}>You have no approval permissions assigned. Contact your administrator.</div>
            )}
          </div>
        ) : (
          <div style={{ overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11.5, fontFamily:F }}>
              <thead>
                <tr style={{ background:'#f8faff', borderBottom:`2px solid ${BD}` }}>
                  <th style={{ padding:'9px 6px 9px 12px', width:34 }}>
                    <input
                      type="checkbox"
                      aria-label="Select all approvable rows"
                      disabled={selectableRows.length===0}
                      checked={allSelected}
                      ref={el=>{ if (el) el.indeterminate = someSelected; }}
                      onChange={toggleAll}
                      style={{ width:15, height:15, cursor:selectableRows.length?'pointer':'not-allowed', accentColor:P }}
                    />
                  </th>
                  {['APR ID','Module','Ref No','Party / Name','Amount','Date','Status','Action'].map((h,i)=>(
                    <th key={i} style={{ padding:'9px 12px', textAlign:'left', fontWeight:700, fontSize:10.5, color:'#374151', whiteSpace:'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((item, idx)=>{
                  const mc  = MODULE_COLOR[item.module]||{ bg:'#f3f4f6', color:'#374151' };
                  const sst = STATUS_STYLE[(item.status||'').toLowerCase()]||STATUS_STYLE.pending;
                  const pend = isPending(item);
                  const canDo = canApprove(user, item.module);   // own entries can still be ticked (to reject); Approve refuses them
                  const selectable = pend && canDo;
                  const isSel = selected.has(keyOf(item));
                  const rowBg = isSel ? '#eef6ff' : (idx%2===0?'#fff':'#fafbff');
                  return (
                    <tr key={idx}
                      onClick={()=>setPreview(item)}
                      style={{ borderBottom:`1px solid ${BD}`, background:rowBg, cursor:'pointer', transition:'background .1s' }}
                      onMouseEnter={e=>e.currentTarget.style.background='#eef3ff'}
                      onMouseLeave={e=>e.currentTarget.style.background=rowBg}>

                      <td style={{ padding:'8px 6px 8px 12px' }} onClick={e=>e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.approvalId}`}
                          disabled={!selectable}
                          checked={isSel}
                          onChange={()=>toggleOne(item)}
                          style={{ width:15, height:15, cursor:selectable?'pointer':'not-allowed', accentColor:P }}
                        />
                      </td>

                      <td style={{ padding:'8px 12px' }}>
                        <span style={{ fontFamily:'monospace', fontWeight:800, fontSize:12, color:P }}>{item.approvalId}</span>
                        {item.subType&&<div style={{ fontSize:9.5, color:'#9ca3af', marginTop:1 }}>{item.subType}</div>}
                      </td>

                      <td style={{ padding:'8px 12px' }}>
                        <span style={{ background:mc.bg, color:mc.color, padding:'2px 8px', borderRadius:5, fontSize:10.5, fontWeight:700, whiteSpace:'nowrap' }}>{item.moduleLabel}</span>
                      </td>

                      <td style={{ padding:'8px 12px', maxWidth:160 }}>
                        <div style={{ fontWeight:600, color:'#111827', fontSize:12 }}>{item.refNo||'—'}</div>
                        <div style={{ fontSize:10, color:'#9ca3af', marginTop:1 }}>{fmtD(item.registeredAt)}</div>
                        {item.lastChange?.changes?.length > 0 && String(item.status).toLowerCase() === 'pending' && (
                          <div title={item.lastChange.changes.slice(0, 8).map(c => `${c.f}: ${c.from || '—'} → ${c.to || '—'}`).join('\n')}
                            style={{ display:'inline-block', marginTop:3, padding:'1px 6px', borderRadius:4, background:'#FFF4E0', color:'#8A4B00', fontSize:10, fontWeight:700 }}>
                            Changed · {item.lastChange.changes.length}</div>)}
                      </td>

                      <td style={{ padding:'8px 12px', maxWidth:180 }}>
                        <div style={{ fontWeight:500, color:'#374151', fontSize:12 }}>{item.party||'—'}</div>
                      </td>

                      <td style={{ padding:'8px 12px', fontWeight:600, fontSize:12, whiteSpace:'nowrap' }}>
                        {item.amount!=null?fmtAmt(item.amount):'—'}
                      </td>

                      <td style={{ padding:'8px 12px', fontSize:11, whiteSpace:'nowrap', color:'#374151' }}>
                        {fmtD(item.date)}
                      </td>

                      <td style={{ padding:'8px 12px' }}>
                        <span style={{ background:sst.bg, color:sst.color, border:`1px solid ${sst.border}`, padding:'2px 8px', borderRadius:5, fontSize:10.5, fontWeight:700, whiteSpace:'nowrap' }}>
                          {sst.label||item.status}
                        </span>
                        {item.approvedBy&&!pend&&<div style={{ fontSize:10, color:'#6b7280', marginTop:1 }}>{item.approvedBy}</div>}
                        {item.rejectReason&&<div style={{ fontSize:10, color:'#dc2626', marginTop:1, maxWidth:130 }}>{item.rejectReason}</div>}
                      </td>

                      <td style={{ padding:'8px 12px' }} onClick={e=>e.stopPropagation()}>
                        {pend && canDo ? (
                          <button onClick={()=>setPreview(item)}
                            style={{ padding:'4px 14px', background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:6, color:P, fontSize:11.5, fontWeight:700, cursor:'pointer', fontFamily:F }}>
                            Preview &amp; Approve
                          </button>
                        ) : pend && !canDo ? (
                          <span style={{ fontSize:11, color:'#9ca3af' }}>No rights</span>
                        ) : (
                          <button onClick={()=>setPreview(item)}
                            style={{ padding:'4px 12px', background:'#f8faff', border:`1px solid ${BD}`, borderRadius:6, color:'#6b7280', fontSize:11.5, cursor:'pointer', fontFamily:F }}>
                            View
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bulk action bar — appears once rows are selected */}
      {selected.size > 0 && (
        <div style={{
          position:'fixed', left:'50%', bottom:22, transform:'translateX(-50%)', zIndex:9998,
          display:'flex', alignItems:'center', gap:14,
          background:'#111827', color:'#fff', padding:'10px 16px', borderRadius:10,
          boxShadow:'0 10px 34px rgba(0,0,0,0.28)', fontFamily:F,
        }}>
          <span style={{ fontSize:12.5, fontWeight:600 }}>
            {selected.size} selected
          </span>
          <button
            onClick={()=>setSelected(new Set())}
            style={{ background:'transparent', border:'none', color:'#9ca3af', fontSize:12, cursor:'pointer', fontFamily:F, textDecoration:'underline' }}>
            Clear
          </button>
          <div style={{ width:1, height:20, background:'#374151' }} />
          <button
            disabled={bulkBusy}
            onClick={()=>doBulk('approve')}
            style={{ padding:'7px 18px', background:bulkBusy?'#166534':'#16a34a', border:'none', borderRadius:7,
                     color:'#fff', fontSize:12.5, fontWeight:700, cursor:bulkBusy?'wait':'pointer', fontFamily:F }}>
            {bulkBusy ? 'Working…' : `Approve ${selected.size}`}
          </button>
          <button
            disabled={bulkBusy}
            onClick={()=>setBulkRejectOpen(true)}
            style={{ padding:'7px 16px', background:'transparent', border:'1px solid #4b5563', borderRadius:7,
                     color:'#fca5a5', fontSize:12.5, fontWeight:600, cursor:bulkBusy?'wait':'pointer', fontFamily:F }}>
            Reject
          </button>
        </div>
      )}

      {/* Bulk reject reason */}
      {bulkRejectOpen && (
        <RejectModal
          item={{ approvalId:`${selected.size} entries`, moduleLabel:'Bulk reject', party:'', refNo:'' }}
          onConfirm={reason=>{ setBulkRejectOpen(false); doBulk('reject', reason); }}
          onClose={()=>setBulkRejectOpen(false)}
        />
      )}

      {/* Preview modal */}
      {preview && (
        <PreviewModal
          item={preview} cid={cid}
          canDoApprove={canApprove(user, preview.module) && !enteredByMe(preview.rawData, user)}
          mine={canApprove(user, preview.module) && enteredByMe(preview.rawData, user)}
          onClose={()=>setPreview(null)}
          onApprove={()=>doApprove(preview)}
          onReject={()=>{ setRejectFor(preview); setPreview(null); }}
        />
      )}

      {/* Reject reason modal (after preview) */}
      {rejectFor && (
        <RejectModal
          item={rejectFor}
          onConfirm={reason=>doReject(rejectFor, reason)}
          onClose={()=>setRejectFor(null)}
        />
      )}
    </div>
  );
}
