// Unit/integration tests for the showcase sync pipeline (no network, no real Firestore).
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fetchWithBackoff, readAirtableFormat, downloadAssetToPublic, runShowcaseSync,
  contentHashFor, evaluateShowcaseHealth, readShowcaseStatus, SyncError, errorCode,
} from "./showcase-sync-lib.mjs";
import { mapPublishedSnapshot, resolveShowcase } from "../api/projects/showcase.mjs";

const token = "fixture-only";
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
// Explicit in-memory Firestore with keyed refs.
function makeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  let queue = Promise.resolve();
  const refFor = (col, id) => ({
    key: col + "/" + id,
    get: async () => ({ exists: store.has(col + "/" + id), data: () => { if (!store.has(col + "/" + id)) return undefined; return clone(store.get(col + "/" + id)); } }),
    set: async (v) => { store.set(col + "/" + id, clone(v)); },
  });
  return {
    store,
    collection(col) {
      return {
        doc: (id) => refFor(col, id),
        get: async () => ({ docs: [...store.entries()].filter(([k]) => k.startsWith(col + "/")).map(([k, v]) => ({ id: k.split("/")[1], data: () => clone(v) })) }),
      };
    },
    runTransaction(fn) {
      const run = queue.then(async () => {
        const tx = { get: async (ref) => ref.get(), set: (ref, v) => { store.set(ref.key, clone(v)); }, delete: (ref) => { store.delete(ref.key); } };
        return fn(tx);
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Backoff / retry / quota
// ---------------------------------------------------------------------------
{
  const delays = [];
  let calls = 0;
  const response = await fetchWithBackoff("https://example.test/a", {}, {
    retries: 4, baseDelayMs: 100, maxDelayMs: 500, random: () => 1, sleep: async (ms) => { delays.push(ms); },
    fetchImpl: async () => (++calls < 3 ? { ok: false, status: 503, headers: new Map(), body: { cancel: async () => {} } } : { ok: true, status: 200 }),
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [100, 200]);
  // 429 without billing limit -> retried after Retry-After.
  let n = 0; const delays2 = [];
  const r2 = await fetchWithBackoff("https://example.test/b", {}, {
    retries: 2, baseDelayMs: 10, random: () => 0.5, sleep: async (ms) => { delays2.push(ms); },
    fetchImpl: async () => { n++; return n === 1 ? { ok: false, status: 429, headers: new Map([["retry-after", "2"]]), text: async () => "slow down" } : { ok: true, status: 200 }; },
  });
  assert.equal(r2.status, 200);
  assert.equal(delays2[0], 2000);
  // Quota exceeded -> fail fast, no retry.
  let quotaCalls = 0;
  await assert.rejects(fetchWithBackoff("https://example.test/c", {}, {
    retries: 4, sleep: async () => { throw new Error("should not sleep"); },
    fetchImpl: async () => { quotaCalls++; return { ok: false, status: 429, headers: new Map(), text: async () => '{"error":"PUBLIC_API_BILLING_LIMIT_EXCEEDED"}' }; },
  }), (e) => errorCode(e) === "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED");
  assert.equal(quotaCalls, 1);
  console.log("PASS retry/backoff: 503 exponential, 429 Retry-After, quota fail-fast");
}

// ---------------------------------------------------------------------------
// 2. Airtable reader fixtures
// ---------------------------------------------------------------------------
const img = (id, bytes, type = "image/jpeg") => ({ id, type, size: bytes.length, filename: id + ".jpg", url: "https://airtableusercontent.com/" + id });
const IMG_A = img("attA", Buffer.from("fake-jpeg-bytes-A"));
const IMG_B = img("attB", Buffer.from("fake-jpeg-bytes-B"));
const IMG_C = img("attC", Buffer.from("fake-jpeg-bytes-C"));
function airtableFixture(records, callsRef = {}) {
  return async (url) => {
    callsRef.calls = (callsRef.calls || 0) + 1;
    const u = new URL(url);
    if (u.hostname === "api.airtable.com") {
      return { ok: true, status: 200, headers: new Map(), json: async () => ({ records }) };
    }
    const id = u.pathname.split("/").pop();
    const buffer = id === "attA" ? Buffer.from("fake-jpeg-bytes-A") : id === "attB" ? Buffer.from("fake-jpeg-bytes-B") : Buffer.from("fake-jpeg-bytes-C");
    return { ok: true, status: 200, headers: new Map([["content-type", "image/jpeg"]]), arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) };
  };
}
const record = (recId, name, images = [], state = "Disponibile") => ({ id: recId, fields: { "Nome Progetto": name, "Titolo Format": name + " subtitle", "Descrizione ": "Desc **" + name + "**", Stato: state, Immagini: images, Video: [], Tipologia: ["Cocktail bar"], "Link Social Media": null } });
const FIXTURE_RECORDS = [record("recAmbra1", "AMBRA", [IMG_A, IMG_B]), record("recTerra1", "TERRARAME", [IMG_C]), record("recDraft1", "BOZZA", [IMG_C], "Bozza")];

{
  const callsRef = {};
  const projects = await readAirtableFormat({ token, fetchImpl: airtableFixture(FIXTURE_RECORDS, callsRef), metrics: {} });
  assert.equal(projects.length, 2);
  assert.equal(callsRef.calls, 1);
  assert.equal(projects[0].id, "ambra");
  assert.equal(projects[0].images.length, 2);
  const bad = [record("recBad1", "Bad", [{ ...IMG_A, url: "https://evil.example/x.jpg" }])];
  await assert.rejects(readAirtableFormat({ token, fetchImpl: airtableFixture(bad) }), (e) => errorCode(e) === "SHOWCASE_INVALID_ATTACHMENT");
  console.log("PASS reader: approved filter, pagination shape, attachment host validation");
}

// ---------------------------------------------------------------------------
// 3. End-to-end sync with fake Firestore + tmp public dir
// ---------------------------------------------------------------------------
const publicDir = await mkdtemp(join(tmpdir(), "showcase-sync-test-"));
try {
  const db = makeDb({ "emotive_showcase_projects/terrarame": { "Nome Progetto": "TERRARAME", "Titolo Format": "Essenza", Descrizione: "Legacy text", Stato: "Disponibile", Tipologia: ["Ristorante"], "Link Social Media": null } });
  const env = { AIRTABLE_API_KEY: token };
  const callsRef = {};
  const fetchImpl = airtableFixture(FIXTURE_RECORDS, callsRef);

  // dry-run: no writes, no downloads, counts from source
  const dry = await runShowcaseSync({ apply: false, env, db, fetchImpl, publicDir, sleep: async () => {} });
  assert.equal(dry.mode, "dry-run");
  assert.equal(dry.projects, 2);
  assert.equal(dry.images, 3);
  assert.equal(dry.mediaDownloaded, 0);
  assert.equal(db.store.size, 1); // only the seeded legacy doc, no showcase publication docs
  assert.ok(![...db.store.keys()].some(k => k.startsWith("emotive_showcase_public/")));
  assert.deepEqual(await readdir(publicDir), []);

  // apply #1: downloads media, writes current + last_good + status, releases lock
  const first = await runShowcaseSync({ apply: true, env, db, fetchImpl, publicDir, sleep: async () => {}, retryBaseMs: 5 });
  assert.equal(first.mediaDownloaded, 3);
  assert.equal(first.mediaStatus, "complete");
  assert.ok(db.store.has("emotive_showcase_public/current"));
  assert.ok(db.store.has("emotive_showcase_public/last_good"));
  assert.ok(db.store.has("emotive_showcase_public/status"));
  assert.ok(!db.store.has("emotive_showcase_public/lock"));
  const snap = db.store.get("emotive_showcase_public/current");
  const mapped = mapPublishedSnapshot(snap, Date.now());
  assert.equal(mapped.length, 2);
  assert.equal(mapped.find(p => p.name === "AMBRA").images.length, 2);
  assert.match(mapped[0].imageUrl, /^\/showcase-media\/[a-z-]+\/att[A-Za-z0-9]+-[a-f0-9]{16}\.jpg$/);
  const status = db.store.get("emotive_showcase_public/status");
  assert.equal(status.ok, true);
  assert.equal(status.projects, 2);
  assert.equal(status.images, 3);
  assert.equal(status.consecutiveFailures, 0);
  assert.equal(status.quotaEvents, 0);
  const filesAfterFirst = (await readdir(join(publicDir, "showcase-media", "ambra"))).filter(f => !f.includes(".tmp-"));
  assert.equal(filesAfterFirst.length, 2);

  // apply #2 (unchanged): media reused, no media HTTP request, snapshot refreshed
  const fetchCountBefore = callsRef.calls;
  let mediaRequests = 0;
  const countingFetch = async (url, opts) => { if (!String(url).includes("api.airtable.com")) mediaRequests++; return fetchImpl(url, opts); };
  const second = await runShowcaseSync({ apply: true, env, db, fetchImpl: countingFetch, publicDir, sleep: async () => {}, retryBaseMs: 5 });
  assert.equal(second.mediaDownloaded, 0);
  assert.equal(second.mediaReused, 3);
  assert.equal(mediaRequests, 0);
  assert.equal(callsRef.calls - fetchCountBefore, 1);
  assert.equal(second.contentHash, first.contentHash);
  assert.ok(db.store.get("emotive_showcase_public/current").syncedAtMs >= snap.syncedAtMs);
  console.log("PASS apply: atomic snapshot, content-addressed media, status doc, incremental reuse with zero media requests");

  // serverless mode (read-only FS): existing media preserved, new attachment reported pending
  const NEW_IMG = img("attNew", "fake-jpeg-bytes-NEW");
  const serverlessDb = makeDb(Object.fromEntries(db.store));
  const NEW_RECORDS = [record("recAmbra1", "AMBRA", [IMG_A, IMG_B, NEW_IMG]), record("recTerra1", "TERRARAME", [IMG_C])];
  const sl = await runShowcaseSync({ apply: true, downloadMedia: false, env, db: serverlessDb, fetchImpl: airtableFixture(NEW_RECORDS), publicDir, sleep: async () => {} });
  assert.equal(sl.mediaPending, 1);
  assert.equal(sl.mediaDownloaded, 0);
  assert.equal(sl.mediaStatus, "partial");
  assert.equal(sl.images, 3); // 2 preserved + 1 previously stored for terrarame; new one stays pending
  const slSnap = serverlessDb.store.get("emotive_showcase_public/current");
  assert.equal(mapPublishedSnapshot(slSnap, Date.now()).length, 2);
  assert.equal(slSnap.counts.pending, 1);
  console.log("PASS serverless preserve: media kept, pending attachment flagged, snapshot still valid");

  // concurrent run protection: lock held by another owner -> rejected, snapshot untouched
  const lockedDb = makeDb({ ...Object.fromEntries(db.store), "emotive_showcase_public/lock": { owner: "other-run", acquiredAtMs: Date.now(), expiresAtMs: Date.now() + 60_000 } });
  const snapshotBefore = clone(lockedDb.store.get("emotive_showcase_public/current"));
  await assert.rejects(runShowcaseSync({ apply: true, env, db: lockedDb, fetchImpl, publicDir, sleep: async () => {} }), (e) => errorCode(e) === "SHOWCASE_SYNC_LOCKED");
  assert.deepEqual(lockedDb.store.get("emotive_showcase_public/current"), snapshotBefore);
  assert.equal(lockedDb.store.get("emotive_showcase_public/lock").owner, "other-run");
  console.log("PASS lock: overlapping scheduled run rejected without touching snapshot");

  // quota failure: snapshot preserved, status records quota event and failure counter, lock released
  const quotaDb = makeDb({ ...Object.fromEntries(db.store), "emotive_showcase_public/status": { ...status, quotaEvents: 2 } });
  const quotaFetch = async () => ({ ok: false, status: 429, headers: new Map(), text: async () => '{"errors":[{"error":"PUBLIC_API_BILLING_LIMIT_EXCEEDED"}]}' });
  await assert.rejects(runShowcaseSync({ apply: true, env, db: quotaDb, fetchImpl: quotaFetch, publicDir, sleep: async () => {} }), (e) => errorCode(e) === "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED");
  assert.equal(quotaDb.store.get("emotive_showcase_public/current").contentHash, snapshotBefore.contentHash);
  const qStatus = quotaDb.store.get("emotive_showcase_public/status");
  assert.equal(qStatus.ok, false);
  assert.equal(qStatus.errorCode, "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED");
  assert.equal(qStatus.quotaEvents, 3);
  assert.equal(qStatus.consecutiveFailures, 1);
  assert.ok(!quotaDb.store.has("emotive_showcase_public/lock"));
  // while Airtable is unavailable the showcase keeps serving the last snapshot
  const served = await resolveShowcase({
    read: async () => quotaDb.store.get("emotive_showcase_public/current"),
    readLastGood: async () => quotaDb.store.get("emotive_showcase_public/last_good"),
    fetchLegacy: async () => { throw new Error("Airtable must not be called"); }, now: Date.now(),
  });
  assert.equal(served.projects.length, 2);
  assert.equal(served.source.provider, "firebase");
  console.log("PASS failure isolation: quota error recorded, snapshot intact, showcase still served without Airtable");

  // legacy text-only bootstrap
  const legacyDb = makeDb({ "emotive_showcase_projects/terrarame": { "Nome Progetto": "TERRARAME", "Titolo Format": "Essenza", Descrizione: "Legacy text", Stato: "Disponibile", Tipologia: ["Ristorante"], "Link Social Media": null } });
  const legacy = await runShowcaseSync({ apply: true, source: "legacy", db: legacyDb, env: {}, publicDir, sleep: async () => {} });
  assert.equal(legacy.mediaStatus, "text_only_bootstrap");
  assert.equal(legacy.projects, 1);
  const legacySnap = legacyDb.store.get("emotive_showcase_public/current");
  assert.equal(mapPublishedSnapshot(legacySnap, Date.now())[0].name, "TERRARAME");
  assert.equal(legacySnap.records[0].fields.Immagini.length, 0);
  const legacyHealth = evaluateShowcaseHealth(await readShowcaseStatus(legacyDb), Date.now());
  assert.equal(legacyHealth.severity, "critical");
  assert.ok(legacyHealth.issues.includes("showcase_media_incomplete"));
  console.log("PASS legacy bootstrap: 9-record style text-only snapshot valid for schema v2");
} finally {
  await rm(publicDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// 4. Content hash + health evaluation
// ---------------------------------------------------------------------------
{
  const p = [{ recordId: "recA", fields: { b: 2, a: 1 }, images: [{ id: "attA", type: "image/jpeg", size: 10, sha256: "x" }], videos: [] }];
  const pReordered = [{ recordId: "recA", fields: { a: 1, b: 2 }, images: [{ id: "attA", type: "image/jpeg", size: 10, sha256: "x" }], videos: [] }];
  assert.equal(contentHashFor(p), contentHashFor(pReordered));
  assert.notEqual(contentHashFor(p), contentHashFor([{ ...p[0], images: [{ ...p[0].images[0], sha256: "y" }] }]));
  const now = Date.now();
  assert.equal(evaluateShowcaseHealth({ status: { ok: true, consecutiveFailures: 0 }, current: { syncedAtMs: now - 3600_000 } }, now).severity, "ok");
  assert.ok(evaluateShowcaseHealth({ status: { ok: false, errorCode: "SHOWCASE_AIRTABLE_QUOTA_EXCEEDED", quotaEvents: 1 }, current: { syncedAtMs: now - 3600_000 } }, now).issues.includes("airtable_quota_exceeded"));
  assert.ok(evaluateShowcaseHealth({ status: { ok: true }, current: { syncedAtMs: now - 30 * 3600_000 } }, now).issues.includes("snapshot_older_than_24h"));
  assert.ok(evaluateShowcaseHealth({ status: null, current: null, lastGood: null }, now).issues.includes("no_snapshot"));
  assert.ok(evaluateShowcaseHealth({ status: { ok: true }, current: { syncedAtMs: now, projects: 9, missingCovers: 9, mediaStatus: "complete" } }, now).issues.includes("showcase_media_incomplete"));
  assert.ok(evaluateShowcaseHealth({ status: { ok: true }, current: null, lastGood: { syncedAtMs: now - 1000 } }, now).issues.includes("serving_last_good_only"));
  console.log("PASS hash + health monitor: deterministic hash, quota/stale/failure flags");
}
