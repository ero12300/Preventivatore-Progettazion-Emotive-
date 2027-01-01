// Copia gli allegati FORMAT gia verificati dall'archivio locale EMOTIVE
// in public/showcase-media, senza nuove chiamate Airtable e senza URL temporanei.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { slug } from "./showcase-sync-lib.mjs";

const MANIFEST = "C:/Users/Eros/Desktop/SECOND BRAIN/emotive-social-content-engine/archive/airtable_format_manifest.json";
const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

function extFor(type) {
  const map = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
  };
  return map[type] || String(type).split("/")[1]?.replace(/[^a-z0-9]/gi, "").toLowerCase() || "";
}

const manifest = JSON.parse(await readFile(MANIFEST, "utf8"));
let copied = 0;
let skipped = 0;
for (const rec of manifest.records || []) {
  if (rec.stato !== "Disponibile") {
    skipped += 1;
    continue;
  }
  const projectSlug = slug(rec.nome_progetto);
  const dir = join(PUBLIC_DIR, "showcase-media", projectSlug);
  await mkdir(dir, { recursive: true });
  for (const im of rec.immagini || []) {
    if (!im.sha256 || !im.local_path) continue;
    const bytes = await readFile(im.local_path);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== im.sha256) throw new Error("hash locale non corrispondente");
    const name = `${im.id}-${digest.slice(0, 16)}.${extFor(im.type)}`;
    await writeFile(join(dir, name), bytes);
    copied += 1;
  }
}
console.log(JSON.stringify({ copied, skipped_unavailable_records: skipped }));
