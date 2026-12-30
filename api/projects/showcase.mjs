// Public showcase read path.
// Visitors NEVER call Airtable: the endpoint serves a verified Firestore snapshot
// (written by scripts/showcase-sync-lib.mjs / the scheduled cron job).
// If the fresh snapshot is missing or invalid, the last known good snapshot is
// served (flagged stale) so the showcase keeps working during upstream outages.
const SNAPSHOT_COLLECTION = "emotive_showcase_public";
const SNAPSHOT_MAX_AGE_MS = 36 * 60 * 60 * 1000;
const SNAPSHOT_CACHE_MS = 60 * 1000;
let cachedResult = null;
let pendingResult = null;
let retryAfterMs = 0;

function sendJson(res, status, payload, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", status === 200 ? "public, max-age=60, s-maxage=300, stale-while-revalidate=86400" : "no-store");
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (value != null) res.setHeader(key, String(value));
  }
  res.end(JSON.stringify(payload));
}

function stripMarkdown(text) {
  return String(text || "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/#{1,6}\s*/g, "")
    .replace(/\n+/g, " ")
    .trim();
}

function attachmentUrl(item) {
  if (!item || typeof item !== "object") return null;
  const thumb =
    item?.thumbnails?.full?.url ||
    item?.thumbnails?.large?.url ||
    item?.thumbnails?.small?.url ||
    null;
  return thumb || item.url || null;
}

function mapAttachments(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const url = attachmentUrl(item);
      if (!url) return null;
      const type = String(item.type || "");
      const isVideo =
        type.startsWith("video/") ||
        /\.(mp4|webm|mov|m4v)(\?|$)/i.test(String(item.filename || item.url || ""));
      return {
        url,
        fullUrl: item.url || url,
        filename: item.filename ? String(item.filename) : null,
        type: type || null,
        isVideo,
      };
    })
    .filter(Boolean);
}

function firstVideoUrl(fields) {
  const videoField = fields["Video"] || fields["Video URL"] || fields["Link Video"] || null;
  if (typeof videoField === "string" && videoField.trim()) return videoField.trim();
  const fromAttachments = mapAttachments(videoField).find((a) => a.isVideo || a.url);
  if (fromAttachments) return fromAttachments.fullUrl || fromAttachments.url;
  return null;
}

function mapRecord(record) {
  const fields = record?.fields || {};
  const name =
    fields["Nome Progetto"] ||
    fields["Nome"] ||
    fields["Brand"] ||
    fields["Titolo"] ||
    "Progetto Emotive";
  const subtitle =
    fields["Titolo Format"] ||
    fields["Sottotitolo"] ||
    fields["Categoria"] ||
    "";
  const category =
    fields["Categoria"] ||
    (Array.isArray(fields["Tipologia"]) ? fields["Tipologia"][0] : fields["Tipologia"]) ||
    "";
  const descriptionRaw = fields["Descrizione "] || fields["Descrizione"] || "";
  const description = stripMarkdown(descriptionRaw);
  const images = mapAttachments(fields["Immagini"] || fields["Foto"] || fields["Cover"]);
  const imageUrl = images[0]?.url || null;
  const videoUrl = firstVideoUrl(fields);
  const status = fields["Stato"] || null;
  const typology = Array.isArray(fields["Tipologia"])
    ? fields["Tipologia"]
    : fields["Tipologia"]
      ? [String(fields["Tipologia"])]
      : [];
  const socialUrl = fields["Link Social Media"] || null;

  return {
    id: record.id,
    name: String(name),
    subtitle: String(subtitle || ""),
    category: category ? String(category) : "",
    description: description.slice(0, 2000),
    imageUrl,
    images,
    videoUrl,
    status: status ? String(status) : null,
    typology,
    socialUrl: socialUrl ? String(socialUrl) : null,
  };
}

// Use the canonical FORMAT source, not the unrelated CRM base.
const BASE_ID = "appdcjcuFRV9Bx41N";
const TABLE_ID = "tblHKASIDUkJ69y9a";
export const PUBLIC_FIELDS = ["Nome Progetto", "Titolo Format", "Descrizione ", "Immagini", "Video", "Stato", "Tipologia", "Link Social Media"];
const preferredOrder = ["terrarame", "aurum-gray", "noir-dore-sushi-atelier", "kodama-ramen", "silvestre", "concrete-club-barber-identity", "essenza-materica", "the-stage-gourmet", "al-zahra-luxury-bakery"];
function slug(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
function order(project) {
  const index = preferredOrder.indexOf(slug(project.name));
  return index < 0 ? preferredOrder.length : index;
}

async function airtableError(response) {
  // 429 from Airtable is usually a monthly plan limit; surface it explicitly so the
  // monitor can distinguish quota exhaustion from transient throttling.
  try {
    const body = await response.text();
    if (/PUBLIC_API_BILLING_LIMIT_EXCEEDED|BILLING_LIMIT/i.test(body)) return "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED";
  } catch { /* ignore unreadable bodies */ }
  return "SHOWCASE_AIRTABLE_HTTP_" + response.status;
}

// Diagnostic / migration reader. NOT used on the public request path.
export async function fetchAvailableFormats({ fetcher = fetch, env = process.env } = {}) {
  const dedicated = String(env.AIRTABLE_SHOWCASE_TOKEN || "").trim();
  const tokens = dedicated ? [dedicated] : [...new Set([env.AIRTABLE_API_KEY, env.AIRTABLE_PAT, env.AIRTABLE_TOKEN].map(v => String(v || "").trim()).filter(Boolean))];
  if (!tokens.length) throw new Error("SHOWCASE_TOKEN_MISSING");
  let denied = true;
  for (const token of tokens) {
    const records = [];
    let offset;
    let pages = 0;
    do {
      if (++pages > 20) throw new Error("SHOWCASE_PAGE_LIMIT");
      const params = new URLSearchParams({ filterByFormula: "{Stato}='Disponibile'", pageSize: "100" });
      for (const field of PUBLIC_FIELDS) params.append("fields[]", field);
      if (offset) params.set("offset", offset);
      const response = await fetcher("https://api.airtable.com/v0/" + BASE_ID + "/" + TABLE_ID + "?" + params, {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" },
        signal: AbortSignal.timeout(6000),
        redirect: "error"
      });
      if ([401, 403, 404].includes(response.status) && pages === 1) break;
      denied = false;
      if (!response.ok) throw new Error(await airtableError(response));
      const payload = await response.json();
      if (!Array.isArray(payload.records)) throw new Error("SHOWCASE_INVALID_RESPONSE");
      records.push(...payload.records);
      offset = payload.offset;
      if (!offset) {
        return records.filter(r => r?.fields?.Stato === "Disponibile" && String(r.fields["Nome Progetto"] || "").trim())
          .map(mapRecord)
          .sort((a,b) => order(a)-order(b) || a.name.localeCompare(b.name, "it"));
      }
    } while (offset);
  }
  throw new Error(denied ? "SHOWCASE_AIRTABLE_ACCESS_DENIED" : "SHOWCASE_AIRTABLE_UNAVAILABLE");
}

// Durable media may live in Firebase Storage (if a bucket is available) or in the
// repository public folder (content-addressed files served by the Vercel CDN).
function persistentMediaUrl(value) {
  const raw = String(value || "");
  if (/^\/showcase-media\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(raw) && !raw.includes("..") &&
      /\.(?:jpe?g|png|webp|avif|mp4|webm|mov)$/i.test(raw)) return true;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" &&
      url.hostname === "firebasestorage.googleapis.com" &&
      /^\/v0\/b\/emotive-main\.(?:appspot\.com|firebasestorage\.app)\/o\//.test(url.pathname);
  } catch { return false; }
}

function validateMediaList(fields, key, { strict }) {
  const list = fields[key];
  if (list === undefined && !strict) return [];
  if (!Array.isArray(list)) throw new Error("SHOWCASE_SNAPSHOT_INVALID_MEDIA");
  if (list.some(a => !persistentMediaUrl(a?.url))) throw new Error("SHOWCASE_SNAPSHOT_INVALID_MEDIA");
  return list;
}

/**
 * Validates and maps a publication snapshot.
 * schemaVersion 1 = legacy strict snapshot (Firebase media only, at least one cover).
 * schemaVersion 2 = allows text-only records (media may be temporarily unavailable)
 *                  and same-origin /showcase-media/... files.
 * allowStale=true is used only for the last-known-good fallback document.
 */
export function mapPublishedSnapshot(snapshot, now = Date.now(), { allowStale = false } = {}) {
  const version = snapshot?.schemaVersion;
  if (!snapshot || ![1, 2].includes(version) || !Number.isFinite(snapshot.syncedAtMs) ||
      snapshot.syncedAtMs > now + 60_000 ||
      (!allowStale && now - snapshot.syncedAtMs > SNAPSHOT_MAX_AGE_MS) ||
      !Array.isArray(snapshot.records)) throw new Error("SHOWCASE_SNAPSHOT_NOT_READY");
  const strict = version === 1;
  const ids = new Set();
  const projects = snapshot.records.map(record => {
    const fields = record?.fields || {};
    const images = validateMediaList(fields, "Immagini", { strict });
    const videos = validateMediaList(fields, "Video", { strict });
    const idOk = /^rec[A-Za-z0-9]+$/.test(String(record?.id)) ||
      (version === 2 && /^[a-z0-9][a-z0-9-]{1,79}$/.test(String(record?.id)));
    if (!idOk || ids.has(record.id) ||
        fields.Stato !== "Disponibile" || !String(fields["Nome Progetto"] || "").trim()) {
      throw new Error("SHOWCASE_SNAPSHOT_INVALID_RECORD");
    }
    ids.add(record.id);
    if (strict && !images.length) throw new Error("SHOWCASE_SNAPSHOT_MISSING_COVER");
    return mapRecord({
      id: record.id,
      fields: { ...Object.fromEntries(PUBLIC_FIELDS.map(field => [field, fields[field]])),
        Immagini: images.map(a => ({ url: a.url, filename: a.filename, type: a.type })),
        Video: videos.map(a => ({ url: a.url, filename: a.filename, type: a.type })) }
    });
  });
  return projects.sort((a,b) => order(a)-order(b) || a.name.localeCompare(b.name, "it"));
}

function snapshotMeta(snapshot, now, mode) {
  const source = {
    provider: "firebase",
    collection: SNAPSHOT_COLLECTION,
    mode,
    syncedAt: new Date(snapshot.syncedAtMs).toISOString(),
    ageHours: Math.max(0, Math.round((now - snapshot.syncedAtMs) / 36000) / 100),
    schemaVersion: snapshot.schemaVersion
  };
  if (mode === "last-good-snapshot") source.stale = true;
  if (snapshot.contentHash) source.contentHash = String(snapshot.contentHash).slice(0, 16);
  if (snapshot.mediaStatus) source.mediaStatus = String(snapshot.mediaStatus);
  return source;
}

async function readSnapshotDoc(docId) {
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  const projectId = String(process.env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (projectId !== "emotive-main" || !clientEmail || !privateKey) throw new Error("SHOWCASE_SNAPSHOT_NOT_CONFIGURED");
  const app = getApps().find(a => a.name === "emotive-showcase") || initializeApp({
    credential: cert({ projectId, clientEmail, privateKey })
  }, "emotive-showcase");
  const doc = await getFirestore(app).collection(SNAPSHOT_COLLECTION).doc(docId).get();
  return doc.exists ? doc.data() : null;
}

async function readPublicSnapshot() { return readSnapshotDoc("current"); }
async function readLastGoodSnapshot() { return readSnapshotDoc("last_good"); }

async function readPublishedFormats() {
  try {
    const { cert, getApps, initializeApp } = await import("firebase-admin/app");
    const { getFirestore } = await import("firebase-admin/firestore");
    const projectId = String(process.env.FIREBASE_PROJECT_ID || "").trim();
    const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || "").trim();
    const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
    if (projectId !== "emotive-main" || !clientEmail || !privateKey) return [];
    const app = getApps().find(a => a.name === "emotive-showcase") || initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) }, "emotive-showcase");
    const snap = await getFirestore(app).collection("emotive_format_factory_public").get();
    return snap.docs.map(d => d.data()).filter(d => d?.published === true && d?.entry && typeof d.entry === "object").map(d => ({ ...d.entry, source: "format_factory" }));
  } catch { return []; }
}

function withKind(project) {
  return { ...project, kind: project.kind || "format_originale", kindLabel: project.kindLabel || labelForKind(project.kind || "format_originale") };
}
function labelForKind(kind) {
  if (kind === "concept_in_sviluppo") return "Concept in sviluppo";
  if (kind === "realizzazione") return "Realizzazione eseguita";
  return "Format originale personalizzabile";
}

// Resolution order: fresh snapshot -> last known good snapshot -> (opt-in only) legacy Airtable.
// Airtable is never queried while any valid snapshot exists.
export async function resolveShowcase({
  read = readPublicSnapshot,
  readLastGood = readLastGoodSnapshot,
  readFormats = readPublishedFormats,
  fetchLegacy = fetchAvailableFormats,
  now = Date.now(),
  allowLegacy = process.env.SHOWCASE_LEGACY_FALLBACK === "1"
} = {}) {
  const publishedFormats = async () => {
    try { return (await readFormats()).map(withKind); } catch { return []; }
  };
  const mergeFormats = (projects, formats) => [...projects.map(withKind), ...formats];
  try {
    const snapshot = await read();
    const projects = mapPublishedSnapshot(snapshot, now);
    const formats = await publishedFormats();
    return { projects: mergeFormats(projects, formats), source: { ...snapshotMeta(snapshot, now, "snapshot"), publishedFormats: formats.length } };
  } catch {
    // Fresh snapshot missing/expired/invalid: fall through to the last good snapshot.
  }
  try {
    const lastGood = await readLastGood();
    const projects = mapPublishedSnapshot(lastGood, now, { allowStale: true });
    const formats = await publishedFormats();
    return { projects: mergeFormats(projects, formats), source: { ...snapshotMeta(lastGood, now, "last-good-snapshot"), publishedFormats: formats.length } };
  } catch {
    // No usable snapshot at all.
  }
  if (!allowLegacy) throw new Error("SHOWCASE_SNAPSHOT_NOT_READY");
  if (now < retryAfterMs) throw new Error("SHOWCASE_AIRTABLE_HTTP_429");
  try {
    const projects = await fetchLegacy();
    const formats = await publishedFormats();
    return { projects: mergeFormats(projects, formats), source: { provider: "airtable", table: "FORMAT", mode: "migration-fallback", publishedFormats: formats.length } };
  } catch (error) {
    if (String(error?.message || "").startsWith("SHOWCASE_AIRTABLE_HTTP_429")) retryAfterMs = now + 30_000;
    throw error;
  }
}

async function loadShowcase() {
  const now = Date.now();
  if (cachedResult && now < cachedResult.expiresAt) return cachedResult.data;
  // Duplicate request protection: concurrent invocations share one in-flight read.
  if (!pendingResult) pendingResult = resolveShowcase().then(data => {
    const stale = Boolean(data?.source?.stale);
    cachedResult = { data, expiresAt: Date.now() + (stale ? Math.min(SNAPSHOT_CACHE_MS, 30_000) : SNAPSHOT_CACHE_MS) };
    return data;
  }).finally(() => { pendingResult = null; });
  return pendingResult;
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "GET") {
    sendJson(res, 405, { ok: false, message: "Method not allowed" });
    return;
  }
  try {
    const { projects, source } = await loadShowcase();
    sendJson(res, 200, {
      ok: true, count: projects.length, projects, fetchedAt: new Date().toISOString(), source
    }, {
      "X-Showcase-Source": source.provider,
      "X-Showcase-Mode": source.mode,
      "X-Showcase-Stale": source.stale ? "1" : "0"
    });
  } catch (error) {
    const code = /^SHOWCASE_[A-Z0-9_]+$/.test(String(error?.message)) ? error.message : "SHOWCASE_UNAVAILABLE";
    console.warn("Showcase unavailable:", code);
    if (code.startsWith("SHOWCASE_AIRTABLE_HTTP_429")) res.setHeader("Retry-After", "30");
    sendJson(res, 503, { ok: false, code, message: "Vetrina temporaneamente non disponibile. Riprova tra poco." });
  }
}
