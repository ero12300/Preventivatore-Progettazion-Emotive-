// EMOTIVE showcase publication pipeline.
// Airtable FORMAT is the editorial source; Firestore is the distribution snapshot.
// Nothing here is imported by the public showcase endpoint (except constants/types
// mirrored from api/projects/showcase.mjs).
//
// Design goals:
//  - incremental: attachment files are content-addressed and reused, unchanged runs
//    only refresh the snapshot timestamp in a single Firestore transaction;
//  - resilient: retry with exponential backoff + jitter on 429/5xx/network errors;
//  - safe: single-flight lock prevents overlapping runs; snapshot is validated
//    before write; failures never touch current/last_good;
//  - observable: every run writes a status document (quota events, failures, counts);
//  - free: media is stored as static files under public/showcase-media (served by CDN),
//    because the emotive-main Firebase project has no Storage bucket/billing account.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mapPublishedSnapshot, PUBLIC_FIELDS } from "../api/projects/showcase.mjs";

export const AIRTABLE_BASE_ID = "appdcjcuFRV9Bx41N";
export const AIRTABLE_TABLE_ID = "tblHKASIDUkJ69y9a";
export const SHOWCASE_COLLECTION = "emotive_showcase_public";
export const SHOWCASE_PROJECT = "emotive-main";
export const LEGACY_COLLECTION = "emotive_showcase_projects";
export const SNAPSHOT_SCHEMA_VERSION = 2;
export const SYNC_LOCK_DOC = "lock";
export const STATUS_DOC = "status";
export const DEFAULT_PUBLIC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "public");
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 256 * 1024 * 1024;

export class SyncError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "SyncError";
    this.code = code;
  }
}

export function errorCode(error) {
  const code = String(error?.code || "");
  if (/^SHOWCASE_[A-Z0-9_]+$/.test(code)) return code;
  const msg = String(error?.message || "");
  if (/^SHOWCASE_[A-Z0-9_]+$/.test(msg)) return msg;
  return "SHOWCASE_SYNC_FAILED";
}

export function safeMessage(error) {
  const code = errorCode(error);
  const raw = String(error?.message || "");
  if (/^SHOWCASE_[A-Z0-9_]+$/.test(raw)) return raw;
  // Never leak signed URLs or provider payloads into logs/status documents.
  return raw.replace(/https?:\/\/\S+/gi, "[url]").slice(0, 160) || code;
}

export function slug(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}

function defaultSleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 120_000);
  const date = Date.parse(headerValue);
  if (Number.isFinite(date)) return Math.min(Math.max(date - Date.now(), 0), 120_000);
  return null;
}

/**
 * fetch + retry with exponential backoff and jitter.
 * 429 with a billing-limit body is NOT retried: it fails fast as QUOTA_EXCEEDED.
 */
export async function fetchWithBackoff(url, options = {}, {
  fetchImpl = fetch,
  retries = 4,
  baseDelayMs = 1000,
  maxDelayMs = 30_000,
  sleep = defaultSleep,
  random = Math.random,
  onRetry = null,
  timeoutMs = 20_000,
} = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { ...options, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      lastError = new SyncError("SHOWCASE_NETWORK_ERROR", "network error");
      if (attempt === retries) throw lastError;
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt) * (0.5 + random() * 0.5);
      onRetry?.({ attempt: attempt + 1, delayMs: Math.round(delay), reason: "network" });
      await sleep(delay);
      continue;
    }
    if (response.ok) return response;
    const status = response.status;
    let quotaHit = false;
    if (status === 429) {
      try {
        const body = await response.text();
        quotaHit = /PUBLIC_API_BILLING_LIMIT_EXCEEDED|BILLING_LIMIT/i.test(body);
      } catch { /* ignore */ }
      if (quotaHit) throw new SyncError("SHOWCASE_AIRTABLE_QUOTA_EXCEEDED", "Airtable monthly API limit exceeded");
    } else {
      try { await response.body?.cancel(); } catch { /* ignore */ }
    }
    const retryable = status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
    lastError = new SyncError("SHOWCASE_AIRTABLE_HTTP_" + status, "Airtable HTTP " + status);
    if (!retryable || attempt === retries) {
      await sleep(0);
      throw lastError;
    }
    const retryAfter = parseRetryAfterMs(response.headers?.get?.("retry-after"));
    const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
    const jittered = backoff * (0.5 + random() * 0.5);
    const delay = Math.max(jittered, retryAfter ?? 0);
    onRetry?.({ attempt: attempt + 1, delayMs: Math.round(delay), reason: "http_" + status });
    await sleep(delay);
  }
  throw lastError || new SyncError("SHOWCASE_SYNC_FAILED");
}

function validateAttachment(a, prefix) {
  if (!/^att[A-Za-z0-9]+$/.test(String(a?.id)) || !String(a?.type || "").startsWith(prefix + "/") ||
      !a.url || !Number.isSafeInteger(a.size) || a.size <= 0 || a.size > (prefix === "image" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES)) {
    throw new SyncError("SHOWCASE_INVALID_ATTACHMENT", "Invalid " + prefix + " attachment metadata");
  }
  let host;
  try { host = new URL(a.url).hostname; } catch { throw new SyncError("SHOWCASE_INVALID_ATTACHMENT", "Invalid attachment URL"); }
  if (!(host === "airtableusercontent.com" || host.endsWith(".airtableusercontent.com") || host === "dl.airtable.com")) {
    throw new SyncError("SHOWCASE_INVALID_ATTACHMENT", "Unexpected attachment host");
  }
  return a;
}

function attachments(fields, key, prefix) {
  const arr = Array.isArray(fields[key]) ? fields[key] : [];
  return arr.map(a => validateAttachment(a, prefix));
}

/** Reads the approved FORMAT rows from Airtable (paginated, defensive). */
export async function readAirtableFormat({
  token,
  fetchImpl = fetch,
  sleep = defaultSleep,
  retryBaseMs = 1000,
  onRetry = null,
  metrics = {},
} = {}) {
  if (!token) throw new SyncError("SHOWCASE_TOKEN_MISSING", "Missing Airtable token");
  const rows = [];
  let offset;
  let pages = 0;
  do {
    if (++pages > 20) throw new SyncError("SHOWCASE_PAGE_LIMIT", "Source page limit exceeded");
    const url = new URL("https://api.airtable.com/v0/" + AIRTABLE_BASE_ID + "/" + AIRTABLE_TABLE_ID);
    url.searchParams.set("filterByFormula", "{Stato}='Disponibile'");
    for (const field of PUBLIC_FIELDS) url.searchParams.append("fields[]", field);
    if (offset) url.searchParams.set("offset", offset);
    metrics.apiRequests = (metrics.apiRequests || 0) + 1;
    const response = await fetchWithBackoff(url, {
      headers: { Authorization: "Bearer " + token, Accept: "application/json" }
    }, { fetchImpl, retries: 4, baseDelayMs: retryBaseMs, maxDelayMs: Math.max(30_000, retryBaseMs), sleep, onRetry, timeoutMs: 15_000 });
    const data = await response.json();
    if (!Array.isArray(data.records)) throw new SyncError("SHOWCASE_INVALID_RESPONSE", "Invalid Airtable response");
    rows.push(...data.records);
    offset = data.offset;
  } while (offset);

  const projects = rows.filter(r => r?.fields?.Stato === "Disponibile").map(r => {
    const f = r.fields || {};
    const id = slug(f["Nome Progetto"]);
    if (!id || !/^rec[A-Za-z0-9]+$/.test(String(r.id))) {
      throw new SyncError("SHOWCASE_INVALID_RECORD", "Invalid source record");
    }
    const fields = Object.fromEntries(PUBLIC_FIELDS
      .filter(k => k !== "Immagini" && k !== "Video" && f[k] !== undefined)
      .map(k => [k, f[k]]));
    return {
      id,
      recordId: r.id,
      fields,
      images: attachments(f, "Immagini", "image"),
      videos: attachments(f, "Video", "video"),
    };
  });
  if (new Set(projects.map(p => p.id)).size !== projects.length) {
    throw new SyncError("SHOWCASE_AMBIGUOUS_SOURCE", "Duplicate project ids in source");
  }
  return projects;
}

/** Legacy Firestore text-only bootstrap: used when Airtable quota blocks reads. */
export async function readLegacyRecords(db) {
  const snap = await db.collection(LEGACY_COLLECTION).get();
  const rows = [];
  for (const doc of snap.docs) {
    const x = doc.data() || {};
    const name = String(x["Nome Progetto"] || x.name || "").trim();
    if (!name || x.Stato !== "Disponibile") continue;
    rows.push({
      id: slug(name) || doc.id,
      recordId: doc.id,
      fields: {
        "Nome Progetto": name,
        "Titolo Format": x["Titolo Format"] || "",
        "Descrizione ": x["Descrizione "] || x.Descrizione || "",
        "Stato": "Disponibile",
        "Tipologia": Array.isArray(x.Tipologia) ? x.Tipologia : [],
        "Link Social Media": x["Link Social Media"] || null,
      },
      images: [],
      videos: [],
      textOnly: true,
    });
  }
  const seen = new Set();
  const unique = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    unique.push(row);
  }
  unique.sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.recordId).localeCompare(String(b.recordId)));
  return unique;
}

export function contentHashFor(records) {
  const canonical = records.map(r => ({
    id: r.recordId || r.id,
    fields: Object.fromEntries(Object.entries(r.fields || {}).sort(([a], [b]) => a.localeCompare(b))),
    images: (r.resolvedImages?.length ? r.resolvedImages : (r.images || [])).map(a => ({ id: a.id, filename: a.filename || null, type: a.type, size: a.size, sha256: a.sha256 || null })),
    videos: (r.resolvedVideos?.length ? r.resolvedVideos : (r.videos || [])).map(a => ({ id: a.id, filename: a.filename || null, type: a.type, size: a.size, sha256: a.sha256 || null })),
  })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function extensionFor(type) {
  const map = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
  return map[type] || String(type).split("/")[1]?.replace(/[^a-z0-9]/gi, "").toLowerCase() || "";
}

/** Downloads an attachment to a content-addressed file under public/showcase-media. */
export async function downloadAssetToPublic({
  asset,
  projectSlug,
  publicDir = DEFAULT_PUBLIC_DIR,
  fetchImpl = fetch,
  sleep = defaultSleep,
  retryBaseMs = 1000,
  onRetry = null,
} = {}) {
  const kind = String(asset.type).startsWith("video/") ? "video" : "image";
  const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (asset.size > maxBytes) throw new SyncError("SHOWCASE_MEDIA_TOO_LARGE", "Attachment exceeds safe size limit");
  const targetDir = join(publicDir, "showcase-media", projectSlug);
  // Incremental fast-path: Airtable attachment ids are stable. If a local
  // content-addressed file for this attachment id already exists with the same
  // declared size, reuse it without any network download.
  try {
    const existingNames = await readdir(targetDir);
    const match = existingNames.find(name => name.startsWith(asset.id + "-") && !name.includes(".tmp-"));
    if (match) {
      const targetPath = join(targetDir, match);
      const info = await stat(targetPath);
      if (info.size === asset.size) {
        const buffer = await readFile(targetPath);
        const digest = createHash("sha256").update(buffer).digest("hex");
        if (match === `${asset.id}-${digest.slice(0, 16)}.${extensionFor(asset.type)}`) {
          return {
            id: asset.id,
            filename: String(asset.filename || asset.id),
            type: asset.type,
            size: asset.size,
            sha256: digest,
            url: `/showcase-media/${projectSlug}/${match}`,
            storagePath: `public/showcase-media/${projectSlug}/${match}`,
            reused: true,
          };
        }
      }
    }
  } catch { /* directory missing: download below */ }
  const response = await fetchWithBackoff(asset.url, {}, { fetchImpl, sleep, retries: 3, baseDelayMs: retryBaseMs, onRetry, timeoutMs: 120_000 });
  const mediaType = String(response.headers?.get?.("content-type") || "").split(";")[0].trim();
  if (mediaType !== asset.type && mediaType !== "application/octet-stream") {
    try { await response.body?.cancel(); } catch { /* ignore */ }
    throw new SyncError("SHOWCASE_MEDIA_TYPE_MISMATCH", "Unexpected media type");
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length !== asset.size || buffer.length === 0 || buffer.length > maxBytes) {
    throw new SyncError("SHOWCASE_MEDIA_SIZE_MISMATCH", "Attachment size mismatch");
  }
  const digest = createHash("sha256").update(buffer).digest("hex");
  const ext = extensionFor(asset.type);
  if (!ext) throw new SyncError("SHOWCASE_MEDIA_TYPE_UNKNOWN", "Missing file extension");
  const filename = `${asset.id}-${digest.slice(0, 16)}.${ext}`;
  const targetPath = join(targetDir, filename);
  let reused = false;
  try {
    const info = await stat(targetPath);
    if (info.size === buffer.length) {
      const existing = await readFile(targetPath);
      if (createHash("sha256").update(existing).digest("hex") === digest) reused = true;
    }
  } catch { /* not cached yet */ }
  if (!reused) {
    await mkdir(targetDir, { recursive: true });
    const tmpPath = targetPath + ".tmp-" + randomUUID().slice(0, 8);
    await writeFile(tmpPath, buffer);
    await rename(tmpPath, targetPath);
  }
  return {
    id: asset.id,
    filename: String(asset.filename || asset.id),
    type: asset.type,
    size: asset.size,
    sha256: digest,
    url: `/showcase-media/${projectSlug}/${filename}`,
    storagePath: `public/showcase-media/${projectSlug}/${filename}`,
    reused,
  };
}

export function buildSnapshot({ records, startedAtMs, mediaStatus, source, mediaCounts = {} }) {
  const snapshot = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    syncedAtMs: startedAtMs,
    contentHash: contentHashFor(records),
    mediaStatus,
    source,
    counts: {
      projects: records.length,
      images: records.reduce((n, p) => n + (p.resolvedImages || p.images || []).length, 0),
      videos: records.reduce((n, p) => n + (p.resolvedVideos || p.videos || []).length, 0),
      ...mediaCounts,
    },
    records: records.map(p => ({
      id: p.recordId || p.id,
      slug: p.id,
      fields: {
        ...p.fields,
        Immagini: (p.resolvedImages || []).map(a => ({ id: a.id, url: a.url, filename: a.filename, type: a.type, size: a.size, sha256: a.sha256, storagePath: a.storagePath })),
        Video: (p.resolvedVideos || []).map(a => ({ id: a.id, url: a.url, filename: a.filename, type: a.type, size: a.size, sha256: a.sha256, storagePath: a.storagePath })),
      },
    })),
  };
  return snapshot;
}

// ---------------------------------------------------------------------------
// Firestore helpers
// ---------------------------------------------------------------------------
export async function openFirestore(env = process.env) {
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  const projectId = String(env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = String(env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKey = String(env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (projectId !== SHOWCASE_PROJECT || !clientEmail || !privateKey) {
    throw new SyncError("SHOWCASE_SNAPSHOT_NOT_CONFIGURED", "Explicit emotive-main Firebase admin configuration required");
  }
  const app = getApps().find(a => a.name === "emotive-showcase-sync") || initializeApp({
    credential: cert({ projectId, clientEmail, privateKey })
  }, "emotive-showcase-sync");
  return getFirestore(app);
}

async function acquireLock(db, owner, now, leaseMs) {
  const ref = db.collection(SHOWCASE_COLLECTION).doc(SYNC_LOCK_DOC);
  await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    const data = current.exists ? current.data() : null;
    if (data && data.owner !== owner && Number(data.expiresAtMs) > now) {
      throw new SyncError("SHOWCASE_SYNC_LOCKED", "Another showcase sync run is in progress");
    }
    tx.set(ref, { owner, acquiredAtMs: now, expiresAtMs: now + leaseMs });
  });
}

async function releaseLock(db, owner) {
  const ref = db.collection(SHOWCASE_COLLECTION).doc(SYNC_LOCK_DOC);
  try {
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.exists && current.data()?.owner === owner) tx.delete(ref);
    });
  } catch { /* best effort */ }
}

export async function readShowcaseStatus(db) {
  const [statusDoc, currentDoc, lastGoodDoc] = await Promise.all([
    db.collection(SHOWCASE_COLLECTION).doc(STATUS_DOC).get(),
    db.collection(SHOWCASE_COLLECTION).doc("current").get(),
    db.collection(SHOWCASE_COLLECTION).doc("last_good").get(),
  ]);
  const snapshotInfo = (doc) => {
    if (!doc.exists) return null;
    const x = doc.data() || {};
    const records = Array.isArray(x.records) ? x.records : [];
    const missingCovers = records.filter(record => !Array.isArray(record.fields?.Immagini) ||
      !record.fields.Immagini.some(image => image?.url && !String(image.type || "").startsWith("video/") &&
        !/\.(?:mp4|webm|mov|m4v)(?:\?|$)/i.test(String(image.filename || image.url)))).length;
    return { syncedAtMs: x.syncedAtMs || null, contentHash: x.contentHash || null, mediaStatus: x.mediaStatus || null, schemaVersion: x.schemaVersion || null, projects: records.length, missingCovers };
  };
  return { status: statusDoc.exists ? statusDoc.data() : null, current: snapshotInfo(currentDoc), lastGood: snapshotInfo(lastGoodDoc) };
}

/** Pure monitor logic shared by the CLI monitor and tests. */
export function evaluateShowcaseHealth({ status, current, lastGood }, now = Date.now()) {
  const issues = [];
  const snapshot = current || null;
  const ageHours = snapshot?.syncedAtMs ? Math.round(((now - snapshot.syncedAtMs) / 3_600_000) * 100) / 100 : null;
  if (!snapshot && !lastGood) issues.push("no_snapshot");
  else if (!snapshot && lastGood) issues.push("serving_last_good_only");
  if (snapshot && ageHours != null && ageHours > 24) issues.push("snapshot_older_than_24h");
  if (lastGood?.syncedAtMs && !snapshot) {
    const lastGoodAge = (now - lastGood.syncedAtMs) / 3_600_000;
    if (lastGoodAge > 24) issues.push("last_good_older_than_24h");
  }
  const visibleSnapshot = current || lastGood;
  if (visibleSnapshot?.missingCovers > 0 ||
      (visibleSnapshot?.projects > 0 && /^(?:text_only|pending_media|partial)/.test(visibleSnapshot?.mediaStatus || ""))) {
    issues.push("showcase_media_incomplete");
  }
  const errorCodeValue = status?.errorCode || null;
  if (errorCodeValue === "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED") issues.push("airtable_quota_exceeded");
  if (Number(status?.consecutiveFailures || 0) >= 2) issues.push("repeated_sync_failures");
  if (status?.ok === false && errorCodeValue && errorCodeValue !== "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED") issues.push("last_sync_failed");
  const severity = issues.some(i => ["no_snapshot", "airtable_quota_exceeded", "serving_last_good_only", "repeated_sync_failures", "showcase_media_incomplete"].includes(i)) ? "critical"
    : issues.length ? "warning" : "ok";
  return { ok: severity === "ok", severity, issues, snapshotAgeHours: ageHours, lastError: errorCodeValue, quotaEvents: Number(status?.quotaEvents || 0), lastQuotaAt: status?.lastQuotaAtMs ? new Date(status.lastQuotaAtMs).toISOString() : null };
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------
function tokenFromEnv(env) {
  return String(env.AIRTABLE_SHOWCASE_TOKEN || env.AIRTABLE_TOKEN || env.AIRTABLE_PAT || env.AIRTABLE_API_KEY || "").trim();
}

/**
 * Runs one showcase publication.
 * apply=false performs a read-only plan (no lock, no writes, no media downloads).
 */
export async function runShowcaseSync({
  apply = false,
  source = "airtable",
  noMedia = false,
  downloadMedia = true,
  env = process.env,
  db = null,
  fetchImpl = fetch,
  publicDir = DEFAULT_PUBLIC_DIR,
  sleep = defaultSleep,
  now = () => Date.now(),
  log = () => {},
  trigger = "manual",
  lockLeaseMs = 10 * 60 * 1000,
  retryBaseMs = 1000,
  onRetry = null,
} = {}) {
  if (!["airtable", "legacy"].includes(source)) throw new SyncError("SHOWCASE_SOURCE_INVALID", "Unknown source " + source);
  const owner = `${trigger}-${hostname()}-${randomUUID()}`;
  const startedAtMs = now();
  const metrics = { apiRequests: 0, mediaDownloaded: 0, mediaReused: 0, referencedFiles: 0, mediaPending: 0 };
  let firestore = db;
  let lockAcquired = false;
  let previousStatus = null;
  const persistStatus = async (payload) => {
    if (!apply || !firestore) return;
    await firestore.collection(SHOWCASE_COLLECTION).doc(STATUS_DOC).set(payload, { merge: true });
  };
  try {
    if (apply) {
      firestore = firestore || await openFirestore(env);
      await acquireLock(firestore, owner, startedAtMs, lockLeaseMs);
      lockAcquired = true;
      const prev = await firestore.collection(SHOWCASE_COLLECTION).doc(STATUS_DOC).get();
      previousStatus = prev.exists ? prev.data() : null;
    } else if (source === "legacy" && !firestore) {
      // Read-only bootstrap plan needs Firestore access to read the legacy collection.
      firestore = await openFirestore(env);
    }

    let records;
    let mediaStatus = "complete";
    if (source === "legacy") {
      if (!firestore) throw new SyncError("SHOWCASE_SNAPSHOT_NOT_CONFIGURED", "Firestore required for legacy bootstrap");
      records = await readLegacyRecords(firestore);
      for (const r of records) { r.resolvedImages = []; r.resolvedVideos = []; }
      mediaStatus = "text_only_bootstrap";
    } else {
      const token = tokenFromEnv(env);
      records = await readAirtableFormat({ token, fetchImpl, sleep, retryBaseMs, onRetry, metrics });
      for (const r of records) { r.resolvedImages = []; r.resolvedVideos = []; }
      if (noMedia) {
        mediaStatus = "text_only_no_media";
      } else if (!apply) {
        // Dry-run: report scope without downloading media.
        const total = records.reduce((n, r) => n + r.images.length + r.videos.length, 0);
        metrics.referencedFiles = total;
        mediaStatus = "dry_run_not_published";
      } else {
        // Preserve media already published for unchanged attachments (id+size+type).
        // On serverless (read-only FS) downloadMedia=false: new attachments are
        // reported as pending and must be fetched by the local CLI + committed.
        const mediaKey = (a) => `${a.id}:${a.size}:${a.type}`;
        const existingMedia = new Map();
        try {
          const currentDoc = await firestore.collection(SHOWCASE_COLLECTION).doc("current").get();
          const current = currentDoc.exists ? currentDoc.data() : null;
          for (const rec of (current?.records || [])) {
            for (const a of [...(rec.fields?.Immagini || []), ...(rec.fields?.Video || [])]) {
              if (a?.id && a?.url) existingMedia.set(mediaKey(a), a);
            }
          }
        } catch { /* no previous snapshot: nothing to preserve */ }
        let missing = 0;
        for (const project of records) {
          for (const asset of project.images) {
            const preserved = existingMedia.get(mediaKey(asset));
            if (preserved) { project.resolvedImages.push({ ...preserved, reused: true }); metrics.mediaReused++; continue; }
            if (!downloadMedia) { metrics.mediaPending++; missing++; continue; }
            const resolved = await downloadAssetToPublic({ asset, projectSlug: project.id, publicDir, fetchImpl, sleep, retryBaseMs, onRetry });
            project.resolvedImages.push(resolved);
            if (resolved.reused) metrics.mediaReused++; else metrics.mediaDownloaded++;
          }
          for (const asset of project.videos) {
            const preserved = existingMedia.get(mediaKey(asset));
            if (preserved) { project.resolvedVideos.push({ ...preserved, reused: true }); metrics.mediaReused++; continue; }
            if (!downloadMedia) { metrics.mediaPending++; missing++; continue; }
            const resolved = await downloadAssetToPublic({ asset, projectSlug: project.id, publicDir, fetchImpl, sleep, retryBaseMs, onRetry });
            project.resolvedVideos.push(resolved);
            if (resolved.reused) metrics.mediaReused++; else metrics.mediaDownloaded++;
          }
        }
        const resolvedCount = records.reduce((n, p) => n + p.resolvedImages.length + p.resolvedVideos.length, 0);
        mediaStatus = missing > 0 ? (resolvedCount > 0 ? "partial" : "pending_media") : (resolvedCount > 0 ? "complete" : "text_only");
      }
    }

    const snapshot = buildSnapshot({
      records,
      startedAtMs,
      mediaStatus,
      source: source === "legacy"
        ? { provider: "firestore-legacy", collection: LEGACY_COLLECTION }
        : { provider: "airtable", baseId: AIRTABLE_BASE_ID, tableId: AIRTABLE_TABLE_ID },
      mediaCounts: { downloaded: metrics.mediaDownloaded, reused: metrics.mediaReused, pending: metrics.mediaPending },
    });
    // Validate before any write. Dry-run with unresolved media is validated with relaxed media rules.
    if (apply) mapPublishedSnapshot(snapshot, now());
    const counts = snapshot.counts;
    const report = {
      ok: true, applied: Boolean(apply), source, mode: apply ? "apply" : "dry-run",
      projects: counts.projects,
      images: apply ? counts.images : records.reduce((n, r) => n + r.images.length, 0),
      videos: apply ? counts.videos : records.reduce((n, r) => n + r.videos.length, 0),
      mediaStatus, contentHash: snapshot.contentHash,
      mediaDownloaded: metrics.mediaDownloaded, mediaReused: metrics.mediaReused, mediaPending: metrics.mediaPending,
      apiRequests: metrics.apiRequests, durationMs: now() - startedAtMs,
      items: records.map(r => ({ id: r.id, recordId: r.recordId, images: r.images.length, videos: r.videos.length })),
    };

    if (apply) {
      const ref = firestore.collection(SHOWCASE_COLLECTION).doc("current");
      const lastGoodRef = firestore.collection(SHOWCASE_COLLECTION).doc("last_good");
      const lockRef = firestore.collection(SHOWCASE_COLLECTION).doc(SYNC_LOCK_DOC);
      await firestore.runTransaction(async tx => {
        const lock = await tx.get(lockRef);
        if (!lock.exists || lock.data()?.owner !== owner) throw new SyncError("SHOWCASE_SYNC_LOCK_LOST", "Sync lock was lost before publication");
        tx.set(ref, snapshot);
        tx.set(lastGoodRef, snapshot);
      });
      const finishedAtMs = now();
      await persistStatus({
        lastRunAtMs: startedAtMs, finishedAtMs, ok: true, mode: "apply", source, trigger,
        projects: counts.projects, images: counts.images, videos: counts.videos, mediaStatus,
        mediaDownloaded: metrics.mediaDownloaded, mediaReused: metrics.mediaReused, mediaPending: metrics.mediaPending, apiRequests: metrics.apiRequests,
        durationMs: finishedAtMs - startedAtMs, errorCode: null,
        consecutiveFailures: 0,
        quotaEvents: Number(previousStatus?.quotaEvents || 0),
        lastQuotaAtMs: previousStatus?.lastQuotaAtMs || null,
        contentHash: snapshot.contentHash, snapshotSyncedAtMs: startedAtMs,
      });
      log("Published snapshot: " + JSON.stringify({ projects: counts.projects, images: counts.images, videos: counts.videos, mediaStatus, hash: snapshot.contentHash.slice(0, 12) }));
    }
    return report;
  } catch (error) {
    const code = errorCode(error);
    if (apply && firestore) {
      const nowMs = now();
      const quota = code === "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED";
      const prev = previousStatus || {};
      try {
        await firestore.collection(SHOWCASE_COLLECTION).doc(STATUS_DOC).set({
          lastRunAtMs: startedAtMs, finishedAtMs: nowMs, ok: false, mode: "apply", source, trigger,
          errorCode: code, errorDetail: safeMessage(error),
          consecutiveFailures: Number(prev.consecutiveFailures || 0) + 1,
          quotaEvents: Number(prev.quotaEvents || 0) + (quota ? 1 : 0),
          lastQuotaAtMs: quota ? nowMs : (prev.lastQuotaAtMs || null),
          apiRequests: metrics.apiRequests, durationMs: nowMs - startedAtMs,
        }, { merge: true });
      } catch { /* status write must never mask the original error */ }
    }
    if (error instanceof SyncError) throw error;
    throw new SyncError(code, safeMessage(error));
  } finally {
    if (lockAcquired && firestore) await releaseLock(firestore, owner);
  }
}
