'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveClientsTarget, encodeClientFields } = require('../server/airtable-clients-target.cjs');
const base = 'appUdRyFNW5MRb2Be';
const table = 'tbluCTTfPEiQfb92T';
test('accepts dedicated name and ID, returning stable IDs', () => {
  for (const selector of [table, 'Clienti']) assert.deepEqual(resolveClientsTarget(base, selector), {baseId:base,tableId:table});
});
test('rejects universal, wrong, and mixed destinations without fallback', () => {
  for (const [b,t] of [
    ['appqwF56qBgnfuuqi','tblGhtx64v0VylMGB'],
    ['appqwF56qBgnfuuqi','Clienti'],
    [base,'tblGhtx64v0VylMGB'],
    [base,''],
    ['',table],
    [null,null]
  ]) assert.equal(resolveClientsTarget(b,t), null);
});
test('maps Emotive fields deterministically and preserves false, notes, provenance', () => {
  assert.deepEqual(encodeClientFields({'Nome cliente':'TEST — NON CONTATTARE',Email:'test@example.com','Trigger avvio workflow':false,'Note cliente':'PREV-TEST','Origine lead':'form_web'}),{
    fldN078Y7iPvvN1iV:'TEST — NON CONTATTARE',fldFtTBzs82G3R8nx:'test@example.com',fldv34r8HxHIBlWFa:false,fldGxl5jgNIaojfVa:'PREV-TEST',fldx9CjnGyI90qYgQ:'form_web'
  });
});
test('unknown payload fields fail closed', () => {
  assert.throws(() => encodeClientFields({'Cliente / Ragione sociale':'TEST'}),/AIRTABLE_CLIENTS_UNSUPPORTED_FIELD/);
  assert.throws(() => encodeClientFields({constructor:'unexpected'}),/AIRTABLE_CLIENTS_UNSUPPORTED_FIELD/);
});
