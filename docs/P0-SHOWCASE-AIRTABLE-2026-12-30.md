# P0 EMOTIVE — 30 dicembre 2026

## Incidente
Vercel runtime production 30/12/2026 20:34:43 CET: `GET /api/projects/showcase`, deployment `dpl_33p6awEvWuWEefsge9Rd9AXdyBrk`, `SHOWCASE_AIRTABLE_HTTP_429`. Il client usava cache busting + refetch dettaglio; l'API interrogava Airtable direttamente a ogni visitatore.

## Causa verificata il 30/12/2026 (senza esporre credenziali)
- `GET https://api.airtable.com/v0/appdcjcuFRV9Bx41N/tblHKASIDUkJ69y9a` → **429** con body `PUBLIC_API_BILLING_LIMIT_EXCEEDED`: quota mensile API del piano Airtable esaurita. Non è un rate limit momentaneo: i retry non aiutano fino al reset del piano.
- Il progetto Firebase `emotive-main` (service account di produzione) **non ha bucket Storage** (`emotive-main.appspot.com` e `emotive-main.firebasestorage.app` → 404) e la creazione di un bucket è rifiutata (`billing account ... disabled in state absent`). Firestore è operative e contiene la collezione legacy `emotive_showcase_projects` (9 FORMAT `Disponibile`, solo testo: `Immagini: []`).
- Quindi il design PR #14 "media su Firebase Storage" non era eseguibile su questo progetto. I media persistenti vengono ora salvati come file statici content-addressed in `public/showcase-media/<slug>/<attId>-<hash16>.<ext>` (CDN Vercel, costo 0) e il documento Firestore punta a `/showcase-media/...`.

## Soluzione implementata
- **Airtable = sorgente editoriale**, mai chiamato dai visitatori. Script/sync leggono Airtable solo in modo controllato.
- **Firestore = distribuzione**: `emotive_showcase_public/current` (snapshot verificato, schema v2), `last_good` (ultimo snapshot valido), `status` (monitoraggio), `lock` (singolo sync alla volta).
- **Endpoint vetrina** (`api/projects/showcase.mjs`):
  1. legge `current` e lo valida (età max 36h, record `rec*`/slug, Stato `Disponibile`, media solo `/showcase-media/...` o Firebase Storage del progetto, nessun duplicato);
  2. se `current` manca/scaduto/non valido serve `last_good` con flag `source.stale=true` (header `X-Showcase-Stale: 1`) — la vetrina non si svuota se il sync ritarda;
  3. Airtable legacy solo se `SHOWCASE_LEGACY_FALLBACK=1` (diagnosi), con cache warm 60s, dedupe richieste concorrenti e cooldown 429 30s;
  4. cache CDN `s-maxage=300, stale-while-revalidate=86400`, cache processo 60s, header `X-Showcase-Source/Mode`.
- **Sync incrementale** (`scripts/showcase-sync-lib.mjs`, CLI `scripts/sync-showcase-public-snapshot.mjs`):
  - retry con backoff esponenziale + jitter su 429/5xx/errori rete, rispetto `Retry-After`; `PUBLIC_API_BILLING_LIMIT_EXCEEDED` fallisce subito come `SHOWCASE_AIRTABLE_QUOTA_EXCEEDED` senza martellare l'API;
  - allegati validati (host Airtable, tipo, dimensione), salvati con hash SHA-256; ai run successivi gli stessi attachment ID+size vengono riusati **senza download**;
  - un solo documento sostituito atomicamente (transazione) + copia `last_good`; un errore non tocca lo snapshot pubblicato;
  - lock con lease (`lock.owner`, `expiresAtMs`) in transazione: run sovrapposti rifiutati con `SHOWCASE_SYNC_LOCKED`;
  - dry-run di default; `--apply` per pubblicare; `--from-legacy` bootstrap testuale da `emotive_showcase_projects`; `--no-media` solo testi.
- **Schedulazione**: Vercel Cron quotidiano (`vercel.json`: `/api/cron/showcase-sync`, `0 4 * * *` = 05:00/06:00 Europe/Rome) protetto da `CRON_SECRET` (`Authorization: Bearer`). Sul filesystem serverless read-only il cron aggiorna dati/approvazioni e **preserva i media già pubblicati**; i nuovi allegati vengono segnati `pending` in `status`. Per pubblicare nuovi media serve il comando locale `npm run showcase:sync:apply` (scarica in `public/showcase-media/`) seguito da commit/push (deploy CDN).
- **Monitoraggio quote** (`scripts/showcase-quota-monitor.mjs`, `GET /api/projects/showcase-status`): legge `status`/`current`/`last_good` e segnala `airtable_quota_exceeded`, `snapshot_older_than_24h`, `repeated_sync_failures`, `serving_last_good_only`, `no_snapshot`. Exit code CLI: 0 ok, 2 warning/critical, 3 quota.
- **Frontend**: nessun timestamp/refetch all'apertura dettaglio, riuso galleria, retry manuale, stato vuoto/errore; header mobile compatto (logo orizzontale).

## Dati reali al 30/12/2026
- Dry-run Airtable: `SHOWCASE_AIRTABLE_QUOTA_EXCEEDED` (conferma quota esaurita).
- Bootstrap pubblicato in Firestore da `emotive_showcase_projects`: **9 progetti**, `mediaStatus=text_only_bootstrap`, `schemaVersion=2`, hash `217218b94f75…`. Nessuna immagine era disponibile in Firestore/Drive locale/repo; le immagini Airtable non sono scaricabili finché la quota non si rinnova.
- Monitor dopo bootstrap: `severity=ok`, `issues=[]`.

## Gate di rilascio
1. `npm ci && npm run test:showcase && npm run build` (localmente su questa macchina il minify esbuild può fallire per lock antivirus sul file temporaneo; usare `vite build --minify false --target esnext` solo per il collaudo locale; Vercel compila con `npm run build`).
2. `npm run test:p0-api`, `npm run test:p0-pdf`, e2e su ambiente isolato.
3. P0: fuso PR #14 dopo verifica preview + produzione. **Fatto**: bootstrap snapshot in Firestore; endpoint produzione verifica 200 da snapshot senza chiamate Airtable.
4. Quando la quota Airtable torna disponibile: `npm run showcase:sync` (dry-run) → `npm run showcase:sync:apply` → commit `public/showcase-media/` + push → verificare endpoint e media 200. Solo allora `mediaStatus=complete`.
5. Impostare `CRON_SECRET` su Vercel (Production) per attivare il cron; senza secret l'endpoint risponde 503 `CRON_NOT_CONFIGURED` (nessuna porta aperta).
6. Non dichiarare LIVE prima di verify endpoint e media.

## Test automatici
`node scripts/test-showcase-airtable.mjs` (scope, paginazione, stato, media, quota, snapshot v1/v2, last-good, cooldown) e `node scripts/test-showcase-sync.mjs` (backoff 503/429, quota fail-fast, reader Airtable fixture, apply atomico, media content-addressed, riuso incrementale senza richieste media, lock, failure isolation, preserve serverless, bootstrap legacy, health monitor).

## Esito produzione — 31/12/2026
- PR #14 unita in main (merge commit 80ec20d) e deployment produzione verificato e promosso sul dominio: `https://preventivatore.emotivedesign.it`.
- `GET /api/projects/showcase` → **200**, `X-Showcase-Source: firebase`, `X-Showcase-Mode: snapshot`, `X-Showcase-Stale: 0`, 9 progetti (testo, `mediaStatus=text_only_bootstrap`). Zero chiamate Airtable dai visitatori.
- `GET /api/projects/showcase-status` → 200, `health.severity=ok`, `issues=[]`, 9 progetti.
- `GET /api/cron/showcase-sync` senza secret → **401 CRON_UNAUTHORIZED** (CRON_SECRET impostata in Production); cron quotidiano `0 4 * * *` configurato in `vercel.json`.
- Web live verificato con Chrome: 1 sola chiamata `/api/projects/showcase`, nessuna richiesta `airtable.com`, dettaglio senza refetch, 4 tab categorie, mobile 320/390/412 px senza overflow, header 80 px, logo verticale compatto.
- Nota: il deploy di produzione non era automaticamente agganciato ai domini del progetto; dopo la verifica è stato promosso con `vercel promote`.
- Media immagini ancora da recuperare: quota Airtable esaurita (`PUBLIC_API_BILLING_LIMIT_EXCEEDED`). Al reset: `npm run showcase:sync` (dry-run) → `npm run showcase:sync:apply` → commit/push `public/showcase-media/` → verifica media 200. Fino ad allora la vetrina mostra le schede senza foto ("Foto non disponibile").
