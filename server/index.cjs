const path = require('path');
const express = require('express');
const Stripe = require('stripe');
const dotenv = require('dotenv');
const Airtable = require('airtable');
const { cert, getApps, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { sendGmailText, sendGmailHtml } = require('./gmail.cjs');
const { generateQuoteHTML, generateQuotePDF } = require('./pdf-generator.cjs');

// Carica variabili da .env.local (ignorato da git) e fallback .env
dotenv.config({ path: path.join(__dirname, '..', '.env.local') });
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || '').trim();
let stripe = null;
if (typeof STRIPE_SECRET_KEY === 'string' && /^sk_(test|live)_/.test(STRIPE_SECRET_KEY)) {
  stripe = new Stripe(STRIPE_SECRET_KEY);
}
if (!stripe) {
  const got = typeof STRIPE_SECRET_KEY === 'string' && STRIPE_SECRET_KEY.length > 0 ? 'presente-ma-non-valida' : 'assente';
  console.warn(
    `Stripe non configurato: STRIPE_SECRET_KEY ${got}. Deve iniziare con sk_test_... o sk_live_.... Il server resta avviabile, ma il checkout non funzionerÃ .`
  );
}

const app = express();
app.use(express.json());

const port = Number(process.env.STRIPE_SERVER_PORT || 4242);
const PAYMENT_LINK_VALID_HOURS = 24;
/** Acconto cliente: fisso protocollo (allineato al preventivatore). */
const FIXED_CLIENT_DEPOSIT_PERCENT = 30;

// Configurazione Airtable
const AIRTABLE_TOKEN = (process.env.AIRTABLE_TOKEN || '').trim();
const AIRTABLE_BASE_ID = (process.env.AIRTABLE_BASE_ID || 'appUdRyFNW5MRb2Be').trim();
const AIRTABLE_CLIENTS_TABLE = (process.env.AIRTABLE_CLIENTS_TABLE || process.env.AIRTABLE_TABLE_NAME || 'Clienti').trim();
const AIRTABLE_TABLE_NAME = AIRTABLE_CLIENTS_TABLE;
const FIREBASE_PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
const FIREBASE_CLIENT_EMAIL = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
const FIREBASE_PRIVATE_KEY = (process.env.FIREBASE_PRIVATE_KEY || '').trim().replace(/\\n/g, '\n');
const FIREBASE_QUOTES_COLLECTION = (process.env.FIREBASE_QUOTES_COLLECTION || process.env.FIREBASE_QUOTES_COLLECTION || 'preventivi_progettazione_emotive').trim();
const MINIMAX_API_KEY = (process.env.MINIMAX_API_KEY || '').trim();
const MINIMAX_API_URL = (process.env.MINIMAX_API_URL || 'https://api.minimax.chat/v1/text/chatcompletion_v2').trim();
const MINIMAX_MODEL = (process.env.MINIMAX_MODEL || 'MiniMax-Text-01').trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim();
const HUGGINGFACE_API_TOKEN = (process.env.HUGGINGFACE_API_TOKEN || process.env.HF_API_TOKEN || '').trim();
const HUGGINGFACE_MODEL = (process.env.HUGGINGFACE_MODEL || 'meta-llama/Llama-3.1-8B-Instruct').trim();
const HUGGINGFACE_API_URL = (process.env.HUGGINGFACE_API_URL || 'https://router.huggingface.co/v1/chat/completions').trim();
const AI_PROVIDER_MODE = normalizeAiProviderMode(process.env.AI_PROVIDER_MODE || 'fallback_only');
const AI_REQUEST_TIMEOUT_MS = Math.max(Number(process.env.AI_REQUEST_TIMEOUT_MS || 8000), 1500);
const FIREBASE_REQUEST_TIMEOUT_MS = Math.max(Number(process.env.FIREBASE_REQUEST_TIMEOUT_MS || process.env.FIREBASE_REQUEST_TIMEOUT_MS || 5000), 2000);
const AIRTABLE_REQUEST_TIMEOUT_MS = Math.max(Number(process.env.AIRTABLE_REQUEST_TIMEOUT_MS || 8000), 2000);
const PRICING_RULES_TABLE = (process.env.PRICING_RULES_TABLE || 'pricing_rules_emotive').trim();
const DISCOUNT_CODES_TABLE = (process.env.DISCOUNT_CODES_TABLE || 'pricing_discount_codes').trim();
const REFERRAL_RULES_TABLE = (process.env.REFERRAL_RULES_TABLE || 'pricing_referral_rules').trim();
const PARTNERS_TABLE = (process.env.PARTNERS_TABLE || 'partners').trim();
const PARTNER_REFERRALS_TABLE = (process.env.PARTNER_REFERRALS_TABLE || 'partner_referrals').trim();
const PARTNER_COMMISSIONS_TABLE = (process.env.PARTNER_COMMISSIONS_TABLE || 'partner_commissions').trim();
const CRM_CLIENTS_TABLE = (process.env.CRM_CLIENTS_TABLE || 'clients').trim();
const CRM_PRACTICES_TABLE = (process.env.CRM_PRACTICES_TABLE || 'practices').trim();
const CRM_PROJECT_DESIGNERS_TABLE = (process.env.CRM_PROJECT_DESIGNERS_TABLE || 'project_designers').trim();
const CRM_DEFAULT_DESIGNER_EMAIL = String(process.env.CRM_DEFAULT_DESIGNER_EMAIL || 'boncordoarredi89@gmail.com')
  .trim()
  .toLowerCase();
const ADMIN_PRICING_SECRET = (process.env.ADMIN_PRICING_SECRET || '').trim();
const LEAD_NOTIFICATION_EMAIL = String(process.env.LEAD_NOTIFICATION_EMAIL || 'amm.emotivegroup@gmail.com')
  .trim()
  .replace(/\r?\n/g, '');
const RESEND_API_KEY = String(process.env.RESEND_API_KEY || '').trim();
const RESEND_FROM = String(process.env.RESEND_FROM || process.env.GMAIL_FROM || 'noreply@emotive.local').trim();
const DRY_RUN_MODE = process.env.EMOTIVE_DRY_RUN === 'true';
const PDF_GENERATION_TIMEOUT_MS = Math.max(Number(process.env.PDF_GENERATION_TIMEOUT_MS || 25000), 5000);
const EMAIL_OPERATION_TIMEOUT_MS = Math.max(Number(process.env.EMAIL_OPERATION_TIMEOUT_MS || 15000), 4000);
const STRIPE_OPERATION_TIMEOUT_MS = Math.max(Number(process.env.STRIPE_OPERATION_TIMEOUT_MS || 10000), 3000);
const SOFT_FAIL_QUOTE_DELIVERY = String(process.env.SOFT_FAIL_QUOTE_DELIVERY || 'true').trim().toLowerCase() !== 'false';

function normalizeAiProviderMode(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (['fallback_only', 'fallback', 'no_ai', 'static_only'].includes(normalized)) {
    return 'fallback_only';
  }
  if (normalized === 'huggingface_only') {
    return 'huggingface_only';
  }
  if (['auto', 'chain', 'balanced', 'multi'].includes(normalized)) {
    return 'auto';
  }
  return 'fallback_only';
}

async function fetchWithTimeout(url, options = {}, timeoutMs = AI_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`Timeout provider AI dopo ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildTimeoutError(label, timeoutMs) {
  const err = new Error(`${label} in timeout dopo ${timeoutMs}ms`);
  err.code = 'ETIMEDOUT';
  return err;
}

async function runWithTimeout(label, promiseFactory, timeoutMs) {
  let timeoutId = null;
  try {
    return await Promise.race([
      Promise.resolve().then(() => promiseFactory()),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(buildTimeoutError(label, timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

function cloneValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function createDryRunPricingRules() {
  return [
    { id: 'dry-rule-1', name: 'Listino Standard 2026', min_mq: 0, max_mq: 69, base_price_ex_vat: 749, priority: 10, is_active: true, valid_from: null, valid_to: null },
    { id: 'dry-rule-2', name: 'Listino Standard 2026', min_mq: 70, max_mq: 99, base_price_ex_vat: 849, priority: 20, is_active: true, valid_from: null, valid_to: null },
    { id: 'dry-rule-3', name: 'Listino Standard 2026', min_mq: 100, max_mq: 149, base_price_ex_vat: 1050, priority: 30, is_active: true, valid_from: null, valid_to: null },
    { id: 'dry-rule-4', name: 'Listino Standard 2026', min_mq: 150, max_mq: 199, base_price_ex_vat: 1250, priority: 40, is_active: true, valid_from: null, valid_to: null },
    { id: 'dry-rule-5', name: 'Listino Standard 2026', min_mq: 200, max_mq: 249, base_price_ex_vat: 1450, priority: 50, is_active: true, valid_from: null, valid_to: null },
    { id: 'dry-rule-6', name: 'Listino Standard 2026', min_mq: 250, max_mq: 299, base_price_ex_vat: 1650, priority: 60, is_active: true, valid_from: null, valid_to: null },
    { id: 'dry-rule-7', name: 'Listino Standard 2026', min_mq: 300, max_mq: 500, base_price_ex_vat: 1850, priority: 70, is_active: true, valid_from: null, valid_to: null },
  ];
}

function createDryRunState() {
  const now = new Date().toISOString();
  return {
    counters: {},
    airtable: [],
    emails: [],
    stripe: {
      paymentLinks: [],
      sessions: [],
    },
    tables: {
      [FIREBASE_QUOTES_COLLECTION]: [],
      [PRICING_RULES_TABLE]: createDryRunPricingRules(),
      [DISCOUNT_CODES_TABLE]: [],
      [REFERRAL_RULES_TABLE]: [],
      [PARTNERS_TABLE]: [],
      [PARTNER_REFERRALS_TABLE]: [],
      [PARTNER_COMMISSIONS_TABLE]: [],
      [CRM_CLIENTS_TABLE]: [],
      [CRM_PRACTICES_TABLE]: [],
      [CRM_PROJECT_DESIGNERS_TABLE]: [
        {
          id: 'designer-eros',
          full_name: 'Eros Boncordo',
          email: CRM_DEFAULT_DESIGNER_EMAIL || 'boncordoarredi89@gmail.com',
          is_active: true,
          created_at: now,
          updated_at: now,
        },
      ],
    },
  };
}

const dryRunState = DRY_RUN_MODE
  ? (global.__EMOTIVE_DRY_RUN_STATE = global.__EMOTIVE_DRY_RUN_STATE || createDryRunState())
  : null;

function resetDryRunState() {
  if (!DRY_RUN_MODE) return null;
  const next = createDryRunState();
  for (const key of Object.keys(dryRunState)) {
    delete dryRunState[key];
  }
  Object.assign(dryRunState, next);
  return dryRunState;
}

function nextDryRunId(prefix) {
  if (!DRY_RUN_MODE) return `${prefix}_${Date.now()}`;
  dryRunState.counters[prefix] = (dryRunState.counters[prefix] || 0) + 1;
  return `${prefix}_${String(dryRunState.counters[prefix]).padStart(4, '0')}`;
}

function getDryRunTable(table) {
  if (!dryRunState.tables[table]) {
    dryRunState.tables[table] = [];
  }
  return dryRunState.tables[table];
}

function decodeFilterValue(raw) {
  return decodeURIComponent(String(raw || '')).replace(/^"|"$/g, '');
}

function compareDryRunValue(actual, operator, rawExpected) {
  const expected = decodeFilterValue(rawExpected);
  if (operator === 'eq') {
    if (expected === 'true' || expected === 'false') {
      return Boolean(actual) === (expected === 'true');
    }
    if (actual == null) return expected === '';
    return String(actual).toLowerCase() === expected.toLowerCase();
  }
  if (operator === 'lte' || operator === 'gte') {
    const actualNumber = Number(actual);
    const expectedNumber = Number(expected);
    if (Number.isFinite(actualNumber) && Number.isFinite(expectedNumber)) {
      return operator === 'lte' ? actualNumber <= expectedNumber : actualNumber >= expectedNumber;
    }
    const actualDate = new Date(actual).getTime();
    const expectedDate = new Date(expected).getTime();
    if (!Number.isNaN(actualDate) && !Number.isNaN(expectedDate)) {
      return operator === 'lte' ? actualDate <= expectedDate : actualDate >= expectedDate;
    }
    return false;
  }
  if (operator === 'is') {
    if (expected === 'null') return actual == null;
    return String(actual) === expected;
  }
  return true;
}

function applyDryRunQuery(rows, queryString) {
  const params = String(queryString || '').split('&').filter(Boolean);
  let result = Array.isArray(rows) ? rows.map((row) => ({ ...row })) : [];
  let orderValue = '';
  let limitValue = null;

  for (const param of params) {
    const [rawKey, rawExpression = ''] = param.split('=');
    if (!rawKey || rawKey === 'select') continue;
    if (rawKey === 'order') {
      orderValue = rawExpression;
      continue;
    }
    if (rawKey === 'limit') {
      limitValue = Number(rawExpression);
      continue;
    }
    const operatorIndex = rawExpression.indexOf('.');
    if (operatorIndex === -1) continue;
    const operator = rawExpression.slice(0, operatorIndex);
    const rawExpected = rawExpression.slice(operatorIndex + 1);
    result = result.filter((row) => compareDryRunValue(row[rawKey], operator, rawExpected));
  }

  if (orderValue) {
    const clauses = orderValue.split(',').map((item) => item.trim()).filter(Boolean);
    result.sort((a, b) => {
      for (const clause of clauses) {
        const [field, direction = 'asc'] = clause.split('.');
        const av = a[field];
        const bv = b[field];
        if (av === bv) continue;
        if (av == null) return direction === 'desc' ? 1 : -1;
        if (bv == null) return direction === 'desc' ? -1 : 1;
        if (av > bv) return direction === 'desc' ? -1 : 1;
        if (av < bv) return direction === 'desc' ? 1 : -1;
      }
      return 0;
    });
  }

  if (Number.isFinite(limitValue) && limitValue >= 0) {
    result = result.slice(0, limitValue);
  }

  return result;
}

function dryRunUpsert(table, payload, onConflict) {
  const list = getDryRunTable(table);
  const item = cloneValue(payload);
  const conflictField = onConflict || 'id';
  const existingIndex = list.findIndex((row) => {
    if (!conflictField) return false;
    return row[conflictField] != null && item[conflictField] != null && String(row[conflictField]) === String(item[conflictField]);
  });
  const now = new Date().toISOString();

  if (existingIndex >= 0) {
    const merged = {
      ...list[existingIndex],
      ...item,
      updated_at: item.updated_at || now,
    };
    list[existingIndex] = merged;
    return [cloneValue(merged)];
  }

  const created = {
    id: item.id || nextDryRunId(table),
    created_at: item.created_at || now,
    updated_at: item.updated_at || now,
    ...item,
  };
  list.push(created);
  return [cloneValue(created)];
}

function dryRunInsert(table, payload) {
  return dryRunUpsert(table, payload, null);
}

function createStripeClient() {
  if (DRY_RUN_MODE) {
    return {
      paymentLinks: {
        async create(payload) {
          const paymentLinkId = nextDryRunId('plink');
          const sessionId = `cs_test_${nextDryRunId('session')}`;
          const amountTotal = Number(payload?.line_items?.[0]?.price_data?.unit_amount || 0);
          const customerEmail =
            payload?.metadata?.email ||
            payload?.metadata?.clientEmail ||
            payload?.metadata?.client_name ||
            null;
          const url = `https://mock.stripe.local/pay/${paymentLinkId}?session_id=${encodeURIComponent(sessionId)}`;
          dryRunState.stripe.paymentLinks.push({
            id: paymentLinkId,
            url,
            session_id: sessionId,
            payload: cloneValue(payload),
          });
          dryRunState.stripe.sessions.push({
            id: sessionId,
            status: 'complete',
            payment_status: 'paid',
            amount_total: amountTotal,
            currency: 'eur',
            customer_details: {
              email: customerEmail,
            },
            customer_email: customerEmail,
          });
          return { id: paymentLinkId, url };
        },
      },
      checkout: {
        sessions: {
          async retrieve(sessionId) {
            const session = dryRunState.stripe.sessions.find((item) => item.id === sessionId);
            if (!session) {
              throw new Error(`Mock Stripe session non trovata: ${sessionId}`);
            }
            return cloneValue(session);
          },
        },
      },
    };
  }

  if (STRIPE_SECRET_KEY && /^sk_(test|live)_/.test(STRIPE_SECRET_KEY)) {
    return new Stripe(STRIPE_SECRET_KEY);
  }

  return null;
}

stripe = createStripeClient();
if (DRY_RUN_MODE) {
  console.log('â„¹ï¸ EMOTIVE dry run mode attivo: Gmail, Airtable, Stripe e Firebase sono simulati.');
} else if (!stripe) {
  const got = typeof STRIPE_SECRET_KEY === 'string' && STRIPE_SECRET_KEY.length > 0 ? 'presente-ma-non-valida' : 'assente';
  console.warn(
    `Stripe non configurato: STRIPE_SECRET_KEY ${got}. Deve iniziare con sk_test_... o sk_live_.... Il server resta avviabile, ma il checkout non funzionerÃ .`
  );
}

let airtableBase = null;
if (AIRTABLE_TOKEN && AIRTABLE_BASE_ID) {
  try {
    Airtable.configure({ apiKey: AIRTABLE_TOKEN });
    airtableBase = Airtable.base(AIRTABLE_BASE_ID);
    console.log('âœ… Airtable configurato correttamente');
  } catch (err) {
    console.warn('âš ï¸ Errore configurazione Airtable:', err.message);
  }
} else {
  console.warn('âš ï¸ Airtable non configurato (token o base ID mancanti)');
}

// Funzione per salvare cliente in Airtable
async function saveToAirtable(data) {
  if (DRY_RUN_MODE) {
    const recId = nextDryRunId('airtable');
    dryRunState.airtable.push({
      id: recId,
      created_at: new Date().toISOString(),
      fields: cloneValue(data),
    });
    return recId;
  }

  if (!airtableBase) {
    console.warn('âš ï¸ Airtable non configurato, skip salvataggio');
    return null;
  }

  const firstName = String(data.firstName || '').trim();
  const lastName = String(data.lastName || '').trim();
  const email = String(data.email || '').trim();
  const phone = String(data.phone || '').trim();
  const businessType = String(data.businessType || '').trim();
  const fullName = `${firstName} ${lastName}`.trim();

  const fieldSets = [
    // Schema storico Emotive (IT)
    {
      Name: firstName,
      Cognome: lastName,
      Telefono: phone,
      Email: email,
      Richiesta: businessType,
    },
    // Schema classico EN
    {
      Name: fullName || firstName,
      Email: email,
      Phone: phone,
      Request: businessType,
    },
    // Schema lead gen comune
    {
      Nome: firstName,
      'Cognome Cliente': lastName,
      'Email Cliente': email,
      'Telefono Cliente': phone,
      'Tipo Locale': businessType,
    },
    // Schema minimale (solo campi tipicamente sempre presenti)
    {
      Name: fullName || firstName || email,
      Email: email,
    },
  ];

  try {
    let lastError = null;
    for (const fields of fieldSets) {
      // Rimuove campi vuoti per evitare validazioni inutili lato Airtable
      const cleaned = Object.fromEntries(
        Object.entries(fields).filter(([, value]) => String(value || '').trim() !== '')
      );
      if (Object.keys(cleaned).length === 0) continue;
      try {
        const record = await runWithTimeout(
          'Salvataggio Airtable lead',
          () => airtableBase(AIRTABLE_TABLE_NAME).create([{ fields: cleaned }]),
          AIRTABLE_REQUEST_TIMEOUT_MS
        );
        const recId = record?.[0]?.id || null;
        if (recId) {
          console.log(`âœ… Cliente salvato in Airtable: ${fullName || email} (ID: ${recId})`);
          return recId;
        }
      } catch (attemptErr) {
        lastError = attemptErr;
      }
    }
    throw lastError || new Error('Nessun mapping campi Airtable compatibile.');
  } catch (err) {
    console.error('âŒ Errore salvataggio Airtable:', err?.message || err);
    return null;
  }
}

/**
 * Adapter schemi Airtable per l'upsert clienti.
 *
 * La destinazione canonica NON Ã¨ quella storica ("Nome cliente"): Ã¨ la tabella
 * indicata dalle ENV di produzione (LISTA CLIENTI ISCRITTI AL MODULO), i cui
 * campi reali sono Name / Cognome / Telefono / Email / Richiesta.
 * Usiamo gli ID dei campi, cosÃ¬ un rename successivo non rompe la scrittura.
 */
const AIRTABLE_CLIENT_SCHEMAS = [
  {
    key: 'modulo_iscritti',
    baseIds: ['app20MDmIqa5SoxRO'],
    tableIds: ['tblGm3YGvNgZFnKfM'],
    emailFieldName: 'Email',
    fields: {
      name: 'fld8bFitEnTbQO6OY',       // Name
      surname: 'fldnlOD8kpHl0Re6y',    // Cognome
      phone: 'fldXhmXHX2DD3HXbG',      // Telefono
      email: 'fldawOi1MllFxB2jE',      // Email
      notes: 'fldwaTk94NkH4zaZg',      // Richiesta
    },
  },
  {
    key: 'crm_universale',
    baseIds: ['appqwF56qBgnfuuqi'],
    tableIds: ['tblGhtx64v0VylMGB'],
    emailFieldName: 'Email',
    fields: {
      name: 'fldFPaUudLCi3yq01',       // Cliente / Ragione sociale
      referente: 'fldw6akU32jO1ds0Z',  // Referente
      email: 'fldJb0Nt9aQxPzBoQ',      // Email
      phone: 'fldbhcbNJJsv8GZFJ',      // Telefono
      notes: 'fld4ouGQHiBClGi76',      // Note
      brand: 'fldCtEp8lX7roM6dU',      // Brand
      city: 'fld8VYVILry1Bkzvb',       // CittÃ 
      status: 'fldc0Sxo7cdZh0s3o',     // Stato cliente
    },
  },
  {
    key: 'crm_emotive_legacy',
    baseIds: ['appUdRyFNW5MRb2Be'],
    tableIds: ['tbluCTTfPEiQfb92T'],
    emailFieldName: 'Email',
    fields: {
      name: 'Nome cliente',
      email: 'Email',
      phone: 'Telefono',
      notes: 'Note cliente',
      origin: 'Origine lead',
      status: 'Stato Cliente',
      arrivedAt: 'Data arrivo form',
    },
  },
];

function resolveAirtableClientSchema() {
  const base = String(AIRTABLE_BASE_ID || '').trim();
  const table = String(AIRTABLE_CLIENTS_TABLE || AIRTABLE_TABLE_NAME || '').trim();
  return (
    AIRTABLE_CLIENT_SCHEMAS.find(
      (s) => s.baseIds.includes(base) && s.tableIds.includes(table)
    ) ||
    AIRTABLE_CLIENT_SCHEMAS.find((s) => s.tableIds.includes(table)) ||
    AIRTABLE_CLIENT_SCHEMAS[0]
  );
}

function escapeAirtableFormulaValue(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function buildAirtableClientNote(data, existingNote = '') {
  const nextChunk = [
    `Lead: ${data.leadNumber || 'n/d'}`,
    data.quoteNumber ? `Preventivo: ${data.quoteNumber}` : '',
    data.businessType ? `Tipologia: ${data.businessType}` : '',
    data.location ? `Localita: ${data.location}` : '',
    data.squareMeters ? `Mq: ${data.squareMeters}` : '',
    Number.isFinite(Number(data.totalPrice)) && Number(data.totalPrice) > 0
      ? `Totale progetto ex IVA: EUR ${Number(data.totalPrice).toFixed(2)}`
      : '',
    data.companyName ? `Ragione sociale: ${data.companyName}` : '',
    data.vatNumber ? `P. IVA: ${data.vatNumber}` : '',
    data.address ? `Indirizzo: ${data.address}` : '',
    data.projectDescription ? `Brief: ${String(data.projectDescription).trim()}` : '',
    `Aggiornato da preventivatore online: ${new Date().toISOString()}`,
  ]
    .filter(Boolean)
    .join('\n');

  if (!nextChunk) return existingNote || '';
  if (data.quoteNumber && String(existingNote || '').includes(data.quoteNumber)) {
    return existingNote || nextChunk;
  }
  return existingNote ? `${existingNote}\n\n---\n${nextChunk}` : nextChunk;
}

function buildAirtableClientFields(data, existingFields = null, schema = resolveAirtableClientSchema()) {
  const firstName = String(data.firstName || '').trim();
  const lastName = String(data.lastName || '').trim();
  const fullName = String(data.clientName || `${firstName} ${lastName}`).trim() || String(data.email || '').trim();
  const email = String(data.email || '').trim().toLowerCase();
  const f = schema.fields;

  const fields = {
    [f.name]: firstName || fullName,
    [f.email]: email,
  };
  if (lastName && f.surname) fields[f.surname] = lastName;
  if (f.referente) fields[f.referente] = fullName;
  const phone = String(data.phone || '').trim();
  if (phone && f.phone) fields[f.phone] = phone;
  const note = buildAirtableClientNote(data, existingFields?.[f.notes]);
  if (note && f.notes) fields[f.notes] = note;

  if (schema.key === 'crm_universale') {
    if (f.brand) fields[f.brand] = ['Emotive'];
    if (f.city && data.location) fields[f.city] = String(data.location).trim();
    if (f.status && !existingFields) fields[f.status] = 'Lead';
  }

  if (schema.key === 'crm_emotive_legacy') {
    if (f.origin) fields[f.origin] = existingFields?.[f.origin] || 'form_web';
    if (!existingFields && f.status) fields[f.status] = 'Da Sviluppare';
    if (!existingFields && f.arrivedAt) fields[f.arrivedAt] = new Date().toISOString();
  }

  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
  );
}

async function upsertAirtableClient(data) {
  if (DRY_RUN_MODE) {
    const schema = resolveAirtableClientSchema();
    const email = String(data.email || '').trim().toLowerCase();
    const matches = (email ? dryRunState.airtable : []).map((item, index) => [index, item]).filter(
      ([, item]) => String(item?.fields?.[schema.fields.email] || '').trim().toLowerCase() === email
    );
    const existingIndex = matches.length ? matches[0][0] : -1;

    if (existingIndex >= 0) {
      const existingFields = dryRunState.airtable[existingIndex].fields || {};
      dryRunState.airtable[existingIndex] = {
        ...dryRunState.airtable[existingIndex],
        updated_at: new Date().toISOString(),
        fields: {
          ...existingFields,
          ...buildAirtableClientFields(data, existingFields, schema),
        },
      };
      return {
        id: dryRunState.airtable[existingIndex].id,
        created: false,
        updated: true,
        schema: schema.key,
        duplicatesDetected: Math.max(0, matches.length - 1),
      };
    }

    const recId = nextDryRunId('airtable');
    dryRunState.airtable.push({
      id: recId,
      created_at: new Date().toISOString(),
      fields: buildAirtableClientFields(data, null, schema),
    });
    return { id: recId, created: true, updated: false, schema: schema.key, duplicatesDetected: 0 };
  }

  if (!airtableBase) {
    console.warn('Airtable non configurato, skip salvataggio cliente EMOTIVE');
    return null;
  }

  const schema = resolveAirtableClientSchema();
  const email = String(data.email || '').trim().toLowerCase();
  const clientLabel =
    String(data.clientName || `${data.firstName || ''} ${data.lastName || ''}`).trim() || email;

  if (!email) {
    console.warn('Airtable Clienti: email mancante, upsert saltato (evita duplicati anonimi)');
    return null;
  }

  try {
    // Ricerca per Email: il campo si chiama "Email" in tutti gli schemi supportati.
    const existing = await runWithTimeout(
      'Ricerca cliente Airtable',
      () =>
        airtableBase(AIRTABLE_CLIENTS_TABLE)
          .select({
            maxRecords: 10,
            filterByFormula: `LOWER({${schema.emailFieldName}})='${escapeAirtableFormulaValue(email)}'`,
          })
          .firstPage(),
      AIRTABLE_REQUEST_TIMEOUT_MS
    );
    const records = Array.isArray(existing) ? existing : [];
    const existingRecord = records[0] || null;
    if (records.length > 1) {
      console.warn(
        `Airtable Clienti: ${records.length} record con email ${email}: uso ${records[0].id} senza crearne altri.`
      );
    }

    const fields = buildAirtableClientFields(data, existingRecord?.fields || null, schema);
    if (!Object.keys(fields).length) {
      return existingRecord ? { id: existingRecord.id, created: false, updated: false } : null;
    }

    if (existingRecord) {
      await runWithTimeout(
        'Aggiornamento cliente Airtable',
        () => airtableBase(AIRTABLE_CLIENTS_TABLE).update([{ id: existingRecord.id, fields }]),
        AIRTABLE_REQUEST_TIMEOUT_MS
      );
      console.log(`Cliente aggiornato in Airtable ${schema.key}: ${clientLabel} (${existingRecord.id})`);
      return {
        id: existingRecord.id,
        created: false,
        updated: true,
        schema: schema.key,
        duplicatesDetected: Math.max(0, records.length - 1),
      };
    }

    const created = await runWithTimeout(
      'Creazione cliente Airtable',
      () => airtableBase(AIRTABLE_CLIENTS_TABLE).create([{ fields }]),
      AIRTABLE_REQUEST_TIMEOUT_MS
    );
    const recId = created?.[0]?.id || null;
    if (recId) {
      console.log(`Cliente creato in Airtable ${schema.key}: ${clientLabel} (${recId})`);
      return { id: recId, created: true, updated: false, schema: schema.key, duplicatesDetected: 0 };
    }
    return null;
  } catch (err) {
    console.error('Errore sync Airtable Clienti:', err?.message || err);
    return null;
  }
}

function nextSequenceCode(type) {
  const year = String(new Date().getFullYear());
  const prefix = type === 'quote' ? 'PREV' : 'LEAD';
  return `${prefix}-${year}-${Date.now().toString().slice(-6)}`;
}

function isSupabaseConfigured() {
  return DRY_RUN_MODE || Boolean(FIREBASE_PROJECT_ID);
}

function getFirebaseAdminApp() {
  const existing = getApps()[0];
  if (existing) return existing;
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase non configurato: imposta FIREBASE_PROJECT_ID.');
  }
  if (FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY) {
    return initializeApp({
      credential: cert({
        projectId: FIREBASE_PROJECT_ID,
        clientEmail: FIREBASE_CLIENT_EMAIL,
        privateKey: FIREBASE_PRIVATE_KEY,
      }),
    });
  }
  return initializeApp({ projectId: FIREBASE_PROJECT_ID });
}

function getFirebaseDb() {
  return getFirestore(getFirebaseAdminApp());
}

async function runFirebaseWithTimeout(label, promiseFactory) {
  return runWithTimeout(label, promiseFactory, FIREBASE_REQUEST_TIMEOUT_MS);
}

async function firebaseCollectionRows(table) {
  const snapshot = await runFirebaseWithTimeout(`Lettura Firebase ${table}`, () => getFirebaseDb().collection(table).get());
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

async function firebaseSelect(table, queryString) {
  if (DRY_RUN_MODE) {
    return cloneValue(applyDryRunQuery(getDryRunTable(table), queryString));
  }

  return cloneValue(applyDryRunQuery(await firebaseCollectionRows(table), queryString));
}

async function firebaseUpsert(table, payload, onConflict) {
  if (DRY_RUN_MODE) {
    return dryRunUpsert(table, payload, onConflict);
  }

  const db = getFirebaseDb();
  const now = new Date().toISOString();
  const item = cloneValue(payload);
  let docId = item.id || '';
  if (!docId && onConflict && item[onConflict] != null) {
    const existing = await firebaseSelect(table, `${encodeURIComponent(onConflict)}=eq.${encodeURIComponent(item[onConflict])}&limit=1`);
    docId = existing?.[0]?.id || '';
  }
  docId = docId || `${table}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const existingDoc = await runFirebaseWithTimeout(`Lookup Firebase ${table}`, () => db.collection(table).doc(docId).get());
  const row = {
    ...(existingDoc.exists ? existingDoc.data() : {}),
    ...item,
    id: docId,
    created_at: item.created_at || existingDoc.data()?.created_at || now,
    updated_at: item.updated_at || now,
  };
  await runFirebaseWithTimeout(`Upsert Firebase ${table}`, () => db.collection(table).doc(docId).set(row, { merge: true }));
  return [cloneValue(row)];
}

async function firebaseInsert(table, payload) {
  if (DRY_RUN_MODE) {
    return dryRunInsert(table, payload);
  }

  return firebaseUpsert(table, { ...payload, id: payload.id || undefined }, null);
}

async function getSupabaseUserFromAccessToken(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token) {
    throw new Error('Access token mancante.');
  }
  const decoded = await runFirebaseWithTimeout('Verifica token Firebase', () => getAuth(getFirebaseAdminApp()).verifyIdToken(token));
  return { id: decoded.uid, email: decoded.email || '' };
}

async function sendTextEmail(payload) {
  if (DRY_RUN_MODE) {
    const id = nextDryRunId('email');
    dryRunState.emails.push({
      id,
      kind: 'text',
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      created_at: new Date().toISOString(),
    });
    return { id };
  }
  try {
    return await runWithTimeout('Invio email testo Gmail', () => sendGmailText(payload), EMAIL_OPERATION_TIMEOUT_MS);
  } catch (gmailErr) {
    if (!RESEND_API_KEY) throw gmailErr;
    return runWithTimeout(
      'Invio email testo Resend',
      () =>
        sendResendEmail({
          to: payload.to,
          subject: payload.subject,
          text: payload.text,
        }),
      EMAIL_OPERATION_TIMEOUT_MS
    );
  }
}

async function sendHtmlEmail(payload) {
  if (DRY_RUN_MODE) {
    const id = nextDryRunId('email');
    dryRunState.emails.push({
      id,
      kind: 'html',
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      attachments: Array.isArray(payload.attachments)
        ? payload.attachments.map((attachment) => ({
            filename: attachment.filename,
            mimeType: attachment.mimeType,
            size: Buffer.isBuffer(attachment.content)
              ? attachment.content.length
              : Buffer.byteLength(String(attachment.content || '')),
          }))
        : [],
      created_at: new Date().toISOString(),
    });
    return { id };
  }
  try {
    return await runWithTimeout('Invio email HTML Gmail', () => sendGmailHtml(payload), EMAIL_OPERATION_TIMEOUT_MS);
  } catch (gmailErr) {
    if (!RESEND_API_KEY) throw gmailErr;
    return runWithTimeout(
      'Invio email HTML Resend',
      () =>
        sendResendEmail({
          to: payload.to,
          subject: payload.subject,
          html: payload.html,
          attachments: payload.attachments,
        }),
      EMAIL_OPERATION_TIMEOUT_MS
    );
  }
}

async function sendResendEmail(payload) {
  if (!RESEND_API_KEY) {
    throw new Error('RESEND_API_KEY mancante.');
  }
  const body = {
    from: RESEND_FROM,
    to: [payload.to],
    subject: payload.subject,
    html: payload.html || undefined,
    text: payload.text || undefined,
    attachments: Array.isArray(payload.attachments)
      ? payload.attachments.map((att) => ({
          filename: att.filename,
          content: Buffer.isBuffer(att.content)
            ? att.content.toString('base64')
            : Buffer.from(att.content || '').toString('base64'),
        }))
      : undefined,
  };
  const response = await fetchWithTimeout('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }, EMAIL_OPERATION_TIMEOUT_MS);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Resend errore ${response.status}: ${text.slice(0, 220)}`);
  }
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = {};
  }
  return { id: json.id || `resend_${Date.now()}` };
}

function isAdminAuthorized(req) {
  const provided = String(req.headers['x-admin-pricing-secret'] || '');
  return Boolean(ADMIN_PRICING_SECRET && provided && provided === ADMIN_PRICING_SECRET);
}

function isValidEmail(email) {
  const value = String(email || '').trim();
  return Boolean(value) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalizePayoutMethod(method) {
  const value = String(method || '').trim().toLowerCase();
  if (value === 'bank_transfer' || value === 'stripe_connect' || value === 'manual_card') {
    return value;
  }
  return '';
}

function parseSquareMeters(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed);
}

function calculateVat(priceExVat) {
  const vat = priceExVat * 0.22;
  return {
    vatAmount: Number(vat.toFixed(2)),
    priceIncVat: Number((priceExVat + vat).toFixed(2)),
  };
}

const DEFAULT_PRICING_RULES = [
  { id: 'default-0-69', name: '0-69 mq', min_mq: 0, max_mq: 69, base_price_ex_vat: 749, priority: 10, is_active: true },
  { id: 'default-70-99', name: '70-99 mq', min_mq: 70, max_mq: 99, base_price_ex_vat: 849, priority: 20, is_active: true },
  { id: 'default-100-149', name: '100-149 mq', min_mq: 100, max_mq: 149, base_price_ex_vat: 1050, priority: 30, is_active: true },
  { id: 'default-150-199', name: '150-199 mq', min_mq: 150, max_mq: 199, base_price_ex_vat: 1250, priority: 40, is_active: true },
  { id: 'default-200-249', name: '200-249 mq', min_mq: 200, max_mq: 249, base_price_ex_vat: 1450, priority: 50, is_active: true },
  { id: 'default-250-299', name: '250-299 mq', min_mq: 250, max_mq: 299, base_price_ex_vat: 1650, priority: 60, is_active: true },
  { id: 'default-300-500', name: '300-500 mq', min_mq: 300, max_mq: 500, base_price_ex_vat: 1850, priority: 70, is_active: true },
];

function getDefaultPricingRuleForMq(squareMeters) {
  return DEFAULT_PRICING_RULES
    .filter((rule) => squareMeters >= rule.min_mq && squareMeters <= rule.max_mq && rule.is_active)
    .sort((a, b) => Number(a.priority || 100) - Number(b.priority || 100) || a.min_mq - b.min_mq)[0] || null;
}

function asBoolean(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

async function getPricingRuleForMq(squareMeters) {
  try {
    if (isSupabaseConfigured()) {
      const rows = await firebaseSelect(
        PRICING_RULES_TABLE,
        `select=id,name,min_mq,max_mq,base_price_ex_vat,priority,is_active,valid_from,valid_to&is_active=eq.true&min_mq=lte.${squareMeters}&max_mq=gte.${squareMeters}&order=priority.asc,min_mq.asc&limit=1`
      );
      if (Array.isArray(rows) && rows[0]) return rows[0];
    }
  } catch (err) {
    console.warn('âš ï¸ Pricing Firebase non disponibile, uso listino default:', err?.message || err);
  }
  return getDefaultPricingRuleForMq(squareMeters);
}

async function getDiscountByCode(code) {
  if (!code) return null;
  const rows = await firebaseSelect(
    DISCOUNT_CODES_TABLE,
    `select=code,type,value,is_active,valid_from,valid_to,max_uses,used_count&code=eq.${encodeURIComponent(code)}&is_active=eq.true&limit=1`
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function getReferralByCode(code) {
  if (!code) return null;
  const rows = await firebaseSelect(
    REFERRAL_RULES_TABLE,
    `select=referral_code,reward_type,reward_value,is_active,valid_from,valid_to&referral_code=eq.${encodeURIComponent(code)}&is_active=eq.true&limit=1`
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

function computeDiscountAmount(basePrice, type, value) {
  const numericValue = Number(value || 0);
  if (!Number.isFinite(numericValue) || numericValue <= 0) return 0;
  if (type === 'fixed') {
    return Math.max(0, Math.min(basePrice, numericValue));
  }
  if (type === 'percentage') {
    return Math.max(0, Math.min(basePrice, (basePrice * numericValue) / 100));
  }
  return 0;
}

function isRuleDateValid(rule) {
  const now = new Date();
  if (rule?.valid_from && new Date(rule.valid_from) > now) return false;
  if (rule?.valid_to && new Date(rule.valid_to) < now) return false;
  return true;
}

async function calculateDynamicPricing({ squareMeters, discountCode, referralCode, manualOverridePrice, isAdminOverride }) {
  const parsedMq = parseSquareMeters(squareMeters);
  if (!parsedMq) {
    throw new Error('Metri quadri non validi.');
  }

  const pricingRule = await getPricingRuleForMq(parsedMq);
  if (!pricingRule) {
    throw new Error(`Nessuna fascia prezzo attiva trovata per ${parsedMq} mq.`);
  }
  if (!isRuleDateValid(pricingRule)) {
    throw new Error('La fascia prezzo trovata non e valida in questo momento.');
  }

  const basePrice = Number(pricingRule.base_price_ex_vat || 0);
  let totalDiscount = 0;
  let appliedDiscountCode = null;
  let appliedReferralCode = null;

  if (discountCode) {
    const discountRule = await getDiscountByCode(String(discountCode).trim());
    if (discountRule && isRuleDateValid(discountRule)) {
      const usageLimit = Number(discountRule.max_uses || 0);
      const usedCount = Number(discountRule.used_count || 0);
      const canUse = !usageLimit || usedCount < usageLimit;
      if (canUse) {
        totalDiscount += computeDiscountAmount(basePrice, discountRule.type, discountRule.value);
        appliedDiscountCode = String(discountRule.code || '').trim() || null;
      }
    }
  }

  if (referralCode) {
    const referralRule = await getReferralByCode(String(referralCode).trim());
    if (referralRule && isRuleDateValid(referralRule)) {
      if (referralRule.reward_type === 'customer_discount') {
        totalDiscount += computeDiscountAmount(basePrice, 'percentage', referralRule.reward_value);
      } else if (referralRule.reward_type === 'customer_discount_fixed') {
        totalDiscount += computeDiscountAmount(basePrice, 'fixed', referralRule.reward_value);
      }
      appliedReferralCode = String(referralRule.referral_code || '').trim() || null;
    }
  }

  let finalPriceExVat = Math.max(0, Number((basePrice - totalDiscount).toFixed(2)));
  let manualOverrideApplied = false;

  if (isAdminOverride && Number.isFinite(Number(manualOverridePrice))) {
    finalPriceExVat = Math.max(0, Number(Number(manualOverridePrice).toFixed(2)));
    manualOverrideApplied = true;
  }

  const { vatAmount, priceIncVat } = calculateVat(finalPriceExVat);

  return {
    squareMeters: parsedMq,
    pricingRuleId: pricingRule.id || null,
    pricingRuleName: pricingRule.name || `${pricingRule.min_mq}-${pricingRule.max_mq} mq`,
    basePriceExVat: Number(basePrice.toFixed(2)),
    totalDiscountExVat: Number(totalDiscount.toFixed(2)),
    finalPriceExVat,
    vatAmount,
    finalPriceIncVat: priceIncVat,
    appliedDiscountCode,
    appliedReferralCode,
    manualOverrideApplied,
  };
}

async function getPartnerByCode(referralCode) {
  if (!referralCode) return null;
  const normalized = String(referralCode).trim().toUpperCase();
  if (!normalized) return null;
  const rows = await firebaseSelect(
    PARTNERS_TABLE,
    `select=id,code,display_name,email,commission_percent,is_active&code=eq.${encodeURIComponent(normalized)}&is_active=eq.true&limit=1`
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function createPartnerReferralAndCommission({
  referralCode,
  leadEmail,
  quoteNumber,
  preventivoAppId,
  totalPriceExVat,
  metadata,
}) {
  if (!isSupabaseConfigured()) return { ok: false, skipped: true, reason: 'Firebase non configurato' };
  if (!referralCode) return { ok: false, skipped: true, reason: 'Nessun referralCode' };

  const partner = await getPartnerByCode(referralCode);
  if (!partner?.id) return { ok: false, skipped: true, reason: 'Partner non trovato o disattivo' };
  const partnerEmail = String(partner.email || '').trim();
  if (!partnerEmail || !partnerEmail.includes('@')) {
    throw new Error(`Partner ${partner.code || referralCode} senza email valida: impostare email in tabella partners.`);
  }

  let referral = null;
  let referralCreated = false;
  if (preventivoAppId) {
    const existingReferrals = await firebaseSelect(
      PARTNER_REFERRALS_TABLE,
      `select=id,partner_id,referral_code,preventivo_app_id,status&preventivo_app_id=eq.${encodeURIComponent(preventivoAppId)}&limit=1`
    );
    referral = Array.isArray(existingReferrals) ? existingReferrals[0] || null : null;
  }
  if (!referral) {
    const referralRows = await firebaseInsert(PARTNER_REFERRALS_TABLE, {
      partner_id: partner.id,
      referral_code: String(referralCode).trim().toUpperCase(),
      lead_email: leadEmail || null,
      quote_number: quoteNumber || null,
      preventivo_app_id: preventivoAppId || null,
      status: 'paid',
      metadata: metadata || {},
      updated_at: new Date().toISOString(),
    });
    referral = Array.isArray(referralRows) ? referralRows[0] || null : null;
    referralCreated = true;
  }

  const commissionPercent = Number(partner.commission_percent || 0);
  if (!Number.isFinite(commissionPercent) || commissionPercent <= 0) {
    return { ok: true, referralId: referral?.id || null, commissionSkipped: true };
  }
  const amountEur = Number(((Number(totalPriceExVat || 0) * commissionPercent) / 100).toFixed(2));
  if (amountEur <= 0) {
    return { ok: true, referralId: referral?.id || null, commissionSkipped: true };
  }

  let commission = null;
  let commissionCreated = false;
  if (referral?.id) {
    const existingCommissions = await firebaseSelect(
      PARTNER_COMMISSIONS_TABLE,
      `select=id,referral_id,amount_eur,status&referral_id=eq.${encodeURIComponent(referral.id)}&limit=1`
    );
    commission = Array.isArray(existingCommissions) ? existingCommissions[0] || null : null;
  }
  if (!commission) {
    const commissionRows = await firebaseInsert(PARTNER_COMMISSIONS_TABLE, {
      partner_id: partner.id,
      referral_id: referral?.id || null,
      amount_eur: amountEur,
      currency: 'EUR',
      status: 'pending',
      notes: `Commissione automatica ${commissionPercent}% su preventivo ${quoteNumber || ''}`.trim(),
      updated_at: new Date().toISOString(),
    });
    commission = Array.isArray(commissionRows) ? commissionRows[0] || null : null;
    commissionCreated = true;
  }

  return {
    ok: true,
    partnerId: partner.id,
    partnerCode: partner.code || null,
    partnerName: partner.display_name || null,
    partnerEmail,
    referralId: referral?.id || null,
    referralCreated,
    commissionId: commission?.id || null,
    commissionAmountEur: amountEur,
    commissionCreated,
  };
}

function parseBusinessCategories(businessType) {
  if (typeof businessType !== 'string') return [];
  return businessType
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

async function findCrmDesignerIdByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  const rows = await firebaseSelect(
    CRM_PROJECT_DESIGNERS_TABLE,
    `select=id,email,is_active&email=eq.${encodeURIComponent(normalized)}&is_active=eq.true&limit=1`
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows[0]?.id || null;
}

async function ensureCrmClientAndPracticeFromLead({
  leadNumber,
  referenceCode,
  fullName,
  email,
  phone,
  companyName,
  vatNumber,
  location,
  businessType,
  squareMeters,
  totalPrice,
  depositTotal,
  createPractice = true,
  source = 'preventivatore_lead_save',
}) {
  if (!isSupabaseConfigured()) {
    return { ok: false, skipped: true, reason: 'firebase_not_configured' };
  }

  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    return { ok: false, skipped: true, reason: 'invalid_email' };
  }

  const clientPayload = {
    full_name: String(fullName || '').trim() || normalizedEmail,
    email: normalizedEmail,
    phone: String(phone || '').trim() || null,
    company_name: String(companyName || '').trim() || null,
    vat_number: String(vatNumber || '').trim() || null,
    city: String(location || '').trim() || null,
    business_type: String(businessType || '').trim() || null,
  };

  const clientRows = await firebaseUpsert(CRM_CLIENTS_TABLE, clientPayload, 'email');
  const clientId = Array.isArray(clientRows) ? clientRows[0]?.id : null;
  if (!clientId) {
    throw new Error('Impossibile ottenere client_id CRM dopo upsert.');
  }

  if (!createPractice) {
    return {
      ok: true,
      clientId,
      practiceId: null,
      referenceCode: null,
      assignedDesignerId: null,
      stage: 'client_only',
    };
  }

  let assignedDesignerId = await findCrmDesignerIdByEmail(normalizedEmail);
  if (!assignedDesignerId && CRM_DEFAULT_DESIGNER_EMAIL) {
    assignedDesignerId = await findCrmDesignerIdByEmail(CRM_DEFAULT_DESIGNER_EMAIL);
  }

  const safeReferenceCode =
    String(referenceCode || '').trim() ||
    String(leadNumber || '').trim() ||
    `LEAD-${Date.now().toString().slice(-8)}`;
  const numericTotal = Number(totalPrice || 0);
  const numericDeposit = Number(depositTotal || 0);
  const numericBalance = Math.max(0, numericTotal - numericDeposit);
  const sq = Number(squareMeters || 0);
  const nextFollowupAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();

  const practicePayload = {
    reference_code: safeReferenceCode,
    client_id: clientId,
    status: 'preventivo_inviato',
    scheduler_provider: process.env.CRM_SCHEDULER_PROVIDER === 'calcom' ? 'calcom' : 'calendly',
    quote_amount: numericTotal,
    deposit_amount: numericDeposit,
    balance_amount: numericBalance,
    square_meters: Number.isFinite(sq) && sq > 0 ? Math.round(sq) : null,
    assigned_designer_id: assignedDesignerId || null,
    next_followup_at: nextFollowupAt,
    metadata: {
      source,
      auto_bridge: true,
      bridge_created_at: new Date().toISOString(),
      lead_number: String(leadNumber || '').trim() || null,
      website_showcase_included_in_phase_b: true,
      website_showcase_requested: true,
      website_showcase_price: 0,
      website_showcase_status: 'pending_phase_b',
      website_showcase_url: null,
    },
  };

  const practiceRows = await firebaseUpsert(CRM_PRACTICES_TABLE, practicePayload, 'reference_code');
  const practiceId = Array.isArray(practiceRows) ? practiceRows[0]?.id : null;
  if (!practiceId) {
    throw new Error('Impossibile ottenere practice_id CRM dopo upsert.');
  }

  return {
    ok: true,
    clientId,
    practiceId,
    referenceCode: safeReferenceCode,
    assignedDesignerId: assignedDesignerId || null,
    stage: 'client_and_practice',
  };
}

async function upsertFirebaseRecord(record) {
  if (!isSupabaseConfigured()) {
    return { ok: false, skipped: true, reason: 'Firebase non configurato' };
  }

  const payload = {
    app_id: record.app_id || '',
    event_type: record.event_type || '',
    quote_number: record.quote_number || '',
    lead_number: record.lead_number || '',
    status: record.status || '',
    first_name: record.first_name || '',
    last_name: record.last_name || '',
    client_name: record.client_name || '',
    email: record.email || '',
    phone: record.phone || '',
    business_type: record.business_type || '',
    business_categories: Array.isArray(record.business_categories) ? record.business_categories : [],
    location: record.location || '',
    square_meters: record.square_meters || '',
    company_name: record.company_name || '',
    vat_number: record.vat_number || '',
    address: record.address || '',
    project_description: record.project_description || '',
    total_price: Number(record.total_price || 0),
    deposit_percentage: Number(record.deposit_percentage || 0),
    deposit_total: Number(record.deposit_total || 0),
    remaining_total: Number(record.remaining_total || 0),
    pricing_rule_id: record.pricing_rule_id || null,
    pricing_rule_name: record.pricing_rule_name || null,
    applied_discount_code: record.applied_discount_code || null,
    applied_referral_code: record.applied_referral_code || null,
    stripe_url: record.stripe_url || '',
    payment_link_expires_at: record.payment_link_expires_at || null,
    source: record.source || 'preventivatore',
    lead_source: record.lead_source || 'web_form',
    funnel_step: record.funnel_step || '',
    notes: record.notes || '',
    metadata: record.metadata || {},
    timestamp_utc: record.timestamp_utc || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  await firebaseUpsert(FIREBASE_QUOTES_COLLECTION, payload, 'app_id');
  return { ok: true };
}

function pickConceptVariant(quoteNumber) {
  const mode = (process.env.CONCEPT_VARIANT_MODE || 'ab').toLowerCase();
  if (mode === 'premium_a') return 'premium_a';
  if (mode === 'premium_b') return 'premium_b';
  const num = Number(String(quoteNumber || '').match(/(\d+)$/)?.[1] || Date.now());
  return num % 2 === 0 ? 'premium_a' : 'premium_b';
}

function buildMiniMaxPrompt({ clientName, businessType, location, squareMeters, projectDescription, variant = 'premium_a' }) {
  const toneHint =
    variant === 'premium_b'
      ? 'Tono ancora piu emozionale, evocativo e orientato all immaginario premium.'
      : 'Tono premium equilibrato, elegante e orientato alla decisione.';
  return `
Scrivi una Relazione Concept breve ma ad alto impatto per convincere il cliente a proseguire con il Protocollo EMOTIVE.
Stile: chiaro, premium, concreto, zero frasi standard.
Lunghezza: 110-160 parole.
Lingua: italiano.
Indicazione stile: ${toneHint}
Vincoli:
- no elenchi puntati
- tono consulenziale-commerciale di alto livello
- struttura obbligatoria in 3 blocchi: 1) scenario progetto 2) valore strategico + attenzione 3) invito a proseguire
- niente promesse assolute
- personalizza in modo specifico su tipologia, localita e metratura
- includi 1 punto forte e 1 attenzione prioritaria della tipologia
- cita marketing e posizionamento in modo sintetico
- chiudi con call to action forte e concreta per confermare avvio Protocollo EMOTIVE
- non inserire firme, saluti finali, ruolo o contatti
- non usare placeholder o parentesi quadre (esempio vietato: [Nome Cliente])
- non inventare nomi di brand, locale o progetto (esempio vietato: "Nome Luxury")
- non rinominare il progetto: usa solo i dati forniti nel brief
- apri il testo nominando il cliente in modo naturale: "Per ${clientName || 'il cliente'}"

Dati progetto:
- Cliente: ${clientName || 'non specificato'}
- Tipologia: ${businessType || 'non specificata'}
- Localita: ${location || 'non specificata'}
- Superficie: ${squareMeters || 'non specificata'} mq
- Descrizione cliente: ${projectDescription || 'non specificata'}
  `.trim();
}

function buildPersonalizedFallbackConceptReport({ clientName, businessType, location, squareMeters, projectDescription, variant = 'premium_a' }) {
  const type = (businessType || 'attivita commerciale').toLowerCase();
  const name = clientName || 'il cliente';
  const city = location || 'la localita di riferimento';
  const area = squareMeters ? `${squareMeters} mq` : 'una metratura da confermare';
  const briefing = projectDescription || 'brief iniziale del progetto';

  let strengths = '';
  let attention = '';

  if (type.includes('estetic')) {
    strengths =
      "Per un centro estetico luxury, il punto forte e trasformare ogni trattamento in esperienza premium percepita fin dall accoglienza.";
    attention =
      "L attenzione prioritaria e garantire privacy e comfort sensoriale, mantenendo flussi operativi ordinati.";
  } else if (type.includes('ristor') || type.includes('bistrot') || type.includes('bar') || type.includes('pastic')) {
    strengths =
      "Per un format food & beverage, il punto forte e rendere memorabile l esperienza cliente aumentando valore percepito e ritorno.";
    attention =
      "L attenzione prioritaria e ottimizzare i flussi di servizio nelle ore di punta per sostenere performance e reputazione.";
  } else {
    strengths =
      "Il punto forte e costruire uno spazio coerente con il brand, capace di comunicare valore in modo immediato.";
    attention =
      "L attenzione prioritaria e allineare estetica, funzionalita e posizionamento per evitare dispersioni di budget.";
  }

  const closing =
    variant === 'premium_b'
      ? "Se senti che questa visione rappresenta davvero il potenziale della tua attivita, questo e il momento giusto per proseguire con EMOTIVE e trasformare l idea in un progetto distintivo, pronto a lasciare un segno concreto nel tuo mercato."
      : "Se condividi questa direzione, il passo successivo e procedere con il percorso EMOTIVE per trasformare la visione in un progetto esecutivo concreto, distintivo e pronto a generare risultati.";

  return `Per ${name}, il progetto ${businessType || 'commerciale'} a ${city}${squareMeters ? ` (${area})` : ''} ha il potenziale per diventare un riferimento riconoscibile nel suo segmento, a partire da ${briefing}. ${strengths} ${attention} In parallelo, progettazione e marketing devono essere coerenti: identita visiva, esperienza cliente e posizionamento devono comunicare lo stesso valore premium. ${closing}`;
}

function sanitizeConceptReport(text, clientName, businessType) {
  if (typeof text !== 'string') return '';
  const fallbackName = clientName || 'il cliente';
  const fallbackBusinessType = businessType || 'attivita';
  return text
    .replace(/\[Nome Cliente\]/gi, fallbackName)
    .replace(/\[Il tuo nome\]/gi, '')
    .replace(/\[Il tuo ruolo\]/gi, '')
    .replace(/\[Il tuo contatto\]/gi, '')
    .replace(/\bprogetto\s+["â€œ][^"â€]+["â€]/gi, `progetto ${fallbackBusinessType}`)
    .replace(/\b[A-Z][a-z]+ Luxury\b/g, fallbackBusinessType)
    .replace(/Cordiali saluti[,:\s]*/gi, '')
    .trim();
}

function buildFallbackConceptResult(input, source = 'fallback-only') {
  return {
    text: buildPersonalizedFallbackConceptReport(input),
    source,
  };
}

async function generateMiniMaxConceptReport(input) {
  if (!MINIMAX_API_KEY) {
    return buildFallbackConceptResult(input, 'fallback-no-minimax-key');
  }

  const response = await fetchWithTimeout(MINIMAX_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${MINIMAX_API_KEY}`,
    },
    body: JSON.stringify({
      model: MINIMAX_MODEL,
      messages: [
        {
          role: 'system',
          content: 'Sei un consulente senior di concept design per hospitality e retail.',
        },
        {
          role: 'user',
          content: buildMiniMaxPrompt(input),
        },
      ],
      temperature: 0.55,
      max_tokens: 900,
    }),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`MiniMax HTTP ${response.status}: ${text.slice(0, 300)}`);
  }

  let parsed = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`MiniMax risposta non JSON: ${text.slice(0, 300)}`);
  }

  const generated =
    parsed?.choices?.[0]?.message?.content ||
    parsed?.choices?.[0]?.text ||
    parsed?.reply ||
    '';

  if (!generated || typeof generated !== 'string') {
    throw new Error('MiniMax non ha restituito testo nella risposta.');
  }

    return { text: generated.trim(), source: 'minimax-live' };
}

async function generateGeminiConceptReport(input) {
  if (!GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY assente');
  }

  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const response = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [{ text: buildMiniMaxPrompt(input) }],
        },
      ],
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 1000,
      },
    }),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Gemini HTTP ${response.status}: ${text.slice(0, 300)}`);
  }

  let parsed = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Gemini risposta non JSON: ${text.slice(0, 300)}`);
  }

  const generated =
    parsed?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('\n').trim() || '';

  if (!generated) {
    throw new Error('Gemini non ha restituito testo.');
  }
  return { text: generated, source: 'gemini-live' };
}

async function generateHuggingFaceConceptReport(input) {
  if (!HUGGINGFACE_API_TOKEN) {
    throw new Error('HUGGINGFACE_API_TOKEN assente');
  }

  const preferredModels = [
    HUGGINGFACE_MODEL,
    'meta-llama/Llama-3.3-70B-Instruct',
    'meta-llama/Llama-3.1-70B-Instruct',
    'meta-llama/Llama-3.1-8B-Instruct',
  ].filter(Boolean);
  const modelsToTry = [...new Set(preferredModels)];
  let lastError = null;

  for (const model of modelsToTry) {
    const response = await fetchWithTimeout(HUGGINGFACE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${HUGGINGFACE_API_TOKEN}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content: 'Sei un consulente premium di concept design commerciale.',
          },
          {
            role: 'user',
            content: buildMiniMaxPrompt(input),
          },
        ],
        temperature: 0.6,
        max_tokens: 700,
      }),
    });

    const text = await response.text();
    if (!response.ok) {
      lastError = new Error(`HuggingFace ${model} HTTP ${response.status}: ${text.slice(0, 220)}`);
      continue;
    }

    let parsed = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      lastError = new Error(`HuggingFace ${model} risposta non JSON`);
      continue;
    }

    const generated =
      parsed?.choices?.[0]?.message?.content ||
      parsed?.choices?.[0]?.text ||
      parsed?.generated_text ||
      '';

    if (generated && typeof generated === 'string') {
      return { text: generated.trim(), source: `huggingface-live:${model}` };
    }
    lastError = new Error(`HuggingFace ${model} non ha restituito testo`);
  }

  throw lastError || new Error('HuggingFace non disponibile');
}

async function generateConceptReport(input) {
  if (DRY_RUN_MODE || AI_PROVIDER_MODE === 'fallback_only') {
    return buildFallbackConceptResult(input, DRY_RUN_MODE ? 'fallback-dry-run' : 'fallback-only');
  }

  if (AI_PROVIDER_MODE === 'huggingface_only') {
    try {
      return await generateHuggingFaceConceptReport(input);
    } catch (huggingFaceErr) {
      console.warn('âš ï¸ HuggingFace non disponibile, uso fallback immediato:', huggingFaceErr?.message || huggingFaceErr);
      return buildFallbackConceptResult(input, 'fallback-after-huggingface-error');
    }
  }

  try {
    return await generateMiniMaxConceptReport(input);
  } catch (minimaxErr) {
    console.warn('âš ï¸ MiniMax non disponibile, provo Gemini:', minimaxErr?.message || minimaxErr);
  }

  try {
    return await generateGeminiConceptReport(input);
  } catch (geminiErr) {
    console.warn('âš ï¸ Gemini non disponibile, provo HuggingFace:', geminiErr?.message || geminiErr);
  }

  try {
    return await generateHuggingFaceConceptReport(input);
  } catch (huggingFaceErr) {
    console.warn('âš ï¸ HuggingFace non disponibile, uso fallback immediato:', huggingFaceErr?.message || huggingFaceErr);
    return buildFallbackConceptResult(input, 'fallback-after-provider-chain');
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/projects/showcase', async (_req, res) => {
  try {
    if (DRY_RUN_MODE) {
      // Vetrina simulata solo in modalita dry-run per il collaudo locale.
      const projects = Array.from({ length: 9 }, (_, i) => ({
        id: `dry-showcase-${i + 1}`,
        name: `Progetto Demo ${i + 1}`,
        subtitle: 'Format & Concept',
        description: 'Progetto dimostrativo generato in modalita dry-run per il collaudo della vetrina.',
        imageUrl: null,
        status: 'Disponibile',
        typology: ['Ristorante'],
        socialUrl: null,
        kind: 'format_originale',
        kindLabel: 'Format originale personalizzabile',
      }));
      return res.json({ ok: true, count: projects.length, projects, source: { provider: 'dry_run' } });
    }
    // Stessa logica della funzione Vercel api/projects/showcase.mjs:
    // snapshot Firebase verificato + ultimo snapshot valido, mai Airtable per visitatore.
    const { resolveShowcase } = await import('../api/projects/showcase.mjs');
    const { projects, source } = await resolveShowcase();
    return res.json({ ok: true, count: projects.length, projects, fetchedAt: new Date().toISOString(), source });
  } catch (error) {
    const code = /^SHOWCASE_[A-Z0-9_]+$/.test(String(error?.message)) ? error.message : 'SHOWCASE_UNAVAILABLE';
    return res.status(503).json({
      ok: false,
      code,
      message: 'Vetrina temporaneamente non disponibile. Riprova tra poco.',
    });
  }
});
app.get('/api/auth/session-role', async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || '');
    const accessToken = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!accessToken) {
      return res.status(401).json({ ok: false, message: 'Access token mancante.' });
    }

    const user = await getSupabaseUserFromAccessToken(accessToken);
    if (!user?.id) {
      return res.status(401).json({ ok: false, message: 'Utente non autenticato.' });
    }

    const rows = await firebaseSelect(
      'user_profiles',
      `select=user_id,role,partner_id,full_name&user_id=eq.${encodeURIComponent(user.id)}&limit=1`
    );
    const profile = Array.isArray(rows) ? rows[0] || null : null;

    return res.json({
      ok: true,
      user: {
        id: user.id,
        email: String(user.email || '').trim(),
      },
      profile: profile
        ? {
            user_id: profile.user_id,
            role: profile.role,
            partner_id: profile.partner_id || null,
            full_name: profile.full_name || '',
          }
        : null,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      message: err?.message || 'Errore risoluzione ruolo sessione.',
    });
  }
});

app.get('/api/partner/dashboard', async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || '');
    const accessToken = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!accessToken) {
      return res.status(401).json({ ok: false, message: 'Access token mancante.' });
    }

    const user = await getSupabaseUserFromAccessToken(accessToken);
    if (!user?.id) {
      return res.status(401).json({ ok: false, message: 'Utente non autenticato.' });
    }

    const rows = await firebaseSelect(
      'user_profiles',
      `select=user_id,role,partner_id,full_name&user_id=eq.${encodeURIComponent(user.id)}&limit=1`
    );
    const profile = Array.isArray(rows) ? rows[0] || null : null;
    if (!profile || profile.role !== 'partner' || !profile.partner_id) {
      return res.status(403).json({ ok: false, message: 'Profilo partner non configurato.' });
    }

    const commissions = await firebaseSelect(
      PARTNER_COMMISSIONS_TABLE,
      `select=id,partner_id,amount_eur,status,created_at,payout_reference,notes,partners:partner_id(code,display_name,email,commission_percent)&partner_id=eq.${encodeURIComponent(profile.partner_id)}&order=created_at.desc&limit=50`
    );

    return res.json({
      ok: true,
      partnerId: profile.partner_id,
      commissions: Array.isArray(commissions) ? commissions : [],
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      message: err?.message || 'Errore caricamento dashboard partner.',
    });
  }
});

app.post('/api/debug/dry-run/reset', (_req, res) => {
  if (!DRY_RUN_MODE) {
    return res.status(404).json({ ok: false, message: 'Dry run non attivo.' });
  }
  resetDryRunState();
  return res.json({ ok: true });
});

app.get('/api/debug/dry-run-state', (_req, res) => {
  if (!DRY_RUN_MODE) {
    return res.status(404).json({ ok: false, message: 'Dry run non attivo.' });
  }
  return res.json({
    ok: true,
    dryRun: true,
    airtable: cloneValue(dryRunState.airtable),
    emails: cloneValue(dryRunState.emails),
    stripe: cloneValue(dryRunState.stripe),
    tables: cloneValue(dryRunState.tables),
  });
});

app.post('/api/pricing/calculate', async (req, res) => {
  try {
    const { squareMeters, discountCode, referralCode, manualOverridePrice } = req.body || {};
    const adminOverrideHeader = String(req.headers['x-admin-pricing-secret'] || '');
    const isAdminOverride = Boolean(
      ADMIN_PRICING_SECRET &&
      adminOverrideHeader &&
      adminOverrideHeader === ADMIN_PRICING_SECRET &&
      Number.isFinite(Number(manualOverridePrice))
    );
    const result = await calculateDynamicPricing({
      squareMeters,
      discountCode,
      referralCode,
      manualOverridePrice,
      isAdminOverride,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      message: err?.message || 'Errore calcolo pricing dinamico.',
    });
  }
});

app.get('/api/pricing/rules', async (_req, res) => {
  try {
    let rows = [];
    if (isSupabaseConfigured()) {
      try {
        rows = await firebaseSelect(
          PRICING_RULES_TABLE,
          'select=id,name,min_mq,max_mq,base_price_ex_vat,priority,is_active,valid_from,valid_to&is_active=eq.true&order=min_mq.asc'
        );
      } catch (err) {
        console.warn('âš ï¸ Lettura fasce Firebase fallita, uso listino default:', err?.message || err);
      }
    }
    const rules = Array.isArray(rows) && rows.length ? rows : DEFAULT_PRICING_RULES;
    return res.json({ ok: true, rules, fallback: !(Array.isArray(rows) && rows.length) });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore lettura fasce prezzo.' });
  }
});

app.get('/api/admin/pricing/rules', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const rows = await firebaseSelect(
      PRICING_RULES_TABLE,
      'select=id,name,min_mq,max_mq,base_price_ex_vat,priority,is_active,valid_from,valid_to,updated_at&order=min_mq.asc'
    );
    return res.json({ ok: true, rules: Array.isArray(rows) ? rows : [] });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore caricamento regole pricing.' });
  }
});

app.post('/api/admin/pricing/rules/upsert', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const body = req.body || {};
    const minMq = Number(body.min_mq);
    const maxMq = Number(body.max_mq);
    const basePrice = Number(body.base_price_ex_vat);
    const priority = Number(body.priority || 100);
    if (!Number.isFinite(minMq) || !Number.isFinite(maxMq) || !Number.isFinite(basePrice) || minMq < 0 || maxMq < minMq || basePrice < 0) {
      return res.status(400).json({ ok: false, message: 'Valori fascia non validi.' });
    }
    const payload = {
      id: body.id || undefined,
      name: String(body.name || `Fascia ${minMq}-${maxMq} mq`).trim(),
      min_mq: Math.round(minMq),
      max_mq: Math.round(maxMq),
      base_price_ex_vat: Number(basePrice.toFixed(2)),
      priority: Number.isFinite(priority) ? Math.round(priority) : 100,
      is_active: body.is_active !== undefined ? asBoolean(body.is_active) : true,
      valid_from: body.valid_from || null,
      valid_to: body.valid_to || null,
      updated_at: new Date().toISOString(),
    };
    const rows = await firebaseUpsert(PRICING_RULES_TABLE, payload, 'id');
    return res.json({ ok: true, rule: Array.isArray(rows) ? rows[0] || payload : payload });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore salvataggio fascia.' });
  }
});

app.post('/api/admin/discount-codes/upsert', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const body = req.body || {};
    const code = String(body.code || '').trim().toUpperCase();
    const type = String(body.type || 'percentage').trim();
    const value = Number(body.value);
    if (!code || !['percentage', 'fixed'].includes(type) || !Number.isFinite(value) || value <= 0) {
      return res.status(400).json({ ok: false, message: 'Codice sconto non valido.' });
    }
    const payload = {
      code,
      type,
      value: Number(value.toFixed(2)),
      max_uses: body.max_uses !== undefined && body.max_uses !== '' ? Math.max(0, Math.round(Number(body.max_uses))) : null,
      used_count: 0,
      is_active: body.is_active !== undefined ? asBoolean(body.is_active) : true,
      visible_to_client: body.visible_to_client !== undefined ? asBoolean(body.visible_to_client) : true,
      valid_from: body.valid_from || null,
      valid_to: body.valid_to || null,
      notes_internal: body.notes_internal || null,
      updated_at: new Date().toISOString(),
    };
    const rows = await firebaseUpsert(DISCOUNT_CODES_TABLE, payload, 'code');
    return res.json({ ok: true, discount: Array.isArray(rows) ? rows[0] || payload : payload });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore salvataggio codice sconto.' });
  }
});

app.post('/api/admin/referral-rules/upsert', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const body = req.body || {};
    const referralCode = String(body.referral_code || '').trim().toUpperCase();
    const rewardType = String(body.reward_type || 'customer_discount').trim();
    const rewardValue = Number(body.reward_value);
    const allowedRewardTypes = ['customer_discount', 'customer_discount_fixed', 'cash_commission', 'credit'];
    if (!referralCode || !allowedRewardTypes.includes(rewardType) || !Number.isFinite(rewardValue) || rewardValue < 0) {
      return res.status(400).json({ ok: false, message: 'Regola referral non valida.' });
    }
    const isActive = body.is_active !== undefined ? asBoolean(body.is_active) : true;
    if (isActive) {
      const partner = await getPartnerByCode(referralCode);
      if (!partner?.id) {
        return res.status(400).json({
          ok: false,
          message: `Per attivare il referral ${referralCode} devi prima creare un partner attivo con lo stesso codice.`,
        });
      }
      if (!isValidEmail(partner.email)) {
        return res.status(400).json({
          ok: false,
          message: `Per attivare il referral ${referralCode} il partner deve avere una email valida.`,
        });
      }
    }
    const payload = {
      referral_code: referralCode,
      reward_type: rewardType,
      reward_value: Number(rewardValue.toFixed(2)),
      is_active: isActive,
      valid_from: body.valid_from || null,
      valid_to: body.valid_to || null,
      notes_internal: body.notes_internal || null,
      updated_at: new Date().toISOString(),
    };
    const rows = await firebaseUpsert(REFERRAL_RULES_TABLE, payload, 'referral_code');
    return res.json({ ok: true, referral: Array.isArray(rows) ? rows[0] || payload : payload });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore salvataggio referral.' });
  }
});

app.get('/api/admin/partners', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const rows = await firebaseSelect(
      PARTNERS_TABLE,
      'select=id,code,display_name,email,commission_percent,is_active,updated_at&order=updated_at.desc'
    );
    return res.json({ ok: true, partners: Array.isArray(rows) ? rows : [] });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore caricamento partner.' });
  }
});

app.post('/api/admin/partners/upsert', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const body = req.body || {};
    const code = String(body.code || '').trim().toUpperCase();
    const displayName = String(body.display_name || '').trim();
    const email = String(body.email || '').trim();
    const commissionPercent = Number(body.commission_percent || 0);
    const isActive = body.is_active !== undefined ? asBoolean(body.is_active) : true;
    if (!code || !displayName || !Number.isFinite(commissionPercent) || commissionPercent < 0) {
      return res.status(400).json({ ok: false, message: 'Dati partner non validi.' });
    }
    if (isActive && !isValidEmail(email)) {
      return res.status(400).json({ ok: false, message: 'Email partner obbligatoria e valida quando il partner Ã¨ attivo.' });
    }

    const payload = {
      id: body.id || undefined,
      code,
      display_name: displayName,
      email: email || null,
      commission_percent: Number(commissionPercent.toFixed(2)),
      is_active: isActive,
      updated_at: new Date().toISOString(),
    };
    const rows = await firebaseUpsert(PARTNERS_TABLE, payload, 'id');
    return res.json({ ok: true, partner: Array.isArray(rows) ? rows[0] || payload : payload });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore salvataggio partner.' });
  }
});

app.get('/api/admin/partner-referrals', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const rows = await firebaseSelect(
      PARTNER_REFERRALS_TABLE,
      'select=id,partner_id,referral_code,lead_email,quote_number,status,created_at,partners:partner_id(code,display_name,email)&order=created_at.desc&limit=100'
    );
    return res.json({ ok: true, referrals: Array.isArray(rows) ? rows : [] });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore caricamento referral partner.' });
  }
});

app.get('/api/admin/partner-commissions', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const rows = await firebaseSelect(
      PARTNER_COMMISSIONS_TABLE,
      'select=id,partner_id,referral_id,amount_eur,currency,status,payout_reference,notes,created_at,partners:partner_id(code,display_name,email),partner_referrals:referral_id(referral_code,lead_email,quote_number)&order=created_at.desc&limit=100'
    );
    return res.json({ ok: true, commissions: Array.isArray(rows) ? rows : [] });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore caricamento commissioni partner.' });
  }
});

async function getPartnerById(partnerId) {
  if (!partnerId) return null;
  const rows = await firebaseSelect(
    PARTNERS_TABLE,
    `select=id,code,display_name,email,commission_percent,is_active&id=eq.${encodeURIComponent(partnerId)}&limit=1`
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function getCommissionById(commissionId) {
  if (!commissionId) return null;
  const rows = await firebaseSelect(
    PARTNER_COMMISSIONS_TABLE,
    `select=id,partner_id,referral_id,amount_eur,status,currency,created_at&id=eq.${encodeURIComponent(commissionId)}&limit=1`
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function firebaseUpdateById(table, id, payload) {
  if (DRY_RUN_MODE) {
    const tableRows = getDryRunTable(table);
    const index = tableRows.findIndex((row) => String(row.id) === String(id));
    if (index < 0) return [];
    tableRows[index] = { ...tableRows[index], ...cloneValue(payload), updated_at: payload.updated_at || new Date().toISOString() };
    return [cloneValue(tableRows[index])];
  }

  const ref = getFirebaseDb().collection(table).doc(String(id));
  const snapshot = await runFirebaseWithTimeout(`Lookup Firebase ${table}`, () => ref.get());
  if (!snapshot.exists) return [];
  const row = {
    ...snapshot.data(),
    ...cloneValue(payload),
    id: String(id),
    updated_at: payload.updated_at || new Date().toISOString(),
  };
  await runFirebaseWithTimeout(`Update Firebase ${table}`, () => ref.set(row, { merge: true }));
  return [cloneValue(row)];
}

app.post('/api/admin/partners/stripe-connect/onboarding-link', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    if (!stripe) {
      return res.status(500).json({ ok: false, message: 'Stripe non configurato.' });
    }
    const partnerId = String(req.body?.partner_id || '').trim();
    const partnerCode = String(req.body?.partner_code || '').trim().toUpperCase();
    let partner = null;
    if (partnerId) {
      partner = await getPartnerById(partnerId);
    } else if (partnerCode) {
      partner = await getPartnerByCode(partnerCode);
    }
    if (!partner?.id) {
      return res.status(404).json({ ok: false, message: 'Partner non trovato.' });
    }
    const partnerEmail = String(partner.payout_email || partner.email || '').trim();
    if (!isValidEmail(partnerEmail)) {
      return res.status(400).json({ ok: false, message: 'Partner senza email valida per Stripe onboarding.' });
    }

    let stripeAccountId = String(partner.stripe_account_id || '').trim();
    if (!stripeAccountId) {
      const account = await stripe.accounts.create({
        type: 'express',
        email: partnerEmail,
        capabilities: { transfers: { requested: true } },
        metadata: {
          partnerId: partner.id,
          partnerCode: partner.code || '',
        },
      });
      stripeAccountId = account.id;
      await firebaseUpdateById(PARTNERS_TABLE, partner.id, {
        stripe_account_id: stripeAccountId,
        payout_method: 'stripe_connect',
        payout_email: partnerEmail,
        updated_at: new Date().toISOString(),
      });
    }

    const baseUrl = process.env.APP_BASE_URL || 'https://emotive-preventivatore-progettazion.vercel.app';
    const accountLink = await stripe.accountLinks.create({
      account: stripeAccountId,
      refresh_url: `${baseUrl}/#admin-pricing`,
      return_url: `${baseUrl}/#admin-pricing`,
      type: 'account_onboarding',
    });

    return res.json({ ok: true, partnerId: partner.id, stripeAccountId, onboardingUrl: accountLink.url });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore creazione onboarding Stripe Connect.' });
  }
});

app.post('/api/admin/partner-commissions/pay', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const commissionId = String(req.body?.commission_id || '').trim();
    const requestedMethod = normalizePayoutMethod(req.body?.payout_method);
    const payoutReference = String(req.body?.payout_reference || '').trim();
    const notes = String(req.body?.notes || '').trim();
    if (!commissionId || !requestedMethod) {
      return res.status(400).json({ ok: false, message: 'commission_id e payout_method sono obbligatori.' });
    }
    const commission = await getCommissionById(commissionId);
    if (!commission?.id) {
      return res.status(404).json({ ok: false, message: 'Commissione non trovata.' });
    }
    if (String(commission.status || '').toLowerCase() === 'paid') {
      return res.json({ ok: true, message: 'Commissione giÃ  pagata.', commissionId });
    }
    const partner = await getPartnerById(commission.partner_id);
    if (!partner?.id) {
      return res.status(404).json({ ok: false, message: 'Partner collegato non trovato.' });
    }

    let finalReference = payoutReference;
    if (requestedMethod === 'stripe_connect') {
      if (!stripe) {
        return res.status(500).json({ ok: false, message: 'Stripe non configurato per payout.' });
      }
      const destinationAccount = String(partner.stripe_account_id || '').trim();
      if (!destinationAccount) {
        return res.status(400).json({ ok: false, message: 'Partner senza account Stripe Connect.' });
      }
      const amountCents = Math.round(Number(commission.amount_eur || 0) * 100);
      if (!Number.isFinite(amountCents) || amountCents <= 0) {
        return res.status(400).json({ ok: false, message: 'Importo commissione non valido.' });
      }
      const transfer = await stripe.transfers.create({
        amount: amountCents,
        currency: 'eur',
        destination: destinationAccount,
        metadata: {
          commissionId: commission.id,
          partnerId: partner.id,
          partnerCode: partner.code || '',
        },
      });
      finalReference = transfer.id;
    } else if (requestedMethod === 'bank_transfer' && !finalReference) {
      return res.status(400).json({ ok: false, message: 'Per bonifico inserisci riferimento pagamento (CRO/TRN).' });
    } else if (requestedMethod === 'manual_card' && !finalReference) {
      return res.status(400).json({ ok: false, message: 'Per pagamento carta manuale inserisci riferimento transazione.' });
    }

    const updatedRows = await firebaseUpdateById(PARTNER_COMMISSIONS_TABLE, commission.id, {
      status: 'paid',
      payout_reference: finalReference || null,
      notes: notes || `Payout eseguito via ${requestedMethod}`,
      updated_at: new Date().toISOString(),
    });
    const updated = Array.isArray(updatedRows) ? updatedRows[0] || null : null;

    if (isValidEmail(partner.email)) {
      try {
        await sendTextEmail({
          env: process.env,
          to: partner.email,
          subject: `Pagamento commissione completato - ${partner.code || 'PARTNER'}`,
          text:
            `Ciao ${partner.display_name || 'Partner'},\n\n` +
            `il pagamento della tua commissione Ã¨ stato completato.\n` +
            `Importo: EUR ${Number(commission.amount_eur || 0).toFixed(2)}\n` +
            `Metodo: ${requestedMethod}\n` +
            `Riferimento: ${finalReference || 'n/d'}\n` +
            `Stato: paid\n\n` +
            `EMOTIVE`,
        });
      } catch (mailErr) {
        console.warn('âš ï¸ Email conferma payout partner non inviata:', mailErr?.message || mailErr);
      }
    }

    return res.json({ ok: true, commission: updated || { id: commission.id, status: 'paid' } });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore pagamento commissione partner.' });
  }
});

async function handleFirebaseTest(_req, res, legacy = false) {
  try {
    if (!isSupabaseConfigured()) {
      return res.status(400).json({
        ok: false,
        configured: false,
        message: 'Configura FIREBASE_PROJECT_ID in .env.local',
      });
    }

    const rows = await firebaseSelect(FIREBASE_QUOTES_COLLECTION, 'select=id,app_id,created_at&order=id.desc&limit=1');

    return res.json({
      ok: true,
      configured: true,
      provider: 'firebase',
      legacy,
      table: FIREBASE_QUOTES_COLLECTION,
      sample: Array.isArray(rows) ? rows[0] || null : null,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      configured: isSupabaseConfigured(),
      message: err?.message || 'Errore test Firebase',
    });
  }
}

app.get('/api/firebase/test', async (req, res) => {
  if (!isAdminAuthorized(req)) {
    return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
  }
  return handleFirebaseTest(req, res, false);
});

// Self-test PDF: verifica il motore Chromium nel runtime serverless senza inviare email.
app.get('/api/debug/pdf-selftest', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    const started = Date.now();
    const pdf = await runWithTimeout(
      'PDF self-test',
      () =>
        generateQuotePDF({
          clientName: 'Self Test',
          companyName: 'EMOTIVE',
          businessType: 'Ristorante',
          location: 'Messina',
          squareMeters: 120,
          totalPrice: 945,
          depositPercentage: 30,
          depositTotal: 345.87,
          remainingTotal: 807.03,
          projectDescription:
            'Documento di collaudo generato dal runtime di produzione per verificare la resa del PDF.',
          conceptReport: 'Relazione concept di collaudo.',
        }),
      PDF_GENERATION_TIMEOUT_MS
    );
    const buffer = Buffer.isBuffer(pdf) ? pdf : Buffer.from(pdf || []);
    return res.json({
      ok: buffer.length > 20000,
      bytes: buffer.length,
      header: buffer.subarray(0, 5).toString('latin1'),
      ms: Date.now() - started,
      runtime: process.version,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore self-test PDF.' });
  }
});

// Self-test Firebase: verifica scrittura/lettura/cancellazione reale su una collezione
// dedicata al collaudo (p0_selftest). Non tocca clienti, pratiche o preventivi.
app.get('/api/debug/firebase-selftest', async (req, res) => {
  try {
    if (!isAdminAuthorized(req)) {
      return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
    }
    if (!isSupabaseConfigured()) {
      return res.status(400).json({
        ok: false,
        configured: false,
        message: 'Firebase Admin non configurato (mancano FIREBASE_PROJECT_ID/CLIENT_EMAIL/PRIVATE_KEY).',
      });
    }
    if (DRY_RUN_MODE) {
      return res.json({ ok: true, dry_run: true, note: 'Dry run: nessuna scrittura reale.' });
    }
    const table = 'p0_selftest';
    const marker = `selftest_${Date.now()}`;
    const written = await firebaseUpsert(table, { id: marker, probe: 'ok', created_at: new Date().toISOString() });
    const readBack = await firebaseSelect(table, `id=eq.${marker}&limit=1`);
    const db = getFirebaseDb();
    await runFirebaseWithTimeout(`Delete Firebase ${table}`, () => db.collection(table).doc(marker).delete());
    const afterDelete = await firebaseSelect(table, `id=eq.${marker}&limit=1`);

    return res.json({
      ok: Boolean(written?.[0]?.id === marker && readBack?.length === 1 && (afterDelete || []).length === 0),
      collection: table,
      wrote: written?.[0]?.id || null,
      readBack: readBack?.length || 0,
      leftAfterDelete: (afterDelete || []).length,
      ms: true,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err?.message || 'Errore self-test Firebase.' });
  }
});

app.get('/api/minimax/test', async (req, res) => {
  if (!isAdminAuthorized(req)) {
    return res.status(401).json({ ok: false, message: 'Non autorizzato.' });
  }
  try {
    const result = await generateMiniMaxConceptReport({
      businessType: 'Ristorante contemporaneo',
      location: 'Milano',
      squareMeters: '120',
      projectDescription: 'locale con forte focus su esperienza serale e alta rotazione tavoli',
    });
    res.json({
      ok: true,
      source: result.source,
      preview: result.text.slice(0, 240),
      model: MINIMAX_MODEL,
      endpoint: MINIMAX_API_URL,
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err?.message || 'Errore test MiniMax',
      model: MINIMAX_MODEL,
      endpoint: MINIMAX_API_URL,
      hasKey: Boolean(MINIMAX_API_KEY),
    });
  }
});

function getBaseUrl(req) {
  // In dev con Vite proxy arriva l'Origin del browser
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.startsWith('http')) return origin.replace(/\/$/, '');

  // Fallback per deploy
  if (process.env.APP_BASE_URL) return String(process.env.APP_BASE_URL).replace(/\/$/, '');

  // Ultimo fallback
  const clientPort = process.env.PORT || 3000;
  return `http://localhost:${clientPort}`;
}

app.post('/api/stripe/create-checkout-session', async (req, res) => {
  try {
    if (!stripe) {
      return res.status(500).json({ ok: false, message: 'Stripe non configurato. Imposta STRIPE_SECRET_KEY (sk_test_... o sk_live_...).' });
    }

    const { email, clientName, businessType, location, totalPrice } = req.body || {};

    const totalExVat = Number(totalPrice || 0);
    const serverDepositIncVat = Number(
      (totalExVat * (FIXED_CLIENT_DEPOSIT_PERCENT / 100) * 1.22).toFixed(2)
    );
    const amountCents = Math.round(serverDepositIncVat * 100);
    if (!Number.isFinite(amountCents) || amountCents <= 0 || !Number.isFinite(totalExVat) || totalExVat <= 0) {
      return res.status(400).json({ ok: false, message: 'Importo acconto non valido.' });
    }

    const baseUrl = getBaseUrl(req);

    // Payment Link Stripe; il link restituito scade dopo 24 ore
    const paymentLink = await stripe.paymentLinks.create({
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'eur',
            unit_amount: amountCents,
            product_data: {
              name: 'Acconto Protocollo EMOTIVEÂ®',
              description: `Attivazione (${FIXED_CLIENT_DEPOSIT_PERCENT}% + IVA) - ${clientName || 'Cliente'}`,
            },
          },
        },
      ],
      after_completion: {
        type: 'redirect',
        redirect: {
          url: `${baseUrl}/?session_id={CHECKOUT_SESSION_ID}#success`,
        },
      },
      metadata: {
        email: typeof email === 'string' ? email : '',
        clientName: typeof clientName === 'string' ? clientName : '',
        businessType: typeof businessType === 'string' ? businessType : '',
        location: typeof location === 'string' ? location : '',
        totalPrice: String(totalPrice || ''),
        depositPercentage: String(FIXED_CLIENT_DEPOSIT_PERCENT),
      },
    });

    return res.json({ url: paymentLink.url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, message: 'Errore creazione link pagamento Stripe.' });
  }
});

app.get('/api/stripe/session-status', async (req, res) => {
  try {
    const sessionId = req.query.session_id;
    if (typeof sessionId !== 'string' || !sessionId.startsWith('cs_')) {
      return res.status(400).json({ ok: false, message: 'session_id non valido.' });
    }

    if (DRY_RUN_MODE) {
      return res.json({
        ok: true,
        id: sessionId,
        status: 'complete',
        payment_status: 'paid',
        amount_total: 0,
        currency: 'eur',
        customer_email: null,
        dry_run: true,
      });
    }

    if (!stripe) {
      return res.status(500).json({
        ok: false,
        message: 'Stripe non configurato. Imposta STRIPE_SECRET_KEY (sk_test_... o sk_live_...).',
      });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);

    res.json({
      id: session.id,
      status: session.status,
      payment_status: session.payment_status,
      amount_total: session.amount_total,
      currency: session.currency,
      customer_email: session.customer_details?.email || session.customer_email || null,
    });
  } catch (err) {
    console.error(err);
    const stripeCode = err?.code || err?.raw?.code;
    if (stripeCode === 'resource_missing' || err?.statusCode === 404) {
      return res.status(404).json({
        ok: false,
        message: 'Sessione di pagamento non trovata o scaduta. Verifica il link ricevuto via email.',
      });
    }
    res.status(500).json({ ok: false, message: 'Errore verifica sessione Stripe.' });
  }
});

app.post('/api/gmail/send-quote', async (req, res) => {
  try {
    const {
      to,
      firstName,
      lastName, 
      clientName, 
      companyName, 
      vatNumber, 
      address,
      businessType, 
      location, 
      squareMeters, 
      projectDescription,
      totalPrice,
      depositPercentage,
      depositTotal,
      remainingTotal,
      discountCode,
      referralCode
    } = req.body || {};
    
    if (typeof to !== 'string' || !to.includes('@')) {
      return res.status(400).json({ ok: false, message: 'Campo "to" non valido.' });
    }

    const iban = 'IT69J3609201600991466031460';
    
    const fullName = clientName || `${firstName || ''} ${lastName || ''}`.trim();
    const dynamicPricing = await calculateDynamicPricing({
      squareMeters,
      discountCode,
      referralCode,
      manualOverridePrice: null,
      isAdminOverride: false,
    });
    const designPrice = Number(dynamicPricing.finalPriceExVat || totalPrice || 0);
    const effectiveTotalPrice = designPrice;
    const effectiveDepositPercentage = FIXED_CLIENT_DEPOSIT_PERCENT;
    const effectiveDepositTotal = Number(
      (effectiveTotalPrice * (effectiveDepositPercentage / 100) * 1.22).toFixed(2)
    );
    const effectiveRemainingTotal = Number(
      (effectiveTotalPrice * (1 - effectiveDepositPercentage / 100) * 1.22).toFixed(2)
    );
    const referralCodeForTracking =
      dynamicPricing.appliedReferralCode ||
      (typeof referralCode === 'string' ? referralCode.trim().toUpperCase() : '');
    const businessCategories = parseBusinessCategories(businessType);
    let crmBridgeResult = null;
    const quoteNumber = nextSequenceCode('quote') || `PREV-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
    const conceptVariant = pickConceptVariant(quoteNumber);
    const subject = `[${quoteNumber}] Preventivo EMOTIVE - ${businessType || 'Nuovo Progetto'} - ${fullName}`;
    
    // Crea oggetto preventivo completo
    const preventivo = {
      id: Date.now().toString(),
      quoteNumber,
      timestamp: new Date().toISOString(),
      clientData: {
        firstName: firstName || '',
        lastName: lastName || '',
        clientName: fullName,
        email: to,
        phone: req.body.phone || '',
        companyName: companyName || '',
        vatNumber: vatNumber || '',
        address: address || ''
      },
      projectData: {
        businessType: businessType || '',
        businessCategories,
        location: location || '',
        squareMeters: squareMeters || '',
        projectDescription: projectDescription || ''
      },
      pricing: {
        totalPrice: effectiveTotalPrice,
        depositPercentage: effectiveDepositPercentage,
        depositTotal: effectiveDepositTotal,
        remainingTotal: effectiveRemainingTotal
      },
      status: 'inviato',
      sentAt: new Date().toISOString()
    };
    
    // Aggiorna il cliente EMOTIVE in Airtable
    await upsertAirtableClient({
      firstName: firstName || '',
      lastName: lastName || '',
      clientName: fullName,
      email: to,
      phone: req.body.phone || '',
      address: address || '',
      businessType: businessType || '',
      location: location || '',
      squareMeters: squareMeters || '',
      companyName: companyName || '',
      vatNumber: vatNumber || '',
      projectDescription: projectDescription || '',
      totalPrice: effectiveTotalPrice,
      quoteNumber,
    });

    const paymentLinkExpiresAt = new Date(Date.now() + PAYMENT_LINK_VALID_HOURS * 60 * 60 * 1000).toISOString();

    // Crea Payment Link Stripe; se non disponibile inviamo comunque il preventivo
    // con opzione bonifico (no hard-fail commerciale).
    let stripeUrl = '';
    if (!stripe) {
      console.warn('âš ï¸ Stripe non configurato: invio preventivo senza link pagamento Stripe.');
    } else {
      try {
        const amountCents = Math.round((effectiveDepositTotal || 0) * 100);
        const appBaseUrl = process.env.APP_BASE_URL || 'http://localhost:3002';

        const paymentLink = await runWithTimeout(
          'Creazione payment link Stripe',
          () =>
            stripe.paymentLinks.create({
              line_items: [
                {
                  quantity: 1,
                  price_data: {
                    currency: 'eur',
                    unit_amount: amountCents,
                    product_data: {
                      name: 'Acconto Protocollo EMOTIVEÂ®',
                      description: `${fullName} - ${businessType || ''} - ${location || ''}`,
                    },
                  },
                },
              ],
              after_completion: {
                type: 'redirect',
                redirect: {
                  url: `${appBaseUrl}/?session_id={CHECKOUT_SESSION_ID}#success`,
                },
              },
              metadata: {
                firstName: firstName || '',
                lastName: lastName || '',
                clientName: fullName,
                businessType: businessType || '',
                location: location || '',
                totalPrice: String(effectiveTotalPrice || ''),
              },
            }),
          STRIPE_OPERATION_TIMEOUT_MS
        );
        stripeUrl = paymentLink.url;
        console.log(`âœ… Link pagamento creato (valido ${PAYMENT_LINK_VALID_HOURS} ore): ${stripeUrl}`);
      } catch (stripeErr) {
        console.warn('âš ï¸ Impossibile creare Payment Link Stripe, continuo invio senza Stripe:', stripeErr.message);
      }
    }

    try {
      const firebaseResult = await upsertFirebaseRecord({
        app_id: preventivo.id,
        event_type: 'email_sent',
        quote_number: quoteNumber,
        lead_number: '',
        status: 'inviato',
        first_name: firstName || '',
        last_name: lastName || '',
        client_name: fullName,
        email: to,
        phone: req.body.phone || '',
        business_type: businessType || '',
        business_categories: businessCategories,
        location: location || '',
        square_meters: squareMeters || '',
        company_name: companyName || '',
        vat_number: vatNumber || '',
        address: address || '',
        project_description: projectDescription || '',
        total_price: effectiveTotalPrice || 0,
        deposit_percentage: effectiveDepositPercentage || 0,
        deposit_total: effectiveDepositTotal || 0,
        remaining_total: effectiveRemainingTotal || 0,
        pricing_rule_id: dynamicPricing.pricingRuleId || null,
        pricing_rule_name: dynamicPricing.pricingRuleName || null,
        applied_discount_code: dynamicPricing.appliedDiscountCode || null,
        applied_referral_code: referralCodeForTracking || null,
        stripe_url: stripeUrl || '',
        payment_link_expires_at: paymentLinkExpiresAt,
        source: 'send-quote',
        lead_source: 'web_form',
        funnel_step: 'quote_sent',
        notes: '',
        metadata: {
          iban,
          hasPdfAttachment: true,
          businessCategories,
          pricingRuleId: dynamicPricing.pricingRuleId,
          pricingRuleName: dynamicPricing.pricingRuleName,
          appliedDiscountCode: dynamicPricing.appliedDiscountCode,
          appliedReferralCode: referralCodeForTracking || null,
        },
        timestamp_utc: preventivo.timestamp,
      });
      if (firebaseResult?.ok) {
        console.log(`âœ… Sincronizzato con Firebase: ${preventivo.id}`);
      }
      if (referralCodeForTracking) {
        const referralResult = await createPartnerReferralAndCommission({
          referralCode: referralCodeForTracking,
          leadEmail: to,
          quoteNumber,
          preventivoAppId: preventivo.id,
          totalPriceExVat: effectiveTotalPrice,
          metadata: {
            businessType: businessType || '',
            location: location || '',
            squareMeters: squareMeters || '',
          },
        });
        if (referralResult?.ok) {
          console.log(`âœ… Referral/commissione registrati (${referralCodeForTracking})`);
          if (
            referralResult.partnerEmail &&
            referralResult.commissionId &&
            referralResult.commissionCreated
          ) {
            try {
              await sendTextEmail({
                env: process.env,
                to: referralResult.partnerEmail,
                subject: `Nuova commissione registrata - ${referralResult.partnerCode || 'PARTNER'}`,
                text:
                  `Ciao ${referralResult.partnerName || 'Partner'},\n\n` +
                  `il tuo codice referral ${referralResult.partnerCode || referralCodeForTracking} Ã¨ stato utilizzato con successo.\n` +
                  `Cliente: ${fullName}\n` +
                  `Preventivo: ${quoteNumber}\n` +
                  `Importo commissione: EUR ${Number(referralResult.commissionAmountEur || 0).toFixed(2)}\n` +
                  `Stato: pending\n\n` +
                  `Trovi lo storico completo nella dashboard partner.\n\n` +
                  `EMOTIVE`,
              });
              console.log(`âœ… Notifica email partner inviata a ${referralResult.partnerEmail}`);
            } catch (notifyErr) {
              console.warn('âš ï¸ Notifica partner non inviata:', notifyErr?.message || notifyErr);
            }
          }
          if (isValidEmail(LEAD_NOTIFICATION_EMAIL)) {
            try {
              await sendTextEmail({
                env: process.env,
                to: LEAD_NOTIFICATION_EMAIL,
                subject: `Referral attivo - Partner ${referralResult.partnerCode || referralCodeForTracking}`,
                text:
                  `Un partner e entrato nel progetto tramite referral.\n\n` +
                  `Partner: ${referralResult.partnerName || 'n/d'}\n` +
                  `Codice: ${referralResult.partnerCode || referralCodeForTracking}\n` +
                  `Email partner: ${referralResult.partnerEmail || 'n/d'}\n` +
                  `Cliente: ${fullName || 'n/d'}\n` +
                  `Preventivo: ${quoteNumber}\n` +
                  `Commissione creata: ${referralResult.commissionCreated ? 'si' : 'no'}\n` +
                  `Importo commissione: EUR ${Number(referralResult.commissionAmountEur || 0).toFixed(2)}\n` +
                  `Stato: pending\n\n` +
                  `Evento tracciato su Firebase.`,
              });
              console.log(`âœ… Notifica referral admin inviata a ${LEAD_NOTIFICATION_EMAIL}`);
            } catch (adminNotifyErr) {
              console.warn('âš ï¸ Notifica referral admin non inviata:', adminNotifyErr?.message || adminNotifyErr);
            }
          }
        }
      }
    } catch (firebaseErr) {
      console.warn('âš ï¸ Errore sincronizzazione Firebase (send-quote):', firebaseErr.message);
    }

    try {
      crmBridgeResult = await ensureCrmClientAndPracticeFromLead({
        leadNumber: '',
        referenceCode: quoteNumber,
        fullName,
        email: to,
        phone: req.body.phone || '',
        companyName,
        vatNumber,
        location,
        businessType,
        squareMeters,
        totalPrice: effectiveTotalPrice,
        depositTotal: effectiveDepositTotal,
        createPractice: true,
        source: 'preventivatore_send_quote',
      });
      if (crmBridgeResult?.ok) {
        console.log(`âœ… Bridge CRM preventivo completato: practice ${crmBridgeResult.practiceId} (${crmBridgeResult.referenceCode})`);
      }
    } catch (crmBridgeErr) {
      console.warn('âš ï¸ Errore bridge CRM (send-quote):', crmBridgeErr?.message || crmBridgeErr);
    }

    try {
      const airtableSync = await upsertAirtableClient({
        firstName: firstName || '',
        lastName: lastName || '',
        clientName: fullName,
        email: to,
        phone: req.body.phone || '',
        address: address || '',
        businessType: businessType || '',
        location: location || '',
        squareMeters: squareMeters || '',
        companyName: companyName || '',
        vatNumber: vatNumber || '',
        projectDescription: projectDescription || '',
        totalPrice: effectiveTotalPrice,
        quoteNumber,
      });
      if (airtableSync?.id) {
        console.log(`Ã¢Å“â€¦ Preventivo associato al cliente Airtable: ${airtableSync.id}`);
      }
    } catch (airtableErr) {
      console.warn('Ã¢Å¡Â Ã¯Â¸Â Errore sync Airtable (send-quote):', airtableErr?.message || airtableErr);
    }

    const conceptResult = await generateConceptReport({
      clientName: fullName,
      businessType,
      location,
      squareMeters,
      projectDescription,
      variant: conceptVariant,
    });
    const conceptReportText = sanitizeConceptReport(conceptResult.text, fullName, businessType);
    if (String(conceptResult.source || '').startsWith('fallback')) {
      console.log(`â„¹ï¸ Relazione concept fallback usata (${conceptResult.source}, ${conceptVariant})`);
    } else {
      console.log(`âœ… Relazione concept generata (${conceptResult.source}, ${conceptVariant})`);
    }

    // Genera HTML email stile sito web moderno
    const htmlEmail = generateQuoteHTML({
      clientName: fullName,
      companyName,
      vatNumber,
      address,
      businessType,
      location,
      squareMeters,
      projectDescription,
      totalPrice: effectiveTotalPrice,
      depositPercentage: effectiveDepositPercentage,
      depositTotal: effectiveDepositTotal,
      remainingTotal: effectiveRemainingTotal,
      iban,
      stripeUrl,
      conceptReport: conceptReportText,
      websiteShowcaseIncludedInPhaseB: true,
    });

    // Genera PDF con encoding corretto
    console.log('Generazione PDF in corso...');
    let pdfBuffer = null;
    const deliveryWarnings = [];
    try {
      pdfBuffer = DRY_RUN_MODE
        ? Buffer.from(`DRY RUN PDF\nPreventivo: ${quoteNumber}\nCliente: ${fullName}\n`)
        : await runWithTimeout(
            'Generazione PDF preventivo',
            () =>
              generateQuotePDF({
                clientName: fullName,
                companyName,
                vatNumber,
                address,
                businessType,
                location,
                squareMeters,
                projectDescription,
                totalPrice: effectiveTotalPrice,
                depositPercentage: effectiveDepositPercentage,
                depositTotal: effectiveDepositTotal,
                remainingTotal: effectiveRemainingTotal,
                iban,
                stripeUrl,
                conceptReport: conceptReportText,
                websiteShowcaseIncludedInPhaseB: true,
              }),
            PDF_GENERATION_TIMEOUT_MS
          );
      console.log(DRY_RUN_MODE ? 'PDF dry run generato con successo' : 'PDF generato con successo');
    } catch (pdfErr) {
      const warning = `PDF non allegato: ${pdfErr?.message || 'errore generazione PDF'}`;
      deliveryWarnings.push(warning);
      console.warn('WARNING:', warning);
    }

    // Invia email HTML CON PDF allegato
    console.log(`Invio email HTML + PDF a: ${to}`);
    console.log(`Da: ${process.env.GMAIL_FROM}`);
    console.log(`Oggetto: ${subject}`);
    
    const attachments = pdfBuffer
      ? [
          {
            filename: `Preventivo_EMOTIVE_${fullName?.replace(/\s+/g, '_') || 'Cliente'}.pdf`,
            content: pdfBuffer,
            mimeType: 'application/pdf'
          }
        ]
      : [];
    let data = null;
    let deliveryStatus = 'sent';

    try {
      data = await sendHtmlEmail({
        env: process.env,
        to,
        subject,
        html: htmlEmail,
        attachments,
      });

    console.log(`âœ… Email HTML + PDF inviata! ID: ${data.id}`);
    console.log(`ðŸ“§ Controlla la casella di ${to}`);

    } catch (emailErr) {
      if (!SOFT_FAIL_QUOTE_DELIVERY) {
        throw emailErr;
      }
      deliveryStatus = 'manual_followup_required';
      const warning = `Invio automatico cliente non riuscito: ${emailErr?.message || 'errore email sconosciuto'}`;
      deliveryWarnings.push(warning);
      data = { id: `manual_followup_${Date.now()}` };
      console.warn('WARNING:', warning);
    }

    if (isValidEmail(LEAD_NOTIFICATION_EMAIL)) {
      try {
        await sendTextEmail({
          env: process.env,
          to: LEAD_NOTIFICATION_EMAIL,
          subject: `[Interno] Preventivo inviato al cliente - ${quoteNumber}`,
          text:
            `Preventivo elaborato e registrato dal sistema.\n\n` +
            `Preventivo: ${quoteNumber}\n` +
            `Cliente: ${fullName || 'n/d'}\n` +
            `Email cliente: ${to}\n` +
            `Tipologia: ${businessType || 'n/d'}\n` +
            `Localita: ${location || 'n/d'}\n` +
            `Mq: ${squareMeters || 'n/d'}\n` +
            `Totale progetto (ex IVA): EUR ${Number(effectiveTotalPrice || 0).toFixed(2)}\n` +
            `Codice referral: ${referralCodeForTracking || 'n/d'}\n` +
            `Delivery status: ${deliveryStatus}\n` +
            `Message id: ${data.id || 'n/d'}\n` +
            `${deliveryWarnings.length ? `Warning: ${deliveryWarnings.join(' | ')}\n` : ''}`,
        });
        console.log(`âœ… Notifica interna invio preventivo a ${LEAD_NOTIFICATION_EMAIL}`);
      } catch (internalErr) {
        console.warn('âš ï¸ Notifica interna post-invio preventivo non inviata:', internalErr?.message || internalErr);
      }
    }
    
    res.json({
      ok: true,
      id: data.id,
      preventivoId: preventivo.id,
      quoteNumber,
      conceptVariant,
      deliveryStatus,
      attachmentIncluded: attachments.length > 0,
      warnings: deliveryWarnings,
    });
  } catch (err) {
    console.error('Errore invio email HTML + PDF:', err);
    res.status(500).json({ ok: false, message: err?.message || 'Errore invio Gmail.' });
  }
});

// Endpoint per salvare i lead nel database
app.post('/api/leads/save', async (req, res) => {
  try {
    let crmBridgeResult = null;
    const { 
      firstName,
      lastName,
      clientName, 
      email, 
      phone, 
      businessType, 
      location, 
      squareMeters, 
      companyName, 
      vatNumber,
      address,
      totalPrice,
      depositPercentage,
      projectDescription,
      discountCode,
      referralCode,
      formatId,
      formatName,
      attribution
    } = req.body || {};
    
    // Validazione minima
    if (typeof email !== 'string' || !email.includes('@')) {
      return res.status(400).json({ ok: false, message: 'Email non valida.' });
    }
    
    const dynamicPricing = await calculateDynamicPricing({
      squareMeters,
      discountCode,
      referralCode,
      manualOverridePrice: null,
      isAdminOverride: false,
    });
    const referralCodeForTracking =
      dynamicPricing.appliedReferralCode ||
      (typeof referralCode === 'string' ? referralCode.trim().toUpperCase() : '');
    const effectiveTotalPrice = Number(dynamicPricing.finalPriceExVat || totalPrice || 0);
    const effectiveDepositPercentage = FIXED_CLIENT_DEPOSIT_PERCENT;
    const depositBase = effectiveTotalPrice * (effectiveDepositPercentage / 100);
    const depositVat = depositBase * 0.22;
    const depositTotal = depositBase + depositVat;
    
    const fullName = clientName || `${firstName || ''} ${lastName || ''}`.trim();
    const businessCategories = parseBusinessCategories(businessType);
    
    const leadNumber = nextSequenceCode('lead') || `LEAD-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
    const newLead = {
      id: Date.now().toString(),
      leadNumber,
      timestamp: new Date().toISOString(),
      firstName: firstName || '',
      lastName: lastName || '',
      clientName: fullName,
      email,
      phone: phone || '',
      businessType: businessType || '',
      businessCategories,
      location: location || '',
      squareMeters: squareMeters || '',
      companyName: companyName || '',
      vatNumber: vatNumber || '',
      address: address || '',
      projectDescription: projectDescription || '',
      formatId: typeof formatId === 'string' ? formatId.trim().slice(0, 80) : '',
      formatName: typeof formatName === 'string' ? formatName.trim().slice(0, 80) : '',
      attribution: sanitizeAttribution(attribution),
      totalPrice: effectiveTotalPrice,
      depositPercentage: effectiveDepositPercentage,
      depositTotal: depositTotal,
      status: 'pending' // pending, contacted, converted, lost
    };
    
    // Salva in Airtable
    const airtableSync = await upsertAirtableClient({
      firstName: firstName || '',
      lastName: lastName || '',
      clientName: fullName,
      email,
      phone: phone || '',
      address: address || '',
      businessType: businessType || '',
      location: location || '',
      squareMeters: squareMeters || '',
      companyName: companyName || '',
      vatNumber: vatNumber || '',
      projectDescription: projectDescription || '',
      totalPrice: effectiveTotalPrice,
      leadNumber: newLead.leadNumber || leadNumber,
    });
    const airtableId = airtableSync?.id || null;

    try {
      const firebaseResult = await upsertFirebaseRecord({
        app_id: newLead.id,
        event_type: 'lead_saved',
        quote_number: '',
        lead_number: newLead.leadNumber || leadNumber,
        status: newLead.status,
        first_name: firstName || '',
        last_name: lastName || '',
        client_name: fullName,
        email,
        phone: phone || '',
        business_type: businessType || '',
        business_categories: businessCategories,
        location: location || '',
        square_meters: squareMeters || '',
        company_name: companyName || '',
        vat_number: vatNumber || '',
        address: address || '',
        project_description: projectDescription || '',
        total_price: effectiveTotalPrice || 0,
        deposit_percentage: effectiveDepositPercentage || 30,
        deposit_total: depositTotal || 0,
        remaining_total: 0,
        pricing_rule_id: dynamicPricing.pricingRuleId || null,
        pricing_rule_name: dynamicPricing.pricingRuleName || null,
        applied_discount_code: dynamicPricing.appliedDiscountCode || null,
        applied_referral_code: referralCodeForTracking || null,
        stripe_url: '',
        payment_link_expires_at: null,
        source: 'lead-save',
        lead_source: 'web_form',
        funnel_step: 'lead_created',
        formatId: typeof formatId === 'string' ? formatId.trim().slice(0, 80) : '',
        format_id: typeof formatId === 'string' ? formatId.trim().slice(0, 80) : '',
        notes: '',
        metadata: {
          airtableId: airtableId || null,
          businessCategories,
          pricingRuleId: dynamicPricing.pricingRuleId,
          pricingRuleName: dynamicPricing.pricingRuleName,
          appliedDiscountCode: dynamicPricing.appliedDiscountCode,
          appliedReferralCode: referralCodeForTracking || null,
        },
        timestamp_utc: newLead.timestamp,
      });
      if (firebaseResult?.ok) {
        console.log(`âœ… Lead sincronizzato con Firebase: ${newLead.id}`);
      }
    } catch (firebaseErr) {
      console.warn('âš ï¸ Errore sincronizzazione Firebase (lead-save):', firebaseErr.message);
    }

    try {
      crmBridgeResult = await ensureCrmClientAndPracticeFromLead({
        leadNumber: newLead.leadNumber || leadNumber,
        fullName,
        email,
        phone,
        companyName,
        vatNumber,
        location,
        businessType,
        squareMeters,
        totalPrice: effectiveTotalPrice,
        depositTotal,
        createPractice: false,
        source: 'preventivatore_lead_save',
      });
      if (crmBridgeResult?.ok) {
        console.log(`âœ… Bridge CRM lead allineato: client ${crmBridgeResult.clientId}`);
      }
    } catch (crmBridgeErr) {
      console.warn('âš ï¸ Errore bridge automatico verso CRM:', crmBridgeErr?.message || crmBridgeErr);
    }

    if (isValidEmail(LEAD_NOTIFICATION_EMAIL)) {
      try {
        await sendTextEmail({
          env: process.env,
          to: LEAD_NOTIFICATION_EMAIL,
          subject: `Nuova richiesta preventivo - ${newLead.leadNumber || leadNumber}`,
          text:
            `Nuova richiesta preventivo ricevuta.\n\n` +
            `Lead: ${newLead.leadNumber || leadNumber}\n` +
            `Cliente: ${fullName || 'n/d'}\n` +
            `Email: ${email}\n` +
            `Telefono: ${phone || 'n/d'}\n` +
            `Tipologia: ${businessType || 'n/d'}\n` +
            `Localita: ${location || 'n/d'}\n` +
            `Mq: ${squareMeters || 'n/d'}\n` +
            `Prezzo progetto (ex IVA): EUR ${Number(effectiveTotalPrice || 0).toFixed(2)}\n` +
            `Acconto (%): ${Number(effectiveDepositPercentage || 30).toFixed(0)}\n` +
            `Codice sconto: ${dynamicPricing.appliedDiscountCode || 'n/d'}\n` +
            `Codice referral: ${referralCodeForTracking || 'n/d'}\n\n` +
            `I dati sono stati inviati a Firebase e Airtable.`,
        });
      } catch (notifyErr) {
        console.warn('âš ï¸ Notifica nuovo lead non inviata:', notifyErr?.message || notifyErr);
      }
    }
    
    console.log(`âœ… Lead salvato: ${fullName} (${email})`);
    if (airtableId) {
      console.log(`âœ… Sincronizzato con Airtable ID: ${airtableId}`);
    }
    
    res.json({
      ok: true,
      leadId: newLead.id,
      leadNumber: newLead.leadNumber || leadNumber,
      airtableId,
      crmBridge: crmBridgeResult,
    });
  } catch (err) {
    console.error('Errore salvataggio lead:', err);
    res.status(500).json({ ok: false, message: 'Errore salvataggio lead.' });
  }
});

// ---------------------------------------------------------------- Format Factory
require('./format-factory-routes.cjs')(app, {
  isAdminAuthorized,
  DRY_RUN_MODE,
  getFirebaseDb,
  firebaseSelect,
  FIREBASE_QUOTES_COLLECTION,
});

function sanitizeAttribution(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const clip = (value) => String(value || '').trim().slice(0, 80);
  return {
    utm_source: clip(src.utm_source),
    utm_medium: clip(src.utm_medium),
    utm_campaign: clip(src.utm_campaign),
    utm_content: clip(src.utm_content),
  };
}

const CONVERSION_TYPES = new Set(['visit', 'quote_started', 'quote_completed', 'lead_acquired']);
const CONVERSION_COLLECTION = 'emotive_conversion_events';

app.post('/api/conversions/event', async (req, res) => {
  try {
    if (FIREBASE_PROJECT_ID !== 'emotive-main') {
      return res.status(503).json({ ok: false, measured: false, message: 'Conversioni non configurate sul progetto emotive-main.' });
    }
    const type = String(req.body?.type || '');
    if (!CONVERSION_TYPES.has(type)) {
      return res.status(400).json({ ok: false, message: 'Tipo evento non valido.' });
    }
    const eventId = String(req.body?.event_id || '').trim().slice(0, 180);
    if (!eventId) {
      return res.status(400).json({ ok: false, message: 'event_id obbligatorio.' });
    }
    const attr = sanitizeAttribution(req.body || {});
    const doc = {
      type,
      event_id: eventId,
      session_hash: String(req.body?.session_id || '').slice(0, 80),
      utm_source: attr.utm_source,
      utm_medium: attr.utm_medium,
      utm_campaign: attr.utm_campaign,
      utm_content: attr.utm_content,
      format_name: String(req.body?.format_name || '').trim().slice(0, 80),
      format_id: String(req.body?.format_id || '').trim().slice(0, 80),
      created_at: new Date().toISOString(),
    };
    const ref = getFirebaseDb().collection(CONVERSION_COLLECTION).doc(eventId.replace(/[^\w.:-]/g, '_'));
    const existing = await ref.get();
    if (!existing.exists) {
      await ref.set(doc);
    }
    return res.json({ ok: true, deduplicated: existing.exists });
  } catch (error) {
    return res.status(503).json({ ok: false, measured: false, message: 'Evento conversione non registrato.' });
  }
});

app.get('/api/conversions/summary', async (req, res) => {
  try {
    if (FIREBASE_PROJECT_ID !== 'emotive-main') {
      return res.status(503).json({ ok: false, measured: false, message: 'Conversioni non configurate sul progetto emotive-main.' });
    }
    const snap = await getFirebaseDb().collection(CONVERSION_COLLECTION).limit(2000).get();
    const counts = { visit: 0, quote_started: 0, quote_completed: 0, lead_acquired: 0 };
    const by_content = {};
    const by_channel = {};
    const by_format = {};
    snap.forEach((doc) => {
      const row = doc.data() || {};
      const type = String(row.type || '');
      if (counts[type] !== undefined) counts[type] += 1;
      const content = String(row.utm_content || 'non_attribuito');
      const channel = String(row.utm_source || 'non_attribuito');
      const format = String(row.format_name || row.format_id || 'non_attribuito');
      by_content[content] = by_content[content] || { visit: 0, quote_started: 0, quote_completed: 0, lead_acquired: 0 };
      by_channel[channel] = by_channel[channel] || { visit: 0, quote_started: 0, quote_completed: 0, lead_acquired: 0 };
      by_format[format] = by_format[format] || { visit: 0, quote_started: 0, quote_completed: 0, lead_acquired: 0 };
      if (counts[type] !== undefined) {
        by_content[content][type] += 1;
        by_channel[channel][type] += 1;
        by_format[format][type] += 1;
      }
    });
    return res.json({
      ok: true,
      measured: true,
      counts,
      by_content,
      by_channel,
      by_format,
      privacy: { first_party_only: true, pii: false },
    });
  } catch (error) {
    return res.status(503).json({ ok: false, measured: false, message: 'Riepilogo conversioni non disponibile.' });
  }
});

// ---------------------------------------------------------------- API fallback
// Ogni rotta /api deve rispondere JSON: mai HTML (index.html) o body vuoto.
app.use('/api', (req, res) => {
  res.status(404).json({
    ok: false,
    error: 'not_found',
    message: `Endpoint API non trovato: ${req.method} ${req.originalUrl}`,
  });
});

// Error handler JSON (evita HTML di default di Express)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  console.error('Errore non gestito API:', err?.message || err);
  if (res.headersSent) return;
  res.status(500).json({
    ok: false,
    error: 'internal_error',
    message: err?.message || 'Errore interno del server.',
  });
});

if (process.env.START_SERVER !== 'false') {
  app.listen(port, () => {
    console.log(`Stripe server listening on http://localhost:${port}`);
  });
}

module.exports = app;
