import assert from "node:assert/strict";
import { fetchAvailableFormats } from "../api/projects/showcase.mjs";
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
console.log("PASS showcase: scope, pagination, approved status, image/video, token fallback, empty and errors");
