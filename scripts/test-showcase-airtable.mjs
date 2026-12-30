import assert from "node:assert/strict";
import { fetchAvailableFormats, mapPublishedSnapshot, resolveShowcase } from "../api/projects/showcase.mjs";
const token = "fixture-only";
const f = (name, state, images = [], video = []) => ({id:"rec"+name,fields:{"Nome Progetto":name,Stato:state,Immagini:images,Video:video}});
const media = {url:"https://example.com/image.jpg",filename:"image.jpg",type:"image/jpeg"};
const video = {url:"https://example.com/video.mp4",filename:"video.mp4",type:"video/mp4"};
const calls = [];
const fetcher = async (url, opts) => {
  const u = new URL(url); calls.push(u);
  assert.equal(u.pathname,"/v0/appdcjcuFRV9Bx41N/tblHKASIDUkJ69y9a");
  assert.equal(u.searchParams.get("filterByFormula"),"{Stato}='Disponibile'");
  assert.equal(opts.headers.Authorization,"Bearer "+token);
  assert.ok(!u.searchParams.getAll("fields[]").includes("Assignee"));
  return {ok:true,status:200,json:async()=>u.searchParams.has("offset")
    ? {records:[f("AURUM GRAY","Disponibile",[media])]}
    : {records:[f("TERRARAME","Disponibile",[media],[video]),f("Hidden","Non Disponibile",[media]),f("Unapproved",null,[media])],offset:"next"}};
};
const result = await fetchAvailableFormats({fetcher,env:{AIRTABLE_SHOWCASE_TOKEN:token}});
assert.equal(calls.length,2);
assert.equal(result.length,2);
assert.equal(result[0].name,"TERRARAME");
assert.equal(result[0].imageUrl,media.url);
assert.equal(result[0].images.length,1);
assert.equal(result[0].videoUrl,video.url);
assert.ok(result.every(p=>p.status==="Disponibile"));
await assert.rejects(fetchAvailableFormats({fetcher,env:{}}),/SHOWCASE_TOKEN_MISSING/);
await assert.rejects(fetchAvailableFormats({fetcher:async()=>({ok:false,status:403}),env:{AIRTABLE_SHOWCASE_TOKEN:token}}),/SHOWCASE_AIRTABLE_ACCESS_DENIED/);
await assert.rejects(fetchAvailableFormats({fetcher:async()=>({ok:false,status:500}),env:{AIRTABLE_SHOWCASE_TOKEN:token}}),/SHOWCASE_AIRTABLE_HTTP_500/);
assert.deepEqual(await fetchAvailableFormats({fetcher:async()=>({ok:true,status:200,json:async()=>({records:[]})}),env:{AIRTABLE_SHOWCASE_TOKEN:token}}),[]);
let n=0;
assert.deepEqual(await fetchAvailableFormats({fetcher:async()=>++n===1?{ok:false,status:403}:{ok:true,status:200,json:async()=>({records:[]})},env:{AIRTABLE_API_KEY:"denied-fixture",AIRTABLE_TOKEN:token}}),[]);
assert.equal(n,2);
// Airtable monthly plan limit must surface as an explicit quota error (not a generic 429).
await assert.rejects(fetchAvailableFormats({fetcher:async()=>({ok:false,status:429,text:async()=>'{"error":"PUBLIC_API_BILLING_LIMIT_EXCEEDED"}'}),env:{AIRTABLE_SHOWCASE_TOKEN:token}}),/SHOWCASE_AIRTABLE_QUOTA_EXCEEDED/);
console.log("PASS showcase: scope, pagination, approved status, image/video, token fallback, empty, errors, quota");

const now = Date.now();
const publicMedia = { url: "https://firebasestorage.googleapis.com/v0/b/emotive-main.firebasestorage.app/o/emotive-showcase%2Fcover.jpg?alt=media", type: "image/jpeg" };
const localMedia = { url: "/showcase-media/ambra/attA-0123456789abcdef.jpg", type: "image/jpeg", filename: "cover.jpg", size: 100 };
const publishedRecord = { id: "recA", fields: { "Nome Progetto": "AMBRA fixture", Stato: "Disponibile", Immagini: [publicMedia], Video: [] } };
const snapshot = { schemaVersion: 1, syncedAtMs: now, records: [publishedRecord] };
assert.equal(mapPublishedSnapshot(snapshot, now).length, 1);
assert.deepEqual(mapPublishedSnapshot({ ...snapshot, records: [] }, now), []);
assert.throws(() => mapPublishedSnapshot({ ...snapshot, syncedAtMs: now - 37*60*60*1000 }, now), /NOT_READY/);
assert.throws(() => mapPublishedSnapshot({ ...snapshot, records: [{...publishedRecord, fields:{...publishedRecord.fields, Stato:"Non Disponibile"}}] }, now), /INVALID_RECORD/);
assert.throws(() => mapPublishedSnapshot({ ...snapshot, records: [{...publishedRecord, fields:{...publishedRecord.fields, Immagini:[media]}}] }, now), /INVALID_MEDIA/);
assert.throws(() => mapPublishedSnapshot({ ...snapshot, records: [publishedRecord, publishedRecord] }, now), /INVALID_RECORD/);

// Schema v2: text-only bootstrap + same-origin content-addressed media, slug ids allowed.
const v2 = { schemaVersion: 2, syncedAtMs: now, contentHash: "abc123", mediaStatus: "text_only_bootstrap", records: [
  { id: "terrarame", fields: { "Nome Progetto": "TERRARAME", Stato: "Disponibile", Immagini: [], Video: [] } },
  { id: "recB", fields: { "Nome Progetto": "AURUM GRAY", Stato: "Disponibile", Immagini: [localMedia], Video: [] } },
] };
const v2Projects = mapPublishedSnapshot(v2, now);
assert.equal(v2Projects.length, 2);
assert.equal(v2Projects.find(p => p.id === "recB").imageUrl, localMedia.url);
assert.equal(v2Projects.find(p => p.id === "terrarame").imageUrl, null);
// Full content survives both legacy mapping and snapshot mapping (no 2,000-char cap).
const originalLong = "**𝐏𝐫𝐢𝐦𝐨** paragrafo<br /><b>Secondo</b>\n\n" + "testo ".repeat(500) + "FINE";
const fullDescription = mapPublishedSnapshot({ ...snapshot, records: [{ ...publishedRecord, fields: {
  ...publishedRecord.fields, "Descrizione ": originalLong
} }] }, now)[0].description;
assert.ok(fullDescription.startsWith("Primo paragrafo\nSecondo\n\n"));
assert.ok(fullDescription.length > 2000);
assert.ok(fullDescription.endsWith("FINE"));
assert.throws(() => mapPublishedSnapshot({ ...v2, records: [{ id: "x", fields: { "Nome Progetto": "Evil", Stato: "Disponibile", Immagini: [{ url: "/showcase-media/../secret.jpg" }], Video: [] } }] }, now), /INVALID_MEDIA/);
assert.throws(() => mapPublishedSnapshot({ ...v2, records: [{ id: "x", fields: { "Nome Progetto": "Evil", Stato: "Disponibile", Immagini: [{ url: "https://evil.example/a.jpg" }], Video: [] } }] }, now), /INVALID_MEDIA/);
// Expired v2 is rejected as fresh snapshot but accepted as last-known-good fallback.
const expiredV2 = { ...v2, syncedAtMs: now - 48*60*60*1000 };
assert.throws(() => mapPublishedSnapshot(expiredV2, now), /NOT_READY/);
assert.equal(mapPublishedSnapshot(expiredV2, now, { allowStale: true }).length, 2);

let legacyCalls = 0;
const legacyResult = [{ id: "recLegacy", name: "Legacy", images: [], videoUrl: null, status: "Disponibile", typology: [], socialUrl: null, subtitle: "", category: "", description: "", imageUrl: null }];
let fromFirebase = await resolveShowcase({ read:async()=>snapshot, readLastGood:async()=>null, fetchLegacy:async()=>{legacyCalls++; throw Error("not allowed")}, now });
assert.equal(fromFirebase.source.provider, "firebase");
assert.equal(fromFirebase.source.mode, "snapshot");
assert.equal(fromFirebase.source.stale, undefined);
assert.equal(legacyCalls, 0);
await assert.rejects(resolveShowcase({read:async()=>null, readLastGood:async()=>null, fetchLegacy:async()=>{legacyCalls++;return legacyResult},now,allowLegacy:false}),/NOT_READY/);
assert.equal(legacyCalls,0);
// Fresh snapshot missing/expired -> last known good snapshot, still zero Airtable calls.
const fromLastGood = await resolveShowcase({ read:async()=>{throw Error("missing")}, readLastGood:async()=>expiredV2, fetchLegacy:async()=>{legacyCalls++;throw Error("not allowed")}, now });
assert.equal(fromLastGood.projects.length, 2);
assert.equal(fromLastGood.source.mode, "last-good-snapshot");
assert.equal(fromLastGood.source.stale, true);
assert.equal(legacyCalls, 0);
let fallback = await resolveShowcase({ read:async()=>null, readLastGood:async()=>null, fetchLegacy:async()=>{legacyCalls++;return legacyResult}, now, allowLegacy:true });
assert.equal(fallback.source.provider, "airtable");
assert.equal(legacyCalls, 1);
await assert.rejects(resolveShowcase({read:async()=>null, readLastGood:async()=>null, fetchLegacy:async()=>{throw Error("SHOWCASE_AIRTABLE_HTTP_429")},now,allowLegacy:true}),/429/);
await assert.rejects(resolveShowcase({read:async()=>null, readLastGood:async()=>null, fetchLegacy:async()=>{legacyCalls++;return legacyResult},now:now+1,allowLegacy:true}),/429/);
assert.equal(legacyCalls, 1);
console.log("PASS snapshot: valid and empty, expiry, unapproved, duplicate and foreign media rejection, v2 local media/text-only, last-good fallback, Firebase-first with no Airtable, migration fallback, 429 cooldown");
