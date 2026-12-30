# AMBRA — Recupero documentazione e stato archivio (30/12/2026)

## Fonti lette
- Dossier Notion master: https://app.notion.com/p/44672e1d34d981a49f1af370da6b1763 (pagina figlia di «EMOTIVE — Preventivatore progettazione»).
- Database Notion «AMBRA — Distinta base e costi» (`collection://44672e1d-34d9-812c-bd8b-000b5731e8c3`).
- Database Notion «AMBRA — Fornitori e campioni» (`collection://44672e1d-34d9-8102-bc37-000ba20a139f`).
- Pacchetto ZIP: Libreria ChatGPT `libfile_2006f674c71c8191b43bcdcbfb37a6e5` (link nel dossier).
- Cartella Drive: `1BYTG0tM8g9G--AnD60Ha0VtJ81cdSscy`.

## Dati recuperati (strutturati in `data/format-factory/formats/ambra/`)
- Identità: AMBRA | Cocktail & Wine Lounge (denominazione di lavoro, marchio non verificato).
- 9 colori palette `AM-C01..C09` (target visivi, non codici campionati).
- 13 materiali `AM-M01..M13`.
- 8 decorativi EGGER con codice, finitura, impiego, link scheda.
- 7 dettagli costruttivi `D01..D07` (target di studio).
- 24 voci distinta base `AM-B01..B24` — **tutte con costo, ore, SKU, quantità a null** tranne la formula di calcolo e lo stato Notion (`Campione`/`Da definire`). Nessun valore inventato.
- 17 righe fornitori (il dossier testuale ne cita 16: il database ne contiene 17; riportate tutte) — costo netto e lead time tutti a null.
- SOP in 13 fasi, gate QA G0–G9 (tutti aperti), moduli BONCORDO Factory e RAMIFICA Academy.

## Archivio immagini
- Lo ZIP (22,6 MB, 10 immagini originali + 10 render derivati + dossier + manifest) **non è presente** sui dischi della macchina (ricerca su Downloads/Desktop/Documenti/Temp/archivi EROS: nessun file corrispondente).
- Il link Libreria ChatGPT richiede sessione autenticata: il fetch non autenticato restituisce la pagina di login. Nessuna immagine rigenerata.
- Drive: il dossier riporta 8 sottocartelle create e upload 20/20 rifiutati con `403 storageQuotaExceeded`. Verifica indipendente del 30/12/2026 tramite account Google autorizzati EROS OS (soli metadati):
  - `boncordoarredi89@gmail.com`: 15,61 GB usati, **0,50 GB liberi**; la cartella non è visibile (404).
  - `amm.boncordoarredi@gmail.com`: 10,95 GB liberi; cartella non visibile (404).
  - altri alias (`ALL4HOTEL`, `EMOTIVE`, `EMOTIVE_DOC`, `RISTOINVEST`, `STRETTO`, `USATOARREDO`): token non utilizzabile (403).
  - Nessun account disponibile vede la cartella: owner probabilmente l'account Emotive con token non rinnovabile. Nessun upload tentato, nessun file eliminato, nessuno spazio acquistato.

## Come recuperare l'archivio quando disponibile
1. Scaricare lo ZIP dalla Libreria ChatGPT con la sessione di Eros (o sbloccare la quota Drive e caricarlo lì).
2. Estrarlo in una cartella locale (es. `C:\Users\Eros\Downloads\AMBRA_V1`).
3. `node scripts/format-factory/import-archive.mjs --format ambra --dir <cartella> --apply` → copia i file in `data/format-factory/private/ambra/assets/` (gitignored), calcola SHA-256 e produce `docs/format-factory/formats/ambra/assets-import.json` con tutti gli asset marcati `internalOnly`.
4. Nel pannello Format Factory → Galleria & Diritti → incollare il contenuto di `assets-import.json` e registrare. Il gate di pubblicazione resta bloccato (diritti di terzi/derivati) finché Eros non verifica un diritto di pubblicazione.
5. Solo per i media vetrina FORMAT (non AMBRA): `npm run showcase:sync:apply` scarica gli allegati Airtable in `public/showcase-media/`; commit+push per il CDN; `emotive_showcase_public/current` passa a `mediaStatus=complete`.

## Stato diritti
- Riferimenti originali: `third_party_reference` (locale CHIMERA, Trieste — post Instagram costagroupofficial / chimerastudio.trieste).
- Render derivati: `derived_internal_only`, nome sostituito con AMBRA, possibili minime variazioni generative, non rilievi metrici.
- Pubblicazione: vietata finché non verificata; AMBRA non è una realizzazione EMOTIVE.
