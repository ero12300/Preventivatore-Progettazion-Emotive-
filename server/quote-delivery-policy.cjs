'use strict';
// A timeout or network interruption can mean the provider accepted the message.
// Only explicit pre-send authentication rejection allows an existing fallback.
function canFallbackAfterGmailError(error) {
 const status = Number(error?.response?.status || error?.status || error?.code);
 const grant = String(error?.response?.data?.error || '');
 return status === 401 || grant === 'invalid_grant' ||
   /^(?:invalid_grant|invalid_client)(?::|$)/i.test(String(error?.message || ''));
}
function requireMessageId(result) {
 if (typeof result?.id !== 'string' || !result.id.trim() || /^manual_followup_|^resend_\d+$/i.test(result.id))
   throw new Error('EMAIL_PROVIDER_CONFIRMATION_MISSING');
 return result;
}
function validateQuotePdf(buffer, dryRun = false) {
 if (!buffer || !buffer.length) return false;
 return dryRun || (Buffer.from(buffer).subarray(0,5).toString() === '%PDF-' && Buffer.from(buffer).subarray(-1024).toString('latin1').includes('%%EOF'));
}
function quoteEmailSubject(quoteNumber, businessType, clientName) {
 const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
 return '[' + clean(quoteNumber,24) + '] Preventivo EMOTIVE - ' + (clean(businessType,110)||'Nuovo progetto') + ' - ' + clean(clientName,100);
}
function dedicatedStripeUrl(value) {
 try {
  const url = new URL(value);
  return url.protocol === 'https:' && ['buy.stripe.com','checkout.stripe.com'].includes(url.hostname) &&
   !url.username && !url.password && !url.port ? url.href : '';
 } catch { return ''; }
}
module.exports = {canFallbackAfterGmailError,requireMessageId,validateQuotePdf,quoteEmailSubject,dedicatedStripeUrl};
