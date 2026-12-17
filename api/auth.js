const express  = require('express');
const crypto   = require('crypto');
const path     = require('path');
const fs       = require('fs');
const multer   = require('multer');
const { ROOT } = require('./helpers');

const router     = express.Router();
const T          = require('./tenant');

// Shared in-memory session store (also read by helpers.js for audit trail)
const SESSIONS = require('./sessions');

/* ── helpers ──────────────────────────────────── */
const hashPwd = pwd => crypto.createHash('sha256').update(pwd + 'epsilon-erp-salt-2024').digest('hex');

/* users live in each company's own folder: Companies/<companyId>/Users/users.json */
const ensureUsers = cid => T.readUsers(cid);
const saveUsers = (cid, users) => T.writeUsers(cid, users);

const { tokenOf, sessionOf, otherCompany, setLoginCookie, clearLoginCookie } = require('./requireLogin');
/* routes that change users / settings need a login, and work only inside the login's company */
const needLogin = (req, res, next) => {
  const s = sessionOf(req);
  if (!s || !s.companyId) return res.status(401).json({ error: 'Please log in again.' });
  if (otherCompany(req, s)) return res.status(403).json({ error: 'This login is for another company.' });
  req.authUser = s; req.cid = s.companyId;
  return T.runAs(s.companyId, next);
};
/* invite / reset links: kept in the company of their user (Companies/<c>/auth-tokens.json) */
const readTokens = (cid, kind) => T.readJ(T.tokensFile(cid), []).filter(t => t.kind === kind);
const saveTokens = (cid, kind, list) => T.writeJ(T.tokensFile(cid), [...T.readJ(T.tokensFile(cid), []).filter(t => t.kind !== kind), ...list.map(t => ({ ...t, kind }))]);
const findToken = (kind, token) => {
  for (const cid of T.companyIds()) {
    const t = readTokens(cid, kind).find(x => x.token === token && x.expiresAt > Date.now());
    if (t) return { cid, t };
  }
  return null;
};
const mailCfg = cid => T.readEmailCfg(cid);
// the login token: the Authorization header, or the erp_s login cookie the browser sends by itself
const tokenFromHeader = req => tokenOf(req);

/* Derive the public frontend base URL from the request.
   Priority: APP_URL env → Referer origin → Origin header → proto://host */
const frontendUrl = req => {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const ref = req.headers.referer || req.headers.referrer || '';
  const fromRef = ref.match(/^(https?:\/\/[^/]+)/)?.[1];
  if (fromRef) return fromRef;
  if (req.headers.origin) return req.headers.origin.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http');
  const host  = req.headers['x-forwarded-host']  || req.headers.host;
  return `${proto}://${host}`.replace(/\/$/, '');
};

/* ── GET /api/auth/companies — names only, for the sign-in page (choose the company first) ── */
router.get('/companies', (_req, res) => res.json(T.companyIds().map(c => ({ companyId: c, companyName: T.companyName(c) }))));

/* ── POST /api/auth/login ─────────────────────── */
router.post('/login', (req, res) => {
  const { username, password, companyId } = req.body || {};
  if (!username || !password)
    return res.status(400).json({ error: 'Username and password are required.' });

  // each company has its own users: this username + password in the company asked for, else in every company
  const name = String(username).trim();
  const cids = companyId ? [T.safeCid(companyId)].filter(c => T.companyIds().includes(c)) : T.companyIds();
  const hits = cids.map(cid => ({ cid, user: ensureUsers(cid).find(u => (u.username === name || u.email === name) && u.active !== false) }))
    .filter(x => x.user && x.user.password === hashPwd(password));
  if (!hits.length) return res.status(401).json({ error: 'Invalid username or password.' });
  // the same login in two companies: ask which one
  if (hits.length > 1) return res.status(409).json({ chooseCompany: hits.map(x => ({ companyId: x.cid, companyName: T.companyName(x.cid) })), error: 'Choose the company to sign in to.' });
  const { cid, user } = hits[0];

  if (user.suspended)
    return res.status(403).json({ error: 'Your account has been suspended. Please contact the administrator.' });

  if (user.validUntil && new Date(user.validUntil) < new Date())
    return res.status(403).json({ error: `Your account access expired on ${new Date(user.validUntil).toLocaleDateString('en-IN')}. Please contact the administrator.` });

  const token     = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 8 * 60 * 60 * 1000; // 8 hours
  SESSIONS.signOutOthers(user.id, cid, null);   // one login per user ID — the older ones end here
  SESSIONS.set(token, { userId: user.id, companyId: cid, username: user.username, name: user.name, role: user.role, expiresAt });
  setLoginCookie(res, token);

  res.json({
    token, companyId: cid, companyName: T.companyName(cid),
    user: { id: user.id, username: user.username, name: user.name, role: user.role, email: user.email, permissions: user.permissions ?? null, companyId: cid },
  });
});

/* ── switching company after sign-in ─────────────
   Allowed only into a company where this same username has its own account that is active (not suspended / expired).
   Same password there → switches at once; a different password → that company's password is asked. */
const okUser = u => u && u.active !== false && !u.suspended && !(u.validUntil && new Date(u.validUntil) < new Date());
const accountIn = (cid, username) => ensureUsers(cid).find(u => u.username === username);
router.get('/my-companies', needLogin, (req, res) => {
  const me = accountIn(req.cid, req.authUser.username);
  res.json(T.companyIds().map(cid => ({ cid, u: accountIn(cid, req.authUser.username) })).filter(x => okUser(x.u))
    .map(x => ({ companyId: x.cid, companyName: T.companyName(x.cid), current: x.cid === req.cid, needPassword: !me || x.u.password !== me.password })));
});
router.post('/switch-company', needLogin, (req, res) => {
  const to = T.safeCid(req.body && req.body.to);
  if (!to || !T.companyIds().includes(to)) return res.status(404).json({ error: 'Company not found.' });
  if (to === req.cid) return res.status(400).json({ error: 'You are already in this company.' });
  const target = accountIn(to, req.authUser.username);
  if (!target) return res.status(403).json({ error: `You do not have a login in ${T.companyName(to)}. Ask its admin to add you.` });
  if (!okUser(target)) return res.status(403).json({ error: `Your login in ${T.companyName(to)} is not active (suspended or expired). Ask its admin.` });
  const me = accountIn(req.cid, req.authUser.username);
  if (!me || target.password !== me.password) {
    const pwd = String((req.body && req.body.password) || '');
    if (!pwd) return res.status(401).json({ needPassword: true, error: `Enter your password for ${T.companyName(to)}.` });
    if (hashPwd(pwd) !== target.password) return res.status(401).json({ needPassword: true, error: 'Wrong password for this company.' });
  }
  // a new login for that company; the old one ends
  const old = tokenFromHeader(req);
  const token = crypto.randomBytes(32).toString('hex');
  SESSIONS.signOutOthers(target.id, to, null);
  SESSIONS.set(token, { userId: target.id, companyId: to, username: target.username, name: target.name, role: target.role, expiresAt: Date.now() + 8 * 60 * 60 * 1000 });
  SESSIONS.delete(old);
  setLoginCookie(res, token);
  res.json({ token, companyId: to, companyName: T.companyName(to),
    user: { id: target.id, username: target.username, name: target.name, role: target.role, email: target.email, permissions: target.permissions ?? null, companyId: to } });
});

/* ── POST /api/auth/logout ────────────────────── */
router.post('/logout', (req, res) => {
  SESSIONS.delete(tokenFromHeader(req));
  clearLoginCookie(res);
  res.json({ success: true });
});

/* ── GET /api/auth/me ─────────────────────────── */
router.get('/me', (req, res) => {
  const token   = tokenFromHeader(req);
  const session = SESSIONS.get(token);
  if (!session || session.expiresAt < Date.now()) {
    SESSIONS.delete(token);
    return res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
  session.expiresAt = Date.now() + 8 * 60 * 60 * 1000;
  setLoginCookie(res, token);
  if (!session.companyId) { SESSIONS.delete(token); return res.status(401).json({ error: 'Please log in again.' }); }
  const u = ensureUsers(session.companyId).find(x => x.id === session.userId);
  if (!u || u.active === false || u.suspended) { SESSIONS.delete(token); return res.status(401).json({ error: 'Please log in again.' }); }
  res.json({
    companyId: session.companyId, companyName: T.companyName(session.companyId),
    userId: session.userId, username: session.username,
    name: session.name, role: session.role,
    email: u?.email || '',
    permissions: u?.permissions ?? null,
    designation: u?.designation || '', department: u?.department || '',
    fullName: [u?.firstName, u?.middleName, u?.lastName].filter(Boolean).join(' '),
  });
});

/* ── GET /api/auth/users ─────────────────────────────────────────────────
   Also update login to include permissions in response
─────────────────────────────────────────────────────────────────────── */
router.get('/users', needLogin, (req, res) => {
  // each user: the companies where the same username has an account (the company switch shows only those)
  const all = T.companyIds().map(cid => ({ cid, name: T.companyName(cid), users: ensureUsers(cid) }));
  const users = ensureUsers(req.cid).map(({ password, ...rest }) => ({ ...rest,
    companies: all.map(c => { const x = c.users.find(u => u.username === rest.username); return { companyId: c.cid, companyName: c.name, has: !!x, ok: okUser(x), current: c.cid === req.cid }; }) }));
  res.json(users);
});

/* ── POST /api/auth/users/:id/companies { to: [companyId] } ──
   gives this user the same login in other companies (same username + password, role, permissions), so the company
   switch shows them. Only an admin who is also admin in the other company can do it. */
router.post('/users/:id/companies', needLogin, (req, res) => {
  const users = ensureUsers(req.cid);
  const me = users.find(u => u.username === req.authUser.username);
  if (!me || me.role !== 'admin') return res.status(403).json({ error: 'Only an admin can give access to other companies.' });
  const src = users.find(u => u.id == req.params.id);
  if (!src) return res.status(404).json({ error: 'User not found.' });
  const to = (Array.isArray(req.body?.to) ? req.body.to : [req.body?.to]).map(T.safeCid).filter(c => c && c !== req.cid && T.companyIds().includes(c));
  if (!to.length) return res.status(400).json({ error: 'Choose the company.' });
  const done = [], errors = [];
  for (const cid of to) {
    const list = ensureUsers(cid);
    const adminThere = list.find(u => u.username === me.username && u.role === 'admin' && okUser(u));
    if (!adminThere) { errors.push(`${T.companyName(cid)}: you are not an admin there`); continue; }
    const { id: _id, companies: _c, ...copy } = src;
    const i = list.findIndex(u => u.username === src.username);
    if (i >= 0) {
      if (list[i].email && src.email && list[i].email.toLowerCase() !== src.email.toLowerCase()) { errors.push(`${T.companyName(cid)}: the username ${src.username} there belongs to ${list[i].email}`); continue; }
      list[i] = { ...list[i], ...copy, id: list[i].id, suspended: false, updatedAt: new Date().toISOString() };   // turned on again with this company's login
    } else {
      let id = Number(src.id) || Date.now(); while (list.some(u => u.id == id)) id++;
      list.push({ ...copy, id, createdAt: new Date().toISOString(), addedFrom: req.cid });
    }
    saveUsers(cid, list); done.push(T.companyName(cid));
  }
  if (!done.length) return res.status(400).json({ error: errors.join(' · ') || 'Nothing was changed.' });
  res.json({ success: true, done, errors });
});

/* ── POST /api/auth/users ─────────────────────── */
router.post('/users', needLogin, (req, res) => {
  const { username, password, name, role, email } = req.body || {};
  if (!username || !password || !name)
    return res.status(400).json({ error: 'username, password and name are required.' });

  const users = ensureUsers(req.cid);
  if (users.find(u => u.username === username))
    return res.status(409).json({ error: 'Username already exists.' });

  const newUser = {
    id: Date.now(), username, password: hashPwd(password),
    name, role: role || 'user', email: email || '', active: true,
    createdAt: new Date().toISOString(),
  };
  users.push(newUser);
  saveUsers(req.cid, users);

  const { password: _, ...safe } = newUser;
  res.json({ success: true, user: safe });
});

/* ── PUT /api/auth/users/:id/password ────────── */
router.put('/users/:id/password', needLogin, (req, res) => {
  const { password } = req.body || {};
  if (!password) return res.status(400).json({ error: 'password is required.' });

  const users = ensureUsers(req.cid);
  const idx   = users.findIndex(u => u.id == req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'User not found.' });

  users[idx].password = hashPwd(password);
  saveUsers(req.cid, users);
  res.json({ success: true });
});

/* ── DELETE /api/auth/users/:id ──────────────── */
router.delete('/users/:id', needLogin, (req, res) => {
  const users  = ensureUsers(req.cid);
  const idx    = users.findIndex(u => u.id == req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'User not found.' });
  if (users[idx].role === 'admin' && users.filter(u => u.role === 'admin').length === 1)
    return res.status(400).json({ error: 'Cannot delete the last admin.' });

  users.splice(idx, 1);
  saveUsers(req.cid, users);
  res.json({ success: true });
});

/* ── Password Reset Tokens ─────────────────────── */
/* (kept in each company's auth-tokens.json — readTokens / findToken above) */

/* Password reset email — Beta look (teal header, one clear button, expiry + safety note).
   Tables and inline styles only, so it shows the same in Gmail, Outlook and phone mail apps. */
const escH = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function resetMailHtml({ name, email, company, resetUrl }) {
  const when = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const url = escH(resetUrl), co = escH(company || 'ERP');
  const F = "font-family:Inter,'Segoe UI',Roboto,Arial,Helvetica,sans-serif";
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reset your password</title></head>
<body style="margin:0;padding:0;background:#EEF4F4;${F}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Set a new password for ${co} — this link works for 1 hour.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF4F4;padding:28px 12px">
<tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #C9DCDE;border-radius:8px;overflow:hidden">

  <!-- header -->
  <tr><td bgcolor="#03444f" style="background:#03444f;background:linear-gradient(90deg,#03444f 0%,#1B7682 60%,#3C9AA4 100%);padding:18px 24px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:middle">
        <div style="${F};font-size:18px;font-weight:700;color:#ffffff;line-height:1.25">${co}</div>
        <div style="${F};font-size:12px;color:#CDE7EA;margin-top:3px">Super ERP System &middot; Account security</div>
      </td>
      <td align="right" style="vertical-align:middle">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="width:40px;height:40px;border-radius:20px;background:#ffffff;background:rgba(255,255,255,.16);text-align:center;vertical-align:middle;font-size:20px;line-height:40px">&#128274;</td></tr></table>
      </td>
    </tr></table>
  </td></tr>

  <!-- body -->
  <tr><td style="padding:28px 28px 8px">
    <div style="${F};font-size:20px;font-weight:700;color:#101828;margin:0 0 6px">Reset your password</div>
    <p style="${F};font-size:14px;color:#344054;line-height:1.65;margin:0 0 18px">
      Hi <strong>${escH(name) || 'there'}</strong>,<br>
      We received a request to reset the password of your account <strong>${escH(email)}</strong> on <strong>${co}</strong>.
      Click the button below to choose a new password.
    </p>

    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr>
      <td bgcolor="#03444f" style="background:#03444f;border-radius:6px">
        <a href="${url}" target="_blank" style="display:inline-block;padding:12px 30px;${F};font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:6px">Set a new password</a>
      </td>
    </tr></table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr>
      <td style="background:#F0F7F7;border:1px solid #D4EBEE;border-left:4px solid #1B7682;border-radius:4px;padding:10px 14px;${F};font-size:12.5px;color:#03444f;line-height:1.6">
        &#9201; This link works for <strong>1 hour</strong> and can be used only once.<br>
        Requested on <strong>${escH(when)}</strong> (IST).
      </td>
    </tr></table>

    <p style="${F};font-size:12.5px;color:#475467;line-height:1.6;margin:0 0 6px">Button not working? Copy this link into your browser:</p>
    <p style="${F};font-size:12px;line-height:1.5;margin:0 0 20px;word-break:break-all"><a href="${url}" target="_blank" style="color:#1B7682;text-decoration:underline">${url}</a></p>
  </td></tr>

  <!-- safety note -->
  <tr><td style="padding:0 28px 24px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="background:#FFFAEB;border:1px solid #FEDF89;border-radius:4px;padding:10px 14px;${F};font-size:12px;color:#7A2E0E;line-height:1.6">
        <strong>Didn't ask for this?</strong> Ignore this email &mdash; your password stays the same. Never share this link with anyone; our team will never ask for it.
      </td>
    </tr></table>
  </td></tr>

  <!-- footer -->
  <tr><td style="background:#F7FAFA;border-top:1px solid #DCE6E8;padding:14px 28px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="${F};font-size:11px;color:#667085;line-height:1.6">
        This is an automatic email from the ${co} ERP &mdash; please do not reply.<br>
        &copy; ${new Date().getFullYear()} ${co}. All rights reserved.
      </td>
      <td align="right" style="${F};font-size:12px;font-weight:700;color:#03444f;white-space:nowrap">Super ERP</td>
    </tr></table>
  </td></tr>

</table>
</td></tr>
</table>
</body></html>`;
}

/* POST /api/auth/forgot-password */
router.post('/forgot-password', async (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'Email is required.' });

  // each company has its own users: the password is reset only in the company chosen on the page
  const want = T.safeCid(req.body?.companyId);
  if (!want || !T.companyIds().includes(want)) return res.status(400).json({ error: 'Choose the company whose password you want to reset.' });
  const hit = T.companyIds().filter(c => c === want)
    .map(cid => ({ cid, user: ensureUsers(cid).find(u => u.email && u.email.toLowerCase() === email.trim().toLowerCase() && u.active !== false) }))
    .find(x => x.user);

  // Always return success — prevents email enumeration
  if (!hit) return res.json({ success: true, message: 'If that email is registered, a reset link has been sent.' });
  const { cid, user } = hit;

  const token     = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 60 * 60 * 1000; // 1 hour

  // Replace any existing token for this user
  const tokens = readTokens(cid, 'reset').filter(t => t.userId !== user.id);
  tokens.push({ token, userId: user.id, email: user.email, expiresAt });
  saveTokens(cid, 'reset', tokens);

  try {
    const cfg = mailCfg(cid);   // the company's own mail account
    if (!cfg.email || !cfg.password)
      return res.status(500).json({ error: 'Email is not configured on this server. Ask your admin to set up email in Admin → Settings.' });

    const nodemailer = require('nodemailer');
    const transport  = nodemailer.createTransport({
      service: cfg.service || 'gmail',
      host:    cfg.host    || undefined,
      port:    cfg.port    ? Number(cfg.port) : undefined,
      auth:    { user: cfg.email, pass: cfg.password },
    });

    const resetUrl = `${frontendUrl(req)}/reset-password?token=${token}`;

    await transport.sendMail({
      from:    `"Universal Core ERP Solutions" <${cfg.email}>`,
      to:      user.email,
      subject: `Password Reset Request — ${T.companyName(cid)}`,
      html: resetMailHtml({ name: user.name || user.username || "", email: user.email, company: T.companyName(cid), resetUrl }),
    });

    res.json({ success: true, message: 'Password reset link sent to your email.' });
  } catch (e) {
    // Clean up token if email failed
    saveTokens(cid, 'reset', readTokens(cid, 'reset').filter(t => t.token !== token));
    res.status(500).json({ error: 'Failed to send email: ' + e.message });
  }
});

/* GET /api/auth/verify-reset-token/:token */
router.get('/verify-reset-token/:token', (req, res) => {
  const rt = (findToken('reset', req.params.token) || {}).t;
  if (!rt) return res.status(400).json({ valid: false, error: 'Reset link is invalid or has expired.' });
  res.json({ valid: true, email: rt.email });
});

/* POST /api/auth/reset-password */
router.post('/reset-password', (req, res) => {
  const { token, password } = req.body || {};
  if (!token || !password) return res.status(400).json({ error: 'Token and new password are required.' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const found = findToken('reset', token);
  if (!found) return res.status(400).json({ error: 'Reset link is invalid or has expired. Please request a new one.' });
  const { cid, t: rt } = found;
  const tokens = readTokens(cid, 'reset');

  const users = ensureUsers(cid);
  const idx   = users.findIndex(u => u.id === rt.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found.' });

  users[idx].password = hashPwd(password);
  saveUsers(cid, users);
  saveTokens(cid, 'reset', tokens.filter(t => t.token !== token)); // consume token

  res.json({ success: true, message: 'Password reset successfully. You can now log in.' });
});

/* ── Email Config ──────────────────────────────── */
/* each company's own mail account: Companies/<companyId>/email-config.json */

router.get('/email-config', needLogin, (req, res) => {
  try {
    const cfg = mailCfg(req.cid);
    // Never return the password to the client
    const { password: _, ...safe } = cfg;
    res.json({ ...safe, hasPassword: !!cfg.password });
  } catch { res.json({}); }
});

router.post('/email-config', needLogin, (req, res) => {
  try {
    const existing = mailCfg(req.cid);
    const { password, companyId: _c, ...rest } = req.body || {};
    const cfg = { ...existing, ...rest };
    if (password) cfg.password = password; // only update password if provided
    T.writeJ(T.emailCfgFile(req.cid), { ...cfg, companyId: req.cid });
    const { password: _, ...safe } = cfg;
    res.json({ success: true, config: { ...safe, hasPassword: !!cfg.password } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/email-config/test', needLogin, async (req, res) => {
  try {
    const cfg = mailCfg(req.cid);
    if (!cfg.email || !cfg.password) return res.status(400).json({ error: 'Email config not saved yet.' });
    const nodemailer = require('nodemailer');
    const transport = nodemailer.createTransport({
      service: cfg.service || 'gmail',
      host: cfg.host || undefined,
      port: cfg.port ? Number(cfg.port) : undefined,
      auth: { user: cfg.email, pass: cfg.password },
    });
    await transport.verify();
    res.json({ success: true, message: 'Connection successful! Email is configured correctly.' });
  } catch (e) { res.status(500).json({ error: 'Connection failed: ' + e.message }); }
});

/* ── PUT /api/auth/users/:id ─────────────────── */
router.put('/users/:id', needLogin, (req, res) => {
  const users = ensureUsers(req.cid);
  const idx   = users.findIndex(u => u.id == req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'User not found.' });

  const { firstName, middleName, lastName, email, phone, role, active, permissions, designation, department, suspended, validUntil } = req.body || {};
  const fullName = firstName && lastName
    ? [firstName, middleName, lastName].filter(Boolean).join(' ')
    : users[idx].name;

  users[idx] = {
    ...users[idx],
    ...(firstName  !== undefined && { firstName }),
    ...(middleName !== undefined && { middleName }),
    ...(lastName   !== undefined && { lastName }),
    name: fullName,
    ...(email       !== undefined && { email }),
    ...(phone       !== undefined && { phone }),
    ...(role        !== undefined && { role }),
    ...(active      !== undefined && { active }),
    ...(permissions !== undefined && { permissions }),
    ...(designation !== undefined && { designation }),
    ...(department  !== undefined && { department }),
    ...(suspended   !== undefined && { suspended: !!suspended }),
    ...(validUntil  !== undefined && { validUntil: validUntil || null }),
    updatedAt: new Date().toISOString(),
  };
  saveUsers(req.cid, users);
  const { password: _, ...safe } = users[idx];
  res.json({ success: true, user: safe });
});

/* ── Invite Token helpers ──────────────────────── */
/* (kept in each company's auth-tokens.json) */

/* ── POST /api/auth/users/invite ─────────────── */
router.post('/users/invite', needLogin, async (req, res) => {
  const { firstName, middleName, lastName, email, phone, role, permissions, designation, department } = req.body || {};
  if (!firstName || !lastName || !email)
    return res.status(400).json({ error: 'First name, last name and email are required.' });

  const users = ensureUsers(req.cid);
  if (users.find(u => u.email && u.email.toLowerCase() === email.trim().toLowerCase()))
    return res.status(409).json({ error: 'A user with this email already exists.' });

  // Auto-generate unique username from email
  let baseUser = email.split('@')[0].toLowerCase().replace(/[^a-z0-9.]/g, '');
  let username = baseUser;
  let sfx = 1;
  while (users.find(u => u.username === username)) username = baseUser + (sfx++);

  const fullName = [firstName, middleName, lastName].filter(Boolean).join(' ');
  const newUser = {
    id: Date.now(), username, password: null,
    firstName, middleName: middleName || '', lastName,
    name: fullName, email: email.trim(), phone: phone || '',
    role: role || 'user', designation: designation || '', department: department || '',
    active: false, status: 'pending',
    permissions: permissions || {},
    createdAt: new Date().toISOString(),
  };
  users.push(newUser);
  saveUsers(req.cid, users);

  // Generate invite token (7 days)
  const token    = crypto.randomBytes(32).toString('hex');
  const expAt    = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const invites  = readTokens(req.cid, 'invite').filter(t => t.userId !== newUser.id);
  invites.push({ token, userId: newUser.id, email: newUser.email, expiresAt: expAt });
  saveTokens(req.cid, 'invite', invites);

  const inviteUrl = `${frontendUrl(req)}/set-password?token=${token}`;

  // Send invite email if configured
  let emailSent = false; let emailError = null;
  try {
    const cfg = mailCfg(req.cid);
    if (cfg.email && cfg.password) {
      const nodemailer = require('nodemailer');
      const transport  = nodemailer.createTransport({
        service: cfg.service || 'gmail', host: cfg.host || undefined,
        port: cfg.port ? Number(cfg.port) : undefined,
        auth: { user: cfg.email, pass: cfg.password },
      });
      await transport.sendMail({
        from: `"Epsilon ERP" <${cfg.email}>`, to: newUser.email,
        subject: 'You have been invited to Epsilon ERP',
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
          <div style="background:#133d80;padding:24px 32px">
            <div style="font-size:22px;font-weight:800;color:#fff">⚡ Epsilon ERP</div>
            <div style="font-size:13px;color:#93c5fd;margin-top:4px">Account Invitation</div>
          </div>
          <div style="padding:32px">
            <p style="font-size:15px;color:#111827;margin:0 0 12px">Hi <strong>${newUser.firstName}</strong>,</p>
            <p style="font-size:13px;color:#374151;line-height:1.6;margin:0 0 16px">You've been added to <strong>Epsilon ERP</strong>. Your account details:</p>
            <div style="background:#f8faff;border:1px solid #e0e7ff;border-radius:8px;padding:16px;margin:0 0 20px;font-size:13px;">
              <div style="margin-bottom:8px;"><strong>Username:</strong> ${username}</div>
              <div><strong>Email:</strong> ${newUser.email}</div>
            </div>
            <p style="font-size:13px;color:#374151;margin:0 0 20px">Click below to set your password and activate your account. Link expires in <strong>7 days</strong>.</p>
            <a href="${inviteUrl}" style="display:inline-block;background:#133d80;color:#fff;padding:13px 32px;border-radius:8px;font-size:14px;font-weight:700;text-decoration:none;">Set Password &amp; Activate →</a>
            <p style="font-size:12px;color:#9ca3af;margin:24px 0 0;">Link: <a href="${inviteUrl}" style="color:#133d80">${inviteUrl}</a></p>
          </div>
          <div style="background:#f9fafb;padding:12px 32px;font-size:11px;color:#9ca3af;border-top:1px solid #e5e7eb">© Epsilon ERP · Automated message</div>
        </div>`,
      });
      emailSent = true;
    }
  } catch(e) { emailError = e.message; }

  const { password: _, ...safe } = newUser;
  res.json({ success: true, user: safe, username, inviteUrl, emailSent, emailError });
});

/* ── POST /api/auth/users/:id/resend-invite ─── */
router.post('/users/:id/resend-invite', needLogin, async (req, res) => {
  const users = ensureUsers(req.cid);
  const user  = users.find(u => u.id == req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  if (user.active && user.status === 'active')
    return res.status(400).json({ error: 'User is already active.' });

  // Regenerate invite token
  const token   = crypto.randomBytes(32).toString('hex');
  const expAt   = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const invites = readTokens(req.cid, 'invite').filter(t => t.userId !== user.id);
  invites.push({ token, userId: user.id, email: user.email, expiresAt: expAt });
  saveTokens(req.cid, 'invite', invites);

  const inviteUrl = `${frontendUrl(req)}/set-password?token=${token}`;

  let emailSent = false; let emailError = null;
  try {
    const cfg = mailCfg(req.cid);
    if (cfg.email && cfg.password) {
      const nodemailer = require('nodemailer');
      const transport  = nodemailer.createTransport({
        service: cfg.service || 'gmail', host: cfg.host || undefined,
        port: cfg.port ? Number(cfg.port) : undefined,
        auth: { user: cfg.email, pass: cfg.password },
      });
      await transport.sendMail({
        from: `"Epsilon ERP" <${cfg.email}>`, to: user.email,
        subject: 'Your Epsilon ERP Invitation (Resent)',
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
          <div style="background:#133d80;padding:24px 32px">
            <div style="font-size:22px;font-weight:800;color:#fff">⚡ Epsilon ERP</div>
            <div style="font-size:13px;color:#93c5fd;margin-top:4px">Account Invitation (Resent)</div>
          </div>
          <div style="padding:32px">
            <p style="font-size:15px;color:#111827;margin:0 0 12px">Hi <strong>${user.firstName || user.name}</strong>,</p>
            <p style="font-size:13px;color:#374151;line-height:1.6;margin:0 0 16px">Your invitation to <strong>Epsilon ERP</strong> has been resent. Your username is <strong>${user.username}</strong>.</p>
            <p style="font-size:13px;color:#374151;margin:0 0 20px">Click below to set your password. Link expires in <strong>7 days</strong>.</p>
            <a href="${inviteUrl}" style="display:inline-block;background:#133d80;color:#fff;padding:13px 32px;border-radius:8px;font-size:14px;font-weight:700;text-decoration:none;">Set Password &amp; Activate →</a>
            <p style="font-size:12px;color:#9ca3af;margin:24px 0 0;">Link: <a href="${inviteUrl}" style="color:#133d80">${inviteUrl}</a></p>
          </div>
          <div style="background:#f9fafb;padding:12px 32px;font-size:11px;color:#9ca3af;border-top:1px solid #e5e7eb">© Epsilon ERP · Automated message</div>
        </div>`,
      });
      emailSent = true;
    }
  } catch(e) { emailError = e.message; }

  const { password: _, ...safe } = user;
  res.json({ success: true, user: safe, username: user.username, inviteUrl, emailSent, emailError });
});

/* ── GET /api/auth/verify-invite/:token ──────── */
router.get('/verify-invite/:token', (req, res) => {
  const found = findToken('invite', req.params.token);
  if (!found) return res.status(400).json({ valid: false, error: 'Invite link is invalid or has expired.' });
  const inv = found.t;
  const u = ensureUsers(found.cid).find(x => x.id === inv.userId);
  if (!u) return res.status(404).json({ valid: false, error: 'User not found.' });
  res.json({ valid: true, email: inv.email, username: u.username, name: u.name });
});

/* ── POST /api/auth/accept-invite ────────────── */
router.post('/accept-invite', (req, res) => {
  const { token, password } = req.body || {};
  if (!token || !password) return res.status(400).json({ error: 'Token and password are required.' });
  if (password.length < 6)  return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const found = findToken('invite', token);
  if (!found) return res.status(400).json({ error: 'Invite link is invalid or has expired.' });
  const { cid, t: inv } = found;
  const invites = readTokens(cid, 'invite');

  const users = ensureUsers(cid);
  const idx   = users.findIndex(u => u.id === inv.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found.' });

  users[idx].password    = hashPwd(password);
  users[idx].active      = true;
  users[idx].status      = 'active';
  users[idx].activatedAt = new Date().toISOString();
  saveUsers(cid, users);
  saveTokens(cid, 'invite', invites.filter(t => t.token !== token));
  // the same invited user given to other companies (still waiting for a password there): activated there too
  for (const oc of T.companyIds().filter(c => c !== cid)) {
    const ol = ensureUsers(oc), j = ol.findIndex(u => u.username === users[idx].username && !u.password && u.status === 'pending');
    if (j < 0) continue;
    ol[j] = { ...ol[j], password: users[idx].password, active: true, status: 'active', activatedAt: users[idx].activatedAt };
    saveUsers(oc, ol);
  }

  res.json({ success: true, message: 'Account activated! You can now log in.' });
});

/* ── Profile Photo storage ──────────────────── */
const userPhotoDir = (cid, userId) => T.userDir(cid, userId);

const photoUpload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const session = sessionOf(req);
      if (!session || !session.companyId) return cb(new Error('Unauthorized'));
      const dir = userPhotoDir(session.companyId, session.userId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      cb(null, `photo${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

/* ── GET /api/auth/profile/photo/:userId ─────── */
router.get('/profile/photo/:userId', (req, res) => {
  const session = sessionOf(req);   // a photo of a user of the login's company
  if (!session || !session.companyId) return res.status(401).end();
  const dir = userPhotoDir(session.companyId, req.params.userId);
  for (const ext of ['jpg','jpeg','png','webp']) {
    const fp = path.join(dir, `photo.${ext}`);
    if (fs.existsSync(fp)) return res.sendFile(fp);
  }
  res.status(404).end();
});

/* ── POST /api/auth/profile/photo ────────────── */
router.post('/profile/photo', photoUpload.single('photo'), (req, res) => {
  const session = sessionOf(req);
  if (!session || !session.companyId) return res.status(401).json({ error: 'Unauthorized' });
  const cid = session.companyId;
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const users = ensureUsers(cid);
  const idx = users.findIndex(u => u.id === session.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });

  const ext = path.extname(req.file.filename).toLowerCase().slice(1) || 'jpg';
  users[idx].photoExt = ext;
  saveUsers(cid, users);

  res.json({ success: true, photoUrl: `/api/auth/profile/photo/${session.userId}?t=${Date.now()}` });
});

/* ── PUT /api/auth/profile ───────────────────── */
router.put('/profile', (req, res) => {
  const session = sessionOf(req);
  if (!session || !session.companyId) return res.status(401).json({ error: 'Unauthorized' });
  const cid = session.companyId;

  const users = ensureUsers(cid);
  const idx = users.findIndex(u => u.id === session.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });

  const { firstName, middleName, lastName, email, phone, designation, department, dashboardPrefs } = req.body || {};
  if (firstName  !== undefined) users[idx].firstName  = firstName;
  if (middleName !== undefined) users[idx].middleName = middleName;
  if (lastName   !== undefined) users[idx].lastName   = lastName;
  if (firstName && lastName)
    users[idx].name = [firstName, middleName, lastName].filter(Boolean).join(' ');
  if (email          !== undefined) users[idx].email       = email;
  if (phone          !== undefined) users[idx].phone       = phone;
  if (designation    !== undefined) users[idx].designation = designation;
  if (department     !== undefined) users[idx].department  = department;
  if (dashboardPrefs !== undefined) users[idx].dashboardPrefs = dashboardPrefs;
  users[idx].updatedAt = new Date().toISOString();
  saveUsers(cid, users);

  const { password: _, ...safe } = users[idx];
  res.json({ success: true, user: safe });
});

/* ── PUT /api/auth/profile/password ──────────── */
router.put('/profile/password', (req, res) => {
  const session = sessionOf(req);
  if (!session || !session.companyId) return res.status(401).json({ error: 'Unauthorized' });
  const cid = session.companyId;

  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword)
    return res.status(400).json({ error: 'Both current and new password required' });
  if (newPassword.length < 6)
    return res.status(400).json({ error: 'New password must be at least 6 characters' });

  const users = ensureUsers(cid);
  const idx = users.findIndex(u => u.id === session.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });

  if (users[idx].password !== hashPwd(currentPassword))
    return res.status(401).json({ error: 'Current password is incorrect' });

  users[idx].password = hashPwd(newPassword);
  saveUsers(cid, users);
  res.json({ success: true });
});

module.exports = { router, SESSIONS };
