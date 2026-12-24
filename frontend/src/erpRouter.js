import React, { useEffect } from 'react';
import { BrowserRouter, MemoryRouter, useLocation } from 'react-router-dom';
import { isAppMode } from './appBridge';

/* The browser's history keeps only the site that was opened (epsilonerp.online), not every page / tab clicked inside
 * the ERP: pages change inside the app without changing the address. The page open in this browser tab is kept in
 * the tab's own storage, so Refresh opens the same page again. A link opened in a new tab (/beta/po?id=…) still opens
 * that page. The Android app keeps the normal router (its back button walks its pages). */
const KEY = 'erp_route';
const here = () => window.location.pathname + window.location.search + window.location.hash;

export const currentPath = () => window.__erpPath || here();

/* open the site afresh on the dashboard (company switch, look switch, crash screen) */
export const openHome = () => { try { sessionStorage.setItem(KEY, '/dashboard'); } catch { /* storage blocked */ } window.location.assign('/'); };

/* pages that open by their own address; any other old (classic) address opens the dashboard — only the new look is used */
const OWN = ['/beta', '/dashboard', '/login', '/forgot-password', '/reset-password', '/set-password', '/vendor-register', '/vendor-forgot-password', '/vendor-reset-password', '/vendor-portal', '/approval', '/admin'];
const usable = p => { const path = String(p || '').split(/[?#]/)[0]; return OWN.some(x => path === x || path.startsWith(x + '/')); };

function startEntry() {
  const url = here();
  let saved = '';
  try { saved = sessionStorage.getItem(KEY) || ''; } catch { /* storage blocked */ }
  let kind = 'navigate';
  try { kind = (performance.getEntriesByType('navigation')[0] || {}).type || 'navigate'; } catch { /* old browser */ }
  // Refresh / browser back into the site → the page that was open; the bare site address → the last page of this tab
  if (saved && usable(saved) && (kind === 'reload' || kind === 'back_forward' || url === '/')) return saved;
  return url === '/' || !usable(url) ? '/dashboard' : url;
}

function Remember() {
  const { pathname, search, hash } = useLocation();
  useEffect(() => {
    const p = pathname + search + hash;
    window.__erpPath = p;
    try { sessionStorage.setItem(KEY, p); } catch { /* storage blocked */ }
  }, [pathname, search, hash]);
  return null;
}

export default function ErpRouter({ children }) {
  if (isAppMode()) return <BrowserRouter>{children}</BrowserRouter>;
  return <MemoryRouter initialEntries={[startEntry()]}><Remember />{children}</MemoryRouter>;
}
