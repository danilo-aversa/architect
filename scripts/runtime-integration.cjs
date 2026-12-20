// Real browser, Core, Local/Remote MCP and disposable repository. No application profile.
const {app,BrowserWindow}=require("electron");
const fs=require("node:fs"),{join,resolve}=require("node:path"),{randomUUID:uid}=require("node:crypto");
const assert=require("node:assert/strict");
const {CoreClient}=require("../apps/desktop/core-client.cjs"),{LocalAccess}=require("../apps/desktop/local-access.cjs");
const {LabRuntime}=require("../apps/desktop/lab-runtime.cjs");
if(process.env.ARCHITECT_TEST_WINDOW_MODE!=="background")throw Error("Background test mode required");
const data=fs.mkdtempSync(join(process.env.RUNNER_TEMP||require("node:os").tmpdir(),"runtime-integration-"));
for(const name of ["userData","sessionData","crashDumps","logs"])app.setPath(name,data);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-gpu");
const exe=name=>resolve("target/debug",name+(process.platform==="win32"?".exe":""));
app.whenReady().then(async()=>{
 const core=new CoreClient(exe("architect-core"),join(data,"fixture.sqlite"));
 const win=new BrowserWindow({show:false,skipTaskbar:true,focusable:false,width:1050,height:850});
 await win.loadURL("about:blank");
 const grants=[],clients=[];
 let runtime,code=1;
 const timer=setTimeout(()=>{console.error("Runtime test timed out");app.exit(1);},100000);
 try{
  const {openPrototypeMcp}=await import("./prototype-mcp-client.mjs");
  const root=join(data,"repo");fs.mkdirSync(root);
  fs.writeFileSync(join(root,"index.html"),'<!doctype html><body style="color:#123456"><button data-architect-component="component.confirm" id="ready" onclick="this.textContent=\'Done\'">Start</button></body>');
  const {id:projectId}=await core.call("project.create",{name:"Sample",root});
  const component=uid();
  const task=uid(),plan=uid(),outcome=uid(),criterion=uid(),designId=uid();
  await core.call("work.save",{projectId,requestId:uid(),id:task,title:"Click",objective:"Confirm",owner:"",status:"Open",priority:"Normal",links:"",nextAction:"",area:""});
  const {projectRef}=await core.call("execution.status",{projectId});
  await core.call("execution.update",{projectId,projectRef,requestId:uid(),operations:[
   {op:"createPlan",id:plan,productGoal:"Test",targetDescription:"Desktop",constraints:"Local"},
   {op:"putOutcome",id:outcome,title:"Confirmation",disposition:"Included"},
   {op:"putCriterion",id:criterion,outcomeId:outcome,statement:"Done appears",scope:"storage",verificationBasis:"Increment",evidenceKind:"test"}]});
  await core.call("architecture.save",{projectId,id:designId,name:"Example screen",description:"Fixture",kind:"UI pattern",status:"Planned",model:{ui:{
   key:"prototype.example",subtype:"Prototype",provenance:"Declared",initialScreen:"Concept",
   nodes:[{id:uid(),kind:"Heading",label:"Saved concept preview",value:"",screen:"Concept",targetScreen:"",variant:"secondary",state:"Default"}]
  }}});
  await core.call("architecture.save",{projectId,id:component,name:"Confirm",description:"Fixture",kind:"UI pattern",status:"Planned",model:{ui:{
   key:"component.confirm",subtype:"Component",provenance:"Declared"
  }}});
  let selected=projectId;
  runtime=new LabRuntime({core,data,temp:data,window:()=>win,selected:()=>selected,mutate:()=>{}});
  const desktop=(a,v)=>runtime.call(projectId,a,v);
  for(const mode of ["local","remote"]){
   const grant=new LocalAccess(core,data,exe("architect-mcp"),()=>{},()=>{},mode);
   grant.runtime=runtime;grants.push(grant);
   await grant.enable(projectId,true,{architectureShared:true,architectureWrite:true,collaboration:true,planShared:true,remoteAcknowledged:true});
   const m=openPrototypeMcp(exe("architect-mcp"),grant.path);clients.push(m);
   assert.ok((await m.start()).some(x=>x.name==="lab_runtime"));
   await m.call("project_overview",{});
   await assert.rejects(m.call("lab_runtime",{action:"status"}));
  }
  const act=(action,args={},i=1)=>{console.log("MCP",action);return clients[i].call("lab_runtime",{action,args});};
  await desktop("permissions",{local:true,remote:true});
  await clients[0].call("project_edit",{requestId:uid(),operations:[{op:"foundation.update",id:uid(),revision:"0",preset:"Compact"}]});
  const profile=(await desktop("discover")).find(v=>v.id==="static");assert.ok(profile);
  const srv=require("node:net").createServer();
  await new Promise(r=>srv.listen(0,"127.0.0.1",r));const port=srv.address().port;await new Promise(r=>srv.close(r));
  profile.services[0].port=port;profile.url="http://127.0.0.1:"+port;profile.instances=["Host","Player"];profile.allowMcp=true;
  const proposal=await act("configure",{profile});
  await assert.rejects(act("start",{profileId:proposal.id}));
  await assert.rejects(act("save",{profile}));
  await desktop("save",{profile});
  console.log("PASS runtime grants and proposal isolation");
  await act("start",{profileId:profile.id});
  await desktop("bounds",{tiles:[{id:"Host",rect:{x:10,y:20,width:450,height:420}},{id:"Player",rect:{x:470,y:20,width:450,height:420}}]});
  assert.equal((await act("status",{},0)).instances.length,2);
  assert.equal((await act("request",{url:profile.url})).status,200);
  await assert.rejects(act("request",{url:"http://127.0.0.1:1"}));
  assert.equal((await act("inspect",{selector:"#ready"})).component.id,component);
  assert.ok((await act("timeline")).some(e=>e.type==="network"));
  assert.equal((await act("foundations",{selector:"#ready",componentId:component})).mismatches.length,0);
  assert.equal((await act("foundations",{selector:"#ready",componentId:uid()})).mismatches.length,1);
  const links=await act("links");
  assert.ok(links.criteria.some(v=>v.id===criterion)&&links.tasks.some(v=>v.id===task),JSON.stringify(links));
  const scenario={id:uid(),name:"Confirm",steps:[
   {type:"click",selector:"#ready",id:"Host"},{type:"assert",selector:"#ready",text:"Done",id:"Host"},
   {type:"assert",selector:"#ready",text:"Start",id:"Player"},{type:"capture",id:"Host"},
   {type:"foundations",selector:"body"},{type:"metrics",id:"Player"},{type:"state"},{type:"storage"},{type:"accessibility"}]};
  await act("saveScenario",{scenario});
  const report=await act("replay",{scenarioId:scenario.id});
  assert.ok(report.success,JSON.stringify(report.results).slice(-600));
  assert.ok(report.images.length);
  const image=await clients[1].raw("lab_runtime",{action:"screenshot",args:{screenshotId:report.images[0]}});
  assert.equal(image.content[1]?.type,"image",image.content[0].text);
  const saved=await act("evidence",{reportId:report.id,workId:task,criterionId:criterion});
  assert.equal(saved.linked,2);
  assert.equal((await clients[0].call("project_query",{view:"links",id:saved.id})).total,2);
  console.log("PASS MCP replay, isolation, snapshots, Knowledge, Plan and Tasks");
  const diff=await desktop("compare",{id:"Host",designId});
  assert.ok(diff.percent>0&&diff.hex);
  await act("saveScenario",{scenario:{...scenario,steps:[{type:"assert",selector:"#ready",text:"Unknown",ms:500}]}});
  assert.equal((await act("replay",{scenarioId:scenario.id})).success,false);
  await act("restart",{profileId:profile.id});
  assert.equal((await act("inspect",{selector:"#ready"})).text,"Start");
  grants[1].disable();
  assert.equal((await desktop("status")).permissions.remote,false);
  await act("stop",{},0);assert.equal((await desktop("status")).running,false);
  await runtime.reset();await assert.rejects(act("status",{},0));
  assert.equal((await desktop("status")).reports.length,2);
  selected=uid();await assert.rejects(desktop("status"));
  console.log("PASS Designs visual comparison, failures, persistence and project isolation");code=0;
 }catch(e){console.error(e);}finally{
  await runtime?.reset();for(const m of clients)await m.close();for(const g of grants)g.disable();
  core.stop();win.destroy();clearTimeout(timer);app.exit(code);
 }
});