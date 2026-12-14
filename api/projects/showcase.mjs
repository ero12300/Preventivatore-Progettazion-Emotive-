import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // La vetrina pubblica legge Firebase: cache breve e nessuna chiamata Airtable per visita.
  res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=86400");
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

function firebaseAdmin() {
  if (getApps().length) return getApps()[0];
  const projectId = String(process.env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || "")
    .replace(/\\n/g, "\n")
    .trim();
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error("Firebase Admin non configurato: mancano FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL o FIREBASE_PRIVATE_KEY.");
  }
  return initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
    storageBucket: String(process.env.FIREBASE_STORAGE_BUCKET || "").trim() || undefined,
  });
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
    const db = getFirestore(firebaseAdmin());
    const snapshot = await db
      .collection("emotive_showcase_projects")
      .where("Stato", "==", "Disponibile")
      .limit(40)
      .get();

    const projects = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
      .map((record) => mapRecord({ id: record.id, fields: record }))
      .filter((p) => p.name)
      .filter((p) => String(p.status || "").trim().toLowerCase() === "disponibile");

    sendJson(res, 200, {
      ok: true,
      count: projects.length,
      projects,
      fetchedAt: new Date().toISOString(),
      source: { provider: "firebase", collection: "emotive_showcase_projects" },
    });
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      message: error instanceof Error ? error.message : "Errore showcase progetti",
    });
  }
}
