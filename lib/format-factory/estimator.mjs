// EMOTIVE Format Factory — parametric preliminary estimator.
// Rules:
//  - NEVER invent prices, rates, hours, SKU or availability.
//  - Quantities are derived only from explicit parametric formulas; assumptions are
//    listed in the output and remain "da verificare su rilievo".
//  - Money appears only when a documented rate is supplied (rateCard) or when the
//    caller passes the existing documented EMOTIVE design fee.
//  - Output is ALWAYS a "stima preliminare", never a definitive quote.

export const CONFIGURATIONS = {
  essential: {
    id: "essential",
    label: "Essential",
    description: "Configurazione base del format: banco, retrobanco ad archi con finiture standard, sedute e tavoli. Nessun pannello CNC, nessun retrobar traslucido, nessuna panca su misura.",
    maxCustomization: 1,
    allowedMaterialTiers: ["standard"],
    excludedCodes: ["AM-B03", "AM-B10", "AM-B12", "AM-B13", "AM-B19", "AM-B20", "AM-B21", "AM-B22"],
    includedFinishes: ["EGGER H3734 ST9 fronte banco", "EGGER U999 ST76 top nero opaco", "EGGER U311 ST9 retrobanco opaco", "EGGER F030 ST75 tavoli"],
  },
  signature: {
    id: "signature",
    label: "Signature",
    description: "Configurazione completa del concept: aggiunge pannelli curvi/CNC, retrobanco traslucido retroilluminato, panca canalettata, tende, vetri/insegne e cantina.",
    maxCustomization: 2,
    allowedMaterialTiers: ["standard", "premium"],
    excludedCodes: [],
    includedFinishes: ["EGGER H3734 ST9 o H1307 ST19 fronte banco", "Top nero U999 ST76 / F206 ST9 o pietra su RFQ", "Retrobar traslucido dedicato", "Tessuto contract bordeaux"],
  },
  bespoke: {
    id: "bespoke",
    label: "Bespoke",
    description: "Configurazione su misura: tutte le voci Signature con geometrie, materiali e dettagli sviluppati sulla singola commessa. Richiede sempre rilievo, mockup e offerte reali.",
    maxCustomization: 3,
    allowedMaterialTiers: ["standard", "premium"],
    excludedCodes: [],
    includedFinishes: ["Materiali e finiture definiti su campione approvato", "Geometrie e moduli fuori standard", "Pietra/sinterizzato e pannelli speciali su RFQ"],
  },
};

export const MATERIAL_TIERS = {
  standard: { id: "standard", label: "Standard — finiture EGGER indicate nel dossier (da campionare)" },
  premium: { id: "premium", label: "Premium — alternative scure, pietra/sinterizzato, pannelli speciali (da RFQ)" },
};

export const DEFAULT_PARAMS = {
  altezzaFrontaleM: 1.1,      // target di studio D02: piano cliente ~105-115 cm
  profonditaBancoM: 0.65,     // parametro di studio da verificare su attrezzature e passaggi
  passoModuloM: 0.4,          // D01: ritmo modulare 300-500 mm indicativo
  moduliRetrobanco: 3,        // D03: 3 moduli di studio
  ripianiPerModulo: 2,        // parametro di studio
  riservaLed: 1.1,            // riserva parametrica 10% sullo sviluppo LED
};

export class EstimatorError extends Error {
  constructor(message, details = []) { super(message); this.name = "EstimatorError"; this.details = details; }
}

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n) => Math.round((n + Number.EPSILON) * 10000) / 10000;

function numberOr(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(String(value).replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

export function normalizeInput(raw = {}) {
  const errors = [];
  const configurazione = String(raw.configurazione || "signature").toLowerCase();
  if (!CONFIGURATIONS[configurazione]) errors.push("Configurazione non valida: usare essential, signature o bespoke.");
  const superficieMq = numberOr(raw.superficieMq, 80);
  const sviluppoBanconeMl = numberOr(raw.sviluppoBanconeMl, 4);
  const sedute = Math.round(numberOr(raw.sedute, 24));
  const tavoli = Math.round(numberOr(raw.tavoli, 8));
  const attrezzature = Math.round(numberOr(raw.attrezzature, 1));
  const livelloPersonalizzazione = Math.round(numberOr(raw.livelloPersonalizzazione, CONFIGURATIONS[configurazione]?.maxCustomization ?? 1));
  const materiali = String(raw.materiali || "standard").toLowerCase();
  if (!["standard", "premium"].includes(materiali)) errors.push("Materiali non validi: usare standard o premium.");
  if (!(superficieMq > 0 && superficieMq <= 5000)) errors.push("Superficie locale non valida (1–5000 m²).");
  if (!(sviluppoBanconeMl >= 0 && sviluppoBanconeMl <= 200)) errors.push("Sviluppo lineare bancone non valido (0–200 ml).");
  if (!(sedute >= 0 && sedute <= 1000)) errors.push("Numero sedute non valido (0–1000).");
  if (!(tavoli >= 0 && tavoli <= 500)) errors.push("Numero tavoli non valido (0–500).");
  if (!(attrezzature >= 0 && attrezzature <= 20)) errors.push("Postazioni attrezzature non valide (0–20).");
  if (!(livelloPersonalizzazione >= 0 && livelloPersonalizzazione <= 3)) errors.push("Livello di personalizzazione non valido (0–3).");
  const cfg = CONFIGURATIONS[configurazione];
  if (cfg) {
    if (livelloPersonalizzazione > cfg.maxCustomization) {
      errors.push(`La configurazione ${cfg.label} ammette personalizzazione fino a livello ${cfg.maxCustomization} (richiesto ${livelloPersonalizzazione}).`);
    }
    if (!cfg.allowedMaterialTiers.includes(materiali)) {
      errors.push(`La configurazione ${cfg.label} ammette materiali: ${cfg.allowedMaterialTiers.join(", ")}.`);
    }
  }
  const p = raw.parametriTecnici && typeof raw.parametriTecnici === "object" ? raw.parametriTecnici : {};
  const parametri = {};
  for (const [key, fallback] of Object.entries(DEFAULT_PARAMS)) {
    const v = numberOr(p[key], fallback);
    if (!(v > 0)) errors.push(`Parametro tecnico non valido: ${key}.`);
    parametri[key] = v;
  }
  if (!(parametri.moduliRetrobanco >= 1 && parametri.moduliRetrobanco <= 12)) errors.push("Moduli retrobanco non validi (1–12).");
  const pancaMl = raw.pancaMl === undefined || raw.pancaMl === null || raw.pancaMl === "" ? null : numberOr(raw.pancaMl, NaN);
  if (pancaMl !== null && !(pancaMl >= 0 && pancaMl <= 100)) errors.push("Sviluppo panca non valido (0–100 ml).");
  if (errors.length) throw new EstimatorError(errors[0], errors);
  return {
    configurazione, superficieMq, sviluppoBanconeMl, sedute, tavoli, attrezzature,
    livelloPersonalizzazione, materiali,
    progettazione: raw.progettazione !== false,
    trasportoMontaggio: raw.trasportoMontaggio !== false,
    pancaMl, parametriTecnici: parametri,
  };
}

// Returns quantity + basis per BOM code. qty === null means "da rilievo/CAD/RFQ".
export function computeQuantities(input) {
  const p = input.parametriTecnici;
  const ml = input.sviluppoBanconeMl;
  const q = {};
  q["AM-B01"] = { qty: round2(ml), qtyStatus: "calcolata", basis: "sviluppo lineare bancone (input)" };
  q["AM-B02"] = { qty: round2(ml * p.altezzaFrontaleM), qtyStatus: "calcolata", basis: "sviluppo × altezza frontale (parametro di studio)" };
  q["AM-B03"] = { qty: ml > 0 ? Math.ceil(ml / p.passoModuloM) : 0, qtyStatus: "calcolata", basis: "arrotondamento per eccesso sviluppo / passo modulo (parametro di studio)" };
  q["AM-B04"] = { qty: round2(ml * 2 * p.riservaLed), qtyStatus: "calcolata", basis: "sviluppo × 2 (fronte+retro) × riserva parametrica" };
  q["AM-B05"] = { qty: round2(ml * 2 * p.riservaLed), qtyStatus: "calcolata", basis: "uguale allo sviluppo LED calcolato" };
  q["AM-B06"] = { qty: ml > 0 ? 1 : 0, qtyStatus: "calcolata", basis: "1 kit per banco; potenza e circuiti da progetto elettrico" };
  q["AM-B07"] = { qty: round2(ml * p.profonditaBancoM), qtyStatus: "calcolata", basis: "sviluppo × profondità banco (parametro di studio)" };
  q["AM-B08"] = { qty: input.attrezzature, qtyStatus: "calcolata", basis: "postazioni operative richieste (input)" };
  q["AM-B09"] = { qty: p.moduliRetrobanco, qtyStatus: "calcolata", basis: "moduli retrobanco (parametro di studio, default 3 archi)" };
  q["AM-B10"] = { qty: null, qtyStatus: "da_tavole", basis: "area netta dalle tavole CAD + sfrido" };
  q["AM-B11"] = { qty: input.attrezzature >= 0 ? p.ripianiPerModulo * p.moduliRetrobanco : null, qtyStatus: "calcolata", basis: "ripiani per modulo × moduli retrobanco (parametro di studio)" };
  q["AM-B12"] = input.pancaMl !== null
    ? { qty: round2(input.pancaMl), qtyStatus: "calcolata", basis: "sviluppo panca richiesto (input)" }
    : { qty: null, qtyStatus: "da_layout", basis: "sviluppo netto panca da layout" };
  q["AM-B13"] = { qty: null, qtyStatus: "da_tappezziere", basis: "piano di taglio + direzione pelo + sfrido" };
  q["AM-B14"] = { qty: input.sedute, qtyStatus: "calcolata", basis: "numero sedute richieste (input)" };
  q["AM-B15"] = { qty: input.tavoli, qtyStatus: "calcolata", basis: "numero tavoli richiesti (input)" };
  q["AM-B16"] = { qty: round2(input.superficieMq * 1.1), qtyStatus: "calcolata", basis: "superficie locale × 1,10 (sfrido parametrico da schema posa)" };
  q["AM-B17"] = { qty: null, qtyStatus: "da_computo", basis: "superfici × mani / resa scheda tecnica" };
  q["AM-B18"] = { qty: null, qtyStatus: "da_progetto_luce", basis: "progetto illuminotecnico" };
  q["AM-B19"] = { qty: null, qtyStatus: "da_misura", basis: "misura vano + arricciatura" };
  q["AM-B20"] = { qty: null, qtyStatus: "da_rilievo", basis: "rilievo vetraio e grafica" };
  q["AM-B21"] = { qty: null, qtyStatus: "da_layout", basis: "capacità, temperature, layout" };
  q["AM-B22"] = { qty: null, qtyStatus: "da_manutenzione", basis: "lista manutenzione per macchina" };
  q["AM-B23"] = { qty: null, qtyStatus: "da_pianificare", basis: "ore squadra e mezzi pianificati" };
  q["AM-B24"] = { qty: input.progettazione ? 1 : 0, qtyStatus: input.progettazione ? "forfait" : "esclusa", basis: "progettazione, rilievi, sicurezza — preventivo professionisti" };
  return q;
}

function validRate(rateCard, code) {
  const r = rateCard?.rates?.[code];
  if (!r) return null;
  const value = Number(r.unitCostNet);
  if (!Number.isFinite(value) || value < 0) return null;
  // Only documented/validated rates can produce money in a preliminary estimate.
  if (r.documented !== true && r.status !== "validato") return null;
  return { unitCostNet: value, source: r.source || null, updatedAt: r.updatedAt || null };
}

/**
 * Builds the preliminary estimate.
 * @param {object} format  merged AMBRA format record (with bom items array)
 * @param {object} rawInput
 * @param {object} options { rateCard, designPrice }
 */
export function estimate(format, rawInput = {}, options = {}) {
  const input = normalizeInput(rawInput);
  const cfg = CONFIGURATIONS[input.configurazione];
  const bom = Array.isArray(format?.bom?.items) ? format.bom.items : (Array.isArray(format?.bom) ? format.bom : []);
  if (!bom.length) throw new EstimatorError("Distinta base del format non disponibile.");
  const quantities = computeQuantities(input);
  const rateCard = options.rateCard || {};
  const excluded = new Set(cfg.excludedCodes);
  const assumptions = [
    `Parametri tecnici di studio: altezza frontale ${input.parametriTecnici.altezzaFrontaleM} m, profondità banco ${input.parametriTecnici.profonditaBancoM} m, passo modulo ${input.parametriTecnici.passoModuloM} m, ${input.parametriTecnici.moduliRetrobanco} moduli retrobanco, ${input.parametriTecnici.ripianiPerModulo} ripiani/modulo, riserva LED ×${input.parametriTecnici.riservaLed}.`,
    "Le quantità calcolate sono parametriche e indicative: vanno confermate su rilievo metrico, tavole CAD esecutive, layout e RFQ.",
    "Nessuna voce è quotata automaticamente: gli importi compaiono solo con tariffe documentate/validate inserite dall'amministratore o con il corrispettivo di progettazione dal listino EMOTIVE esistente.",
  ];

  const lines = bom.map((row) => {
    const isExcluded = excluded.has(row.code);
    const optionalByInput = (row.code === "AM-B23" && !input.trasportoMontaggio && !isExcluded) ||
      (row.code === "AM-B24" && !input.progettazione && !isExcluded);
    const q = quantities[row.code] || { qty: null, qtyStatus: "da_definire", basis: row.quantityFormula || "" };
    const rate = validRate(rateCard, row.code);
    const qty = q.qty === undefined ? null : q.qty;
    const priced = !isExcluded && !optionalByInput && qty !== null && rate !== null;
    return {
      code: row.code,
      item: row.item,
      unit: row.unit,
      production: row.production || null,
      included: !isExcluded && !optionalByInput,
      inclusion: isExcluded ? "esclusa_configurazione" : optionalByInput ? "esclusa_non_selezionata" : "inclusa",
      qty: isExcluded || optionalByInput ? 0 : qty,
      qtyStatus: isExcluded || optionalByInput ? "esclusa" : q.qtyStatus,
      basis: q.basis,
      unitCostNet: priced ? rate.unitCostNet : null,
      lineTotal: priced ? round2(qty * rate.unitCostNet) : null,
      priceStatus: priced ? "documentato" : "da_quotare",
      rateSource: priced ? rate.source : null,
      bomStatus: row.status || "Da definire",
      note: row.note || "",
    };
  });

  const included = lines.filter(l => l.included);
  const pricedLines = included.filter(l => l.lineTotal !== null);
  const missingQty = included.filter(l => !["esclusa"].includes(l.qtyStatus) && l.qty === null).length;
  const missingRate = included.filter(l => l.qty !== null && l.lineTotal === null).length;
  const allPriced = included.length > 0 && missingQty === 0 && missingRate === 0;

  const designPriceRaw = options.designPrice;
  const designPrice = input.progettazione && Number.isFinite(Number(designPriceRaw)) && Number(designPriceRaw) > 0 ? round2(Number(designPriceRaw)) : null;
  const costoTotaleNetto = allPriced ? round2(pricedLines.reduce((s, l) => s + l.lineTotal, 0)) : null;
  // The grand total is shown only when every included line has a quantity AND a
  // documented rate. The documented design fee is shown separately.
  const totaleStima = costoTotaleNetto !== null ? round2(costoTotaleNetto + (designPrice ?? 0)) : null;

  return {
    type: "stima_preliminare",
    label: "STIMA PRELIMINARE",
    formatId: format?.id || null,
    formatName: format?.name || null,
    disclaimer: "STIMA PRELIMINARE non vincolante: non è un preventivo definitivo. Il preventivo definitivo è redatto solo dopo rilievo metrico, layout approvato e offerte reali dei fornitori (RFQ).",
    configurazione: { id: cfg.id, label: cfg.label, description: cfg.description, includedFinishes: cfg.includedFinishes },
    materiali: MATERIAL_TIERS[input.materiali],
    input,
    assumptions,
    lines,
    totals: {
      documentato: allPriced && (designPrice !== null || !input.progettazione),
      costoTotaleNetto,
      corrispettivoProgettazione: designPrice,
      totaleStima,
      vociIncluse: included.length,
      vociEscluse: lines.length - included.length,
      vociConQuantita: included.filter(l => l.qty !== null).length,
      vociSenzaQuantita: missingQty,
      vociConTariffaDocumentata: pricedLines.length,
      vociDaQuotare: included.filter(l => l.lineTotal === null).length,
      noteImporti: "Importi netti, IVA esclusa da applicare in preventivo. Se un solo dato documentato manca, il totale resta null e la stima mostra le voci da quotare.",
    },
    definitiveQuote: {
      required: true,
      reasons: ["Rilievo metrico e planimetria validati", "Layout, ergonomia e impianti verificati da tecnici", "Campioni materiali approvati", "Offerte reali dei fornitori (RFQ) e ore Factory pianificate"],
    },
    marginFormula: { formula: "prezzo = costo totale / (1 - M)", note: "M è il margine sul ricavo, non un ricarico. Calcolatore disponibile nel pannello admin." },
  };
}

export function priceFromMargin(totalCost, marginPct) {
  const c = Number(totalCost); const m = Number(marginPct);
  if (!Number.isFinite(c) || c < 0) throw new EstimatorError("Costo totale non valido.");
  if (!Number.isFinite(m) || m < 0 || m >= 100) throw new EstimatorError("Margine % non valido (0–99,9).");
  return round2(c / (1 - m / 100));
}

export function marginFromPrice(totalCost, price) {
  const c = Number(totalCost); const p = Number(price);
  if (!Number.isFinite(c) || c < 0) throw new EstimatorError("Costo totale non valido.");
  if (!Number.isFinite(p) || p <= 0) throw new EstimatorError("Prezzo non valido.");
  return round4(((p - c) / p) * 100);
}
