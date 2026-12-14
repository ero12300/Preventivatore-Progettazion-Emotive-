#!/usr/bin/env node
/**
 * Cattura screenshot del funnel su un ambiente (evidenza collaudo desktop + smartphone).
 * Uso: node scripts/capture-screens.cjs <baseUrl> <outDir>
 */
const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer'));

const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const OUT = process.argv[3] || path.join(ROOT, '.tmp-esbuild', 'screens');

async function clickByText(page, text, selector = 'button') {
  const handle = await page.evaluateHandle(
    (sel, txt) => {
      const nodes = Array.from(document.querySelectorAll(sel));
      return nodes.find((n) => (n.textContent || '').replace(/\s+/g, ' ').trim().includes(txt)) || null;
    },
    selector,
    text
  );
  const el = handle.asElement();
  if (!el) throw new Error(`non trovato: ${text}`);
  await el.click();
}

async function typeInto(page, placeholder, value) {
  const sel = `input[placeholder="${placeholder}"], textarea[placeholder="${placeholder}"]`;
  await page.waitForSelector(sel, { timeout: 25000 });
  await page.click(sel, { clickCount: 3 });
  await page.type(sel, value, { delay: 5 });
}

async function shoot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  console.log('  screenshot:', file);
}

async function flow(page, label) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 45000 });
  await new Promise((r) => setTimeout(r, 1500));
  await shoot(page, `${label}-1-home`);

  await clickByText(page, 'Crea preventivo');
  await page.waitForSelector('input[placeholder="es. Milano"]', { timeout: 25000 });
  await page.evaluate(() => {
    const spans = Array.from(document.querySelectorAll('label span'));
    const target = spans.find((s) => (s.textContent || '').trim() === 'Ristorante Casual Dining');
    if (target) (target.closest('label') || target).click();
  });
  await typeInto(page, 'es. Milano', 'Messina');
  await typeInto(page, 'es. 120', '120');
  await new Promise((r) => setTimeout(r, 300));
  await shoot(page, `${label}-2-progetto`);

  await clickByText(page, 'Prosegui - Dati Cliente');
  await page.waitForSelector('input[placeholder="Mario"]', { timeout: 30000 });
  await typeInto(page, 'Mario', 'Mario');
  await typeInto(page, 'Rossi', 'Rossi');
  await typeInto(page, 'mario.rossi@email.com', 'mario.rossi@example.com');
  await typeInto(page, '+39 123 456 7890', '3331112222');
  await shoot(page, `${label}-3-cliente`);

  await clickByText(page, 'Prosegui - Prezzo');
  await page.waitForSelector('input[placeholder="990.00"]', { timeout: 25000 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await new Promise((r) => setTimeout(r, 400));
  await shoot(page, `${label}-4-prezzo`);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  try {
    const desktop = await browser.newPage();
    await desktop.setViewport({ width: 1440, height: 900 });
    console.log('desktop:');
    await flow(desktop, 'desktop');

    const mobile = await browser.newPage();
    await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    console.log('mobile:');
    await flow(mobile, 'mobile');
  } finally {
    await browser.close();
  }
})();
