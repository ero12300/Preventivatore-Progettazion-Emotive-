'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {generateQuoteHTML}=require('../server/pdf-generator.cjs');
const q={quoteNumber:'PREV-2026-000001',clientName:'Mario & Anna',businessType:'Profumeria',location:'Messina',squareMeters:120,totalPrice:1050,pricingBaseExVat:1567.16,appliedDiscountCode:'FIXTURE',depositTotal:384.30,remainingTotal:896.70,conceptReport:"L’identità del progetto & la luce."};
test('customer text cannot inject markup or payment links',()=>{
  const injection='<img src="https://invalid.example/a" onerror="alert(1)">';
  const html=generateQuoteHTML({...q,clientName:injection,companyName:injection,vatNumber:injection,address:injection,location:injection,businessType:injection,projectDescription:'Brief dettagliato di progettazione commerciale.\n'+injection,conceptReport:injection,stripeUrl:'javascript:alert(1)'});
  assert.doesNotMatch(html,/<img|href="javascript:|<script>/i);
  assert.match(html,/&lt;img src=&quot;https:/);
  assert.match(html,/Brief dettagliato di progettazione commerciale\.<br>/);
});
test('approved graphics and contents preserved, no double escaped plain concept',()=>{
  for(const opt of [{},{print:true}]){
    const html=generateQuoteHTML({...q,stripeUrl:'https://buy.stripe.com/demo?a=1&b=2'},opt);
    assert.match(html,/background-color:#0a0a0a !important/);
    assert.match(html,/-33%/);
    assert.match(html,/Sito web vetrina del progetto/);
    assert.match(html,/Ref\. PREV-2026-000001/);
    assert.match(html,/Mario &amp; Anna/);
    assert.match(html,/progetto &amp; la luce/);
    assert.match(html,/href="https:\/\/buy\.stripe\.com\/demo\?a=1&amp;b=2"/);
    assert.doesNotMatch(html,/&amp;amp;/);
  }
});
