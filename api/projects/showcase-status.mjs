// Sanitized showcase health/quota status. Reads only the Firestore status docs.
import { openFirestore, readShowcaseStatus, evaluateShowcaseHealth, errorCode } from "../../scripts/showcase-sync-lib.mjs";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method !== "GET") {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, message: "Method not allowed" }));
    return;
  }
  try {
    const db = await openFirestore(process.env);
    const data = await readShowcaseStatus(db);
    const health = evaluateShowcaseHealth(data, Date.now());
    res.statusCode = 200;
    res.end(JSON.stringify({
      ok: true,
      checkedAt: new Date().toISOString(),
      health,
      status: data.status,
      current: data.current,
      lastGood: data.lastGood,
    }));
  } catch (error) {
    const code = errorCode(error);
    res.statusCode = code === "SHOWCASE_SNAPSHOT_NOT_CONFIGURED" ? 503 : 500;
    res.end(JSON.stringify({ ok: false, code, message: "Stato vetrina non disponibile." }));
  }
}
