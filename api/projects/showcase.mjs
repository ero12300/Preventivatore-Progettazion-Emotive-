function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // Refresh Airtable attachment URLs frequently; never cache errors or stale availability.
  res.setHeader("Cache-Control", status === 200 ? "public, max-age=60, s-maxage=300, must-revalidate" : "no-store");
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
      if (!response.ok) throw new Error("SHOWCASE_AIRTABLE_HTTP_" + response.status);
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


const SNAPSHOT_MAX_AGE_MS = 36 * 60 * 60 * 1000;
const SNAPSHOT_CACHE_MS = 60 * 1000;
let cachedResult = null;
let pendingResult = null;
let retryAfterMs = 0;

function persistentMediaUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" &&
      url.hostname === "firebasestorage.googleapis.com" &&
      /^\/v0\/b\/emotive-main\.(?:appspot\.com|firebasestorage\.app)\/o\//.test(url.pathname);
  } catch { return false; }
}

export function mapPublishedSnapshot(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.schemaVersion !== 1 || !Number.isFinite(snapshot.syncedAtMs) ||
      snapshot.syncedAtMs > now + 60_000 || now - snapshot.syncedAtMs > SNAPSHOT_MAX_AGE_MS ||
      !Array.isArray(snapshot.records)) throw new Error("SHOWCASE_SNAPSHOT_NOT_READY");
  const ids = new Set();
  const projects = snapshot.records.map(record => {
    const fields = record?.fields || {};
    if (!/^rec[A-Za-z0-9]+$/.test(String(record?.id)) || ids.has(record.id) ||
        fields.Stato !== "Disponibile" || !String(fields["Nome Progetto"] || "").trim()) {
      throw new Error("SHOWCASE_SNAPSHOT_INVALID_RECORD");
    }
    ids.add(record.id);
    // Only durable media from the designated public bucket may be published.
    for (const key of ["Immagini", "Video"]) {
      if (!Array.isArray(fields[key]) || fields[key].some(a => !persistentMediaUrl(a?.url))) {
        throw new Error("SHOWCASE_SNAPSHOT_INVALID_MEDIA");
      }
    }
    if (!fields.Immagini.length) throw new Error("SHOWCASE_SNAPSHOT_MISSING_COVER");
    return mapRecord({
      id: record.id,
      fields: { ...Object.fromEntries(PUBLIC_FIELDS.map(field => [field, fields[field]])),
        Immagini: fields.Immagini.map(a => ({ url: a.url, filename: a.filename, type: a.type })),
        Video: fields.Video.map(a => ({ url: a.url, filename: a.filename, type: a.type })) }
    });
  });
  return projects.sort((a,b) => order(a)-order(b) || a.name.localeCompare(b.name, "it"));
}

async function readPublicSnapshot() {
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  const projectId = String(process.env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (projectId !== "emotive-main" || !clientEmail || !privateKey) throw new Error("SHOWCASE_SNAPSHOT_NOT_CONFIGURED");
  const app = getApps().find(a => a.name === "emotive-showcase") || initializeApp({
    credential: cert({ projectId, clientEmail, privateKey })
  }, "emotive-showcase");
  const doc = await getFirestore(app).collection("emotive_showcase_public").doc("current").get();
  return doc.exists ? doc.data() : null;
}

// Once a verified snapshot exists, visitors never query Airtable. During migration,
// the legacy source is opt-in only, with a warm-instance cache and a 429 cooldown.
export async function resolveShowcase({ read = readPublicSnapshot, fetchLegacy = fetchAvailableFormats, now = Date.now(), allowLegacy = process.env.SHOWCASE_LEGACY_FALLBACK === "1" } = {}) {
  try {
    const snapshot = await read();
    const projects = mapPublishedSnapshot(snapshot, now);
    return { projects, source: { provider: "firebase", collection: "emotive_showcase_public", mode: "snapshot", syncedAt: new Date(snapshot.syncedAtMs).toISOString() } };
  } catch {
    // No incomplete or expired snapshot may be advertised as available.
  }
  if (!allowLegacy) throw new Error("SHOWCASE_SNAPSHOT_NOT_READY");
  if (now < retryAfterMs) throw new Error("SHOWCASE_AIRTABLE_HTTP_429");
  try {
    const projects = await fetchLegacy();
    return { projects, source: { provider: "airtable", table: "FORMAT", mode: "migration-fallback" } };
  } catch (error) {
    if (error?.message === "SHOWCASE_AIRTABLE_HTTP_429") retryAfterMs = now + 30_000;
    throw error;
  }
}

async function loadShowcase() {
  const now = Date.now();
  if (cachedResult && now < cachedResult.expiresAt) return cachedResult.data;
  if (!pendingResult) pendingResult = resolveShowcase().then(data => {
    cachedResult = { data, expiresAt: Date.now() + SNAPSHOT_CACHE_MS };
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
    });
  } catch (error) {
    const code = /^SHOWCASE_[A-Z0-9_]+$/.test(String(error?.message)) ? error.message : "SHOWCASE_UNAVAILABLE";
    console.warn("Showcase unavailable:", code);
    if (code === "SHOWCASE_AIRTABLE_HTTP_429") res.setHeader("Retry-After", "30");
    sendJson(res, 503, { ok: false, code, message: "Vetrina temporaneamente non disponibile. Riprova tra poco." });
  }
}
