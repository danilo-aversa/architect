// Project-scoped derived comparison evidence, shared by authorized Lab MCP
// connections and the trusted local renderer. Never runs arbitrary URLs,
// executables, commands or scripts; captures use the existing isolated Lab.
const fs=require("node:fs/promises"),{join,resolve}=require("node:path"),{randomUUID,createHash}=require("node:crypto");
const {compareObservations,verification,mergeReports,hash,identity,withJourneyEvidence}=require("./implementation-diff.cjs");
const {comparePixels}=require("./ux-visual-comparison.cjs");
const {previewContract}=require("./lab-source-interactions.cjs");
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,REV=/^[1-9]\d{0,18}$/;
const FILE=/^architect-implementation-diff-[a-f0-9]{64}\.json$/,MAX_FILE=12*1024*1024,MAX_CACHE=96*1024*1024,MAX_ENTRIES=24;
const stores=new WeakMap();
const samePath=(a,b)=>process.platform==="win32"?a.toLowerCase()===b.toLowerCase():a===b;
const currentBuild=()=>previewContract({}).application;
function validId(id){if(typeof id!=="string"||!UUID.test(id))throw Error("Choose a valid identifier");return id.toLowerCase();}
function fileKey(project,id){return "architect-implementation-diff-"+hash([validId(project),validId(id)])+".json";}
function summary(r){const {id,createdAt,product,target,intent,fixtureMatch,fixtureMatchBasis,status,reason,coverage,pixel,request,baselineReportId,productRole}=r;
 return {id,createdAt,product,target,intent,fixtureMatch,fixtureMatchBasis,status,reason,coverage,pixel,request,baselineReportId,productRole,groupCount:r.groups.length,verification:r.verification?{status:r.verification.status,reason:r.verification.reason,matched:r.verification.items?.filter(x=>x.status==="candidate-matches").length??0,remaining:r.verification.items?.filter(x=>x.status!=="candidate-matches").length??0}:undefined};
}
function page(items,a){
 const offset=a.offset??0,limit=a.limit??12,budget=a.budgetBytes??16000;
 if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>64||!Number.isInteger(budget)||budget<4000||budget>28000)throw Error("Invalid implementation report page");
 const out=[];let bytes=0;
 for(const item of items.slice(offset,offset+limit)){
  const size=Buffer.byteLength(JSON.stringify(item));
  if(out.length&&bytes+size>budget)break;
  if(size>budget){out.push({...item,changes:(item.changes||[]).slice(0,4),occurrences:item.occurrences?.slice(0,4),detailLimited:true});break;}
  out.push(item);bytes+=size;
 }
 return {items:out,total:items.length,offset,nextOffset:offset+out.length<items.length?offset+out.length:null};
}
class ReportStore{
 constructor(root){this.root=resolve(root);this.busy=false;this.memory=new Map();}
 async dir(){
  const s=await fs.lstat(this.root);
  if(!s.isDirectory()||s.isSymbolicLink()||!samePath(await fs.realpath(this.root),this.root))throw Error("Implementation report cache unavailable");
  return this.root;
 }
 async file(name){
  if(!FILE.test(name))throw Error("Invalid report filename");
  const path=join(await this.dir(),name),s=await fs.lstat(path);
  if(!s.isFile()||s.isSymbolicLink()||s.size>MAX_FILE||!samePath(await fs.realpath(path),path))throw Error("Invalid cached report");
  const r=JSON.parse(await fs.readFile(path,"utf8"));
  if(r.version!==1||!UUID.test(r.id)||!UUID.test(r.projectId)||fileKey(r.projectId,r.id)!==name||!Array.isArray(r.groups)||!Array.isArray(r.checks)||!r.product||!r.target)throw Error("Invalid cached report");
  return {r,path,s};
 }
 async read(project,id){
  const key=fileKey(project,id);
  try{const {r}=await this.file(key);if(r.projectId.toLowerCase()!==validId(project))throw Error("Wrong project");return r;}catch{throw Error("Implementation report unavailable or expired");}
 }
 async entries(project,design){
  const values=[];for(const name of (await fs.readdir(await this.dir())).filter(n=>FILE.test(n)).slice(0,128)){
   try{const item=await this.file(name);if(!project||item.r.projectId.toLowerCase()===validId(project)&&(!design||item.r.target.designId===design))values.push(item);}catch{}
  }
  return values.sort((a,b)=>b.s.mtimeMs-a.s.mtimeMs);
 }
 async save(r,check){
  const name=fileKey(r.projectId,r.id),dir=await this.dir(),path=join(dir,name),temp=join(dir,"architect-implementation-diff-"+randomUUID()+".tmp"),data=JSON.stringify(r);
  if(Buffer.byteLength(data)>MAX_FILE)throw Error("Implementation report exceeds local cache budget");
  try{await fs.writeFile(temp,data,{flag:"wx",mode:0o600});await this.dir();check();await fs.rename(temp,path);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
  let bytes=0;
  for(const [i,item] of (await this.entries()).entries()){
   bytes+=item.s.size;
   if(i<MAX_ENTRIES&&bytes<=MAX_CACHE)continue;
   try{await this.dir();const s=await fs.lstat(item.path);if(s.isFile()&&!s.isSymbolicLink()&&s.mtimeMs===item.s.mtimeMs&&samePath(await fs.realpath(item.path),item.path))await fs.unlink(item.path);}catch{}
  }
 }
 async forget(project,id){
  for(const item of await this.entries(project,id))try{await this.dir();const s=await fs.lstat(item.path);if(s.isFile()&&!s.isSymbolicLink()&&samePath(await fs.realpath(item.path),item.path))await fs.unlink(item.path);}catch{}
 }
}
function configureImplementationDiff(core,cache){const store=new ReportStore(cache);stores.set(core,store);return store;}
function storeFor(lab){const s=stores.get(lab.core);if(!s)throw Error("Implementation comparison cache is unavailable");return s;}
function scope(lab){lab.ensure();if(!lab.architectureShared)throw Error("Architecture read sharing is required for implementation comparisons");validId(lab.projectId);}
async function accessible(lab,r){
 scope(lab);
 const current=await lab.core.call("architecture.get",{projectId:lab.projectId,id:r.target.designId});scope(lab);
 if(current.archived||!current.model?.ui?.source)throw Error("Design is unavailable");
 // Historical reports are still readable if the exact source is retained.
 if(current.revision!==r.target.revision){
  const record=await lab.core.call("architecture.revision",{projectId:lab.projectId,id:r.target.designId,revision:r.target.revision});scope(lab);
  if(record.model?.ui?.source?.rootHash!==r.target.rootHash)throw Error("Report source no longer available");
 }else if(current.model.ui.source.rootHash!==r.target.rootHash)throw Error("Report source changed");
 return {targetStale:current.revision!==r.target.revision,referenceBuildChanged:JSON.stringify(currentBuild())!==JSON.stringify(r.product.application)};
}
async function resolveOwners(lab,report){
 const owners=Object.create(null),anchors=[...new Set(report.groups.filter(g=>g.reference&&g.match==="unique").map(g=>g.anchor))].slice(0,48);
 for(let i=0;i<anchors.length;i+=6)await Promise.all(anchors.slice(i,i+6).map(async anchor=>{
  if(!/^[a-zA-Z0-9._:-]{1,160}$/.test(anchor))return;
  const g=report.groups.find(g=>g.anchor===anchor&&g.reference);
  try{
   const resolved=await lab.core.call("architecture.shared.prototype.source.resolve",{projectId:lab.projectId,reference:g.reference,budgetBytes:2048});scope(lab);
   if(resolved.hash&&resolved.path&&resolved.revision===report.target.revision){
    const owner=resolved.sourceOwner;
    owners[anchor]=owner&&owner.id&&owner.path?{id:owner.id,path:owner.path,revision:owner.revision,rootHash:owner.rootHash,locked:owner.locked===true}:{id:report.target.designId,path:resolved.path,revision:report.target.revision,locked:false};
   }
  }catch{scope(lab);}
 }));
 return owners;
}
function pixelEvidence(product,target){
 const {nativeImage}=require("electron"),{width,height}=product.imageSize;
 const before=nativeImage.createFromBuffer(product.bytes),after=nativeImage.createFromBuffer(target.bytes);
 if(before.isEmpty()||after.isEmpty())throw Error("Invalid capture pixels");
 const {overlay,...pixel}=comparePixels(before.toBitmap(),after.toBitmap(),width,height,{includeDiff:true});
 const bytes=overlay?nativeImage.createFromBitmap(overlay,{width,height,scaleFactor:1}).toPNG():null;
 return {pixel,diff:bytes&&bytes.length<=2*1024*1024?bytes.toString("base64"):null};
}
async function run(lab,store,a){
 scope(lab);
 if(store.busy)throw Error("An implementation comparison is already running");
 const id=validId(a.id),revision=String(a.revision??"");
 if(!REV.test(revision))throw Error("Choose an exact design revision");
 if(typeof a.productScenario!=="string"||typeof a.theme!=="string"||typeof a.viewport!=="string")throw Error("Choose the installed scenario, theme and viewport");
 if(a.intent!=null&&!["review","implementation"].includes(a.intent))throw Error("Invalid comparison intent");
 if(a.fixtureMatch!=null&&typeof a.fixtureMatch!=="boolean")throw Error("Invalid fixture match declaration");
 store.busy=true;
 try{
 const baseline=a.baselineReportId?await store.read(lab.projectId,a.baselineReportId):null;
 if(baseline)await accessible(lab,baseline);
 const request={id,revision,productScenario:a.productScenario,theme:a.theme,viewport:a.viewport,scenario:a.scenario??null,parameters:a.parameters??null,steps:a.steps??[],journey:a.journey??null,mappings:a.mappings??[],fixtureMatch:a.fixtureMatch===true,intent:a.intent??"review",sourceJourney:a.sourceJourney??null,behaviorMappings:a.behaviorMappings??[]};
 if(request.sourceJourney!==null&&(request.sourceJourney!=="keyboard-navigation"||request.journey!=="shell-keyboard"||request.steps.length))throw Error("Choose the matching built-in keyboard journey without source steps");
 if(!Array.isArray(request.behaviorMappings)||request.behaviorMappings.length>24||request.behaviorMappings.some(m=>!m||typeof m.productStep!=="string"||!Number.isInteger(m.sourceIndex)||m.sourceIndex<1||m.sourceIndex>request.steps.length||!["assertVisible","assertText","waitFor"].includes(request.steps[m.sourceIndex-1]?.action)))throw Error("Map installed assertions to explicit prototype assertion steps");
 if(request.behaviorMappings.length&&(!request.journey||request.sourceJourney))throw Error("Explicit behavior mappings need an installed journey and source assertion recipe");
 if(baseline&&JSON.stringify(request)!==JSON.stringify({...baseline.request,sourceJourney:baseline.request.sourceJourney??null,behaviorMappings:baseline.request.behaviorMappings??[]}))throw Error("Candidate must reuse the exact reference report request");
  const current=await lab.core.call("architecture.get",{projectId:lab.projectId,id});scope(lab);
  if(current.archived||current.model?.ui?.source?.format!=="architect-source-v1")throw Error("Choose an executable design");
  const exact=current.revision===revision?current:await lab.core.call("architecture.revision",{projectId:lab.projectId,id,revision});scope(lab);
  if(exact.revision!==revision||!exact.model?.ui?.source?.rootHash)throw Error("Design revision unavailable");
  // Reuse derived evidence only for an identified packaged build and exact input.
  const build=currentBuild();
  if(!baseline&&!a.refresh&&build.commit&&build.build){
   for(const {r} of await store.entries(lab.projectId,id)){
    if(r.productRole!=="installed-reference"||!r.product.packaged||r.status==="incomparable"||r.target.rootHash!==exact.model.ui.source.rootHash||JSON.stringify(r.request)!==JSON.stringify(request)||JSON.stringify(r.product.application)!==JSON.stringify(build))continue;
    const freshness=await accessible(lab,r);scope(lab);return {...summary(r),...freshness,cached:true,...page(r.groups,a)};
   }
  }
  const before=await lab.capture({scenario:request.productScenario,theme:request.theme,viewport:request.viewport,journey:request.journey??undefined});scope(lab);
  const target=await lab.call("ui.source_preview",{id,revision,operation:request.sourceJourney?"journey":"capture",journey:request.sourceJourney??undefined,theme:request.theme,viewport:request.viewport,scenario:request.scenario??undefined,parameters:request.parameters??undefined,steps:request.steps,budgetBytes:16000});scope(lab);
  const product=lab.get(before.id),prototype=lab.get(target.id);
  if(prototype.conditions?.rootHash!==exact.model.ui.source.rootHash)throw Error("Design source changed during capture");
  const opts={fixtureMatch:request.fixtureMatch,mappings:request.mappings,intent:request.intent};
  let report=compareObservations(product,prototype,opts),diff=null;
  if(report.status!=="incomparable"){
   const owners=await resolveOwners(lab,report);scope(lab);
   const p=pixelEvidence(product,prototype);diff=p.diff;
   report=compareObservations(product,prototype,{...opts,owners,pixel:p.pixel});
  }
  report=withJourneyEvidence(report,product,prototype,request);
  report={...report,id:randomUUID(),projectId:validId(lab.projectId),createdAt:new Date().toISOString(),request,
   productRole:baseline?"candidate":"installed-reference",baselineReportId:baseline?.id??null,
   images:{product:product.bytes.toString("base64"),prototype:prototype.bytes.toString("base64"),difference:diff}};
  if(baseline)report.verification=verification(baseline,report);
  const freshness=await accessible(lab,report);scope(lab);
  await store.save(report,()=>scope(lab));scope(lab);
  return {...summary(report),...freshness,...page(report.groups,a)};
 }finally{store.busy=false;}
}
function image(r,a){
 const {nativeImage}=require("electron");
 const kind=a.image??"product";
 if(!["product","prototype","difference"].includes(kind)||typeof r.images?.[kind]!=="string")throw Error("Comparison image unavailable");
 let bytes=Buffer.from(r.images[kind],"base64");
 if(bytes.length>2*1024*1024)throw Error("Image exceeds evidence budget");
 if(a.groupId&&kind!=="difference"){
  const g=r.groups.find(g=>g.id===a.groupId);if(!g)throw Error("Difference group not found");
  const rect=kind==="product"?g.beforeRect:g.afterRect,reference=kind==="product"?r.product:r.target;
  if(rect){
   const {width,height}=reference.imageSize,pixels=nativeImage.createFromBuffer(bytes).toBitmap();
   if(pixels.length!==width*height*4)throw Error("Unexpected evidence dimensions");
   const x0=Math.max(0,Math.floor(rect.x*width/reference.viewport.width)),x1=Math.min(width,Math.ceil((rect.x+rect.width)*width/reference.viewport.width));
   const y0=Math.max(0,Math.floor(rect.y*height/reference.viewport.height)),y1=Math.min(height,Math.ceil((rect.y+rect.height)*height/reference.viewport.height));
   if(x1>x0&&y1>y0){
    const mark=(x,y)=>pixels.writeUInt32LE(0xff47b9ff,(y*width+x)*4);
    for(let i=0;i<2&&x1-x0>i*2&&y1-y0>i*2;i++){
     for(let x=x0+i;x<x1-i;x++){mark(x,y0+i);mark(x,y1-1-i);}
     for(let y=y0+i;y<y1-i;y++){mark(x0+i,y);mark(x1-1-i,y);}
    }
    const derived=nativeImage.createFromBitmap(pixels,{width,height,scaleFactor:1}).toPNG();if(derived.length<=2*1024*1024)bytes=derived;
   }
  }
 }
 return {reportId:r.id,kind,groupId:a.groupId??null,mime:"image/png",sha256:createHash("sha256").update(bytes).digest("hex"),imageBase64:bytes.toString("base64")};
}
async function implementationDiff(lab,a){
 scope(lab);const store=storeFor(lab),action=a.action??"run";
 if(action==="run")return run(lab,store,a);
 if(action==="list"){
  const id=a.id?validId(a.id):null,items=[];
  for(const {r} of await store.entries(lab.projectId,id)){
   try{items.push({...summary(r),...await accessible(lab,r)});}catch{scope(lab);}
  }
  return {application:currentBuild(),...page(items,a)};
 }
 if(action==="merge"){
  if(!Array.isArray(a.reportIds)||!a.reportIds.length||a.reportIds.length>8)throw Error("Choose 1–8 implementation reports");
  const reports=[];for(const id of [...new Set(a.reportIds)]){const r=await store.read(lab.projectId,id);await accessible(lab,r);reports.push(r);}
  return {reports:reports.map(r=>({id:r.id,product:r.product,target:r.target,status:r.status})),...page(mergeReports(reports),a)};
 }
 const r=await store.read(lab.projectId,a.reportId),freshness=await accessible(lab,r);
 if(action==="image")return image(r,a);
 if(action==="read"){
  const list=a.category?r.groups.filter(g=>g.category===a.category):r.groups;
  if(a.groupId){const group=list.find(g=>g.id===a.groupId);if(!group)throw Error("Difference group unavailable");return {...summary(r),...freshness,group};}
  const items=list.map(g=>({...g,candidateStatus:r.verification?.items?.find(i=>i.id===g.id)?.status}));
  if(a.verificationOnly)return {...summary(r),...freshness,...page(r.verification?.items??[],a)};
  return {...summary(r),...freshness,...page(items,a)};
 }
 throw Error("Unknown implementation comparison operation");
}
function forgetImplementationDiff(core,project,id){return stores.get(core)?.forget(project,id).catch(()=>{});}
module.exports={configureImplementationDiff,implementationDiff,forgetImplementationDiff,ReportStore};
