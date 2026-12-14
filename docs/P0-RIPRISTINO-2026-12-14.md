# P0 — Ripristino Preventivatore EMOTIVE (14/12/2026)

Ticket: https://github.com/ero12300/Preventivatore-Progettazion-Emotive-/issues/2
Dominio: https://preventivatore.emotivedesign.it
Progetto Vercel: `emotive-preventivatore-progettazione` (team `eros-projects-1943e19f`)

## 1. Diagnosi (cause reali, non ipotesi)

### 1.1 Sorgente divergente
La produzione era stata pubblicata via Vercel CLI da una cartella locale **non versionata**
(`preventivatore-emotive`, deploy `dpl_45K5GgcGGXeecD5ceMXRa2K87str` del 18/11/2026 02:09).
Prova: il sorgente del deployment contiene `.tmp-esbuild/node-compile-cache/v24.15.0-…`,
cioè la cache del Node locale, e i file non esistono nel branch `main` di GitHub.

Conseguenze:
- `main` non conteneva l'integrazione Firebase/CRM (`package.json` senza `firebase-admin`,
  `lib/firebase.ts`, `lib/crm-auth.ts`, `pages/InternalPortal.tsx`, `firebase.json`, regole).
- La cartella pubblicata era **incompleta**: mancavano `server/gmail.cjs`,
  `server/pdf-generator.cjs`, `server/gmail-auth.cjs`, `scripts/check-required-env.cjs`.
  Il server richiede quei moduli all'avvio (righe 9-10 di `server/index.cjs`).

### 1.2 Crash `ERR_REQUIRE_ESM` (jose ↔ jwks-rsa)
Catena di dipendenze installata in produzione:

```
firebase-admin@14.1.0 → jwks-rsa@4.1.0 → jose@6.2.3
```

- `jwks-rsa/src/utils.js` fa `require('jose')` (CommonJS).
- `jose@6` è ESM-only: il suo `exports` espone solo la condizione `default`
  (`./dist/webapi/index.js`, `"type": "module"`), senza condizione `require`.
- Su Node 24 il `require()` di `jose` lancia `ERR_REQUIRE_ESM` al caricamento di
  `firebase-admin/auth`, cioè prima di qualsiasi risposta HTTP.
- Risultato: `FUNCTION_INVOCATION_FAILED` (HTTP 500) su **tutte** le rotte `/api`.

### 1.3 Routing `/api` che restituiva HTML
`vercel.json` instradava endpoint a file `.mjs` inesistenti:

```json
{ "src": "/api/pricing/rules", "dest": "/api/pricing/rules.mjs" }   // file assente
```

Con destinazione inesistente Vercel cadeva sul fallback `/(.*) → /index.html`:
`GET /api/pricing/rules` rispondeva **200 text/html**. Il frontend faceva
`response.json()` su HTML → `Unexpected end of JSON input` (il bug del pulsante
"Prosegui – Dati cliente").

## 2. Correzioni applicate

| # | File | Modifica |
|---|------|----------|
| 1 | `package.json` | `firebase-admin` fissato a `13.10.0` (usa `jwks-rsa@^3.1.0` → `jose@4.15.x`, CJS + ESM) |
| 2 | `package.json` | `overrides`: `jwks-rsa@3.2.2`, `jose@4.15.7` (blocca regressioni future) |
| 3 | `package.json` | `engines.node: 24.x`, script `test:p0-api`, `test:p0-pdf`, `test:p0-e2e` |
| 4 | `vercel.json` | Rimossi i route verso `.mjs` inesistenti; tutto `/api/(.*) → api/index.mjs`, salvo `/api/projects/showcase → api/projects/showcase.mjs`; `functions` con memoria/durata |
| 5 | `server/index.cjs` | Fallback JSON 404 per `/api/*` ed error handler JSON (mai HTML/vuoto) |
| 6 | `server/index.cjs` | `session-status` in dry-run simulato; errori Stripe/Gmail/lead in JSON |
| 7 | `server/index.cjs` | `showcase` in dry-run restituisce 9 progetti simulati (in produzione resta Firebase) |
| 8 | `server/index.cjs` | `/api/debug/pdf-selftest` protetto da secret per collaudare Chromium nel runtime |
| 9 | `server/index.cjs` | `/api/firebase/test` e `/api/minimax/test` protetti; rimossa rotta duplicata |
| 10 | `lib/api.ts` (nuovo) | Helper `readJsonOrThrow`: gestisce HTML/body vuoto con messaggio chiaro, senza inventare prezzi |
| 11 | `pages/*.tsx`, `App.tsx` | Tutte le chiamate API usano l'helper; errori mostrati correttamente |
| 12 | `tsconfig.json` | `include/exclude` espliciti (fuori `crm-next`, che ha il suo tsconfig) |
| 13 | `.gitignore` / `.vercelignore` | `.tmp-esbuild`, `.firebase-data`, `.env*` esclusi |

Integrazioni preservate: Firebase Admin + Firebase client, CRM bridge (clienti/pratiche/
progettisti), Airtable, Gmail OAuth, PDF Chromium, Stripe, partner/commissioni.
Il progetto `crm-next` (Supabase/Next) e `supabase/migrations` restano nel repository.

## 3. Collaudo automatico

```bash
npm run test:p0-api      # 24 test: health, routing JSON, fasce, sconti, lead, CRM, email+PDF, Stripe, admin, vetrina, PDF runtime
npm run test:p0-pdf      # 7 test: HTML + PDF reale (Chromium), header, pagine, peso
npm run test:p0-e2e      # 26 test: funnel completo desktop 1440x900 + smartphone 390x844
```

Risultati locali (14/12/2026, Node v24.15.0, dry-run):

- API: **24/24**
- PDF: **7/7** (PDF 487 KB, 6 pagine, `%PDF-` valido)
- E2E: **26/26** desktop e mobile (0 errori API, 0 overflow orizzontale, nessun pagamento reale)

Nessun invio a clienti e nessun pagamento reale: tutto in `EMOTIVE_DRY_RUN=true`.

## 4. Pubblicazione e verifica post-deploy

### Deploy di produzione

| Campo | Valore |
|---|---|
| Deployment che serve il dominio | `dpl_39mhhr5Bh4N6d9rShypbibXBZGMc` (commit `2c88dc0`, 14/12/2026 18:11) |
| Deployment del fix funzionale | `dpl_9crfmEBzc6PfApammH2np5uaBsuC` (commit `e791774`, 14/12/2026 18:05) |
| Primo deploy corretto (merge PR #3) | `dpl_A6PsTyToaydBC2UER1TPVKa7E5bC` (commit `d95e582`) |
| Dominio | https://preventivatore.emotivedesign.it |
| Runtime | Node v24.24.0 (serverless, iad1), funzione 2048 MB / 60 s |
| Precedente rotto (18/11/2026) | `dpl_45K5GgcGGXeecD5ceMXRa2K87str` |

I commit successivi al fix funzionale sono solo documentazione/script di test: non cambiano
il comportamento dell'applicazione.

### Smoke test sul dominio ufficiale

`node scripts/smoke-environment.cjs --base-url https://preventivatore.emotivedesign.it`

**Read-only — 11/11 PASS**

| Verifica | Esito |
|---|---|
| Home HTML | 200, 627 ms |
| `GET /api/health` | 200 JSON `{ok:true}` |
| `GET /api/pricing/rules` | 200 JSON, **7 fasce reali** da Firebase (`fallback=false`) |
| `POST /api/pricing/calculate` 120 mq | 200, **1050 € ex IVA** (fascia 100-149) |
| `POST /api/pricing/calculate` 0 mq | 400 JSON (non HTML) |
| `GET /api/projects/showcase` | 200 JSON, **9 progetti** (Firebase) |
| `/api/rotta-inesistente` | 404 JSON `not_found` |
| `/api/admin/pricing/rules` senza secret | 401 JSON |
| Self-test PDF nel runtime | **218 KB**, 3.9 s, Chromium `@sparticuz` OK |
| Self-test Firebase (write→read→delete su `p0_selftest`) | OK, nessun residuo |
| Regole pricing da DB reale (admin) | 7 fasce |

**Full — 13/13 PASS** (dati di collaudo, casella interna `amm.emotivegroup@gmail.com`)

| Verifica | Esito |
|---|---|
| `POST /api/leads/save` | 200, `LEAD-2026-220284`, bridge CRM ok |
| `POST /api/gmail/send-quote` | 200, `PREV-2026-224425`, concept `premium_b`, **PDF allegato**, inviata alla casella interna |
| Stripe | sessione **non** creata (`--skip-stripe`): in Vercel esiste solo chiave `sk_live_*`, quindi nessun addebito e nessun oggetto live aggiuntivo |

### Collaudo browser sul dominio ufficiale

`node scripts/test-e2e-funnel.cjs https://preventivatore.emotivedesign.it` → **26/26 PASS**

- Desktop 1440×900: home → tipologia attività → 120 mq → calcolo 1050 € → dati cliente →
  anteprima → email+PDF → nessun overflow, 0 errori API.
- Smartphone 390×844 (iPhone 14, touch): stesso percorso, **26/26 PASS**, nessun overflow.
- Stripe: CTA presente e **mai cliccata** (nessun pagamento).

### Note operative

- Stripe: in `preview` e `production` è configurata **solo** la chiave live. La modalità test
  è verificata in locale (dry-run, 26 test API) e la creazione sessione è stata provata su
  preview senza completare alcun pagamento. Per collaudi Stripe in test mode serve una chiave
  `sk_test_*` dedicata.
- Ambiente preview allineato alla produzione per Firebase/Airtable/Gmail (env sincronizzate),
  così i preview testano lo stesso stack del dominio.
- Dati di collaudo creati in produzione: lead `TEST P0 — NON CONTATTARE` (nome/azienda parlanti)
  e email di preventivo solo verso la casella interna. Nessun contatto a clienti.
- Rollback: `vercel rollback` al deployment precedente oppure revert del merge `d95e582`/`e791774`.

