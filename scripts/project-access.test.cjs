const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),net=require("node:net");
const {LocalAccess,ProjectAccess}=require("../apps/desktop/local-access.cjs");
function setup(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"architect-project-access-"));
 const crypto={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(b=>b^0x9a),decryptString:b=>Buffer.from(b).map(x=>x^0x9a).toString()};
 const calls=[],core={async call(method,params){calls.push({method,params});return {projectId:params.projectId,id:"fixture",revision:"1"};}};
 const local=new LocalAccess(core,directory,"fixture.exe",()=>{}),remote=new LocalAccess(core,directory,"fixture.exe",()=>{},()=>{},"remote");
 const options={local,remote,directory,workspace:directory,crypto};const access=new ProjectAccess(options);
 t.after(()=>{local.disable();remote.disable();fs.rmSync(directory,{recursive:true,force:true});});
 return {directory,local,remote,access,calls,options};
}
async function request(cfg,method,params={}){
 return new Promise((ok,fail)=>{const s=net.createConnection({host:"127.0.0.1",port:cfg.port},()=>s.write(JSON.stringify({token:cfg.token,method,params:{projectId:cfg.projectId,...params}})+"\n"));let raw="";s.setTimeout(1000,()=>s.destroy(Error("timeout")));s.on("data",c=>raw+=c);s.on("error",fail);s.on("end",()=>{try{ok(JSON.parse(raw));}catch(e){fail(e);}});});
}
const config=c=>JSON.parse(fs.readFileSync(c.path,"utf8"));
test("Editing Plan and register sharing keeps unrelated grants and isolates transports",async t=>{
 const {access,local,remote}=setup(t);
 await access.select("one");
 await access.enable("one",true,{architectureShared:true,architectureWrite:true,documentId:"doc"},"local");
 await access.enable("one",false,{remoteAcknowledged:true},"remote");
 const edited=await access.enable("one",false,{editPlanningAccess:true,collaboration:true,direction:true,planShared:true,registerId:"table",registerWrite:true},"local");
 assert.ok(edited.allowWrite&&edited.architectureWrite&&edited.planShared&&edited.direction);
 assert.equal(edited.documentId,"doc");
 assert.equal(edited.registerId,"table");
 const overview=async c=>(await request(config(c),"context.overview")).result.access;
 assert.equal((await overview(local)).workRelationships,true);
 assert.equal((await overview(remote)).workRelationships,false);
 assert.equal((await overview(remote)).register.scope,"project");
 await access.enable("one",false,{editPlanningAccess:true,collaboration:false,registerId:null},"local");
 assert.equal((await overview(local)).plan,"private");
 assert.equal((await overview(local)).register.write,false);
 assert.ok(local.status().architectureWrite);
});
test("Plan is opt-in per project, transport and role, including after restart",async t=>{
 const {access,local,remote,calls,options}=setup(t);
 await access.select("one");
 await access.enable("one",true,{collaboration:true,direction:true},"local");
 await access.enable("one",true,{collaboration:true,remoteAcknowledged:true,planShared:true},"remote");
 const spoof={_access:{role:"direction",transport:"local",slotId:"spoofed"}};
 for(const op of ["status","next","update","result"]){
  assert.equal((await request(config(local),"execution."+op,spoof)).errorCode,"ACCESS_DENIED");
 }
 await request(config(local),"context.overview",spoof);
 assert.equal(calls.at(-1).params._access,undefined);
 assert.ok((await request(config(remote),"execution.next",{...spoof,mode:"peek"})).ok);
 assert.deepEqual(calls.at(-1).params._access,{role:"reader",transport:"remote"});
 for(const op of ["next","update","result"]){
  assert.equal((await request(config(remote),"execution."+op,{...spoof,mode:"take"})).errorCode,"ACCESS_DENIED");
 }
 await access.enable("one",false,{collaboration:true,direction:true,planShared:true},"local");
 local.disable();remote.disable();
 const restored=new ProjectAccess(options);
 await restored.select("one");
 assert.ok(local.status().planShared&&remote.status().planShared);
 assert.ok((await request(config(local),"execution.update",spoof)).ok);
 assert.deepEqual(calls.at(-1).params._access,{role:"direction",transport:"local"});
 assert.equal((await request(config(remote),"execution.update",spoof)).errorCode,"ACCESS_DENIED");
 await restored.enable("one",false,{direction:true,planShared:true},"local");
 assert.equal(local.status().planShared,false);
});
test("worker Plan calls use the live binding and cannot select a candidate or change the roadmap",async t=>{
 const {directory}=setup(t),calls=[];
 const core={async call(method,params){
  calls.push({method,params});
  return {id:"slot",conversationId:"live",revision:"1"};
 }};
 const worker=new LocalAccess(core,directory,"fixture.exe",()=>{},()=>{},"remote","test-grant");
 t.after(()=>worker.disable());
 await worker.enable("one",false,{workerSlotId:"slot",workerConversationId:"live",planShared:true,direction:true});
 const spoof={_access:{role:"direction",transport:"local",slotId:"other"}};
 assert.ok((await request(config(worker),"execution.result",spoof)).ok);
 assert.deepEqual(calls.at(-1).params._access,{role:"worker",transport:"remote",slotId:"slot",conversationId:"live"});
 assert.equal((await request(config(worker),"execution.result",{candidate:{}})).errorCode,"ACCESS_DENIED");
 assert.equal((await request(config(worker),"execution.update",spoof)).errorCode,"ACCESS_DENIED");
});
test("one descriptor, independent persisted project permissions, no old scope or cross-project calls",async t=>{
 const {access,local,remote,options,calls}=setup(t);
 await access.select("one");await access.enable("one",true,{},"local");await access.enable("one",false,{remoteAcknowledged:true},"remote");
 const old=config(local),fixed=local.path;assert.equal((await request(old,"context.create")).ok,true);
 assert.deepEqual(await request(config(remote),"context.create"),{ok:false,error:"Operation not enabled for this connection",errorCode:"ACCESS_DENIED"});
 for(const method of ["status","changes","search","read"]){
  assert.deepEqual(await request(config(remote),"repository.shared."+method,{repositoryShared:true}),
   {ok:false,error:"Repository not shared with this connection",errorCode:"ACCESS_DENIED"});
 }
 await access.select("two");assert.equal(local.status().active,false);assert.equal(remote.status().active,false);assert.equal(fs.existsSync(fixed),false);
 await assert.rejects(request(old,"context.overview"));
 await access.enable("two",false,{},"local");assert.equal(local.path,fixed);
 const two=config(local);assert.equal((await request(two,"context.overview")).result.projectId,"two");assert.equal((await request(two,"context.create")).ok,false);assert.equal((await request(two,"context.overview",{projectId:"one"})).ok,false);
 await access.select("one");assert.equal(local.status().allowWrite,true);assert.equal(remote.status().allowWrite,false);assert.equal((await request(config(local),"context.create")).ok,true);
 access.revoke("local");assert.equal(remote.status().active,true);await access.select("two");assert.equal(local.status().active,true);await access.select("one");assert.equal(local.status().active,false);
 local.disable();remote.disable();const restored=new ProjectAccess(options);await restored.select("two");assert.equal(local.status().allowWrite,false);assert.equal(remote.status().active,false);
 assert.equal(calls.filter(c=>c.method==="context.create"&&c.params.projectId==="two").length,0);
});
test("rapid selection and revoked queued authorization fail closed",async t=>{
 const {access,local}=setup(t);await access.select("one");const pending=access.enable("one",true,{},"local");const rejected=assert.rejects(pending,/changed/);await access.select("two");await rejected;assert.equal(local.status().active,false);
 await access.enable("two",false,{},"local");const queued=access.enable("two",true,{},"local");const denied=assert.rejects(queued,/changed/);access.revoke("local");await denied;assert.equal(local.status().active,false);
});
test("legacy remote auto-start grant migrates only its original project",async t=>{
 const {access,remote}=setup(t);access.migrateRemote({projectId:"one",allowWrite:true,scope:{remoteAcknowledged:true}});
 await access.select("two");assert.equal(remote.status().active,false);await access.select("one");assert.equal(remote.status().allowWrite,true);
});

test("document writing needs an independent persisted grant and cannot cross document or transport scopes",async t=>{
 const {access,local,remote,calls,options}=setup(t);
 await access.select("one");
 await access.enable("one",true,{documentId:"doc-one"},"local");
 const args={documentId:"doc-one",id:"section",revision:"1",body:"edited"};
 assert.equal((await request(config(local),"document.shared.get",args)).ok,true);
 assert.equal((await request(config(local),"document.shared.create",args)).errorCode,"ACCESS_DENIED");
 assert.equal((await request(config(local),"document.shared.update",args)).errorCode,"ACCESS_DENIED");
 await access.enable("one",false,{documentId:"doc-one",documentWrite:true},"local");
 await access.enable("one",true,{documentId:"doc-one",remoteAcknowledged:true},"remote");
 assert.equal(local.status().documentWrite,true);
 assert.equal((await request(config(local),"document.shared.update",args)).ok,true);
 assert.equal((await request(config(local),"document.shared.create",args)).ok,true);
 assert.equal((await request(config(local),"document.shared.create",{...args,documentId:"private-doc"})).errorCode,"ACCESS_DENIED");
 assert.equal((await request(config(remote),"document.shared.create",args)).errorCode,"ACCESS_DENIED");
 assert.equal((await request(config(local),"document.shared.update",{...args,documentId:"private-doc"})).errorCode,"ACCESS_DENIED");
 assert.equal((await request(config(remote),"document.shared.update",args)).errorCode,"ACCESS_DENIED");
 await access.select("two");await access.enable("two",true,{documentWrite:true},"local");
 assert.equal(local.status().documentWrite,false);
 assert.equal((await request(config(local),"document.shared.update",args)).errorCode,"ACCESS_DENIED");
 await access.select("one");assert.equal(local.status().documentWrite,true);
 local.disable();remote.disable();const restored=new ProjectAccess(options);await restored.select("one");
 assert.equal(local.status().documentWrite,true);assert.equal(remote.status().documentWrite,false);
 assert.equal(calls.filter(c=>c.method==="document.shared.update").length,1);
 assert.equal(calls.filter(c=>c.method==="document.shared.create").length,1);
});

 test("live UCS capabilities follow independent project permissions",async t=>{
 const {access,local}=setup(t);await access.select("one");await access.enable("one",false,{},"local");let overview=(await request(config(local),"context.overview")).result;assert.equal(overview.uiUcs.protocol,"external-ucs-v1");assert.deepEqual(overview.uiUcs.readSections,[]);assert.equal(overview.uiUcs.architectureWrite,false);
 await access.enable("one",false,{architectureShared:true,architectureWrite:true},"local");overview=(await request(config(local),"context.overview")).result;assert.equal(overview.uiUcs.architectureRead,true);assert.equal(overview.uiUcs.architectureWrite,true);assert.ok(overview.uiUcs.readSections.includes("externalNodes"));await access.select("two");await access.enable("two",false,{},"local");overview=(await request(config(local),"context.overview")).result;assert.equal(overview.uiUcs.architectureWrite,false);
});

function repositoryFixture(t){
 const f=setup(t);
 const root=fs.mkdtempSync(path.join(f.directory,"source-"));
 const repo={root,ready:true,scopeId:"first"};
 let scans=0;
 const core=f.local.core,other=core.call.bind(core);
 core.call=async(method,args)=>{
  if(method==="repository.share.info")return {...repo};
  if(method==="repository.status")return {status:"idle"};
  if(method==="repository.scan"){
   scans++;
   Object.assign(repo,{scopeId:"second",ready:true});
   return {status:"ready"};
  }
  return other(method,args);
 };
 return {...f,repo,scans:()=>scans,restart:async()=>{
  f.local.disable();f.remote.disable();
  const next=new ProjectAccess(f.options);
  assert.deepEqual((await next.select("one")).errors,[]);
  return next;
 }};
}
async function waitForScope(connection){
 for(let attempt=0;attempt<100&&connection.status().repositoryRestore==="checking";attempt++){
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.notEqual(connection.status().repositoryRestore,"checking");
}
test("one scan restores both opted-in transports using a new scope, without saving a bearer token",async t=>{
 const {access,local,remote,restart,repo,scans,options}=repositoryFixture(t);
 await access.select("one");
 for(const mode of ["local","remote"])await access.enable("one",mode==="local",{repositoryScope:"first",rememberRepository:true,remoteAcknowledged:mode==="remote"},mode);
 const saved=options.crypto.decryptString(fs.readFileSync(access.file));
 assert.ok(!saved.includes(config(local).token)&&!saved.includes("first")&&!saved.includes(repo.root));
 repo.ready=false;
 await restart();
 await waitForScope(local);await waitForScope(remote);
 assert.equal(scans(),1);
 for(const c of [local,remote]){
  assert.equal(c.status().repositoryShared,true);
  assert.equal(c.session.repositoryScope,"second");
  assert.equal(c.status().allowWrite,c===local);
 }
});
test("session-only repository consent expires independently of other permissions",async t=>{
 const {access,local,remote,restart,repo,scans}=repositoryFixture(t);
 await access.select("one");
 await access.enable("one",true,{repositoryScope:"first",rememberRepository:true},"local");
 await access.enable("one",false,{remoteAcknowledged:true,repositoryScope:"first",architectureShared:true},"remote");
 repo.ready=false;
 await restart();await waitForScope(local);
 assert.equal(scans(),1);
 assert.equal(local.status().repositoryShared,true);
 assert.equal(remote.status().active,true);
 assert.equal(remote.status().architectureShared,true);
 assert.equal(remote.status().repositoryShared,false);
 assert.equal((await request(config(remote),"repository.shared.status")).ok,false);
});
test("a replacement at the same path cannot inherit the original source grant",async t=>{
 const {access,local,restart,repo,scans}=repositoryFixture(t);
 await access.select("one");
 await access.enable("one",true,{repositoryScope:"first",rememberRepository:true},"local");
 fs.renameSync(repo.root,repo.root+"-old");
 fs.mkdirSync(repo.root);
 assert.equal((await request(config(local),"repository.shared.status")).ok,false);
 repo.ready=false;
 await restart();await waitForScope(local);
 assert.equal(scans(),0);
 assert.equal(local.status().active,true);
 assert.equal(local.status().repositoryShared,false);
 assert.equal((await request(config(local),"context.overview")).ok,true);
});
test("revoking a connection during repository restoration discards its pending result",async t=>{
 const {access,local,restart,repo}=repositoryFixture(t);
 await access.select("one");
 await access.enable("one",true,{repositoryScope:"first",rememberRepository:true},"local");
 repo.ready=false;
 let start,finish;
 const entered=new Promise(resolve=>{start=resolve;});
 const scan=new Promise(resolve=>{finish=resolve;});
 const original=local.core.call;
 local.core.call=async(method,args)=>{
  if(method==="repository.scan"){start();await scan;}
  return original(method,args);
 };
 const next=await restart();await entered;
 assert.equal(local.status().active,true);assert.equal(local.status().repositoryShared,false);
 next.revoke("local");finish();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(local.status().active,false);
 assert.equal(fs.existsSync(local.path),false);
});
