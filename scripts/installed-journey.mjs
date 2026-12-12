import assert from "node:assert/strict";
import {randomUUID, createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdir, mkdtemp, readFile, writeFile} from "node:fs/promises";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import {join} from "node:path";
import {_electron} from "playwright";
import storage from "../apps/desktop/storage.cjs";
import desktop from "./desktop-test.cjs";

const expected = JSON.parse(await readFile(".github/installed-journey.json", "utf8"));
assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
assert.equal(process.env.GITHUB_REF,"refs/heads/ci/installed-windows");
assert.equal(process.env.GITHUB_EVENT_NAME,"workflow_dispatch");
assert.equal(process.platform,"win32");
process.env.ARCHITECT_TEST_WINDOW_MODE="background";
const root = await mkdtemp(join(process.env.RUNNER_TEMP,"journey-"));
const dest=join(root,"Installed");
let installed;
async function install(expected){
const tag = "v"+expected.version+"-build."+expected.build;
// This run can queue while the pinned release is building. Only install
// after its workflow succeeds and the published asset digest is available.
if(expected.releaseRun){
  const api=async path=>{
    const r=await fetch("https://api.github.com/repos/danilo-aversa/architect/"+path,
      {headers:{"User-Agent":"Architect-installed-journey"},signal:AbortSignal.timeout(20000)});
    assert.equal(r.status,200,path);
    return r.json();
  };
  for(let i=0;i<20;i++){
    const run=await api("actions/runs/"+expected.releaseRun);
    assert.equal(run.head_sha,expected.commit);
    assert.equal(run.head_branch,"main");
    assert.equal(String(run.run_number),expected.build);
    if(run.status==="completed"){
      assert.equal(run.conclusion,"success");
      break;
    }
    assert.ok(i<19,"Waiting for release exceeded the time limit");
    await new Promise(resolve=>setTimeout(resolve,30000));
  }
  const release=await api("releases/tags/"+tag);
  assert.equal(release.draft,false);
  assert.equal(release.target_commitish,expected.commit);
  const asset=release.assets.find(item=>item.name==="Architect-Windows-x64.exe");
  assert.match(asset.digest,/^sha256:[a-f0-9]{64}$/);
  expected.sha256=asset.digest.slice(7);
}
async function download(asset) {
  const response=await fetch("https://github.com/danilo-aversa/architect/releases/download/"+tag+"/"+asset,
    {signal:AbortSignal.timeout(60000)});
  assert.equal(response.status,200,asset);
  return Buffer.from(await response.arrayBuffer());
}
const exe="Architect-Windows-x64.exe";
assert.equal((await download("source-commit.txt")).toString().trim(),expected.commit);
assert.equal((await download("SHA256SUMS.txt")).toString().trim(),expected.sha256+"  "+exe);
const bytes=await download(exe);
assert.equal(createHash("sha256").update(bytes).digest("hex"),expected.sha256);
console.log("Verified Windows installer",tag,expected.commit,expected.sha256);
const setup=join(root,tag+".exe");
await writeFile(setup,bytes,{flag:"wx"});
execFileSync(setup,["/S","/D="+dest],{windowsHide:true,timeout:60000});
installed=expected;
}
await install(expected.previous??expected);
const executablePath = join(dest, "Architect.exe");
const file = join(root,"Beacon.sqlite");
const projectName = "Beacon dispatch service";
let app, page;
async function start(name, create=true, dataPath, requestedWorkspace, inspectSelection=false) {
  const locator = join(root, name + ".json");
  const config = storage.defaults(join(root,name));
  if(dataPath) config.paths.data=dataPath;
  if (create) storage.saveConfig(locator,storage.ensureDirs(config),{create:true});
  const args=requestedWorkspace?["--architect-open-workspace="+requestedWorkspace]:[];
  app = await _electron.launch({executablePath,args,env:desktop.desktopTestEnvironment({locator})});
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByText("Online",{exact:true}).waitFor();
  const identity = await app.evaluate(({app},legacy) => {
    const fs = process.getBuiltinModule("fs");
    if(legacy){
      const source=fs.readFileSync(app.getAppPath()+"/apps/desktop/main.cjs","utf8").replaceAll("\r\n","\n");
      const mainBlob=process.getBuiltinModule("crypto").createHash("sha256").update("blob "+Buffer.byteLength(source)+"\0").update(source).digest("hex");
      return {path:process.execPath,packaged:app.isPackaged,version:app.getVersion(),mainBlob};
    }
    const build = JSON.parse(fs.readFileSync(app.getAppPath()+"/build/lab-build.json","utf8"));
    return {path:process.execPath, packaged:app.isPackaged, version:app.getVersion(), ...build};
  },!!installed.mainBlob);
  console.log("Running",JSON.stringify(identity));
  if(installed.mainBlob){
    assert.equal(installed.build,"115");
    assert.deepEqual(identity,{path:executablePath,packaged:true,version:installed.version,mainBlob:installed.mainBlob});
  }else assert.deepEqual(identity,{path:executablePath,packaged:true,version:installed.version,build:installed.build,commit:installed.commit});
  if(!inspectSelection)assert.equal(await page.evaluate(()=>window.architect.dataPath()),config.paths.data);
}
const call = (method,params={})=>page.evaluate(([m,p])=>window.architect.call(m,p),[method,params]);
const importFile = async () => {
  await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},file);
  return page.evaluate(()=>window.architect.importPortableProject());
};
async function repositoryJourney() {
  const {default:ts}=await import("typescript");
  const source=join(root,"web");
  await mkdir(source);
  const files=new Map();
  for(const extension of ["ts","tsx"]) {
    for(const [name,condition] of [["dense","dim?.5:1"],["spaced","dim ? .5 : 1"],["zero","dim?0.5:1"]]) {
      const file=name+"."+extension;
      const expr=extension==="ts"?condition:"<div style={{opacity:"+condition+"}} />";
      const code="export function opacity(dim:boolean){return "+expr+"}";
      assert.equal(ts.createSourceFile(file,code,ts.ScriptTarget.Latest).parseDiagnostics.length,0);
      files.set(file,code);
      await writeFile(join(source,file),code);
    }
  }
  console.log("TypeScript",ts.version,"parsed all six fixture files");
  await start("index");
  const {id:projectId}=await call("project.create",{name:"Fleet map UI",root:source});
  async function inspect(label,full) {
    await call("repository.scan",{projectId,full});
    let status;
    for(let i=0;i<150;i++){
      status=await call("repository.status",{projectId});
      if(status.status!=="scanning")break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.equal(status.status,"ready");
    assert.equal(status.files,files.size);
    const {items}=await call("repository.semantic.search",{
      projectId,query:"opacity",kind:"symbols",matchMode:"exact",limit:8,generation:status.generation
    });
    const matches=items.map(item=>item.path).sort();
    console.log("Search",label,JSON.stringify({generation:status.generation,parser:status.parserVersion,
      incomplete:status.semanticPartialFiles,matches}));
    for(const {path,range} of items) {
      assert.equal(Buffer.from(files.get(path)).subarray(range.startByte,range.endByte).toString(),"opacity");
    }
    return matches;
  }
  const initial=await inspect("compact",true);
  await app.close();
  await start("index",false);
  const warm=await inspect("after restart",false);
  assert.deepEqual(warm,initial);
  for(const [path,code] of files) {
    if(!path.startsWith("dense."))continue;
    const updated=code.replace("dim?.5:1","dim ? .5 : 1");
    await writeFile(join(source,path),updated);
  }
  const control=await inspect("whitespace change",false);
  assert.deepEqual(control,[...files.keys()].sort());
  for(const [path,code] of files)if(path.startsWith("dense."))await writeFile(join(source,path),code);
  const reverted=await inspect("compact restored",true);
  assert.deepEqual(reverted,initial);
  assert.deepEqual(initial,control,"Valid compact conditionals must preserve all declarations");
  console.log("PASS exact symbol matches, restart, incremental edit, full rescan and UTF-8 byte ranges");
  await checkMcp(projectId,initial);
  await checkBackup(projectId);
}
async function checkMcp(projectId,paths){
  const {ready,scopeId}=await call("repository.share.info",{projectId});
  assert.equal(ready,true);
  const grant=await page.evaluate(async({projectId,scopeId})=>{
    await window.architect.mcpSelectProject(projectId);
    return window.architect.mcpEnable(projectId,false,{repositoryScope:scopeId},"local");
  },{projectId,scopeId});
  assert.equal(grant.repositoryShared,true);
  const executable=join(dest,"resources","core","architect-mcp.exe");
  for(let session=1;session<=2;session++){
    const bridge=openPrototypeMcp(executable,grant.configPath);
    try {
      await bridge.start();
      assert.equal((await bridge.call("project_overview",{})).projectId,projectId);
      const overview=await bridge.call("repository_overview",{});
      assert.equal(overview.incompleteSyntaxFiles,0);
      const found=[];
      let offset=0;
      do {
        const reply=await bridge.call("search_repository",{
          kind:"symbols",query:"opacity",matchMode:"exact",limit:2,offset,
          generation:overview.generation,budgetBytes:4096
        });
        for(const hit of reply.items){
          const bytes=await bridge.call("read_source",{path:hit.path,hash:hit.hash,generation:overview.generation,
            startByte:hit.range.startByte,endByte:hit.range.endByte});
          assert.equal(bytes.text,"opacity");
          found.push(hit.path);
        }
        assert.ok(reply.nextOffset==null || (reply.nextOffset>offset && reply.nextOffset<paths.length));
        offset=reply.nextOffset;
      }while(offset!=null);
      assert.deepEqual(found.sort(),paths);
      console.log("PASS installed MCP session",session,"matched",found.length,"symbols and original source spans");
    } finally {await bridge.close();}
  }
  await page.evaluate(()=>window.architect.mcpDisable("local"));
}
async function checkBackup(projectId){
  const key={projectId,id:randomUUID()};
  const note={...key,title:"Map shading",kind:"Decision",visibility:"AI",provenance:"Declared",
    body:"Show vehicles at 50% brightness during dispatch.",summary:"Fleet mode",revision:null};
  const first=await call("note.save",note);
  const {resumeCursor}=await call("context.overview",{projectId});
  assert.ok(resumeCursor);
  const backup=join(root,"fleet-backup.sqlite"), restored=join(root,"recovered");
  await mkdir(restored);
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},backup);
  const receipt=await page.evaluate(()=>window.architect.backup());
  assert.ok(receipt.saved);
  const revised=await call("note.save",{...note,revision:first.revision,body:"Dim to 30% after the review."});
  await assert.rejects(page.evaluate(()=>window.architect.backup()),/new backup filename|never overwritten/i);
  await app.evaluate(({dialog},paths)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[paths.shift()]});
  },[backup,restored,backup,restored]);
  const result=await page.evaluate(()=>window.architect.restoreCopy());
  assert.ok(result.restored);
  await assert.rejects(page.evaluate(()=>window.architect.restoreCopy()),/empty directory|not overwritten/i);
  assert.equal((await call("note.get",key)).body,revised.body);
  await app.close();
  await start("recovery",true,restored);
  assert.equal((await call("note.get",key)).body,note.body);
  await assert.rejects(call("context.changes",{projectId,since:resumeCursor}),/cursor belongs|restart with since/i);
  const independent=await call("note.save",{...note,revision:first.revision,body:"Keep the legacy brightness."});
  assert.equal(independent.revision,revised.revision);
  await app.close();
  await start("index",false);
  assert.equal((await call("note.get",key)).body,revised.body);
  await call("context.changes",{projectId,since:resumeCursor});
  console.log("PASS backup isolation, original and restored revisions diverged safely, stale cursor refused");
}
async function blocksJourney(){
  await start("road");
  const {id:projectId}=await call("project.create",{name:"Fleet capacity planning",root:null});
  const source=join(dest,"resources","core","architect-mcp.exe");
  async function connect(){
    const config=await page.evaluate(async p=>{
      await window.architect.mcpSelectProject(p);
      return (await window.architect.mcpEnable(p,true,{},"local")).configPath;
    },projectId);
    return async()=>{
      const peer=openPrototypeMcp(source,config);
      await peer.start();
      assert.equal((await peer.call("project_overview",{})).projectId,projectId);
      return peer;
    };
  }
  const id=randomUUID(),rowId=randomUUID(),columnId=randomUUID(),path="index.html";
  const quote="Livraisons à Lyon 🚚";
  const html=n=>"<main>"+quote+" <output>"+n+"</output></main>";
  const table={id:randomUUID(),op:"put",kind:"table",title:"Depot capacity",summary:"Vans per shift",
    afterText:quote,payload:{columns:[{id:randomUUID(),title:"Depot",type:"text"},{id:columnId,title:"Vans",type:"number"}],
    rows:[{id:rowId,cells:["007",0]},{id:randomUUID(),cells:["008",12]}]}};
  const widget={id:randomUUID(),op:"put",kind:"interactive",title:"Capacity board",summary:"Vans available today",
    payload:{manifest:{kind:"web-static",entry:path},operations:[{op:"put",path,text:html(0)}]}};
  const request={id,title:"Peak capacity",kind:"Decision",provenance:"Declared",body:quote+"\n\nUse the dispatch limit.",
    summary:"Coordinate with the depot",blockEdits:[widget,table]};
  const check=async(client,revision,n)=>{
    const data=await client.call("read_content_blocks",{id,revision,blockId:table.id,view:"data",
      rowMatch:{columnTitle:"Depot",value:"007"},columnTitles:["Vans"]});
    assert.deepEqual(data.items[0].payload.rows[0].cells,[n]);
    const file=await client.call("read_content_blocks",{id,revision,blockId:widget.id,blockRevision:revision,view:"source",path});
    assert.equal(file.source.text,html(n));
    return file.source.hash;
  };
  const make=await connect(),clients=await Promise.all([make(),make()]);
  let winning;
  try{
    const receipt=await clients[0].call("create_knowledge",request);
    assert.deepEqual(receipt.blocks.map(b=>b.id),[table.id,widget.id]);
    assert.deepEqual(await clients[1].call("create_knowledge",request),receipt);
    const hash=await check(clients[1],"1",0);
    const modify=(n,expectedHash)=>({id,revision:"1",patch:{blockEdits:[
      {op:"setCell",id:table.id,blockRevision:"1",rowId,columnId,value:n},
      {op:"editSource",id:widget.id,blockRevision:"1",operations:[{op:"patch",path,expectedHash,
        startByte:0,endByte:Buffer.byteLength(html(0)),text:html(n)}]}
    ]}});
    assert.equal((await clients[0].raw("update_knowledge",modify(4,"0".repeat(64)))).isError,true);
    assert.equal((await call("note.get",{projectId,id})).revision,"1");
    assert.equal(await check(clients[1],"1",0),hash);
    const attempts=await Promise.all(clients.map((client,i)=>client.raw("update_knowledge",modify(i+8,hash))));
    assert.equal(attempts.filter(x=>!x.isError).length,1,JSON.stringify(attempts));
    winning=8+attempts.findIndex(x=>!x.isError);
    console.log("PASS mixed creation and replay, atomic failure, two competing clients. Accepted",winning);
  }finally{await Promise.all(clients.map(c=>c.close()));}
  const launcher=app.process();
  const info=await app.evaluate(({app},exe)=>{
    if(!app.isPackaged||process.execPath!==exe||process.env.RUNNER_ENVIRONMENT!=="github-hosted"||
       process.env.ARCHITECT_TEST_WINDOW_MODE!=="background")throw Error("Expected isolated installed test app");
    const metrics=app.getAppMetrics().map(({type,pid})=>({type,pid}));
    setTimeout(()=>process.kill(process.pid,"SIGKILL"),150);
    return {pid:process.pid,metrics};
  },executablePath);
  console.log("Launch handle",launcher.pid,"installed main",info.pid,"app processes",JSON.stringify(info.metrics));
  const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==="ESRCH")return false;throw error;}};
  for(let i=0;i<150&&alive(info.pid);i++)await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(alive(info.pid),false);
  const remaining=()=>info.metrics.filter(proc=>alive(proc.pid));
  console.log("Verified installed main process exit. Remaining",JSON.stringify(remaining()));
  app=null;
  const began=Date.now();
  try{
    await start("road",false);
    console.log("Immediate relaunch after forced exit succeeded",Date.now()-began,"ms");
  }catch(error){
    console.log("Immediate relaunch after forced exit failed",Date.now()-began,"ms",String(error).split("\n")[0]);
    if(app)throw error;
    await new Promise(resolve=>setTimeout(resolve,3000));
    await start("road",false);
    console.log("Second launch after forced exit succeeded",Date.now()-began,"ms",JSON.stringify(remaining()));
  }
  async function verify(label){
    const reader=await (await connect())();
    try{
      assert.equal((await call("note.get",{projectId,id})).revision,"2");
      await check(reader,"1",0);
      await check(reader,"2",winning);
      const hits=await reader.call("read_content_blocks",{query:"Depot capacity"});
      assert.ok(hits.items.some(item=>item.parentId===id&&item.id===table.id));
      console.log("PASS",label,"table and interactive source match in both revisions, block search finds the correct parent");
    }finally{await reader.close();}
  }
  await verify("after abrupt process exit");
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  const receipt=await page.evaluate(p=>window.architect.exportPortableProject(p),projectId);
  assert.equal(receipt.counts.content_block_versions,4);
  await app.close();
  await start("arrivals");
  assert.equal((await importFile()).project.id,projectId);
  await app.close();
  await start("arrivals",false);
  await verify("after transfer and restart");
}
async function migrationJourney(){
  const backup=join(root,"legacy.sqlite");
  const saveTo=path=>app.evaluate(({dialog},p)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:p});},path);
  const schema=async path=>(await readFile(path)).readUInt32BE(60);
  const digest=async path=>createHash("sha256").update(await readFile(path)).digest("hex");
  await start("legacy");
  const {id:projectId}=await call("project.create",{name:"Dispatch handover",root:null});
  const note={projectId,id:randomUUID(),title:"Morning cutoff",kind:"Decision",visibility:"AI",provenance:"Declared",
    summary:"Train to Milan",body:"Arrivée à 07:10 🚉",revision:null};
  await call("note.save",note);
  const revised={...note,revision:"1",body:"Arrivée à 07:45 🚉"};
  await call("note.save",revised);
  const work={projectId,id:randomUUID(),requestId:randomUUID(),title:"Migrate the timetable",objective:"Preserve all routes",
    status:"In progress",nextAction:"Restore the ledger, then verify the station list. Follow the decision "+note.id+" r2",
    priority:"High",area:"Timetable",links:"",owner:"Dispatch"};
  const first=await call("work.save",work);
  assert.equal(first.workId,"W-0001");
  const old=await call("work.save",{...work,id:randomUUID(),requestId:randomUUID(),title:"Old route",status:"Archived"});
  assert.equal(old.workId,"W-0002");
  const entity={projectId,id:randomUUID(),name:"Scheduling API",kind:"Component",status:"Implemented",description:"Routes",model:{}};
  await call("architecture.save",entity);
  await call("architecture.map.layout",{projectId,layoutRevision:"0",changes:[{id:entity.id,x:-192,y:450}]});
  await saveTo(backup);
  assert.equal((await page.evaluate(()=>window.architect.backup())).schemaVersion,20);
  await saveTo(file);
  const portable=await page.evaluate(p=>window.architect.exportPortableProject(p),projectId);
  assert.equal(portable.counts.work_items,2);
  assert.equal(portable.counts.note_history,2);
  const before=await Promise.all([digest(file),digest(backup)]);
  const db=join(await page.evaluate(()=>window.architect.dataPath()),"architect.sqlite");
  await app.close();
  assert.equal(await schema(file),20);
  assert.equal(await schema(db),20);
  console.log("Created schema 20 workspace, portable package and backup from verified 115");
  await install(expected);
  async function check(mode){
    const key={projectId,id:note.id};
    assert.equal((await call("note.get",key)).body,revised.body);
    assert.equal((await call("note.revision",{...key,revision:"1"})).body,note.body);
    assert.equal((await call("work.get",{projectId,id:first.id})).nextAction,work.nextAction);
    assert.equal((await call("work.get",{projectId,id:old.id})).status,"Archived");
    const graph=await call("architecture.map",{projectId});
    assert.equal(graph.nodes[0].id,entity.id);
    assert.deepEqual([graph.nodes[0].x,graph.nodes[0].y],[-192,450]);
    const created=await call("work.save",{...work,id:randomUUID(),requestId:randomUUID(),title:mode});
    assert.equal(created.workId,"W-0003");
    await call("note.save",{...revised,revision:"2",body:mode+" verified 🚉"});
    console.log("PASS schema migration",mode,"revision history, archived work and next ID, map position");
  }
  await start("legacy",false);
  await check("In-place");
  await app.close();
  assert.equal(await schema(db),25);
  await start("carry");
  assert.equal((await importFile()).project.id,projectId);
  await check("Package");
  const restored=join(root,"restore");
  await mkdir(restored);
  await app.evaluate(({dialog},paths)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[paths.shift()]});},[backup,restored]);
  assert.ok((await page.evaluate(()=>window.architect.restoreCopy())).restored);
  await app.close();
  await start("restored",true,restored);
  await check("Backup");
  await app.close();
  for(const [name,mode] of [["legacy","In-place"],["carry","Package"],["restored","Backup"]]){
    await start(name,false,name==="restored"?restored:undefined);
    assert.equal((await call("note.get",{projectId,id:note.id})).body,mode+" verified 🚉");
    const tasks=await call("work.list",{projectId});
    assert.equal(tasks.items.length,3);
    assert.equal(tasks.items.find(w=>w.workId==="W-0003").title,mode);
    if(name!=="restored")await app.close();
  }
  assert.deepEqual(await Promise.all([digest(file),digest(backup)]),before);
  console.log("PASS three independent schema 25 histories after restart, original package and backup digests unchanged");
}
async function routesJourney(){
  const folder=join(root,"regional");
  await mkdir(folder);
  await writeFile(join(folder,"index.html"),'<!doctype html><html><body><h1>Depot report</h1><a href="summary.html?lang=fr">France</a> <a href="summary.html?lang=it">Italy</a></body></html>');
  const report='<!doctype html><html><body><h1 id="heading">Regional report</h1><nav></nav><script>'+
    'const language=new URLSearchParams(location.search).get("lang");'+
    'for(const page of ["ledger","sales"]){let link=document.createElement("a");link.href="#/"+page;link.textContent=page;link.style.display="block";document.querySelector("nav").append(link)}'+
    'document.getElementById("heading").textContent=language+" "+location.hash;</script></body></html>';
  await writeFile(join(folder,"summary.html"),report);
  await start("regional");
  const button = name=>page.getByRole("button",{name,exact:true}).first();
  const projectName="Depots – Milano";
  await button("Select project").click();
  await page.getByRole("menuitem",{name:"New project",exact:true}).click();
  await page.getByRole("textbox",{name:"Project name",exact:true}).fill(projectName);
  await button("Create project").click();
  await button("Select project").filter({hasText:projectName}).waitFor();
  const projectId=(await call("project.list")).items[0].id;
  await call("project.update",{projectId,root:folder,name:projectName});
  await call("repository.scan",{projectId,full:true});
  for(let i=0;i<200;i++){
    if((await call("repository.status",{projectId})).status==="ready")break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const {scopeId}=await call("repository.share.info",{projectId});
  const exe=join(dest,"resources","core","architect-mcp.exe");
  const id=randomUUID(),name="Regional statements";
  const config=await page.evaluate(async({projectId,scopeId})=>
    (await window.architect.mcpEnable(projectId,false,{architectureShared:true,architectureWrite:true,repositoryScope:scopeId,uiLab:true},"local")).configPath,{projectId,scopeId});
  let client=openPrototypeMcp(exe,config);
  const preview=(revision,more={})=>client.call("ui_source_preview",{id,revision,operation:"inspect",theme:"light",viewport:"390x844",...more});
  const chosen=[];
  let revision;
  try{
    await client.start();
    for(const budgetBytes of [512,1024,4096]){
      const raw=await client.raw("project_overview",{budgetBytes});
      assert.ok(!raw.isError,JSON.stringify(raw));
      const size=Buffer.byteLength(raw.content[0].text);
      const overview=JSON.parse(raw.content[0].text);
      console.log("Project identity",budgetBytes,size,overview.projectId,overview.lab?.application?.build);
      assert.equal(overview.projectId,projectId);
      if(budgetBytes===4096||overview.lab?.application){
        assert.equal(overview.lab.application.build,expected.build);
        assert.equal(overview.lab.application.commit,expected.commit);
      }
      assert.ok(size<=budgetBytes);
    }
    const {generation}=await client.call("repository_overview",{});
    const result=await client.call("acquire_prototype",{operation:"import",entry:"index.html",generation,id,requestId:randomUUID(),name});
    revision=result.revision;
    const available=(await preview(revision,{operation:"status"})).scenarios.items;
    console.log("Regional profiles before edits",JSON.stringify(available));
    for(const lang of ["fr","it"]){
      const params={acquiredPage:"summary.html",acquiredQuery:"lang="+lang};
      const found=(await preview(revision,{parameters:params,discover:{routes:true}})).discover;
      console.log("Regional routes",lang,JSON.stringify(found.items));
      assert.equal(found.total,2);
      for(const proposal of found.items){
        assert.equal(proposal.parameters.acquiredPage,params.acquiredPage);
        assert.equal(proposal.parameters.acquiredQuery,params.acquiredQuery);
        chosen.push(proposal);
      }
      const updated=await client.call("edit_prototype_source",found.edit);
      revision=updated.revision;
      assert.equal((await preview(revision,{parameters:params,discover:{routes:true}})).discover.total,0);
    }
    assert.equal(new Set(chosen.map(item=>item.id)).size,4);
  }finally{await client.close();}
  await app.close();
  await start("regional",false);
  await button("Lab").click();
  await button(name).click();
  const viewer=page.getByLabel("Design presentation",{exact:true});
  const selector=viewer.getByRole("combobox",{name:"Design scenario"});
  const guest=viewer.locator("webview");
  await selector.waitFor();
  const labels=[];
  for(const item of chosen){
    labels.push(await selector.locator("option").evaluateAll((opts,id)=>opts.find(option=>option.value===id)?.textContent,item.id));
    await selector.selectOption(item.id);
    const expected=item.parameters.acquiredQuery.slice(5)+" "+item.parameters.acquiredHash;
    let actual;
    for(let i=0;i<100;i++){
      try{
        const guestId=await guest.evaluate(el=>el.getWebContentsId());
        actual=await app.evaluate(({webContents},id)=>webContents.fromId(id).executeJavaScript('document.getElementById("heading")?.textContent'),guestId);
        if(actual===expected)break;
      }catch{}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    console.log("Regional selection",labels.at(-1),actual);
    assert.equal(actual,expected);
  }
  assert.equal(await readFile(join(folder,"summary.html"),"utf8"),report);
  console.log("PASS four profiles replayed correct language and page after restart");
  assert.equal(new Set(labels).size,4,"Different locale choices should be distinguishable in the scenario selector");
  assert.deepEqual(labels,chosen.map(({parameters:p})=>p.acquiredPage+"?"+p.acquiredQuery+p.acquiredHash));
  console.log("PASS regional selector labels",JSON.stringify(labels));
}
async function interruptedImportJourney(){
  const {stat}=await import("node:fs/promises");
  await start("origin");
  const {id:projectId}=await call("project.create",{name:"Fleet ledger 2026",root:null});
  const total=480;
  const repeated="Paris → Rouen 🚚 08:15\n".repeat(900);
  const started=Date.now();
  const ids=await page.evaluate(async({projectId,total,repeated})=>{
    const ids=[];
    for(let i=0;i<total;i++){
      const id=crypto.randomUUID();
      const saved=await window.architect.call("note.save",{projectId,id,revision:null,title:"Ledger docket "+i,
        summary:"Shift "+(i%6),body:i+"\n"+repeated+"Fin "+i,kind:"Note",provenance:"Observed",visibility:"Local"});
      if(saved.id!==id)throw Error("Docket not saved");
      ids.push(id);
    }
    return ids;
  },{projectId,total,repeated});
  console.log("Created",ids.length,"dockets in ms",Date.now()-started);
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  const exported=await page.evaluate(p=>window.architect.exportPortableProject(p),projectId);
  assert.equal(exported.counts.notes,total);
  assert.equal(exported.counts.note_history,total);
  assert.ok(exported.bytes>10000000);
  const digest=async()=>createHash("sha256").update(await readFile(file)).digest("hex");
  const before=await digest();
  console.log("Published package bytes",exported.bytes,"digest",before);
  await app.close();
  await start("destination");
  const keep=await call("project.create",{name:"Existing fleet billing",root:null});
  const note={projectId:keep.id,id:randomUUID(),title:"Invoice total",summary:"Trip 7",body:"€ 1780.00",
    revision:null,kind:"Note",visibility:"Local",provenance:"Observed"};
  await call("note.save",note);
  const checkOther=async()=>{
    assert.equal((await call("note.get",{projectId:keep.id,id:note.id})).body,note.body);
    assert.deepEqual((await call("note.list",{projectId:keep.id})).items.map(item=>item.id),[note.id]);
  };
  const db=join(await page.evaluate(()=>window.architect.dataPath()),"architect.sqlite");
  const wal=db+"-wal";
  const {pid,parent}=await app.evaluate(()=>({pid:process.pid,parent:process.execPath}));
  assert.equal(parent,executablePath);
  assert.ok(Number.isInteger(pid)&&pid>0);
  const query="Get-CimInstance Win32_Process -Filter \"ParentProcessId="+pid+" AND Name='architect-core.exe'\" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress";
  const child=JSON.parse(execFileSync("pwsh.exe",["-NoLogo","-NoProfile","-NonInteractive","-Command",query],{windowsHide:true,encoding:"utf8"}));
  assert.equal(child.ParentProcessId,pid);
  assert.equal(child.ExecutablePath.toLowerCase(),join(dest,"resources","core","architect-core.exe").toLowerCase());
  assert.ok(child.CommandLine.toLowerCase().includes(db.toLowerCase()));
  assert.ok(Number.isInteger(child.ProcessId)&&child.ProcessId>0);
  const size=(await stat(wal)).size;
  let received=false;
  const pending=importFile().then(result=>({result}),error=>({error:error.message})).finally(()=>{received=true;});
  let killed=false;
  const begin=Date.now();
  while(!received&&Date.now()-begin<45000){
    const current=(await stat(wal)).size;
    if(current>size+256*1024){
      assert.equal(process.kill(child.ProcessId,"SIGKILL"),true);
      killed=true;
      console.log("Interrupted import after WAL growth",current-size,"bytes, elapsed ms",Date.now()-begin);
      break;
    }
    await new Promise(resolve=>setTimeout(resolve,2));
  }
  const outcome=await pending;
  assert.ok(killed,"No observed interruption during WAL growth");
  assert.match(outcome.error,/stopped|closed|unavailable/i);
  await app.close();
  await start("destination",false);
  await checkOther();
  assert.deepEqual((await call("project.list")).items.map(p=>p.id),[keep.id]);
  assert.equal(await digest(),before);
  console.log("PASS no partial project after interruption, prior project intact, package unchanged");
  const recovered=await importFile();
  assert.equal(recovered.project.id,projectId);
  assert.equal(recovered.counts.notes,total);
  await app.close();
  await start("destination",false);
  await checkOther();
  const found=[];
  for(let offset=0;offset!==null;){
    const reply=await call("note.list",{projectId,query:"Ledger docket",limit:100,offset});
    found.push(...reply.items.map(item=>item.id));
    offset=reply.nextOffset;
  }
  assert.deepEqual(found.sort(),[...ids].sort());
  await page.evaluate(async({projectId,ids,repeated})=>{
    for(const [i,id] of ids.entries()){
      const record=await window.architect.call("note.get",{projectId,id});
      if(record.body!==i+"\n"+repeated+"Fin "+i||record.revision!=="1")throw Error("Changed ledger entry "+i);
    }
  },{projectId,ids,repeated});
  await assert.rejects(importFile(),/already exists/i);
  console.log("PASS retry import and restart, all",total,"IDs and full texts preserved, duplicate refused");
}
async function scopeJourney(){
  await start("scopes");
  const title="Shift change for the south depot";
  const first=(await call("project.create",{name:"Dispatch",root:null})).id;
  const second=(await call("project.create",{name:"Receiving",root:null})).id;
  const draft={title,id:randomUUID(),kind:"Note",provenance:"Declared",summary:"Outgoing shift",
    body:"Current schedule\n"+"Łódź 南駅. ".repeat(450)+"\n"+title+" retained history. CLOSED731 🚚"};
  const privateItem={...draft,id:randomUUID(),projectId:first,visibility:"Local",summary:"Private draft",body:"UNSHARED421",revision:null};
  await call("note.save",privateItem);
  const partner={...privateItem,id:randomUUID(),projectId:second,visibility:"AI",summary:"Incoming shift",body:"INCOMING987"};
  await call("note.save",partner);
  const select=id=>page.evaluate(id=>window.architect.mcpSelectProject(id),id);
  const grant=(id,mode,write)=>page.evaluate(async({id,mode,write})=>
    (await window.architect.mcpEnable(id,write,{remoteAcknowledged:mode==="remote"},mode)).configPath,{id,mode,write});
  const clients=[];
  async function connect(path){
    const peer=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),path);
    clients.push(peer);
    await peer.start();
    return peer;
  }
  const overview=async(peer,id)=>assert.equal((await peer.call("project_overview",{})).projectId,id);
  const failed=async(peer,name,args)=>assert.equal((await peer.raw(name,args)).isError,true,name);
  const exact=async(peer,id)=>{
    const matches=await peer.call("search_knowledge",{query:title});
    assert.deepEqual(matches.items.map(item=>item.id),[id]);
    const hit=matches.items[0];
    assert.equal(hit.bodyOffset,undefined);
    assert.ok(!hit.excerpt);
  };
  await select(first);
  const localPath=await grant(first,"local",true),remotePath=await grant(first,"remote",false);
  assert.notEqual(localPath,remotePath);
  try{
    const writer=await connect(localPath),reader=await connect(remotePath);
    await overview(writer,first);await overview(reader,first);
    const {id,revision}=await writer.call("create_knowledge",draft);
    for(const peer of [writer,reader]){
      await exact(peer,id);
      const passage=(await peer.call("search_knowledge",{query:"CLOSED731"})).items[0];
      assert.equal(passage.id,id);
      assert.ok(passage.bodyOffset>4000);
      assert.ok(Buffer.from(draft.body).subarray(passage.bodyOffset).toString().includes("CLOSED731"));
      await failed(peer,"get_knowledge",{id,bodyOffset:-1});
      const tail=await peer.call("get_knowledge",{id,revision,bodyOffset:-1,field:"body",budgetBytes:650});
      assert.equal(tail.value,"🚚");assert.equal(tail.bodyOffset,Buffer.byteLength(draft.body)-4);
      assert.equal(tail.nextOffset,null);
      await failed(peer,"get_knowledge",{id:privateItem.id,bodyOffset:0});
      await failed(peer,"get_knowledge",{id:partner.id,bodyOffset:0});
    }
    const change={id,revision,patch:{summary:"Accepted handoff"}};
    await reader.denied("update_knowledge",change);
    console.log("PASS Local and Remote broker exact title, matching passage, UTF-8 tail, read-only and project scope");
    await select(second);
    for(const peer of clients)await failed(peer,"search_knowledge",{query:title});
    assert.equal(await grant(second,"local",false),localPath);
    await failed(writer,"search_knowledge",{query:title});
    await overview(writer,second);
    await exact(writer,partner.id);
    await writer.denied("update_knowledge",{...change,id:partner.id});
    await failed(reader,"project_overview",{});
    await select(first);
    await failed(writer,"update_knowledge",change);
    await overview(writer,first);
    assert.equal((await writer.call("update_knowledge",change)).revision,"2");
    await overview(reader,first);
    assert.equal((await reader.call("get_knowledge",{id,field:"summary"})).value,"Accepted handoff");
    await page.evaluate(()=>window.architect.mcpDisable("remote"));
    await failed(reader,"get_knowledge",{id,field:"summary"});
    await exact(writer,id);
    console.log("PASS same connected clients blocked on switch, overview refresh and independent remote revocation");
  }finally{await Promise.all(clients.map(client=>client.close()));}
  await app.close();
  await start("scopes",false);
  await select(first);
  const status=mode=>page.evaluate(mode=>window.architect.mcpStatus(mode),mode);
  assert.equal((await status("remote")).active,false);
  assert.equal((await status("local")).allowWrite,true);
  const one=await connect(localPath);
  try{
    await overview(one,first);
    await exact(one,draft.id);
    await select(second);
    assert.equal((await status("local")).allowWrite,false);
    await overview(one,second);
    await exact(one,partner.id);
    assert.equal((await call("note.get",{projectId:second,id:partner.id})).revision,"1");
    assert.equal((await call("note.get",{projectId:first,id:privateItem.id})).body,"UNSHARED421");
    console.log("PASS independent project permissions and private data after restart");
  }finally{await one.close();}
}
async function libraryJourney(){
  const folder=join(root,"allocation");
  await mkdir(join(folder,"zones"),{recursive:true});
  const path="Allocation.tsx";
  const text='import {useState} from "react";\n'+
    'const routes=import.meta.glob("./zones/*.ts",{eager:true,import:"default"});\n'+
    'export function Allocation(){const [count,setCount]=useState(0);'+
    'return <button onClick={()=>setCount(count+Object.keys(routes).length)}>Vans {count}</button>}';
  await writeFile(join(folder,path),text);
  for(const name of ["Lyon","Nice"])await writeFile(join(folder,"zones",name+".ts"),"export default "+JSON.stringify(name));
  await start("library");
  const {id:projectId}=await call("project.create",{name:"Depot control",root:folder});
  await call("repository.scan",{projectId,full:true});
  for(let i=0;i<200;i++){
    const status=await call("repository.status",{projectId});
    if(status.status==="ready")break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal((await call("repository.status",{projectId})).status,"ready");
  const {scopeId}=await call("repository.share.info",{projectId});
  const library=randomUUID(),consumer=randomUUID();
  let anchor,hash;
  async function connect(repositoryScope){
    const config=await page.evaluate(async({projectId,repositoryScope})=>{
      await window.architect.mcpSelectProject(projectId);
      return (await window.architect.mcpEnable(projectId,false,{architectureShared:true,architectureWrite:true,repositoryScope,uiLab:true},"local")).configPath;
    },{projectId,repositoryScope});
    const client=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),config);
    await client.start();
    assert.equal((await client.call("project_overview",{})).projectId,projectId);
    return client;
  }
  let client=await connect(scopeId);
  const read=(id,revision,path)=>client.call("read_prototype_source",{id,revision,path});
  async function exercise(id,revision,n,viewport){
    const shot=await client.call("ui_source_preview",{id,revision,operation:"capture",theme:"light",viewport,
      steps:[{action:"click",anchor}],element:{anchor}});
    assert.equal(shot.interactions[0].outcome,"pass");
    assert.equal(shot.element.text,"Vans "+n);
    console.log("Lab interaction",id===library?"library":"consumer",revision,viewport,shot.element.text);
  }
  try{
    const {generation}=await client.call("repository_overview",{});
    const result=await client.call("acquire_prototype",{operation:"publish",generation,id:library,entry:path,
      name:"Allocation",component:"Allocation",requestId:randomUUID()});
    assert.equal(result.source.component,true);
    const module=await read(library,"1",path);
    anchor=module.text.match(/<button data-architect-id="([^"]+)"/)[1];
    hash=(await read(library,"1")).rootHash;
    await exercise(library,"1",2,"850x580");
    await client.call("edit_prototype_source",{id:consumer,name:"Dispatch desk",key:"prototype.test."+consumer,requestId:randomUUID(),
      manifest:{kind:"web-module",entry:"main.tsx"},operations:[
        {op:"import",fromId:library,fromRevision:"1",into:"widgets"},
        {op:"put",path:"main.tsx",text:'import {createRoot} from "react-dom/client";import {Allocation} from "./widgets/Allocation";createRoot(document.getElementById("root")!).render(<Allocation/>);'}]});
    assert.equal((await read(consumer,"1")).manifest.libraryPins[0].rootHash,hash);
    const edit={id:library,revision:"1",requestId:randomUUID(),operations:[
      {op:"put",path,expectedHash:module.hash,text:module.text.replace("count+Object","count+3*Object")}]};
    const updated=await client.call("edit_prototype_source",edit);
    assert.equal(updated.revision,"2");
    assert.deepEqual(await client.call("edit_prototype_source",edit),updated);
    await exercise(library,"2",6,"390x844");
    await exercise(consumer,"1",2,"390x844");
    assert.equal(await readFile(join(folder,path),"utf8"),text);
  }finally{await client.close();}
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  assert.equal((await page.evaluate(p=>window.architect.exportPortableProject(p),projectId)).exported,true);
  await app.close();
  await start("depot");
  const transfer=await importFile();
  assert.equal(transfer.project.root,null);
  await app.close();
  await start("depot",false);
  client=await connect();
  try{
    assert.equal((await read(consumer,"1")).manifest.libraryPins[0].rootHash,hash);
    assert.equal((await read(library,"1")).rootHash,hash);
    await exercise(library,"1",2,"390x844");
    await exercise(library,"2",6,"850x580");
    await exercise(consumer,"1",2,"850x580");
    const ref=await client.call("resolve_prototype_element",{reference:"architect:element/"+consumer+"/"+anchor+"?r=1"});
    assert.equal(ref.path,"widgets/"+path);
    console.log("PASS acquired library, interactive versions, pinned consumer and source navigation after detached transfer");
  }finally{await client.close();}
}
async function graphJourney(){
  await start("graph");
  const button = name=>page.getByRole("button",{name,exact:true}).first();
  await button("Select project").click();
  await page.getByRole("menuitem",{name:"New project",exact:true}).click();
  await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Routes refactoring");
  await button("Create project").click();
  await button("Select project").filter({hasText:"Routes refactoring"}).waitFor();
  const projectId=(await call("project.list")).items[0].id;
  const ids=[randomUUID(),randomUUID(),randomUUID()];
  for(const [i,name] of ["Router","Planner","Rail freight"].entries()){
    await call("architecture.save",{projectId,id:ids[i],name,kind:"Component",status:"Implemented",description:"Routes",model:{}});
  }
  const connect=(from,to,relation)=>call("architecture.edge.create",{projectId,id:randomUUID(),
    fromId:ids[from],targetKind:"entity",targetId:ids[to],relation,rationale:"Dispatch dependency"});
  await connect(0,1,"contains");
  await connect(1,2,"contains");
  await assert.rejects(connect(2,0,"contains"),/cycle/i);
  const old=await connect(2,0,"depends-on");
  const map=()=>call("architecture.map",{projectId});
  const first=await call("architecture.map",{projectId,limit:2});
  const gesture={projectId,layoutRevision:first.layoutRevision,changes:[{id:ids[1],x:310,y:160,collapsed:true}]};
  await call("architecture.map.layout",gesture);
  await assert.rejects(call("architecture.map.layout",{...gesture,resetPositions:true}),/changed/i);
  await assert.rejects(call("architecture.map",{projectId,limit:2,offset:first.nextOffset,revision:first.revision}),/changed/i);
  const saved=await map();
  await assert.rejects(call("architecture.map.layout",{...gesture,layoutRevision:saved.layoutRevision,
    resetPositions:true,changes:[{id:ids[0],x:100}]}),/coordinates/i);
  assert.deepEqual(await map(),saved);
  console.log("PASS containment cycle rejection, dependency, stale layout, invalid gesture rollback and paged map invalidation");
  await button("Architecture").click();
  await page.getByRole("tablist",{name:"Architecture views"}).getByRole("tab",{name:"Records",exact:true}).click();
  await page.locator(".arch-list").getByRole("button",{name:/^Rail freight Component/}).click();
  const edit=button("Edit entity");
  await edit.or(page.getByRole("textbox",{name:"Architecture name",exact:true})).first().waitFor();
  if(await edit.isVisible())await edit.click();
  await button("Add relationship").click();
  await page.getByRole("combobox",{name:"Relationship type",exact:true}).selectOption("depends-on");
  await page.getByRole("textbox",{name:"Find relationship target"}).fill("Router");
  await page.locator(".arch-picker").getByRole("button",{name:/^Router Component/}).click();
  await button("Save relationship").click();
  const message=await page.getByRole("alert").first().innerText();
  console.log("Duplicate relationship alert",message);
  await desktop.confirmDesktopAction(page,()=>button("Cancel relationship").click(),true,/Discard unsaved relationship/);
  await button("Cancel relationship").waitFor({state:"hidden"});
  assert.deepEqual(await map(),saved);
  await call("architecture.edge.archive",{projectId,id:old.id,revision:"1"});
  const replacement=await connect(2,0,"depends-on");
  let restoreError="";
  try{await call("architecture.edge.restore",{projectId,id:old.id,revision:"2"});}
  catch(e){restoreError=e.message;}
  assert.ok(restoreError);
  console.log("Duplicate relationship restore",restoreError);
  await app.close();
  await start("graph",false);
  const restored=await map();
  assert.equal(restored.edgeCount,3);
  assert.deepEqual(restored.nodes,saved.nodes);
  assert.ok(restored.edges.some(e=>e.id===replacement.id));
  assert.ok(restored.edges.every(e=>e.id!==old.id));
  console.log("PASS relationship replacement, coordinates and collapse state after restart");
  assert.doesNotMatch(message+" "+restoreError,/UNIQUE constraint|architecture_edges|SQLITE/i);
  assert.equal(message,"Relationship already exists");
  assert.match(restoreError,/Relationship already exists/);
  console.log("PASS explicit relationship duplicate feedback in Records and restore");
}
async function registerJourney(){
  await start("fleet");
  const {id:projectId}=await call("project.create",{name:"Depot migration",root:null});
  const key={projectId,id:randomUUID()};
  const decision={...key,title:"Preserve external IDs",kind:"Decision",visibility:"Local",
    provenance:"Declared",summary:"Keep ticket IDs as text",body:"Plan 007 → 008 🚚",revision:null};
  await call("note.save",decision);
  await app.close();
  await install(expected);
  await start("fleet",false);
  assert.equal((await call("note.get",key)).body,decision.body);
  console.log("PASS in-place upgrade retained the existing project and Unicode migration plan");
  const source=join(root,"Fleet-data.xlsx");
  const data=await readFile("scripts/Fleet-data.xlsx");
  await writeFile(source,data);
  await app.evaluate(({dialog},path)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
    dialog.showMessageBox=async(_,options)=>{
      globalThis.preview=options.detail;
      return {response:1};
    };
  },source);
  const receipt=await page.evaluate(p=>window.architect.importRegister(p,"xlsx"),projectId);
  assert.match(await app.evaluate(()=>globalThis.preview),/Dispatch \(hidden\)/);
  assert.equal(receipt.registers.length,2);
  const registerId=receipt.register.id;
  const query=()=>call("register.query",{projectId,registerId});
  const state=await query();
  const [ticket,description,batch]=state.register.columns.map(col=>col.id);
  const edit={projectId,registerId,rowId:state.items[0].id,columnId:ticket,revision:"1",value:"DEP-007"};
  assert.equal(state.items[0].cells[ticket].value,"007");
  const changed=await call("register.cell.set",edit);
  assert.equal(changed.sourceLink,"https://example.test/tickets/007");
  await assert.rejects(call("register.cell.set",{...edit,value:"obsolete"}),/changed|revision|reload/i);
  const values=async label=>{
    const {items}=await query();
    assert.equal(items.length,3);
    const cells=items[0].cells;
    const result=[cells[description].value,cells[batch].value];
    console.log("Workbook text",label,JSON.stringify(result));
    assert.equal(cells[ticket].sourceLink,changed.sourceLink);
    assert.equal(cells[ticket].value,edit.value);
    assert.equal(items[2].cells[description].value,"Arrivée 🚚");
    assert.equal(items[2].cells[batch].value,"=1+2");
    const hidden=await call("register.query",{projectId,registerId:receipt.registers[1].id});
    assert.deepEqual(hidden.items.map(row=>row.cells[hidden.register.columns[0].id].value),["007","008"]);
    assert.equal((await call("note.get",key)).body,decision.body);
    return result;
  };
  const initial=await values("after import");
  await app.close();
  await start("fleet",false);
  assert.deepEqual(await values("after restart"),initial);
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  assert.equal((await page.evaluate(p=>window.architect.exportPortableProject(p),projectId)).exported,true);
  await app.close();
  await start("transfer");
  assert.equal((await importFile()).project.id,projectId);
  assert.deepEqual(await values("after transfer"),initial);
  console.log("PASS register history conflict, hidden sheet, formula, link, Unicode and sparse rows");
  assert.deepEqual(initial,["Stage A\r\nStage B","_x0041_"]);
  console.log("PASS exact XLSX text preserved through transfer");
}
async function decisionsJourney(){
  await start("policy");
  const {id:projectId}=await call("project.create",{name:"Dispatch policy service",root:null});
  const rows=Array.from({length:26},(_,i)=>({id:randomUUID(),projectId,title:"Cutoff "+i+" 🚉",summary:"Milano – départ "+i,
    body:"Iteration "+i,kind:"Decision",visibility:"AI",provenance:"Declared",revision:null}));
  const read=i=>call("note.get",{projectId,id:rows[i].id});
  const links=[];
  async function connect(i,j){
    const from=await read(i),to=await read(j);
    const req={projectId,id:from.id,successorId:to.id,linkId:randomUUID(),rationale:"LOCALREASON-"+i,
      revision:from.revision,successorRevision:to.revision};
    const linked=await call("decision.supersede",req);
    assert.deepEqual(await call("decision.supersede",req),linked);
    return linked.id;
  }
  for(const [i,row] of rows.entries()){
    await call("note.save",row);
    if(i>0)links.push(await connect(i-1,i));
  }
  await assert.rejects(connect(25,0),/cycle/i);
  let reader;
  async function begin(){
    const path=await page.evaluate(async p=>{
      await window.architect.mcpSelectProject(p);
      return (await window.architect.mcpEnable(p,false,{},"local")).configPath;
    },projectId);
    reader=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),path);
    await reader.start();
    assert.equal((await reader.call("project_overview",{})).projectId,projectId);
  }
  async function shared(name,params){
    const data=await reader.call(name,params);
    assert.doesNotMatch(JSON.stringify(data),/LOCALREASON|LOCALCORRECTION/);
    return data;
  }
  const pathPage=id=>shared("decision_links",{id,followSuccessors:true,limit:4,budgetBytes:850});
  async function checkPath(indices){
    const list=[];
    let id=rows[0].id,cursor;
    while(id){
      const part=await pathPage(id);
      assert.equal(part.id,id);
      cursor??=part.changeCursor;
      assert.equal(part.changeCursor,cursor);
      list.push(...part.successors.map(x=>x.id));
      assert.ok(list.length<=rows.length);
      id=part.nextFromId;
      if(id)assert.equal(id,part.successors.at(-1).id);
    }
    assert.deepEqual(list,indices.map(i=>rows[i].id));
    console.log("Decision chain",list.length,"cursor",cursor);
    return cursor;
  }
  const range=(end,start=1)=>Array.from({length:end-start+1},(_,i)=>start+i);
  const oldQuery={query:"Cutoff",hasVisibleSuccessor:true,limit:3,budgetBytes:1200};
  async function tips(indices){
    const result=await shared("search_knowledge",{query:"",hasVisibleSuccessor:false});
    assert.deepEqual(result.items.map(x=>x.id).sort(),indices.map(i=>rows[i].id).sort());
    assert.ok(!result.nextCursor);
  }
  const changeVisibility=async visibility=>call("note.save",{...rows[9],revision:(await read(9)).revision,visibility});
  const live=[...range(14),...range(25,22)];
  try{
    await begin();
    const cursor=await checkPath(range(25));
    const first=await shared("search_knowledge",oldQuery);
    assert.ok(first.nextCursor);
    await changeVisibility("Local");
    assert.equal((await reader.raw("search_knowledge",{...oldQuery,cursor:first.nextCursor})).isError,true);
    assert.notEqual(await checkPath(range(8)),cursor);
    await tips([8,25]);
    const immediate=await shared("decision_links",{id:rows[8].id});
    assert.ok(!JSON.stringify(immediate).includes(rows[9].id));
    assert.equal((await reader.raw("decision_links",{id:rows[9].id,followSuccessors:true})).isError,true);
    await changeVisibility("AI");
    await checkPath(range(25));
    const at=await read(6);
    await call("note.archive",{projectId,id:at.id,revision:at.revision});
    await checkPath(range(5));
    await tips([5,25]);
    await call("note.restore",{projectId,id:at.id,revision:(await read(6)).revision});
    const req={projectId,linkId:links[14],correction:"LOCALCORRECTION"};
    assert.deepEqual(await call("decision.correct",req),await call("decision.correct",req));
    await checkPath(range(14));
    await connect(14,22);
    await checkPath(live);
    await tips([25]);
    console.log("PASS decision visibility, archive, stale cursor, correction and re-link");
  }finally{await reader?.close();}
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  const receipt=await page.evaluate(p=>window.architect.exportPortableProject(p),projectId);
  assert.equal(receipt.counts.decision_links,26);
  await app.close();
  await start("policy-copy");
  assert.equal((await importFile()).project.id,projectId);
  await app.close();
  await start("policy-copy",false);
  try{
    await begin();
    await checkPath(live);
    const audit=await call("decision.links",{projectId,id:rows[14].id});
    assert.equal(audit.items.find(x=>x.id===links[14]).correction,"LOCALCORRECTION");
    const agent=await shared("decision_links",{id:rows[14].id});
    assert.equal(agent.items.length,3);
    assert.ok(agent.items.find(x=>x.id===links[14]).correctedAt);
    const ids=[];
    let next;
    do{
      const data=await shared("search_knowledge",{...oldQuery,cursor:next});
      ids.push(...data.items.map(x=>x.id));
      assert.ok(ids.length<=25);
      next=data.nextCursor;
    }while(next);
    assert.deepEqual(ids.sort(),rows.slice(0,25).map(r=>r.id).sort());
    console.log("PASS 26 links, local correction history, visible trail and all predecessor pages on transferred workspace after restart");
  }finally{await reader?.close();}
}
async function workReferenceJourney(){
  await start("handover");
  const {id:projectId}=await call("project.create",{name:"Depot overflow",root:null});
  const target=randomUUID(),other=randomUUID(),upper=target.toUpperCase();
  const work={projectId,title:"Review quay contracts",objective:"Reconcile manifests",area:"Logistics",status:"Open",
    nextAction:"Read W-0044 and "+upper,owner:"Dispatch",priority:"Normal",links:""};
  for(let i=1;i<=43;i++)await call("work.save",{...work,id:i===1?other:randomUUID(),requestId:randomUUID(),
    status:i%2?"Open":"Archived",title:work.title+" "+i});
  const chosen=await call("work.save",{...work,id:target,requestId:randomUUID(),nextAction:"Contrôler le quai 🚚",
    owner:"Élodie Martin",links:"Dépôt-026"});
  assert.equal(chosen.workId,"W-0044");
  const draft=await call("chat.create",{projectId,requestId:randomUUID(),id:randomUUID(),label:"Dock planner",
    role:"Maintainer",area:"Logistics",provider:"ChatGPT",link:""});
  await call("chat.reserve",{projectId,id:draft.id,revision:draft.revision,requestId:randomUUID(),
    conversationId:draft.conversationId,brief:"Update bay assignment",workIds:[target]});
  const access=async()=>{
    const [normal,worker]=await page.evaluate(async({projectId,workerSlotId,workerConversationId})=>{
      await window.architect.mcpSelectProject(projectId);
      const a=await window.architect.mcpEnable(projectId,false,{collaboration:true},"local");
      const b=await window.architect.workerEnable(projectId,{workerSlotId,workerConversationId},"local");
      return [a.configPath,b.configPath];
    },{projectId,workerSlotId:draft.id,workerConversationId:draft.conversationId});
    const clients=[normal,worker].map(path=>openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),path));
    for(const client of clients)await client.start();
    assert.equal((await clients[0].call("project_overview",{})).projectId,projectId);
    return clients;
  };
  const faults=[];
  async function check(stage){
    const [agent,worker]=await access();
    try{
      for(const query of [upper,"w-0044","Elodie Martin","controler","depot-026"]){
        const filter={query,limit:1,status:"Open"};
        const local=await call("work.list",{projectId,...filter});
        const picker=await call("architecture.target.search",{projectId,query,limit:1,targetKind:"work"});
        const list=await agent.call("list_work_items",filter);
        for(const view of [local,picker,list])assert.equal(view.items[0].id,target,query);
      }
      const paged=async fn=>{
        let offset=0;
        const ids=[];
        do{
          const data=await fn({query:upper,limit:6,offset});
          ids.push(...data.items.map(x=>x.id));
          assert.ok(ids.length<=44);
          offset=data.nextOffset;
        }while(offset!=null);
        return ids;
      };
      const api=await paged(args=>agent.call("list_work_items",{...args,status:"Open",budgetBytes:1300}));
      const picker=await paged(args=>call("architecture.target.search",{projectId,...args,targetKind:"work"}));
      assert.equal(new Set(api).size,23);
      assert.deepEqual(picker,api);
      assert.equal(api[0],target);
      console.log("PASS work search",stage,"direct ID before 22 active mentions, full paging, owner, links and next action");
      for(const [client,method,scope] of [[agent,"get_work_item","project"],[agent,"context_for_task","project"],
        [worker,"assigned_work","worker"],[worker,"context_for_task","worker"]]){
        const get=async id=>client.raw(method,{id,budgetBytes:4096});
        if(scope==="worker")for(const id of [other,other.toUpperCase(),"W-0001"])assert.equal((await get(id)).isError,true);
        for(const id of [target,"W-0044",upper]){
          const response=await get(id);
          if(response.isError&&id===upper){
            faults.push([stage,method,scope]);
            console.log("Unresolved Work UUID",stage,method,scope,response.content[0].text);
            continue;
          }
          assert.ok(!response.isError,JSON.stringify(response.content));
          const data=JSON.parse(response.content[0].text);
          assert.equal((data.record??data.work).id,target);
        }
      }
    }finally{await agent.close();await worker.close();}
  }
  await check("original");
  await app.close();
  await start("handover",false);
  await check("restart");
  assert.deepEqual(faults,[],"Uppercase UUID returned by search should identify the same item on read");
  console.log("PASS UUID and Work ID reads for both grants, unrelated assignments refused");
}
async function workerRepositoryJourney(){
  const original=join(root,"initial"),alternate=join(root,"replacement");
  for(const [folder,symbol] of [[original,"firstQueue"],[alternate,"newQueue"]]){
    await mkdir(folder);
    await writeFile(join(folder,"queue.ts"),"export function "+symbol+"() { return 7 }");
  }
  await start("assignment");
  const name="Transit core";
  const {id:projectId}=await call("project.create",{name,root:original});
  const task=await call("work.save",{projectId,requestId:randomUUID(),id:randomUUID(),title:"Maintain queue",
    objective:"Verify the queue",status:"Open",nextAction:"Find the route function",owner:"Dispatch",area:"Scheduler",priority:"High",links:""});
  const slot=await call("chat.create",{projectId,requestId:randomUUID(),id:randomUUID(),label:"Train schedules",
    role:"Maintainer",area:"Scheduler",provider:"ChatGPT",link:""});
  const brief="Check each line 🚉";
  const reserved=await call("chat.reserve",{projectId,id:slot.id,requestId:randomUUID(),conversationId:slot.conversationId,
    revision:slot.revision,workIds:[task.id],brief});
  const started=await call("chat.start",{projectId,id:slot.id,requestId:randomUUID(),conversationId:slot.conversationId,revision:reserved.revision});
  const note="Use the east hall. Départ 07:30";
  const replacement=await call("chat.handoff",{projectId,id:slot.id,conversationId:slot.conversationId,requestId:randomUUID(),
    revision:started.revision,note,provider:"ChatGPT",link:""});
  await page.evaluate(id=>window.architect.mcpSelectProject(id),projectId);
  const clients=[],stale=[];
  const attach=async folder=>{
    await call("project.update",{projectId,name,root:folder});
    await call("repository.scan",{projectId,full:true});
    for(let i=0;i<200;i++){
      const state=await call("repository.status",{projectId});
      if(state.status==="ready")break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const info=await call("repository.share.info",{projectId});
    assert.ok(info.ready&&info.scopeId);
    return info.scopeId;
  };
  const connect=async(mode,repositoryScope)=>{
    const grant=await page.evaluate(({projectId,mode,scope})=>window.architect.workerEnable(projectId,scope,mode),
      {projectId,mode,scope:{workerSlotId:slot.id,workerConversationId:replacement.conversationId,remoteAcknowledged:mode==="remote",repositoryScope}});
    const reader=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),grant.configPath);
    clients.push(reader);
    await reader.start();
    return {reader,grant};
  };
  const verify=async({reader},stage,symbol)=>{
    const chat=await reader.call("current_chat",{budgetBytes:4096});
    assert.equal(chat.record.handoffNote,note);
    const assigned=await reader.call("assigned_work",{id:task.workId});
    assert.equal(assigned.record.id,task.id);
    const reply=await reader.raw("repository_overview",{});
    const canRead=!reply.isError;
    console.log("Worker source",stage,"reported",chat.repositoryShared,"readable",canRead);
    assert.equal(canRead,!!symbol);
    if(canRead){
      const {generation}=JSON.parse(reply.content[0].text);
      const hits=await reader.call("search_repository",{query:symbol,generation,kind:"symbols",matchMode:"exact"});
      assert.equal(hits.items.length,1);
      const hit=hits.items[0];
      assert.equal((await reader.call("read_source",{path:hit.path,hash:hit.hash,generation,
        startByte:hit.range.startByte,endByte:hit.range.endByte})).text,symbol);
    }
    if(chat.repositoryShared!==canRead)stale.push(stage);
  };
  try{
    const originalScope=await attach(original);
    const a=await connect("local",originalScope),b=await connect("remote",null);
    await verify(a,"first grant","firstQueue");
    await verify(b,"unshared");
    await call("project.update",{projectId,name:"Renamed service",root:original});
    await verify(a,"rename","firstQueue");
    await call("project.update",{projectId,name,root:null});
    await verify(a,"detached");
    const altScope=await attach(alternate);
    assert.notEqual(altScope,originalScope);
    await verify(a,"replaced");
    const freshScope=await attach(original);
    assert.notEqual(freshScope,originalScope);
    await verify(a,"same path reattached");
    await page.evaluate(id=>window.architect.workerDisable(id),a.grant.grantId);
    const c=await connect("local",freshScope);
    await verify(c,"re-authorized","firstQueue");
    await verify(b,"remote still unshared");
    console.log("PASS worker data scope, handoff and independent reauthorization");
  }finally{for(const reader of clients)await reader.close();}
  assert.deepEqual(stale,[],"Current chat should report current worker repository access");
  console.log("PASS worker status follows the active attachment");
}
async function headingJourney(){
  await start("protocol");
  const {id:projectId}=await call("project.create",{name:"Route operating manual",root:null});
  const documentId=randomUUID(),id=randomUUID(),noteId=randomUUID();
  await call("document.save",{projectId,id:documentId,title:"Dispatch handbook",summary:"Changeovers"});
  const heading="Arrêt 東京 🚉";
  const prefix="---\r\nservice: dispatch\r\n---\r\n# Index\n\n> ## "+heading+"\r\n\n- ## "+heading+"\n\n~~~md\r\n## "+heading+"\r\n~~~\r\n\n";
  const suffix="Next stop\r\n---------\r\nPEER-CONTENT\r\n## Logs\r\nA\r\n## Logs\r\nB\r\n";
  const section="  ## "+heading+" ###\r\nImportant\r\n### Access\n"+"Billet à contrôler 🚆 – 東京\r\n".repeat(75)+"\n~~~\n## Code\n~~~\r\n\n";
  const body=prefix+section+suffix;
  const note={projectId,id:noteId,kind:"Note",title:"Operating rules",summary:"Read before dispatch",
    body,revision:null,provenance:"Declared",visibility:"AI"};
  await call("note.save",note);
  await call("document.section.save",{projectId,documentId,id,parentId:null,title:"Operating rules",body});
  const len=s=>Buffer.byteLength(s);
  function config(){
    return page.evaluate(async({projectId,documentId})=>{
      await window.architect.mcpSelectProject(projectId);
      return (await window.architect.mcpEnable(projectId,true,{documentId,documentWrite:true},"local")).configPath;
    },{projectId,documentId});
  }
  async function check(round){
    const reader=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),await config());
    try{
      await reader.start();
      assert.equal((await reader.call("project_overview",{})).projectId,projectId);
      for(const [method,identity] of [["get_knowledge",{id:noteId}],["get_document_section",{id,documentId}]]){
        const meta=await reader.call(method,identity);
        const revision=meta.revision;
        const expected=round===1?section:section.replace("Important","Attention 🚉");
        const current=prefix+expected+suffix;
        const req={...identity,heading,revision,budgetBytes:575};
        const first=await reader.call(method,req);
        assert.equal(first.bodyOffset,len(prefix));
        assert.ok(first.nextOffset>first.bodyOffset);
        for(const extra of [{heading:"Logs"},{heading:"Code"},{bodyOffset:1},{bodyOffset:-1},{bodyOffset:len(prefix+expected)},{bodyOffset:first.nextOffset,revision:undefined}]){
          assert.equal((await reader.raw(method,{...req,...extra})).isError,true,JSON.stringify(extra));
        }
        let window=first,assembled="",pages=0;
        do{
          assert.equal(window.bodyOffset,len(prefix)+len(assembled));
          assert.equal(window.sectionEndByte,len(prefix+expected));
          assert.equal(window.totalBytes,len(current));
          assembled+=window.value;
          pages++;
          assert.ok(pages<60);
          if(window.nextOffset==null)break;
          assert.equal(window.nextOffset,len(prefix)+len(assembled));
          window=await reader.call(method,{...req,bodyOffset:window.nextOffset});
        }while(true);
        assert.equal(assembled,expected);
        const peer=await reader.call(method,{...req,heading:"Next stop"});
        assert.equal(peer.value,"Next stop\r\n---------\r\nPEER-CONTENT\r\n");
        if(round===1){
          const bodyEdit={oldText:"Important",newText:"Attention 🚉"};
          if(method==="get_knowledge")await reader.call("update_knowledge",{...identity,revision,patch:{bodyEdit}});
          else await reader.call("update_document_section",{...identity,revision,bodyEdit});
          assert.equal((await reader.raw(method,{...req,bodyOffset:first.nextOffset})).isError,true);
        }
        console.log("PASS heading windows",method,"round",round,pages,"pages",len(assembled),"bytes");
      }
    }finally{await reader.close();}
  }
  await check(1);
  await app.close();
  await start("protocol",false);
  await check(2);
  assert.equal((await call("note.revision",{projectId,id:noteId,revision:"1"})).body,body);
  assert.equal((await call("document.section.get",{projectId,documentId,id})).body,body.replace("Important","Attention 🚉"));
  console.log("PASS cross-feature Markdown reads, exclusions, stale revision, exact edit and restart");
}
async function workspaceJourney(){
  const local="dispatch-desk",other="second-desk";
  await start(local);
  const original=await page.evaluate(()=>window.architect.dataPath());
  const {id:projectId}=await call("project.create",{name:"Dispatch",root:null});
  const entry={projectId,id:randomUUID(),title:"Morning cutoff",kind:"Decision",visibility:"AI",provenance:"Declared",
    summary:"Train to Milan",body:"Arrivée à 07:10 🚉",revision:null};
  await call("note.save",entry);
  const backup=join(root,"desk-backup.sqlite");
  await app.evaluate(({dialog},p)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:p});},backup);
  assert.ok((await page.evaluate(()=>window.architect.backup())).saved);
  const recovery=join(root,"Copia – Torino 🚆");
  await mkdir(recovery);
  await app.evaluate(({dialog},paths)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[paths.shift()]});},[backup,recovery]);
  assert.ok((await page.evaluate(()=>window.architect.restoreCopy())).restored);
  await call("note.save",{...entry,revision:"1",body:"Desk A"});
  const base=await readFile(backup);
  const locator=join(root,local+".json");
  const check=async(path,body,fallback=false)=>{
    const info=await page.evaluate(()=>window.architect.storageInfo());
    assert.equal(info.paths.data,path);
    if(fallback)assert.match(info.notice,/kept the previous workspace/);
    else assert.equal(info.notice,undefined);
    assert.equal(JSON.parse(await readFile(locator,"utf8")).paths.data,path);
    assert.equal((await call("note.get",{projectId,id:entry.id})).body,body);
  };
  await app.close();
  await start(other,true,recovery);
  await call("note.save",{...entry,revision:"1",body:"Desk B"});
  const owner=app;
  try{
    await start(local,false,original,recovery);
    await check(original,"Desk A",true);
    await call("note.save",{...entry,revision:"2",body:"Desk A – lock refused"});
    await app.close();
  }finally{await owner.close();}
  await start(local,false,recovery,recovery);
  await check(recovery,"Desk B");
  await app.close();
  await start(local,false,recovery);
  await check(recovery,"Desk B");
  console.log("PASS concurrent owner refused, independent revisions, retry selected persisted Unicode workspace");
  const target=join(root,"synchronized");
  await mkdir(target);
  const path=join(target,"architect.sqlite");
  await writeFile(path,base,{flag:"wx"});
  await app.evaluate(({dialog},dir)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]});
    dialog.showMessageBox=async(_window,options)=>{
      if(options.title==="Switch Architect workspace")globalThis.sawSwitchConfirmation=true;
      return {response:0};
    };
  },target);
  assert.equal((await page.evaluate(()=>window.architect.openWorkspace())).opened,false);
  assert.equal(await app.evaluate(()=>globalThis.sawSwitchConfirmation),true);
  await check(recovery,"Desk B");
  await app.close();
  // Reproduce a file that became empty after inspection and before the
  // separately launched restart handles its open-existing argument.
  await writeFile(path,Buffer.alloc(0));
  await start(local,false,undefined,target,true);
  const after=await page.evaluate(()=>window.architect.storageInfo());
  const size=(await readFile(path)).length;
  const persisted=JSON.parse(await readFile(locator,"utf8")).paths.data;
  console.log("Empty destination",JSON.stringify({size,switched:after.paths.data===target,persisted:persisted===target,
    projects:(await call("project.list")).items.length,notice:after.notice}));
  assert.deepEqual(await readFile(backup),base);
  assert.equal(size,0,"Opening an existing workspace should not initialize a file that became empty");
  await check(recovery,"Desk B",true);
  await app.close();
  await start(local,false,recovery);
  await check(recovery,"Desk B");
  await app.close();
  await start(local,false,original,original);
  await check(original,"Desk A – lock refused");
  console.log("PASS empty destination untouched, prior selection and both histories preserved");
  await app.close();
  const {DatabaseSync}=await import("node:sqlite");
  const unrelated=new DatabaseSync(path);
  unrelated.exec("CREATE TABLE deliveries(id INTEGER PRIMARY KEY, destination TEXT); INSERT INTO deliveries VALUES(1,'Torino'); PRAGMA user_version=1;");
  unrelated.close();
  const foreign=await readFile(path);
  await start(local,false,original,target);
  await check(original,"Desk A – lock refused",true);
  assert.deepEqual(await readFile(path),foreign);
  await app.close();
  await start(local,false,original);
  await check(original,"Desk A – lock refused");
  assert.deepEqual(await readFile(path),foreign);
  console.log("PASS unrelated SQLite file with matching version unchanged, selection survived normal restart");
}
async function taskPacketJourney(){
  await start("task");
  const {id:projectId}=await call("project.create",{name:"Timetable migration",root:null});
  const documentId=randomUUID(),sectionId=randomUUID();
  await call("document.save",{projectId,id:documentId,title:"Platform routing",summary:"Assisted transfers"});
  const section={projectId,documentId,id:sectionId,title:"East platform access",body:"Arrivée 08:15 🚆",parentId:null};
  await call("document.section.save",section);
  const note={projectId,id:randomUUID(),title:"Service times",summary:"Use revised handover",body:"Night platform",
    kind:"Decision",visibility:"AI",provenance:"Declared",revision:null};
  await call("note.save",note);
  const work={projectId,id:randomUUID(),requestId:randomUUID(),title:"Confirm the transfer and arrange passenger assistance",
    objective:"Confirm access in Zürich. ".repeat(12),status:"In progress",owner:"Night",area:"Dispatch",priority:"Normal",
    nextAction:"Find the final transfer time in the attached evidence before authorizing passenger service for the current period.",
    links:[note.id,sectionId.toUpperCase(),note.id].join("\n")};
  const item=await call("work.save",work);
  const query=sectionId.toUpperCase();
  async function connect(share){
    const path=await page.evaluate(async({projectId,documentId})=>{
      await window.architect.mcpSelectProject(projectId);
      return (await window.architect.mcpEnable(projectId,false,{collaboration:true,documentId},"local")).configPath;
    },{projectId,documentId:share?documentId:null});
    const client=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),path);
    await client.start();
    assert.equal((await client.call("project_overview",{})).projectId,projectId);
    return client;
  }
  async function read(client,budgetBytes,knownPacketRevision){
    const raw=await client.raw("context_for_task",{id:item.workId,query,budgetBytes,knownPacketRevision});
    assert.ok(!raw.isError,JSON.stringify(raw.content));
    const reply=JSON.parse(raw.content[0].text);
    const bytes=Buffer.byteLength(JSON.stringify(raw));
    assert.ok(bytes<=budgetBytes,"MCP envelope exceeded requested budget");
    console.log("Task read",budgetBytes,bytes,reply.unchanged?"unchanged":reply.changed?"delta":"full");
    return reply;
  }
  const merge=(packet,response)=>{
    if(!response.changed)return response;
    const updated={...packet,...response.changed,packetRevision:response.packetRevision,changeCursor:response.changeCursor};
    for(const key of response.removed??[])delete updated[key];
    return updated;
  };
  let saved;
  const reader=await connect(true);
  try{
    const compact=await read(reader,1024);
    assert.equal(compact.work.nextActionExcerpt,work.nextAction);
    assert.equal(compact.linkedDocuments[0].id,sectionId);
    assert.equal(compact.linkedDocuments[0].documentId,documentId);
    assert.equal(compact.linkedDocuments[0].revision,"1");
    assert.equal((await reader.call("get_document_section",{id:sectionId,documentId,bodyOffset:0,revision:"1"})).value,section.body);
    const first=await read(reader,4096);
    assert.ok(first.packetRevision);
    assert.deepEqual(first.linkedKnowledge.map(v=>v.id),[note.id]);
    assert.deepEqual(first.linkedDocuments.map(v=>v.id),[sectionId]);
    assert.equal((await read(reader,4096,first.packetRevision)).unchanged,true);
    const edited=await reader.raw("update_document_section",{id:sectionId,documentId,body:"Rejected",revision:"1"});
    assert.equal(edited.isError,true);
    await call("document.section.save",{...section,revision:"1",body:"Departure 08:45 🚆"});
    await call("note.save",{...note,revision:"1",visibility:"Local"});
    const delta=await read(reader,4096,first.packetRevision);
    assert.ok(!delta.unchanged);
    const second=merge(first,delta);
    const fresh=await read(reader,4096);
    for(const name of ["work","rules","linkedDocuments","linkedKnowledge","linkedArchitecture","searchHits","packetRevision"]){
      assert.deepEqual(second[name],fresh[name],name);
    }
    assert.equal(second.linkedDocuments[0].revision,"2");
    assert.ok(!JSON.stringify(second).includes(note.id));
    saved=second.packetRevision;
    console.log("PASS task differential read after document edit and private decision, exact active link in 1024 bytes");
  }finally{await reader.close();}
  await page.evaluate(()=>window.architect.mcpDisable("local"));
  const limited=await connect(false);
  try{
    const view=await read(limited,4096,saved);
    assert.ok(!view.unchanged&&!view.changed);
    assert.equal(view.work.id,item.id);
    assert.ok(!view.linkedDocuments?.length);
    assert.ok(!JSON.stringify(view).includes(section.title));
    assert.equal((await limited.raw("get_document_section",{documentId,id:sectionId})).isError,true);
  }finally{await limited.close();}
  await app.close();
  await start("task",false);
  const restored=await connect(true);
  try{
    const view=await read(restored,4096);
    assert.equal(view.linkedDocuments[0].revision,"2");
    assert.ok(!view.linkedKnowledge?.length);
    assert.equal((await restored.call("get_document_section",{documentId,id:sectionId,revision:"2",bodyOffset:0})).value,"Departure 08:45 🚆");
    console.log("PASS task grant narrowed, new connection and revision persisted across restart");
  }finally{await restored.close();}
}
async function githubJourney(){
  await start("triage");
  const {id:projectId}=await call("project.create",{name:"Upstream dispatch triage",root:null});
  const name="danilo-aversa/architect",kind="issues",key="164";
  const headRef="fix/knowledge-create-retry";
  const sync=async number=>page.evaluate(([id,name,page])=>window.architect.githubSync(id,{name,kind:"issues",page}),[projectId,name,number]);
  const {link}=await sync(1);
  assert.equal(link.private,false);
  const items=await call("github.list",{projectId,kind,limit:40});
  const selected=items.items.find(item=>item.key===key);
  assert.ok(selected,"PR #164 should be among recent public observations");
  const {externalId}=selected;
  const details=await page.evaluate(([p,input])=>window.architect.githubDetail(p,input),
    [projectId,{kind,key,externalId,repositoryId:link.providerId,view:"evidence",page:1}]);
  assert.equal(details.evidence.pull.data.head.ref,headRef);
  assert.equal(details.evidence.pull.data.merged,true);
  console.log("PASS cached public PR",key,"head",headRef,"repository",name);
  await app.close();
  await start("triage",false);
  async function connect(evidence){
    const {link}=await call("github.status",{projectId});
    const config=await page.evaluate(async({projectId,githubScope,githubEvidence})=>{
      await window.architect.mcpSelectProject(projectId);
      return (await window.architect.mcpEnable(projectId,false,{githubScope,githubEvidence},"local")).configPath;
    },{projectId,githubScope:link.scopeId,githubEvidence:evidence});
    const client=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),config);
    await client.start();
    return client;
  }
  const lookup={kind,headRef,budgetBytes:8192};
  let client=await connect(false);
  try {
    assert.equal((await client.raw("search_github_cache",lookup)).isError,true);
    const ordinary=await client.call("search_github_cache",{kind,recordKind:"Pull request",limit:2});
    assert.ok(ordinary.items.length);
    assert.ok(ordinary.items.every(item=>!item.pull));
  } finally {await client.close();}
  await page.evaluate(()=>window.architect.mcpDisable("local"));
  client=await connect(true);
  try{
    const hits=await client.call("search_github_cache",lookup);
    const pr=hits.items.find(item=>item.key===key);
    assert.ok(pr);
    assert.equal(pr.pull.head.ref,headRef);
    assert.equal(pr.pull.head.sha,details.evidence.pull.data.head.sha);
    assert.ok(hits.cacheRevision&&pr.evidenceRevision);
    const title=await client.call("get_github_observation",{kind,key,field:"title",revision:hits.cacheRevision});
    assert.equal(title.value,selected.title);
    const evidence=await client.call("get_github_observation",{kind,key,field:"pull",revision:pr.evidenceRevision,budgetBytes:8192});
    assert.equal(JSON.parse(evidence.value).data.head.sha,pr.pull.head.sha);
    assert.equal((await client.raw("get_github_observation",{kind,key,field:"title",revision:hits.revision})).isError,true);
    console.log("PASS cached branch, restricted sharing and pinned title and evidence after restart");
    const {link}=await call("github.status",{projectId});
    await page.evaluate(([id,revision])=>window.architect.githubDetach(id,revision),[projectId,link.revision]);
    assert.equal((await client.raw("search_github_cache",lookup)).isError,true);
  }finally{await client.close();}
  await app.close();
  await start("triage",false);
  assert.equal((await call("github.status",{projectId})).link,null);
  console.log("PASS local detachment persisted and removed shared observation access");
}
async function maintenanceJourney(){
  const {utimes,access}=await import("node:fs/promises");
  const config=storage.ensureDirs(storage.defaults(join(root,"maintenance")));
  storage.saveConfig(join(root,"maintenance.json"),config,{create:true});
  const policyFile=join(config.paths.configuration,"janitor-policy.json");
  await writeFile(policyFile,'{"cacheMB":');
  const log=join(config.paths.logs,"architect.log.1");
  const unknown=join(config.paths.logs,"team-retrospective.txt");
  const retained=join(config.paths.backups,"architect.log.1");
  const old=new Date(Date.now()-5*86400000);
  for(const path of [log,unknown,retained]){
    await writeFile(path,"retention fixture");
    await utimes(path,old,old);
  }
  await start("maintenance",false);
  const project=await call("project.create",{name:"Fleet archive",root:null});
  const status=()=>page.evaluate(()=>window.architect.janitorStatus());
  const button=name=>page.getByRole("button",{name,exact:true}).first();
  await button("Settings").click();
  const warning=page.getByText("Invalid saved maintenance policy; defaults used.",{exact:true});
  await warning.waitFor();
  assert.equal((await status()).policy.logDays,14);
  await access(log);
  console.log("PASS invalid policy reported, five-day log retained under defaults");
  await page.getByText("Maintenance policy",{exact:true}).first().click();
  await page.getByRole("spinbutton",{name:"Log retention (days)",exact:true}).fill("2");
  await button("Save maintenance policy").click();
  await page.waitForFunction(async()=> (await window.architect.janitorStatus()).policy.logDays===2);
  assert.equal(JSON.parse(await readFile(policyFile,"utf8")).logDays,2);
  await button("Refresh usage").click();
  await button("Clean now").click();
  await page.waitForFunction(async()=> (await window.architect.janitorStatus()).last?.reason==="manual");
  await assert.rejects(access(log),{code:"ENOENT"});
  for(const path of [unknown,retained])assert.equal(await readFile(path,"utf8"),"retention fixture");
  const after=await status();
  const stale=await warning.isVisible();
  console.log("Policy after save and cleanup",JSON.stringify({policy:after.policy,warning:after.warning,visible:stale}));
  await app.close();
  await start("maintenance",false);
  const reopened=await status();
  assert.equal(reopened.warning,"");
  assert.equal(reopened.policy.logDays,2);
  assert.ok((await call("project.list")).items.some(p=>p.id===project.id));
  console.log("PASS retention and project survived restart, unknown files and backups preserved");
  assert.equal(after.warning,"","Saved maintenance settings must clear the defaults warning");
  assert.equal(stale,false);
}
async function coordinationJourney(){
  await start("coordination");
  const {id:projectId}=await call("project.create",{name:"Dispatch operations",root:null});
  const work=await call("work.save",{projectId,requestId:randomUUID(),id:randomUUID(),title:"Plan dispatch queue",
    objective:"Preserve priority after a failover",status:"Open",nextAction:"Restore the queue",owner:"",area:"Scheduler",priority:"High",links:""});
  const slot=await call("chat.create",{projectId,requestId:randomUUID(),id:randomUUID(),label:"Queue engineer",
    role:"Maintainer",area:"Scheduler",provider:"ChatGPT",link:""});
  const key={projectId,id:slot.id};
  const action=s=>({...key,conversationId:s.conversationId,revision:s.revision,requestId:randomUUID()});
  const plans=["Replay from the journal","Restore the snapshot"].map(brief=>({...action(slot),workIds:[work.id],brief}));
  const bids=await Promise.allSettled(plans.map(plan=>call("chat.reserve",plan)));
  const won=bids.findIndex(b=>b.status==="fulfilled");
  assert.equal(bids.filter(b=>b.status==="fulfilled").length,1);
  const reservation=bids[won].value;
  assert.deepEqual(await call("chat.reserve",plans[won]),reservation);
  assert.equal(reservation.availability,"Reserved");
  const connect=async conversationId=>{
    const config=await page.evaluate(async({projectId,id,conversationId})=>{
      await window.architect.mcpSelectProject(projectId);
      return (await window.architect.workerEnable(projectId,{workerSlotId:id,workerConversationId:conversationId},"local")).configPath;
    },{...key,conversationId});
    const client=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),config);
    await client.start();
    assert.equal((await client.call("assigned_work",{id:work.id})).record.title,work.title);
    return client;
  };
  const predecessor=await connect(slot.conversationId);
  let replacement;
  try {
    const request={requestId:randomUUID(),revision:reservation.revision};
    const started=await predecessor.call("start_assignment",request);
    assert.deepEqual(await predecessor.call("start_assignment",request),started);
    assert.equal(started.availability,"Busy");
    const handoff={...action({...slot,revision:started.revision}),provider:"ChatGPT",link:"",note:"Restore the priority queue first."};
    replacement=await call("chat.handoff",handoff);
    assert.equal(replacement.id,slot.id);
    assert.notEqual(replacement.conversationId,slot.conversationId);
    assert.equal(replacement.assignmentId,reservation.assignmentId);
    assert.equal((await predecessor.raw("current_chat",{})).isError,true);
  } finally {await predecessor.close();}
  const successor=await connect(replacement.conversationId);
  try{
    const current=(await successor.call("current_chat",{})).record;
    assert.equal(current.availability,"Busy");
    const delivered=await successor.call("deliver_assignment",{revision:current.revision,requestId:randomUUID(),
      outcome:"Partial",result:"Queue restored",nextAction:"Verify priority order after reconnect",links:""});
    assert.equal(delivered.availability,"Free");
  }finally{await successor.close();}
  const history=async()=>{
    const list=[];
    for(let offset=0;offset!==null;){
      const result=await call("chat.history",{...key,offset,limit:2});
      list.push(...result.items);
      offset=result.nextOffset;
    }
    return list;
  };
  const before=await history();
  console.log("Before transfer",before.map(e=>e.kind));
  assert.deepEqual(before.map(e=>e.kind),["Delivery","Handoff","Started","Assignment","Created"]);
  assert.equal(before[0].conversationId,replacement.conversationId);
  assert.equal(before[2].conversationId,slot.conversationId);
  const check=async()=>{
    const current=await call("chat.get",key);
    assert.equal(current.latestDelivery.payload.outcome,"Partial");
    assert.equal(current.availability,"Free");
    assert.equal(current.conversationId,replacement.conversationId);
    const task=await call("work.get",{projectId,id:work.id});
    assert.equal(task.workId,work.workId);
    assert.equal(task.status,"Open");
  };
  await check();
  await app.close();
  await start("coordination",false);
  assert.deepEqual(await history(),before);
  console.log("PASS reservation race, handoff, retired client, successor delivery and restart");
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  const receipt=await page.evaluate(id=>window.architect.exportPortableProject(id),projectId);
  assert.equal(receipt.counts.chat_events,5);
  await app.close();
  await start("team");
  assert.equal((await importFile()).project.id,projectId);
  await check();
  const after=await history();
  console.log("After transfer",after.map(e=>e.kind));
  await app.close();
  await start("team",false);
  assert.deepEqual(await history(),after);
  await check();
  assert.deepEqual(after,before,"Portable transfer must preserve ordered chat history");
  console.log("PASS portable chat history, authorship, Work ID and latest delivery through restart");
}
async function documentsJourney(){
  await start("manual");
  const {id:projectId}=await call("project.create",{name:"Fleet supervisor handbook",root:null});
  const documentId=randomUUID(),parentId=randomUUID(),id=randomUUID();
  await call("document.save",{projectId,id:documentId,title:"Night operations",summary:"On-call escalation"});
  await call("document.section.save",{projectId,documentId,id:parentId,parentId:null,title:"Dispatch",body:"Monitor incoming calls."});
  const config=await page.evaluate(async({projectId,documentId})=>{
    await window.architect.mcpSelectProject(projectId);
    return (await window.architect.mcpEnable(projectId,false,{documentId,documentWrite:true},"local")).configPath;
  },{projectId,documentId});
  const client=openPrototypeMcp(join(dest,"resources","core","architect-mcp.exe"),config);
  const prose="Rescue units — équipe de nuit 🚒 東京\r\n".repeat(75)+"~~~js\n# inside code\n~~~\n  ";
  const desired=prose.replace("inside code","inside dispatch");
  try{
    await client.start();
    const {outlineRevision}=await client.call("document_outline",{documentId});
    const args={id,documentId,parentId,outlineRevision,title:"  Dispatch checklist  ",body:prose};
    const created=await client.call("create_document_section",args);
    assert.deepEqual(await client.call("create_document_section",args),created);
    assert.equal((await client.raw("create_document_section",{...args,id:randomUUID()})).isError,true);
    const first=await client.call("document_outline",{documentId,limit:1});
    assert.equal(first.nextOffset,1);
    const patch={documentId,id,revision:created.revision,bodyEdit:{oldText:"inside code",newText:"inside dispatch"}};
    const edited=await client.call("update_document_section",patch);
    assert.equal((await client.raw("update_document_section",patch)).isError,true);
    assert.equal((await client.raw("document_outline",{documentId,offset:1,outlineRevision:first.outlineRevision})).isError,true);
    const current=await client.call("document_outline",{documentId,ancestorId:parentId});
    assert.deepEqual(current.items.map(i=>i.id),[id]);
    assert.equal(current.items[0].title,"Dispatch checklist");
    let offset=0,body="",pages=0;
    do{
      const window=await client.call("get_document_section",{documentId,id,revision:edited.revision,bodyOffset:offset,budgetBytes:900});
      body+=window.value;
      pages++;
      if(window.nextOffset!=null)assert.equal(window.nextOffset,Buffer.byteLength(body));
      offset=window.nextOffset;
      assert.ok(pages<50);
    }while(offset!=null);
    assert.ok(pages>1);
    assert.equal(body,desired);
    console.log("PASS document creation retries, stale outline and edit conflicts, UTF-8 body pages",pages);
  }finally{await client.close();}
  const markdown=join(root,"night manual.md");
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},markdown);
  const exported=await page.evaluate(([p,d])=>window.architect.exportDocument(p,d),[projectId,documentId]);
  assert.ok(exported.exported);
  await assert.rejects(page.evaluate(([p,d])=>window.architect.exportDocument(p,d),[projectId,documentId]),/existing files|new export filename/i);
  await app.close();
  await start("handoff");
  const target=await call("project.create",{name:"Maintenance handbook",root:null});
  await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},markdown);
  const transfer=()=>page.evaluate(p=>window.architect.importDocument(p),target.id);
  const imported=await transfer();
  assert.equal(imported.document.id,documentId);
  assert.equal(imported.sections,2);
  const key={projectId:target.id,documentId,id};
  const restored=await call("document.section.get",key);
  assert.equal(restored.parentId,parentId);
  assert.equal(restored.body,desired);
  const localBody=desired+"\nFollow-up after import.";
  await call("document.section.save",{...key,title:restored.title,revision:restored.revision,parentId,body:localBody});
  assert.equal((await transfer()).alreadyImported,true);
  await app.close();
  await start("handoff",false);
  assert.equal((await call("document.section.get",key)).body,localBody);
  assert.deepEqual((await call("document.sections",{projectId:target.id,documentId,query:"Follow-up"})).items.map(item=>item.id),[id]);
  console.log("PASS Markdown transfer, stable parent and child, import replay retained later changes across restart");
}
async function knowledgeJourney() {
  await start("dispatch");
  const {id:projectId}=await call("project.create",{name:"Dispatch planning",root:null});
  const exe=join(dest,"resources","core","architect-mcp.exe");
  const config=await page.evaluate(async p=>{
    await window.architect.mcpSelectProject(p);
    return (await window.architect.mcpEnable(p,true,{},"local")).configPath;
  },projectId);
  const clients=[];
  async function connect(){
    const peer=openPrototypeMcp(exe,config);
    clients.push(peer);
    await peer.start();
    assert.equal((await peer.call("project_overview",{})).projectId,projectId);
    return peer;
  }
  const base={id:randomUUID(),title:"Dispatch priorities",kind:"Decision",summary:"Initial queue policy",
    provenance:"Declared",body:"Serve the oldest request first."};
  const requests=[base,{...base,id:randomUUID(),title:"  Route schedule 🚚  "},
    {...base,id:randomUUID(),title:"Fallback policy",occurredOn:"2026-12-01"}];
  const receipts=[],failures=[];
  let winner;
  try {
    const first=await connect();
    for(const request of requests)receipts.push(await first.call("create_knowledge",request));
    await clients.pop().close();
    const peer=await connect();
    for(const [i,request] of requests.entries()){
      const retry=await peer.raw("create_knowledge",request);
      const note=await call("note.get",{projectId,id:request.id});
      assert.equal(note.title,request.title.trim());
      assert.equal(note.revision,"1");
      if(retry.isError)failures.push(i);
      else assert.deepEqual(JSON.parse(retry.content[0].text),receipts[i]);
      console.log("Retry",i,"title",JSON.stringify(note.title),"revision",note.revision,
        "error",retry.isError?retry.content[0].text:"none");
      const conflict=await peer.raw("create_knowledge",{...request,body:"Different policy"});
      assert.equal(conflict.isError,true);
    }
    for(let i=1;i<6;i++)await connect();
    const attempts=await Promise.all(clients.map((client,i)=>client.raw("update_knowledge",{
      id:base.id,revision:"1",patch:{body:"Assign scheduler "+i}
    })));
    assert.equal(attempts.filter(result=>!result.isError).length,1);
    winner="Assign scheduler "+attempts.findIndex(result=>!result.isError);
    const saved=await call("note.get",{projectId,id:base.id});
    assert.equal(saved.body,winner);
    assert.equal(saved.revision,"2");
    console.log("PASS six installed MCP clients, one commit, five stale revisions");
  } finally {await Promise.all(clients.map(peer=>peer.close()));}
  const began=Date.now();
  const ids=await page.evaluate(async projectId=>{
    const ids=[];
    for(let i=0;i<1000;i++){
      const id=crypto.randomUUID();
      const saved=await window.architect.call("note.save",{projectId,id,revision:null,title:"Dispatch manifest "+i,
        summary:"Dispatch lane "+(i%8),body:"Dispatch batch "+i+" contains "+(i%13+1)+" consignments.",
        kind:"Note",provenance:"Observed",visibility:"Local"});
      if(saved.id!==id)throw Error("Manifest write failed");
      ids.push(id);
    }
    return ids;
  },projectId);
  console.log("Committed manifests",ids.length,"elapsed ms",Date.now()-began);
  await app.close();
  await start("dispatch",false);
  assert.equal((await call("note.get",{projectId,id:base.id})).body,winner);
  const found=[];
  for(let offset=0;offset!==null;){
    const slice=await call("note.list",{projectId,query:"Dispatch manifest",limit:100,offset});
    found.push(...slice.items.map(item=>item.id));
    assert.ok(slice.nextOffset===null||slice.nextOffset>offset);
    offset=slice.nextOffset;
  }
  assert.deepEqual(found.sort(),ids.sort());
  for(const request of requests){
    const history=await call("note.history",{projectId,id:request.id});
    assert.equal(history.items.length,request.id===base.id?2:1);
  }
  console.log("PASS restart recovered all manifests and exact per-record history");
  assert.deepEqual(failures,[],"Identical request replay after reconnect must recover the saved receipt");
}
async function portableJourney() {
  await start("source");
  const button = name=>page.getByRole("button",{name,exact:true}).first();
  await button("Select project").click();
  await page.getByRole("menuitem",{name:"New project",exact:true}).click();
  await page.getByRole("textbox",{name:"Project name",exact:true}).fill(projectName);
  await button("Create project").click();
  await button("Select project").filter({hasText:projectName}).waitFor();
  const {id:projectId} = (await call("project.list")).items.find(p=>p.name===projectName);
  const localRoot=join(root,"repo");
  await mkdir(localRoot);
  await call("project.update",{projectId,name:projectName,root:localRoot});
  const other = await call("project.create",{name:"Separate payroll project",root:null});
  const key={projectId,id:randomUUID()};
  const record={...key,title:"Delivery retry policy",kind:"Decision",visibility:"Local",
    provenance:"Declared",summary:"Retry only transient errors",body:"Initial policy 🛰️",revision:null};
  await call("note.save",{...record,projectId:other.id,id:randomUUID(),title:"Payroll calendar"});
  const first=await call("note.save",record);
  const writes=await Promise.allSettled(["72h","48h"].map(duration=>call("note.save",{
    ...record,revision:first.revision,body:"Caffè 🚚 retrywindow "+duration
  })));
  assert.equal(writes.filter(w=>w.status==="fulfilled").length,1);
  assert.match(String(writes.find(w=>w.status==="rejected").reason),/changed|reload/i);
  const winner=writes.find(w=>w.status==="fulfilled").value;
  assert.equal(winner.revision,"2");
  assert.equal((await call("note.get",key)).body,winner.body);
  console.log("Concurrent edits accepted one writer and reported the stale revision");
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  const receipt=await page.evaluate(id=>window.architect.exportPortableProject(id),projectId);
  assert.equal(receipt.exported,true);
  assert.equal(receipt.counts.notes,1);
  assert.equal(receipt.counts.note_history,2);
  console.log("Portable package bytes",receipt.bytes);
  await app.close();
  await start("destination");
  const keep=await call("project.create",{name:"Existing fleet project",root:null});
  const imported=await importFile();
  assert.equal(imported.project.id,projectId);
  assert.equal(imported.project.root,null);
  await assert.rejects(importFile(),/already exists/i);
  console.log("Imported once, duplicate rejected");
  await app.close();
  await start("destination",false);
  const projects=(await call("project.list")).items;
  assert.deepEqual(projects.map(p=>p.id).sort(),[projectId,keep.id].sort());
  assert.equal(projects.find(p=>p.id===projectId).root,null);
  assert.equal((await call("note.get",key)).body,winner.body);
  assert.equal((await call("note.revision",{...key,revision:"1"})).body,record.body);
  assert.deepEqual((await call("note.history",key)).items.map(n=>n.revision),["2","1"]);
  assert.deepEqual((await call("note.list",{projectId,query:"retrywindow"})).items.map(n=>n.id),[key.id]);
  assert.equal((await call("note.list",{projectId:keep.id,query:"retrywindow"})).items.length,0);
  console.log("PASS restart, retained destination, project scope, root removal, Unicode, history and search");
}
try {
  if(expected.scenario==="repository") await repositoryJourney();
  else if(expected.scenario==="knowledge") await knowledgeJourney();
  else if(expected.scenario==="documents") await documentsJourney();
  else if(expected.scenario==="coordination") await coordinationJourney();
  else if(expected.scenario==="maintenance") await maintenanceJourney();
  else if(expected.scenario==="github") await githubJourney();
  else if(expected.scenario==="task-context") await taskPacketJourney();
  else if(expected.scenario==="workspace") await workspaceJourney();
  else if(expected.scenario==="headings") await headingJourney();
  else if(expected.scenario==="worker-source") await workerRepositoryJourney();
  else if(expected.scenario==="worker-workspace"){
    await workerRepositoryJourney();
    await app.close();
    await workspaceJourney();
  }
  else if(expected.scenario==="workrefs") await workReferenceJourney();
  else if(expected.scenario==="workrefs-headings"){
    await workReferenceJourney();
    await app.close();
    await headingJourney();
  }
  else if(expected.scenario==="register") await registerJourney();
  else if(expected.scenario==="blocks") await blocksJourney();
  else if(expected.scenario==="register-graph"){
    await registerJourney();
    await app.close();
    await graphJourney();
  }
  else if(expected.scenario==="graph") await graphJourney();
  else if(expected.scenario==="library") await libraryJourney();
  else if(expected.scenario==="scopes") await scopeJourney();
  else if(expected.scenario==="interruption") await interruptedImportJourney();
  else if(expected.scenario==="routes") await routesJourney();
  else if(expected.scenario==="decisions") await decisionsJourney();
  else if(expected.scenario==="routes-decisions"){
    await routesJourney();
    await app.close();
    await decisionsJourney();
  }
  else if(expected.scenario==="migration") await migrationJourney();
  else if(expected.scenario==="graph-library"){
    await graphJourney();
    await app.close();
    await libraryJourney();
  }
  else if(expected.scenario==="portable") await portableJourney();
  else throw Error("Unknown installed scenario");
} finally {
  await app?.close();
}
