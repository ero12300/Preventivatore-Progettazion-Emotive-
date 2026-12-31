// API integration test for Format Factory (spawns the local Express server in dry-run, file store).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4267;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = "test-secret-format-factory";
const runtimeDir = await mkdtemp(join(tmpdir(), "ff-api-"));
const child = spawn(process.execPath, [join(ROOT, "server", "index.cjs")], {
  cwd: ROOT,
  env: { ...process.env, STRIPE_SERVER_PORT: String(PORT), EMOTIVE_DRY_RUN: "true", ADMIN_PRICING_SECRET: SECRET, FORMAT_FACTORY_RUNTIME_DIR: runtimeDir, FIREBASE_PROJECT_ID: "demo-emotive-firebase", FIREBASE_CLIENT_EMAIL: "", FIREBASE_PRIVATE_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
child.stdout.on("data", (d) => { logs += d.toString(); });
child.stderr.on("data", (d) => { logs += d.toString(); });

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + "/api/health"); if (r.ok) return; } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error("Server non pronto: " + logs.slice(-400));
}
const call = async (method, path, { body, admin = false } = {}) => {
  const headers = { "Content-Type": "application/json" };
  if (admin) headers["x-admin-pricing-secret"] = SECRET;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text, headers: res.headers };
};

try {
  await waitHealth();

  // health & auth
  let r = await call("GET", "/api/format-factory/health");
  assert.equal(r.status, 200); assert.ok(r.json.formats.includes("ambra"));
  r = await call("GET", "/api/format-factory/formats");
  assert.equal(r.status, 401);
  r = await call("GET", "/api/format-factory/formats", { admin: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.formats[0].id, "ambra");
  assert.equal(r.json.formats[0].counts.bom, 24);
  assert.equal(r.json.formats[0].counts.suppliers, 17);
  assert.ok(r.json.formats[0].gate.includes("nessuna_immagine_con_diritti_verificati"));

  // AMBRA detail
  r = await call("GET", "/api/format-factory/formats/ambra", { admin: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.format.bom.items.length, 24);
  assert.equal(r.json.format.assets.length, 0);
  assert.equal(r.json.gate.allowed, false);
  assert.deepEqual(r.json.validationErrors, []);
  assert.match(r.json.dossierMarkdown, /AMBRA/);

  // Preliminary estimate: public scope shows no internal money
  r = await call("POST", "/api/format-factory/formats/ambra/estimate", { body: { configurazione: "signature", superficieMq: 80, sviluppoBanconeMl: 4, sedute: 24, tavoli: 8 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.estimate.type, "stima_preliminare");
  assert.equal(r.json.estimate.totals.totaleStima, null);
  assert.equal(r.json.estimate.scope, "pubblico_senza_prezzi_interni");
  assert.ok(r.json.estimate.lines.every(l => l.lineTotal === null));
  // Validation error surfaces as 400
  r = await call("POST", "/api/format-factory/formats/ambra/estimate", { body: { configurazione: "essential", materiali: "premium" } });
  assert.equal(r.status, 400);
  // Admin estimate scope
  r = await call("POST", "/api/format-factory/formats/ambra/estimate", { admin: true, body: { configurazione: "bespoke", superficieMq: 120, sviluppoBanconeMl: 6, sedute: 40, tavoli: 12 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.estimate.scope, "admin_con_tariffe_interne");
  assert.equal(r.json.estimate.configurazione.label, "Bespoke");
  assert.equal(r.json.estimate.lines.filter(l => l.included).length, 24);

  // Publication gate blocks AMBRA
  r = await call("PATCH", "/api/format-factory/formats/ambra", { admin: true, body: { publication: { status: "published", showcaseVisible: true } } });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "PublicationGateError");
  assert.ok(r.json.blockers.includes("nessuna_immagine_con_diritti_verificati"));
  // Edit works and is versioned
  r = await call("PATCH", "/api/format-factory/formats/ambra", { admin: true, body: { summary: "AMBRA — sintesi aggiornata (test API)" } });
  assert.equal(r.status, 200);
  assert.ok(r.json.format.versions.length >= 2);
  // Register third-party assets: still not publishable
  r = await call("POST", "/api/format-factory/formats/ambra/assets", { admin: true, body: { assets: [{ id: "ref-01", kind: "original_reference", filename: "01.jpg", rightsStatus: "third_party_reference", provenance: "locale CHIMERA" }] } });
  assert.equal(r.status, 200);
  assert.equal(r.json.gate.allowed, false);
  assert.equal(r.json.assets[0].internalOnly, true);
  r = await call("PATCH", "/api/format-factory/formats/ambra", { admin: true, body: { publication: { status: "published", showcaseVisible: true } } });
  assert.equal(r.status, 409);
  // Public catalog stays empty (AMBRA internal)
  r = await call("GET", "/api/format-factory/public/formats");
  assert.equal(r.status, 200); assert.equal(r.json.count, 0);

  // Rate card validation + save
  r = await call("PUT", "/api/format-factory/formats/ambra/ratecard", { admin: true, body: { rateCard: { rates: { "AM-B01": { unitCostNet: 10 } } } } });
  assert.equal(r.status, 500);
  r = await call("PUT", "/api/format-factory/formats/ambra/ratecard", { admin: true, body: { rateCard: { rates: { "AM-B01": { unitCostNet: 10, documented: true, source: "RFQ test" } } } } });
  assert.equal(r.status, 200);
  assert.equal(r.json.rateCard.rates["AM-B01"].unitCostNet, 10);

  // CAD/DXF
  r = await call("GET", "/api/format-factory/formats/ambra/cad", { admin: true });
  assert.equal(r.status, 200); assert.equal(r.json.details.length, 7);
  r = await call("GET", "/api/format-factory/formats/ambra/cad/D02.dxf?sviluppoBanconeMm=6200", { admin: true });
  assert.equal(r.status, 200); assert.match(r.text, /SVILUPPO 6200/); assert.match(r.text, /\r\nEOF\r\n$/); assert.match(r.headers.get("content-disposition"), /D02-banco-bar-piano\.dxf/);
  r = await call("GET", "/api/format-factory/formats/ambra/cad/D02.dxf");
  assert.equal(r.status, 401);

  // Workflow on existing AMBRA + append-only job store
  r = await call("POST", "/api/format-factory/jobs", { admin: true, body: { mode: "existing", formatId: "ambra" } });
  assert.equal(r.status, 200);
  assert.equal(r.json.job.status, "completed");
  assert.equal(r.json.job.imageAnalysisPerformed, false);
  assert.equal(r.json.job.steps.length, 13);
  assert.equal(r.json.job.steps.find(s => s.key === "analysis").mode, "operator_prepared_dossier");
  const jobId = r.json.job.id;
  r = await call("GET", "/api/format-factory/jobs", { admin: true });
  assert.equal(r.status, 200); assert.ok(r.json.jobs.some(j => j.id === jobId));
  assert.ok((await readdir(join(runtimeDir, "archives"))).length >= 1);
  // New format without multimodal provider: must be blocked, not simulated
  r = await call("POST", "/api/format-factory/jobs", { admin: true, body: { mode: "new", input: { formatId: "nuovo-test", photos: [{ filename: "ref-01.jpg" }] } } });
  assert.equal(r.status, 200);
  assert.equal(r.json.job.status, "blocked");
  assert.equal(r.json.job.imageAnalysisPerformed, false);
  assert.ok(r.json.job.blockedSteps.some(b => b.key === "analysis" && b.reason === "MULTIMODAL_PROVIDER_UNAVAILABLE"));

  // Client requests linked to format (empty) + showcase dry-run keeps working + lead formatId saved
  r = await call("GET", "/api/format-factory/formats/ambra/requests", { admin: true });
  assert.equal(r.status, 200); assert.equal(r.json.count, 0);
  r = await call("GET", "/api/projects/showcase");
  assert.equal(r.status, 200); assert.equal(r.json.projects.length, 9);
  assert.ok(r.json.projects.every(p => p.kind === "format_originale" && p.kindLabel));
  r = await call("POST", "/api/leads/save", { body: { firstName: "Mario", lastName: "Rossi", email: "mario.rossi@example.test", businessType: "Lounge Bar / Cocktail Bar", location: "Messina", squareMeters: "120", projectDescription: "Richiesta preventivo format AMBRA", formatId: "ambra", totalPrice: 900 } });
  assert.equal(r.status, 200); assert.equal(r.json.ok, true);
  // Existing preventivatore pricing endpoint still works in dry-run
  r = await call("POST", "/api/pricing/calculate", { body: { squareMeters: 120 } });
  assert.ok([200].includes(r.status), "pricing calculate status " + r.status + " " + r.text.slice(0, 200));
  console.log("PASS API Format Factory: auth, AMBRA 24/17, stima preliminare pubblica vs admin, gate pubblicazione, asset interni, tariffe validate, DXF parametrico, workflow onesto, lead con formatId, vetrina e preventivatore invariati");
} catch (error) {
  console.error("API TEST FAILED:", error?.message || error);
  if (process.env.DEBUG_API_TEST) console.error(error?.stack);
  console.error("Server logs tail:", logs.slice(-700));
  process.exitCode = 1;
} finally {
  child.kill();
  await rm(runtimeDir, { recursive: true, force: true });
}
