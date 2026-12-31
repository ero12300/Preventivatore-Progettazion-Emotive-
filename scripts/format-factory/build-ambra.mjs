// Builds the static AMBRA deliverables from the recovered data:
//  - 7 parametric DXF files in public/format-factory/cad/ambra/
//  - dossier.md, moodboard.json, technical-sheet.json under docs/format-factory/formats/ambra/
// Never deletes files, never regenerates images.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFormatSeed, renderDossierMarkdown, buildMoodboardSpec, buildTechnicalSheet } from "../../lib/format-factory/catalog.mjs";
import { DETAIL_META, buildDetail, renderDxf } from "../../lib/format-factory/dxf.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const formatId = process.argv[2] || "ambra";
const format = loadFormatSeed(formatId);
if (!format) { console.error("Format non trovato: " + formatId); process.exit(1); }

const outDir = join(ROOT, "docs", "format-factory", "formats", formatId);
const cadDir = join(ROOT, "public", "format-factory", "cad", formatId);
await mkdir(outDir, { recursive: true });
await mkdir(cadDir, { recursive: true });

await writeFile(join(outDir, "dossier.md"), renderDossierMarkdown(format), "utf8");
await writeFile(join(outDir, "moodboard.json"), JSON.stringify(buildMoodboardSpec(format), null, 2), "utf8");
await writeFile(join(outDir, "technical-sheet.json"), JSON.stringify(buildTechnicalSheet(format), null, 2), "utf8");

const written = [];
for (const meta of DETAIL_META) {
  const detail = buildDetail(meta.id, {});
  const dxf = renderDxf(detail);
  if (!/^[\x00-\x7F]*$/.test(dxf)) throw new Error("DXF non ASCII: " + meta.id);
  await writeFile(join(cadDir, meta.file), dxf, "ascii");
  written.push({ id: meta.id, file: `public/format-factory/cad/${formatId}/${meta.file}`, entities: detail.entityCount, bytes: Buffer.byteLength(dxf) });
}
console.log(JSON.stringify({ ok: true, formatId, docs: ["dossier.md", "moodboard.json", "technical-sheet.json"], dxf: written }, null, 2));
