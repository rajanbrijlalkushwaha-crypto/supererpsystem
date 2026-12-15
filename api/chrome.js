/* One headless Chrome for the whole server — PDFs (print pack, print merge, e-way, mail, office, PO mail)
 * open a tab in it instead of starting a new Chrome each time (starting Chrome took most of the
 * 10–25 s of a print pack and loaded the server for everyone).
 *
 *   const b = await require('./chrome').lease();   // looks like a browser: b.newPage(), b.close()
 *   const page = await b.newPage(); …; await b.close();   // close() shuts only the tabs this lease opened
 *
 * Chrome starts on first use, starts again if it crashed, and is closed after 30 minutes with no work. */
const IDLE_MS = 30 * 60 * 1000;
let browserP = null;
let busy = 0;
let idleT = null;

async function browser() {
  if (browserP) {
    const b = await browserP.catch(() => null);
    if (b && b.isConnected()) return b;
    browserP = null;
  }
  const puppeteer = require('puppeteer');
  browserP = puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] })
    .then(b => { b.on('disconnected', () => { browserP = null; }); return b; });
  browserP.catch(() => { browserP = null; });
  return browserP;
}

function idleCheck() {
  clearTimeout(idleT);
  if (busy > 0) return;
  idleT = setTimeout(async () => {
    if (busy > 0 || !browserP) return;
    const p = browserP; browserP = null;
    try { (await p).close(); } catch { /* already gone */ }
  }, IDLE_MS);
  idleT.unref?.();
}

async function lease() {
  busy += 1; clearTimeout(idleT);
  let b;
  try { b = await browser(); } catch (e) { busy -= 1; idleCheck(); throw e; }
  const pages = [];
  let done = false;
  return {
    newPage: async () => { const p = await b.newPage(); pages.push(p); return p; },
    close: async () => {
      if (done) return; done = true;
      await Promise.all(pages.map(p => p.close().catch(() => {})));
      busy -= 1; idleCheck();
    },
  };
}

/* A print page laid out in the browser (print merge / print pack) is complete in itself — its logo and pictures are
   data URLs. Only the app's own files (the print font, /static/…) can still be linked, by the public address the
   browser used: reaching that from the server itself can hang, and Chrome then waits up to 30 s per page.
   So: /static/… is served straight from frontend/build, data:/blob: pass, anything else is dropped at once. */
const path = require('path');
const fsP = require('fs');
const BUILD = path.join(__dirname, '..', 'frontend', 'build');
const TYPES = { '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.css': 'text/css', '.js': 'application/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.gif': 'image/gif' };
async function localOnly(page) {
  await page.setRequestInterception(true);
  page.on('request', r => {
    const u = r.url();
    if (/^(data|blob|about):/i.test(u)) { r.continue().catch(() => {}); return; }
    let p = '';
    try { p = decodeURIComponent(new URL(u).pathname); } catch { /* bad URL */ }
    if (p.startsWith('/static/') && !p.includes('..')) {
      const f = path.join(BUILD, p);
      fsP.readFile(f, (err, body) => {
        if (err) { r.abort().catch(() => {}); return; }
        r.respond({ status: 200, contentType: TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', body }).catch(() => {});
      });
      return;
    }
    r.abort().catch(() => {});
  });
  page.setDefaultTimeout(20000);
  return page;
}

/* run fn(page) on a fresh tab, always closing it */
async function withPage(fn) {
  const b = await lease();
  try { return await fn(await b.newPage()); } finally { await b.close(); }
}

module.exports = { lease, withPage, localOnly };
