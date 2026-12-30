// Idempotent publication of a verified Airtable FORMAT snapshot.
// Dry run by default. Never stores temporary Airtable attachment URLs.
import { config } from "dotenv";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage, getDownloadURL } from "firebase-admin/storage";

import { PUBLIC_FIELDS, mapPublishedSnapshot } from "../api/projects/showcase.mjs";

config({ path: ".env.local" });
config({ path: ".env" });
const BASE = "appdcjcuFRV9Bx41N";
const TABLE = "tblHKASIDUkJ69y9a";
const COLLECTION = "emotive_showcase_public";
const PROJECT = "emotive-main";
const apply = process.argv.includes("--apply");
if (process.argv.slice(2).some(a => !["--apply", "--dry-run"].includes(a)) ||
    (apply && process.argv.includes("--dry-run"))) throw new Error("Use --dry-run or --apply.");
const token = (process.env.AIRTABLE_SHOWCASE_TOKEN || process.env.AIRTABLE_TOKEN || process.env.AIRTABLE_PAT || process.env.AIRTABLE_API_KEY || "").trim();
const fields = PUBLIC_FIELDS;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function slug(s) {
  return String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}
function assets(fields, key, prefix) {
  const arr = Array.isArray(fields[key]) ? fields[key] : [];
  return arr.map(a => {
    if (!/^att[A-Za-z0-9]+$/.test(String(a.id)) || !String(a.type).startsWith(prefix + "/") ||
        !a.url || !Number.isSafeInteger(a.size) || a.size <= 0) throw new Error("Invalid " + prefix + " attachment metadata");
    const u = new URL(a.url);
    if (u.protocol !== "https:" || !(u.hostname === "airtableusercontent.com" ||
        u.hostname.endsWith(".airtableusercontent.com") || u.hostname === "dl.airtable.com"))
      throw new Error("Unexpected attachment host");
    return a;
  });
}
async function request(url, options = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(120000) });
    if (response.ok) return response;
    const status = response.status;
    await response.body?.cancel();
    if (![429, 500, 502, 503, 504].includes(status) || attempt === 3)
      throw new Error("Remote HTTP " + status);
    const retry = Number(response.headers.get("retry-after"));
    await wait(Math.min(60000, Math.max(status === 429 ? 30000 : 1000 * 2 ** attempt, Number.isFinite(retry) ? retry * 1000 : 0)));
  }
}
async function readFormat() {
  if (!token) throw new Error("Missing Airtable token (read scope for FORMAT).");
  const rows = [];
  let offset, pages = 0;
  do {
    if (++pages > 20) throw new Error("Source page limit exceeded");
    const url = new URL("https://api.airtable.com/v0/" + BASE + "/" + TABLE);
    url.searchParams.set("filterByFormula", "{Stato}='Disponibile'");
    for (const field of fields) url.searchParams.append("fields[]", field);
    if (offset) url.searchParams.set("offset", offset);
    const data = await (await request(url, { headers: { Authorization: "Bearer " + token }, redirect: "error" })).json();
    if (!Array.isArray(data.records)) throw new Error("Invalid Airtable response");
    rows.push(...data.records);
    offset = data.offset;
  } while (offset);
  const projects = rows.map(r => {
    const f = r.fields || {};
    const id = slug(f["Nome Progetto"]);
    if (!id || f.Stato !== "Disponibile" || !/^rec[A-Za-z0-9]+$/.test(String(r.id))) throw new Error("Invalid published format");
    return { id, recordId: r.id, fields: Object.fromEntries(PUBLIC_FIELDS.filter(k => k !== "Immagini" && k !== "Video" && f[k] !== undefined).map(k => [k, f[k]])), images: assets(f, "Immagini", "image"), videos: assets(f, "Video", "video") };
  });
  if (new Set(projects.map(p => p.id)).size !== projects.length)
    throw new Error("Ambiguous source; no writes permitted.");
  if (projects.some(p => !p.images.length)) throw new Error("At least one available project has no photos; inspect source before apply.");
  return projects;
}
async function copyAsset(bucket, project, attachment, kind) {
  const maxBytes = kind === "image" ? 25 * 1024 * 1024 : 256 * 1024 * 1024;
  if (attachment.size > maxBytes) throw new Error("Attachment exceeds safe size limit: " + attachment.id);
  const dir = await mkdtemp(join(tmpdir(), "emotive-media-"));
  const path = join(dir, "asset");
  try {
    const response = await request(attachment.url, { redirect: "error" });
    const mediaType = (response.headers.get("content-type") || "").split(";")[0].trim();
    if (mediaType !== attachment.type && mediaType !== "application/octet-stream") {
      await response.body?.cancel();
      throw new Error("Unexpected media type: " + attachment.id);
    }
    const hash = createHash("sha256");
    let bytes = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > maxBytes) return callback(new Error("Media size limit exceeded"));
        hash.update(chunk);
        callback(null, chunk);
      }
    }), createWriteStream(path));
    if ((await stat(path)).size !== attachment.size) throw new Error("Attachment size mismatch: " + attachment.id);
    const digest = hash.digest("hex");
    const suffix = attachment.type === "image/jpeg" ? "jpg" : String(attachment.type).split("/")[1].replace(/[^a-z0-9]/gi, "");
    if (!suffix) throw new Error("Missing file extension");
    const objectPath = "emotive-showcase/" + project.id + "/" + attachment.id + "-" + digest.slice(0, 20) + "." + suffix;
    const file = bucket.file(objectPath);
    try {
      await bucket.upload(path, {
        destination: objectPath,
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: {
          contentType: attachment.type,
          cacheControl: "public,max-age=31536000,immutable",
          metadata: { firebaseStorageDownloadTokens: randomUUID(), airtableAttachmentId: attachment.id, sha256: digest }
        }
      });
    } catch (e) {
      if (Number(e.code) !== 412) throw e;
      const [meta] = await file.getMetadata();
      if (meta.metadata?.sha256 !== digest || Number(meta.size) !== attachment.size)
        throw new Error("Existing object integrity mismatch: " + attachment.id);
    }
    const url = await getDownloadURL(file);
    return { id: attachment.id, filename: String(attachment.filename || attachment.id), type: attachment.type, size: attachment.size, url, storagePath: objectPath, sha256: digest };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
async function main() {
  const projects = await readFormat();
  const plan = { mode: apply ? "apply" : "dry-run", projects: projects.length,
    images: projects.reduce((n,p) => n+p.images.length, 0), videos: projects.reduce((n,p) => n+p.videos.length, 0),
    items: projects.map(p => ({ id: p.id, recordId: p.recordId, images: p.images.length, videos: p.videos.length })) };
  console.log(JSON.stringify(plan, null, 2));
  if (!apply) return;
  if (process.env.FIREBASE_PROJECT_ID !== PROJECT || !process.env.FIREBASE_STORAGE_BUCKET ||
      !process.env.FIREBASE_CLIENT_EMAIL || !process.env.FIREBASE_PRIVATE_KEY)
    throw new Error("Explicit emotive-main Firebase project, bucket and admin configuration required.");
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET.trim().replace(/^gs:\/\//, "");
  if (!["emotive-main.appspot.com", "emotive-main.firebasestorage.app"].includes(bucketName))
    throw new Error("Unexpected Firebase bucket; inspect configuration.");
  const app = getApps()[0] || initializeApp({
    credential: cert({ projectId: PROJECT, clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n") }),
    storageBucket: bucketName
  });
  const db = getFirestore(app), bucket = getStorage(app).bucket(bucketName);
  const ref = db.collection(COLLECTION).doc("current");
  const before = await ref.get();
  const startedAtMs = Date.now();
  const copied = [];
  // No parallel downloads or destructive operations; preserve database if an asset fails.
  for (const p of projects) {
    const images = [], videos = [];
    for (const a of p.images) images.push(await copyAsset(bucket, p, a, "image"));
    for (const a of p.videos) videos.push(await copyAsset(bucket, p, a, "video"));
    copied.push({ p, images, videos });
    console.log("Prepared " + p.id + ": " + images.length + " photos, " + videos.length + " videos");
  }
  // Single-document atomic replacement: removed/unpublished source records are omitted.
  // Never update the legacy collection or delete Storage objects as a side effect.
  const snapshot = { schemaVersion: 1, syncedAtMs: startedAtMs,
    records: copied.map(({ p, images, videos }) => ({
      id: p.recordId, fields: { ...p.fields, Immagini: images, Video: videos }
    })) };
  mapPublishedSnapshot(snapshot);
  // Firestore document hard cap is 1 MiB. Keep a conservative headroom.
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 750_000) throw new Error("Public snapshot exceeds safe document size");
  await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.exists !== before.exists ||
        (current.exists && !current.updateTime.isEqual(before.updateTime))) throw new Error("Concurrent publication detected; retry");
    tx.set(ref, snapshot);
  });
  console.log(JSON.stringify({ ok: true, projects: plan.projects, images: plan.images, videos: plan.videos }));
}
main().catch(error => {
  // Avoid logging signed attachment URLs, raw provider responses or credentials.
  const safe = String(error?.message || "Unknown error").replace(/https?:\/\/\S+/gi, "[url]");
  console.error("Media sync failed: " + safe);
  process.exitCode = 1;
});
