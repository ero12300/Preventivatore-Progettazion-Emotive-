'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../server/pdf-generator.cjs'), 'utf8');
let printHtml;
const fakeBrowser = {
  async newPage() {
    return {
      async setContent(html) { printHtml = html; },
      async pdf() { return Buffer.from('mock PDF'); },
    };
  },
  async close() {},
};
const fixture = { exports: {} };
vm.runInNewContext(source, {
  module: fixture,
  require: () => ({ launch: async () => fakeBrowser }),
  process: { env: {} },
});
const { generateQuoteHTML, generateQuotePDF } = fixture.exports;

test('canonical reference is identical in email, PDF template, and bank transfer reason', async () => {
  const data = { quoteNumber: 'PREV-2026-259011', clientName: 'TEST', businessType: 'Ristorante', squareMeters: 120, totalPrice: 1050, depositTotal: 384.30, remainingTotal:896.70 };
  const mail = generateQuoteHTML(data);
  await generateQuotePDF(data);
  for (const html of [mail, printHtml]) {
    assert.match(html, /Ref\. PREV-2026-259011/);
    assert.match(html, /Causale:<\/strong> Attivazione PREV-2026-259011 - TEST/);
    assert.doesNotMatch(html, /Ref\. EM[0-9]/);
  }
  assert.match(printHtml,/size: A4/);
});
test('unassigned or malformed references show intentional placeholder and no bank reason', () => {
  for (const quoteNumber of [undefined, 'EM123', '<script>']) {
    const html = generateQuoteHTML({ quoteNumber, clientName:'TEST', businessType:'Ristorante', squareMeters:120, totalPrice:1050, depositTotal:384.30, remainingTotal:896.70 });
    assert.match(html,/Ref\. In preparazione/);
    assert.doesNotMatch(html,/Causale:|<script>/);
  }
});
