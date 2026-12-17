/* Cheque books (/api/accounts/cheque-books) and the cheques used by payments.
 * A cheque is "issued" when a payment (type payment, mode Cheque, not rejected / cancelled) of that bank carries its no.
 * Numbers are compared as numbers (000123 = 123); a book keeps from / to as typed so the leading zeros print as on the leaf.
 * ChequeInput — the cheque no. box of a payment form: suggests the next unused cheque of the bank, lists the unused ones,
 * and says when the no. is already used, cancelled or not in any cheque book. */
import React, { useEffect, useMemo, useState } from 'react';
import axios from 'axios';

export const chqNum = v => { const s = String(v == null ? '' : v).replace(/\D/g, ''); return s ? Number(s) : NaN; };
export const chqPad = (no, like) => String(no).padStart(String(like || '').replace(/\D/g, '').length, '0');
const DEAD = ['rejected', 'cancelled', 'deleted'];
/* payments that use a cheque leaf of our bank */
export const isChequePay = p => p && p.type === 'payment' && /cheque/i.test(p.paymentMode || '') && p.bankId && !DEAD.includes(p.status) && Number.isFinite(chqNum(p.referenceNo));

/* bankId|no → [payments] */
export function chequeUse(payments) {
  const m = new Map();
  (payments || []).filter(isChequePay).forEach(p => { const k = `${p.bankId}|${chqNum(p.referenceNo)}`; m.set(k, [...(m.get(k) || []), p]); });
  return m;
}
export const bookOf = (books, bankId, no) => (books || []).find(b => String(b.bankId) === String(bankId) && no >= chqNum(b.from) && no <= chqNum(b.to)) || null;

/* unused leaves of a bank, oldest book first: [{ no: '000123', n: 123, book }] */
export function freeCheques(books, payments, bankId, { except = [], taken = [] } = {}) {
  const use = chequeUse((payments || []).filter(p => !except.map(String).includes(String(p.paymentId))));
  const skip = new Set(taken.map(chqNum).filter(Number.isFinite));
  const out = [];
  (books || []).filter(b => String(b.bankId) === String(bankId))
    .sort((a, b) => chqNum(a.from) - chqNum(b.from))
    .forEach(b => { for (let x = chqNum(b.from); x <= chqNum(b.to); x += 1) {
      if (!use.has(`${bankId}|${x}`) && !(b.cancelled || {})[String(x)] && !skip.has(x)) out.push({ no: chqPad(x, b.from), n: x, book: b });
    } });
  return out;
}

/* what is wrong with this cheque no. for this bank → { err } (cannot be used) / { warn } / {} */
export function chequeCheck(books, payments, bankId, ref, { except = [], taken = [] } = {}) {
  const x = chqNum(ref);
  if (!bankId || !Number.isFinite(x)) return {};
  if (taken.map(chqNum).includes(x)) return { err: 'This cheque no. is on another line too.' };
  const other = (chequeUse(payments).get(`${bankId}|${x}`) || []).find(p => !except.map(String).includes(String(p.paymentId)));
  if (other) return { err: `Cheque ${ref} is already used — payment ${other.paymentId} to ${other.entityName || other.party || '—'}.` };
  const b = bookOf(books, bankId, x);
  if (b && (b.cancelled || {})[String(x)]) return { err: `Cheque ${ref} is cancelled${b.cancelled[String(x)].reason ? ` (${b.cancelled[String(x)].reason})` : ''}.` };
  if ((books || []).length && !b) return { warn: 'This no. is not in any cheque book of this bank.' };
  return {};
}

/* cheque books of the company, loaded once per page */
const cache = {};
export function useChequeBooks(companyId, reload = 0) {
  const [books, setBooks] = useState(() => cache[companyId] || []);
  useEffect(() => {
    if (!companyId) return;
    let live = true;
    axios.get('/api/accounts/cheque-books', { params: { companyId } })
      .then(r => { const b = Array.isArray(r.data) ? r.data : []; cache[companyId] = b; if (live) setBooks(b); }).catch(() => {});
    return () => { live = false; };
  }, [companyId, reload]);
  return books;
}

/* the cheque no. box. books / payments: as loaded on the page; except: the payment being edited; taken: nos. on other lines */
export function ChequeInput({ books, payments, bankId, value, onChange, except = [], taken = [], disabled, className = '', autoFill = true, id }) {
  const free = useMemo(() => (bankId ? freeCheques(books, payments, bankId, { except, taken }) : []), [books, payments, bankId, except.join(','), taken.join(',')]);   // eslint-disable-line react-hooks/exhaustive-deps
  // empty box → the next unused cheque of this bank
  useEffect(() => { if (autoFill && !disabled && !String(value || '').trim() && free.length) onChange(free[0].no); }, [bankId, free.length ? free[0].no : '']);   // eslint-disable-line react-hooks/exhaustive-deps
  const chk = chequeCheck(books, payments, bankId, value, { except, taken });
  const listId = `chq-${id || 'x'}-${bankId || 'none'}`;
  const b = Number.isFinite(chqNum(value)) ? bookOf(books, bankId, chqNum(value)) : null;
  return (
    <>
      <input value={value} onChange={e => onChange(e.target.value)} disabled={disabled} list={listId} className={`mono ${className}${chk.err ? ' bad' : ''}`}
        placeholder={!bankId ? 'Pick the bank first' : free.length ? `Next: ${free[0].no}` : 'Cheque no.'} aria-label="Cheque no." autoComplete="off" />
      <datalist id={listId}>{free.slice(0, 40).map(x => <option key={x.n} value={x.no}>{`Book ${x.book.bookNo || x.book.id}`}</option>)}</datalist>
      <span style={{ display: 'block', fontSize: 11, marginTop: 2, color: chk.err ? '#B42318' : chk.warn ? '#B54708' : '#667085' }}>
        {chk.err || chk.warn || (b ? `Book ${b.bookNo || b.id} (${b.from}–${b.to}) · ${free.length} unused left` : bankId && !books.length ? 'No cheque book added for this bank yet' : '')}
      </span>
    </>
  );
}
