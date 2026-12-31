// Format catalog loader + dossier/moodboard/technical sheet builders.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAsset } from "./rights.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_CANDIDATES = [
  resolve(HERE, "..", "..", "data", "format-factory"),
  resolve(process.cwd(), "data", "format-factory"),
  "/var/task/data/format-factory",
];
export const DATA_ROOT = process.env.FORMAT_FACTORY_DATA_DIR || DATA_CANDIDATES.find(p => existsSync(join(p, "formats"))) || DATA_CANDIDATES[0];
export const FORMATS_ROOT = join(DATA_ROOT, "formats");

function readJson(path, fallback = null) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return fallback; }
}

export function listFormatIds() {
  if (!existsSync(FORMATS_ROOT)) return [];
  return readdirSync(FORMATS_ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
}

/** Loads a format seed folder (format.json + bom.json + suppliers.json + assets.json). */
export function loadFormatSeed(id) {
  const dir = join(FORMATS_ROOT, id);
  const format = readJson(join(dir, "format.json"));
  if (!format) return null;
  const bom = readJson(join(dir, "bom.json"), { items: [] });
  const suppliers = readJson(join(dir, "suppliers.json"), { suppliers: [] });
  const assetsFile = readJson(join(dir, "assets.json"), { assets: [] });
  const assets = (assetsFile.assets || []).map(a => registerAsset({ ...a, registeredAt: a.registeredAt || assetsFile.updatedAt || format.updatedAt }));
  return { ...format, bom, suppliers, assets, _dir: dir, _assetsMeta: { archive: assetsFile.archive || null, updatedAt: assetsFile.updatedAt || null } };
}

export function loadAllFormatSeeds() {
  return listFormatIds().map(loadFormatSeed).filter(Boolean);
}

/** Structural validation of a format record (blocks malformed admin edits). */
export function validateFormat(format) {
  const errors = [];
  if (!format || typeof format !== "object") return ["format non valido"];
  if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(String(format.id || ""))) errors.push("id non valido (slug minuscolo)");
  if (!String(format.name || "").trim()) errors.push("nome mancante");
  if (!["format_originale", "concept_in_sviluppo", "realizzazione"].includes(format.kind)) errors.push("kind non valido");
  if (!["concept_in_sviluppo", "progettazione", "validato", "pubblicato", "archiviato"].includes(format.status)) errors.push("status non valido");
  if (!format.publication || !["internal_draft", "ready_for_review", "published", "archived"].includes(format.publication.status)) errors.push("publication.status non valido");
  if (format.publication?.status === "published" && format.publication?.showcaseVisible !== true) errors.push("published richiede showcaseVisible=true");
  if (format.kind === "realizzazione" && format.publication?.status === "published" && format.realization?.verified !== true) errors.push("realizzazione pubblicata richiede realization.verified=true");
  if (format.bom && !Array.isArray(format.bom.items)) errors.push("bom.items deve essere un array");
  if (format.palette && !Array.isArray(format.palette)) errors.push("palette deve essere un array");
  return errors;
}

export function buildMoodboardSpec(format) {
  return {
    formatId: format.id,
    title: format.name,
    conceptLine: format.workingTitle || format.name,
    rule: format.compositionRule || "",
    palette: (format.palette || []).map(p => ({ code: p.code, label: p.area || p.label, hex: p.hex, finish: p.finish, note: p.note })),
    materials: (format.materials || []).map(m => ({ id: m.id, element: m.element, proposal: m.proposal })),
    decorReferences: (format.decorSpecs?.rows || []).map(r => ({ use: r.use, code: r.code, decor: r.decor, url: r.url })),
    moodKeywords: format.style || [],
    layoutHint: "Griglia editoriale: 1 immagine hero, 9 swatch palette con codice HEX orientativo, 6-8 materiali con campione fisico, regola compositiva 60/25/15.",
    imageRights: format.provenance?.referenceRights || "unknown",
    publicationAllowed: false,
    note: "Moodboard digitale interno: i colori sono target visivi, non codici campionati. Approvazione con campioni fisici in luce 2700–3000 K.",
    generatedAt: new Date().toISOString(),
  };
}

export function buildTechnicalSheet(format) {
  return {
    formatId: format.id,
    name: format.name,
    workingTitle: format.workingTitle,
    category: format.category,
    categoryLabel: format.categoryLabel,
    status: format.status,
    kind: format.kind,
    description: format.summary || format.description || "",
    compositionRule: format.compositionRule || "",
    finishes: format.decorSpecs || null,
    details: (format.details || []).map(d => ({ id: d.id, title: d.title, targets: d.targets || [], note: d.note || "" })),
    materials: format.materials || [],
    qaGates: format.qaGates || [],
    sop: format.sop || [],
    specs: format.engineering?.areas || [],
    disclaimer: "Scheda tecnica di concept: quote target di studio da verificare su rilievo; nessuna certificazione, SKU, disponibilità o costo è dichiarato senza documento.",
  };
}

/** Builds a draft format record from workflow analysis/operator tags (new formats). */
export function createFormatFromAnalysis({ formatId, analysis, brief = {}, links = {}, photos = [] }) {
  const slug = String(formatId || analysis?.name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  if (!slug) throw new Error("Impossibile generare un id format.");
  const name = String(analysis?.name || slug.toUpperCase()).trim();
  const palette = (analysis?.palette || []).map((p, i) => ({
    code: p.code || `${slug.slice(0, 2).toUpperCase()}-C${String(i + 1).padStart(2, "0")}`,
    area: p.area || p.label || "Colore",
    hex: /^#[0-9a-fA-F]{6}$/.test(String(p.hex || "")) ? p.hex : null,
    finish: p.finish || "da definire su campione",
    note: "Target visivo da campionare",
  }));
  const materials = (analysis?.materials || []).map((m, i) => ({
    id: m.id || `${slug.slice(0, 2).toUpperCase()}-M${String(i + 1).padStart(2, "0")}`,
    element: m.element || m.label || "Materiale",
    proposal: m.proposal || m.note || "da definire",
    alternative: m.alternative || "",
  }));
  const bomTemplate = Array.isArray(analysis?.bomTemplate) ? analysis.bomTemplate : [];
  return {
    schemaVersion: 1,
    id: slug,
    slug,
    name,
    workingTitle: analysis?.workingTitle || `${name} | ${analysis?.categoryLabel || "Format EMOTIVE"}`,
    category: analysis?.category || "format_commerciale",
    categoryLabel: analysis?.categoryLabel || "Format commerciale personalizzabile",
    style: Array.isArray(analysis?.style) ? analysis.style : [],
    kind: "concept_in_sviluppo",
    status: "concept_in_sviluppo",
    statusLabel: "Concept in sviluppo — da validare",
    summary: analysis?.summary || brief?.summary || "Concept in sviluppo generato dal workflow Format Factory.",
    description: analysis?.description || "",
    compositionRule: analysis?.compositionRule || "",
    palette,
    materials,
    details: [],
    sop: [],
    qaGates: [],
    bom: { items: bomTemplate },
    suppliers: { suppliers: [] },
    publication: {
      status: "internal_draft", showcaseVisible: false, publicCatalog: false,
      reason: "Bozza generata da workflow: richiede verifica dati, diritti e approvazione.",
      gateToPublish: ["verifica_dati", "diritti_immagini_verificati", "approvazione_eros"],
      galleryAssetIds: [],
    },
    internalOnly: true,
    provenance: {
      conceptOrigin: brief?.conceptOrigin || "Format Factory workflow",
      referenceRights: analysis?.referenceRights || "unknown",
      publicationAllowed: false,
      photos: photos.map(p => ({ filename: p.filename, provenance: p.provenance || "non specificata", rightsStatus: p.rightsStatus || "unknown" })),
    },
    links: { ...links },
    versions: [{ version: "0.1-draft", date: new Date().toISOString().slice(0, 10), author: "Format Factory", note: "Bozza generata dal workflow" }],
    createdAt: new Date().toISOString().slice(0, 10),
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

export function renderDossierMarkdown(format) {
  const lines = [];
  const bomItems = format.bom?.items || [];
  const suppliers = format.suppliers?.suppliers || [];
  lines.push(`# ${format.name} — ${format.workingTitle || "Format EMOTIVE"}`, "");
  lines.push(`> ${format.internalOnly ? "INTERNO • " : ""}EMOTIVE Format Factory V1.0 — ${format.statusLabel || format.status}`, "");
  if (format.provenance?.referenceNote) lines.push(format.provenance.referenceNote, "");
  lines.push("## Identità", "", `- ID: \`${format.id}\``, `- Categoria: ${format.categoryLabel || format.category}`, `- Stato: ${format.status}`, `- Pubblicazione: ${format.publication?.status} — ${format.publication?.reason || ""}`, "");
  if (format.summary) lines.push(format.summary, "");
  if (format.compositionRule) lines.push(`**Regola compositiva:** ${format.compositionRule}`, "");
  if (format.palette?.length) {
    lines.push("## Palette colori (target visivi)", "", "| Codice | Area | HEX | Finitura |", "| --- | --- | --- | --- |");
    for (const p of format.palette) lines.push(`| ${p.code} | ${p.area} | ${p.hex || "—"} | ${p.finish || ""} |`);
    lines.push("", format.paletteNote || "", "");
  }
  if (format.materials?.length) {
    lines.push("## Abaco materiali", "", "| ID | Elemento | Proposta | Alternativa |", "| --- | --- | --- | --- |");
    for (const m of format.materials) lines.push(`| ${m.id} | ${m.element} | ${m.proposal} | ${m.alternative || ""} |`);
    lines.push("");
  }
  if (format.decorSpecs?.rows?.length) {
    lines.push(`## Capitolato decorativi ${format.decorSpecs.manufacturer || ""}`, "", "| Impiego | Codice | Decoro | Specifica |", "| --- | --- | --- | --- |");
    for (const r of format.decorSpecs.rows) lines.push(`| ${r.use} | ${r.code} | ${r.decor} | ${r.spec} |`);
    lines.push("");
  }
  if (format.details?.length) {
    lines.push("## Dettagli costruttivi (target di studio)", "");
    for (const d of format.details) {
      lines.push(`### ${d.id} — ${d.title}`, "");
      for (const t of d.targets || []) lines.push(`- ${t}`);
      if (d.note) lines.push(`- Nota: ${d.note}`);
      lines.push("");
    }
  }
  if (bomItems.length) {
    lines.push("## Distinta base", "", "| Codice | Voce | UM | Formula quantità | Produzione | Stato | Costo |", "| --- | --- | --- | --- | --- | --- | --- |");
    for (const b of bomItems) lines.push(`| ${b.code} | ${b.item} | ${b.unit} | ${b.quantityFormula} | ${b.production} | ${b.status} | ${b.unitCostNet == null ? "da RFQ" : b.unitCostNet} |`);
    lines.push("", `_${format.bom?.note || ""}_`, "");
  }
  if (suppliers.length) {
    lines.push("## Fornitori e campioni", "", "| Fornitore | Lotto | Richiesta | Stato |", "| --- | --- | --- | --- |");
    for (const s of suppliers) lines.push(`| ${s.supplier} | ${s.lot} | ${s.request} | ${s.status} |`);
    lines.push("");
  }
  if (format.sop?.length) {
    lines.push("## SOP — dal riferimento al locale consegnato", "");
    format.sop.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    lines.push("");
  }
  if (format.qaGates?.length) {
    lines.push("## QA e gate", "");
    for (const g of format.qaGates) lines.push(`- [${g.status === "chiuso" ? "x" : " "}] ${g.id}: ${g.label}`);
    lines.push("");
  }
  if (format.links) {
    lines.push("## Collegamenti", "");
    for (const [k, v] of Object.entries(format.links)) if (v) lines.push(`- ${k}: ${v}`);
    lines.push("");
  }
  lines.push(`_Generato da EMOTIVE Format Factory V1.0 il ${new Date().toISOString().slice(0, 10)}. Nessun costo, SKU, disponibilità o certificazione inventata._`);
  return lines.join("\n");
}
