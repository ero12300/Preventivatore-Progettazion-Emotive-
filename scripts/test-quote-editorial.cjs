const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generateQuoteHTML, generateQuotePDF } = require('../server/pdf-generator.cjs');
const puppeteer = require('puppeteer');
const puppeteerCore = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const fixture = {
  quoteNumber: 'PREV-2026-000001',
  clientName: 'Cliente Dimostrativo',
  companyName: 'Esempio Studio',
  vatNumber: '00000000000',
  address: 'Indirizzo dimostrativo',
  businessType: 'Ristorante Fine Dining',
  location: 'Messina',
  squareMeters: 120,
  projectDescription: 'ESEMPIO DI COLLAUDO. Progettazione completa di una sala ristorante con bancone bar, cucina professionale, illuminazione e arredamento su misura.',
  conceptReport: 'ESEMPIO DI COLLAUDO. Il concept propone materiali naturali, illuminazione calda, una distribuzione funzionale degli spazi e un percorso coerente con il posizionamento commerciale.',
  totalPrice: 1050, depositPercentage: 30, depositTotal: 384.30, remainingTotal: 896.70,
  iban: 'IBAN DIMOSTRATIVO NON VALIDO',
  stripeUrl: 'https://example.com/checkout-demo',
  whatsappUrl: 'https://example.com/contact-demo',
  phoneNumber: '0000000000',
  websiteEmotive: 'https://example.com/emotive-demo',
  websiteBoncordo: 'https://example.com/boncordo-demo',
  calendarUrl: 'https://example.com/calendar-demo',
};
const fixedNow = Date.now();
const originalNow = Date.now;
Date.now = () => fixedNow;
function stripSkin(html) {
  return html.replace(/<style id="emotive-editorial-v3">[\s\S]*?<\/style>/, '');
}
function canonicalEmail(html) {
  return stripSkin(html)
    .replace('class="emotive-mail-outer" style="padding: 40px 20px;"', 'style="padding: 40px 20px;"')
    .replace('width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" class="emotive-mail-frame" style="width: 100%; max-width: 700px;"',
      'width="700" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width: 700px;"');
}
function pdfPages(buffer) {
  return (Buffer.from(buffer).toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
}
async function inspectEmail(html) {
  const browser = process.env.VERCEL
    ? await puppeteerCore.launch({args:chromium.args, defaultViewport:chromium.defaultViewport, executablePath:await chromium.executablePath(),headless:true})
    : await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-setuid-sandbox']});
  try {
    const page = await browser.newPage();
    for (const width of [390, 768]) {
      await page.setViewport({width,height:844,deviceScaleFactor:1});
      await page.setContent(html,{waitUntil:'domcontentloaded'});
      const bounds = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        text: document.body.innerText,
        links: Array.from(document.querySelectorAll('a[href]')).map(a=>a.getAttribute('href'))
      }));
      assert.ok(bounds.scroll <= width + 2, 'Email overflow at '+width+': '+bounds.scroll);
      assert.ok(bounds.text.includes('Cliente Dimostrativo') && /politiche di revisione/i.test(bounds.text), 'Missing email content');
      assert.ok(bounds.links.includes(fixture.stripeUrl), 'Missing checkout link');
      console.log('PASS email viewport '+width+'px; no horizontal overflow');
    }
  } finally { await browser.close(); }
}

(async()=>{
  const legacyHTML=generateQuoteHTML(fixture,{legacy:true});
  const email=generateQuoteHTML(fixture);
  assert.equal(canonicalEmail(email),legacyHTML,'Email changed original markup, text or links beyond style');
  assert.equal(stripSkin(generateQuoteHTML(fixture,{print:true})),legacyHTML,'Print markup or content changed');
  console.log('PASS original template content, amounts, links and print markup unchanged');
  await inspectEmail(email);
  let samplePDF;
  for (const [label,data] of [
    ['standard',fixture],
    ['long-concept',{...fixture,conceptReport:fixture.conceptReport.repeat(5),projectDescription:fixture.projectDescription.repeat(3)}]
  ]) {
    const previous=Buffer.from(await generateQuotePDF(data,{legacy:true}));
    const revised=Buffer.from(await generateQuotePDF(data));
    assert.equal(previous.subarray(0,5).toString(),'%PDF-');
    assert.equal(revised.subarray(0,5).toString(),'%PDF-');
    const before=pdfPages(previous),after=pdfPages(revised);
    assert.ok(before>=2 && revised.length>50000,'Invalid PDF');
    assert.equal(after,before,'Page count changed for '+label);
    console.log('PASS PDF '+label+': '+before+' → '+after+' pages, '+Math.round(revised.length/1024)+' KB');
    if(label==='standard') samplePDF=revised;
  }
  // Preview-only artifacts contain explicit fictional data; never generated for production.
  if(process.env.VERCEL_ENV==='preview' && ['style/quote-editorial-20261214','release/emotive-v3-20261215'].includes(process.env.VERCEL_GIT_COMMIT_REF)){
    const dir=path.join(__dirname,'..','public','_style-review');
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'email.html'),email);
    fs.writeFileSync(path.join(dir,'preventivo.pdf'),samplePDF);
    console.log('PASS preview-only fictional email and PDF created');
  }
  console.log('PASS editorial regression suite');
})().catch(err=>{console.error(err.message);process.exitCode=1;}).finally(()=>{Date.now=originalNow;});
