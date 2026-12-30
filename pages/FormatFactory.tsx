import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppView } from '../types';
import FormatEstimator from '../components/FormatEstimator';

const SECRET_STORAGE_KEY = 'emotive_admin_pricing_secret';
const TABS = [
  { id: 'format', label: 'Format & Stato' },
  { id: 'assets', label: 'Galleria & Diritti' },
  { id: 'bom', label: 'Distinta base' },
  { id: 'suppliers', label: 'Fornitori' },
  { id: 'costs', label: 'Costi & Marginalità' },
  { id: 'estimate', label: 'Stima parametrica' },
  { id: 'cad', label: 'CAD / DXF' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'requests', label: 'Richieste clienti' },
  { id: 'links', label: 'Collegamenti' },
];

const euro = (v: any) => (v === null || v === undefined || v === '' ? 'da quotare' : new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(v)));

const FormatFactory: React.FC<{ setView: (view: AppView) => void }> = ({ setView }) => {
  const [secret, setSecret] = useState(() => (typeof window !== 'undefined' ? localStorage.getItem(SECRET_STORAGE_KEY) || '' : ''));
  const [secretInput, setSecretInput] = useState(secret);
  const [tab, setTab] = useState('format');
  const [formats, setFormats] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState('ambra');
  const [detail, setDetail] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [edit, setEdit] = useState<any>({ name: '', workingTitle: '', summary: '', status: '', kind: '', publicationStatus: '', showcaseVisible: false, statusNote: '' });
  const [assetJson, setAssetJson] = useState('');
  const [rateJson, setRateJson] = useState('{"rates":{}}');
  const [costInput, setCostInput] = useState('');
  const [marginInput, setMarginInput] = useState('30');
  const [priceInput, setPriceInput] = useState('');
  const [cadParams, setCadParams] = useState({ sviluppoBanconeMm: 4000, moduloMm: 400, profonditaBancoMm: 650, pancaModuloMm: 1000, tavoloMm: 600 });
  const [newFormatJson, setNewFormatJson] = useState('');
  const [runningJob, setRunningJob] = useState(false);

  const api = useCallback(async (path: string, opts: RequestInit = {}) => {
    const res = await fetch(path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', 'x-admin-pricing-secret': secret, ...(opts.headers || {}) },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const blockers = Array.isArray(data?.blockers) && data.blockers.length ? ` (${data.blockers.join(', ')})` : '';
      throw new Error((data?.message || `Errore ${res.status}`) + blockers);
    }
    return data;
  }, [secret]);

  const loadList = useCallback(async () => {
    if (!secret) return;
    setLoading(true); setError(null);
    try {
      const data = await api('/api/format-factory/formats');
      setFormats(data.formats || []);
      if (data.formats?.length && !data.formats.some((f: any) => f.id === selectedId)) setSelectedId(data.formats[0].id);
    } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }, [api, secret, selectedId]);

  const loadDetail = useCallback(async () => {
    if (!secret || !selectedId) return;
    setLoading(true); setError(null);
    try {
      const data = await api(`/api/format-factory/formats/${selectedId}`);
      setDetail(data);
      const f = data.format;
      setEdit({
        name: f.name || '', workingTitle: f.workingTitle || '', summary: f.summary || '', status: f.status || '', kind: f.kind || '',
        publicationStatus: f.publication?.status || 'internal_draft', showcaseVisible: Boolean(f.publication?.showcaseVisible), statusNote: '',
      });
      setRateJson(JSON.stringify(data.rateCard?.rates ? { rates: data.rateCard.rates } : { rates: {} }, null, 2));
    } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }, [api, secret, selectedId]);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => { void loadDetail(); }, [loadDetail]);

  const saveSecret = () => {
    const value = secretInput.trim();
    localStorage.setItem(SECRET_STORAGE_KEY, value);
    setSecret(value);
    setNotice('Chiave admin salvata in locale su questo browser.');
  };

  const format = detail?.format;
  const assets: any[] = format?.assets || [];
  const bom: any[] = format?.bom?.items || [];
  const suppliers: any[] = format?.suppliers?.suppliers || [];

  const patchFormat = async (patch: any, note?: string) => {
    setError(null); setNotice(null);
    try {
      await api(`/api/format-factory/formats/${selectedId}`, { method: 'PATCH', body: JSON.stringify({ ...patch, versionNote: note }) });
      setNotice('Format aggiornato.');
      await loadDetail(); await loadList();
    } catch (e: any) { setError(e.message); }
  };

  const saveEdit = async () => {
    await patchFormat({
      name: edit.name, workingTitle: edit.workingTitle, summary: edit.summary, status: edit.status, kind: edit.kind,
      publication: { status: edit.publicationStatus, showcaseVisible: Boolean(edit.showcaseVisible) },
    }, edit.statusNote || 'Modifica scheda format');
  };

  const addAssets = async () => {
    setError(null); setNotice(null);
    try {
      const parsed = JSON.parse(assetJson);
      const list = Array.isArray(parsed) ? parsed : parsed.assets || [parsed];
      const res = await api(`/api/format-factory/formats/${selectedId}/assets`, { method: 'POST', body: JSON.stringify({ assets: list }) });
      setNotice(`Registrati ${res.added?.length || 0} asset.`);
      setAssetJson('');
      await loadDetail();
    } catch (e: any) { setError(e.message); }
  };

  const saveRateCard = async () => {
    setError(null); setNotice(null);
    try {
      const parsed = JSON.parse(rateJson);
      await api(`/api/format-factory/formats/${selectedId}/ratecard`, { method: 'PUT', body: JSON.stringify({ rateCard: parsed }) });
      setNotice('Tariffe documentate salvate.');
      await loadDetail();
    } catch (e: any) { setError(e.message); }
  };

  const toggleQa = async (gateId: string) => {
    const next = (format.qaGates || []).map((g: any) => g.id === gateId ? { ...g, status: g.status === 'chiuso' ? 'aperto' : 'chiuso' } : g);
    await patchFormat({ qaGates: next }, `QA gate ${gateId}`);
  };

  const runExistingWorkflow = async () => {
    setRunningJob(true); setError(null); setNotice(null);
    try {
      const data = await api('/api/format-factory/jobs', { method: 'POST', body: JSON.stringify({ mode: 'existing', formatId: selectedId }) });
      setJobs((prev) => [data.job, ...prev].slice(0, 10));
      setNotice(`Workflow eseguito: ${data.job.status}`);
    } catch (e: any) { setError(e.message); } finally { setRunningJob(false); }
  };

  const runNewWorkflow = async () => {
    setRunningJob(true); setError(null); setNotice(null);
    try {
      const input = JSON.parse(newFormatJson || '{}');
      const data = await api('/api/format-factory/jobs', { method: 'POST', body: JSON.stringify({ mode: 'new', input }) });
      setJobs((prev) => [data.job, ...prev].slice(0, 10));
      setNotice(`Workflow nuovo format: ${data.job.status}`);
    } catch (e: any) { setError(e.message); } finally { setRunningJob(false); }
  };

  const loadJobs = async () => { try { const d = await api('/api/format-factory/jobs'); setJobs(d.jobs || []); } catch (e: any) { setError(e.message); } };
  const loadRequests = async () => { try { const d = await api(`/api/format-factory/formats/${selectedId}/requests`); setRequests(d.requests || []); } catch (e: any) { setError(e.message); } };

  const downloadDxf = async (detailId: string, filename: string) => {
    setError(null);
    try {
      const qs = new URLSearchParams(Object.entries(cadParams).map(([k, v]) => [k, String(v)])).toString();
      const res = await fetch(`/api/format-factory/formats/${selectedId}/cad/${detailId}.dxf?${qs}`, { headers: { 'x-admin-pricing-secret': secret } });
      if (!res.ok) throw new Error('Download DXF non riuscito (' + res.status + ')');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${selectedId}-${filename}`; document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) { setError(e.message); }
  };

  const marginResult = useMemo(() => {
    const c = Number(String(costInput).replace(',', '.')); const m = Number(String(marginInput).replace(',', '.')); const p = Number(String(priceInput).replace(',', '.'));
    const out: any = {};
    if (Number.isFinite(c) && c >= 0 && Number.isFinite(m) && m >= 0 && m < 100) out.price = c / (1 - m / 100);
    if (Number.isFinite(c) && c >= 0 && Number.isFinite(p) && p > 0) out.margin = ((p - c) / p) * 100;
    return out;
  }, [costInput, marginInput, priceInput]);

  if (!secret) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 space-y-5">
        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-amber-700">Area riservata</p>
        <h1 className="serif text-3xl font-black">Format Factory — accesso admin</h1>
        <p className="text-sm text-stone-600">Inserisci la chiave amministrativa EMOTIVE (la stessa del pannello pricing). Resta solo in questo browser.</p>
        <input aria-label="Chiave Admin" type="password" value={secretInput} onChange={e => setSecretInput(e.target.value)} className="w-full border border-stone-300 px-3 py-2 text-sm" placeholder="Chiave Admin (ADMIN_PRICING_SECRET)" />
        <div className="flex gap-3">
          <button type="button" onClick={saveSecret} className="btn-emotive-primary !px-6 !py-3 !text-[10px]">Accedi al pannello</button>
          <button type="button" onClick={() => setView(AppView.HOME)} className="border border-stone-300 px-5 py-3 text-[10px] font-black uppercase tracking-wider">Torna alla home</button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-amber-700">EMOTIVE Format Factory V1.0 · area riservata</p>
          <h1 className="serif text-3xl md:text-4xl font-black">Pannello Format Factory</h1>
          <p className="text-xs text-stone-500 mt-1">Dossier, distinta base, fornitori, diritti immagini, stima parametrica, CAD e workflow. Nessun costo inventato.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Seleziona format" value={selectedId} onChange={e => setSelectedId(e.target.value)} className="border border-stone-300 px-3 py-2 text-sm">
            {(formats.length ? formats : [{ id: 'ambra', name: 'AMBRA' }]).map((f: any) => <option key={f.id} value={f.id}>{f.name} · {f.id}</option>)}
          </select>
          <button type="button" onClick={() => { localStorage.removeItem(SECRET_STORAGE_KEY); setSecret(''); setSecretInput(''); }} className="border border-stone-300 px-3 py-2 text-[10px] font-bold uppercase tracking-wider">Esci</button>
        </div>
      </div>

      {error && <div role="alert" className="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
      {loading && <p className="text-xs uppercase tracking-wider text-stone-500">Caricamento…</p>}

      <nav aria-label="Sezioni Format Factory" className="flex flex-wrap gap-2 border-b border-stone-200 pb-2">
        {TABS.map(t => (
          <button key={t.id} type="button" onClick={() => { setTab(t.id); if (t.id === 'workflow') void loadJobs(); if (t.id === 'requests') void loadRequests(); }}
            className={`px-3 py-2 text-[11px] font-bold uppercase tracking-wider border ${tab === t.id ? 'bg-stone-900 text-white border-stone-900' : 'bg-white text-stone-600 border-stone-200 hover:border-stone-400'}`}>
            {t.label}
          </button>
        ))}
      </nav>

      {!format && !loading && <p className="text-sm text-stone-500">Format non trovato.</p>}

      {format && tab === 'format' && (
        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <section className="space-y-5">
            <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
              <h2 className="serif text-xl font-bold">{format.name} — {format.workingTitle}</h2>
              <p className="text-xs text-stone-500">{format.statusLabel}</p>
              <p className="text-sm text-stone-700 leading-relaxed">{format.summary}</p>
              <div className="flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wider">
                <span className="border border-stone-300 px-2 py-1">Kind: {format.kind}</span>
                <span className="border border-stone-300 px-2 py-1">Stato: {format.status}</span>
                <span className={`border px-2 py-1 ${format.publication?.status === 'published' ? 'border-emerald-400 text-emerald-700' : 'border-amber-400 text-amber-700'}`}>Pubblicazione: {format.publication?.status}</span>
                <span className="border border-stone-300 px-2 py-1">Gate progettazione: {format.designGate}</span>
              </div>
              <p className="text-xs text-stone-600"><b>Motivo stato pubblicazione:</b> {format.publication?.reason}</p>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                {Object.entries({
                  palette: (format.palette || []).length, materials: (format.materials || []).length, details: (format.details || []).length,
                  bom: bom.length, suppliers: suppliers.length, assets: assets.length, qa: (format.qaGates || []).length, versions: (format.versions || []).length,
                }).map(([k, v]) => <div key={k} className="rounded border border-stone-200 px-3 py-2"><b className="uppercase tracking-wider text-stone-500">{k === 'qa' ? 'gate QA' : k}</b><br />{String(v)}</div>)}
              </div>
            </div>

            <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
              <h3 className="font-bold">Modifica scheda (versionata)</h3>
              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Nome</span><input className="w-full border border-stone-300 px-3 py-2" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
                <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Titolo di lavoro</span><input className="w-full border border-stone-300 px-3 py-2" value={edit.workingTitle} onChange={e => setEdit({ ...edit, workingTitle: e.target.value })} /></label>
                <label className="space-y-1 sm:col-span-2"><span className="font-bold uppercase tracking-wider text-stone-500">Sintesi</span><textarea rows={3} className="w-full border border-stone-300 px-3 py-2" value={edit.summary} onChange={e => setEdit({ ...edit, summary: e.target.value })} /></label>
                <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Stato progettazione</span>
                  <select className="w-full border border-stone-300 px-3 py-2" value={edit.status} onChange={e => setEdit({ ...edit, status: e.target.value })}>
                    {['concept_in_sviluppo', 'progettazione', 'validato', 'pubblicato', 'archiviato'].map(s => <option key={s} value={s}>{s}</option>)}
                  </select></label>
                <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Categoria commerciale</span>
                  <select className="w-full border border-stone-300 px-3 py-2" value={edit.kind} onChange={e => setEdit({ ...edit, kind: e.target.value })}>
                    <option value="concept_in_sviluppo">Concept in sviluppo</option>
                    <option value="format_originale">Format originale personalizzabile</option>
                    <option value="realizzazione">Realizzazione eseguita</option>
                  </select></label>
                <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Stato pubblicazione</span>
                  <select className="w-full border border-stone-300 px-3 py-2" value={edit.publicationStatus} onChange={e => setEdit({ ...edit, publicationStatus: e.target.value })}>
                    {['internal_draft', 'ready_for_review', 'published', 'archived'].map(s => <option key={s} value={s}>{s}</option>)}
                  </select></label>
                <label className="flex items-center gap-2 pt-5"><input type="checkbox" checked={edit.showcaseVisible} onChange={e => setEdit({ ...edit, showcaseVisible: e.target.checked })} /><span>Visibile in vetrina pubblica</span></label>
                <label className="space-y-1 sm:col-span-2"><span className="font-bold uppercase tracking-wider text-stone-500">Nota versione</span><input className="w-full border border-stone-300 px-3 py-2" value={edit.statusNote} onChange={e => setEdit({ ...edit, statusNote: e.target.value })} placeholder="es. aggiornamento stato dopo campione" /></label>
              </div>
              <button type="button" onClick={saveEdit} className="btn-emotive-primary !px-5 !py-2.5 !text-[10px]">Salva modifiche</button>
              <p className="text-[11px] text-stone-500">La pubblicazione passa dal gate diritti/provenienza: con immagini di terzi o render derivati non verificati il salvataggio viene bloccato.</p>
            </div>

            <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
              <h3 className="font-bold">Gate qualità (QA)</h3>
              <ul className="space-y-2 text-sm">
                {(format.qaGates || []).map((g: any) => (
                  <li key={g.id} className="flex items-start gap-3">
                    <input aria-label={`Gate ${g.id}`} type="checkbox" checked={g.status === 'chiuso'} onChange={() => void toggleQa(g.id)} className="mt-1" />
                    <span><b>{g.id}</b> — {g.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <aside className="space-y-5">
            <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-2">
              <h3 className="font-bold">Gate di pubblicazione</h3>
              {detail.gate?.allowed ? <p className="text-sm text-emerald-700">Gate superato: pubblicazione consentita.</p> : (
                <>
                  <p className="text-sm text-amber-700">Pubblicazione bloccata:</p>
                  <ul className="list-disc pl-4 text-xs text-stone-600">{(detail.gate?.blockers || []).map((b: string) => <li key={b}>{b}</li>)}</ul>
                </>
              )}
            </div>
            <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-2">
              <h3 className="font-bold">Versioni</h3>
              <ul className="space-y-2 text-xs text-stone-600">
                {(format.versions || []).slice().reverse().map((v: any, i: number) => <li key={i}><b>{v.version}</b> · {String(v.date).slice(0, 10)} · {v.author}<br />{v.note}</li>)}
              </ul>
            </div>
            <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-2 text-xs">
              <h3 className="font-bold text-sm">Stato archivio AMBRA</h3>
              <p>{format.provenance?.archive?.note}</p>
              <p><b>Attesi:</b> {format.provenance?.archive?.expected?.originalReferences} riferimenti originali, {format.provenance?.archive?.expected?.derivedRenders} render derivati.</p>
              <p><b>Stato:</b> {format.provenance?.archive?.status}</p>
            </div>
          </aside>
        </div>
      )}

      {format && tab === 'assets' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <b>Regola diritti:</b> riferimenti di terzi e render derivati restano interni finché il diritto di pubblicazione non è verificato. Solo <code>owned_original</code>, <code>licensed</code> o <code>rights_verified</code> sono pubblicabili. AMBRA non è una realizzazione EMOTIVE.
          </div>
          <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
            <h3 className="font-bold">Asset registrati ({assets.length})</h3>
            {assets.length === 0 ? <p className="text-sm text-stone-500">Nessun asset importato: il pacchetto ZIP non è ancora disponibile (vedi blocco archivio).Usa il manifest di importazione per registrare i file senza rigenerarli.</p> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-xs">
                <thead className="text-stone-500"><tr><th className="py-1 pr-2">ID</th><th className="py-1 pr-2">Tipo</th><th className="py-1 pr-2">File</th><th className="py-1 pr-2">Provenienza</th><th className="py-1 pr-2">Diritti</th><th className="py-1 pr-2">Pubblicabile</th></tr></thead>
                <tbody>{assets.map((a: any) => <tr key={a.id} className="border-t border-stone-100"><td className="py-1 pr-2"><b>{a.id}</b></td><td className="py-1 pr-2">{a.kind}</td><td className="py-1 pr-2">{a.filename}</td><td className="py-1 pr-2">{a.provenance}</td><td className="py-1 pr-2">{a.rightsStatus}</td><td className={`py-1 pr-2 font-bold ${a.publishable ? 'text-emerald-700' : 'text-amber-700'}`}>{a.publishable ? 'sì' : 'solo interno'}</td></tr>)}</tbody>
              </table></div>
            )}
          </div>
          <div className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
            <h3 className="font-bold">Importa manifest asset (JSON)</h3>
            <p className="text-xs text-stone-500">Accetta un oggetto o un array. Campi: id, kind, filename, provenance, rightsStatus, license, sourceUrl, rightsEvidence, sha256, bytes.</p>
            <textarea aria-label="Manifest asset JSON" rows={6} value={assetJson} onChange={e => setAssetJson(e.target.value)} className="w-full border border-stone-300 px-3 py-2 font-mono text-xs" placeholder='{"assets":[{"id":"ref-01","kind":"original_reference","filename":"01.jpg","provenance":"locale CHIMERA Trieste - Instagram","rightsStatus":"third_party_reference"}]}' />
            <button type="button" onClick={addAssets} className="btn-emotive-primary !px-5 !py-2.5 !text-[10px]">Registra asset</button>
          </div>
        </div>
      )}

      {format && tab === 'bom' && (
        <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
          <h2 className="serif text-xl font-bold">Distinta base AMBRA ({bom.length} voci)</h2>
          <p className="text-xs text-stone-500">{format.bom?.note}</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs">
            <thead className="text-stone-500"><tr><th className="py-2 pr-2">Codice</th><th className="py-2 pr-2">Voce</th><th className="py-2 pr-2">UM</th><th className="py-2 pr-2">Formula quantità</th><th className="py-2 pr-2">Produzione</th><th className="py-2 pr-2">Stato</th><th className="py-2 pr-2">Costo netto</th></tr></thead>
            <tbody>{bom.map((b: any) => <tr key={b.code} className="border-t border-stone-100 align-top"><td className="py-2 pr-2 font-bold">{b.code}</td><td className="py-2 pr-2">{b.item}<div className="text-[11px] text-stone-500 mt-1 max-w-md">{b.note}</div>{b.source && <a className="text-[11px] text-amber-700 underline" href={b.source} target="_blank" rel="noreferrer">scheda fonte</a>}</td><td className="py-2 pr-2">{b.unit}</td><td className="py-2 pr-2">{b.quantityFormula}</td><td className="py-2 pr-2">{b.production}</td><td className="py-2 pr-2">{b.status}</td><td className="py-2 pr-2">{euro(b.unitCostNet)}</td></tr>)}</tbody>
          </table></div>
        </section>
      )}

      {format && tab === 'suppliers' && (
        <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
          <h2 className="serif text-xl font-bold">Fornitori e campioni ({suppliers.length})</h2>
          <p className="text-xs text-stone-500">{format.suppliers?.note}</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs">
            <thead className="text-stone-500"><tr><th className="py-2 pr-2">Fornitore</th><th className="py-2 pr-2">Lotto</th><th className="py-2 pr-2">Prodotto / richiesta</th><th className="py-2 pr-2">Stato</th><th className="py-2 pr-2">Link</th><th className="py-2 pr-2">Costo netto</th></tr></thead>
            <tbody>{suppliers.map((s: any) => <tr key={s.supplier + s.lot} className="border-t border-stone-100 align-top"><td className="py-2 pr-2 font-bold">{s.supplier}</td><td className="py-2 pr-2">{s.lot}</td><td className="py-2 pr-2 max-w-md">{s.request}<div className="text-[11px] text-stone-500 mt-1">{s.note}</div></td><td className="py-2 pr-2">{s.status}</td><td className="py-2 pr-2">{s.link ? <a className="text-amber-700 underline" href={s.link} target="_blank" rel="noreferrer">scheda</a> : '—'}</td><td className="py-2 pr-2">{euro(s.costNet)}</td></tr>)}</tbody>
          </table></div>
        </section>
      )}

      {format && tab === 'costs' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
            <h2 className="serif text-xl font-bold">Tariffe documentate</h2>
            <p className="text-xs text-stone-500">Solo righe con <code>status: "validato"</code> (o documented: true) e <code>source</code> compilata entrano nella stima. Esempio: <code>{'{"rates":{"AM-B01":{"unitCostNet":0,"documented":true,"source":"RFQ n. …"}}}'}</code></p>
            <textarea aria-label="Tariffe JSON" rows={8} value={rateJson} onChange={e => setRateJson(e.target.value)} className="w-full border border-stone-300 px-3 py-2 font-mono text-xs" />
            <button type="button" onClick={saveRateCard} className="btn-emotive-primary !px-5 !py-2.5 !text-[10px]">Salva tariffe</button>
            <p className="text-xs text-stone-500">Tariffe attuali: {Object.keys(detail.rateCard?.rates || {}).length}. Ore produzione e costi restano da RFQ finché non documentati.</p>
          </section>
          <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
            <h2 className="serif text-xl font-bold">Calcolatore marginalità</h2>
            <p className="text-xs text-stone-500">Formula del dossier: <b>prezzo = costo totale / (1 − M)</b>, dove M è il margine sul ricavo. Il calcolatore non inventa costi: usa solo i valori inseriti.</p>
            <div className="grid gap-3 sm:grid-cols-3 text-xs">
              <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Costo totale €</span><input aria-label="Costo totale" className="w-full border border-stone-300 px-3 py-2" value={costInput} onChange={e => setCostInput(e.target.value)} /></label>
              <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Margine % (M)</span><input aria-label="Margine percentuale" className="w-full border border-stone-300 px-3 py-2" value={marginInput} onChange={e => setMarginInput(e.target.value)} /></label>
              <label className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">Prezzo commerciale €</span><input aria-label="Prezzo commerciale" className="w-full border border-stone-300 px-3 py-2" value={priceInput} onChange={e => setPriceInput(e.target.value)} /></label>
            </div>
            <div className="text-sm space-y-1">
              <p>Prezzo da margine: <b>{marginResult.price !== undefined ? euro(marginResult.price) : '—'}</b></p>
              <p>Margine da prezzo: <b>{marginResult.margin !== undefined ? marginResult.margin.toFixed(1) + '%' : '—'}</b></p>
            </div>
          </section>
        </div>
      )}

      {format && tab === 'estimate' && (
        <section className="space-y-3">
          <h2 className="serif text-xl font-bold">Stima parametrica — {format.name}</h2>
          <p className="text-xs text-stone-500">Ambito admin: include tariffe documentate eventualmente salvate e il corrispettivo di progettazione dal listino EMOTIVE esistente. Il risultato resta sempre una <b>stima preliminare</b>.</p>
          <FormatEstimator formatId={selectedId} adminSecret={secret} />
        </section>
      )}

      {format && tab === 'cad' && (
        <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-4">
          <h2 className="serif text-xl font-bold">Libreria CAD / DXF parametrica</h2>
          <p className="text-xs text-stone-500">DXF ASCII R12 generati da formule parametriche originali. Sono tavole di studio: verificare su rilievo e progetto esecutivo. I parametri modificano la geometria.</p>
          <div className="grid gap-3 sm:grid-cols-5 text-xs">
            {Object.entries(cadParams).map(([k, v]) => (
              <label key={k} className="space-y-1"><span className="font-bold uppercase tracking-wider text-stone-500">{k}</span><input type="number" className="w-full border border-stone-300 px-3 py-2" value={v} onChange={e => setCadParams({ ...cadParams, [k]: Number(e.target.value) })} /></label>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {(format.details || []).map((d: any) => (
              <div key={d.id} className="flex items-center justify-between gap-3 rounded border border-stone-200 px-3 py-2 text-sm">
                <span><b>{d.id}</b> — {d.title}</span>
                <button type="button" onClick={() => void downloadDxf(d.id, `${d.id}.dxf`)} className="border border-stone-300 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider hover:border-stone-500">Scarica DXF</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {format && tab === 'workflow' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
            <h2 className="serif text-xl font-bold">Workflow 13 fasi</h2>
            <p className="text-xs text-stone-600">DeepSeek Flash non è multimodale: l'analisi immagini richiede un gateway EROS OS configurato. Il workflow non finge di analizzare foto: senza provider blocca la fase e lo dichiara. Su AMBRA usa il dossier già predisposto.</p>
            <button type="button" disabled={runningJob} onClick={() => void runExistingWorkflow()} className="btn-emotive-primary !px-5 !py-2.5 !text-[10px]">{runningJob ? 'Esecuzione…' : 'Esegui workflow su AMBRA (dossier esistente)'}</button>
            <p className="text-[11px] text-stone-500">Scrive archivio locale (dossier.md, moodboard.json, palette.json, technical-sheet.json, bom.json, provenance.json, showcase-draft.json) e registra il job. Nessuna pubblicazione.</p>
          </section>
          <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
            <h3 className="font-bold">Nuovo format da input (JSON)</h3>
            <p className="text-xs text-stone-500">Input: <code>photos</code> (metadati), <code>operatorTags</code> (oppure gateway), <code>brief</code>, <code>existingRenders</code>. Senza <code>operatorTags</code> né gateway la fase di analisi resta bloccata con motivo esplicito.</p>
            <textarea aria-label="Nuovo format input JSON" rows={6} value={newFormatJson} onChange={e => setNewFormatJson(e.target.value)} className="w-full border border-stone-300 px-3 py-2 font-mono text-xs" placeholder='{"formatId":"nuovo-format","photos":[{"filename":"ref-01.jpg","provenance":"upload Eros","rightsStatus":"owned_original"}],"operatorTags":{"name":"Nuovo Format","category":"retail","palette":[{"area":"Fondo","hex":"#223344"}],"materials":[{"element":"Bancone","proposal":"laminato"}],"bomTemplate":[]}}' />
            <button type="button" disabled={runningJob} onClick={() => void runNewWorkflow()} className="btn-emotive-primary !px-5 !py-2.5 !text-[10px]">Avvia workflow nuovo format</button>
          </section>
          {jobs.length > 0 && (
            <section className="space-y-3">
              {jobs.map((job: any) => (
                <div key={job.id} className="rounded-lg border border-stone-200 bg-white p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2"><b>{job.id}</b><span>· format {job.formatId || '—'}</span><span className={`border px-2 py-0.5 font-bold uppercase ${job.status === 'completed' ? 'border-emerald-400 text-emerald-700' : job.status === 'blocked' ? 'border-amber-400 text-amber-700' : 'border-stone-300 text-stone-600'}`}>{job.status}</span><span className="text-stone-500">analisi immagini: {job.imageAnalysisPerformed ? 'sì' : 'no'}</span></div>
                  <ul className="grid gap-1 sm:grid-cols-2">{(job.steps || []).map((s: any) => <li key={s.key}><b>{s.label}</b>: <span className={s.status === 'done' ? 'text-emerald-700' : s.status === 'blocked' ? 'text-amber-700' : 'text-stone-500'}>{s.status}</span>{s.reason ? ` (${s.reason})` : ''}{s.mode ? ` · ${s.mode}` : ''}</li>)}</ul>
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {format && tab === 'requests' && (
        <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3">
          <h2 className="serif text-xl font-bold">Richieste clienti collegate a {format.name}</h2>
          <p className="text-xs text-stone-500">Preventivi/lead esistenti con formatId = {format.id}. Nessun dato inviato o modificato.</p>
          {requests.length === 0 ? <p className="text-sm text-stone-500">Nessuna richiesta collegata al momento.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-xs">
              <thead className="text-stone-500"><tr><th className="py-1 pr-2">Data</th><th className="py-1 pr-2">Cliente</th><th className="py-1 pr-2">Email</th><th className="py-1 pr-2">Luogo</th><th className="py-1 pr-2">m²</th><th className="py-1 pr-2">Stato</th></tr></thead>
              <tbody>{requests.map((r: any) => <tr key={r.id} className="border-t border-stone-100"><td className="py-1 pr-2">{String(r.created_at || '').slice(0, 16).replace('T', ' ')}</td><td className="py-1 pr-2">{r.clientName}</td><td className="py-1 pr-2">{r.email}</td><td className="py-1 pr-2">{r.location}</td><td className="py-1 pr-2">{r.squareMeters}</td><td className="py-1 pr-2">{r.status}</td></tr>)}</tbody>
            </table></div>
          )}
        </section>
      )}

      {format && tab === 'links' && (
        <section className="rounded-lg border border-stone-200 bg-white p-5 space-y-3 text-sm">
          <h2 className="serif text-xl font-bold">Collegamenti</h2>
          <ul className="space-y-2">
            {Object.entries({ ...(format.links || {}), ...(format.provenance?.archive?.sourceLink ? { archivioChatGPT: format.provenance.archive.sourceLink } : {}) }).map(([k, v]) => (
              <li key={k}><b className="uppercase text-xs tracking-wider text-stone-500">{k}:</b>{' '}{String(v).startsWith('http') ? <a className="text-amber-700 underline break-all" href={String(v)} target="_blank" rel="noreferrer">{String(v)}</a> : <span>{String(v)}</span>}</li>
            ))}
          </ul>
          <div className="grid gap-3 md:grid-cols-2 text-xs">
            <div className="rounded border border-stone-200 p-3"><b>Notion</b><br />Dossier tecnico, distinta base e fornitori sono la fonte documentale master. Il pannello legge la copia strutturata in repo.</div>
            <div className="rounded border border-stone-200 p-3"><b>Drive</b><br />{format.provenance?.archive?.driveStatus}</div>
            <div className="rounded border border-stone-200 p-3"><b>Firebase</b><br />Progetto {format.links?.firebaseProject}: distribuzione dati pubblicati. Nessun dato interno viene pubblicato.</div>
            <div className="rounded border border-stone-200 p-3"><b>CRM SNODO</b><br />Collegamento al preventivatore esistente tramite formatId; nessuna scrittura automatica senza preventivo reale.</div>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer font-bold">Dossier Markdown (bozza locale)</summary>
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded bg-stone-100 p-3">{detail.dossierMarkdown}</pre>
          </details>
        </section>
      )}
    </div>
  );
};

export default FormatFactory;
