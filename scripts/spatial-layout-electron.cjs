// Real compiler/Chromium evidence for the five published starter layouts.
// Core persistence and pin propagation are independently tested in Rust.
const {app}=require("electron"),assert=require("node:assert/strict"),{readFileSync}=require("node:fs"),{join}=require("node:path"),{randomUUID,createHash}=require("node:crypto");
const {registerPrototypeScheme,PrototypeRuntime}=require("../apps/desktop/prototype-runtime.cjs");
const {VisualLab}=require("../apps/desktop/ux-lab.cjs");
registerPrototypeScheme();app.on("window-all-closed",()=>{});
const projectId=randomUUID(),records=new Map(),templates=join(__dirname,"../crates/core/templates");
function fixture(kind,bad=false){
 const master=kind==="master-detail",base=join(templates,master?"layout-master-detail":"layout-patterns"),files=new Map();
 const paths=["index.html","main.tsx","styles/specimen.css",master?"ui/MasterDetail.tsx":"ui/SpatialLayout.tsx",master?"styles/master-detail.css":"styles/spatial-pattern.css"];
 for(const path of paths){
  let bytes=readFileSync(join(base,path));
  if(bad&&path==="styles/master-detail.css")bytes=Buffer.concat([bytes,Buffer.from("\n.spatial-master-detail[data-spatial-mode=split]{grid-template-columns:242px 0 minmax(0,1fr)!important}\n")]);
  files.set(path,bytes);
 }
 files.set("spatial-layout.json",readFileSync(join(base,master?"spatial-layout.json":kind+".json")));
 const id=randomUUID(),manifest={kind:"web-module",entry:"index.html",viewport:"responsive",dependencies:{react:"19.1.1","react-dom":"19.1.1"},component:{role:"spatial-layout",contractPath:"spatial-layout.json",lockImports:true,module:master?"ui/MasterDetail.tsx":"ui/SpatialLayout.tsx",export:master?"MasterDetail":"SpatialLayout"}};
 const hash=b=>createHash("sha256").update(b).digest("hex"),tree=[...files].map(([path,bytes])=>({path,size:bytes.length,hash:hash(bytes)})),rootHash=hash(JSON.stringify(tree));
 records.set(id,{id,manifest,files,tree,rootHash,key:"layout."+kind});
 return id;
}
const core={async call(method,a){
 if(method==="architecture.ui.quality_rules")return {rules:[]};
 if(method==="architecture.shared.prototype.source.resolve")return {status:"unresolved"};
 assert.equal(a.projectId,projectId);const f=records.get(a.id);assert.ok(f,"Known fixture");
 if(method==="architecture.get"||method==="architecture.revision")return {revision:"1",archived:false,model:{ui:{key:f.key,source:{format:"architect-source-v1",rootHash:f.rootHash}}}};
 assert.equal(method,"architecture.prototype.source.read");
 if(!a.path)return {id:a.id,revision:"1",manifest:f.manifest,items:f.tree,rootHash:f.rootHash,nextOffset:null};
 const item=f.tree.find(i=>i.path===a.path),bytes=f.files.get(a.path);assert.ok(item&&bytes);return {hash:item.hash,offset:a.offset,hex:bytes.subarray(a.offset,a.offset+a.limit).toString("hex")};
}};
let rt,lab;
app.whenReady().then(async()=>{
 rt=new PrototypeRuntime({core,selected:()=>projectId,notify:()=>{}});
 lab=new VisualLab({core,projectId,temp:app.getPath("temp"),architectureShared:true,architectureWrite:false,isActive:()=>true});
 const inspect=async(id,theme,viewport,steps=[])=>lab.call("ui.source_preview",{id,revision:"1",operation:"inspect",theme,viewport,steps,budgetBytes:24000});
 for(const kind of ["dashboard","master-detail","contextual-workspace","gallery","canvas"]){
  const id=fixture(kind);
  for(const [theme,viewport] of [["dark","1320x850"],["light","850x580"]]){
   const r=await inspect(id,theme,viewport),spatial=r.coverage?.spatialLayouts;
   assert.equal(r.conditions.readiness.status,"settled",kind+" readiness");
   assert.equal(spatial?.observed,1,kind+" observed");
   assert.equal(spatial.failed,0,JSON.stringify(spatial.layouts));
   assert.equal(spatial.passed,1,kind+" passed");
   assert.equal(spatial.unknown,0,kind+" unknown");
   if(kind==="master-detail"&&viewport==="1320x850"){
    const rail=spatial.layouts[0].slots.find(s=>s.slot==="index");assert.equal(rail.rect.width,320);
    const resized=await inspect(id,theme,viewport,[{action:"click",anchor:"spatial.splitter"},{action:"press",key:"ArrowRight"}]);
    assert.ok(resized.interactions.every(v=>v.outcome==="pass"));
    assert.equal(resized.coverage.spatialLayouts.failed,0,JSON.stringify(resized.coverage.spatialLayouts.layouts));
    assert.equal(resized.coverage.spatialLayouts.layouts[0].slots.find(s=>s.slot==="index").rect.width,340);
   }
  }
  console.log("SPATIAL_LAYOUT_RENDER_PASS",kind);
 }
 const bad=await inspect(fixture("master-detail",true),"dark","1320x850");
 assert.equal(bad.coverage.spatialLayouts.failed,1);
 const delta=bad.coverage.spatialLayouts.layouts[0].violations.find(v=>v.slot==="index"&&v.property==="width");
 assert.deepEqual({observed:delta.observed,expected:delta.expected},{observed:242,expected:320});
 const report=await lab.call("ui.inspect",{id:bad.id,view:"findings",rule:"spatial-contract",budgetBytes:4500});assert.equal(report.items.length,1);assert.equal(report.items[0].outcome,"fail");
 console.log("SPATIAL_LAYOUT_NEGATIVE_PASS 242 versus 320 measured in actual Chromium; allowed resize passed");
}).then(()=>app.exit(0),e=>{console.error(e);app.exit(1)}).finally(()=>{lab?.dispose();rt?.dispose()});
