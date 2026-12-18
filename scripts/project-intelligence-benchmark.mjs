// Protocol comparisons use the existing single-record tools and the new tools
// over the same isolated database and transport. No provider usage is measured.
import assert from "node:assert/strict";
import {randomUUID as uid} from "node:crypto";
import {performance} from "node:perf_hooks";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import {CoreClient} from "../apps/desktop/core-client.cjs";
import {LocalAccess} from "../apps/desktop/local-access.cjs";

const temp=await mkdtemp(join(tmpdir(),"architect-protocol-"));
const exe=name=>resolve("target/debug",name+(process.platform==="win32"?".exe":""));
const core=new CoreClient(exe("architect-core"),join(temp,"test.sqlite"));
const grant=new LocalAccess(core,temp,exe("architect-mcp"),()=>{});
const bytes=v=>Buffer.byteLength(JSON.stringify(v));
let m,run;
async function call(name,args){
 const raw=await m.raw(name,args);
 assert.ok(!raw.isError,JSON.stringify(raw.content).slice(0,320));
 if(run){run.calls++;run.in+=bytes({name,arguments:args});run.out+=bytes(raw);}
 return JSON.parse(raw.content[0].text);
}
async function measure(label,f){
 const t=performance.now();run={label,calls:0,in:0,out:0};
 const data=await f();
 console.log(JSON.stringify({...run,ms:Math.round(performance.now()-t),estimatedTokens:Math.ceil((run.in+run.out)/4)}));
 run=null;return data;
}
const batches=async(items,size,f)=>{for(let i=0;i<items.length;i+=size)await f(items.slice(i,i+size));};
const edit=operations=>call("project_edit",{operations,requestId:uid(),budgetBytes:32768});
const query=(view,args={})=>call("project_query",{view,limit:100,budgetBytes:32768,...args});
const many=(n,create)=>Array.from({length:n},(_,i)=>create(i));
async function seed(large){
 const {id}=await core.call("project.create",{name:large?"Large":"Medium"});
 await grant.enable(id,true,{collaboration:true,direction:true,planShared:true,architectureShared:true,architectureWrite:true});
 const {projectRef}=await call("project_overview",{});
 const note=(kind,title)=>({id:uid(),op:"note.create",title,kind,provenance:"Declared",body:title,summary:""});
 const requirements=many(large?1000:100,i=>note("Requirement","SEC-"+String(i).padStart(3,"0")));
 const glossary=many(large?1000:200,i=>note("Glossary","DataSource"+i));
 const decisions=many(large?500:50,i=>note("Decision","Décision "+i));
 const all=[...requirements,...glossary,...decisions];
 glossary[0].title="AccessControlPolicy";
 decisions[0].body="Background information. ".repeat(8000);
 const entities=many(large?1000:100,i=>({op:"entity.create",id:uid(),kind:"Component",name:"Component "+i,status:"Planned",description:""}));
 const edges=many(large?10000:500,i=>({op:"edge.create",id:uid(),fromId:entities[i%entities.length].id,targetId:requirements[Math.floor(i/entities.length)].id,targetKind:"note",relation:"requires",rationale:""}));
 const work=many(large?500:50,i=>({op:"createWork",id:uid(),title:"Build "+i,objective:"Install unit "+i,workAcceptance:"Observable output"}));
 const dependencies=[];
 for(let gap=1;dependencies.length<(large?2000:100);gap++)
  for(let i=gap;i<work.length&&dependencies.length<(large?2000:100);i++)
   dependencies.push({op:"putDependency",id:uid(),predecessorWorkId:work[i-gap].id,successorWorkId:work[i].id,rationale:"Uses prior result"});
 console.log(JSON.stringify({notes:all.length,entities:entities.length,links:edges.length,tasks:work.length,dependencies:dependencies.length}));
 await measure("populate",async()=>{
  await batches([...all,...entities,...edges],100,edit);
  await edit([{op:"classify",id:glossary[0].id,domain:"note",revision:"0",aliases:["Autorizzazione"],metadata:{logicalId:"AUTH-012"}}]);
  await batches([{op:"createPlan",id:uid(),productGoal:"Test",targetDescription:"Fixture",constraints:""},...work,...dependencies],32,operations=>call("plan_update",{projectRef,operations,requestId:uid(),budgetBytes:32768}));
 });
 const sample=requirements.slice(0,100);
 for(const legacy of [true,false]){
  const label=legacy?"existing":"project";
  await measure(label+" verify records",async()=>{
   const got=new Map();
   if(legacy){for(const {id} of sample){const n=await call("get_knowledge",{id});got.set(id,n.revision);}}
   else{
    let offset=0;
    do{
     const page=await query("records",{ids:sample.map(n=>n.id),fields:["revision"],offset});
     for(const n of page.items)got.set(n.id,n.revision);
     offset=page.nextOffset;
    }while(offset!==null);
   }
   for(const n of sample)assert.equal(got.get(n.id),"1");
  });
  const units=entities.slice(0,100),subset=edges.filter(e=>units.some(n=>n.id===e.fromId));
  await measure(label+" verify relationships",async()=>{
   const got=new Map();
   if(legacy){
    for(const {id} of units){
     const page=await call("architecture_relationships",{id,limit:20,budgetBytes:32768});
     for(const e of page.items)got.set(e.id,[id,e.target.id,e.relation,e.revision]);
    }
   }else{
    await batches(subset,100,async part=>{
     let offset=0;
     do{
      const page=await query("links",{ids:part.map(e=>e.id),offset,origin:"architecture"});
      for(const e of page.items)got.set(e.id,[e.from.split(":")[1],e.to.split(":")[1],e.relation,e.revision]);
      offset=page.nextOffset;
     }while(offset!==null);
    });
   }
   for(const e of subset)assert.deepEqual(got.get(e.id),[e.fromId,e.targetId,e.relation,"1"]);
  });
  const cases=[["SEC-042",sample[42]],["Decision 1",decisions[1]],["AccessControlPolicy",glossary[0]],["access_control_policy",glossary[0]],["access-control-policy",glossary[0]],["AUTH-012",glossary[0]],["Autorizzazione",glossary[0]]];
  const ranks=[];
  await measure(label+" retrieval",async()=>{
   for(const [q,expected] of cases){
    const hits=legacy?await call("search_knowledge",{query:q,limit:5}):await query("search",{query:q,limit:5});
    ranks.push(hits.items.findIndex(n=>n.id===expected.id)+1);
   }
  });
  console.log(JSON.stringify({label,ranks,first:ranks.filter(r=>r===1).length,recalled:ranks.filter(Boolean).length}));
  if(!legacy)assert.ok(ranks.every(r=>r===1));
 }
 const shared=entities.slice(0,5);
 const before=await measure("existing overlapping context",async()=>{
  const results=[];
  for(const n of shared)results.push(...(await call("architecture_relationships",{id:n.id,limit:20,budgetBytes:32768})).items.map(e=>e.target.id));
  return results;
 });
 const after=await measure("project overlapping context",async()=>{
  const rows=await query("search",{ids:[...new Set(before)],fields:["title","revision"]});
  return rows.items.map(n=>n.id);
 });
 assert.deepEqual(new Set(after),new Set(before));
 console.log(JSON.stringify({duplicateTargetsBefore:before.length-new Set(before).size,duplicateTargetsAfter:after.length-new Set(after).size,knownIdsRequired:true}));
 const root={domain:"entity",id:entities[0].id,depth:2,limit:40};
 const packet=await measure("context",()=>query("context",root));
 assert.equal(new Set(packet.items.map(n=>n.domain+":"+n.id)).size,packet.items.length);
 const same=await measure("resume",()=>query("context",{...root,knownRevision:packet.revision}));
 assert.ok(same.unchanged);
 console.log(JSON.stringify({client:process.resourceUsage(),duplicateNodes:0,humanInterventions:0}));
}
try{
 m=openPrototypeMcp(exe("architect-mcp"),grant.path);
 await m.start();
 await seed(process.argv.includes("--large"));
}finally{
 if(m)await m.close();
 grant.disable();core.stop();
 await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
