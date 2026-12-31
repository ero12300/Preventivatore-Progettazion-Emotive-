// EMOTIVE Format Factory — reusable 13-step workflow.
// Honest by design: if no multimodal analyzer/renderer is configured the workflow
// NEVER pretends to analyse images. It blocks (or uses operator-prepared tags
// explicitly labelled as such) and records the reason in the job.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildMoodboardSpec, buildTechnicalSheet, createFormatFromAnalysis, renderDossierMarkdown, validateFormat,
} from "./catalog.mjs";
import { registerAsset } from "./rights.mjs";

export const WORKFLOW_STEPS = [
  { key: "intake", label: "1. Intake fotografie e metadati" },
  { key: "analysis", label: "2. Analisi categoria, stile, materiali, componenti" },
  { key: "identity", label: "3. Denominazione di lavoro e identità del concept" },
  { key: "render", label: "4. Instradamento render multimodale fedele" },
  { key: "moodboard", label: "5. Moodboard" },
  { key: "palette", label: "6. Palette colori" },
  { key: "technicalSheet", label: "7. Scheda tecnica" },
  { key: "bom", label: "8. Distinta base parametrica" },
  { key: "suppliers", label: "9. Ricerca fornitori e articoli nei cataloghi EROS OS" },
  { key: "notion", label: "10. Dossier Notion" },
  { key: "archive", label: "11. Archiviazione immagini e documenti" },
  { key: "showcaseDraft", label: "12. Bozza format in vetrina (interna)" },
  { key: "links", label: "13. Collegamento preventivatore e CRM" },
];
const CORE_STEPS = ["intake", "analysis", "identity", "moodboard", "palette", "technicalSheet", "bom", "archive", "showcaseDraft", "links"];

export function createHttpAnalyzer({ gatewayUrl, token, fetchImpl = fetch, timeoutMs = 30_000 } = {}) {
  if (!gatewayUrl) return null;
  return {
    async analyze({ photos, prompt }) {
      const res = await fetchImpl(String(gatewayUrl).replace(/\/$/, "") + "/api/format-factory/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify({ photos, prompt }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error("ANALYZER_HTTP_" + res.status);
      const data = await res.json();
      if (!data || typeof data !== "object" || !data.category) throw new Error("ANALYZER_INVALID_RESPONSE");
      return { ...data, provider: data.provider || "eros_os_gateway", multimodal: true };
    },
  };
}

export function createHttpRenderer({ gatewayUrl, token, fetchImpl = fetch, timeoutMs = 60_000 } = {}) {
  if (!gatewayUrl) return null;
  return {
    async render({ analysis, format, photos }) {
      const res = await fetchImpl(String(gatewayUrl).replace(/\/$/, "") + "/api/format-factory/render", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify({ analysis, format: { id: format.id, name: format.name }, photos }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error("RENDERER_HTTP_" + res.status);
      const data = await res.json();
      if (!Array.isArray(data?.renders)) throw new Error("RENDERER_INVALID_RESPONSE");
      return { renders: data.renders, provider: data.provider || "eros_os_gateway" };
    },
  };
}

function step(key, status, extra = {}) {
  const meta = WORKFLOW_STEPS.find(s => s.key === key);
  return { key, label: meta?.label || key, status, ...extra };
}

async function describePhoto(p) {
  let sha256 = null, bytes = null, available = false;
  if (p?.path) {
    try {
      const buf = await readFile(p.path);
      sha256 = createHash("sha256").update(buf).digest("hex");
      bytes = buf.length;
      available = true;
    } catch { /* file not on disk: metadata only */ }
  }
  return {
    filename: String(p?.filename || p?.path || "senza-nome"),
    path: p?.path || null,
    provenance: p?.provenance || "non specificata",
    sourceUrl: p?.sourceUrl || null,
    rightsStatus: p?.rightsStatus || "unknown",
    sha256, bytes, bytesAvailable: available,
  };
}

/**
 * Runs the 13-step workflow and writes a draft archive (never publishes).
 */
export async function runWorkflow(input = {}, deps = {}) {
  const now = () => (deps.now ? deps.now() : new Date());
  const steps = [];
  const artifacts = {};
  const startedAt = now().toISOString();
  const jobId = "wf-" + randomUUID().slice(0, 8);
  const archiveDir = deps.archiveDir || null;

  // 1. intake
  const photoInputs = Array.isArray(input.photos) ? input.photos : [];
  const photos = [];
  for (const p of photoInputs) photos.push(await describePhoto(p));
  if (!photos.length) {
    steps.push(step("intake", "blocked", { reason: "NO_PHOTOS", note: "Caricare almeno una fotografia, screenshot o render di riferimento." }));
  } else {
    const pendingBytes = photos.filter(p => !p.bytesAvailable).length;
    steps.push(step("intake", "done", { count: photos.length, bytesPending: pendingBytes, note: pendingBytes ? "Alcuni file non sono presenti su disco: registrati solo i metadati." : "" }));
  }

  // 2. analysis — multimodal only when an analyzer is really configured
  let analysis = null;
  const operatorTags = input.operatorTags || null;
  if (deps.analyzer) {
    if (!photos.length) {
      steps.push(step("analysis", "blocked", { reason: "NO_PHOTOS_FOR_ANALYSIS", imageAnalysisPerformed: false }));
    } else {
      try {
        analysis = await deps.analyzer.analyze({
          photos: photos.map(p => ({ filename: p.filename, path: p.path, rightsStatus: p.rightsStatus })),
          prompt: "Identifica categoria, stile, materiali e componenti osservabili del locale commerciale. Non inventare misure, costi o SKU.",
        });
        steps.push(step("analysis", "done", { mode: "multimodal_analyzer", provider: analysis.provider || "gateway", imageAnalysisPerformed: true, category: analysis.category }));
      } catch (error) {
        steps.push(step("analysis", "blocked", { reason: "ANALYZER_FAILED", detail: String(error?.message || "").slice(0, 120), imageAnalysisPerformed: false }));
      }
    }
  } else if (operatorTags) {
    analysis = { ...operatorTags, provider: "operator_prepared_dossier", multimodal: false };
    steps.push(step("analysis", "done", {
      mode: "operator_prepared_dossier", provider: "operator_prepared_dossier", imageAnalysisPerformed: false,
      note: "Nessuna analisi immagine eseguita da questo runtime: dati strutturati forniti da dossier/operatore. DeepSeek Flash non è multimodale.",
    }));
  } else {
    steps.push(step("analysis", "blocked", {
      reason: "MULTIMODAL_PROVIDER_UNAVAILABLE", imageAnalysisPerformed: false,
      note: "Nessun analizzatore multimodale configurato (EROS OS gateway). Non simulare l'analisi immagini: fornire operatorTags da dossier preparato o configurare il gateway.",
    }));
  }

  // 3. identity
  let draft = null;
  if (analysis && (analysis.name || input.formatId)) {
    try {
      draft = createFormatFromAnalysis({
        formatId: input.formatId || analysis.slug || analysis.name,
        analysis,
        brief: { ...(input.brief || {}), summary: input.brief?.summary || analysis.summary },
        links: input.links || {},
        photos,
      });
      const errs = validateFormat(draft);
      if (errs.length) throw new Error(errs.join("; "));
      steps.push(step("identity", "done", { formatId: draft.id, workingTitle: draft.workingTitle, slug: draft.slug, validation: "ok" }));
    } catch (error) {
      steps.push(step("identity", "blocked", { reason: "IDENTITY_INVALID", detail: String(error?.message || "").slice(0, 120) }));
    }
  } else {
    steps.push(step("identity", "blocked", { reason: "MISSING_ANALYSIS" }));
  }

  // 4. render routing
  const existingRenders = Array.isArray(input.existingRenders) ? input.existingRenders : [];
  if (deps.renderer && analysis && draft) {
    try {
      const out = await deps.renderer.render({ analysis, format: draft, photos });
      artifacts.renders = out.renders;
      steps.push(step("render", "done", { mode: "multimodal_render_gateway", provider: out.provider || "gateway", count: out.renders.length }));
    } catch (error) {
      steps.push(step("render", "blocked", { reason: "RENDERER_FAILED", detail: String(error?.message || "").slice(0, 120) }));
    }
  } else if (existingRenders.length) {
    artifacts.renders = existingRenders.map(r => ({ filename: r.filename, provenance: r.provenance || "existing_asset", generated: false }));
    steps.push(step("render", "done", {
      mode: "existing_assets", count: existingRenders.length, note: "Render già disponibili nel pacchetto: nessuna immagine rigenerata.",
    }));
  } else {
    steps.push(step("render", "blocked", {
      reason: "RENDER_PROVIDER_UNAVAILABLE", note: "Nessuno strumento multimodale di render configurato nel gateway EROS OS; nessuna immagine simulata o rigenerata da prompt testuale.",
    }));
  }

  // 5-8. documents
  if (draft) {
    artifacts.moodboard = buildMoodboardSpec(draft);
    steps.push(step("moodboard", "done", { swatches: artifacts.moodboard.palette.length, materials: artifacts.moodboard.materials.length }));

    steps.push(draft.palette.length
      ? step("palette", "done", { count: draft.palette.length, note: "HEX orientativi da campionare" })
      : step("palette", "blocked", { reason: "MISSING_PALETTE" }));

    artifacts.technicalSheet = buildTechnicalSheet(draft);
    steps.push(step("technicalSheet", "done", { materials: draft.materials.length, details: draft.details.length }));

    if (draft.bom.items.length) steps.push(step("bom", "done", { items: draft.bom.items.length, note: "Quantità e costi da rilievo/RFQ: nessun valore inventato" }));
    else steps.push(step("bom", "blocked", { reason: "MISSING_BOM_TEMPLATE", note: "Nessun template di distinta disponibile per la categoria: fornire bomTemplate o creare dalla libreria." }));
  } else {
    for (const key of ["moodboard", "palette", "technicalSheet", "bom"]) steps.push(step(key, "blocked", { reason: "MISSING_ANALYSIS" }));
  }

  // 9. supplier lookup (catalog EROS OS via gateway)
  if (deps.supplierSearch && draft) {
    try {
      const results = await deps.supplierSearch({ format: draft, queries: draft.materials.map(m => m.element) });
      artifacts.supplierMatches = Array.isArray(results) ? results : [];
      steps.push(step("suppliers", "done", { matches: artifacts.supplierMatches.length }));
    } catch (error) {
      steps.push(step("suppliers", "blocked", { reason: "SUPPLIER_CATALOG_FAILED", detail: String(error?.message || "").slice(0, 120) }));
    }
  } else {
    artifacts.supplierMatches = [];
    steps.push(step("suppliers", "skipped", { reason: "CATALOG_GATEWAY_NOT_CONFIGURED", note: "Nessuna corrispondenza attribuita d'ufficio: nessun SKU, prezzo o disponibilità inventato." }));
  }

  // 10. Notion dossier
  const dossierMarkdown = draft ? renderDossierMarkdown(draft) : null;
  if (deps.notionPublish && draft) {
    try {
      const res = await deps.notionPublish({ format: draft, markdown: dossierMarkdown });
      artifacts.notion = res;
      steps.push(step("notion", "done", { url: res?.url || null }));
    } catch (error) {
      steps.push(step("notion", "blocked", { reason: "NOTION_PUBLISH_FAILED", detail: String(error?.message || "").slice(0, 120) }));
    }
  } else {
    steps.push(step("notion", "skipped", { reason: "NOTION_PUBLISH_NOT_CONFIGURED", note: "Dossier pronto in bozza locale (dossier.md); pubblicazione su Notion da eseguire con integrazione autorizzata." }));
  }

  // 11. archive
  if (archiveDir && draft) {
    try {
      await mkdir(archiveDir, { recursive: true });
      const assets = [
        ...photos.map((p, i) => registerAsset({ id: `photo-${String(i + 1).padStart(2, "0")}`, kind: p.provenance === "owned" ? "owned_photo" : "original_reference", filename: p.filename, provenance: p.provenance, rightsStatus: p.rightsStatus, sha256: p.sha256, bytes: p.bytes, sourceUrl: p.sourceUrl })),
        ...(artifacts.renders || []).map((r, i) => registerAsset({ id: `render-${String(i + 1).padStart(2, "0")}`, kind: "derived_render", filename: r.filename, provenance: r.provenance || "existing_asset", rightsStatus: input.renderRightsStatus || "derived_internal_only" })),
      ];
      const written = [];
      const write = async (name, content) => { const p = join(archiveDir, name); await writeFile(p, typeof content === "string" ? content : JSON.stringify(content, null, 2), "utf8"); written.push(name); };
      await write("dossier.md", dossierMarkdown);
      await write("moodboard.json", artifacts.moodboard);
      await write("palette.json", draft.palette);
      await write("technical-sheet.json", artifacts.technicalSheet);
      await write("bom.json", draft.bom);
      await write("suppliers.json", draft.suppliers);
      await write("provenance.json", { formatId: draft.id, assets, publicationAllowed: false, note: "Riferimenti di terzi e render derivati: solo interno finché i diritti non sono verificati." });
      await write("format-draft.json", draft);
      artifacts.archiveDir = archiveDir;
      artifacts.files = [...written, "workflow.json", "showcase-draft.json"];
      steps.push(step("archive", "done", { dir: archiveDir, files: artifacts.files.length, assetsRegistered: assets.length }));
    } catch (error) {
      steps.push(step("archive", "blocked", { reason: "ARCHIVE_WRITE_FAILED", detail: String(error?.message || "").slice(0, 120) }));
    }
  } else {
    steps.push(step("archive", "blocked", { reason: !draft ? "MISSING_ANALYSIS" : "ARCHIVE_DIR_MISSING" }));
  }

  // 12. showcase draft (internal only)
  const showcaseDraft = draft ? {
    formatId: draft.id, kind: draft.kind, publicationStatus: "internal_draft", showcaseVisible: false,
    publicEntry: null,
    note: "Bozza interna: nessuna pubblicazione in vetrina finché il gate diritti/provenienza non è superato.",
  } : null;
  if (archiveDir && showcaseDraft) {
    try { await writeFile(join(archiveDir, "showcase-draft.json"), JSON.stringify(showcaseDraft, null, 2), "utf8"); } catch { /* archive step already reported */ }
  }
  steps.push(showcaseDraft ? step("showcaseDraft", "done", { status: "internal_draft", showcaseVisible: false }) : step("showcaseDraft", "blocked", { reason: "MISSING_ANALYSIS" }));

  // 13. link estimator + CRM
  const links = draft ? {
    estimatorHash: `#create-quote?format=${draft.id}`,
    crmPayload: {
      formatId: draft.id, formatName: draft.name, kind: draft.kind, stage: "format_draft",
      source: "format_factory", cta: "Richiedi preventivo", note: "Collegamento logico: nessun invio o scrittura CRM automatica.",
    },
    formatApi: `/api/format-factory/formats/${draft.id}`,
  } : null;
  steps.push(links ? step("links", "done", { estimatorHash: links.estimatorHash, crmLinked: false, note: "Deep-link preventivatore pronto; CRM SNODO da collegare al primo preventivo reale." }) : step("links", "blocked", { reason: "MISSING_ANALYSIS" }));

  const blockedCore = steps.filter(s => s.status === "blocked" && CORE_STEPS.includes(s.key));
  const blockedOptional = steps.filter(s => s.status === "blocked" && !CORE_STEPS.includes(s.key));
  const status = blockedCore.length ? "blocked" : blockedOptional.length ? "completed_with_blocks" : "completed";
  const finishedAt = now().toISOString();
  const job = {
    id: jobId, formatId: draft?.id || null, status,
    imageAnalysisPerformed: steps.find(s => s.key === "analysis")?.imageAnalysisPerformed === true,
    blockedSteps: [...blockedCore, ...blockedOptional].map(s => ({ key: s.key, reason: s.reason || "BLOCKED" })),
    steps, artifacts: {
      moodboard: artifacts.moodboard || null,
      technicalSheet: artifacts.technicalSheet || null,
      renders: artifacts.renders || [],
      supplierMatches: artifacts.supplierMatches || [],
      archiveDir: artifacts.archiveDir || null,
      links,
    },
    draft, startedAt, finishedAt,
  };
  if (archiveDir && draft) {
    try { await writeFile(join(archiveDir, "workflow.json"), JSON.stringify({ ...job, draft: undefined }, null, 2), "utf8"); } catch { /* ignore */ }
  }
  if (typeof deps.onJob === "function") await deps.onJob(job);
  return job;
}

/** Runs the workflow on a format already recovered from a dossier (e.g. AMBRA). */
export async function runWorkflowForExistingFormat(format, deps = {}) {
  const operatorTags = {
    name: format.name,
    workingTitle: format.workingTitle,
    category: format.category,
    categoryLabel: format.categoryLabel,
    style: format.style || [],
    materials: format.materials || [],
    palette: format.palette || [],
    bomTemplate: format.bom?.items || [],
    summary: format.summary,
    description: format.description,
    compositionRule: format.compositionRule,
    referenceRights: format.provenance?.referenceRights || "third_party_reference",
  };
  const expected = format.provenance?.archive?.expected || { originalReferences: 0, derivedRenders: 0 };
  const pad = (n) => String(n).padStart(2, "0");
  let photos = (format.provenance?.photos || (format.assets || []).filter(a => a.kind === "original_reference").map(a => ({ filename: a.filename, provenance: a.provenance, rightsStatus: a.rightsStatus })));
  if (!photos.length && expected.originalReferences > 0) {
    // Archive package not imported yet: register the expected reference slots (no bytes, internal only).
    photos = Array.from({ length: expected.originalReferences }, (_, i) => ({
      filename: `riferimento-${pad(i + 1)}.jpg`,
      provenance: "archivio V1 in attesa di import (Libreria ChatGPT)",
      rightsStatus: "third_party_reference",
    }));
  }
  let existingRenders = (format.provenance?.renders || (format.assets || []).filter(a => a.kind === "derived_render").map(a => ({ filename: a.filename, provenance: a.provenance })));
  if (!existingRenders.length && expected.derivedRenders > 0) {
    existingRenders = Array.from({ length: expected.derivedRenders }, (_, i) => ({
      filename: `render-${pad(i + 1)}.jpg`,
      provenance: "archivio_atteso:derived_internal_only",
    }));
  }
  return runWorkflow({
    formatId: format.id,
    name: format.name,
    photos,
    operatorTags,
    existingRenders,
    renderRightsStatus: "derived_internal_only",
    brief: { summary: format.summary },
    links: format.links || {},
  }, { ...deps, archiveDir: deps.archiveDir });
}
