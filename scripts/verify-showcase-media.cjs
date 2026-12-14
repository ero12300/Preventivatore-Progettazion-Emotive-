#!/usr/bin/env node
/**
 * V2 — Verifica visiva di TUTTE le immagini e i video della vetrina Airtable live.
 * Renderizza ogni URL in un browser, attende il caricamento effettivo e
 * salva un contact sheet come evidenza.
 *
 * Uso: node scripts/verify-showcase-media.cjs [baseUrl] [outDir]
 */
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer'));

const BASE = process.argv[2] || 'https://preventivatore.emotivedesign.it';
const OUT = process.argv[3] || path.join(ROOT, '.tmp-esbuild', 'showcase-media');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });

  const res = await fetch(BASE + '/api/projects/showcase');
  const payload = await res.json();
  if (!res.ok || !payload.ok) throw new Error(`showcase non disponibile: ${res.status} ${JSON.stringify(payload)}`);

  const images = [];
  const videos = [];
  for (const p of payload.projects) {
    for (const a of p.images || []) {
      const url = a.fullUrl || a.url;
      if (!url) continue;
      if (a.isVideo) videos.push({ url, project: p.name, filename: a.filename });
      else images.push({ url, project: p.name, filename: a.filename });
    }
    if (p.videoUrl && !videos.some((v) => v.url === p.videoUrl)) {
      videos.push({ url: p.videoUrl, project: p.name, filename: 'video-field' });
    }
  }
  console.log(`Vetrina: ${payload.count} progetti, ${images.length} immagini, ${videos.length} video`);

  const cells = [
    ...images.map((m, i) => `<figure class="cell"><img src="${m.url}" alt="${String(m.project).replace(/"/g, '')}"/>
      <figcaption>${String(i + 1).padStart(2, '0')} · img · ${String(m.filename || '').slice(0, 28)}</figcaption></figure>`),
    ...videos.map((m, i) => `<figure class="cell"><video src="${m.url}" muted playsinline preload="metadata"></video>
      <figcaption>${String(i + 1).padStart(2, '0')} · video · ${String(m.filename || '').slice(0, 28)}</figcaption></figure>`),
  ].join('\n');

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  body{background:#111;color:#eee;font:12px sans-serif;margin:0;padding:12px}
  .grid{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}
  .cell{margin:0;background:#1a1a1a;border:1px solid #333}
  img,video{width:100%;height:120px;object-fit:cover;display:block;background:#222}
  figcaption{padding:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  </style></head><body><div class="grid">${cells}</div></body></html>`;
  const htmlFile = path.join(OUT, 'gallery.html');
  fs.writeFileSync(htmlFile, html);

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1200, deviceScaleFactor: 1 });
  await page.goto('file:///' + htmlFile.replace(/\\/g, '/'), { waitUntil: 'domcontentloaded', timeout: 60000 });

  // Attende tutti i media con timeout complessivo
  const result = await page.evaluate(async () => {
    const deadline = Date.now() + 60000;
    const check = () => {
      const imgs = Array.from(document.images);
      const vids = Array.from(document.querySelectorAll('video'));
      const imgOk = imgs.filter((i) => i.complete && i.naturalWidth > 0).length;
      const vidOk = vids.filter((v) => v.readyState >= 1 || v.videoWidth > 0).length;
      return { imgOk, vidOk, imgTotal: imgs.length, vidTotal: vids.length, done: imgOk === imgs.length && vidOk === vids.length };
    };
    let s = check();
    while (!s.done && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500));
      s = check();
    }
    return {
      ...s,
      brokenImages: Array.from(document.images).filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.src),
      brokenVideos: Array.from(document.querySelectorAll('video')).filter((v) => !(v.readyState >= 1 || v.videoWidth > 0)).map((v) => v.src),
    };
  });

  await page.screenshot({ path: path.join(OUT, 'contact-sheet.png'), fullPage: true });
  await browser.close();

  console.log('RENDER:', JSON.stringify({
    imageOk: `${result.imgOk}/${result.imgTotal}`,
    videoOk: `${result.vidOk}/${result.vidTotal}`,
    brokenImages: result.brokenImages,
    brokenVideos: result.brokenVideos,
    evidence: path.join(OUT, 'contact-sheet.png'),
  }, null, 2));

  const ok = result.imgOk === result.imgTotal && result.vidOk === result.vidTotal && result.imgTotal === 59 && result.vidTotal === 3;
  process.exit(ok ? 0 : 1);
})();
