/* The files uploaded with an order / PO (client PO, drawings, specs…) added after its page in the print pack.
 * Putting big PDFs / scans into one PDF is slow (and holds up the server), and a pack is made again after every
 * signature — so the files are put together once and kept in <docs>/.print-cache/pack.pdf; the next print
 * reuses it until a file is added, removed or changed.
 * (The key file is .key, not .json: .json files under the company folder are read as records.) */
const fs = require('fs');
const path = require('path');

/* files: [{ fp, label, title }] — fp: the file on disk (already checked); title: the heading on an image page */
async function appendFiles(out, files, cacheDir) {
  const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
  const key = JSON.stringify(files.map(f => { const st = fs.statSync(f.fp); return [path.basename(f.fp), st.size, Math.round(st.mtimeMs), f.title || '']; }));
  const pdfF = path.join(cacheDir, 'pack.pdf'), keyF = path.join(cacheDir, 'pack.key');
  let bytes = null, notPrinted = null;
  try {
    const k = JSON.parse(fs.readFileSync(keyF, 'utf8'));
    if (k.key === key) { notPrinted = k.notPrinted || []; bytes = k.pages ? fs.readFileSync(pdfF) : null; }
  } catch { /* no cache yet */ }

  if (!notPrinted) {
    notPrinted = [];
    const att = await PDFDocument.create();
    const font = await att.embedFont(StandardFonts.HelveticaBold);
    for (const f of files) {
      const ext = path.extname(f.fp).toLowerCase();
      try {
        const buf = fs.readFileSync(f.fp);
        if (ext === '.pdf') {
          const src = await PDFDocument.load(buf, { ignoreEncryption: true });
          (await att.copyPages(src, src.getPageIndices())).forEach(p => att.addPage(p));
        } else if (['.png', '.jpg', '.jpeg'].includes(ext)) {
          const img = ext === '.png' ? await att.embedPng(buf) : await att.embedJpg(buf);
          const W = 595.28, H = 841.89, M = 28, top = 24;   // A4 in points
          const pg = att.addPage([W, H]);
          pg.drawText(String(f.title || '').replace(/[^\x20-\x7E]/g, ' ').slice(0, 110), { x: M, y: H - M - 10, size: 9, font, color: rgb(0, 0, 0) });
          const k = Math.min((W - 2 * M) / img.width, (H - 2 * M - top) / img.height, 1.6);
          const w = img.width * k, h = img.height * k;
          pg.drawImage(img, { x: (W - w) / 2, y: H - M - top - h, width: w, height: h });
        } else notPrinted.push(f.label);
      } catch { notPrinted.push(`${f.label} (could not be read)`); }
      await new Promise(r => setImmediate(r));   // let other requests through between files
    }
    const pages = att.getPageCount();
    bytes = pages ? Buffer.from(await att.save()) : null;
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      if (bytes) fs.writeFileSync(pdfF, bytes);
      fs.writeFileSync(keyF, JSON.stringify({ key, pages, notPrinted, at: new Date().toISOString() }));
    } catch { /* printed anyway, just not kept */ }
  }

  if (bytes && bytes.length) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
  }
  return notPrinted;
}

module.exports = { appendFiles };
