// A disposable public browser application. No special adapter, host API,
// designer annotations, component registrations or build commands.
import assert from "node:assert/strict";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";

export async function makeBrowserExample(data){
 const dir=join(data,"tickets");
 await mkdir(dir);
 const write=(path,text)=>writeFile(join(dir,path),text);
 await write("index.html",`<!doctype html>
<!-- <script type="module">import "skipped";</script> -->
<html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<style>@import "./base.css"; main { background-image:url(./paper.svg); }</style>
<title>Review board</title></head>
<body><main>
<img width="28" height="28" srcset="badge.svg 1x, large.svg 2x" alt="">
<h1>Review board</h1>
<p id="summary">Loading</p>
<button id="create">Add</button><button id="finish">Finish last</button>
<button id="remove">Remove last</button>
<a href="help.html?topic=review">Help</a>
<a id="complete" href="#">Completed</a>
<p id="route"></p>
<output id="products"></output>
<output id="person"></output>
<output id="queue"></output>
</main>
<script type="application/json" id="sample">{"version":"import.meta.env.BASE_URL"}</script>
<script type="module">
import {version} from "react";
document.body.dataset.version=version;
const response=await fetch(import.meta.env.BASE_URL+"info.svg");
document.body.dataset.inline=await response.text();
</script>
<script type="module">
import "./start.ts";
import intro from "./intro.md?raw";
document.body.dataset.intro=intro;
import {describe} from "./ui.js";
const loadLabels=globalThis.fetch;
const {label}=await (await loadLabels("./labels.json")).json();
const get=window.fetch.bind(window);
const {fetch:send}=globalThis;
// A local helper sharing a browser API name must never create a fixture.
function caption(){
 function fetch(key){return key.split("/").pop();}
 return fetch("/api/caption");
}
document.body.dataset.caption=caption();
const summary=document.querySelector("#summary");
function reviewHash(page){
 return page==="done"?"#/completed":"#/review/"+page;
}
document.querySelector("#complete").onclick=event=>{
 event.preventDefault();
 location.hash=reviewHash("done");
};
function route(){
 document.querySelector("#route").textContent=location.hash.slice(2)==="completed"?"Completed reviews":"All reviews";
}
route();addEventListener("hashchange",route);
async function render(){
 const response=await fetch("/api/tasks?sort=id");
 if(!response.ok){summary.textContent="Offline "+response.status;return;}
 const tasks=await response.json();
 summary.textContent=describe(label,tasks);
 const last=tasks.at(-1);
 document.querySelector("#create").onclick=()=>save("/api/tasks","POST",{title:"Review schedule"});
 document.querySelector("#finish").onclick=()=>save("/api/tasks/"+last.id,"PATCH",{completed:true});
 document.querySelector("#remove").onclick=()=>save("/api/tasks/"+last.id,"DELETE");
 for (const id of ["finish","remove"])document.getElementById(id).disabled=!last;
}
async function save(path,method,payload){
 const result=await fetch(path,{method,body:JSON.stringify(payload)});
 if(!result.ok)throw Error("Demo operation failed");
 await render();
}
await render();
async function products(page){
 const response=await get(\`/api/products?sort=price&limit=1&page=\${page}\`);
 if(!response.ok)return;
 const pageData=await response.json();
 const items=pageData.items, total=pageData.total;
 document.querySelector("#products").textContent=items?.length?items[0].name+" / "+total:"No products";
}
async function person(id){
 const response=await globalThis.fetch("/api/users/"+id);
 if(response.ok)document.querySelector("#person").textContent=(await response.json()).email;
}
await products(1);await person(2);
await send("/api/queue?limit=1").then(response=>response.json()).then(({records,total})=>{
 document.querySelector("#queue").textContent=records?.length?records[0].title+" / "+total:"No requests";
});
</script></body></html>`);
 await write("tsconfig.json",JSON.stringify({compilerOptions:{paths:{"@/*":["./*"]}}}));
 await write("start.ts",`import "@fontsource/space-grotesk/400.css";
import badge from "@/badge.svg?raw";
import address from "./labels.json?url";
import labels from "./labels.json";
import sheet from "./preview.css?inline";
import original from "./base.css?raw";
const icon: string = badge;
const copy = await (await fetch(address)).json();
const source = await import("./labels.json?raw");
const asset = new URL("./badge.svg",import.meta.url);
const base = import.meta.env.BASE_URL;
const version = "19";
const suffix = version ? "?v="+version : "";
const catalog = await (await fetch(import.meta.env.BASE_URL+"api/products/catalog.json"+suffix)).json();
const symbol = await (await fetch(\`\${base}info.svg\`)).text();
const people = await fetch(\`\${base}api/people?limit=1&page=\${1}\`);
const email=people.ok?(await people.json())[0]?.email??null:null;
document.body.dataset.public=JSON.stringify({name:catalog.name,symbol,status:people.status,email});
document.querySelector<HTMLElement>("#summary")!.title=catalog.name+(email?" / "+email:"");
document.body.dataset.assets=JSON.stringify({
  icon: icon === await (await fetch(asset)).text(), address, sheet, original,
  label: labels.label, copy: copy.label, source: source.default
});`);
 await mkdir(join(dir,"public","api","products"),{recursive:true});
 await write("public/api/products/catalog.json",JSON.stringify({name:"Workshop",scale:1}));
 await write("public/info.svg",'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="4" fill="teal"/></svg>');
 await write("preview.css","body{--preview-only: 1}");
 await write("intro.md",'# Review\r\n\r\n`State` • "Ready".\r\n');
 await write("base.css",`@import "@fontsource/ibm-plex-sans/400.css"; main{font:18px 'Space Grotesk';max-width:560px;margin:auto} h1{font:400 30px 'IBM Plex Sans'}`);
 await write("labels.json",JSON.stringify({label:"Reviews"}));
 await write("ui.js",'export function describe(label,tasks){ const last=tasks.at(-1); return label+" "+tasks.length+(last?" "+last.title+(last.completed?" done":""):""); }');
 await write("help.html",'<h1 id="topic">Review help</h1><a href="index.html">Return to board</a><script>document.getElementById("topic").textContent+=" "+new URLSearchParams(location.search).get("topic");</script>');
 for(const [name,size] of [["badge",28],["large",56],["paper",2]]){
  await write(name+".svg",'<svg xmlns="http://www.w3.org/2000/svg" width="'+size+'" height="'+size+'"><circle cx="12" cy="12" r="11" fill="teal"/></svg>');
 }
 // Publish an exported module without creating an alternate implementation.
 await write("Tally.tsx",`import {useState} from "react";
import labels from "@/labels.json?raw";
const units=await (await fetch(import.meta.env.BASE_URL+"api/products/catalog.json")).json();
export function Tally({label=JSON.parse(labels).label}:{label?: string}){
 const [count,setCount]=useState(0);
 return <button onClick={()=>setCount(count+units.scale)}><img src={import.meta.env.BASE_URL+"info.svg"} alt=""/>{label} {count}</button>;
}`);
 return dir;
}

async function verifyPublishedComponent(client,acquire,preview){
 const path="Tally.tsx",library=randomUUID(),consumer=randomUUID();
 const result=await acquire("publish",{id:library,entry:path,component:"Tally",requestId:randomUUID()});
 assert.equal(result.source.component,true);
 const read=(id,revision,path)=>client.call("read_prototype_source",{id,revision,path});
 const tree=await read(library,"1");
 const source=await read(library,"1",path);
 const anchor=source.text.match(/<button data-architect-id="([^"]+)"/)[1];
 const click=async (id,revision,expected)=>{
  const capture=await preview(revision,{id,steps:[{action:"click",anchor}],element:{anchor}});
  assert.equal(capture.interactions[0].outcome,"pass");
  assert.equal(capture.element.text,expected);
  assert.equal(capture.conditions.readiness.images,1);
 };
 await click(library,"1","Reviews 1");
 const edit=(id,revision,args)=>client.call("edit_prototype_source",{id,revision,requestId:randomUUID(),...args});
 await edit(consumer,null,{name:"Review toolbar",key:"prototype.test."+consumer,
  manifest:{kind:"web-module",entry:"main.tsx"},
  operations:[
   {op:"import",fromId:library,fromRevision:"1",into:"widgets"},
   {op:"put",path:"public/api/products/catalog.json",text:JSON.stringify({scale:99})},
   {op:"put",path:"main.tsx",text:'import {createRoot} from "react-dom/client";import {Tally} from "./widgets/Tally";createRoot(document.getElementById("root")!).render(<Tally label="Queue"/>);'}
  ]});
 const copied=(await read(consumer,"1")).manifest;
 assert.equal(copied.libraryPins[0].rootHash,tree.rootHash);
 assert.equal(copied.libraryPins[0].acquisition,"repository-v1");
 assert.equal(copied.libraryPins[0].module,path);
 assert.equal(copied.libraryPins[0].aliases[path]["@/labels.json"],"labels.json");
 assert.deepEqual(copied.dependencies,tree.manifest.dependencies);
 assert.equal(copied.provenance,undefined);
 await edit(library,"1",{operations:[{op:"put",path,expectedHash:source.hash,text:source.text.replace("count+units.scale","count+4*units.scale")}]});
 await click(library,"2","Reviews 4");
 await edit(library,"2",{operations:[{op:"put",path:"labels.json",text:JSON.stringify({label:"Tickets"})}]});
 await click(library,"3","Tickets 4");
 await click(library,"1","Reviews 1");
 await click(consumer,"1","Queue 1");
 const ref=await client.call("resolve_prototype_element",{reference:"architect:element/"+consumer+"/"+anchor+"?r=1"});
 assert.equal(ref.path,"widgets/Tally.tsx");
 console.log("PASS published React module, independent interactive preview, pinned consumer and retained picker");
}

export async function verifyBrowserExample({root,rescan,client,id,preview,select,screen,observe,snapshot,report}){
 assert.equal(report.adapter,"browser");
 assert.equal(report.missing,0);
 assert.equal(report.files,13);
 const source=await client.call("read_prototype_source",{id,revision:"1",path:report.report,budgetBytes:24000});
 const inventory=JSON.parse(source.text);
 const files=inventory.files;
 assert.match(inventory.dependencies.react,/^19\./);
 assert.deepEqual(files["index.html"].inlineImports,["react"]);
 assert.equal(await observe("document.body.dataset.version"),inventory.dependencies.react);
 assert.equal(await observe("document.querySelector('#sample').textContent"),'{"version":"import.meta.env.BASE_URL"}');
 const page=files["index.html"];
 assert.deepEqual(files["start.ts"].resources,["/api/products/catalog.json","/info.svg"]);
 assert.deepEqual(files["start.ts"].endpoints,["/api/people"]);
 assert.ok(files["public/api/products/catalog.json"]&&files["public/info.svg"]);
 const symbol=await readFile(join(root,"public","info.svg"),"utf8");
 const checkInline=async()=>{
  assert.equal(await observe("document.body.dataset.inline"),symbol);
  assert.equal(await observe("document.body.dataset.version"),inventory.dependencies.react);
 };
 await checkInline();
 const publicData=async(status,email)=>{
  assert.deepEqual(await observe("JSON.parse(document.body.dataset.public)"),{name:"Workshop",symbol,status,email});
  assert.equal(await observe("document.querySelector('#summary').title"),"Workshop"+(email?" / "+email:""));
 };
 await publicData(200,"alex.morgan@example.test");
 console.log("PASS Vite base, local JSON within a simulated collection, SVG and API query");
 assert.deepEqual(page.endpoints,["/api/products","/api/queue","/api/tasks","/api/users"]);
 assert.deepEqual(page.envelopes,[["/api/products","items"],["/api/queue","records"]]);
 assert.ok(page.resources.includes("./labels.json"));
 assert.equal(await observe("document.body.dataset.caption"),"caption");
 console.log("PASS direct, bound and destructured fetch aliases, retained response fields and local shadowing");
 await screen("Reviews 2 Review the prototype");
 const intro=await readFile(join(root,"intro.md"),"utf8");
 assert.equal(await observe("document.body.dataset.intro"),intro);
 assert.equal(await observe("fetch('./intro.md?raw').then(r=>r.text())"),intro);
 const assets=await observe("JSON.parse(document.body.dataset.assets)");
 assert.match(assets.address,/\/\.architect\/r\/1\/labels\.json$/);
 assert.equal(assets.icon,true);
 assert.equal(assets.original,await readFile(join(root,"base.css"),"utf8"));
 assert.equal(assets.sheet,await readFile(join(root,"preview.css"),"utf8"));
 assert.equal(await observe("getComputedStyle(document.body).getPropertyValue('--preview-only')"),"");
 assert.equal(assets.label,"Reviews");assert.equal(assets.copy,assets.label);
 assert.equal(assets.source,await readFile(join(root,"labels.json"),"utf8"));
 console.log("PASS raw SVG, CSS, lazy JSON text, inline CSS without injection, JSON data and revision-local URL");
 assert.equal(await observe("getComputedStyle(document.querySelector('h1')).fontSize"),"30px");
 for(const family of ["Space Grotesk","IBM Plex Sans"]){
  const faces=await observe("document.fonts.load("+JSON.stringify('400 18px "' + family + '"')+").then(f=>f.length)");
  assert.ok(faces>0,"Expected a loaded "+family+" face");
 }
 assert.equal(await observe("document.querySelector('img').naturalWidth>0"),true);
 await screen("sam.lee@example.test");
 assert.equal(await observe("document.querySelector('#queue').textContent"),"Plan the release / 2");
 assert.equal(await observe("document.querySelector('#products').textContent"),"Linen folder / 2");
 const readApi=async path=>observe("fetch("+JSON.stringify(path)+").then(async r=>({code:r.status,total:r.headers.get('x-total-count'),value:await r.json()}))");
 const second=await readApi("/api/products?sort=price&limit=1&page=2");
 assert.equal(second.value.items[0].name,"Graphite notebook");assert.equal(second.value.total,2);
 const query=await readApi("/api/products?q=NOTE&offset=0&limit=10");
 assert.equal(query.total,"1");assert.equal(query.value.items.length,1);
 assert.equal((await readApi("/api/users?role=viewer")).value[0].email,"sam.lee@example.test");
 assert.equal((await readApi("/api/tasks?completed=false")).value[0].id,2);
 assert.equal((await readApi("/api/users/300")).code,404);
 assert.equal((await readApi("/api/products?limit=invalid")).value.items.length,2);
 console.log("PASS dynamic queries, response and JSON variables, Promise chains, collection envelope, order, pagination, filters, item details and missing record");
 const target=async key=>({anchor:await observe("document.getElementById('"+key+"').dataset.architectId")});
 const status=await preview("1",{operation:"status"});
 const presets=status.scenarios.items;
 assert.equal(presets.length,5);
 for(const [label,key,expected] of [["help.html?topic=review","topic","Review help review"],["#/completed","route","Completed reviews"]]){
  const preset=presets.find(s=>s.label===label);
  assert.ok(preset,"Missing discovered scenario "+label);
  await select(preset.id);await screen(expected);
  const element=await target(key);
  for(const start of [{scenario:preset.id},{parameters:preset.parameters}]){
   const shot=await preview("1",{...start,element});
   assert.equal(shot.conditions.readiness.status,"settled",shot.conditions.readiness.reason);
   assert.equal(shot.element.text,expected);
  }
  console.log("PASS discovered launch, capture and replay",label);
 }
 for(const parameters of [{acquiredPage:"../other.html"},{acquiredPage:"ui.js"},{acquiredQuery:"architect.scenario=empty"},{acquiredHash:"#//invalid"}]){
  const result=await client.raw("ui_source_preview",{id,revision:"1",operation:"capture",parameters});
  assert.equal(result.isError,true,JSON.stringify(parameters));
 }
 await select("populated");await screen("All reviews");
 const summary=await target("summary");
 const reference="architect:element/"+id+"/"+summary.anchor+"?r=1";
 const resolved=await client.call("resolve_prototype_element",{reference});
 assert.equal(resolved.path,"index.html");
 const steps=[];
 for(const [key,text] of [["create","Reviews 3 Review schedule"],["finish","Reviews 3 Review schedule done"],["remove","Reviews 2 Review the prototype"]]){
  steps.push({action:"click",...await target(key)},{action:"assertText",...summary,text});
 }
 const demo=await preview("1",{viewport:"390x844",element:summary,steps});
 assert.ok(demo.interactions.every(v=>v.outcome==="pass"),JSON.stringify(demo.interactions));
 assert.equal(demo.element.text,"Reviews 2 Review the prototype");
 for(const [scenario,text] of [["empty","Reviews 0"],["unavailable","Offline 503"],["populated","Reviews 2 Review the prototype"]]){
  await select(scenario);await screen(text);
  if(scenario==="empty"){
   await screen("No requests");
   assert.deepEqual((await readApi("/api/products")).value.items,[]);
   assert.deepEqual((await readApi("/api/queue")).value.records,[]);
  }
  if(scenario==="unavailable")assert.equal((await readApi("/api/users/1")).code,503);
  await publicData(scenario==="unavailable"?503:200,scenario==="populated"?"alex.morgan@example.test":null);
 }
 await snapshot("board");
 const read=async revision=>client.call("read_prototype_source",{id,revision,path:"index.html"});
 const before=await read("1");
 const edit=await client.call("edit_prototype_source",{id,revision:"1",requestId:randomUUID(),
  operations:[
   {op:"put",path:"index.html",expectedHash:before.hash,text:before.text.replace(">Finish last<",">Finish review<").replace('import {describe}', 'import {title} from "./board-title.js";\ndocument.querySelector("h1").textContent=title;\nimport {describe}')},
   {op:"put",path:"board-title.js",text:'export const title="Team queue";\n'}
  ]});
 await screen("Team queue");
 await checkInline();
 const editedHtml=(await read(edit.revision)).text;
 assert.ok(editedHtml.includes(summary.anchor));
 assert.match(editedHtml,/import \{version\} from "react"/);
 assert.match(editedHtml,/fetch\(import\.meta\.env\.BASE_URL/);
 console.log("PASS multiple inline modules, built-in React, inert script example, shifted offsets and unchanged source expressions");
 await observe("document.querySelector('a').click()");await screen("Review help");
 await observe("document.querySelector('a').click()");await screen("Team queue");
 // This test owns the generated directory. Exercise an upstream change to
 // a different line in the same file while the edited viewer is still open.
 const path=join(root,"index.html");
 const upstream=(await readFile(path,"utf8")).replace(">Add</button>",">Add task</button>");
 await writeFile(path,upstream);
 const generation=await rescan();
 const acquire=(operation,params)=>client.call("acquire_prototype",{id,generation,operation,...params});
 const plan=await acquire("plan",{revision:edit.revision,budgetBytes:16000});
 assert.equal(plan.conflictCount,0);
 const pageChange=plan.items.find(v=>v.path==="index.html");
 assert.equal(pageChange.mergeMethod,"html-tags");
 const candidateId=randomUUID();
 const candidate=await acquire("preview",{candidateId,revision:edit.revision,requestId:randomUUID(),planHash:plan.planHash});
 const original=await preview(edit.revision,{element:summary});
 const combined=await preview(candidate.revision,{id:candidateId,element:summary});
 const comparison=await client.call("ui_compare",{baselineId:original.id,id:combined.id});
 assert.equal(comparison.status,"compared",JSON.stringify(comparison));assert.ok(comparison.changedPixels>0);
 const trial=await client.call("read_prototype_source",{id:candidateId,revision:candidate.revision,path:"index.html"});
 assert.equal(trial.hash,pageChange.mergedHash);
 assert.match(trial.text,/Finish review/);
 assert.match(trial.text,/Add task/);assert.doesNotMatch((await read(edit.revision)).text,/Add task/);
 const refreshed=await acquire("refresh",{revision:edit.revision,requestId:randomUUID(),planHash:plan.planHash});
 assert.equal(refreshed.acquisition.parsed,1);
 const latest=await preview(refreshed.revision,{operation:"status"});
 assert.deepEqual(latest.scenarios.items,presets);
 await screen("Team queue");await screen("Add task");await screen("Finish review");
 await checkInline();
 assert.equal((await target("summary")).anchor,summary.anchor);
 const accepted=await preview(refreshed.revision,{element:summary});
 assert.equal(accepted.sha256,combined.sha256);
 const diff=await acquire("diff",{revision:refreshed.revision,approvedPaths:["index.html","board-title.js"],handoff:true,captureIds:[accepted.id],budgetBytes:16000});
 assert.equal(diff.handoff.captures[0].sha256,accepted.sha256);
 assert.equal(diff.handoff.unresolved.conflictCount,0);
 assert.equal(diff.handoff.files.length,2);
 const stale=await client.raw("acquire_prototype",{id,generation,operation:"diff",revision:refreshed.revision,approvedPaths:["index.html"],handoff:true,captureIds:[original.id]});
 assert.equal(stale.isError,true);
 assert.equal(diff.handoff.captures[0].element.path,"index.html");
 assert.equal(diff.handoff.rootHash,accepted.conditions.rootHash);
 assert.match(diff.diff,/new file mode 100644/);
 assert.match(diff.diff,/Finish review/);
 assert.match(diff.diff,/Team queue/);assert.doesNotMatch(diff.diff,/data-architect-id/);
 execFileSync("git",["apply","--check","-"],{input:diff.diff,cwd:root,windowsHide:true});
 assert.equal(await readFile(path,"utf8"),upstream);
 console.log("PASS inline modules, CSS, SVG, JSON, scenarios, CRUD replay, navigation, live refresh, stable F1 and diff");
 await verifyPublishedComponent(client,acquire,preview);
}
