# P0 EMOTIVE — 30 dicembre 2026
## Incidente
Vercel runtime production 30/12/2026 20:34:43 CET: GET /api/projects/showcase, deployment dpl_33p6awEvWuWEefsge9Rd9AXdyBrk, SHOWCASE_AIRTABLE_HTTP_429. Il client usava cache busting + refetch dettaglio; API interrogava Airtable direttamente.
## Soluzione
- Airtable FORMAT è sorgente editoriale, non runtime pubblico.
- Script pubblicazione separato, dry-run di default; carica media originali in bucket esistente soltanto dopo autorizzazione, verifica hash/host/tipo, sostituisce atomically un solo documento Firestore emotive_showcase_public/current. Solo record Disponibile, allegati persistenti e whitelist. Non cancella asset o modifica record legacy. Uno snapshot vuoto verificato rimuove i precedenti dal catalogo.
- Endpoint prima legge snapshot verificato, max età 36h, CDN 5m, cache warm 1m. Fallback Airtable OFF per default; utilizzare SHOWCASE_LEGACY_FALLBACK=1 soltanto per diagnosi/migrazione consapevole. Quando snapshot è valido non si interroga mai Airtable.
- La PR #5 è precedente lavoro sui media legacy; non applicarla alla cieca in parallelo. La PR #13 di release consolidata va coordinata.
- Frontend non aggiunge timestamp, usa cache e non richiede una nuova lettura all'apertura del dettaglio. Retry manuale e header mobile compatto.
## Gate di rilascio
1. Verificare quota reale Airtable, permessi e budget/storage Firebase. Non aumentare piani a pagamento.
2. npm ci; npm run test:showcase; npm run build; npm run test:p0-api e test e2e su ambiente isolato.
3. Con credenziali autorizzate nella macchina canonica, node scripts/sync-showcase-public-snapshot.mjs --dry-run. Confrontare risultati reali con inventario FORMAT (i 9/59/3 sono valori storici, non garanzie).
4. Solo con gate produzione specifico: node scripts/sync-showcase-public-snapshot.mjs --apply. Verificare documento, media 200, record disponibili, nessun accesso a dati privati/bozze. Non rilasciare se il processo fallisce.
5. Configurare una schedulazione sul sistema esistente (proposta ogni 12h, Europe/Rome) che esegue --apply tramite segreti gestiti, locking, log e allarme se età snapshot supera 24h. Evitare job sovrapposti; non schedulare in questa PR. Ripetere subito dopo modifiche editoriali o revoche di pubblicazione.
6. Verificare ambiente preview con snapshot autorizzato; test rete per dimostrare zero richieste Airtable, 320/360/390/412px, prezzi/CRM/PDF invariati. Solo dopo gate deploy, smoke sul dominio canonico. 
7. Mai dichiarare LIVE prima di verify endpoint e media; tenere fallback OFF. 
## Test locali
Node 24: test-showcase-airtable.mjs PASS su fixture e node --check API e sync script PASS. Build completa, screenshot, dry-run con credenziali, sincronizzazione reale e schedulazione NON eseguiti. Nessun deploy o modifica dati live.
