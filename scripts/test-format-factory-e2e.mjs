// E2E (Puppeteer + Chrome) for EMOTIVE Format Factory + showcase + mobile header.
// Requires a fresh local build in dist/ (see package.json "build:local-e2e").
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const puppeteer = require(join(ROOT, "node_modules", "puppeteer"));
const API_PORT = 4271;
const WEB_PORT = 4272;
const BASE = `http://127.0.0.1:${WEB_PORT}`;
const SECRET = "e2e-format-factory-secret";
const runtimeDir = await mkdtemp(join(tmpdir(), "ff-e2e-"));
const evidenceDir = join(ROOT, "docs", "format-factory", "evidence");
await mkdir(evidenceDir, { recursive: true });

function spawnNode(args, env, label) {
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", () => {});
  child.stderr.on("data", (d) => { const s = d.toString(); if (/error/i.test(s) && !/dotenv|tip|dry run|Airtable configurato/.test(s)) process.stderr.write(`[${label}] ${s.slice(0, 300)}\n`); });
  return child;
}
async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error("Server non pronto: " + url);
}
const api = spawnNode([join(ROOT, "server", "index.cjs")], {
  STRIPE_SERVER_PORT: String(API_PORT), EMOTIVE_DRY_RUN: "true", ADMIN_PRICING_SECRET: SECRET, FORMAT_FACTORY_RUNTIME_DIR: runtimeDir,
  FIREBASE_PROJECT_ID: "demo-emotive-firebase", FIREBASE_CLIENT_EMAIL: "", FIREBASE_PRIVATE_KEY: "",
}, "api");
const web = spawnNode([join(ROOT, "scripts", "format-factory", "preview-server.mjs"), join(ROOT, "dist"), String(API_PORT), String(WEB_PORT)], {}, "web");

const chromeCandidates = [process.env.CHROME_PATH, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].filter(Boolean);
const executablePath = chromeCandidates.find(p => existsSync(p));
let browser;
const airtableRequests = [];
const pageErrors = [];

async function clickText(page, text, opts = {}) {
  const handle = await page.evaluateHandle((selector, txt, exact) => {
    const nodes = Array.from(document.querySelectorAll(selector));
    return nodes.find((n) => {
      const t = (n.textContent || '').replace(/\s+/g, ' ').trim();
      return exact ? t === txt : t.includes(txt);
    }) || null;
  }, opts.selector || 'button', text, Boolean(opts.exact));
  const el = handle.asElement();
  if (!el) throw new Error(`Elemento non trovato: "${text}" (${opts.selector || 'button'})`);
  await el.click();
}
async function waitText(page, text, timeout = 15000) {
  try {
    await page.waitForFunction((t) => document.body.innerText.toLowerCase().includes(t), { timeout }, String(text).toLowerCase());
  } catch (error) {
    const preview = await page.evaluate(() => document.body.innerText.slice(0, 300).replace(/\s+/g, " ")).catch(() => "");
    throw new Error(`Timeout attesa testo "${text}" · pagina: ${preview}`);
  }
}

try {
  await waitFor(`http://127.0.0.1:${API_PORT}/api/health`);
  await waitFor(`${BASE}/`);
  browser = await puppeteer.launch({ headless: true, executablePath, args: ["--no-sandbox", "--disable-setuid-sandbox"] });

  // ---------------------------------------------------------------- 1. Desktop showcase + quote link
  const desktop = await browser.newPage();
  await desktop.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await desktop.setRequestInterception(false);
  const requests = [];
  desktop.on("request", (r) => { requests.push(r.url()); if (/airtable\.com/i.test(r.url())) airtableRequests.push(r.url()); });
  desktop.on("pageerror", (e) => pageErrors.push(String(e.message || e)));
  await desktop.goto(`${BASE}/`, { waitUntil: "networkidle2", timeout: 45000 });
  await waitText(desktop, "Vetrina progetti");
  await waitText(desktop, "Progetto Demo 1", 20000);
  const showcaseCalls = () => requests.filter(u => u.includes("/api/projects/showcase")).length;
  assert.equal(showcaseCalls(), 1, "una sola chiamata vetrina al primo caricamento");
  // Category tabs
  await waitText(desktop, "Format originali personalizzabili");
  await waitText(desktop, "Concept in sviluppo");
  await waitText(desktop, "Realizzazioni eseguite");
  assert.equal(await desktop.evaluate(() => Array.from(document.querySelectorAll('[role="tab"]')).length), 4);
  // Open detail from hero card -> no extra showcase request
  await desktop.click('article[role="button"]');
  await desktop.waitForSelector('[role="dialog"]', { timeout: 10000 });
  assert.equal(showcaseCalls(), 1, "l'apertura del dettaglio non rifà la richiesta vetrina");
  // Richiedi preventivo from modal -> create-quote with selected format
  await clickText(desktop, "Richiedi preventivo", { selector: '[role="dialog"] button' });
  await desktop.waitForFunction(() => location.hash.startsWith('#create-quote?format='), { timeout: 10000 });
  await waitText(desktop, "Stai richiedendo un preventivo per il format");
  await waitText(desktop, "Crea Preventivo");
  console.log("PASS E2E vetrina desktop: 1 chiamata API, 3 categorie + Tutti, dettaglio senza refetch, Richiedi preventivo → create-quote con format");
  await desktop.screenshot({ path: join(evidenceDir, "desktop-create-quote-format.png") });

  // Home screenshot with showcase
  await desktop.goto(`${BASE}/`, { waitUntil: "networkidle2", timeout: 45000 });
  await desktop.evaluate(() => document.querySelector('#vetrina-progetti')?.scrollIntoView());
  await new Promise(r => setTimeout(r, 700));
  await desktop.screenshot({ path: join(evidenceDir, "desktop-showcase.png") });

  // ---------------------------------------------------------------- 2. Admin Format Factory panel
  const admin = await browser.newPage();
  await admin.setViewport({ width: 1440, height: 950, deviceScaleFactor: 1 });
  admin.on("request", (r) => { if (/airtable\.com/i.test(r.url())) airtableRequests.push(r.url()); });
  admin.on("pageerror", (e) => pageErrors.push(String(e.message || e)));
  await admin.goto(`${BASE}/#format-factory`, { waitUntil: "networkidle2", timeout: 45000 });
  await waitText(admin, "Format Factory — accesso admin");
  await admin.type('input[aria-label="Chiave Admin"]', SECRET);
  await clickText(admin, "Accedi al pannello");
  await waitText(admin, "Pannello Format Factory", 15000);
  await waitText(admin, "AMBRA", 15000);
  assert.ok((await admin.content()).includes("Pubblicazione bloccata"), "gate pubblicazione visibile");
  await admin.screenshot({ path: join(evidenceDir, "desktop-admin-format.png") });

  // BOM 24
  await clickText(admin, "Distinta base", { selector: 'nav[aria-label="Sezioni Format Factory"] button', exact: true });
  await waitText(admin, "Distinta base AMBRA (24 voci)");
  assert.equal(await admin.evaluate(() => document.querySelectorAll('section table tbody tr').length), 24);
  // Suppliers 17
  await clickText(admin, "Fornitori", { selector: 'nav[aria-label="Sezioni Format Factory"] button', exact: true });
  await waitText(admin, "Fornitori e campioni (17)");
  assert.equal(await admin.evaluate(() => document.querySelectorAll('section table tbody tr').length), 17);
  // Assets + rights
  await clickText(admin, "Galleria & Diritti", { selector: 'nav[aria-label="Sezioni Format Factory"] button' });
  await waitText(admin, "Regola diritti");
  await waitText(admin, "Asset registrati (0)");
  // Estimator admin
  await clickText(admin, "Stima parametrica", { selector: 'nav[aria-label="Sezioni Format Factory"] button' });
  await clickText(admin, "Calcola stima preliminare");
  await admin.waitForSelector('[data-testid="estimate-result"]', { timeout: 15000 });
  const estimateText = await admin.$eval('[data-testid="estimate-result"]', el => el.innerText);
  assert.match(estimateText, /STIMA PRELIMINARE/);
  assert.match(estimateText, /non è un preventivo definitivo/i);
  assert.match(estimateText, /da quotare/);
  await admin.screenshot({ path: join(evidenceDir, "desktop-admin-estimate.png") });
  // CAD
  await clickText(admin, "CAD / DXF", { selector: 'nav[aria-label="Sezioni Format Factory"] button' });
  await waitText(admin, "Libreria CAD / DXF parametrica");
  assert.equal(await admin.evaluate(() => Array.from(document.querySelectorAll('button')).filter(b => b.textContent.includes('Scarica DXF')).length), 7);
  // Workflow on AMBRA (prepared dossier, no image analysis)
  await clickText(admin, "Workflow", { selector: 'nav[aria-label="Sezioni Format Factory"] button' });
  await clickText(admin, "Esegui workflow su AMBRA (dossier esistente)");
  await waitText(admin, "Workflow eseguito: completed", 20000);
  await waitText(admin, "analisi immagini: no");
  await admin.screenshot({ path: join(evidenceDir, "desktop-admin-workflow.png") });
  console.log("PASS E2E pannello admin: accesso con chiave, AMBRA caricata, 24 BOM, 17 fornitori, diritti, stima preliminare, 7 DXF, workflow 13 fasi senza finta analisi immagini");

  // ---------------------------------------------------------------- 3. Mobile header (320/360/390/412)
  for (const width of [320, 360, 390, 412]) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: 820, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page.on("request", (r) => { if (/airtable\.com/i.test(r.url())) airtableRequests.push(r.url()); });
    page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));
    await page.goto(`${BASE}/`, { waitUntil: "networkidle2", timeout: 45000 });
    await waitText(page, "Progetto Demo 1", 20000);
    await new Promise(r => setTimeout(r, 400));
    const metrics = await page.evaluate(() => {
      const doc = document.documentElement;
      const header = document.querySelector('header');
      const brand = document.querySelector('button[aria-label="EMOTIVE — Homepage"]');
      const cta = Array.from(document.querySelectorAll('header button')).find(b => /Crea Preventivo/i.test(b.textContent || ''));
      const spans = brand ? Array.from(brand.querySelectorAll('span')).filter(s => (s.textContent || '').trim().length === 1 && /^[A-Z]$/.test((s.textContent || '').trim())) : [];
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
      return {
        innerWidth: window.innerWidth, scrollWidth: doc.scrollWidth, bodyScrollWidth: document.body.scrollWidth,
        header: rect(header), brand: rect(brand), cta: rect(cta),
        logoLetters: spans.map(rect), logoText: spans.map(s => s.textContent.trim()).join(""),
      };
    });
    assert.ok(metrics.scrollWidth <= metrics.innerWidth + 1, `overflow orizzontale a ${width}px: ${metrics.scrollWidth} > ${metrics.innerWidth}`);
    assert.ok(metrics.brand && metrics.brand.x >= 0 && metrics.brand.right <= width + 0.5, `brand fuori viewport a ${width}px`);
    assert.ok(metrics.header.h <= 130, `header troppo alto a ${width}px: ${metrics.header.h}`);
    assert.ok(metrics.cta && metrics.cta.right <= width + 0.5, `CTA Crea Preventivo fuori viewport a ${width}px`);
    assert.ok(metrics.logoLetters.length >= 5, "lettere logo presenti");
    assert.ok(metrics.logoLetters.every(r => r.right <= width && r.x >= 0), "lettere logo dentro viewport");
    // Logo compatto: lettere impilate in verticale, colonna stretta, nessuna deformazione verticale.
    const xs = metrics.logoLetters.map(r => r.x + r.w / 2);
    const spread = Math.max(...xs) - Math.min(...xs);
    assert.ok(spread <= 4, `logo non allineato in colonna a ${width}px (spread ${spread})`);
    assert.ok(metrics.brand.h <= 90, `logo verticale troppo alto a ${width}px: ${metrics.brand.h}`);
    await page.screenshot({ path: join(evidenceDir, `mobile-${width}.png`) });
    await page.close();
    console.log(`PASS E2E mobile ${width}px: nessun overflow, header ${Math.round(metrics.header.h)}px, logo compatto (${metrics.logoLetters.length} lettere, spread ${spread.toFixed(1)}px), CTA visibile`);
  }

  assert.equal(airtableRequests.length, 0, "nessuna richiesta diretta ad Airtable dalle pagine");
  assert.equal(pageErrors.length, 0, "errori pagina: " + pageErrors.slice(0, 3).join(" | "));
  console.log("PASS E2E: zero richieste Airtable, zero errori runtime; evidenze in docs/format-factory/evidence");
} catch (error) {
  console.error("E2E FAILED:", error?.message || error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  api.kill(); web.kill();
  await rm(runtimeDir, { recursive: true, force: true });
}
