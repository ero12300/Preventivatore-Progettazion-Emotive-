'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../server/pdf-generator.cjs'),'utf8');
const fixture={exports:{}};
vm.runInNewContext(source,{module:fixture,require:()=>({}),process:{env:{}}});
const {generateQuoteHTML}=fixture.exports;
const quote={quoteNumber:'PREV-2026-259011',clientName:'TEST NON CONTATTARE',businessType:'Ristorante',squareMeters:120,totalPrice:1050,pricingBaseExVat:1050,depositTotal:384.30,remainingTotal:896.70};
test('no code, no fabricated discount or inflated comparison price',()=>{
 for(const options of [{},{print:true}]){
  const html=generateQuoteHTML(quote,options);
  assert.doesNotMatch(html,/-33%|1[.\u00a0 ]?575[,.]|offerta scontata/i);
  assert.match(html,/1[.\u00a0 ]?050,00/);
  assert.match(html,/384,30/);
  assert.match(html,/Causale:<\/strong> Attivazione PREV-2026-259011/);
 }
});
test('only canonical applied code and lower final amount show actual discount',()=>{
 const discounted={...quote,totalPrice:945,depositTotal:345.87,remainingTotal:807.03};
 const html=generateQuoteHTML({...discounted,appliedDiscountCode:'FIXTURE'});
 assert.match(html,/-10%/);
 assert.match(html,/1[.\u00a0 ]?050,00/);
 assert.match(html,/945,00/);
 assert.doesNotMatch(generateQuoteHTML(discounted),/-10%/);
 assert.doesNotMatch(generateQuoteHTML({...quote,appliedDiscountCode:'FIXTURE'}),/-0%|-33%/);
});
test('referral discount shows only actual monetary reduction',()=>{
 assert.match(generateQuoteHTML({...quote,totalPrice:997.5,appliedReferralCode:'FIXTURE'}),/-5%/);
});
