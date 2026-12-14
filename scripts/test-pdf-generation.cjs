#!/usr/bin/env node
/**
 * P0 — Collaudo REALE della generazione PDF (nessuna email, nessun invio).
 *
 * Usa lo stesso codice di produzione (server/pdf-generator.cjs) e verifica che
 * il buffer prodotto sia un PDF valido, con più pagine e peso plausibile.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { generateQuotePDF, generateQuoteHTML } = require(path.join(ROOT, 'server', 'pdf-generator.cjs'));

const sample = {
  clientName: 'Mario Rossi',
  companyName: 'Rossi Srl',
  vatNumber: '01234567890',
  address: 'Via Roma 1, Messina',
  businessType: 'Ristorante',
  location: 'Messina',
  squareMeters: 120,
  projectDescription:
    'Ristrutturazione completa della sala ristorante con nuova area bar, illuminazione su misura e 80 coperti.',
  totalPrice: 945,
  depositPercentage: 30,
  depositTotal: 345.87,
  remainingTotal: 807.03,
  iban: 'IT69J3609201600991466031460',
  stripeUrl: 'https://preventivatore.emotivedesign.it/#success',
  conceptReport:
    'Il concept proposto valorizza la luce naturale e i materiali caldi, con un percorso di ingresso che guida il cliente verso il bancone bar.',
  websiteShowcaseIncludedInPhaseB: true,
};

function countPages(buffer) {
  const text = buffer.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page[^s]/g);
  return matches ? matches.length : 0;
}

(async () => {
  const checks = [];
  const push = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  };

  try {
    // 1) HTML del preventivo (usato anche per l'email)
    const html = generateQuoteHTML(sample);
    push('HTML preventivo generato', typeof html === 'string' && html.length > 20000, `${html.length} caratteri`);
    push('HTML contiene prezzo e acconto', /945/.test(html) && /345/.test(html), 'importi presenti');
    push('HTML contiene relazione concept', /concept|Concept/.test(html), 'sezione concept presente');

    // 2) PDF reale via Chromium
    const started = Date.now();
    const rawPdf = await generateQuotePDF(sample);
    const elapsed = Date.now() - started;
    const buffer = Buffer.isBuffer(rawPdf) ? rawPdf : Buffer.from(rawPdf);

    const isBuffer = Buffer.isBuffer(buffer);
    const header = isBuffer ? buffer.subarray(0, 5).toString('latin1') : '';
    const pages = isBuffer ? countPages(buffer) : 0;

    push('PDF generato dal motore reale', isBuffer && buffer.length > 50000, isBuffer ? `${Math.round(buffer.length / 1024)} KB in ${elapsed} ms` : 'nessun buffer');
    push('PDF con header valido', header === '%PDF-', header || 'header assente');
    push('PDF con più pagine', pages >= 2, `${pages} pagine`);

    const outDir = path.join(ROOT, '.tmp-esbuild');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'p0-pdf-sample.pdf');
    if (isBuffer) fs.writeFileSync(outFile, buffer);
    push('PDF salvato per ispezione manuale', fs.existsSync(outFile), outFile);
  } catch (err) {
    push('generazione PDF', false, err?.message || String(err));
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== PDF: ${checks.length - failed.length}/${checks.length} test superati ===`);
  process.exit(failed.length ? 1 : 0);
})();
