function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // Refresh Airtable attachment URLs frequently; never cache errors or stale availability.
  res.setHeader("Cache-Control", status === 200 ? "public, max-age=30, s-maxage=60, must-revalidate" : "no-store");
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
const PUBLIC_FIELDS = ["Nome Progetto", "Titolo Format", "Descrizione ", "Immagini", "Video", "Stato", "Tipologia", "Link Social Media"];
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
    const projects = await fetchAvailableFormats();
    sendJson(res, 200, {
      ok: true, count: projects.length, projects, fetchedAt: new Date().toISOString(),
      source: { provider: "airtable", table: "FORMAT", mode: "live" }
    });
  } catch (error) {
    const code = /^SHOWCASE_[A-Z0-9_]+$/.test(String(error?.message)) ? error.message : "SHOWCASE_UNAVAILABLE";
    console.warn("Showcase Airtable:", code);
    sendJson(res, 503, { ok: false, code, message: "Vetrina temporaneamente non disponibile. Riprova tra poco." });
  }
}
