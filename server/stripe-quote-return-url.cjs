'use strict';
const OFFICIAL_ORIGIN = 'https://preventivatore.emotivedesign.it';
const TEMPLATE = '/?session_id={CHECKOUT_SESSION_ID}#success';

function quotePaymentReturnUrl({ appBaseUrl, vercelEnv, nodeEnv, dryRun = false } = {}) {
  const raw = typeof appBaseUrl === 'string' ? appBaseUrl.trim() : '';
  const production = vercelEnv === 'production' || (!vercelEnv && nodeEnv === 'production' && !dryRun);
  if (production) {
    // Do not accept request headers, paths, subdomains, credentials or arbitrary origins.
    const expected = /^(?:https:\/\/)?preventivatore\.emotivedesign\.it\/?$/i;
    return {
      url: OFFICIAL_ORIGIN + TEMPLATE,
      ignoredProductionConfig: Boolean(raw && !expected.test(raw)),
    };
  }
  if (!raw) return { url: 'http://localhost:3002' + TEMPLATE, ignoredProductionConfig: false };
  let target;
  try { target = new URL(raw); } catch { throw new Error('STRIPE_QUOTE_RETURN_URL_INVALID'); }
  const loopback = target.hostname === 'localhost' || target.hostname === '127.0.0.1' || target.hostname === '[::1]';
  if (!/^https?:\/\//i.test(raw) || target.username || target.password || target.search || target.hash ||
      target.pathname !== '/' || !(target.protocol === 'https:' || (target.protocol === 'http:' && loopback))) {
    throw new Error('STRIPE_QUOTE_RETURN_URL_INVALID');
  }
  return { url: target.origin + TEMPLATE, ignoredProductionConfig: false };
}

function quoteStripeErrorDiagnostic(err) {
  function safe(value) {
    return typeof value === 'string' && /^[a-zA-Z0-9_\[\].-]{1,120}$/.test(value) ? value : null;
  }
  return { type: safe(err?.type), code: safe(err?.code), param: safe(err?.param) };
}
module.exports = { quotePaymentReturnUrl, quoteStripeErrorDiagnostic };
