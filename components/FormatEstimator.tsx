import React, { useState } from 'react';

type EstimateLine = {
  code: string; item: string; unit: string; inclusion: string; qty: number | null; qtyStatus: string;
  basis: string; unitCostNet: number | null; lineTotal: number | null; priceStatus: string; bomStatus: string;
};
type Estimate = {
  type: string; label: string; disclaimer: string; formatId: string; formatName: string;
  configurazione: { id: string; label: string; description: string; includedFinishes: string[] };
  materiali: { id: string; label: string };
  input: Record<string, any>;
  assumptions: string[];
  lines: EstimateLine[];
  totals: Record<string, any>;
  definitiveQuote: { required: boolean; reasons: string[] };
};

const CONFIGS = [
  { id: 'essential', label: 'Essential' },
  { id: 'signature', label: 'Signature' },
  { id: 'bespoke', label: 'Bespoke' },
];

const euro = (v: number | null) => (v === null || v === undefined ? 'da quotare' : new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(v));

const FormatEstimator: React.FC<{ formatId: string; adminSecret?: string; dark?: boolean; defaultConfig?: string }> = ({ formatId, adminSecret, dark, defaultConfig = 'signature' }) => {
  const [form, setForm] = useState({
    configurazione: defaultConfig, superficieMq: 80, sviluppoBanconeMl: 4, sedute: 24, tavoli: 8,
    attrezzature: 1, materiali: 'standard', livelloPersonalizzazione: 1, progettazione: true, trasportoMontaggio: true, pancaMl: '',
  });
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const set = (patch: Record<string, any>) => setForm(prev => ({ ...prev, ...patch }));

  const run = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true); setError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (adminSecret) headers['x-admin-pricing-secret'] = adminSecret;
      const body: Record<string, any> = { ...form };
      if (body.pancaMl === '' || body.pancaMl === null) delete body.pancaMl; else body.pancaMl = Number(body.pancaMl);
      const res = await fetch(`/api/format-factory/formats/${encodeURIComponent(formatId)}/estimate`, { method: 'POST', headers, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.message || 'Stima non disponibile.');
      setEstimate(data.estimate);
    } catch (err: any) {
      setError(err?.message || 'Errore calcolo stima.');
    } finally { setLoading(false); }
  };

  const panel = dark ? 'border-white/15 bg-white/[0.04] text-white' : 'border-stone-200 bg-white text-stone-900';
  const labelCls = dark ? 'text-white/60' : 'text-stone-500';
  const inputCls = dark ? 'w-full border border-white/20 bg-black/40 px-3 py-2 text-sm text-white' : 'w-full border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900';
  const showMoney = Boolean(adminSecret);

  return (
    <div className="space-y-5">
      <form onSubmit={run} className={`rounded-lg border p-4 md:p-5 space-y-4 ${panel}`}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Configurazione</span>
            <select aria-label="Configurazione" className={inputCls} value={form.configurazione} onChange={e => {
              const configurazione = e.target.value;
              const max = configurazione === 'essential' ? 1 : configurazione === 'signature' ? 2 : 3;
              set({ configurazione, livelloPersonalizzazione: Math.min(form.livelloPersonalizzazione, max), materiali: configurazione === 'essential' ? 'standard' : form.materiali });
            }}>
              {CONFIGS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Superficie locale (m²)</span>
            <input aria-label="Superficie locale" type="number" min={1} max={5000} className={inputCls} value={form.superficieMq} onChange={e => set({ superficieMq: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Sviluppo bancone (ml)</span>
            <input aria-label="Sviluppo bancone" type="number" min={0} max={200} step="0.1" className={inputCls} value={form.sviluppoBanconeMl} onChange={e => set({ sviluppoBanconeMl: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Sedute</span>
            <input aria-label="Sedute" type="number" min={0} max={1000} className={inputCls} value={form.sedute} onChange={e => set({ sedute: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Tavoli</span>
            <input aria-label="Tavoli" type="number" min={0} max={500} className={inputCls} value={form.tavoli} onChange={e => set({ tavoli: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Postazioni attrezzature</span>
            <input aria-label="Attrezzature" type="number" min={0} max={20} className={inputCls} value={form.attrezzature} onChange={e => set({ attrezzature: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Materiali</span>
            <select aria-label="Materiali" className={inputCls} value={form.materiali} onChange={e => set({ materiali: e.target.value })}>
              <option value="standard">Standard (EGGER da campionare)</option>
              <option value="premium">Premium (alternative/pietra su RFQ)</option>
            </select>
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Personalizzazione (0–3)</span>
            <input aria-label="Livello personalizzazione" type="number" min={0} max={3} className={inputCls} value={form.livelloPersonalizzazione} onChange={e => set({ livelloPersonalizzazione: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-xs"><span className={`block font-bold uppercase tracking-wider ${labelCls}`}>Panca (ml, opzionale)</span>
            <input aria-label="Panca ml" type="number" min={0} max={100} step="0.1" className={inputCls} placeholder="da layout" value={form.pancaMl} onChange={e => set({ pancaMl: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 text-xs pt-5"><input type="checkbox" checked={form.progettazione} onChange={e => set({ progettazione: e.target.checked })} /><span>Progettazione e rilievi</span></label>
          <label className="flex items-center gap-2 text-xs pt-5"><input type="checkbox" checked={form.trasportoMontaggio} onChange={e => set({ trasportoMontaggio: e.target.checked })} /><span>Trasporto e montaggio</span></label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={loading} className="btn-emotive-primary !px-6 !py-3 !text-[10px]">
            {loading ? 'Calcolo…' : 'Calcola stima preliminare'}
          </button>
          <p className={`text-[11px] ${labelCls}`}>Stima preliminare parametrica — non è un preventivo definitivo.</p>
        </div>
        {error && <p role="alert" className="rounded border border-red-400/40 bg-red-950/20 px-3 py-2 text-sm text-red-300">{error}</p>}
      </form>

      {estimate && (
        <div className={`rounded-lg border p-4 md:p-5 space-y-4 ${panel}`} data-testid="estimate-result">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className={`text-[10px] font-black uppercase tracking-[0.24em] ${dark ? 'text-brand-gold' : 'text-amber-700'}`}>{estimate.label} · {estimate.configurazione.label}</p>
              <h3 className="serif text-2xl font-bold">{estimate.formatName} — {estimate.configurazione.label}</h3>
              <p className={`mt-1 text-xs leading-relaxed ${labelCls}`}>{estimate.configurazione.description}</p>
            </div>
            <div className="text-right">
              <p className={`text-[10px] uppercase tracking-wider ${labelCls}`}>Totale stima</p>
              <p className="text-xl font-black" data-testid="estimate-total">{euro(estimate.totals.totaleStima)}</p>
              {estimate.totals.corrispettivoProgettazione !== null && (
                <p className="text-[11px]" data-testid="estimate-design-fee">Corrispettivo progettazione (listino EMOTIVE): {euro(estimate.totals.corrispettivoProgettazione)}</p>
              )}
              <p className={`text-[10px] ${labelCls}`}>{showMoney ? 'ambito admin · importi da tariffe documentate' : 'ambito pubblico · importi solo su preventivo definitivo'}</p>
            </div>
          </div>
          <p role="note" className={`rounded border px-3 py-2 text-xs leading-relaxed ${dark ? 'border-brand-gold/30 bg-brand-gold/10 text-white/85' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
            {estimate.disclaimer}
          </p>
          <div className="grid gap-3 sm:grid-cols-3 text-xs">
            <div className={`rounded border p-3 ${dark ? 'border-white/10' : 'border-stone-200'}`}><b>Voci incluse:</b> {estimate.totals.vociIncluse} · esclusive {estimate.totals.vociEscluse}</div>
            <div className={`rounded border p-3 ${dark ? 'border-white/10' : 'border-stone-200'}`}><b>Quantità calcolate:</b> {estimate.totals.vociConQuantita} · da rilievo {estimate.totals.vociSenzaQuantita}</div>
            <div className={`rounded border p-3 ${dark ? 'border-white/10' : 'border-stone-200'}`}><b>Da quotare:</b> {estimate.totals.vociDaQuotare} voci · tariffe documentate {estimate.totals.vociConTariffaDocumentata}</div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className={labelCls}><tr><th className="py-1 pr-2">Voce</th><th className="py-1 pr-2">Inclusione</th><th className="py-1 pr-2">Qtà</th><th className="py-1 pr-2">Stato</th><th className="py-1 pr-2">Base di calcolo</th>{showMoney && <th className="py-1 pr-2">Costo</th>}</tr></thead>
              <tbody>
                {estimate.lines.map(line => (
                  <tr key={line.code} className={`border-t ${dark ? 'border-white/10' : 'border-stone-100'} ${line.included ? '' : 'opacity-45'}`}>
                    <td className="py-1.5 pr-2"><b>{line.code}</b> {line.item}</td>
                    <td className="py-1.5 pr-2">{line.inclusion === 'inclusa' ? 'inclusa' : line.inclusion === 'esclusa_configurazione' ? 'esclusa (config.)' : 'non selezionata'}</td>
                    <td className="py-1.5 pr-2">{line.qty === null || line.qty === undefined ? '—' : `${line.qty} ${line.unit}`}</td>
                    <td className="py-1.5 pr-2">{line.qtyStatus}</td>
                    <td className={`py-1.5 pr-2 ${labelCls}`}>{line.basis}</td>
                    {showMoney && <td className="py-1.5 pr-2">{line.lineTotal === null ? 'da quotare' : euro(line.lineTotal)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 md:grid-cols-2 text-xs">
            <div><p className={`font-bold uppercase tracking-wider ${labelCls}`}>Assunzioni parametriche</p><ul className="mt-1 list-disc space-y-1 pl-4">{estimate.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></div>
            <div><p className={`font-bold uppercase tracking-wider ${labelCls}`}>Per il preventivo definitivo servono</p><ul className="mt-1 list-disc space-y-1 pl-4">{estimate.definitiveQuote.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul></div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FormatEstimator;
