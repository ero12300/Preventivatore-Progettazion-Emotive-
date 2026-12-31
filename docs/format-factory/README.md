# EMOTIVE FORMAT FACTORY V1.0

Sistema industriale per trasformare riferimenti fotografici di locali commerciali in format personalizzabili, progettati, preventivabili e replicabili con EMOTIVE × BONCORDO Factory / RAMIFICA Academy. Vive nel repository del preventivatore esistente (`Preventivatore-Progettazion-Emotive-`) e non introduce nuovi siti, servizi a pagamento o scheduler esterni.

## 1. Cosa c'è

| Area | File / endpoint |
| --- | --- |
| Dati AMBRA recuperati da Notion | `data/format-factory/formats/ambra/{format,bom,suppliers}.json` |
| Documenti generati | `docs/format-factory/formats/ambra/{dossier.md,moodboard.json,technical-sheet.json}` |
| Libreria CAD/DXF (7 dettagli parametrici, ASCII DXF R12) | `lib/format-factory/dxf.mjs`, file statici in `public/format-factory/cad/ambra/` |
| Stima parametrica preliminare | `lib/format-factory/estimator.mjs`, `POST /api/format-factory/formats/:id/estimate` |
| Diritti immagini e gate pubblicazione | `lib/format-factory/rights.mjs` |
| Workflow 13 fasi | `lib/format-factory/workflow.mjs`, `scripts/format-factory/run-workflow.mjs`, `POST /api/format-factory/jobs` |
| Store (Firestore in produzione, file in locale/dry-run) | `lib/format-factory/store.mjs` |
| API Express (anche su Vercel via `api/index.mjs`) | `server/format-factory-routes.cjs` |
| Pannello admin | `pages/FormatFactory.tsx` (`#format-factory`, chiave `ADMIN_PRICING_SECRET`) |
| Componente stima riusabile | `components/FormatEstimator.tsx` |
| Vetrina: categorie + Richiedi preventivo | `components/ProjectShowcase.tsx`, `api/projects/showcase.mjs`, `pages/CreateQuote.tsx` |
| Import archivio esistente (senza rigenerare immagini) | `scripts/format-factory/import-archive.mjs` |

## 2. Pannello amministrativo (`#format-factory`)

Sezioni: **Format & Stato** (modifica versionata, stato progettazione/pubblicazione, gate QA G0–G9, versioni, gate diritti), **Galleria & Diritti** (asset registry + import manifest JSON), **Distinta base** (24 voci AMBRA), **Fornitori** (17 righe Notion), **Costi & Marginalità** (tariffe solo se documentate con fonte; calcolatore `prezzo = costo / (1 − M)`), **Stima parametrica**, **CAD / DXF** (download parametrici), **Workflow** (esecuzione su dossier esistente o nuovo input JSON), **Richieste clienti** (lead/preventivi con `formatId`), **Collegamenti** (Notion, Drive, Firebase, CRM SNODO, ChatGPT Library).

Sicurezza: tutte le API admin richiedono `x-admin-pricing-secret` = `ADMIN_PRICING_SECRET`; la chiave resta nel browser dell'admin (`localStorage`, stessa convenzione di `AdminPricing`). Nessun segreto è nel codice o nel repo. La pagina senza chiave mostra solo il form di accesso e non carica dati.

La pubblicazione passa da un gate applicativo lato server: AMBRA (riferimenti di terzi + render derivati) è bloccata finché non esistono immagini con diritti verificati (`owned_original`, `licensed`, `rights_verified`); una `realizzazione` pubblicata richiede `realization.verified=true` + evidenza + consenso. Le voci interne/terze non entrano mai nella proiezione pubblica (`emotive_format_factory_public`).

## 3. Stima parametrica

Variabili: configurazione (`essential` / `signature` / `bespoke`), superficie m², sviluppo lineare bancone, sedute, tavoli, postazioni attrezzature, materiali (`standard`/`premium`), livello personalizzazione (0–3), progettazione, trasporto e montaggio, panca opzionale, parametri tecnici di studio.

- Output sempre etichettato **STIMA PRELIMINARE**, con disclaimer esplicito: il **preventivo definitivo** richiede rilievo metrico, layout, campioni, RFQ e ore Factory.
- Le quantità derivano solo da formule parametriche dichiarate (le assunzioni sono elencate); le voci non calcolabili restano `da_tavole` / `da_progetto_luce` / `da_pianificare` ecc.
- Nessun importo senza tariffa **documentata** (`status:"validato"` o `documented:true` + `source`) salvata dall'admin. Senza dati completi il totale resta `null` ("da quotare").
- Ambito pubblico: nessun costo interno esposto. Ambito admin: può includere tariffe documentate e il corrispettivo di progettazione dal listino `pricing_rules_emotive` esistente, mostrato separatamente.

## 4. Workflow 13 fasi

1. Intake foto (hash SHA-256 se il file è su disco, altrimenti solo metadati); 2. Analisi categoria/stile/materiali/componenti; 3. Denominazione/identità; 4. Instradamento render multimodale; 5. Moodboard; 6. Palette; 7. Scheda tecnica; 8. Distinta base parametrica; 9. Ricerca fornitori nei cataloghi EROS OS; 10. Dossier Notion; 11. Archiviazione; 12. Bozza format interna; 13. Collegamento preventivatore + CRM.

**Onestà sull'analisi immagini:** DeepSeek 4.1 Flash non è multimodale. Se non è configurato un gateway EROS OS (`EROS_OS_GATEWAY_URL`/`EROS_OS_GATEWAY_TOKEN` → `POST /api/format-factory/analyze` e `/render`), la fase 2 si blocca con `MULTIMODAL_PROVIDER_UNAVAILABLE` e `imageAnalysisPerformed:false`. Il workflow può proseguire solo con `operatorTags` esplicitamente etichettati come dossier preparato (caso AMBRA) e non rigenera immagini. Fornitori e Notion restano `skipped` finché i rispettivi adapter non sono configurati, senza inventare SKU o pagine.

Esempio nuovo format:

```bash
node scripts/format-factory/run-workflow.mjs --input intake.json --archive-dir data/format-factory/runtime/archives/nuovo
```

Output archivio: `dossier.md`, `moodboard.json`, `palette.json`, `technical-sheet.json`, `bom.json`, `suppliers.json`, `provenance.json`, `format-draft.json`, `showcase-draft.json`, `workflow.json`. Tutto resta `internal_draft`.

## 5. Comandi

```bash
npm run test:showcase            # test P0 vetrina/snapshot/sync
npm run test:format-factory      # unit + API integration (server dry-run, file store)
npm run format-factory:build     # rigenera DXF + dossier/moodboard/scheda AMBRA
npm run format-factory:workflow  # workflow su AMBRA (dossier esistente)
npm run build:local-e2e && npm run test:format-factory:e2e   # build non minificata + E2E Chrome
```

Su questa macchina Windows il `npm run build` con minify esbuild può fallire per lock antivirus sul file temporaneo (`[vite:esbuild-transpile] remove ... Access is denied`): non è un errore di codice, Vercel compila regolarmente. Per il collaudo locale usare `build:local-e2e`.

## 6. Storage e governance

- **Notion**: documentazione master; aggiornata con lo stato di implementazione.
- **Drive**: cartella AMBRA creata ma upload rifiutati (quota); verificato il 30/12/2026 che nessun account autorizzato disponibile vede la cartella e l'account principale è quasi pieno (0,5 GB liberi su ~16 GB). Nessun file eliminato, nessuno spazio acquistato.
- **Firebase (`emotive-main`)**: Firestore per snapshot vetrina e dati pubblicati; nessun bucket Storage disponibile/billing assente → media vetrina come file statici in `public/showcase-media`.
- **GitHub**: codice e versionamento; **EROS OS**: orchestrazione/cataloghi; **Bitwarden/broker**: credenziali.

## 7. Verifica live (31/12/2026)

- Dominio: https://preventivatore.emotivedesign.it (deployment produzione `dpl_CyS4PVXHDYQHxN51ng4uCsrgochA`).
- `/api/format-factory/health` → 200 `store=firestore`, formats `["ambra"]`; `/api/format-factory/public/formats` → 200 count 0 (AMBRA interna, nessuna pubblicazione indebita); `/api/format-factory/formats` senza chiave → 401.
- `POST /api/format-factory/formats/ambra/estimate` (pubblico) → 200 `stima_preliminare`, 24 righe, `totaleStima=null`, `scope=pubblico_senza_prezzi_interni`.
- Pannello admin live: login con chiave, AMBRA caricata da Firestore, 24 voci BOM, gate pubblicazione bloccato, stima preliminare "da quotare".
- Preview (`PR #15`): admin list/detail 200, stima admin 200 (Bespoke, corrispettivo progettazione 1050 € dal listino esistente per 120 m²), 7 dettagli CAD, DXF D02 parametrico con sviluppo 6200, workflow AMBRA completed 13 fasi `imageAnalysisPerformed=false`, job persistito su Firestore.
- Vetrina live: 9 format dallo snapshot Firebase, tab Tutti (9) / Format originali personalizzabili (9) / Concept in sviluppo (0) / Realizzazioni eseguite (0), dettaglio senza refetch, CTA Richiedi preventivo, zero richieste Airtable. Mobile 320 e 390 px: nessun overflow, header 80 px, logo verticale compatto, CTA visibile. Evidenze: `docs/format-factory/evidence/live-*.png`.

## 8. Blocchi reali al 31/12/2026

1. Quota mensile API Airtable esaurita (`PUBLIC_API_BILLING_LIMIT_EXCEEDED`): la vetrina live funziona con snapshot Firestore testuale (9 progetti, senza immagini) fino al prossimo sync riuscito; i media nuovi vanno poi scaricati con `npm run showcase:sync:apply` e committati.
2. Archivio AMBRA (ZIP 22,6 MB in Libreria ChatGPT) non scaricabile senza sessione autenticata e non presente su disco; Drive non accessibile/scrivibile per quota. 10 riferimenti + 10 render restano `archive_pending`; import pronto e non distruttivo.
3. Gateway multimodale EROS OS non configurato in questo runtime → nessuna analisi immagini/render generato (dichiarato nel job).
4. Test PDF `test:p0-api` 34/35: fallisce solo lo smoke PDF locale perché manca il binario Chromium in `%TEMP%\chromium`; non dipende dalle modifiche.
