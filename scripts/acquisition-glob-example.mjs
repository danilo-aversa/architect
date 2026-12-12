// Disposable Vite application. The original source has no Lab-specific markup.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";

export async function makeBrowserExample(data){
 const dir=join(data,"studio");
 const write=(path,text)=>writeFile(join(dir,path),text);
 await mkdir(join(dir,"src/pages/work"),{recursive:true});
 await mkdir(join(dir,"content"));
 await write("index.html",`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Studio index</title></head>
<body><div id="app"></div><script type="module" src="./src/main.tsx"></script></body></html>`);
 await write("src/main.tsx",`import {createRoot} from "react-dom/client";
import "./base.css";
const pages=import.meta.glob(["./pages/**/*.{tsx,jsx}","!./pages/**/*.test.tsx"],{import:"default"});
const captions=import.meta.glob("/content/*.md",{eager:true,query:"?raw",import:"default"});
const studio=createRoot(document.getElementById("app"));
const routes=Object.entries(pages).map(([path,load])=>({name:path.split("/").pop().split(".")[0],load}));
let generation=0;
async function open(){
 const token=++generation;
 const current=routes.find(item=>item.name.toLowerCase()===location.hash.slice(2))||routes.find(item=>item.name==="Today");
 const Page=await current.load();
 if(token!==generation)return;
 studio.render(<main><header><strong>Studio index</strong><nav>
 {routes.map(({name})=><a key={name} href={"#/"+name.toLowerCase()} aria-current={current.name===name?"page":undefined}>{name}</a>)}
 </nav></header><Page caption={captions["/content/"+current.name+".md"]}/></main>);
}
addEventListener("hashchange",open);
await open();`);
 await write("src/pages/work/Today.jsx",`import {Card} from "../../Card";
export default function Today({caption}){
 return <section><h1>On the desk</h1><p>{caption}</p><Card title="Orchard notes"/></section>;
}`);
 await write("src/pages/Archive.tsx",`import {Card} from "../Card";
export default function Archive({caption}:{caption:string}){
 return <section><h1>Finished studies</h1><p>{caption}</p><Card title="Winter light"/></section>;
}`);
 await write("src/Card.tsx",`import {useState} from "react";
export function Card({title}:{title:string}){
 const [saved,save]=useState(false);
 return <article><span>{title}</span><button aria-pressed={saved} onClick={()=>save(!saved)}>{saved?"Saved":"Save study"}</button></article>;
}`);
 await write("content/Today.md","1 study in progress");
 await write("content/Archive.md","1 study on file");
 await write("src/Captions.tsx",`const captions=import.meta.glob("../content/*.md",{eager:true,query:"?raw",import:"default"});
export function Captions(){return <p>{Object.values(captions).join(" / ")}</p>}`);
 await write("src/pages/Unused.test.tsx",'throw Error("Excluded test file");');
 await write("src/pages/debug.ts",'throw Error("Unrelated extension");');
 await write("src/base.css",`*{box-sizing:border-box}body{margin:0;background:#f9f8f3;color:#193c31;font:16px/1.5 system-ui,sans-serif}
main{width:min(90%,880px);margin:auto}header,nav,article{display:flex;align-items:center;gap:20px;flex-wrap:wrap}
header,article{justify-content:space-between}header{padding:26px 0;border-bottom:1px solid #bac9c0}
a{color:inherit;text-decoration:none;padding:6px 0}a[aria-current]{box-shadow:inset 0 -2px #21815d}
section{padding:clamp(32px,8vw,82px) 0}h1{font:normal clamp(38px,6vw,72px)/1.1 Georgia,serif;margin:0}
p{color:#4a665a;margin:12px 0 42px}article{background:#e2edde;border-radius:12px;padding:24px;font-weight:600}
button{color:white;border:0;background:#1a493b;padding:10px 18px;font:inherit;border-radius:6px;cursor:pointer}
@media(max-width:520px){header{align-items:flex-start;flex-direction:column}article{padding:16px}}`);
 return dir;
}

export async function addPage(root){
 await writeFile(join(root,"src/pages/Notes.tsx"),'export default function Notes({caption}){return <section><h1>Studio notes</h1><p>{caption}</p></section>}');
 await writeFile(join(root,"content/Notes.md"),"Two ideas for tomorrow");
}

async function verifyLibrary(client,acquire,preview){
 const id=randomUUID(),consumer=randomUUID(),entry="src/Captions.tsx";
 const result=await acquire("publish",{id,entry,component:"Captions",requestId:randomUUID()});
 assert.equal(result.acquisition.files,4);
 const source=await client.call("read_prototype_source",{id,path:entry,revision:"1"});
 const anchor=source.text.match(/<p data-architect-id="([^"]+)"/)[1];
 const expect=async(id,revision,label)=>{
  const capture=await preview(revision,{id,element:{anchor}});
  assert.equal(capture.conditions.readiness.status,"settled");
  assert.equal(capture.element.text,label);
 };
 const original="1 study on file / Two ideas for tomorrow / 1 study in progress";
 await expect(id,"1",original);
 await client.call("edit_prototype_source",{id:consumer,name:"Studio captions",key:"prototype.test."+consumer,requestId:randomUUID(),
  manifest:{kind:"web-module",entry:"shared/architect-component.tsx"},operations:[
   {op:"import",fromId:id,fromRevision:"1",into:"shared"},
   {op:"put",path:"content/Unrelated.md",text:"Outside the pin"}
  ]});
 const edited=await client.call("edit_prototype_source",{id,revision:"1",requestId:randomUUID(),
  operations:[{op:"put",path:"content/Weekend.md",text:"New study in the Lab"}]});
 await expect(id,edited.revision,original+" / New study in the Lab");
 await expect(consumer,"1",original);
 const ref=await client.call("resolve_prototype_element",{reference:"architect:element/"+consumer+"/"+anchor+"?r=1"});
 assert.equal(ref.path,"shared/"+entry);
 console.log("PASS published Markdown collection, live membership, independent pin and mapped heading");
}

export async function verifyBrowserExample({root,rescan,client,id,preview,select,screen,observe,snapshot,report,pickElement}){
 const read=(revision,path)=>client.call("read_prototype_source",{id,revision,path,budgetBytes:24000});
 const captured=async(revision,anchor,hash="#/archive",more={})=>{
  const result=await preview(revision,{parameters:{acquiredHash:hash},viewport:"390x844",element:{anchor},...more});
  assert.equal(result.conditions.readiness.status,"settled",result.conditions.readiness.reason);
  assert.equal(result.element.status,"found");
  return result.element.text;
 };
 assert.equal(report.files,8);
 assert.equal(report.missing,0);
 const inventory=JSON.parse((await read("1",report.report)).text);
 const files=inventory.files;
 assert.ok(!files["src/pages/Unused.test.tsx"]&&!files["src/pages/debug.ts"]);
 assert.equal(files["src/main.tsx"].globs.length,2);
 assert.equal(files["src/main.tsx"].dynamic,false);
 await screen("On the desk");await screen("1 study in progress");
 const open=name=>observe(`document.querySelector('a[href="#/${name}"]').click()`);
 await open("archive");await screen("Finished studies");await screen("1 study on file");
 const path="src/pages/Archive.tsx";
 const heading=await pickElement("h1");
 assert.equal(heading.status,"resolved");assert.equal(heading.path,path);
 assert.equal(await captured("1",heading.anchor),"Finished studies");
 await observe("document.querySelector('button').click()");
 await screen("Saved");await snapshot("studio-archive");
 const archive=await read("1",path);
 const changed=archive.text.replace("Finished studies","Selected editions");
 const edit=await client.call("edit_prototype_source",{id,revision:"1",requestId:randomUUID(),
  operations:[{op:"put",path,text:changed,expectedHash:archive.hash}]});
 assert.equal(await captured(edit.revision,heading.anchor),"Selected editions");
 console.log("PASS lazy recursive pages, eager raw descriptions, navigation, interaction and editable F1 heading");

 // Change only membership, with no edits to the module holding the patterns.
 await addPage(root);
 const generation=await rescan();
 const acquire=(operation,args)=>client.call("acquire_prototype",{id,generation,operation,...args});
 const plan=await acquire("plan",{revision:edit.revision,budgetBytes:20000});
 assert.equal(plan.conflictCount,0);
 const next=await acquire("refresh",{revision:edit.revision,planHash:plan.planHash,requestId:randomUUID()});
 assert.equal(next.acquisition.parsed,2);
 assert.equal(next.acquisition.files,10);
 assert.equal((await read(next.revision,path)).text,changed);
 assert.equal(await captured(next.revision,heading.anchor),"Selected editions");
 await screen("Notes");await open("notes");await screen("Two ideas for tomorrow");
 const notes=await observe("document.querySelector('h1').dataset.architectId");
 assert.equal(await captured(next.revision,notes,"#/notes"),"Studio notes");
 const repeat=await acquire("refresh",{revision:next.revision,requestId:randomUUID()});
 assert.equal(repeat.unchanged,true);assert.equal(repeat.acquisition.parsed,0);
 const patch=await acquire("diff",{revision:next.revision,approvedPaths:[path],budgetBytes:20000});
 assert.match(patch.diff,/Selected editions/);assert.doesNotMatch(patch.diff,/data-architect-id|import\.meta\.glob/);
 execFileSync("git",["apply","--check","-"],{input:patch.diff,cwd:root,windowsHide:true});
 assert.match(await readFile(join(root,path),"utf8"),/Finished studies/);
 console.log("PASS two new files via unchanged importer, preserved edits, full reuse and clean patch");

 await verifyLibrary(client,acquire,preview);

 // A menu generated from the filenames does not expose literal destinations.
 const routes=(revision,more={})=>preview(revision,{viewport:"390x844",discover:{routes:true},...more});
 const catalogue=revision=>preview(revision,{operation:"status"}).then(v=>v.scenarios.items);
 const current=await catalogue(next.revision);
 assert.deepEqual(current.map(s=>s.id),["populated","empty"]);
 const first=(await routes("1",{discover:{routes:true,limit:1}})).discover;
 assert.equal(first.total,2);assert.equal(first.nextOffset,1);
 assert.deepEqual(first.items.map(s=>s.label),["#/archive"]);
 assert.doesNotMatch(first.edit.operations[0].text,/today/);
 const proposal=(await routes(next.revision,{operation:"inspect"})).discover;
 assert.equal(proposal.kind,"routes");
 assert.deepEqual(proposal.items.map(s=>s.label),["#/archive","#/notes","#/today"]);
 assert.equal(proposal.items[0].id,first.items[0].id);
 assert.deepEqual(await catalogue(next.revision),current);
 const file=await read(next.revision,"architect-preview.json");
 assert.equal(proposal.edit.operations[0].expectedHash,file.hash);
 const saved=await client.call("edit_prototype_source",proposal.edit);
 assert.deepEqual(await client.call("edit_prototype_source",proposal.edit),saved);
 const stale=await client.raw("edit_prototype_source",{...proposal.edit,requestId:randomUUID()});
 assert.ok(stale.isError||JSON.parse(stale.content[0].text).saved===false);
 assert.deepEqual(await catalogue(saved.revision),current.concat(proposal.items));
 const after=(await routes(saved.revision)).discover;
 assert.equal(after.total,0);assert.equal(after.edit,undefined);
 const [archiveProfile,notesProfile]=proposal.items;
 for(const [scenario,anchor,text] of [[archiveProfile.id,heading.anchor,"Selected editions"],[notesProfile.id,notes,"Studio notes"]]){
  const shot=await preview(saved.revision,{scenario,viewport:"390x844",element:{anchor}});
  assert.equal(shot.conditions.readiness.status,"settled");assert.equal(shot.element.text,text);
  await select(scenario);await screen(text);
 }
 const unchanged=await acquire("refresh",{revision:saved.revision,requestId:randomUUID()});
 assert.equal(unchanged.unchanged,true);assert.equal(unchanged.acquisition.parsed,0);
 assert.equal((await acquire("diff",{revision:saved.revision,approvedPaths:[path],budgetBytes:20000})).diff,patch.diff);
 console.log("PASS dynamic menu, read-only proposal, guarded batch, scenario selector, portrait replay, refresh and export");

 // A later static link to the same page must not replace the authored
 // profile. The help document, new to both the menu and the scan, joins it.
 const catalogPath="architect-preview.json";
 const original=await read(saved.revision,catalogPath);
 const renamed=JSON.parse(original.text);
 renamed.scenarios.find(s=>s.id===archiveProfile.id).label="Personal archive";
 const named=await client.call("edit_prototype_source",{id,revision:saved.revision,requestId:randomUUID(),
  operations:[{op:"put",path:catalogPath,expectedHash:original.hash,text:JSON.stringify(renamed,null,2)}]});
 const main=join(root,"src/main.tsx");
 await writeFile(join(root,"help.html"),'<!doctype html><html><body><h1>Studio help</h1></body></html>');
 await writeFile(main,(await readFile(main,"utf8")).replace("</nav>",
  '<a href="#/archive">All editions</a><a href="./help.html">Help</a></nav>'));
 const updated=await rescan();
 const catalogPlan=await acquire("plan",{generation:updated,revision:named.revision,budgetBytes:24000});
 assert.equal(catalogPlan.conflictCount,0);
 const change=catalogPlan.items.find(v=>v.path==="architect-preview.json");
 assert.equal(change.mergeMethod,"scenario-ids");assert.ok(change.fixtureOnly);
 const params={revision:named.revision,generation:updated,planHash:catalogPlan.planHash};
 const candidateId=randomUUID();
 const trial=await acquire("preview",{...params,candidateId,requestId:randomUUID()});
 const staged=await client.call("read_prototype_source",{id:candidateId,revision:trial.revision,path:change.path});
 assert.equal(staged.hash,change.mergedHash);
 assert.deepEqual(await catalogue(named.revision),renamed.scenarios);
 const synced=await acquire("refresh",{...params,requestId:randomUUID()});
 assert.equal((await read(synced.revision,change.path)).hash,staged.hash);
 const profiles=await catalogue(synced.revision);
 assert.deepEqual(profiles.slice(0,5),renamed.scenarios);
 assert.equal(profiles.length,6);assert.equal(profiles[5].label,"help.html");
 assert.equal((await routes(synced.revision)).discover.total,0);
 const reopened=await preview(synced.revision,{scenario:archiveProfile.id,element:{anchor:heading.anchor}});
 assert.equal(reopened.element.text,"Selected editions");
 const again=await acquire("refresh",{generation:updated,revision:synced.revision,requestId:randomUUID()});
 assert.equal(again.unchanged,true);assert.equal(again.acquisition.parsed,0);
 assert.equal((await acquire("diff",{generation:updated,revision:synced.revision,approvedPaths:[path],budgetBytes:20000})).diff,patch.diff);
 console.log("PASS static adoption of a rendered route, separate document, candidate hash, replay and unchanged patch");

 // Removal must also be detected without reparsing or discarding a local edit.
 await rm(join(root,path));
 const removed=await rescan();
 const conflict=await acquire("refresh",{generation:removed,revision:synced.revision,requestId:randomUUID()});
 assert.equal(conflict.saved,false);
 assert.equal((await read(synced.revision,path)).text,changed);
 assert.equal(await captured(synced.revision,heading.anchor),"Selected editions");
 console.log("PASS removal conflict kept the edited screen");

 // Exercise the visibility and destination filters in a real guest.
 const source=await read(synced.revision,"src/main.tsx");
 const links=[
  '<a href="#/eligible">One</a>', '<a href="#/eligible">Two</a>',
  '<a href="#/hidden" hidden>Three</a>', '<div data-architect-sensitive=""><a href="#/restricted">Private</a></div>',
  '<a href="#/download" download>File</a>', '<a href="#/disabled" aria-disabled="true">Disabled</a>',
  '<a href="#/transparent" style={{opacity:0}}>Transparent</a>', '<a href="#/new" target="_blank">New</a>',
  '<a href="#/query?mode=1">Query</a>', '<a href="https://invalid.example/#/external">External</a>',
  '<a href="#label">Section</a>', '<a href="#/password/reset">Reset</a>',
  '<a href="#/offscreen" style={{position:"fixed",top:"200vh"}}>Far</a>'
 ];
 const injected=source.text.replace(/<main\b[^>]*>/,tag=>tag+links.join(" "));
 assert.ok(injected.includes("#/eligible"));
 const filter=await client.call("edit_prototype_source",{id,revision:synced.revision,requestId:randomUUID(),
  operations:[{op:"put",path:"src/main.tsx",expectedHash:source.hash,text:injected}]});
 const filtered=(await routes(filter.revision,{viewport:"1320x850"})).discover;
 assert.deepEqual(filtered.items.map(s=>s.label),["#/eligible"]);
 console.log("PASS unique visible local route only");

 // Reuse the same source with a menu computed as query links. Include
 // localized fragments and make sure no other location fields cross over.
 const currentSource=await read(filter.revision,"src/main.tsx");
 const variants=[
  '<a href="?lang=fr#/archive">French</a>', '<a href="?lang=it#/archive">Italian</a>',
  '<a href={"?view=ignored&token=private#/archive"}>Unrelated field</a>',
  '<a href="?view=invalid%20value">Encoded</a>', '<a href="?topic=api-key">Sensitive</a>',
  '<a href="?lang=de#heading">Section</a>', '<a href="?page=hidden" hidden>Invisible</a>',
  '<a href="?view=duplicate" target="_blank">External target</a>'
 ];
 const text=source.text.replace("location.hash.slice(2)",'(new URLSearchParams(location.search).get("view")||location.hash.slice(2))')
  .replace('href={"#/"+name.toLowerCase()}','href={"?view="+name.toLowerCase()}')
  .replace(/<main\b[^>]*>/,tag=>tag+variants.join(" "));
 const queryMenu=await client.call("edit_prototype_source",{id,revision:filter.revision,requestId:randomUUID(),
  operations:[{op:"put",path:"src/main.tsx",expectedHash:currentSource.hash,text}]});
 const found=(await routes(queryMenu.revision)).discover;
 assert.deepEqual(found.items.map(s=>s.label),["?lang=fr#/archive","?lang=it#/archive","?view=archive","?view=notes","?view=today"]);
 assert.doesNotMatch(JSON.stringify(found),/private|ignored|architect\.theme/);
 const applied=await client.call("edit_prototype_source",found.edit);
 const labels=await catalogue(applied.revision);
 assert.deepEqual(labels.slice(-5),found.items);
 for(const profile of found.items.slice(0,3)){
  const args={viewport:"390x844",element:{anchor:heading.anchor}};
  const direct=await preview(applied.revision,{...args,parameters:profile.parameters});
  const named=await preview(applied.revision,{...args,scenario:profile.id});
  assert.equal(named.element.text,"Selected editions");
  assert.equal(named.sha256,direct.sha256);
 }
 assert.equal((await routes(applied.revision)).discover.total,0);
 await select(found.items[3].id);await screen("Studio notes");
 await select(found.items[2].id);await screen("Selected editions");
 console.log("PASS query menu, filtered fields, localized fragments, selector and identical portrait replay");
}
