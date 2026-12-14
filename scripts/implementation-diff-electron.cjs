// Real compiled product renderer vs an actual executable source capture.
// Only the project/Core store is an isolated fixture. Neither DOM is mocked.
const {app}=require("electron"),assert=require("node:assert/strict"),{mkdtemp,rm}=require("node:fs/promises"),{join}=require("node:path"),{randomUUID,createHash}=require("node:crypto");
const {registerPrototypeScheme,PrototypeRuntime}=require("../apps/desktop/prototype-runtime.cjs");
const {VisualLab}=require("../apps/desktop/ux-lab.cjs");
const {configureImplementationDiff,ReportStore}=require("../apps/desktop/implementation-diff-service.cjs");
registerPrototypeScheme();app.on("window-all-closed",()=>{});
const projectId=randomUUID(),id=randomUUID(),foreign=randomUUID();
let record,rt,lab,temp;
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(height){
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><title>Comparison fixture</title><style>*{box-sizing:border-box}body{margin:0;background:#17191e;color:#f0f1f4}header{width:100%;height:'+height+'px;background:rgb(112, 43, 74);display:flex;align-items:center;padding:12px}button{font:14px sans-serif}</style><body><header data-architect-id="topbar"><strong>Target header</strong></header><button data-architect-id="new-action">New control</button></body></html>';
 const bytes=Buffer.from(html),tree=[{path:"index.html",size:bytes.length,hash:sha(bytes)}];
 record={manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},bytes,tree,rootHash:sha(JSON.stringify(tree))};
}
const core={async call(method,a){
 if(method==="architecture.ui.quality_rules")return {rules:[]};
 if(method==="architecture.shared.prototype.source.resolve")return {status:"unresolved"};
 assert.equal(a.projectId,projectId);assert.equal(a.id,id);
 if(method==="architecture.get"||method==="architecture.revision")return {id,revision:"1",archived:false,model:{ui:{key:"prototype.implementation-qa",source:{format:"architect-source-v1",rootHash:record.rootHash}}}};
 assert.equal(method,"architecture.prototype.source.read");
 if(!a.path)return {id,revision:"1",manifest:record.manifest,items:record.tree,rootHash:record.rootHash,nextOffset:null};
 assert.equal(a.path,"index.html");return {hash:record.tree[0].hash,offset:a.offset,hex:record.bytes.subarray(a.offset,a.offset+a.limit).toString("hex")};
}};
app.whenReady().then(async()=>{
 temp=await mkdtemp(join(app.getPath("temp"),"architect-implementation-diff-"));
 rt=new PrototypeRuntime({core,selected:()=>projectId,notify:()=>{}});
 configureImplementationDiff(core,await require("node:fs/promises").realpath(temp));
 lab=new VisualLab({core,projectId,temp,architectureShared:true,architectureWrite:false,isActive:()=>true});
 // Measure the actual product header before creating the intentional target.
 const captured=await lab.capture({scenario:"overview",theme:"dark",viewport:"1320x850"});
 const product=lab.get(captured.id),header=product.inspection.semantic.nodes.find(n=>n.anchor==="topbar"&&n.visible);
 assert.ok(header,"Installed-renderer adapter must observe a real topbar");
 const targetHeight=header.rect.height+20;fixture(targetHeight);
 const request={action:"run",id,revision:"1",productScenario:"overview",theme:"dark",viewport:"1320x850",fixtureMatch:true,intent:"implementation",mappings:[{productAnchor:"qa.absent.action",prototypeAnchor:"new-action"}],limit:64};
 const report=await lab.call("ui.implementation_diff",request);
 assert.equal(report.status,"compared",JSON.stringify(report.reason));assert.ok(report.coverage.matched>=1);
 const all=[...report.items];let offset=report.nextOffset;while(offset!=null){const p=await lab.call("ui.implementation_diff",{action:"read",reportId:report.id,offset,limit:64});all.push(...p.items);offset=p.nextOffset;}
 const geometry=all.find(g=>g.anchor==="topbar"&&g.category==="geometry");
 assert.ok(geometry);assert.deepEqual(geometry.changes.find(c=>c.property==="height"),{property:"height",observed:header.rect.height,expected:targetHeight});
 const appearance=all.find(g=>g.anchor==="topbar"&&g.category==="appearance");assert.ok(appearance);
 const structure=all.find(g=>g.anchor==="new-action"&&g.category==="structure");assert.equal(structure.status,"detected");
 assert.ok(report.pixel.changedPixels>0);
 console.log("IMPLEMENTATION_DIFF_RENDER_PASS real compiled renderer and executable prototype; measured geometry, style and structural addition");
 const read=await lab.call("ui.implementation_diff",{action:"read",reportId:report.id,limit:1});
 assert.equal(read.items.length,1);assert.equal(read.nextOffset,1);
 for(const image of ["product","prototype","difference"]){
  const r=await lab.call("ui.implementation_diff",{action:"image",reportId:report.id,image,groupId:geometry.id});
  const bytes=Buffer.from(r.imageBase64,"base64");assert.ok(bytes.length>100);assert.equal(bytes.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
 }
 const persisted=new ReportStore(await require("node:fs/promises").realpath(temp));const disk=await persisted.read(projectId,report.id);assert.equal(disk.id,report.id);
 await assert.rejects(persisted.read(foreign,report.id),/unavailable/);
 const second=await lab.call("ui.implementation_diff",{...request,baselineReportId:report.id});
 assert.equal(second.productRole,"candidate");assert.equal(second.verification.status,"compared");
 const checks=await lab.call("ui.implementation_diff",{action:"read",reportId:second.id,verificationOnly:true,limit:64});
 assert.ok(checks.items.some(v=>v.id===geometry.id&&v.status==="still-different"));
 const listed=await lab.call("ui.implementation_diff",{action:"list",id,limit:8});
 assert.equal(listed.total,2);
 const merged=await lab.call("ui.implementation_diff",{action:"merge",reportIds:[report.id,second.id],limit:2});assert.equal(merged.reports.length,2);
 console.log("IMPLEMENTATION_DIFF_REPORT_PASS paging, PNG evidence, persisted scope isolation, candidate residual verification and merge");
}).then(()=>app.exit(0),e=>{console.error(e);app.exit(1)}).finally(async()=>{lab?.dispose();rt?.dispose();if(temp)await rm(temp,{recursive:true,force:true}).catch(()=>{});});
