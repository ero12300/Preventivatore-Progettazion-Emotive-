// Imports an ALREADY EXTRACTED archive folder (e.g. AMBRA V1 package) without
// regenerating or deleting anything. Files are copied to a private gitignored folder
// and an asset manifest (for the admin panel) is produced.
// Usage: node scripts/format-factory/import-archive.mjs --format ambra --dir <extracted> [--apply]
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAsset } from "../../lib/format-factory/rights.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const val = (k) => { const i = args.indexOf(k); return i > -1 ? args[i + 1] : null; };
const formatId = val("--format") || "ambra";
const sourceDir = val("--dir");
const apply = args.includes("--apply");
if (!sourceDir) { console.error("Uso: node scripts/format-factory/import-archive.mjs --format ambra --dir <cartella-estratta> [--apply]"); process.exit(2); }

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"]);
async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(p, base));
    else out.push({ path: p, rel: relative(base, p).replace(/\\/g, "/") });
  }
  return out;
}

try {
  const files = await walk(resolve(sourceDir));
  let manifestInput = null;
  const manifestFile = files.find(f => /(^|\/)manifest\.json$/i.test(f.rel));
  if (manifestFile) {
    try { manifestInput = JSON.parse(await readFile(manifestFile.path, "utf8")); } catch { manifestInput = null; }
  }
  const entries = [];
  const images = files.filter(f => IMAGE_EXT.has(extname(f.rel).toLowerCase()));
  const described = new Map();
  const listFromManifest = Array.isArray(manifestInput) ? manifestInput : (Array.isArray(manifestInput?.assets) ? manifestInput.assets : Array.isArray(manifestInput?.files) ? manifestInput.files : []);
  for (const item of listFromManifest) {
    const rel = String(item.file || item.filename || item.path || "").replace(/\\/g, "/");
    if (rel) described.set(rel, item);
  }
  for (const img of images) {
    const info = described.get(img.rel) || [...described.entries()].find(([k]) => img.rel.endsWith(k.replace(/^\.?\//, "")))?.[1] || null;
    const isRender = /render/i.test(img.rel) || /render/i.test(String(info?.kind || ""));
    const buf = await readFile(img.path);
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const kind = info?.kind || (isRender ? "derived_render" : "original_reference");
    const rightsStatus = info?.rightsStatus || (isRender || kind === "derived_render" ? "derived_internal_only" : "third_party_reference");
    entries.push({
      id: info?.id || `${isRender ? "render" : "ref"}-${String(entries.length + 1).padStart(2, "0")}`,
      kind, filename: img.rel, originalFilename: img.rel,
      sha256, bytes: buf.length, mimeType: extname(img.rel).toLowerCase() === ".png" ? "image/png" : "image/jpeg",
      provenance: info?.provenance || "Archivio AMBRA V1 — Libreria ChatGPT (fornito da Eros)",
      rightsStatus, license: info?.license || null, rightsEvidence: null,
      notes: "Solo interno: diritti di pubblicazione non verificati. Nessuna rigenerazione dell'immagine.",
    });
  }
  const assets = entries.map(e => registerAsset({ ...e, registeredAt: new Date().toISOString() }));
  const summary = {
    ok: true, formatId, sourceDir: resolve(sourceDir), applied: apply,
    imagesFound: images.length, references: assets.filter(a => a.kind === "original_reference").length,
    renders: assets.filter(a => a.kind === "derived_render").length,
    manifestFound: Boolean(manifestFile), documents: files.filter(f => !IMAGE_EXT.has(extname(f.rel).toLowerCase())).map(f => f.rel),
    publishable: assets.filter(a => a.publishable).length,
    note: "Import solo interno: nessun asset viene pubblicato. Registrare il manifest nel pannello Format Factory.",
  };
  if (apply) {
    const privateDir = join(ROOT, "data", "format-factory", "private", formatId, "assets");
    await mkdir(privateDir, { recursive: true });
    for (const e of entries) {
      const src = files.find(f => f.rel === e.filename);
      if (src) await copyFile(src.path, join(privateDir, e.filename.replace(/\//g, "__")));
    }
    const docsDir = join(ROOT, "docs", "format-factory", "formats", formatId);
    await mkdir(docsDir, { recursive: true });
    await writeFile(join(docsDir, "assets-import.json"), JSON.stringify({ formatId, importedAt: new Date().toISOString(), assets }, null, 2), "utf8");
    summary.manifestOutput = `docs/format-factory/formats/${formatId}/assets-import.json`;
    summary.privateDir = "data/format-factory/private/" + formatId + "/assets";
  }
  console.log(JSON.stringify({ ...summary, assets: apply ? undefined : assets }, null, 2));
} catch (error) {
  console.error("Import archive failed: " + String(error?.message || error).slice(0, 200));
  process.exitCode = 1;
}
