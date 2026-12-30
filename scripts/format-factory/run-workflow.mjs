// CLI: run the Format Factory 13-step workflow into a local archive.
// Usage:
//   node scripts/format-factory/run-workflow.mjs --existing ambra [--archive-dir dir]
//   node scripts/format-factory/run-workflow.mjs --input path/to/input.json [--archive-dir dir]
// Analyzer/renderer are used only when EROS_OS_GATEWAY_URL (and optional EROS_OS_GATEWAY_TOKEN)
// are configured; otherwise the workflow reports explicit blocked/skipped steps.
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadFormatSeed } from "../../lib/format-factory/catalog.mjs";
import { runWorkflow, runWorkflowForExistingFormat, createHttpAnalyzer, createHttpRenderer } from "../../lib/format-factory/workflow.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const argValue = (name) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : null; };
const existing = argValue("--existing");
const inputFile = argValue("--input");
const archiveDir = argValue("--archive-dir") || join(ROOT, "data", "format-factory", "runtime", "archives", existing || "new-format");
const gatewayUrl = process.env.EROS_OS_GATEWAY_URL || "";
const token = process.env.EROS_OS_GATEWAY_TOKEN || "";
const deps = {
  archiveDir,
  analyzer: gatewayUrl ? createHttpAnalyzer({ gatewayUrl, token }) : null,
  renderer: gatewayUrl ? createHttpRenderer({ gatewayUrl, token }) : null,
};

try {
  let job;
  if (existing) {
    const format = loadFormatSeed(existing);
    if (!format) throw new Error("Format non trovato: " + existing);
    job = await runWorkflowForExistingFormat(format, deps);
  } else if (inputFile) {
    const input = JSON.parse(await readFile(inputFile, "utf8"));
    job = await runWorkflow(input, deps);
  } else {
    console.error("Specificare --existing <formatId> oppure --input <file.json>.");
    process.exit(2);
  }
  const { draft, ...summary } = job;
  console.log(JSON.stringify({ ...summary, multimodalGatewayConfigured: Boolean(gatewayUrl) }, null, 2));
  if (job.status === "blocked") process.exitCode = 1;
} catch (error) {
  console.error("Workflow failed: " + String(error?.message || error).slice(0, 200));
  process.exitCode = 1;
}
