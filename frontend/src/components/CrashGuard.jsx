import React from 'react';

/* A page that throws while drawing used to leave the whole window blank (even after a refresh).
   This catches it: the error goes to the server log (Database/client-errors.log) and the person gets
   a message with Reload / Dashboard instead of a white screen. */
export function reportClientError(err, componentStack) {
  try {
    let token = null;
    try { token = sessionStorage.getItem('erp_token'); } catch { /* storage blocked */ }
    fetch('/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        url: window.location.pathname + window.location.search,
        message: (err && (err.message || String(err))) || 'Unknown error',
        stack: (err && err.stack) || '',
        componentStack: componentStack || '',
      }),
      keepalive: true,
    }).catch(() => {});
  } catch { /* logging only */ }
}

const box = { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#F5F8F9',
  fontFamily: 'Inter, "Segoe UI", Arial, sans-serif', color: '#101828', boxSizing: 'border-box' };
const card = { width: '100%', maxWidth: 520, padding: '24px 26px', background: '#fff', border: '1px solid #CFDFE2', borderRadius: 12,
  boxShadow: '0 10px 30px rgba(3,68,79,.10)' };
const btn = { height: 38, padding: '0 18px', borderRadius: 6, border: '1px solid #03444f', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' };

export default class CrashGuard extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, path: null };
  }

  static getDerivedStateFromError(error) {
    return { error, path: window.location.pathname + window.location.search };
  }

  componentDidCatch(error, info) {
    reportClientError(error, info && info.componentStack);
  }

  componentDidMount() {
    // the menu / back button opened another page: try drawing again
    this.onNav = () => { if (this.state.error && window.location.pathname + window.location.search !== this.state.path) this.setState({ error: null, path: null }); };
    window.addEventListener('popstate', this.onNav);
    this.navTimer = setInterval(this.onNav, 700);
  }

  componentWillUnmount() {
    window.removeEventListener('popstate', this.onNav);
    clearInterval(this.navTimer);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const home = (() => { try { return localStorage.getItem('ui-version') === 'beta' ? '/beta' : '/'; } catch { return '/'; } })();
    return (
      <div style={box} role="alert">
        <div style={card}>
          <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>This page could not be shown</div>
          <div style={{ fontSize: 14, color: '#475467', lineHeight: 1.5, marginBottom: 14 }}>
            Something went wrong while drawing this page. The error has been noted for the support team.
            Press <b>Reload</b> to try again, or go to the <b>Dashboard</b>.
          </div>
          <div style={{ fontSize: 12, color: '#98A2B3', background: '#F7FAFA', border: '1px solid #E4ECEE', borderRadius: 6, padding: '8px 10px',
            marginBottom: 16, wordBreak: 'break-word', fontFamily: 'Consolas, monospace' }}>
            {String(error.message || error).slice(0, 300)}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btn, background: '#03444f', color: '#fff' }} onClick={() => window.location.reload()}>Reload</button>
            <button type="button" style={{ ...btn, background: '#fff', color: '#03444f' }} onClick={() => { window.location.href = home; }}>Dashboard</button>
          </div>
        </div>
      </div>
    );
  }
}
