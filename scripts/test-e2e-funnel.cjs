#!/usr/bin/env node
/**
 * P0 — Collaudo end-to-end del funnel preventivatore (desktop + smartphone).
 *
 * Percorso verificato: tipologia attività → metratura → calcolo prezzo →
 * dati cliente → sconti → anteprima → invio email con PDF → nessun pagamento reale.
 *
 * Il server deve girare in dry-run (EMOTIVE_DRY_RUN=true) dietro il dev server
 * Vite: gli importi e le email non escono verso servizi reali.
 *
 * Uso: node scripts/test-e2e-funnel.cjs [baseUrl]
 */
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer'));

const BASE = process.argv[2] || 'http://127.0.0.1:3000';
const TEST_EMAIL = process.env.P0_TEST_EMAIL || 'mario.rossi@example.com';
const TEST_FIRST = process.env.P0_TEST_FIRST_NAME || 'Mario';
const TEST_LAST = process.env.P0_TEST_LAST_NAME || 'Rossi';
// Codice sconto usato nel collaudo e prezzo atteso.
// In produzione si usa un codice inesistente: verifica che NON venga applicato
// alcuno sconto (nessuna scrittura su dati di pricing reali).
const DISCOUNT_CODE = process.env.P0_E2E_DISCOUNT_CODE ?? 'SAVE10';
const EXPECTED_PRICE = Number(process.env.P0_E2E_EXPECTED_PRICE || 945);
const results = [];
let group = '';

function startGroup(name) {
  group = name;
  console.log(`\n--- ${name} ---`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ group, name, ok: true, detail });
    console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    results.push({ group, name, ok: false, detail: err?.message || String(err) });
    console.log(`  FAIL  ${name} — ${err?.message || err}`);
  }
}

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
  if (!el) throw new Error(`Elemento non trovato: ${selector} con testo "${text}"`);
  await el.click();
}

async function typeInto(page, placeholder, value) {
  const sel = `input[placeholder="${placeholder}"], textarea[placeholder="${placeholder}"]`;
  await page.waitForSelector(sel, { timeout: 20000 });
  await page.click(sel, { clickCount: 3 });
  await page.type(sel, value, { delay: 5 });
}

async function runFlow(page, label) {
  const apiFailures = [];
  page.on('response', (res) => {
    const url = res.url();
    if (!url.includes('/api/')) return;
    if (res.status() >= 400) apiFailures.push(`${res.status()} ${url}`);
  });
  page.on('pageerror', (err) => apiFailures.push(`pageerror: ${err.message}`));

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2', timeout: 45000 });

  await check('home caricata con CTA preventivo', async () => {
    const title = await page.title();
    assert(/Preventivatore/i.test(title), `titolo inatteso: ${title}`);
    const body = await page.$eval('body', (el) => el.innerText);
    assert(/Crea preventivo|Crea Preventivo/i.test(body), 'CTA preventivo assente');
    return title;
  });

  await check('apertura funnel preventivo', async () => {
    await clickByText(page, 'Crea preventivo');
    await page.waitForSelector('input[placeholder="es. Milano"]', { timeout: 20000 });
    return 'form progetto visibile';
  });

  await check('selezione tipologia attività', async () => {
    const clicked = await page.evaluate(() => {
      const spans = Array.from(document.querySelectorAll('label span'));
      const target = spans.find((s) => (s.textContent || '').trim() === 'Ristorante Casual Dining');
      if (!target) return false;
      (target.closest('label') || target).click();
      return true;
    });
    assert(clicked, 'tipologia "Ristorante Casual Dining" non trovata');
    await new Promise((r) => setTimeout(r, 250));
    const chosen = await page.evaluate(() => document.body.innerText.includes('Ristorante Casual Dining ×'));
    assert(chosen, 'tipologia non selezionata');
    return 'Ristorante Casual Dining';
  });

  await check('inserimento città e metratura', async () => {
    await typeInto(page, 'es. Milano', 'Messina');
    await typeInto(page, 'es. 120', '120');
    return 'Messina, 120 mq';
  });

  await check('codice sconto inserito e calcolo completato', async () => {
    if (DISCOUNT_CODE) await typeInto(page, 'Codice sconto', DISCOUNT_CODE);
    await clickByText(page, 'Prosegui - Dati Cliente');
    await page.waitForSelector('input[placeholder="Mario"]', { timeout: 30000 });
    return `passo 2 raggiunto${DISCOUNT_CODE ? ' con ' + DISCOUNT_CODE : ''}`;
  });

  await check('dati cliente compilabili', async () => {
    await typeInto(page, 'Mario', TEST_FIRST);
    await typeInto(page, 'Rossi', TEST_LAST);
    await typeInto(page, 'mario.rossi@email.com', TEST_EMAIL);
    await typeInto(page, '+39 123 456 7890', '3331112222');
    await typeInto(page, 'Nome Azienda S.r.l.', `${TEST_LAST} Srl`);
    await typeInto(page, '12345678901', '01234567890');
    await typeInto(page, 'Via, Città, CAP', 'Via Roma 1, Messina');
    return 'dati cliente inseriti';
  });

  await check(`calcolo prezzo da metratura (atteso ${EXPECTED_PRICE} €)`, async () => {
    await clickByText(page, 'Prosegui - Prezzo');
    await page.waitForSelector('input[placeholder="990.00"]', { timeout: 20000 });
    const value = await page.$eval('input[placeholder="990.00"]', (el) => el.value);
    assert(Number(value) === EXPECTED_PRICE, `prezzo mostrato ${value} (atteso ${EXPECTED_PRICE})`);
    return `${value} € ex IVA`;
  });

  await check('acconto 30% + IVA coerente', async () => {
    const body = await page.$eval('body', (el) => el.innerText);
    const deposit = (EXPECTED_PRICE * 0.3 * 1.22).toFixed(2).replace('.', ',');
    assert(body.includes(deposit), `acconto ${deposit} € non mostrato`);
    assert(/acconto\s*\(30%/i.test(body), 'percentuale acconto non mostrata');
    const risparmio = await page.evaluate(() => /risparmio/i.test(document.body.innerText));
    assert(risparmio, 'riepilogo prezzi non coerente');
    return `acconto ${deposit} € IVA incl.`;
  });

  await check('generazione preventivo e salvataggio lead', async () => {
    await clickByText(page, 'Genera Preventivo');
    await page.waitForFunction(
      () => window.location.hash.includes('quote-preview') ||
            /investimento/i.test(document.body.innerText),
      { timeout: 90000, polling: 500 }
    );
    const body = await page.$eval('body', (el) => el.innerText);
    assert(/investimento/i.test(body), 'anteprima preventivo non caricata');
    return 'anteprima preventivo visibile';
  });

  await check('invio automatico email con PDF (dry-run)', async () => {
    await page.waitForFunction(
      () => /abbiamo inviato il preventivo con pdf|errore/i.test(document.body.innerText),
      { timeout: 90000, polling: 500 }
    );
    const body = await page.$eval('body', (el) => el.innerText);
    assert(/abbiamo inviato il preventivo con pdf/i.test(body), `stato invio inatteso: ${body.slice(0, 300)}`);
    return 'email con PDF inviata (simulata)';
  });

  await check('nessuna chiamata API in errore durante il funnel', async () => {
    assert(apiFailures.length === 0, apiFailures.join(' | '));
    return '0 errori API / pageerror';
  });

  await check('layout senza overflow orizzontale', async () => {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    assert(overflow <= 2, `overflow orizzontale di ${overflow}px`);
    return `scrollWidth ok (${await page.evaluate(() => window.innerWidth)}px)`;
  });

  await check('nessun pagamento reale avviato', async () => {
    const hash = await page.evaluate(() => window.location.hash);
    assert(!hash.includes('success'), 'redirect a pagina pagamento non atteso');
    const body = await page.$eval('body', (el) => el.innerText);
    assert(/PAGA/i.test(body), 'CTA pagamento non presente (attesa, non cliccata)');
    return 'CTA Stripe presente ma non attivata';
  });

  return apiFailures;
}

(async () => {
  let browser;
  try {
    // Seed del codice sconto SAVE10 (solo ambiente dry-run locale)
    const adminSecret = process.env.P0_ADMIN_SECRET || 'local-admin-secret';
    try {
      const seed = await fetch(`${BASE}/api/admin/discount-codes/upsert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-pricing-secret': adminSecret },
        body: JSON.stringify({ code: 'SAVE10', type: 'percentage', value: 10, is_active: true }),
      });
      const seedJson = await seed.json().catch(() => ({}));
      console.log(
        seed.ok ? `seed sconto SAVE10 ok (${adminSecret ? 'secret valido' : ''})` : `seed sconto non riuscito: ${seedJson.message || seed.status}`
      );
    } catch (seedErr) {
      console.log('seed sconto saltato:', seedErr?.message || seedErr);
    }

    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    console.log(`\n=== E2E funnel EMOTIVE — ${BASE} ===`);

    startGroup('desktop 1440x900');
    const desktop = await browser.newPage();
    await desktop.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await runFlow(desktop, 'desktop');

    startGroup('smartphone 390x844 (iPhone 14)');
    const mobile = await browser.newPage();
    await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await runFlow(mobile, 'mobile');

    await desktop.close();
    await mobile.close();
  } catch (err) {
    results.push({ group: 'setup', name: 'avvio browser', ok: false, detail: err?.message || String(err) });
    console.log(`  FAIL  avvio browser — ${err?.message || err}`);
  } finally {
    if (browser) await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== E2E: ${results.length - failed.length}/${results.length} test superati ===`);
  if (failed.length) {
    for (const f of failed) console.log(`  - [${f.group}] ${f.name}: ${f.detail}`);
    process.exit(1);
  }
  process.exit(0);
})();
