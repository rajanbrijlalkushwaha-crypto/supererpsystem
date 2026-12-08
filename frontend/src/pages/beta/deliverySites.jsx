/* Delivery sites of a sales order — one order going to several places (e.g. 5 cabins to 5 sites, each with its own
 * address and contact). Entered on the sales order as order.deliverySites:
 *   [{ id, name, address, city, state, pincode, gstin, contact, mobile, date, lines: [{ itemIdx, itemName, qty }] }]
 * A DC or a bill made for a site keeps siteId / siteName and the site's address as its ship-to; what a site still needs
 * is its qty less the qty on the DCs (sent) or bills (billed) of that site. */
import React from 'react';

const n = v => parseFloat(v) || 0;
const r3 = v => Math.round((Number(v) || 0) * 1000) / 1000;
const num = v => String(r3(v));

export const sitesOf = o => (Array.isArray(o?.deliverySites) ? o.deliverySites.filter(s => s && s.id) : []);
export const siteAddr = s => [s.address, s.city, [s.state, s.pincode].filter(Boolean).join(' - ')].filter(Boolean).join(', ');

/* qty of each order product on the given DCs / bills of one site: { itemIdx: qty } */
export const siteUsed = (site, docs = []) => {
  const m = {};
  docs.filter(d => d && String(d.siteId || '') === String(site.id) && d.status !== 'deleted' && d.status !== 'cancelled')
    .forEach(d => (d.items || []).forEach(li => { if (li.itemIdx != null && li.itemIdx !== '') m[Number(li.itemIdx)] = r3((m[Number(li.itemIdx)] || 0) + n(li.qty)); }));
  return m;
};
/* each product of the site with what is planned, already done and left */
export const siteLines = (site, docs = []) => {
  const used = siteUsed(site, docs);
  return (site.lines || []).filter(l => n(l.qty) > 0).map(l => {
    const done = used[Number(l.itemIdx)] || 0;
    return { itemIdx: Number(l.itemIdx), name: l.itemName || '', qty: n(l.qty), done, left: Math.max(0, r3(n(l.qty) - done)) };
  });
};
export const siteLeft = (site, docs) => siteLines(site, docs).reduce((t, l) => t + l.left, 0);

const CSS = `
.ds-box { margin:0 0 10px; padding:10px 12px; border:1px solid #CFE3E6; border-radius:8px; background:#F4FAFB; }
.ds-top { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.ds-top b { font-size:12.5px; color:#03444f; }
.ds-top select { min-width:280px; height:30px; border:1px solid #B9D0D3; border-radius:4px; padding:0 8px; font:inherit; font-size:12.5px; background:#fff; }
.ds-top small { font-size:11.5px; color:#667085; }
.ds-t { width:100%; margin-top:8px; border-collapse:collapse; font-size:12px; background:#fff; }
.ds-t th { text-align:left; padding:5px 8px; background:#E3EEEF; font-weight:600; color:#344054; border-bottom:1px solid #C9DCDE; }
.ds-t td { padding:5px 8px; border-bottom:1px solid #EEF2F4; vertical-align:top; }
.ds-t .r { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
.ds-t tr.on td { background:#E8F3F4; font-weight:600; }
.ds-t .left { color:#B54708; font-weight:700; } .ds-t .done { color:#067647; font-weight:700; }
.ds-t .addr { color:#475467; font-size:11.5px; }
`;

/* site chooser with every site's plan / done / left — used on the DC (docs = the order's DCs) and the bill (its bills) */
export function SitePicker({ sites, docs, value, onPick, doneLabel, disabled }) {
  if (!sites.length) return null;
  return (
    <div className="ds-box">
      <style>{CSS}</style>
      <div className="ds-top">
        <b>Delivery site</b>
        <select value={value || ''} onChange={e => onPick(e.target.value)} disabled={disabled} aria-label="Delivery site">
          <option value="">Order Ship-To (no particular site)</option>
          {sites.map(s => { const left = siteLeft(s, docs); return <option key={s.id} value={s.id}>{s.name || 'Site'}{s.city ? ` · ${s.city}` : ''} — {left > 0 ? `${num(left)} left` : 'done'}</option>; })}
        </select>
        <small>Picking a site fills its address, contact and the qty it still needs.</small>
      </div>
      <table className="ds-t">
        <thead><tr><th>Site</th><th>Contact</th><th>Product</th><th className="r">Planned</th><th className="r">{doneLabel}</th><th className="r">Left</th></tr></thead>
        <tbody>{sites.map(s => {
          const ls = siteLines(s, docs), span = Math.max(1, ls.length), on = String(value) === String(s.id);
          return (ls.length ? ls : [null]).map((l, i) => (
            <tr key={`${s.id}-${i}`} className={on ? 'on' : ''}>
              {i === 0 && <><td rowSpan={span}><b>{s.name || 'Site'}</b><div className="addr">{siteAddr(s)}</div></td>
                <td rowSpan={span}>{[s.contact, s.mobile].filter(Boolean).join(' · ') || '—'}</td></>}
              {l ? <><td>{l.name}</td><td className="r">{num(l.qty)}</td><td className="r">{l.done ? num(l.done) : '0'}</td>
                <td className={`r ${l.left > 0 ? 'left' : 'done'}`}>{l.left > 0 ? num(l.left) : '✓'}</td></> : <td colSpan={4}>No qty set for this site</td>}
            </tr>));
        })}</tbody>
      </table>
    </div>
  );
}
