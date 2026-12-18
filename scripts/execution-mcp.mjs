// End-to-end Plan use through the two installed stdio profiles. The product
// evidence below is synthetic. No external model, tenant or repository is used.
import assert from "node:assert/strict";
import {randomUUID as uuid} from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import {CoreClient} from "../apps/desktop/core-client.cjs";
import {LocalAccess} from "../apps/desktop/local-access.cjs";

const binaries=resolve(process.argv[2]||"target/debug");
const exe=name=>join(binaries,name+(process.platform==="win32"?".exe":""));
const temp=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-plan-"));
const core=new CoreClient(exe("architect-core"),join(temp,"test.sqlite"));
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const sample=(values,q)=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*q)-1];
const stats=values=>({p50:+sample(values,.5).toFixed(2),p95:+sample(values,.95).toFixed(2)});
const modelTools=["project_status","plan_update","next_work","work_result"];
const clients=[],grants=[];
async function open(projectId,mode,scope,slot){
 const dir=await mkdtemp(join(temp,"client-"));
 const grant=new LocalAccess(core,dir,exe("architect-mcp"),()=>{},()=>{},mode,slot?uuid():null);
 grants.push(grant);
 await grant.enable(projectId,false,{remoteAcknowledged:mode==="remote",...scope,...(slot&&{
  workerSlotId:slot.id,workerConversationId:slot.conversationId
 })});
 const m=openPrototypeMcp(exe("architect-mcp"),grant.path);
 clients.push(m);
 const catalog=await m.start(),tools=catalog.filter(t=>modelTools.includes(t.name));
 assert.equal(tools.length,4);
 for(const tool of tools)assert.equal(tool.inputSchema.additionalProperties,false,tool.name);
 const metrics=[];
 const call=async(name,args={})=>{
  const before=performance.now();
  const result=await m.raw(name,args);
  const elapsed=performance.now()-before;
  assert.ok(!result.isError,name+" "+JSON.stringify(result.content));
  if(args.budgetBytes)assert.ok(bytes(result)<=args.budgetBytes,name);
  metrics.push({name,ms:+elapsed.toFixed(2),input:bytes({name,arguments:args}),output:bytes(result)});
  return JSON.parse(result.content[0].text);
 };
 return {grant,m,tools,call,metrics,catalogBytes:bytes(catalog)};
}
const direction={collaboration:true,direction:true,planShared:true};
const work=(id,title,criterionIds=[])=>({op:"createWork",id,title,objective:title,criterionIds,workAcceptance:"Observable: "+title});
const edge=(predecessorWorkId,successorWorkId)=>({op:"putDependency",id:uuid(),predecessorWorkId,successorWorkId,rationale:"Read data from the earlier output"});
function scope(){
 const plan=uuid(),included=uuid(),excluded=uuid(),save=uuid(),target=uuid(),increment=uuid();
 const operations=[
  {op:"createPlan",id:plan,productGoal:"Local notes",targetDescription:"Desktop package",constraints:"Offline"},
  {op:"putOutcome",id:included,title:"Write and reopen notes",disposition:"Included"},
  {op:"putOutcome",id:excluded,title:"Cloud synchronization",disposition:"Excluded"},
  {op:"putCriterion",id:save,outcomeId:included,statement:"Note survives restart",scope:"storage",verificationBasis:"Increment",evidenceKind:"test"},
  {op:"putCriterion",id:target,outcomeId:included,statement:"Package launches",verificationBasis:"Target",evidenceKind:"test"},
  {op:"putIncrement",id:increment,title:"Notes",usableOutcome:"Open a saved note",order:1},
  {op:"adoptScope",reason:"Fixture mandate"}
 ];
 return {operations,included,excluded,save,target,increment};
}
const basic=projectRef=>({projectRef,requestId:uuid()});
const take=projectRef=>({...basic(projectRef),mode:"take",budgetBytes:6144});
const finish=(p,more={})=>({...basic(p.projectRef),subject:{workId:p.workId},claimId:p.claimId,
 expectedWorkRevision:p.workRevision,workBasisRevision:p.workBasisRevision,dependencyBasis:p.dependencyBasis,
 resultKind:"Completed",summary:"Implemented note storage",resultBasis:"build-101",budgetBytes:3072,...more});
const proof=(criterionId,data)=>({id:uuid(),criterionId,criterionRevision:"1",evidenceKind:"test",
 result:"Pass",observation:"Sample note reopened",reference:"fixture/restart",...data});
async function journey(mode){
 const {id:projectId}=await core.call("project.create",{name:"Notes "+mode});
 const registerId=uuid();
 await core.call("register.create",{projectId,registerId,name:"Delivery"});
 const {m,call,metrics,tools,catalogBytes}=await open(projectId,mode,{...direction,registerId,registerWrite:true});
 const {projectRef,kind}=await call("project_status");
 assert.equal(kind,"no_plan");
 assert.ok(projectRef);
 const overview=await call("project_overview");
 assert.equal(overview.projectRef,projectRef);
 assert.equal(overview.access.transport,mode);
 assert.equal(overview.access.plan.edit,"plan_update");
 assert.ok(overview.access.plan.dependencies.includes("putDependency"));
 assert.equal(overview.access.register.write,true);
 assert.equal(overview.access.register.name,"Delivery");
 await call(overview.access.register.read);
 const legacy=await open(projectId,mode,{collaboration:true,direction:true});
 await legacy.m.denied("project_status",{});
 const limited=await legacy.call("project_overview");
 assert.equal(limited.access.plan,"private");
 assert.equal(limited.access.register.scope,"project");
 assert.equal((await legacy.call("shared_register_info")).registerId,registerId);
 const second=uuid();
 await core.call("register.create",{projectId,registerId:second,name:"Timeline"});
 const catalog=await legacy.call("shared_register_info");
 assert.equal(catalog.items.length,2);
 assert.equal((await call("shared_register_info",{listRegisters:true,limit:1})).nextOffset,1);
 assert.equal((await call("shared_register_info",{registerId:second})).name,"Timeline");
 const foreign=await core.call("project.create",{name:"Unrelated"});
 const hidden=uuid();
 await core.call("register.create",{projectId:foreign.id,registerId:hidden,name:"Hidden"});
 assert.equal((await legacy.m.raw("shared_register_info",{registerId:hidden})).isError,true);
 assert.equal((await legacy.call("shared_register_info")).items.length,2);
 const reader=await open(projectId,mode,{collaboration:true,planShared:true});
 const {operations,save,target,excluded,increment}=scope();
 const db=uuid(),editor=uuid(),cloud=uuid();
 operations.push(
  {...work(editor,"Read note",[save]),incrementId:increment},
  work(db,"Persist note"),
  {...work(cloud,"Only cloud"),outcomeIds:[excluded],priority:"Urgent"},
  edge(db,editor)
 );
 const batch={...basic(projectRef),operations};
 await reader.m.denied("plan_update",batch);
 await reader.m.denied("next_work",take(projectRef));
 await assert.rejects(m.call("plan_update",{...batch,projectRef:uuid()}),/project/i);
 await assert.rejects(m.call("plan_update",{...batch,operations:[...operations,edge(editor,db)]}),/cycle|W-0/i);
 assert.equal((await call("project_status")).kind,"no_plan");
 const saved=await call("plan_update",batch);
 assert.ok(saved.saved);
 assert.equal((await call("plan_update",batch)).replayed,true);
 assert.equal((await core.call("execution.status",{projectId})).plan.scopeState,"Active");
 assert.equal((await reader.call("next_work",{mode:"peek"})).workId,db);
 const taskStatus=async()=> (await call("project_status",{view:"work",ids:[db]})).items.find(v=>v.id===db);
 const dbState=await taskStatus();
 const hold={op:"setBlock",id:db,revision:dbState.revision,linkRevision:dbState.linkRevision,reason:"Waiting for a test dataset",resumeWhen:"Dataset published",scope:"storage"};
 await call("plan_update",{...basic(projectRef),operations:[hold]});
 const blocked=await taskStatus();
 assert.equal(blocked.blocker.cause,hold.reason);
 assert.equal(blocked.prerequisitesReady,true);
 assert.equal(blocked.operationalState,"Blocked");
 assert.notEqual((await reader.call("next_work",{mode:"peek"})).kind,"Work");
 await assert.rejects(m.call("plan_update",{...basic(projectRef),operations:[hold]}));
 await call("plan_update",{...basic(projectRef),operations:[{op:"resolveBlock",id:db,revision:blocked.revision,linkRevision:blocked.linkRevision,reason:"Dataset published"}]});
 const handoff=await reader.call("project_query",{view:"handoff",depth:2,budgetBytes:16384});
 assert.equal(handoff.plan.next.workId,db);
 assert.equal(handoff.items[0].id,db);
 assert.equal(handoff.items[0].operationalState,"Ready");
 const input=take(projectRef);
 await assert.rejects(m.call("next_work",{...input,budgetBytes:100}));
 const other=await open(projectId,mode,direction);
 const [p,q]=await Promise.all([call("next_work",input),other.call("next_work",take(projectRef))]);
 const first=p.kind==="Work"?p:q,denied=p.kind==="Work"?q:p;
 assert.equal(first.workId,db);
 assert.ok(first.claimId);
 assert.ok(!JSON.stringify(denied).includes(first.claimId));
 assert.notEqual(denied.kind,"Work");
 const resume=await other.call("next_work",{mode:"resume",projectRef,claimId:first.claimId,workId:db});
 assert.equal(resume.claimId,first.claimId);
 const completion=finish(first);
 await reader.m.denied("work_result",completion);
 assert.ok((await call("work_result",completion)).saved);
 assert.ok((await call("work_result",completion)).replayed);
 await assert.rejects(m.call("work_result",{...completion,summary:"Different intent"}));
 const start=metrics.length;
 const next=await call("next_work",take(projectRef));
 assert.equal(next.workId,editor);
 const evidence=proof(save,{scope:"storage",subject:"build-102",afterChange:true});
 await assert.rejects(m.call("work_result",finish(next,{evidence:[{...evidence,scope:"another environment"}]})),/scope/i);
 const receipt=await call("work_result",finish(next,{summary:"Reopened the sample note",resultBasis:"build-102",evidence:[evidence]}));
 assert.ok(receipt.saved&&!receipt.stale);
 const ordinary=metrics.slice(start);
 assert.equal(ordinary.length,2);
 const candidate={id:uuid(),identity:"v1.0.0",reference:"fixture/installer"};
 await call("plan_update",{...basic(projectRef),operations:[{op:"setCandidate",candidate}]});
 const verify=async (criterionId,data)=>call("work_result",{...basic(projectRef),subject:{criterionId},
  resultKind:"verification",summary:"Candidate validation",evidence:[proof(criterionId,{candidateId:candidate.id,...data})]});
 await verify(save,{scope:"storage",carryFrom:evidence.id,observation:"The editor and database are identical to build-102"});
 const action=await call("next_work",take(projectRef));
 assert.equal(action.kind,"Action");
 assert.equal(action.action,"verify");
 await verify(target,{observation:"Installed and launched v1.0.0"});
 assert.equal((await call("next_work",take(projectRef))).kind,"Complete");
 assert.equal((await call("project_status")).completion.complete,true);
 const newer={id:uuid(),identity:"v1.1.0",reference:"fixture/newer"};
 await call("plan_update",{...basic(projectRef),operations:[{op:"setCandidate",candidate:newer}]});
 assert.equal((await call("project_status")).completion.complete,false);
 assert.equal((await call("next_work",{mode:"peek"})).kind,"Action");
 // Existing Direction flow for the same task, with no Plan rights on this connection.
 const oldId=uuid();
 await core.call("work.save",{projectId,requestId:uuid(),id:oldId,title:"Read note",objective:"Read note",
  owner:"",area:"",links:"",nextAction:"",status:"Open",priority:"Normal"});
 await legacy.call("context_for_task",{id:oldId});
 const old=await legacy.call("get_work_item",{id:oldId});
 await legacy.call("save_work_item",{requestId:uuid(),id:oldId,revision:old.revision,status:"Done",links:"fixture/restart"});
 console.log(JSON.stringify({mode,catalogBytes,addedSchemas:bytes(tools),ordinary,
  planning:metrics.find(x=>x.name==="plan_update"),legacyWork:legacy.metrics}));
 return tools;
}
async function coordinated(){
 const {id:projectId}=await core.call("project.create",{name:"Worker project"});
 const {call}=await open(projectId,"local",direction);
 const {projectRef}=await call("project_status");
 const {operations,save}=scope(),id=uuid(),hidden=uuid();
 operations.push(work(id,"Assigned",[save]),work(hidden,"Private elsewhere",[save]));
 await call("plan_update",{...basic(projectRef),operations});
 const create=()=>core.call("chat.create",{projectId,requestId:uuid(),id:uuid(),label:"QA",role:"Tester",area:"",provider:"",link:""});
 const reserve=({id:slot,revision,conversationId})=>call("reserve_chat",{requestId:uuid(),id:slot,revision,conversationId,workIds:[id],brief:"Check restart"});
 const slot=await create(),rival=await create();
 await reserve(slot);
 await assert.rejects(reserve(rival));
 const worker=await open(projectId,"remote",{planShared:true},slot);
 const only=await worker.call("project_status",{view:"work"});
 assert.ok(!JSON.stringify(only).includes(hidden)&&!JSON.stringify(only).includes("Private elsewhere"));
 const request=take(projectRef),active=await worker.call("next_work",request);
 assert.equal(active.workId,id);
 assert.equal((await core.call("chat.get",{projectId,id:slot.id})).availability,"Busy");
 const current=await core.call("chat.get",{projectId,id:slot.id});
 const successor=await core.call("chat.handoff",{projectId,id:slot.id,requestId:uuid(),revision:current.revision,
  conversationId:slot.conversationId,note:"Continue the active assignment",provider:"",link:""});
 await assert.rejects(worker.m.call("next_work",request));
 await assert.rejects(worker.m.call("work_result",finish(active)));
 const next=await open(projectId,"local",{planShared:true},successor);
 const resumed=await next.call("next_work",{mode:"resume",projectRef,workId:id});
 assert.equal(resumed.workId,id);
 const partial=finish(resumed,{resultKind:"Partial",summary:"Stored sample",nextAction:"Reopen fixture"});
 assert.ok((await next.call("work_result",partial)).saved);
 assert.equal((await core.call("chat.get",{projectId,id:slot.id})).availability,"Free");
 await assert.rejects(next.m.call("work_result",partial));
 console.log("PASS exclusive reservation, scoped worker, handoff, predecessor revocation and release");
}

async function benchmark(size){
 const {id:projectId}=await core.call("project.create",{name:"DAG "+size});
 const {projectRef}=await core.call("execution.status",{projectId});
 const {operations,save}=scope(),ids=Array.from({length:size},()=>uuid());
 for(const [i,id] of ids.entries()){
  operations.push(work(id,"Persist article "+i,i===size-1?[save]:[]));
  if(i)operations.push(edge(ids[i-1],id));
  if(i>1)operations.push(edge(ids[i-2],id));
 }
 while(operations.length){
  await core.call("execution.update",{projectId,...basic(projectRef),operations:operations.splice(0,32),budgetBytes:32768});
 }
 const peek={mode:"peek",budgetBytes:6144};
 const measure=async(label,run)=>{
  const series=[];
  for(let i=0;i<21;i++){
   const now=performance.now();
   const r=await run();
   series.push(performance.now()-now);
   assert.equal(r.workId,ids[0]);
  }
  console.log(JSON.stringify({size,edges:size*2-3,label,firstMs:+series.shift().toFixed(2),warmMs:stats(series)}));
 };
 await measure("Core stdio",()=>core.call("execution.next",{projectId,...peek}));
 for(const mode of ["local","remote"]){
  const client=await open(projectId,mode,direction);
  await measure("MCP "+mode,()=>client.call("next_work",peek));
  console.log(JSON.stringify(client.metrics.at(-1)));
 }
}

try{
 const local=await journey("local");
 assert.deepEqual(await journey("remote"),local);
 await coordinated();
 if(process.argv.includes("--bench")){
  await benchmark(100);
  await benchmark(500);
 }
 console.log("PASS Project Plan via desktop Core, Local and Remote stdio");
}finally{
 try{await Promise.all(clients.map(m=>m.close()));}
 finally{
  for(const g of grants)g.disable();
  core.stop();
  await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 }
}
