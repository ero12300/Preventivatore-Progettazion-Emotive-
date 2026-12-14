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

Vedi sezione "Evidenze" aggiornata dopo il deploy di produzione (commit, deployment id,
esiti smoke test sul dominio ufficiale).
