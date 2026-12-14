#!/usr/bin/env node
/**
 * P0 — Suite di collaudo API del Preventivatore EMOTIVE.
 *
 * Avvia il server in modalità dry-run su una porta isolata e verifica l'intero
 * percorso: fasce prezzo, calcolo, sconti, lead, relazione concept, PDF/email,
 * Stripe (test/dry-run), endpoint admin protetti e fallback JSON.
 *
 * Nessuna chiamata reale verso Stripe/Gmail/Airtable/Firebase: tutto simulato.
 *
 * Uso:
 *   node scripts/test-p0-api-suite.cjs
 *   node scripts/test-p0-api-suite.cjs --base-url http://localhost:4242   (server già attivo)
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.P0_TEST_PORT || 4455);
const ADMIN_SECRET = 'p0-test-admin-secret';
const argBaseUrl = (() => {
  const i = process.argv.indexOf('--base-url');
  return i >= 0 ? process.argv[i + 1] : '';
})();
const BASE = argBaseUrl || `http://127.0.0.1:${PORT}`;

const results = [];
let currentGroup = 'generale';

function group(name) {
  currentGroup = name;
}

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ group: currentGroup, name, ok: true, detail: detail ?? '' });
    console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    results.push({ group: currentGroup, name, ok: false, detail: err?.message || String(err) });
    console.log(`  FAIL  ${name} — ${err?.message || err}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function call(method, url, { body, headers } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, contentType: res.headers.get('content-type') || '', text, json };
}

function expectJson(res, label) {
  assert(
    res.contentType.includes('application/json'),
    `${label}: atteso JSON, ricevuto "${res.contentType}" (body: ${res.text.slice(0, 120)})`
  );
  assert(res.json !== null, `${label}: body JSON non valido o vuoto`);
  return res.json;
}

const leadPayload = {
  firstName: 'Mario',
  lastName: 'Rossi',
  clientName: 'Mario Rossi',
  email: 'mario.rossi@example.com',
  phone: '+39 333 111 2222',
  businessType: 'Ristorante',
  location: 'Messina',
  squareMeters: 120,
  companyName: 'Rossi Srl',
  vatNumber: '01234567890',
  address: 'Via Roma 1',
  projectDescription:
    'Ristrutturazione completa della sala ristorante con nuova area bar, illuminazione su misura e 80 coperti.',
  discountCode: 'SAVE10',
  referralCode: '',
  totalPrice: 945,
  depositPercentage: 30,
};

const quotePayload = {
  to: 'mario.rossi@example.com',
  firstName: 'Mario',
  lastName: 'Rossi',
  clientName: 'Mario Rossi',
  companyName: 'Rossi Srl',
  vatNumber: '01234567890',
  address: 'Via Roma 1',
  phone: '+39 333 111 2222',
  businessType: 'Ristorante',
  location: 'Messina',
  squareMeters: 120,
  projectDescription:
    'Ristrutturazione completa della sala ristorante con nuova area bar, illuminazione su misura e 80 coperti.',
  discountCode: 'SAVE10',
  totalPrice: 945,
  depositPercentage: 30,
  depositTotal: 345.87,
  remainingTotal: 807.03,
};

async function waitForHealth(timeoutMs = 45000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await call('GET', '/api/health');
      if (res.status === 200 && res.json?.ok) return true;
    } catch {
      /* server non ancora pronto */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Server non raggiungibile su /api/health');
}

async function runSuite() {
  // ---------------------------------------------------------------- health
  group('health e routing JSON');
  await check('GET /api/health risponde JSON', async () => {
    const res = await call('GET', '/api/health');
    const json = expectJson(res, 'health');
    assert(res.status === 200, `status ${res.status}`);
    assert(json.ok === true, 'ok non true');
    return 'ok:true';
  });

  await check('rotta API inesistente risponde JSON 404 (non HTML)', async () => {
    const res = await call('GET', '/api/endpoint-che-non-esiste');
    const json = expectJson(res, '404 API');
    assert(res.status === 404, `status ${res.status}`);
    assert(json.ok === false, 'ok non false');
    return json.error;
  });

  // ---------------------------------------------------------------- pricing
  group('fasce e calcolo prezzo');
  await check('GET /api/pricing/rules restituisce le fasce', async () => {
    const res = await call('GET', '/api/pricing/rules');
    const json = expectJson(res, 'pricing rules');
    assert(res.status === 200, `status ${res.status}`);
    assert(Array.isArray(json.rules) && json.rules.length > 0, 'rules vuoto');
    return `${json.rules.length} fasce`;
  });

  const expected = [
    [45, 749],
    [120, 1050],
    [180, 1250],
    [320, 1850],
  ];
  for (const [mq, price] of expected) {
    await check(`calcolo ${mq} mq = ${price} € + IVA`, async () => {
      const res = await call('POST', '/api/pricing/calculate', { body: { squareMeters: mq } });
      const json = expectJson(res, 'calculate');
      assert(res.status === 200 && json.ok, `status ${res.status}`);
      assert(Number(json.finalPriceExVat) === price, `prezzo ${json.finalPriceExVat} != ${price}`);
      assert(Number(json.vatAmount) === Number((price * 0.22).toFixed(2)), 'IVA 22% errata');
      return `${json.finalPriceExVat} € ex IVA, ${json.finalPriceIncVat} € IVA incl.`;
    });
  }

  await check('calcolo con metratura non valida risponde 400 JSON', async () => {
    const res = await call('POST', '/api/pricing/calculate', { body: { squareMeters: 0 } });
    const json = expectJson(res, 'calculate 0mq');
    assert(res.status === 400, `status ${res.status}`);
    assert(json.ok === false && json.message, 'messaggio assente');
    return json.message;
  });

  // ---------------------------------------------------------------- sconti
  group('sconti');
  await check('admin può creare codice sconto SAVE10 (10%)', async () => {
    const res = await call('POST', '/api/admin/discount-codes/upsert', {
      headers: { 'x-admin-pricing-secret': ADMIN_SECRET },
      body: { code: 'SAVE10', type: 'percentage', value: 10, is_active: true },
    });
    const json = expectJson(res, 'discount upsert');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    return `sconto ${json.discount?.code} = ${json.discount?.value}%`;
  });

  await check('codice sconto non autorizzato viene rifiutato (401 JSON)', async () => {
    const res = await call('POST', '/api/admin/discount-codes/upsert', {
      body: { code: 'HACK', type: 'percentage', value: 90 },
    });
    const json = expectJson(res, 'discount non auth');
    assert(res.status === 401, `status ${res.status}`);
    assert(json.ok === false, 'ok non false');
    return json.message;
  });

  await check('calcolo con SAVE10 applica -10%', async () => {
    const res = await call('POST', '/api/pricing/calculate', {
      body: { squareMeters: 120, discountCode: 'SAVE10' },
    });
    const json = expectJson(res, 'calculate sconto');
    assert(res.status === 200 && json.ok, `status ${res.status}`);
    assert(Number(json.finalPriceExVat) === 945, `prezzo scontato ${json.finalPriceExVat} != 945`);
    assert(json.appliedDiscountCode === 'SAVE10', 'codice sconto non riportato');
    return `${json.finalPriceExVat} € ex IVA (sconto ${json.totalDiscountExVat} €)`;
  });

  await check('codice sconto inesistente non altera il prezzo', async () => {
    const res = await call('POST', '/api/pricing/calculate', {
      body: { squareMeters: 120, discountCode: 'NON-ESISTE' },
    });
    const json = expectJson(res, 'calculate sconto ignoto');
    assert(Number(json.finalPriceExVat) === 1050, `prezzo ${json.finalPriceExVat}`);
    return 'prezzo pieno mantenuto';
  });

  // ---------------------------------------------------------------- lead + CRM
  group('dati cliente e CRM');
  await check('POST /api/leads/save salva il lead', async () => {
    const res = await call('POST', '/api/leads/save', { body: leadPayload });
    const json = expectJson(res, 'leads save');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    assert(json.leadNumber, 'leadNumber assente');
    assert(json.crmBridge?.ok === true, 'bridge CRM non ok');
    return `lead ${json.leadNumber}, cliente CRM ${json.crmBridge?.clientId}`;
  });

  await check('lead con email non valida risponde 400 JSON', async () => {
    const res = await call('POST', '/api/leads/save', {
      body: { ...leadPayload, email: 'non-una-email' },
    });
    const json = expectJson(res, 'leads invalid');
    assert(res.status === 400, `status ${res.status}`);
    return json.message;
  });

  await check('upsert Airtable usa gli ID reali (niente "Nome cliente")', async () => {
    const res = await call('GET', '/api/debug/dry-run-state');
    const json = expectJson(res, 'dry state');
    const rec = (json.airtable || []).find(
      (r) => String(r?.fields?.fldawOi1MllFxB2jE || '').toLowerCase() === 'mario.rossi@example.com'
    );
    assert(rec, 'record Airtable dry-run non trovato');
    const keys = Object.keys(rec.fields);
    assert(keys.includes('fld8bFitEnTbQO6OY'), 'campo Name (ID) assente');
    assert(keys.includes('fldawOi1MllFxB2jE'), 'campo Email (ID) assente');
    assert(keys.includes('fldwaTk94NkH4zaZg'), 'campo Richiesta (ID) assente');
    assert(!keys.some((k) => /nome cliente/i.test(k)), `mapping obsoleto presente: ${keys.join(',')}`);
    return keys.join(', ');
  });

  await check('lead duplicato non crea un secondo record Airtable', async () => {
    const before = await call('GET', '/api/debug/dry-run-state');
    const beforeCount = (before.json?.airtable || []).length;
    await call('POST', '/api/leads/save', { body: leadPayload });
    const after = await call('GET', '/api/debug/dry-run-state');
    const afterCount = (after.json?.airtable || []).length;
    assert(afterCount === beforeCount, `record Airtable ${beforeCount} -> ${afterCount}`);
    return `${afterCount} record (nessuna duplicazione)`;
  });

  // ---------------------------------------------------------------- email + PDF
  group('relazione concept, PDF ed email');
  await check('POST /api/gmail/send-quote invia email con PDF allegato', async () => {
    const res = await call('POST', '/api/gmail/send-quote', { body: quotePayload });
    const json = expectJson(res, 'gmail send-quote');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    assert(json.attachmentIncluded === true, 'PDF non allegato');
    assert(json.deliveryStatus === 'sent', `deliveryStatus ${json.deliveryStatus}`);
    assert(json.conceptVariant, 'variante concept mancante');
    return `preventivo ${json.quoteNumber}, concept ${json.conceptVariant}, PDF allegato`;
  });

  await check('email contiene relazione concept e PDF simulato', async () => {
    const res = await call('GET', '/api/debug/dry-run-state');
    const json = expectJson(res, 'dry state');
    const emails = json.emails || [];
    assert(emails.length > 0, 'nessuna email registrata');
    const last = [...emails].reverse().find((e) => e.kind === 'html');
    assert(last, 'nessuna email HTML registrata');
    assert(typeof last.html === 'string' && last.html.length > 2000, 'HTML preventivo troppo corto');
    assert(/Preventivo/i.test(last.html), 'HTML senza intestazione preventivo');
    assert(Array.isArray(last.attachments) && last.attachments.length === 1, 'allegato PDF assente');
    return `HTML ${last.html.length} caratteri, ${last.attachments.length} allegato`;
  });

  // ---------------------------------------------------------------- stripe
  group('Stripe (test mode)');
  await check('POST /api/stripe/create-checkout-session crea la sessione', async () => {
    const res = await call('POST', '/api/stripe/create-checkout-session', {
      body: {
        firstName: 'Mario',
        lastName: 'Rossi',
        clientName: 'Mario Rossi',
        email: 'mario.rossi@example.com',
        businessType: 'Ristorante',
        location: 'Messina',
        totalPrice: 945,
        depositPercentage: 30,
        depositTotal: 345.87,
      },
    });
    const json = expectJson(res, 'stripe checkout');
    assert(res.status === 200 && json.url, `status ${res.status} ${json.message || ''}`);
    return json.url;
  });

  await check('GET /api/stripe/session-status risponde JSON', async () => {
    const res = await call('GET', '/api/stripe/session-status?session_id=cs_test_p0_suite');
    const json = expectJson(res, 'session status');
    assert(res.status === 200, `status ${res.status}`);
    assert(json.payment_status === 'paid', `payment_status ${json.payment_status}`);
    return json.payment_status;
  });

  await check('session-status senza id risponde 400 JSON', async () => {
    const res = await call('GET', '/api/stripe/session-status');
    const json = expectJson(res, 'session status invalid');
    assert(res.status === 400, `status ${res.status}`);
    return json.message;
  });

  // ---------------------------------------------------------------- admin
  group('endpoint admin protetti');
  await check('GET /api/admin/pricing/rules senza secret risponde 401 JSON', async () => {
    const res = await call('GET', '/api/admin/pricing/rules');
    const json = expectJson(res, 'admin rules non auth');
    assert(res.status === 401, `status ${res.status}`);
    return json.message;
  });

  await check('GET /api/admin/pricing/rules con secret restituisce JSON', async () => {
    const res = await call('GET', '/api/admin/pricing/rules', {
      headers: { 'x-admin-pricing-secret': ADMIN_SECRET },
    });
    const json = expectJson(res, 'admin rules');
    assert(res.status === 200 && json.ok, `status ${res.status}`);
    assert(Array.isArray(json.rules), 'rules non array');
    return `${json.rules.length} fasce`;
  });

  // ---------------------------------------------------------------- referral / partner
  group('referral, partner e commissioni');
  await check('admin crea partner di test (dry-run)', async () => {
    const res = await call('POST', '/api/admin/partners/upsert', {
      headers: { 'x-admin-pricing-secret': ADMIN_SECRET },
      body: { code: 'TESTP0', display_name: 'Partner Test P0', email: 'partner.test@example.com', commission_percent: 5, is_active: true },
    });
    const json = expectJson(res, 'partner upsert');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    return `partner ${json.partner?.code}`;
  });

  await check('admin crea regola referral di test (dry-run)', async () => {
    const res = await call('POST', '/api/admin/referral-rules/upsert', {
      headers: { 'x-admin-pricing-secret': ADMIN_SECRET },
      body: { referral_code: 'TESTP0', reward_type: 'customer_discount', reward_value: 5, is_active: true },
    });
    const json = expectJson(res, 'referral upsert');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    return `referral ${json.referral?.referral_code} (${json.referral?.reward_value}%)`;
  });

  await check('calcolo con referral applica lo sconto', async () => {
    const res = await call('POST', '/api/pricing/calculate', {
      body: { squareMeters: 120, referralCode: 'TESTP0' },
    });
    const json = expectJson(res, 'calculate referral');
    assert(res.status === 200 && json.ok, `status ${res.status}`);
    assert(json.appliedReferralCode === 'TESTP0', `referral riportato: ${json.appliedReferralCode}`);
    assert(Number(json.finalPriceExVat) === 997.5, `prezzo ${json.finalPriceExVat} (atteso 997,5)`);
    return `${json.finalPriceExVat} € ex IVA (1050 - 5%)`;
  });

  for (const url of ['/api/admin/partners', '/api/admin/partner-referrals', '/api/admin/partner-commissions']) {
    await check(`GET ${url} restituisce JSON protetto`, async () => {
      const noAuth = await call('GET', url);
      const noAuthJson = expectJson(noAuth, url + ' non auth');
      assert(noAuth.status === 401, `status senza secret ${noAuth.status}`);
      const res = await call('GET', url, { headers: { 'x-admin-pricing-secret': ADMIN_SECRET } });
      const json = expectJson(res, url);
      assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
      return `${Object.keys(json).filter((k) => Array.isArray(json[k])).join(',') || 'json'}`;
    });
  }

  await check('GET /api/partner/dashboard senza token → 401 JSON', async () => {
    const res = await call('GET', '/api/partner/dashboard');
    const json = expectJson(res, 'partner dashboard');
    assert(res.status === 401, `status ${res.status}`);
    return json.message;
  });

  // ---------------------------------------------------------------- pdf runtime
  group('motore PDF nel runtime');
  await check('GET /api/debug/pdf-selftest senza secret risponde 401', async () => {
    const res = await call('GET', '/api/debug/pdf-selftest');
    const json = expectJson(res, 'pdf selftest non auth');
    assert(res.status === 401, `status ${res.status}`);
    return json.message;
  });

  await check('GET /api/debug/pdf-selftest genera un PDF valido', async () => {
    const res = await call('GET', '/api/debug/pdf-selftest', {
      headers: { 'x-admin-pricing-secret': ADMIN_SECRET },
    });
    const json = expectJson(res, 'pdf selftest');
    assert(res.status === 200 && json.ok, `status ${res.status} ${json.message || ''}`);
    assert(json.header === '%PDF-', `header ${json.header}`);
    assert(json.bytes > 20000, `peso ${json.bytes}`);
    return `${Math.round(json.bytes / 1024)} KB, ${json.ms} ms, node ${json.runtime}`;
  });

  await check('GET /api/debug/firebase-selftest senza secret risponde 401', async () => {
    const res = await call('GET', '/api/debug/firebase-selftest');
    const json = expectJson(res, 'firebase selftest non auth');
    assert(res.status === 401, `status ${res.status}`);
    return json.message;
  });

  await check('GET /api/debug/firebase-selftest risponde JSON', async () => {
    const res = await call('GET', '/api/debug/firebase-selftest', {
      headers: { 'x-admin-pricing-secret': ADMIN_SECRET },
    });
    const json = expectJson(res, 'firebase selftest');
    assert([200, 400].includes(res.status), `status ${res.status}`);
    return `status ${res.status}${json.dry_run ? ' (dry-run)' : ''}`;
  });

  // ---------------------------------------------------------------- showcase
  group('vetrina progetti');
  await check('GET /api/projects/showcase risponde JSON', async () => {
    const res = await call('GET', '/api/projects/showcase');
    const json = expectJson(res, 'showcase');
    assert([200, 503].includes(res.status), `status ${res.status}`);
    assert(Array.isArray(json.projects) || json.ok === false, 'payload inatteso');
    assert(Array.isArray(json.projects) && json.projects.length > 0, 'vetrina vuota in dry-run');
    return `${json.projects?.length ?? 0} progetti (status ${res.status})`;
  });
}

(async () => {
  let child = null;
  try {
    if (!argBaseUrl) {
      child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.cjs')], {
        cwd: ROOT,
        env: {
          ...process.env,
          EMOTIVE_DRY_RUN: 'true',
          START_SERVER: 'true',
          STRIPE_SERVER_PORT: String(PORT),
          ADMIN_PRICING_SECRET: ADMIN_SECRET,
          APP_BASE_URL: BASE,
          AI_PROVIDER_MODE: 'fallback_only',
          LEAD_NOTIFICATION_EMAIL: 'p0-suite@example.com',
          GMAIL_FROM: 'p0-suite@example.com',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', () => {});
      child.stderr.on('data', (d) => process.stderr.write(String(d)));
    }

    console.log(`\n=== P0 API suite — ${BASE} ===`);
    await waitForHealth();
    await runSuite();
  } catch (err) {
    results.push({ group: 'setup', name: 'avvio server', ok: false, detail: err?.message || String(err) });
    console.log(`  FAIL  avvio server — ${err?.message || err}`);
  } finally {
    if (child) child.kill();
  }

  const failed = results.filter((r) => !r.ok);
  const passed = results.length - failed.length;
  console.log(`\n=== RISULTATO: ${passed}/${results.length} test superati ===`);
  if (failed.length) {
    for (const f of failed) console.log(`  - [${f.group}] ${f.name}: ${f.detail}`);
    process.exit(1);
  }
  process.exit(0);
})();
