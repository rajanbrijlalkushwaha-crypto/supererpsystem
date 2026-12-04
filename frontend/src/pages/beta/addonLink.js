/* Add-on items (AC, TV, chair … supplied with a product, price included) are shown right under the product they
 * belong to — on the order, its prints, DCs, bills and the PO import — so it is clear which add-on is whose.
 * The order keeps that link on each add-on: forItemId (the product's _id), forItemIdx (its line no.) and forItemName.
 * An add-on of the whole order (no product) is listed after all the products. */

import { printChoose, printBusyStart, printBusyDone } from '../../printBusy';

/* asked on every print that has add-on items: print them or not.
   → true (with) · false (without) · null (Cancel — do not print).
   given: the answer already known (e.g. a reprint after signing) — not asked again.
   collect: this page goes into one PDF with other documents — the answer just given for the first one is used again. */
let lastAsk = null;
export async function askAddons(count, docName = 'document', { given, collect } = {}) {
  if (given != null) return !!given;
  if (!count) return false;
  if (collect && lastAsk && lastAsk.collect && Date.now() - lastAsk.t < 20000) return lastAsk.v;
  const v = await printChoose({
    title: 'Print', text: `This ${docName} has ${count} add-on item${count === 1 ? '' : 's'} (AC, TV, chair …). Print them too?`,
    options: [
      { value: 'with', label: 'With add-on items', hint: 'each add-on printed right under its product' },
      { value: 'without', label: 'Without add-on items', hint: 'only the products' },
    ],
  });
  if (v == null) { printBusyDone(); if (collect) return true; return null; }
  lastAsk = { v: v === 'with', t: Date.now(), collect: !!collect };
  printBusyStart();
  return lastAsk.v;
}

const low = s =>String(s == null ? '' : s).toLowerCase().trim().replace(/\s+/g, ' ');
const nameOf = it => (it ? it.description || it.itemName || it.material || '' : '');

/* line no. in `items` (the order's items, as saved) of the product this add-on belongs to; -1 = the whole order */
export function addonOwner(a, items) {
  if (!a || !Array.isArray(items)) return -1;
  if (a.forItemId) {
    const k = items.findIndex(it => it && it._id != null && String(it._id) === String(a.forItemId));
    if (k >= 0) return k;
  }
  if (a.forItemIdx != null && a.forItemIdx !== '' && items[Number(a.forItemIdx)]) return Number(a.forItemIdx);
  if (a.forItemName) {
    const ks = items.map((it, k) => (low(nameOf(it)) === low(a.forItemName) ? k : -1)).filter(k => k >= 0);
    if (ks.length === 1) return ks[0];
  }
  return -1;
}

/* rows to show: each product followed by its add-ons, then the add-ons of the whole order.
   items / addons: the order's arrays as saved (indexes are kept — `i` is the index in its own array).
   keepItem(it, i) / keepAddon(a, i) pick what is shown.
   → [{ kind: 'item', it, i, no }, { kind: 'addon', a, i, owner, no, sub }]
     no: product Sl no. (add-ons of the whole order carry on the numbering); sub: 1, 2 … under its product */
export function withAddons(items, addons, keepItem = () => true, keepAddon = () => true) {
  const its = Array.isArray(items) ? items : [], ads = Array.isArray(addons) ? addons : [];
  const under = {}, whole = [];
  ads.forEach((a, i) => {
    if (!a || !keepAddon(a, i)) return;
    const owner = addonOwner(a, its);
    if (owner >= 0 && its[owner] && keepItem(its[owner], owner)) (under[owner] = under[owner] || []).push({ a, i, owner });
    else whole.push({ a, i, owner: -1 });
  });
  const out = [];
  let no = 0;
  its.forEach((it, i) => {
    if (!it || !keepItem(it, i)) return;
    no += 1;
    out.push({ kind: 'item', it, i, no });
    (under[i] || []).forEach((x, k) => out.push({ kind: 'addon', ...x, no, sub: k + 1 }));
  });
  whole.forEach(x => { no += 1; out.push({ kind: 'addon', ...x, no, sub: 0 }); });
  return out;
}
