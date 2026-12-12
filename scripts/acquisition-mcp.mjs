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
 const ownId="acq-1234567890abcdefabcdef12";
 const originalPanel='export function Panel(){return <><button>Start</button><span data-architect-id="'+ownId+'">Ready</span></>}';
 await write("Panel.tsx",originalPanel);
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
 const panelButton=legacy.text.match(/<button data-architect-id="(acq-[0-9a-f]{24})">Start<\/button>/);
 assert.ok(panelButton);
 const extracted=legacy.text.replace("Panel()","Review()").replace("Start","Review")
  .replace('id="','id = "').replace("</>","<button data-architect-id=\"authored\">Confirm 🌱</button></>");
 const page=await read(design.revision,"index.html");
 design=await author.call("edit_prototype_source",{id,revision:design.revision,requestId:randomUUID(),operations:[
  {op:"put",path:extra,text:extracted},
  {op:"put",path:"index.html",text:page.text.replace("</main>",panelButton[0]+"</main>"),expectedHash:page.hash},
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
 assert.ok(additions.diff.includes(ownId)&&additions.diff.includes("<button>Review</button>"));
 assert.ok(!additions.diff.includes(panelButton[1]));
 assert.doesNotMatch(additions.diff,/private-study|Secret.ts|local experiment|index.html/);
 execFileSync("git",["apply","--check","-"],{input:additions.diff,cwd:root,windowsHide:true});
 // A moved annotation still belongs to the acquisition when the donor is outside the patch.
 for(const path of ["index.html",extra]){
  const single=await acquire("diff",{id,revision:design.revision,approvedPaths:[path],budgetBytes:16000});
  assert.equal(single.nextOffset,null);
  assert.ok(!single.diff.includes(panelButton[1]));
  assert.ok(single.diff.includes(path===extra?"<button>Review</button>":"<button>Start</button>"));
  execFileSync("git",["apply","--check","-"],{input:single.diff,cwd:root,windowsHide:true});
 }
 assert.equal((await read(design.revision,extra)).text,extracted);
 for(const path of ["Secret.ts","architect-fixture.js","architect-acquisition.json","architect-preview.json","missing.ts"]){
  const refused=await author.raw(name,{operation:"diff",id,revision:design.revision,approvedPaths:[path],generation});
  assert.equal(refused.isError,true,path);
 }
 assert.equal(await readFile(join(root,"Panel.tsx"),"utf8"),originalPanel);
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
 const another=randomUUID();
 await acquire("import",{id:another,requestId:randomUUID()});
 const prior={id:another,revision:"1"};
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
 const applied=await acquire("refresh",{...prior,planHash:moved.planHash,requestId:randomUUID()});
 assert.equal(applied.revision,"2");
 assert.match((await author.call("read_prototype_source",{...prior,path:"Panel.tsx"})).text,/Start/);
 assert.match((await author.call("read_prototype_source",{...prior,revision:"2",path:"Moved.tsx"})).text,/Start/);
 assert.ok(events.every(e=>e.id&&e.revision));
 console.log("PASS isolated acquisition, exact grants, retry, editable fixtures, library, F1, refresh, conflict preservation, Unicode patch, file creation, deletion, collision handling and git apply --check");
}finally{
 await Promise.all(clients.map(c=>c.close()));local.disable();remote.disable();core.stop();
 await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
