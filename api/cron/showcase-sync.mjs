// Scheduled incremental showcase sync (Vercel Cron, daily).
// Protected by CRON_SECRET (Vercel Cron sends "Authorization: Bearer <CRON_SECRET>").
import { runShowcaseSync, errorCode } from "../../scripts/showcase-sync-lib.mjs";

function json(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

export default async function handler(req, res) {
  if (!["GET", "POST"].includes(req.method)) return json(res, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
  const secret = String(process.env.CRON_SECRET || "").trim();
  if (!secret) return json(res, 503, { ok: false, code: "CRON_NOT_CONFIGURED" });
  const auth = String(req.headers.authorization || "");
  if (auth !== "Bearer " + secret) return json(res, 401, { ok: false, code: "CRON_UNAUTHORIZED" });

  try {
    const report = await runShowcaseSync({
      apply: true,
      source: "airtable",
      // Serverless filesystem is read-only: refresh data, preserve already
      // published media, report new attachments as pending for the local CLI.
      downloadMedia: false,
      env: process.env,
      trigger: req.headers["x-vercel-cron"] ? "vercel-cron" : "cron-endpoint",
      retryBaseMs: Math.max(250, Number(process.env.SHOWCASE_RETRY_BASE_MS || 750)),
      lockLeaseMs: 9 * 60 * 1000,
    });
    const { items, ...summary } = report;
    return json(res, 200, summary);
  } catch (error) {
    const code = errorCode(error);
    const status = code === "SHOWCASE_SYNC_LOCKED" ? 409
      : code === "SHOWCASE_SNAPSHOT_NOT_CONFIGURED" ? 503
      : code.startsWith("SHOWCASE_AIRTABLE") ? 503 : 500;
    return json(res, status, { ok: false, code });
  }
}
