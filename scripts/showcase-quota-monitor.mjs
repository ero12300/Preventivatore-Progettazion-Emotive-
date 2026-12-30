// Quota / freshness monitor for the showcase publication snapshot.
// Usage: node scripts/showcase-quota-monitor.mjs [--status-file path.json]
// Exit codes: 0 ok, 2 warning/critical, 3 airtable quota exceeded, 1 configuration error.
import { readFile } from "node:fs/promises";
import { config } from "dotenv";
import { evaluateShowcaseHealth } from "./showcase-sync-lib.mjs";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

const idx = process.argv.indexOf("--status-file");
const fixture = idx > -1 ? process.argv[idx + 1] : null;

try {
  let data;
  if (fixture) {
    data = JSON.parse(await readFile(fixture, "utf8"));
  } else {
    const { openFirestore, readShowcaseStatus } = await import("./showcase-sync-lib.mjs");
    data = await readShowcaseStatus(await openFirestore(process.env));
  }
  const health = evaluateShowcaseHealth(data, Date.now());
  const out = {
    checkedAt: new Date().toISOString(),
    health,
    status: data.status || null,
    current: data.current || null,
    lastGood: data.lastGood || null,
  };
  console.log(JSON.stringify(out, null, 2));
  if (health.issues.includes("airtable_quota_exceeded")) process.exitCode = 3;
  else if (!health.ok) process.exitCode = 2;
} catch (error) {
  console.error("Monitor failed: " + String(error?.code || error?.message || "error").replace(/https?:\/\/\S+/gi, "[url]").slice(0, 160));
  process.exitCode = 1;
}
