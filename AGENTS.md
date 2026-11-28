# FLUSSIVO — standard multi-agente

Protocollo condiviso: un solo agente scrittore per branch, worktree isolato, checkpoint prima dello scadere dei token, handoff verificabile su issue/PR. Nessun merge, deploy o invio automatico.

Strategia e decisioni: pagina Notion canonicale FLUSSIVO (vedi documento di progetto collegato). GitHub resta la fonte di verità per codice, commit e prove tecniche.

## Contesto locale
Root osservato: README.md, README_PREVENTIVATORE.md, App.tsx, api/, components/, crm-next/, vercel.json.
README.md e README_PREVENTIVATORE.md preservati.
vercel.json presente: nessuna modifica a configurazioni di deploy; repository pubblico, solo regole generiche.

Prima di scrivere: verificare head remoto, dirty state, issue/PR e documentazione equivalente. Non sovrascrivere istruzioni esistenti.
