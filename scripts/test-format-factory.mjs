// Unit/integration tests for EMOTIVE Format Factory V1.0 (no network, no real Firestore).
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadFormatSeed, loadAllFormatSeeds, validateFormat, renderDossierMarkdown, buildMoodboardSpec, buildTechnicalSheet, createFormatFromAnalysis,
} from "../lib/format-factory/catalog.mjs";
import { CONFIGURATIONS, estimate, normalizeInput, computeQuantities, priceFromMargin, marginFromPrice, EstimatorError } from "../lib/format-factory/estimator.mjs";
import { DETAIL_META, buildDetail, renderDxf, generateCadLibrary } from "../lib/format-factory/dxf.mjs";
import { registerAsset, isPublishableRights, evaluatePublication, buildPublicCatalogEntry } from "../lib/format-factory/rights.mjs";
import { runWorkflow, runWorkflowForExistingFormat, WORKFLOW_STEPS } from "../lib/format-factory/workflow.mjs";
import { createFormatFactoryStore, PublicationGateError } from "../lib/format-factory/store.mjs";

const ambra = loadFormatSeed("ambra");
assert.ok(ambra, "AMBRA seed presente");

// ---------------------------------------------------------------------------
// 1. AMBRA seed integrity (recovered from Notion)
// ---------------------------------------------------------------------------
assert.deepEqual(validateFormat(ambra), []);
assert.equal(ambra.id, "ambra");
assert.equal(ambra.bom.items.length, 24);
assert.equal(ambra.suppliers.suppliers.length, 17);
assert.equal(ambra.palette.length, 9);
assert.equal(ambra.materials.length, 13);
assert.equal(ambra.decorSpecs.rows.length, 8);
assert.equal(ambra.details.length, 7);
assert.equal(ambra.sop.length, 13);
assert.equal(ambra.qaGates.length, 10);
assert.equal(ambra.kind, "concept_in_sviluppo");
assert.equal(ambra.publication.status, "internal_draft");
assert.equal(ambra.publication.showcaseVisible, false);
assert.equal(ambra.provenance.archive.status, "archive_pending");
assert.equal(ambra.assets.length, 0);
// No invented costs, SKU, hours or availability in the recovered BOM/suppliers.
assert.ok(ambra.bom.items.every(b => b.unitCostNet === null && b.hours === null && b.sku === null));
assert.ok(ambra.suppliers.suppliers.every(s => s.costNet === null && s.leadTimeDays === null));
assert.ok(ambra.bom.items.some(b => /AM-B24/.test(b.code)));
assert.ok(loadAllFormatSeeds().every(f => validateFormat(f).length === 0));
console.log("PASS seed AMBRA: 24 BOM, 17 fornitori, 9 palette, 13 materiali, 8 decori, 7 dettagli, 13 SOP, 10 gate; nessun costo/SKU inventato; bozza interna");

// ---------------------------------------------------------------------------
// 2. Estimator
// ---------------------------------------------------------------------------
const baseInput = { configurazione: "signature", superficieMq: 80, sviluppoBanconeMl: 4, sedute: 24, tavoli: 8, attrezzature: 2, materiali: "standard", livelloPersonalizzazione: 1, progettazione: true, trasportoMontaggio: true };
const pub = estimate(ambra, baseInput);
assert.equal(pub.type, "stima_preliminare");
assert.match(pub.disclaimer, /STIMA PRELIMINARE/);
assert.match(pub.disclaimer, /non è un preventivo definitivo/i);
assert.equal(pub.totals.totaleStima, null, "pubblico senza tariffe: nessun totale inventato");
assert.equal(pub.totals.costoTotaleNetto, null);
assert.ok(pub.totals.vociDaQuotare > 0);
assert.ok(pub.lines.every(l => l.unitCostNet === null && l.lineTotal === null));
const q = computeQuantities(normalizeInput(baseInput));
assert.equal(q["AM-B01"].qty, 4);
assert.equal(q["AM-B02"].qty, 4.4);
assert.equal(q["AM-B03"].qty, 10);
assert.equal(q["AM-B07"].qty, 2.6);
assert.equal(q["AM-B14"].qty, 24);
assert.equal(q["AM-B15"].qty, 8);
assert.equal(q["AM-B16"].qty, 88);
assert.equal(q["AM-B10"].qty, null, "quantità non derivabile senza tavole: da_tavole");
assert.equal(q["AM-B18"].qty, null);
// Essential excludes CNC/retrobar/panca; validates allowed material & customization
const ess = estimate(ambra, { ...baseInput, configurazione: "essential", materiali: "standard", livelloPersonalizzazione: 1 });
const excludedCodes = ess.lines.filter(l => !l.included).map(l => l.code);
assert.ok(excludedCodes.includes("AM-B03") && excludedCodes.includes("AM-B10") && excludedCodes.includes("AM-B12"));
assert.equal(ess.configurazione.label, "Essential");
assert.throws(() => estimate(ambra, { ...baseInput, configurazione: "essential", materiali: "premium" }), EstimatorError);
assert.throws(() => estimate(ambra, { ...baseInput, configurazione: "essential", livelloPersonalizzazione: 3 }), EstimatorError);
assert.throws(() => estimate(ambra, { ...baseInput, superficieMq: -5 }), EstimatorError);
// Bespoke includes all 24 lines
const bespoke = estimate(ambra, { ...baseInput, configurazione: "bespoke", materiali: "premium", livelloPersonalizzazione: 3 });
assert.equal(bespoke.lines.filter(l => l.included).length, 24);
// transport/design toggles remove optional lines
const noDesignNoTransport = estimate(ambra, { ...baseInput, progettazione: false, trasportoMontaggio: false });
assert.equal(noDesignNoTransport.lines.find(l => l.code === "AM-B24").included, false);
assert.equal(noDesignNoTransport.lines.find(l => l.code === "AM-B23").included, false);
// Admin with documented rates only: undocumented rates are ignored.
const ratesAll = Object.fromEntries(ambra.bom.items.map(b => [b.code, { unitCostNet: 10, documented: true, source: "RFQ test" }]));
const withRates = estimate(ambra, baseInput, { rateCard: { rates: ratesAll }, designPrice: 900 });
// AMBRA has lines without a computable quantity (e.g. AM-B23 trasporto da pianificare, AM-B10 da tavole):
// the total MUST stay null even with a rate card, while the documented design fee is shown.
assert.equal(withRates.totals.costoTotaleNetto, null);
assert.equal(withRates.totals.documentato, false);
assert.equal(withRates.totals.corrispettivoProgettazione, 900);
assert.ok(withRates.totals.vociConTariffaDocumentata > 0);
assert.ok(withRates.lines.find(l => l.code === "AM-B01").lineTotal > 0);
// Synthetic format where every included line has quantity + documented rate -> total computed.
const miniFormat = { id: "mini", name: "Mini", bom: { items: ambra.bom.items.filter(b => ["AM-B01", "AM-B14"].includes(b.code)) } };
const mini = estimate(miniFormat, { configurazione: "essential", superficieMq: 80, sviluppoBanconeMl: 4, sedute: 24, tavoli: 8, progettazione: false, trasportoMontaggio: false }, { rateCard: { rates: { "AM-B01": { unitCostNet: 100, documented: true, source: "RFQ test" }, "AM-B14": { unitCostNet: 50, documented: true, source: "RFQ test" } } } });
assert.equal(mini.totals.documentato, true);
assert.equal(mini.totals.costoTotaleNetto, 4 * 100 + 24 * 50);
assert.equal(mini.totals.totaleStima, 1600);
const withUndocumented = estimate(ambra, baseInput, { rateCard: { rates: Object.fromEntries(Object.entries(ratesAll).map(([k, v]) => [k, { ...v, documented: false, status: "bozza" }])) } });
assert.equal(withUndocumented.totals.costoTotaleNetto, null);
assert.equal(withUndocumented.totals.vociConTariffaDocumentata, 0);
// Partial rates -> total must stay null
const partialRates = { rates: { "AM-B01": { unitCostNet: 50, documented: true, source: "RFQ" } } };
assert.equal(estimate(ambra, baseInput, { rateCard: partialRates }).totals.costoTotaleNetto, null);
// margin formula (dossier: prezzo = costo/(1-M))
assert.equal(priceFromMargin(700, 30), 1000);
assert.equal(marginFromPrice(700, 1000), 30);
assert.throws(() => priceFromMargin(700, 100), EstimatorError);
console.log("PASS estimator: 3 configurazioni, quantità parametriche, nessun totale senza tariffe documentate, margine costo/(1-M)");

// ---------------------------------------------------------------------------
// 3. DXF library
// ---------------------------------------------------------------------------
assert.equal(DETAIL_META.length, 7);
const cad = generateCadLibrary();
assert.equal(cad.length, 7);
for (const d of cad) {
  assert.ok(d.entities.length > 10, d.detailId + " entità");
  assert.match(d.dxf, /^0\r\nSECTION\r\n2\r\nHEADER/);
  assert.match(d.dxf, /\r\nENTITIES\r\n/);
  assert.match(d.dxf, /AMBRA_GEOM/);
  assert.match(d.dxf, /\r\nEOF\r\n$/);
  assert.ok(/^[\x00-\x7F]*$/.test(d.dxf), "DXF ASCII");
  assert.ok(d.dxf.includes("TARGET DI STUDIO"), "nota target di studio");
  const count = (d.dxf.match(/\r\n0\r\n(LINE|ARC|CIRCLE|TEXT)\r\n/g) || []).length;
  assert.equal(count, d.entities.length);
}
const d02a = renderDxf(buildDetail("D02", { sviluppoBanconeMm: 4000 }));
const d02b = renderDxf(buildDetail("D02", { sviluppoBanconeMm: 6200 }));
assert.notEqual(d02a, d02b);
assert.ok(d02b.includes("SVILUPPO 6200"));
assert.throws(() => buildDetail("D99"), /non valido/);
console.log("PASS CAD/DXF: 7 dettagli parametrici R12, layer, note target di studio, parametri che modificano la geometria");

// ---------------------------------------------------------------------------
// 4. Rights / publication gate
// ---------------------------------------------------------------------------
assert.equal(isPublishableRights("third_party_reference"), false);
assert.equal(isPublishableRights("derived_internal_only"), false);
assert.equal(isPublishableRights("unknown"), false);
assert.equal(isPublishableRights("owned_original"), true);
assert.equal(isPublishableRights("rights_verified"), true);
assert.equal(registerAsset({ id: "x", kind: "original_reference" }).publishable, false);
assert.equal(registerAsset({ id: "y", kind: "original_reference", rightsStatus: "invented" }).rightsStatus, "unknown");
const ambraGate = evaluatePublication(ambra, ambra.assets);
assert.equal(ambraGate.allowed, false);
assert.ok(ambraGate.blockers.includes("nessuna_immagine_con_diritti_verificati"));
const refAsset = registerAsset({ id: "ref-01", kind: "original_reference", filename: "ref-01.jpg", rightsStatus: "third_party_reference", provenance: "locale CHIMERA" });
const renderAsset = registerAsset({ id: "render-01", kind: "derived_render", filename: "render-01.jpg", rightsStatus: "derived_internal_only" });
const gate2 = evaluatePublication({ ...ambra, publication: { ...ambra.publication, galleryAssetIds: ["ref-01", "render-01"] } }, [refAsset, renderAsset]);
assert.equal(gate2.allowed, false);
assert.ok(gate2.publicAssets.length === 0);
assert.equal(buildPublicCatalogEntry(ambra, [refAsset, renderAsset]).published, false);
// A realizzazione cannot be published without verified evidence + consent
const fakeReal = { ...ambra, kind: "realizzazione", publication: { status: "published", showcaseVisible: true, galleryAssetIds: ["owned-01"] }, realization: { verified: false } };
const owned = registerAsset({ id: "owned-01", kind: "owned_photo", filename: "nostra.jpg", rightsStatus: "owned_original", license: "proprietà EMOTIVE", provenance: "cantiere EMOTIVE 2027" });
const realGate = evaluatePublication(fakeReal, [owned]);
assert.ok(realGate.blockers.includes("realizzazione_non_verificata"));
assert.ok(realGate.blockers.includes("consenso_pubblicazione_cliente_mancante"));
// Owned & verified format can publish
const publishable = {
  id: "test-format", slug: "test-format", name: "Test Format", kind: "format_originale", summary: "ok", style: ["minimal"], materials: [{ id: "M1", element: "Banco", proposal: "laminato" }],
  publication: { status: "published", showcaseVisible: true, galleryAssetIds: ["owned-01"] },
};
const okEntry = buildPublicCatalogEntry(publishable, [owned]);
assert.equal(okEntry.published, true);
assert.equal(okEntry.entry.kind, "format_originale");
assert.equal(okEntry.entry.gallery.length, 1);
assert.equal(okEntry.entry.images[0].url, "nostra.jpg");
assert.equal(okEntry.entry.rights[0].rightsStatus, "owned_original");
console.log("PASS diritti: riferimenti terzi e render derivati solo interni; realizzazione richiede verifica+consenso; pubblicazione solo con diritti verificati");

// ---------------------------------------------------------------------------
// 5. Workflow 13 steps
// ---------------------------------------------------------------------------
assert.equal(WORKFLOW_STEPS.length, 13);
const tmp = await mkdtemp(join(tmpdir(), "ff-test-"));
try {
  // No analyzer, no operator tags: must NOT pretend to analyze images.
  const blocked = await runWorkflow({ formatId: "nuovo", photos: [{ filename: "ref-01.jpg" }] }, { archiveDir: join(tmp, "blocked") });
  const analysisStep = blocked.steps.find(s => s.key === "analysis");
  assert.equal(analysisStep.status, "blocked");
  assert.equal(analysisStep.reason, "MULTIMODAL_PROVIDER_UNAVAILABLE");
  assert.equal(analysisStep.imageAnalysisPerformed, false);
  assert.equal(blocked.imageAnalysisPerformed, false);
  assert.equal(blocked.status, "blocked");
  assert.ok(blocked.blockedSteps.some(b => b.key === "analysis"));

  // Fake multimodal analyzer without renderer: analysis OK, render blocked (no fake renders).
  let analyzerCalls = 0;
  const fakeAnalyzer = { async analyze() { analyzerCalls++; return { provider: "fake-vision-test", category: "retail", categoryLabel: "Retail", name: "Test Store", style: ["caldo"], palette: [{ area: "Fondo", hex: "#AABBCC" }], materials: [{ element: "Banco", proposal: "laminato" }], summary: "Concept test", bomTemplate: [{ code: "TS-B01", item: "banco", unit: "ml", quantityFormula: "sviluppo", production: "Factory", status: "Da definire" }] }; } };
  const noRenderer = await runWorkflow({ formatId: "test-store", photos: [{ filename: "ref-01.jpg" }] }, { archiveDir: join(tmp, "norender"), analyzer: fakeAnalyzer });
  assert.equal(analyzerCalls, 1);
  assert.equal(noRenderer.imageAnalysisPerformed, true);
  assert.equal(noRenderer.steps.find(s => s.key === "analysis").mode, "multimodal_analyzer");
  assert.equal(noRenderer.steps.find(s => s.key === "render").status, "blocked");
  assert.equal(noRenderer.steps.find(s => s.key === "render").reason, "RENDER_PROVIDER_UNAVAILABLE");
  assert.equal(noRenderer.artifacts.renders.length, 0);
  assert.equal(noRenderer.steps.find(s => s.key === "suppliers").status, "skipped");
  assert.equal(noRenderer.steps.find(s => s.key === "notion").status, "skipped");
  assert.equal(noRenderer.status, "completed_with_blocks");
  assert.equal(noRenderer.draft.publication.status, "internal_draft");
  assert.equal(noRenderer.draft.publication.showcaseVisible, false);

  // Full run with analyzer + renderer + supplier search + notion adapters.
  const full = await runWorkflow({ formatId: "test-store", photos: [{ filename: "ref-01.jpg", provenance: "owned", rightsStatus: "owned_original" }], brief: { conceptOrigin: "test" } }, {
    archiveDir: join(tmp, "full"),
    analyzer: fakeAnalyzer,
    renderer: { async render() { return { provider: "fake-render", renders: [{ filename: "render-01.png" }] }; } },
    supplierSearch: async () => [{ query: "Banco", matches: [] }],
    notionPublish: async () => ({ url: "https://notion.so/test" }),
  });
  assert.equal(full.status, "completed");
  assert.equal(full.imageAnalysisPerformed, true);
  assert.equal(full.steps.find(s => s.key === "render").mode, "multimodal_render_gateway");
  assert.equal(full.steps.find(s => s.key === "render").count, 1);
  assert.equal(full.steps.find(s => s.key === "notion").status, "done");
  assert.equal(full.steps.find(s => s.key === "links").status, "done");
  assert.equal(full.artifacts.links.estimatorHash, "#create-quote?format=test-store");
  const fullFiles = await readdir(join(tmp, "full"));
  for (const f of ["dossier.md", "moodboard.json", "palette.json", "technical-sheet.json", "bom.json", "suppliers.json", "provenance.json", "format-draft.json", "showcase-draft.json", "workflow.json"]) {
    assert.ok(fullFiles.includes(f), "archivio: " + f);
  }
  const prov = JSON.parse(await readFile(join(tmp, "full", "provenance.json"), "utf8"));
  assert.equal(prov.publicationAllowed, false);
  assert.equal(prov.assets.find(a => a.id === "photo-01").rightsStatus, "owned_original");
  assert.equal(prov.assets.find(a => a.id === "render-01").rightsStatus, "derived_internal_only");
  assert.equal(prov.assets.find(a => a.id === "render-01").internalOnly, true);
  const showDraft = JSON.parse(await readFile(join(tmp, "full", "showcase-draft.json"), "utf8"));
  assert.equal(showDraft.publicationStatus, "internal_draft");
  assert.equal(showDraft.showcaseVisible, false);

  // AMBRA run from recovered dossier: prepared tags, existing renders, no image analysis, no regeneration.
  const ambraRun = await runWorkflowForExistingFormat(ambra, { archiveDir: join(tmp, "ambra") });
  assert.equal(ambraRun.status, "completed");
  assert.equal(ambraRun.imageAnalysisPerformed, false);
  assert.equal(ambraRun.steps.find(s => s.key === "analysis").mode, "operator_prepared_dossier");
  assert.equal(ambraRun.steps.find(s => s.key === "render").mode, "existing_assets");
  assert.equal(ambraRun.artifacts.renders.length, 10, "10 render previsti dal pacchetto, non rigenerati");
  assert.ok(ambraRun.artifacts.renders.every(r => String(r.provenance).startsWith("archivio_atteso")));
  assert.ok(ambraRun.artifacts.renders.every(r => r.generated === false));
  const ambraFiles = await readdir(join(tmp, "ambra"));
  assert.ok(ambraFiles.includes("dossier.md"));
  const ambraDossier = await readFile(join(tmp, "ambra", "dossier.md"), "utf8");
  assert.match(ambraDossier, /AMBRA/);
  assert.match(ambraDossier, /24/);
  console.log("PASS workflow: 13 fasi, nessuna finta analisi immagini, blocchi espliciti, archivio bozza, AMBRA da dossier esistente senza rigenerare render");
} finally {
  await rm(tmp, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// 6. Store, publication gate on save, public projection
// ---------------------------------------------------------------------------
const runtime = await mkdtemp(join(tmpdir(), "ff-store-"));
try {
  const store = createFormatFactoryStore({ runtimeDir: runtime });
  const list = await store.listFormats();
  assert.equal(list.length, 1);
  const loaded = await store.getFormat("ambra");
  assert.equal(loaded.bom.items.length, 24);
  // Editing metadata works and creates a version.
  const updated = await store.saveFormat("ambra", { summary: "Sintesi aggiornata dal test" }, { author: "test" });
  assert.equal(updated.summary, "Sintesi aggiornata dal test");
  assert.equal(updated.versions.length, 2);
  assert.equal(updated.bom.items.length, 24, "BOM seed preservata");
  // Publishing AMBRA is blocked by the gate (no verified images / internal references).
  await assert.rejects(store.saveFormat("ambra", { publication: { status: "published", showcaseVisible: true } }), (e) => e instanceof PublicationGateError && e.blockers.includes("nessuna_immagine_con_diritti_verificati"));
  // Registering third-party refs does not unlock publication.
  const reg = await store.registerAssets("ambra", [{ id: "ref-01", kind: "original_reference", filename: "01.jpg", rightsStatus: "third_party_reference", provenance: "locale CHIMERA Trieste" }, { id: "render-01", kind: "derived_render", filename: "r01.jpg", rightsStatus: "derived_internal_only" }]);
  assert.equal(reg.assets.length, 2);
  assert.equal(reg.gate.allowed, false);
  assert.ok(reg.assets.every(a => a.internalOnly === true));
  await assert.rejects(store.saveFormat("ambra", { publication: { status: "published", showcaseVisible: true } }), PublicationGateError);
  assert.equal((await store.getPublishedFormats()).length, 0);

  // A new format with an owned image and explicit gallery can be published.
  const draft = createFormatFromAnalysis({ formatId: "demo-format", analysis: { name: "Demo Format", category: "retail", palette: [{ area: "Fondo", hex: "#112233" }], materials: [{ element: "Banco", proposal: "laminato" }], bomTemplate: [{ code: "DM-B01", item: "banco", unit: "ml", quantityFormula: "sviluppo", production: "Factory", status: "Da definire" }] } });
  assert.deepEqual(validateFormat(draft), []);
  const { writeFile: wf } = await import("node:fs/promises");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(runtime, "formats"), { recursive: true });
  await wf(join(runtime, "formats", "demo-format.json"), JSON.stringify({ record: { ...draft, assets: [] }, assets: [], updatedAt: new Date().toISOString() }));
  await store.registerAssets("demo-format", [{ id: "own-01", kind: "owned_photo", filename: "demo.jpg", rightsStatus: "owned_original", license: "proprietà EMOTIVE", provenance: "test" }]);
  const pubRecord = await store.saveFormat("demo-format", { publication: { status: "published", showcaseVisible: true, galleryAssetIds: ["own-01"] } }, { author: "test" });
  assert.equal(pubRecord.publication.status, "published");
  const published = await store.getPublishedFormats();
  assert.equal(published.length, 1);
  assert.equal(published[0].formatId, "demo-format");
  assert.equal(published[0].kind, "concept_in_sviluppo");
  const projection = JSON.parse(await readFile(join(runtime, "public", "demo-format.json"), "utf8"));
  assert.equal(projection.published, true);
  // Rate card requires documented source.
  await assert.rejects(store.saveRateCard("ambra", { rates: { "AM-B01": { unitCostNet: 10 } } }), /fonte/);
  const rc = await store.saveRateCard("ambra", { rates: { "AM-B01": { unitCostNet: 50, documented: true, source: "RFQ test" } } });
  assert.equal(rc.rates["AM-B01"].unitCostNet, 50);
  // Jobs persist.
  await store.saveJob({ id: "wf-test", status: "completed", startedAt: new Date().toISOString() });
  assert.equal((await store.listJobs()).length, 1);
  assert.equal((await store.getJob("wf-test")).status, "completed");
  console.log("PASS store: versioni, gate pubblicazione su salvataggio, asset solo interni, proiezione pubblica solo con diritti verificati, rate card documentata");
} finally {
  await rm(runtime, { recursive: true, force: true });
}

// Dossier / moodboard / technical sheet builders
const md = renderDossierMarkdown(ambra);
assert.match(md, /# AMBRA/);
assert.match(md, /AM-B24/);
assert.match(md, /EGGER/);
assert.equal(buildMoodboardSpec(ambra).palette.length, 9);
assert.equal(buildTechnicalSheet(ambra).details.length, 7);
console.log("PASS documenti: dossier markdown, moodboard, scheda tecnica generati dai dati recuperati");
console.log("ALL FORMAT FACTORY TESTS PASS");
