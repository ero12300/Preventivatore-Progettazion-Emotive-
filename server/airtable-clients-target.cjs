'use strict';
// Dedicated Emotive Clienti table. The Universal CRM uses its separate bridge.
const CLIENTS_BASE = 'appUdRyFNW5MRb2Be';
const CLIENTS_TABLE = 'tbluCTTfPEiQfb92T';
const CLIENT_FIELDS = Object.freeze({
  'Nome cliente': 'fldN078Y7iPvvN1iV',
  Email: 'fldFtTBzs82G3R8nx',
  Telefono: 'fldH79hDScrNcSCkZ',
  Indirizzo: 'fld19623KSBA0LKsF',
  'Note cliente': 'fldGxl5jgNIaojfVa',
  'Stato Cliente': 'fld3N7etKVPvEaK5j',
  'Origine lead': 'fldx9CjnGyI90qYgQ',
  'Data arrivo form': 'fldbq374OJmsszzn6',
  'Trigger avvio workflow': 'fldv34r8HxHIBlWFa',
  'Workflow avviato': 'fldNGeF0w1bX1KzDD',
});

function resolveClientsTarget(base, table) {
  if (base !== CLIENTS_BASE || (table !== 'Clienti' && table !== CLIENTS_TABLE)) {
    return null;
  }
  return { baseId: CLIENTS_BASE, tableId: CLIENTS_TABLE };
}

function encodeClientFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([field, value]) => {
    if (!Object.hasOwn(CLIENT_FIELDS, field)) throw new Error('AIRTABLE_CLIENTS_UNSUPPORTED_FIELD');
    return [CLIENT_FIELDS[field], value];
  }));
}

module.exports = { resolveClientsTarget, encodeClientFields };
