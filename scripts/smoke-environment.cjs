#!/usr/bin/env node
/**
 * Smoke test del Preventivatore EMOTIVE su un ambiente reale (preview o produzione).
 *
 * Modalità:
 *   node scripts/smoke-environment.cjs --base-url https://... [--full]
 *
 * Senza --full esegue solo controlli non distruttivi (health, JSON, fasce, calcolo,
 * vetrina, self-test PDF/Firebase con secret).
 *
 * Con --full esegue anche il percorso completo con dati di collaudo:
 *   lead + email con PDF verso l'indirizzo INTERNO indicato in P0_TEST_EMAIL
 *   (default: amm.emotivegroup@gmail.com, casella interna autorizzata).
 *   Stripe: crea solo la sessione di checkout, non completa alcun pagamento.
 */
const results = [];

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const BASE = (arg('base-url') || process.env.P0_BASE_URL || '').replace(/\/$/, '');
const FULL = process.argv.includes('--full');
const SKIP_STRIPE = process.argv.includes('--skip-stripe');
const SECRET = process.env.P0_ADMIN_SECRET || '';
const TEST_EMAIL = process.env.P0_TEST_EMAIL || 'amm.emotivegroup@gmail.com';

if (!BASE) {
  console.error('Uso: node scripts/smoke-environment.cjs --base-url https://... [--full]');
  process.exit(2);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    results.push({ name, ok: false, detail: err?.message || String(err) });
    console.log(`  FAIL  ${name} — ${err?.message || err}`);
  }
}

async function call(method, url, { body, headers } = {}) {
  const started = Date.now();
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, contentType: res.headers.get('content-type') || '', text, json, ms: Date.now() - started };
}

function expectJson(res, label) {
  assert(
    res.contentType.includes('application/json'),
    `${label}: atteso JSON, ricevuto "${res.contentType}" — body: ${res.text.slice(0, 120)}`
  );
  assert(res.json !== null, `${label}: body vuoto o non JSON`);
  return res.json;
}

(async () => {
  console.log(`\n=== Smoke EMOTIVE — ${BASE} — ${FULL ? 'FULL (con dati di test)' : 'READ-ONLY'} ===`);

  await check('home raggiungibile (HTML)', async () => {
    const res = await call('GET', '/');
    assert(res.status === 200, `status ${res.status}`);
    assert(/Preventivatore/i.test(res.text), 'titolo pagina non atteso');
    return `${res.ms} ms`;
  });

  await check('GET /api/health → JSON ok', async () => {
    const res = await call('GET', '/api/health');
    const json = expectJson(res, 'health');
    assert(res.status === 200 && json.ok, `status ${res.status}`);
    return `${res.ms} ms`;
  });

  await check('GET /api/pricing/rules → JSON (non HTML)', async () => {
    const res = await call('GET', '/api/pricing/rules');
    const json = expectJson(res, 'pricing rules');
    assert(res.status === 200 && json.ok, `status ${res.status}`);
    assert(Array.isArray(json.rules) && json.rules.length >= 3, `fasce: ${json.rules?.length}`);
    return `${json.rules.length} fasce, fallback=${json.fallback}`;
  });

  await check('POST /api/pricing/calculate 120 mq', async () => {
    const res = await call('POST', '/api/pricing/calculate', { body: { squareMeters: 120 } });
    const json = expectJson(res, 'calculate');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    assert(Number(json.finalPriceExVat) > 0, 'prezzo non calcolato');
    return `${json.finalPriceExVat} € ex IVA (${json.pricingRuleName || 'fascia'})`;
  });

  await check('POST /api/pricing/calculate metratura non valida → 400 JSON', async () => {
    const res = await call('POST', '/api/pricing/calculate', { body: { squareMeters: 0 } });
    const json = expectJson(res, 'calculate invalid');
    assert(res.status === 400 && json.ok === false, `status ${res.status}`);
    return json.message;
  });

  await check('GET /api/projects/showcase → JSON con progetti', async () => {
    const res = await call('GET', '/api/projects/showcase');
    const json = expectJson(res, 'showcase');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    assert(Array.isArray(json.projects), 'projects non array');
    assert(json.projects.length > 0, 'vetrina vuota');
    return `${json.projects.length} progetti (${json.source?.provider || 'n/d'})`;
  });

  await check('rotta /api inesistente → 404 JSON', async () => {
    const res = await call('GET', '/api/rotta-inesistente-p0');
    const json = expectJson(res, 'not found');
    assert(res.status === 404 && json.ok === false, `status ${res.status}`);
    return json.error;
  });

  await check('endpoint admin protetto → 401 JSON', async () => {
    const res = await call('GET', '/api/admin/pricing/rules');
    const json = expectJson(res, 'admin non auth');
    assert(res.status === 401, `status ${res.status}`);
    return json.message;
  });

  if (SECRET) {
    await check('self-test PDF nel runtime (Chromium)', async () => {
      const res = await call('GET', '/api/debug/pdf-selftest', { headers: { 'x-admin-pricing-secret': SECRET } });
      const json = expectJson(res, 'pdf selftest');
      assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
      assert(json.header === '%PDF-', `header ${json.header}`);
      return `${Math.round(json.bytes / 1024)} KB, ${json.ms} ms, node ${json.runtime}`;
    });

    await check('self-test Firebase (write/read/delete su p0_selftest)', async () => {
      const res = await call('GET', '/api/debug/firebase-selftest', { headers: { 'x-admin-pricing-secret': SECRET } });
      const json = expectJson(res, 'firebase selftest');
      assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
      assert(json.readBack === 1 && json.leftAfterDelete === 0, JSON.stringify(json));
      return `write+read+delete ok su ${json.collection}`;
    });

    await check('regole pricing dal database reale (admin)', async () => {
      const res = await call('GET', '/api/admin/pricing/rules', { headers: { 'x-admin-pricing-secret': SECRET } });
      const json = expectJson(res, 'admin rules');
      assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
      assert(Array.isArray(json.rules), 'rules non array');
      return `${json.rules.length} fasce`;
    });
  } else {
    console.log('  SKIP  self-test con secret (imposta P0_ADMIN_SECRET per abilitarli)');
  }

  if (FULL) {
    const stamp = Date.now();
    const lead = {
      firstName: 'TEST P0',
      lastName: 'NON CONTATTARE',
      clientName: 'TEST P0 NON CONTATTARE',
      email: TEST_EMAIL,
      phone: '+39 000 000 0000',
      businessType: 'Ristorante',
      location: 'Messina',
      squareMeters: 120,
      companyName: 'TEST P0 — collaudo automatico',
      vatNumber: '00000000000',
      address: 'Collaudo automatico, nessun contatto',
      projectDescription:
        'Record creato dal collaudo automatico P0 per verificare il salvataggio del lead e la generazione del preventivo. Nessun contatto al cliente.',
      totalPrice: 945,
      depositPercentage: 30,
    };

    await check('POST /api/leads/save (dato di test)', async () => {
      const res = await call('POST', '/api/leads/save', { body: lead });
      const json = expectJson(res, 'leads save');
      assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
      assert(json.leadNumber, 'leadNumber assente');
      return `lead ${json.leadNumber}`;
    });

    await check('POST /api/gmail/send-quote (email interna con PDF)', async () => {
      const res = await call('POST', '/api/gmail/send-quote', {
        body: {
          to: TEST_EMAIL,
          firstName: 'TEST P0',
          lastName: 'NON CONTATTARE',
          clientName: 'TEST P0 NON CONTATTARE',
          companyName: 'TEST P0 — collaudo automatico',
          vatNumber: '00000000000',
          address: 'Collaudo automatico',
          phone: '+39 000 000 0000',
          businessType: 'Ristorante',
          location: 'Messina',
          squareMeters: 120,
          projectDescription:
            'Record creato dal collaudo automatico P0 per verificare la generazione del preventivo PDF.',
          totalPrice: 945,
          depositPercentage: 30,
          depositTotal: 345.87,
          remainingTotal: 807.03,
        },
      });
      const json = expectJson(res, 'gmail send-quote');
      assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
      assert(json.deliveryStatus === 'sent', `deliveryStatus ${json.deliveryStatus}`);
      assert(json.attachmentIncluded === true, 'PDF non allegato');
      return `preventivo ${json.quoteNumber}, concept ${json.conceptVariant}, PDF allegato, inviato a ${TEST_EMAIL}`;
    });

    if (SKIP_STRIPE) {
      console.log('  SKIP  Stripe checkout (--skip-stripe: nessuna sessione creata)');
    } else {
      await check('POST /api/stripe/create-checkout-session (solo creazione)', async () => {
      const res = await call('POST', '/api/stripe/create-checkout-session', {
        body: {
          firstName: 'TEST P0',
          lastName: 'NON CONTATTARE',
          clientName: 'TEST P0 NON CONTATTARE',
          email: TEST_EMAIL,
          businessType: 'Ristorante',
          location: 'Messina',
          totalPrice: 945,
          depositPercentage: 30,
          depositTotal: 345.87,
        },
      });
      const json = expectJson(res, 'stripe checkout');
      assert(res.status === 200 && json.url, `status ${res.status} ${json.message || ''}`);
      const mode = /cs_live_|buy\.stripe\.com/.test(json.url) ? 'LIVE' : 'test';
      return `sessione creata (${mode}), nessun pagamento eseguito — ${String(json.url).slice(0, 48)}…`;
    });
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== SMOKE: ${results.length - failed.length}/${results.length} test superati ===`);
  if (failed.length) {
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
  process.exit(0);
})();
