'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {canFallbackAfterGmailError,requireMessageId,validateQuotePdf,quoteEmailSubject,dedicatedStripeUrl}=require('../server/quote-delivery-policy.cjs');
test('only explicit pre-send Gmail rejection permits fallback',()=>{
 assert.equal(canFallbackAfterGmailError(new Error('invalid_grant')),true);
 assert.equal(canFallbackAfterGmailError({response:{status:401}}),true);
 for(const err of [new Error('ETIMEDOUT'),new Error('ECONNRESET'),{response:{status:503}},new Error('EMAIL_PROVIDER_CONFIRMATION_MISSING')])assert.equal(canFallbackAfterGmailError(err),false);
});
test('a provider must confirm a real message ID',()=>{
 assert.equal(requireMessageId({id:'msg-123'}).id,'msg-123');
 for(const item of [{},{id:''},{id:'manual_followup_1'},{id:'resend_123'},null])assert.throws(()=>requireMessageId(item));
});
test('requires PDF signature and end marker in live mode',()=>{
 assert.equal(validateQuotePdf(Buffer.from('%PDF-1.7\nexample\n%%EOF\n')),true);
 assert.equal(validateQuotePdf(Buffer.from('%PDF-1.7\ntruncated')),false);
 assert.equal(validateQuotePdf(Buffer.from('HTML only')),false);
 assert.equal(validateQuotePdf(null),false);
 assert.equal(validateQuotePdf(Buffer.from('fixture'),true),true);
});
test('professional email subject keeps reference without technical labels or injected headers',()=>{
 const subject=quoteEmailSubject('PREV-2026-000001','Profumeria','Cliente\r\nDi Prova');
 assert.equal(subject,'[PREV-2026-000001] Preventivo EMOTIVE - Profumeria - Cliente Di Prova');
 assert.doesNotMatch(subject,/HTML|PDF|[\r\n]/);
});
test('accepts only HTTPS dedicated Stripe checkout links',()=>{
 assert.equal(dedicatedStripeUrl('https://buy.stripe.com/test_example'),'https://buy.stripe.com/test_example');
 for(const u of ['http://buy.stripe.com/a','https://buy.stripe.com.evil.invalid/a','https://evil.invalid','https://user@buy.stripe.com/a','javascript:alert(1)']) assert.equal(dedicatedStripeUrl(u),'');
});
