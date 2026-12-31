// Provenance and image-rights policy for Format Factory.
// Third-party references and renders derived from them stay INTERNAL until
// publication rights are verified. No format may be presented as an executed
// EMOTIVE realization without verified evidence.
export const ASSET_KINDS = ["original_reference", "derived_render", "owned_photo", "owned_render", "survey_drawing", "document"];
export const RIGHTS_STATUSES = [
  "third_party_reference",   // screenshot/foto di locali di terzi: solo interno
  "derived_internal_only",   // render derivato da riferimento di terzi: solo interno
  "unknown",                 // diritti non determinati: solo interno
  "owned_original",          // produzione propria documentata
  "licensed",                // licenza documentata
  "rights_verified",         // diritto di pubblicazione verificato con evidenza
];
const PUBLISHABLE = new Set(["owned_original", "licensed", "rights_verified"]);
export const PUBLICATION_KINDS = ["format_originale", "concept_in_sviluppo", "realizzazione"];

export function isPublishableRights(status) {
  return PUBLISHABLE.has(String(status || ""));
}

/** Normalizes an asset manifest entry; unknown rights never become publishable. */
export function registerAsset(raw = {}) {
  const id = String(raw.id || "").trim();
  const kind = String(raw.kind || "unknown");
  const rightsStatus = RIGHTS_STATUSES.includes(raw.rightsStatus) ? raw.rightsStatus : "unknown";
  if (!id) throw new Error("Asset senza id.");
  return {
    id,
    kind: ASSET_KINDS.includes(kind) ? kind : "document",
    filename: String(raw.filename || ""),
    originalFilename: raw.originalFilename ? String(raw.originalFilename) : null,
    sha256: raw.sha256 ? String(raw.sha256) : null,
    bytes: Number.isFinite(Number(raw.bytes)) ? Number(raw.bytes) : null,
    mimeType: raw.mimeType || null,
    provenance: String(raw.provenance || "non specificata"),
    sourceUrl: raw.sourceUrl || null,
    author: raw.author || null,
    rightsStatus,
    license: raw.license || null,
    rightsEvidence: raw.rightsEvidence || null,
    derivativeOf: Array.isArray(raw.derivativeOf) ? raw.derivativeOf : [],
    internalOnly: !isPublishableRights(rightsStatus),
    publishable: isPublishableRights(rightsStatus),
    notes: raw.notes || "",
    registeredAt: raw.registeredAt || new Date().toISOString(),
  };
}

/**
 * Publication gate. Returns { allowed, blockers, publicAssets }.
 * @param {object} format  format record (kind, realization, publication)
 * @param {Array} assets   registered assets for the format
 */
export function evaluatePublication(format, assets = []) {
  const blockers = [];
  const kind = format?.kind;
  if (!PUBLICATION_KINDS.includes(kind)) blockers.push("categoria_format_non_valida");
  const registered = assets.map(a => registerAsset(a));
  const publicAssets = registered.filter(a => a.publishable && a.kind !== "document");
  if (publicAssets.length === 0) blockers.push("nessuna_immagine_con_diritti_verificati");
  const nonPublishable = registered.filter(a => !a.publishable && a.kind !== "document");
  // A published card must never reference internal-only media; publicAssets excludes them,
  // but if a format explicitly lists a gallery with non-publishable assets it is blocked.
  const galleryIds = Array.isArray(format?.publication?.galleryAssetIds) ? format.publication.galleryAssetIds : [];
  const byId = new Map(registered.map(a => [a.id, a]));
  for (const id of galleryIds) {
    if (!byId.has(id) || !byId.get(id).publishable) blockers.push("galleria_contiene_asset_non_pubblicabili:" + id);
  }
  if (kind === "realizzazione") {
    const r = format?.realization;
    if (!r || r.verified !== true || !r.evidence) blockers.push("realizzazione_non_verificata");
    if (!format?.consent?.publicationConsent) blockers.push("consenso_pubblicazione_cliente_mancante");
  }
  if (format?.publication?.status === "internal_draft" && format?.publication?.showcaseVisible === true) {
    // inconsistent state: gate denies
    blockers.push("stato_interno_ma_visibile");
  }
  const unique = [...new Set(blockers)];
  return {
    allowed: unique.length === 0,
    blockers: unique,
    publicAssets,
    internalAssets: registered.filter(a => !a.publishable),
    nonPublishableCount: nonPublishable.length,
  };
}

/** Public catalog card; returns null unless the publication gate passes. */
export function buildPublicCatalogEntry(format, assets = []) {
  const gate = evaluatePublication(format, assets);
  if (!gate.allowed) return { published: false, blockers: gate.blockers, entry: null };
  const gallery = gate.publicAssets.map(a => ({ url: a.sourceUrl || a.filename, filename: a.filename, type: a.mimeType, rightsStatus: a.rightsStatus }));
  return {
    published: true,
    blockers: [],
    entry: {
      id: "format-" + String(format.slug || format.id),
      formatId: format.id,
      kind: format.kind,
      name: format.name,
      subtitle: format.workingTitle || format.categoryLabel || "",
      category: format.categoryLabel || format.category || "",
      description: format.summary || format.description || "",
      classification: format.kind === "realizzazione" ? "Realizzazione eseguita" : format.kind === "concept_in_sviluppo" ? "Concept in sviluppo" : "Format originale personalizzabile",
      materials: Array.isArray(format.materials) ? format.materials.map(m => ({ id: m.id, element: m.element, proposal: m.proposal })) : [],
      characteristics: Array.isArray(format.characteristics) ? format.characteristics : (format.style || []),
      gallery,
      imageUrl: gallery[0]?.url || null,
      images: gallery,
      rights: gate.publicAssets.map(a => ({ assetId: a.id, rightsStatus: a.rightsStatus, license: a.license, evidence: a.rightsEvidence })),
      estimateEnabled: true,
    },
  };
}
