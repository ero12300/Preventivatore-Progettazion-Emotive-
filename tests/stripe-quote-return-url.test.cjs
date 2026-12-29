'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { quotePaymentReturnUrl, quoteStripeErrorDiagnostic } = require('../server/stripe-quote-return-url.cjs');
const official = 'https://preventivatore.emotivedesign.it/?session_id={CHECKOUT_SESSION_ID}#success';
test('uses the owner domain in prod and preserves the Stripe token verbatim', () => {
  for (const appBaseUrl of [undefined, 'preventivatore.emotivedesign.it', ' https://preventivatore.emotivedesign.it/ ']) {
    assert.deepEqual(quotePaymentReturnUrl({appBaseUrl,vercelEnv:'production'}), {url:official,ignoredProductionConfig:false});
  }
});
test('keeps production return on the official origin with invalid or foreign configuration', () => {
  for (const appBaseUrl of ['wrong', 'http://localhost:3002', 'https://preventivatore.emotivedesign.it.example.invalid', 'https://other.invalid/', 'https://preventivatore.emotivedesign.it/path', 'https://a@preventivatore.emotivedesign.it/', 'https://preventivatore.emotivedesign.it?custom=1']) {
    assert.deepEqual(quotePaymentReturnUrl({appBaseUrl,vercelEnv:'production'}), {url:official,ignoredProductionConfig:true});
  }
  assert.equal(quotePaymentReturnUrl({nodeEnv:'production'}).url,official);
});
test('preserves explicit HTTPS preview and local development or dry-run', () => {
  assert.equal(quotePaymentReturnUrl({appBaseUrl:'https://preview.example.invalid/',vercelEnv:'preview',nodeEnv:'production'}).url,'https://preview.example.invalid/?session_id={CHECKOUT_SESSION_ID}#success');
  assert.match(quotePaymentReturnUrl({nodeEnv:'production',dryRun:true}).url,/^http:\/\/localhost:3002\//);
  assert.match(quotePaymentReturnUrl({appBaseUrl:'http://127.0.0.1:8080',nodeEnv:'development'}).url,/^http:\/\/127\.0\.0\.1:8080\//);
});
test('rejects invalid nonproduction config and omits raw Stripe errors or URLs', () => {
  assert.throws(() => quotePaymentReturnUrl({appBaseUrl:'http://remote.invalid',vercelEnv:'preview'}),/STRIPE_QUOTE_RETURN_URL_INVALID/);
  assert.throws(() => quotePaymentReturnUrl({appBaseUrl:'broken',vercelEnv:'preview'}),/STRIPE_QUOTE_RETURN_URL_INVALID/);
  assert.deepEqual(quoteStripeErrorDiagnostic({type:'StripeInvalidRequestError',code:'url_invalid',param:'after_completion[redirect][url]',message:'customer@example.invalid'}),{type:'StripeInvalidRequestError',code:'url_invalid',param:'after_completion[redirect][url]'});
  assert.deepEqual(quoteStripeErrorDiagnostic({param:'https://foreign.invalid'}),{type:null,code:null,param:null});
});
