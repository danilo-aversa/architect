// End-to-end source refresh and export with real stdio MCP grants.
// Never writes to the selected repository. Git checks the generated patch in
// the disposable fixture, without applying it.
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtemp,readFile,writeFile,mkdir,rm,rename} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import coreApi from "../apps/desktop/core-client.cjs";
import access from "../apps/desktop/local-access.cjs";

const binaries=resolve(process.argv[2]||"target/release");
const exe=name=>join(binaries,name+(process.platform==="win32"?".exe":""));
const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-refresh-"));
const root=join(data,"source");
await mkdir(root);
const core=new coreApi.CoreClient(exe("architect-core"),join(data,"isolated.sqlite"));
const events=[];
const local=new access.LocalAccess(core,data,exe("architect-mcp"),()=>{},event=>events.push(event));
const remote=new access.LocalAccess(core,data,exe("architect-mcp"),()=>{},()=>{},"remote");
const clients=[];
try{
 const html='<!doctype html><link rel="stylesheet" href="style.css"><main><button id="review">Review</button></main><script type="module" src="./start.js"></script>';
 const css="/* Heading */\nbutton { color: red }\n\nmain { padding: 2rem }\n";
 const write=(name,body)=>writeFile(join(root,name),body);
 await write("index.html",html);await write("style.css",css);
 await write("start.js",'import "@/Panel"; fetch("/api/tasks");');
 await write("tsconfig.json",JSON.stringify({compilerOptions:{paths:{"@/*":["./*"]}}}));
 await write("Panel.tsx",'export function Panel(){return <button>Start</button>}');
 await write("embed.tsx",`export function Embed(){return <><iframe src={ok ? "./drawing-layout.html" : "https://example.test?token=hidden"}/><iframe srcDoc="inline"/></>}`);
 await mkdir(join(root,"app","public"),{recursive:true});
 await mkdir(join(root,"public"));
 await write("public/catalog.json",'{"name":"wrong project"}');
 await write("app/public/catalog.json",'{"name":"local"}');
 await write("public/info.svg",'<svg xmlns="http://www.w3.org/2000/svg"></svg>');
 await write("app/resources.ts",[
  'const prefix=import.meta.env.BASE_URL;',
  'const suffix=active?"?secret="+token:"";',
  'fetch(prefix+"catalog.json"+suffix);',
  'fetch(`${prefix}info.svg`);',
  'fetch(prefix+"bundle.zip"+suffix);',
  'fetch(import.meta.env.BASE_URL+"api/people");'
 ].join("\n"));
 await write("unavailable.ts",'import "@fontsource/jetbrains-mono/600.css";');
 await write(".env","DO_NOT_IMPORT");await write("secret.ts","never imported");
 const git=(...args)=>execFileSync("git",args,{cwd:root,windowsHide:true,encoding:"utf8"}).trim();
 git("init","-q");git("add","index.html","style.css","start.js","Panel.tsx");
 const commit=message=>git("-c","user.name=Lab","-c","user.email=lab@example.invalid","-c","commit.gpgsign=false","commit","-qm",message);
 commit("Base");
 const baseCommit=git("rev-parse","HEAD");
 const {id:projectId}=await core.call("project.create",{name:"Source",root});
 const call=(method,params={})=>core.call(method,{projectId,...params});
 async function scan(){
  await call("repository.scan",{full:true});
  for(let i=0;i<200;i++){
   await new Promise(r=>setTimeout(r,40));
   const state=await call("repository.status");
   if(state.status==="ready")return state.generation;
  }
  throw Error("Scan did not complete");
 }
 let generation=await scan();
 const {scopeId:repositoryScope}=await call("repository.share.info");
 const grant={architectureShared:true,architectureWrite:true};
 await local.enable(projectId,false,{...grant,repositoryScope});
 await remote.enable(projectId,false,{...grant,remoteAcknowledged:true});
 async function connect(profile){
  const c=openPrototypeMcp(exe("architect-mcp"),profile.path);
  clients.push(c);await c.start();return c;
 }
 const author=await connect(local),noRepo=await connect(remote);
 const name="acquire_prototype",id=randomUUID(),requestId=randomUUID();
 const acquire=(operation,args={})=>author.call(name,{operation,generation,...args});
 const read=(revision,path)=>author.call("read_prototype_source",{id,revision,path,budgetBytes:16000});
 const update=async(revision,path,text)=>author.call("edit_prototype_source",{id,revision,requestId:randomUUID(),operations:[{op:"put",path,text,expectedHash:(await read(revision,path)).hash}]});
 await noRepo.denied(name,{operation:"discover",generation});
 await remote.enable(projectId,false,{...grant,repositoryScope,architectureWrite:false,remoteAcknowledged:true});
 const noWrite=await connect(remote);
 await noWrite.denied(name,{operation:"import",id,requestId,generation});
 assert.deepEqual((await acquire("discover")).entries,["index.html"]);
 assert.equal((await author.raw(name,{operation:"discover",generation:randomUUID()})).isError,true);
 const unavailable=await acquire("import",{id:randomUUID(),requestId:randomUUID(),entry:"unavailable.ts"});
 assert.equal(unavailable.acquisition.missing,1,"A weight absent from the bundled family must be reported");
 const embed=await acquire("import",{id:randomUUID(),requestId:randomUUID(),entry:"embed.tsx"});
 assert.equal(embed.acquisition.missing,2);
 const embedded=await author.call("read_prototype_source",{id:embed.id,revision:"1",path:"architect-acquisition.json"});
 assert.doesNotMatch(embedded.text,/example\.test|hidden|imageLayouts/);
 const frames=JSON.parse(embedded.text).files["embed.tsx"];
 assert.equal(frames.inlineFrame,true);
 assert.deepEqual(frames.frames,["./drawing-layout.html","external document"]);
 const resources=await acquire("import",{id:randomUUID(),requestId:randomUUID(),entry:"app/resources.ts"});
 assert.equal(resources.acquisition.files,3);
 assert.equal(resources.acquisition.missing,1);
 const result=await author.call("read_prototype_source",{id:resources.id,revision:"1",path:"architect-acquisition.json"});
 assert.doesNotMatch(result.text,/secret|token/);
 const inventory=JSON.parse(result.text);
 assert.deepEqual(Object.keys(inventory.files),["app/public/catalog.json","app/resources.ts","public/info.svg"]);
 assert.equal(inventory.files["app/resources.ts"].dynamic,false);
 assert.deepEqual(inventory.files["app/resources.ts"].endpoints,["/api/people"]);
 assert.match(inventory.missing[0],/bundle\.zip$/);
 console.log("PASS nested public precedence, repository fallback, optional cache query and missing binary");
 // The same version can be written by different branches. Simulate a
 // foreign derived report in this disposable design, keeping all paths,
 // source hashes and authored files byte-identical.
 assert.match(inventory.analysisKey,/^[a-f0-9]{64}$/);
 const stale=structuredClone(inventory);
 stale.analysisKey="0".repeat(64);
 stale.files["app/resources.ts"].endpoints=[];
 stale.files["app/resources.ts"].resources=[];
 const previousReport=await author.call("edit_prototype_source",{id:resources.id,revision:"1",requestId:randomUUID(),
  operations:[{op:"put",path:"architect-acquisition.json",text:JSON.stringify(stale),expectedHash:result.hash}]});
 const refreshedReport=await acquire("refresh",{id:resources.id,revision:previousReport.revision,requestId:randomUUID()});
 assert.equal(refreshedReport.acquisition.parsed,3);
 assert.equal(refreshedReport.acquisition.files,3);
 const recovered=await author.call("read_prototype_source",{id:resources.id,revision:refreshedReport.revision,path:"architect-acquisition.json"});
 assert.deepEqual(JSON.parse(recovered.text).files,inventory.files);
 const nextRefresh=await acquire("refresh",{id:resources.id,revision:refreshedReport.revision,requestId:randomUUID()});
 assert.equal(nextRefresh.unchanged,true);
 assert.equal(nextRefresh.acquisition.parsed,0);
 console.log("PASS mismatched syntax cache, unchanged source, recovered graph and reuse on the next refresh");
 const initial=await acquire("import",{id,requestId});
 assert.equal(initial.revision,"1");assert.equal(initial.acquisition.files,4);
 assert.deepEqual(await acquire("import",{id,requestId}),initial);
 assert.equal((await author.raw(name,{operation:"import",id,requestId,generation,name:"Different"})).isError,true);
 const {items,manifest}=await read("1");
 assert.equal(manifest.provenance.aliases["start.js"]["@/Panel"],"Panel.tsx");
 assert.ok(!items.some(f=>[".env","secret.ts"].includes(f.path)));
 assert.match((await read("1","architect-fixture.js")).text,/\/api\/tasks/);
 const button=(await read("1","index.html")).text.match(/<button data-architect-id="([^"]+)"/)[1];
 const location=await author.call("resolve_prototype_element",{reference:"architect:element/"+id+"/"+button+"?r=1"});
 assert.equal(location.path,"index.html");
 const instance=await author.call("resolve_prototype_element",{reference:"architect:element/"+id+"/"+button+"?r=1&i=Main+list%2B1"});
 assert.equal(instance.instance,"Main list+1");
 const library=await acquire("publish",{id:randomUUID(),entry:"Panel.tsx",component:"Panel",requestId:randomUUID()});
 assert.equal(library.source.component,true);
 const published=await author.call("read_prototype_source",{id:library.id,revision:"1"});
 assert.equal(published.manifest.entry,"architect-component.tsx");
 assert.deepEqual(published.manifest.component.exports,["Panel"]);
 assert.ok(published.manifest.dependencies["react-dom"]);
 const unchanged=await acquire("refresh",{id,revision:"1",requestId:randomUUID()});
 assert.equal(unchanged.unchanged,true);assert.equal(unchanged.acquisition.parsed,0);
 const edited=await update("1","style.css",css.replace("red","green"));
 const upstream=css.replace("2rem","4rem");
 await write("style.css",upstream);
 git("add","style.css");commit("Independent upstream spacing");
 const refreshArgs={operation:"refresh",generation,id,revision:edited.revision,requestId:randomUUID()};
 assert.equal((await author.raw(name,refreshArgs)).isError,true,"unscanned bytes");
 generation=await scan();
 const plan=await acquire("plan",{id,revision:edited.revision,budgetBytes:16000});
 assert.equal(plan.base.commit,baseCommit);assert.equal(plan.upstream.commit,git("rev-parse","HEAD"));
 assert.equal(plan.upstream.tree,git("rev-parse","HEAD^{tree}"));assert.equal(plan.saved,false);
 assert.equal(plan.items.find(v=>v.path==="style.css").classification,"both-edited");
 const candidateId=randomUUID(),previewArgs={id,revision:edited.revision,candidateId,planHash:plan.planHash,requestId:randomUUID()};
 const candidate=await acquire("preview",previewArgs);
 assert.equal(candidate.id,candidateId);assert.deepEqual(await acquire("preview",previewArgs),candidate);
 const combined=await author.call("read_prototype_source",{id:candidateId,revision:"1",path:"style.css"});
 assert.equal(combined.text,upstream.replace("red","green"));assert.equal((await read("2","style.css")).text,css.replace("red","green"));
 assert.equal((await author.raw(name,{...refreshArgs,generation,planHash:"stale"})).isError,true);
 const refreshed=await acquire("refresh",{...refreshArgs,generation,planHash:plan.planHash});
 assert.equal((await author.raw(name,{...previewArgs,operation:"preview",generation,candidateId:randomUUID(),requestId:randomUUID()})).isError,true);
 assert.equal(refreshed.acquisition.parsed,1);
 assert.equal((await read("3","style.css")).text,upstream.replace("red","green"));
 assert.equal((await read("1","style.css")).text,css);
 const label="Prova 🌊".repeat(220);
 let design=await update("3","index.html",(await read("3","index.html")).text
  .replace("Review",label).replaceAll('data-architect-id="','data-architect-id = "'));
 const approvedPaths=["index.html","style.css"];
 let offset=0,patch="",pages=0;
 do{
  const result=await acquire("diff",{id,revision:design.revision,approvedPaths,offset,budgetBytes:1024});
  patch+=result.diff;offset=result.nextOffset;pages++;
  if(!offset)assert.equal(result.hash,createHash("sha256").update(patch).digest("hex"));
 }while(offset!=null);
 assert.ok(pages>1&&patch.includes(label)&&patch.includes("green")&&!patch.includes("data-architect-id"));
 execFileSync("git",["apply","--check","-"],{input:patch,cwd:root,windowsHide:true});
 assert.equal(await readFile(join(root,"index.html"),"utf8"),html);
 const extra="ui/Review card.tsx",empty="ui/empty.css";
 const legacy=await read(design.revision,"Panel.tsx");
 design=await author.call("edit_prototype_source",{id,revision:design.revision,requestId:randomUUID(),operations:[
  {op:"put",path:extra,text:'export function Review(){return <button data-architect-id="authored">Confirm 🌱</button>}'},
  {op:"put",path:empty,text:""},
  {op:"put",path:"Secret.ts",text:"A new design file must not replace an indexed file"},
  {op:"put",path:"private-study.css",text:"/* local experiment */"},
  {op:"remove",path:"Panel.tsx",expectedHash:legacy.hash}
 ]});
 const selection=[extra,empty,"Panel.tsx","style.css"];
 const additions=await acquire("diff",{id,revision:design.revision,approvedPaths:selection,budgetBytes:16000});
 assert.equal(additions.nextOffset,null);
 assert.match(additions.diff,/new file mode 100644/);
 assert.match(additions.diff,/deleted file mode 100644/);
 assert.match(additions.diff,/data-architect-id="authored"/);
 assert.doesNotMatch(additions.diff,/private-study|Secret.ts|local experiment|index.html/);
 execFileSync("git",["apply","--check","-"],{input:additions.diff,cwd:root,windowsHide:true});
 for(const path of ["Secret.ts","architect-fixture.js","architect-acquisition.json","architect-preview.json","missing.ts"]){
  const refused=await author.raw(name,{operation:"diff",id,revision:design.revision,approvedPaths:[path],generation});
  assert.equal(refused.isError,true,path);
 }
 assert.equal(await readFile(join(root,"Panel.tsx"),"utf8"),'export function Panel(){return <button>Start</button>}');
 await write("style.css",upstream.replace("red","blue"));
 generation=await scan();
 const unresolved=await acquire("plan",{id,revision:design.revision,budgetBytes:16000});
 assert.equal(unresolved.conflictCount,1);assert.equal(unresolved.items[0].classification,"conflict");
 assert.match(JSON.stringify(unresolved.items[0].hunks),/blue/);
 const handoff=await acquire("diff",{id,revision:design.revision,approvedPaths:[extra],handoff:true,planHash:unresolved.planHash,budgetBytes:16000});
 assert.equal(handoff.handoff.reconciledFrom.commit,baseCommit);
 assert.deepEqual(handoff.handoff.unresolved.paths,["style.css"]);
 assert.equal(handoff.handoff.files[0].baseHash,null);
 assert.doesNotMatch(handoff.diff,/style.css|architect-fixture/);
 assert.equal((await acquire("preview",{id,revision:design.revision,requestId:randomUUID(),candidateId:randomUUID(),planHash:unresolved.planHash})).saved,false);
 const conflict=await acquire("refresh",{id,revision:design.revision,requestId:randomUUID()});
 assert.equal(conflict.saved,false);assert.deepEqual(conflict.conflicts,["style.css"]);
 assert.equal((await read(design.revision,"style.css")).text,upstream.replace("red","green"));
 assert.equal((await author.raw(name,{operation:"diff",id,revision:design.revision,approvedPaths,generation})).isError,true);
 // A title edited in the design can live on the same line as the entire
 // document. Reflowing that page upstream must not drop either change.
 {
  const block=randomUUID(),entry="compact.html";
  const before='<!doctype html><head><meta charset="utf-8"><title>Release</title></head><body><button>Next</button></body>';
  await write(entry,before);generation=await scan();
  await acquire("import",{id:block,entry,requestId:randomUUID()});
  const file=(revision,target=block)=>author.call("read_prototype_source",{id:target,revision,path:entry});
  const first=await file("1");
  const button=first.text.match(/<button data-architect-id="([^"]+)"/)[1];
  const title="Caffè 🌊";
  const edit=await author.call("edit_prototype_source",{id:block,revision:"1",requestId:randomUUID(),operations:[
   {op:"put",path:entry,expectedHash:first.hash,text:first.text.replace("Release",title)}
  ]});
  const upstream=before.replace("<title>",'\r\n<meta name="lang" content="it">\r\n<title>').replace("Next","Continue")+"\r\n";
  await write(entry,upstream);generation=await scan();
  const args={id:block,revision:edit.revision};
  const proposed=await acquire("plan",args);
  assert.equal(proposed.conflictCount,0);
  const item=proposed.items.find(i=>i.path===entry);
  assert.equal(item.classification,"both-edited");assert.equal(item.mergeMethod,"html-tags");
  const candidate=await acquire("preview",{...args,planHash:proposed.planHash,candidateId:randomUUID(),requestId:randomUUID()});
  assert.equal((await file("1",candidate.id)).hash,item.mergedHash);
  assert.doesNotMatch((await file(edit.revision)).text,/Continue/);
  const saved=await acquire("refresh",{...args,planHash:proposed.planHash,requestId:randomUUID()});
  const merged=await file(saved.revision);
  assert.equal(merged.hash,item.mergedHash);
  assert.ok(merged.text.includes('data-architect-id="'+button+'"'));
  const patch=await acquire("diff",{id:block,revision:saved.revision,approvedPaths:[entry]});
  assert.match(patch.diff,/Caffè 🌊/);assert.doesNotMatch(patch.diff,/data-architect-id/);
  execFileSync("git",["apply","--check","-"],{input:patch.diff,cwd:root,windowsHide:true});
  await write(entry,upstream.replace("Release","Published"));generation=await scan();
  const clash=await acquire("refresh",{id:block,revision:saved.revision,requestId:randomUUID()});
  assert.equal(clash.saved,false);assert.deepEqual(clash.conflicts,[entry]);
  assert.equal((await file(saved.revision)).hash,item.mergedHash);
  console.log("PASS compact HTML title, upstream reflow, stable picker, exact plan and candidate, patch and same-title conflict");
 }
 // A new button above an edited one must not steal its F1 reference.
 const shelf=randomUUID();
 const rowFile="actions.html";
 const actions="<main>\n<button>Open</button>\n<button>Archive</button>\n</main>\n";
 const readRow=async revision=>author.call("read_prototype_source",{id:shelf,revision,path:rowFile});
 await write(rowFile,actions);
 generation=await scan();
 await acquire("import",{id:shelf,requestId:randomUUID(),entry:rowFile});
 const row1=await readRow("1");
 const anchors=text=>[...text.matchAll(/<button data-architect-id="([^"]+)">([^<]+)<\/button>/g)].map(m=>[m[2],m[1]]);
 const original=Object.fromEntries(anchors(row1.text));
 assert.ok(original.Open&&original.Archive);
 const customize=await author.call("edit_prototype_source",{id:shelf,revision:"1",requestId:randomUUID(),operations:[
  {op:"put",path:rowFile,text:row1.text.replace(">Archive<",">File away<"),expectedHash:row1.hash}
 ]});
 const inserted=actions.replace("<main>\n","<main>\n<button>New</button>\n");
 await write(rowFile,inserted);
 generation=await scan();
 const insertedRow=await acquire("refresh",{id:shelf,revision:customize.revision,requestId:randomUUID()});
 assert.equal(insertedRow.saved,true,JSON.stringify(insertedRow));
 const row2=await readRow(insertedRow.revision);
 const next=Object.fromEntries(anchors(row2.text));
 assert.equal(next.Open,original.Open);assert.equal(next["File away"],original.Archive);
 assert.equal(new Set(Object.values(next)).size,3);
 const updateRow=await acquire("diff",{id:shelf,revision:insertedRow.revision,approvedPaths:[rowFile]});
 assert.doesNotMatch(updateRow.diff,/data-architect-id/);
 execFileSync("git",["apply","--check","-"],{input:updateRow.diff,cwd:root,windowsHide:true});
 await write(rowFile,inserted.replace("<button>Open</button>\n",""));
 generation=await scan();
 const removedRow=await acquire("refresh",{id:shelf,revision:insertedRow.revision,requestId:randomUUID()});
 assert.equal(removedRow.saved,true);
 const remaining=Object.fromEntries(anchors((await readRow(removedRow.revision)).text));
 assert.deepEqual(remaining,{New:next.New,"File away":original.Archive});
 console.log("PASS stable picker references across insertion and removal above an edited control");
 // A reviewed subset may contain only the destination of an extraction.
 // The ID's acquisition evidence belongs to the source file, even if it is
 // no longer part of the design. Authored lookalikes must survive.
 const extract=randomUUID(),modulePath="Review button.tsx",target="Summary.tsx";
 const origin="Decisions.tsx",entry="extract.ts";
 const real="acq-123456789012345678901234",additional="acq-abcdef0123456789abcdef01";
 const decisions='export const Decisions=()=> <><button>Approve</button><button>Reject</button><i data-architect-id="'+real+'">Footer</i></>';
 await write(entry,'import "./Decisions"; import "./Summary";');
 await write(origin,decisions);
 await write(target,'export const Summary=()=> <aside>Pending</aside>');
 generation=await scan();
 await acquire("import",{id:extract,entry,requestId:randomUUID()});
 const extractFile=(revision,path)=>author.call("read_prototype_source",{id:extract,revision,path});
 const annotated=(await extractFile("1",origin)).text,summary=(await extractFile("1",target)).text;
 const [approve,reject]=annotated.match(/<button[^>]*>[^<]+<\/button>/g);
 const extracted=await author.call("edit_prototype_source",{id:extract,revision:"1",requestId:randomUUID(),operations:[
  {op:"put",path:origin,text:'export { Review as Decisions } from "./Review button";'},
  {op:"put",path:modulePath,text:'export const Review=()=> <>'+approve.replace('id=','id = ')+
   '<i data-architect-id="'+real+'">Footer</i><b data-architect-id="'+additional+'">More</b></>'},
  {op:"put",path:target,text:summary.replace("Pending",reject.replaceAll('"',"'"))}
 ]});
 const extractArgs={id:extract,revision:extracted.revision,budgetBytes:16000};
 for(const approvedPaths of [[modulePath],[target],[origin,modulePath,target],[target,modulePath,origin]]){
  const view=await acquire("diff",{...extractArgs,approvedPaths});
  assert.equal(view.nextOffset,null);
  assert.equal(view.hash,createHash("sha256").update(view.diff).digest("hex"));
  execFileSync("git",["apply","--check","-"],{input:view.diff,cwd:root,windowsHide:true});
  const additions=view.diff.split("\n").filter(line=>line.startsWith("+")&&!line.startsWith("+++")).join("\n");
  assert.deepEqual(additions.match(/acq-[0-9a-f]{24}/g)??[],approvedPaths.includes(modulePath)?[real,additional]:[]);
  assert.equal(additions.includes("<button>Approve"),approvedPaths.includes(modulePath));
  assert.equal(additions.includes("<button>Reject"),approvedPaths.includes(target));
  assert.equal(view.diff.includes("a/"+origin+" "),approvedPaths.includes(origin));
 }
 await write(origin,decisions.replace("Approve","Proceed"));
 assert.equal((await author.raw(name,{...extractArgs,operation:"diff",generation,approvedPaths:[modulePath]})).isError,true);
 generation=await scan();
 assert.equal((await author.raw(name,{...extractArgs,operation:"diff",generation,approvedPaths:[target]})).isError,true);
 await write(origin,decisions);generation=await scan();
 assert.equal((await extractFile("1",origin)).text,annotated);
 assert.ok((await extractFile(extracted.revision,modulePath)).text.includes(approve.replace('id=','id = ')));
 assert.equal(await readFile(join(root,origin),"utf8"),decisions);
 console.log("PASS extracted controls, independent destinations, authored IDs, reversed selection and stale marker evidence");
 {
  // Include the actual Git headers and UTF-8 bytes when checking the aggregate patch limit.
  const catalogs=Array.from({length:16},(_,i)=>"locale/region-"+String(i).padStart(2,"0")+"/labels.html");
  const editCatalogs=(revision,operations)=>author.call("edit_prototype_source",{id:extract,revision,requestId:randomUUID(),operations});
  const catalog=(content,control="<button>Approve</button>")=>({op:"put",path:catalogs[0],text:"<p>Équipe "+content+"</p>"+control.repeat(64)+"\n"});
  const sample=await editCatalogs(extracted.revision,[catalog("")]);
  const small=await acquire("diff",{id:extract,revision:sample.revision,approvedPaths:[catalogs[0]]});
  const maxBytes=8*1024*1024,fill="a".repeat(maxBytes/catalogs.length-small.totalBytes);
  const seed=await editCatalogs(sample.revision,[catalog(fill)]);
  const copies=await editCatalogs(seed.revision,catalogs.slice(1).map(path=>({
   op:"copy",fromId:extract,fromRevision:seed.revision,fromPath:catalogs[0],path
  })));
  const selectionAt=revision=>({id:extract,revision,approvedPaths:catalogs,budgetBytes:4096});
  const full=await acquire("diff",selectionAt(copies.revision));
  assert.equal(full.totalBytes,maxBytes);assert.ok(full.nextOffset>0);
  const withMarkers=catalog(fill,approve);
  assert.ok(Buffer.byteLength(withMarkers.text)+(catalogs.length-1)*Buffer.byteLength(catalog(fill).text)>maxBytes);
  const annotatedCatalog=await editCatalogs(copies.revision,[withMarkers]);
  const cleaned=await acquire("diff",selectionAt(annotatedCatalog.revision));
  assert.equal(cleaned.hash,full.hash);
  const oversized=await editCatalogs(annotatedCatalog.revision,[catalog(fill+"b")]);
  const rejected=await author.raw(name,{operation:"diff",generation,...selectionAt(oversized.revision)});
  assert.equal(rejected.isError,true);assert.match(rejected.content[0].text,/Select fewer changes/);
  const reduced=await acquire("diff",{...selectionAt(oversized.revision),approvedPaths:catalogs.slice(1)});
  assert.equal(reduced.totalBytes,maxBytes-maxBytes/catalogs.length);
  console.log("PASS exact 8 MiB patch, one-byte excess and narrower retry");
 }
 const another=randomUUID();
 await acquire("import",{id:another,requestId:randomUUID()});
 const prior={id:another,revision:"1"};
 const panel="Panel.tsx",renamed="Moved.tsx";
 const readAt=(ref,path)=>author.call("read_prototype_source",{...ref,path});
 const annotatedPanel=(await readAt(prior,panel)).text;
 const anchor=annotatedPanel.match(/data-architect-id="([^"]+)"/)[1];
 const editedPanel=annotatedPanel.replace(">Start<",">Go<");
 const variant=async operations=>{
  const id=randomUUID();await acquire("import",{id,entry:"index.html",requestId:randomUUID()});
  const result=await author.call("edit_prototype_source",{id,revision:"1",requestId:randomUUID(),operations});
  return {id,revision:result.revision};
 };
 const movedDesign=await variant([{op:"put",path:panel,text:editedPanel}]);
 const deleted=await variant([{op:"remove",path:panel}]);
 const clash=await variant([{op:"put",path:"moved.tsx",text:"// In progress"}]);
 const ambiguous=await variant([{op:"put",path:panel,text:editedPanel}]);
 const old=await acquire("plan",prior);
 await rename(join(root,"Panel.tsx"),join(root,"Moved.tsx"));
 await write("start.js",'import "./Moved"; fetch("/api/tasks");');
 await write("index.html",html.replace('<link rel="stylesheet" href="style.css">',''));
 await rm(join(root,"style.css"));
 generation=await scan();
 assert.equal((await author.raw(name,{operation:"refresh",generation,...prior,planHash:old.planHash,requestId:randomUUID()})).isError,true);
 const moved=await acquire("plan",{...prior,budgetBytes:1800});
 const paths=[...moved.items];
 let cursor=moved.nextOffset;
 assert.ok(cursor);
 while(cursor!=null){
  const page=await acquire("plan",{...prior,offset:cursor,planHash:moved.planHash,budgetBytes:1800});
  paths.push(...page.items);cursor=page.nextOffset;
 }
 assert.equal(paths.length,moved.total);
 assert.equal(paths.find(v=>v.path==="Panel.tsx").classification,"renamed");
 assert.equal(paths.find(v=>v.path==="Panel.tsx").movedTo,"Moved.tsx");
 assert.equal(paths.find(v=>v.path==="Moved.tsx").trackedAtHead,false);
 assert.equal(paths.find(v=>v.path==="style.css").classification,"deleted");
 const checkMove=async()=>{
  const movePlan=await acquire("plan",{...movedDesign,budgetBytes:16000});
  assert.equal(movePlan.conflictCount,0,"An exact rename should carry the edited module");
  assert.equal(movePlan.items.find(v=>v.path===panel).movedTo,renamed);
  assert.equal(movePlan.items.find(v=>v.path===renamed).movedFrom,panel);
  const review={...movedDesign,planHash:movePlan.planHash};
  const candidate=await acquire("preview",{...review,candidateId:randomUUID(),requestId:randomUUID()});
  assert.equal((await readAt({id:candidate.id,revision:"1"},renamed)).text,editedPanel);
  const updated=await acquire("refresh",{...review,requestId:randomUUID()});
  const ref={id:movedDesign.id,revision:updated.revision};
  assert.equal((await readAt(ref,renamed)).text,editedPanel);
  assert.equal((await readAt(movedDesign,panel)).text,editedPanel);
  assert.equal((await readAt({...movedDesign,revision:"1"},panel)).text,annotatedPanel);
  const locate=rev=>author.call("resolve_prototype_element",{reference:"architect:element/"+ref.id+"/"+anchor+"?r="+rev});
  assert.equal((await locate(movedDesign.revision)).path,panel);
  assert.equal((await locate(ref.revision)).path,renamed);
  const exported=await acquire("diff",{...ref,approvedPaths:[renamed]});
  assert.match(exported.diff,/b\/Moved\.tsx/);assert.match(exported.diff,/>Go</);
  assert.doesNotMatch(exported.diff,/Panel\.tsx|data-architect-id/);
  execFileSync("git",["apply","--check","-"],{input:exported.diff,cwd:root,windowsHide:true});
  assert.equal((await acquire("refresh",{...ref,requestId:randomUUID()})).unchanged,true);
  return ref;
 };
 const remapped=await checkMove();
 async function expectConflict(ref){
  const plan=await acquire("plan",{...ref,budgetBytes:16000});
  assert.ok(plan.conflictCount>0);
  const result=await acquire("refresh",{...ref,planHash:plan.planHash,requestId:randomUUID()});
  assert.equal(result.saved,false);assert.equal(result.revision,ref.revision);
 }
 await expectConflict(deleted);
 await expectConflict(clash);
 const applied=await acquire("refresh",{...prior,planHash:moved.planHash,requestId:randomUUID()});
 assert.equal(applied.revision,"2");
 assert.match((await author.call("read_prototype_source",{...prior,path:"Panel.tsx"})).text,/Start/);
 assert.match((await author.call("read_prototype_source",{...prior,revision:"2",path:"Moved.tsx"})).text,/Start/);
 assert.equal((await readAt({...prior,revision:"2"},renamed)).text,annotatedPanel);
 const duplicate=await readFile(join(root,renamed),"utf8");
 await write("Copy.tsx",duplicate);
 generation=await scan();
 await expectConflict(ambiguous);
 await rm(join(root,"Copy.tsx"));
 await mkdir(join(root,"moved"));
 await rename(join(root,renamed),join(root,"moved",renamed));
 await write("start.js",'import "./moved/Moved"; fetch("/api/tasks");');
 generation=await scan();
 await expectConflict(ambiguous);
 await rename(join(root,"moved",renamed),join(root,renamed));
 await write("start.js",'import "./Moved"; fetch("/api/tasks");');
 await write(panel,duplicate);
 generation=await scan();
 await expectConflict(ambiguous);
 // Returning the original filename must not steal the relocated F1 reference.
 await write("start.js",'import "./Moved"; import "./Panel"; fetch("/api/tasks");');
 await write(renamed,"// metadata\n"+duplicate);
 generation=await scan();
 const nextMove=await acquire("refresh",{...remapped,requestId:randomUUID()});
 assert.equal(nextMove.saved,true);
 const nextRef={...remapped,revision:nextMove.revision};
 assert.equal((await readAt(nextRef,renamed)).text,"// metadata\n"+editedPanel);
 assert.ok(!(await readAt(nextRef,panel)).text.includes(anchor));
 assert.equal((await author.call("resolve_prototype_element",{reference:"architect:element/"+nextRef.id+"/"+anchor+"?r="+nextRef.revision})).path,renamed);
 console.log("PASS exact upstream rename, retained edit, F1, preview, patch and safe conflict handling");
 // Many large files can share one source blob. A failed patch request
 // must leave the edited tree readable and allow smaller approved subsets.
 const seed="translations.js",locales=randomUUID();
 const template='export default "'+"Paper ".repeat(141047)+'";\n';
 await write(seed,template);
 generation=await scan();
 await acquire("import",{id:locales,entry:seed,requestId:randomUUID()});
 const copies=Array.from({length:64},(_,i)=>"regional/feed-"+i+".js");
 const batch=await author.call("edit_prototype_source",{id:locales,revision:"1",requestId:randomUUID(),
  operations:copies.map(path=>({op:"copy",fromId:locales,fromRevision:"1",fromPath:seed,path}))});
 const subset={id:locales,revision:batch.revision,generation,budgetBytes:1600};
 const small=await acquire("diff",{...subset,approvedPaths:copies.slice(0,9)});
 assert.ok(small.totalBytes>9*template.length && small.totalBytes<=8388608);
 for(const count of [10,64]){
  const rejected=await author.raw(name,{...subset,operation:"diff",approvedPaths:copies.slice(0,count)});
  assert.equal(rejected.isError,true);
  assert.match(rejected.content[0].text,/Select fewer changes/);
 }
 assert.deepEqual(await acquire("diff",{...subset,approvedPaths:copies.slice(0,9)}),small);
 console.log("PASS bounded multi-file export, large rejection and unchanged small retry");
 assert.ok(events.every(e=>e.id&&e.revision));
 console.log("PASS isolated acquisition, exact grants, retry, editable fixtures, library, F1, refresh, conflict preservation, Unicode patch, file creation, deletion, collision handling and git apply --check");
}finally{
 await Promise.all(clients.map(c=>c.close()));local.disable();remote.disable();core.stop();
 await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
