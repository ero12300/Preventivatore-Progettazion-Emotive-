// Persistence for Format Factory admin data.
// Production (Firestore configured): collections emotive_format_factory_formats / _jobs / _ratecards.
// Local / tests: JSON files under data/format-factory/runtime.
import { mkdir, readFile, readdir, writeFile, rename } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAllFormatSeeds, loadFormatSeed, validateFormat } from "./catalog.mjs";
import { buildPublicCatalogEntry, evaluatePublication, registerAsset } from "./rights.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_RUNTIME_DIR = resolve(HERE, "..", "..", "data", "format-factory", "runtime");
const COLL = { formats: "emotive_format_factory_formats", jobs: "emotive_format_factory_jobs", ratecards: "emotive_format_factory_ratecards", public: "emotive_format_factory_public" };

export class PublicationGateError extends Error {
  constructor(blockers) { super("Pubblicazione bloccata: " + blockers.join(", ")); this.name = "PublicationGateError"; this.blockers = blockers; }
}
export class FormatValidationError extends Error {
  constructor(errors) { super("Format non valido: " + errors.join("; ")); this.name = "FormatValidationError"; this.errors = errors; }
}

const EDITABLE_FIELDS = ["name", "workingTitle", "categoryLabel", "summary", "description", "compositionRule", "status", "statusLabel", "designStatus", "designGate", "kind", "style", "palette", "materials", "characteristics", "publication", "realization", "consent", "links", "provenance", "qaGates"];

async function fileJson(path, fallback = null) { try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; } }
async function fileWrite(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + ".tmp-" + Date.now();
  await writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await rename(tmp, path);
}

export function createFormatFactoryStore({ runtimeDir = DEFAULT_RUNTIME_DIR, db = null, seedLoader = loadAllFormatSeeds } = {}) {
  const seeds = new Map(seedLoader().map(f => [f.id, f]));
  const useFirestore = Boolean(db);

  async function readDoc(coll, id) {
    if (useFirestore) {
      const snap = await db.collection(coll).doc(id).get();
      return snap.exists ? snap.data() : null;
    }
    return fileJson(join(runtimeDir, coll.replace("emotive_format_factory_", ""), id + ".json"));
  }
  async function writeDoc(coll, id, data) {
    if (useFirestore) { await db.collection(coll).doc(id).set(data, { merge: true }); return; }
    await fileWrite(join(runtimeDir, coll.replace("emotive_format_factory_", ""), id + ".json"), data);
  }
  async function listDocs(coll) {
    if (useFirestore) {
      const snap = await db.collection(coll).get();
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    }
    let names = [];
    try { names = await readdir(join(runtimeDir, coll.replace("emotive_format_factory_", ""))); } catch { return []; }
    const out = [];
    for (const name of names.filter(n => n.endsWith(".json"))) {
      const data = await fileJson(join(runtimeDir, coll.replace("emotive_format_factory_", ""), name));
      if (data) out.push({ id: name.replace(/\.json$/, ""), ...data });
    }
    return out;
  }

  function mergeRecord(seed, overrideRecord) {
    if (!seed) return overrideRecord || null;
    if (!overrideRecord) return seed;
    const merged = { ...seed, ...overrideRecord };
    merged.bom = overrideRecord.bom || seed.bom;
    merged.suppliers = overrideRecord.suppliers || seed.suppliers;
    merged.assets = Array.isArray(overrideRecord.assets) ? overrideRecord.assets : seed.assets;
    merged.publication = { ...(seed.publication || {}), ...(overrideRecord.publication || {}) };
    merged.provenance = { ...(seed.provenance || {}), ...(overrideRecord.provenance || {}) };
    merged.links = { ...(seed.links || {}), ...(overrideRecord.links || {}) };
    return merged;
  }

  async function getFormat(id) {
    const seed = seeds.get(id) || loadFormatSeed(id);
    const override = await readDoc(COLL.formats, id);
    const record = mergeRecord(seed, override?.record || null);
    if (record && override?.assets && !override?.record?.assets) record.assets = override.assets;
    if (record && !Array.isArray(record.assets)) record.assets = [];
    return record;
  }

  async function listFormats() {
    const overrides = await listDocs(COLL.formats);
    const ids = new Set([...seeds.keys(), ...overrides.map(o => o.id)]);
    const out = [];
    for (const id of ids) {
      const rec = await getFormat(id);
      if (rec) out.push(rec);
    }
    return out.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
  }

  async function getAssets(id) {
    const format = await getFormat(id);
    return Array.isArray(format?.assets) ? format.assets : [];
  }

  async function registerAssets(id, incoming) {
    const format = await getFormat(id);
    if (!format) throw new Error("Format non trovato: " + id);
    const existing = await getAssets(id);
    const byId = new Map(existing.map(a => [a.id, a]));
    const added = [];
    for (const raw of incoming || []) {
      const asset = registerAsset({ ...raw, registeredAt: raw.registeredAt || new Date().toISOString() });
      byId.set(asset.id, asset);
      added.push(asset);
    }
    const assets = [...byId.values()];
    const override = await readDoc(COLL.formats, id) || {};
    const record = mergeRecord(format, override.record || { ...format });
    record.assets = assets;
    await writeDoc(COLL.formats, id, { record: { ...(override.record || {}), assets }, assets, updatedAt: new Date().toISOString() });
    return { assets, added: added.map(a => a.id), gate: evaluatePublication(record, assets) };
  }

  async function saveFormat(id, patch = {}, { author = "admin" } = {}) {
    const current = await getFormat(id);
    if (!current) throw new Error("Format non trovato: " + id);
    const cleanPatch = {};
    for (const field of EDITABLE_FIELDS) if (patch[field] !== undefined) cleanPatch[field] = patch[field];
    if (cleanPatch.publication) cleanPatch.publication = { ...(current.publication || {}), ...cleanPatch.publication };
    if (cleanPatch.qaGates) {
      if (!Array.isArray(cleanPatch.qaGates)) throw new FormatValidationError(["qaGates deve essere un array"]);
      cleanPatch.qaGates = cleanPatch.qaGates.map(g => ({ ...g, status: g.status === "chiuso" ? "chiuso" : "aperto" }));
    }
    if (cleanPatch.realization && typeof cleanPatch.realization === "object") cleanPatch.realization = { ...(current.realization || {}), ...cleanPatch.realization };
    // Publication transitions go through the rights/evidence gate.
    const wantsPublish = cleanPatch.publication?.status === "published" || cleanPatch.publication?.showcaseVisible === true;
    if (cleanPatch.publication && (cleanPatch.publication.status === "published" || cleanPatch.publication.showcaseVisible === true)) {
      if (normalizePublicationStatus(cleanPatch.publication) === "published") {
        const candidate = { ...current, ...cleanPatch, publication: { ...(current.publication || {}), ...cleanPatch.publication } };
        const gate = evaluatePublication(candidate, current.assets || []);
        if (!gate.allowed) throw new PublicationGateError(gate.blockers);
        cleanPatch.publication = { ...cleanPatch.publication, status: "published", publishedAt: new Date().toISOString() };
        cleanPatch.status = cleanPatch.status || "pubblicato";
      }
    } else if (wantsPublish) {
      const candidate = { ...current, ...cleanPatch, publication: { ...(current.publication || {}), ...cleanPatch.publication } };
      const gate = evaluatePublication(candidate, current.assets || []);
      if (!gate.allowed) throw new PublicationGateError(gate.blockers);
    }
    const candidate = { ...current, ...cleanPatch };
    const errors = validateFormat(candidate);
    if (errors.length) throw new FormatValidationError(errors);
    const version = `1.${(current.versions?.length || 1)}-admin`;
    candidate.versions = [...(current.versions || []), { version, date: new Date().toISOString(), author, note: patch.versionNote || "Modifica dal pannello Format Factory" }];
    candidate.updatedAt = new Date().toISOString();
    // Persist only the fields needed to rebuild the record on top of the seed.
    const override = await readDoc(COLL.formats, id) || {};
    const storedRecord = { ...(override.record || {}), ...cleanPatch, versions: candidate.versions, updatedAt: candidate.updatedAt, assets: current.assets || [] };
    await writeDoc(COLL.formats, id, { record: storedRecord, assets: current.assets || [], updatedAt: candidate.updatedAt });
    await syncPublicProjection(id, candidate);
    return getFormat(id);
  }

  // Maintains the public projection doc read by the showcase endpoint.
  // Only explicitly published formats passing the rights/evidence gate are written as published.
  async function syncPublicProjection(id, format) {
    if (format?.publication?.status === "published" && format?.publication?.showcaseVisible === true) {
      const res = buildPublicCatalogEntry(format, format.assets || []);
      if (res.published && res.entry) {
        await writeDoc(COLL.public, id, { published: true, entry: res.entry, updatedAt: new Date().toISOString() });
        return;
      }
    }
    await writeDoc(COLL.public, id, { published: false, updatedAt: new Date().toISOString() });
  }

  async function getRateCard(id) {
    const data = await readDoc(COLL.ratecards, id);
    return data?.rateCard || { formatId: id, updatedAt: null, rates: {} };
  }
  async function saveRateCard(id, rateCard, { author = "admin" } = {}) {
    if (!rateCard || typeof rateCard.rates !== "object") throw new Error("rateCard non valida");
    const clean = { formatId: id, updatedAt: new Date().toISOString(), updatedBy: author, rates: {} };
    for (const [code, r] of Object.entries(rateCard.rates || {})) {
      if (!/^[A-Z0-9-]{3,20}$/.test(code)) throw new Error("Codice voce non valido: " + code);
      const value = Number(r?.unitCostNet);
      const documented = r?.documented === true || r?.status === "validato";
      if (!Number.isFinite(value) || value < 0) throw new Error("Costo non valido per " + code);
      if (!documented || !String(r?.source || "").trim()) throw new Error("Tariffa " + code + ": servono documentazione (status validato/documented=true) e fonte.");
      clean.rates[code] = { unitCostNet: value, documented: true, status: "validato", source: String(r.source).trim(), updatedAt: clean.updatedAt };
    }
    await writeDoc(COLL.ratecards, id, { rateCard: clean });
    return clean;
  }

  async function saveJob(job) {
    if (!job?.id) throw new Error("job id mancante");
    await writeDoc(COLL.jobs, job.id, { job, updatedAt: new Date().toISOString() });
    return job;
  }
  async function listJobs() {
    const rows = await listDocs(COLL.jobs);
    return rows.map(r => r.job).filter(Boolean).sort((a, b) => String(b.startedAt || "").localeCompare(String(a.startedAt || ""))).slice(0, 50);
  }
  async function getJob(id) {
    const row = await readDoc(COLL.jobs, id);
    return row?.job || null;
  }

  /** Public catalog entries only: publication gate enforced again at read time. */
  async function getPublishedFormats() {
    const formats = await listFormats();
    const out = [];
    for (const f of formats) {
      if (f.publication?.status !== "published" || f.publication?.showcaseVisible !== true) continue;
      const res = buildPublicCatalogEntry(f, f.assets || []);
      if (res.published && res.entry) out.push(res.entry);
    }
    return out;
  }

  return { getFormat, listFormats, getAssets, registerAssets, saveFormat, getRateCard, saveRateCard, saveJob, listJobs, getJob, getPublishedFormats, seedIds: () => [...seeds.keys()] };
}

function normalizePublicationStatus(pub) {
  return pub?.status === "published" ? "published" : pub?.status || "internal_draft";
}
