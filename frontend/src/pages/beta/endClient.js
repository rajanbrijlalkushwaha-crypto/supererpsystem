/* Orders that came from Prop (we are its Partnership): the screens show the END CLIENT, with "Via <Prop> · Order <Prop SO>"
 * under it. GET /api/sales-orders adds `_via` to such orders (auto-made ones also carry interco.kind 'from-partner').
 * Documents / prints keep Prop as the customer — use these on screens only. */
import React from 'react';

export const viaOf = so => { const ic = so && so.interco; return (so && so._via) || (ic && ic.kind === 'from-partner' ? ic : null); };

/* the name to show for the client of this sales order (end client when it is Prop's order) */
export const endName = (so, fallback = '') => { const v = viaOf(so); return v ? (v.endClient || fallback || (so && (so.customerName || so.party)) || '') : ((so && (so.customerName || so.party || so.clientName)) || fallback || ''); };

/* one-line text: "End Client (via Prop · Order X)" — for lists printed as text, search, pickers */
export const endLabel = (so, fallback = '') => {
  const v = viaOf(so);
  if (!v) return (so && (so.customerName || so.party || so.clientName)) || fallback || '';
  return `${v.endClient || '—'} (via ${v.fromCompany || (so && so.customerName) || 'Prop'}${v.fromSoNo ? ` · Order ${v.fromSoNo}` : ''})`;
};

/* search words for an order: end client, Prop's order / PO no. */
export const viaWords = so => { const v = viaOf(so); return v ? ` ${v.endClient || ''} ${v.fromSoNo || ''} ${v.fromPoNo || ''}` : ''; };

/* table cell: the end client in bold, "Via Prop · Order X" under it; a normal order shows its client (or the fallback) */
export function EndClient({ so, fallback = '' }) {
  const v = viaOf(so);
  if (!v) return <>{(so && (so.customerName || so.party || so.clientName)) || fallback || '—'}</>;
  return (<>
    <b style={{ display: 'block', color: '#101828' }}>{v.endClient || '—'}</b>
    <span style={{ display: 'block', marginTop: 2, fontSize: 11, color: '#5925DC', fontWeight: 600 }}>
      Via {v.fromCompany || (so && so.customerName) || 'Prop'}{v.fromSoNo ? <> · Order <b>{v.fromSoNo}</b></> : null}
    </span>
  </>);
}
