import React from 'react';
import ReactDOM from 'react-dom/client';
// the screen typeface (Inter) — shipped with the ERP, works without internet
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import App from './App';
import { preloadPrintFont } from './utils/printFont';
import { initUiScale } from './utils/uiScale';
import { initAppBridge } from './appBridge';
import { installPrintBusy } from './printBusy';
import CrashGuard, { reportClientError } from './components/CrashGuard';

// errors outside drawing (a click handler, a failed promise): noted in the server log too — a few per page load
let reported = 0;
const note = (err) => { if (reported >= 5 || /ResizeObserver loop/i.test(String((err && err.message) || err))) return; reported += 1; reportClientError(err); };
window.addEventListener('error', e => note(e.error || e.message));
window.addEventListener('unhandledrejection', e => { const r = e.reason; if (r && r.isAxiosError) return; note(r); });

// Print clicked → a progress window until the print preview opens.
installPrintBusy();

// Inside the Android app: keep its login, hide the desktop menus (does nothing on the desktop).
initAppBridge();

// Size the whole app to the screen (smaller on laptops) before the first paint.
initUiScale();

// Cache the print font up front so print windows can embed it synchronously.
preloadPrintFont();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <CrashGuard>
      <App />
    </CrashGuard>
  </React.StrictMode>
);
