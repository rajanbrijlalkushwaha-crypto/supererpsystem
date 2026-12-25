/* GSTIN check — 15 characters: state code (2 digits) + PAN (AAAAA9999A) or, for TDS / TCS registrations of
 * government offices, TAN (AAAA99999A) + entity no. + a letter (Z for a normal taxpayer, D for a TDS deductor,
 * C for a TCS collector…) + the check digit. The check digit is verified (GSTN mod-36), so a typing mistake is caught;
 * whether the GSTIN is active is told by the GST portal (Fetch from GST). */
const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const SHAPE = /^[0-9]{2}(?:[A-Z]{5}[0-9]{4}|[A-Z]{4}[0-9]{5})[A-Z][1-9A-Z][A-Z][0-9A-Z]$/;
export function isGstin(g) {
  const s = String(g || '').trim().toUpperCase();
  if (!SHAPE.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = C.indexOf(s[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }
  return C[(36 - (sum % 36)) % 36] === s[14];
}
/* a regex-like object, so code written for `RE.test(g)` keeps working */
export const GSTIN_CHECK = { test: isGstin };
