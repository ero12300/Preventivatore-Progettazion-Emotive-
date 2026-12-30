// Idempotent publication of the verified showcase snapshot.
// Usage:
//   node scripts/sync-showcase-public-snapshot.mjs [--dry-run | --apply] [--from-legacy] [--no-media]
// Default is --dry-run (reads Airtable, validates, prints the plan; no writes).
// --apply writes current + last_good + status in Firestore and stores any new
// attachment as a content-addressed file under public/showcase-media/.
import { config } from "dotenv";
import { runShowcaseSync, errorCode, safeMessage } from "./showcase-sync-lib.mjs";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

const args = process.argv.slice(2);
const allowed = new Set(["--apply", "--dry-run", "--from-legacy", "--no-media"]);
if (args.some(a => !allowed.has(a)) || (args.includes("--apply") && args.includes("--dry-run"))) {
  console.error("Use --dry-run (default) or --apply. Optional: --from-legacy, --no-media.");
  process.exit(2);
}
const apply = args.includes("--apply");
const source = args.includes("--from-legacy") ? "legacy" : "airtable";
const noMedia = args.includes("--no-media");

try {
  const report = await runShowcaseSync({
    apply, source, noMedia, env: process.env,
    log: (line) => console.error(line),
  });
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  // Never log signed URLs, provider bodies or credentials.
  console.error("Showcase sync failed: " + errorCode(error) + (process.env.SHOWCASE_DEBUG ? " (" + safeMessage(error) + ")" : ""));
  process.exitCode = 1;
}
