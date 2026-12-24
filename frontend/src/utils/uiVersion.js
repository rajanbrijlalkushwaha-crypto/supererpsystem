/* The look the app uses after sign-in: always 'beta' (new side nav + top bar) — the classic look is no longer opened. */
import { useEffect, useState } from 'react';
import { openHome } from '../erpRouter';

const KEY = 'ui-version';
const EVT = 'uiversion:change';

export const getUiVersion = () => 'beta';

export const setUiVersion = () => {
  try { localStorage.setItem(KEY, 'beta'); } catch { /* storage blocked */ }
  window.dispatchEvent(new CustomEvent(EVT));
};

export function useUiVersion() {
  const [v, setV] = useState(getUiVersion);
  useEffect(() => {
    const h = () => setV(getUiVersion());
    window.addEventListener(EVT, h);
    window.addEventListener('storage', h);
    return () => { window.removeEventListener(EVT, h); window.removeEventListener('storage', h); };
  }, []);
  return v;
}

/* (the look switch is gone) — opens the dashboard */
export const toggleUiVersion = () => { setUiVersion('beta'); openHome(); };
