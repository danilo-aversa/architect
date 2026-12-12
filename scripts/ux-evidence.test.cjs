const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const {createHash}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const {readEvidence}=require("../apps/desktop/ux-evidence.cjs");
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV9sAAAAASUVORK5CYII=","base64");
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"architect-ux-"));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,"001-fixture.evidence.json");
 const data={format:"architect.ux.capture.v1",commit:"fixture-commit",source:"renderer-fixture",createdAt:"2026-12-09T12:00:00Z",label:"fixture",theme:"dark",screenshot:"001-fixture.png",sha256:createHash("sha256").update(png).digest("hex"),findings:[{severity:"warning",rule:"spacing",message:"Review spacing"}]};
 const write=()=>fs.writeFile(file,JSON.stringify(data));
 await fs.writeFile(path.join(dir,data.screenshot),png);await write();
 await fs.writeFile(path.join(dir,"report.json"),JSON.stringify({version:1,source:data.source,commit:data.commit,createdAt:data.createdAt,profile:"quick",states:[{id:"001-fixture",label:data.label,theme:data.theme,viewport:{width:1,height:1},screenshot:data.screenshot,findings:data.findings}]}));
 return {dir,file,data,write};
}
test("capture imports bounded observed metadata and matching PNG",async t=>{
 const f=await fixture(t);const v=await readEvidence(f.file);
 assert.equal(v.sha256,f.data.sha256);assert.deepEqual(v.bytes,png);
 assert.equal(v.viewport,"1x1");assert.match(v.observations,/Review spacing/);assert.match(v.caption,/fixture-commit/);
});
test("reject path traversal, changed bytes, and oversized manifests",async t=>{
 const f=await fixture(t);f.data.screenshot="../outside.png";await f.write();await assert.rejects(readEvidence(f.file),/filename/);
 f.data.screenshot="001-fixture.png";await f.write();await fs.appendFile(path.join(f.dir,f.data.screenshot),"tamper");await assert.rejects(readEvidence(f.file),/fingerprint/);
 await fs.writeFile(f.file,Buffer.alloc(64*1024+1));await assert.rejects(readEvidence(f.file),/oversized/);
});
test("read-only MCP returns image content and refuses disabled execution",async t=>{
 const f=await fixture(t);
 const req=[{method:"initialize",params:{protocolVersion:"2025-03-26"}},{method:"tools/list"},{method:"tools/call",params:{name:"ui_screenshot",arguments:{id:"001-fixture"}}},{method:"tools/call",params:{name:"ui_capture",arguments:{}}},{method:"tools/call",params:{name:"ui_screenshot",arguments:{id:"../private"}}}].map((q,i)=>JSON.stringify({jsonrpc:"2.0",id:i+1,...q})).join("\n")+"\n";
 const child=spawnSync(process.execPath,[path.join(__dirname,"ux-lab-mcp.mjs"),"--reports="+f.dir],{input:req,encoding:"utf8",timeout:10000});
 assert.equal(child.status,0,child.stderr);const out=child.stdout.trim().split("\n").map(JSON.parse);
 assert.equal(out[1].result.tools.length,4);assert.equal(out[2].result.content[1].type,"image");
 assert.equal(out[2].result.content[1].data,png.toString("base64"));assert.equal(out[3].result.isError,true);assert.equal(out[4].result.isError,true);
});

test("text overlap rule distinguishes measured clean, missing, truncated and actual collision evidence",()=>{
 const {reportQuality,targetsFor}=require("../apps/desktop/ux-quality.cjs");
 const context={scenario:"prototype:fixture",theme:"dark",state:"default",viewport:{width:850,height:580}};
 const records=[{id:"fixture-overlap",revision:"1",key:"guideline.fixture.overlap",rule:{version:1,severity:"warning",assertion:{kind:"diagnostics",diagnostic:"text-overlap"}}}];
 const {indices}=targetsFor(records,context);
 const report=(coverage,findings=[])=>reportQuality(context,{coverage:{inspectedNodes:4,controls:0,...coverage},findings,counts:{"text-overlap":findings.length}},records,indices);
 assert.equal(report({}).summary.unknown,1);
 assert.equal(report({textLineBoxes:0}).summary.notApplicable,1);
 assert.equal(report({textLineBoxes:4,textOverlapTruncated:false}).summary.pass,1);
 assert.equal(report({textLineBoxes:4,textOverlapTruncated:true}).summary.unknown,1);
 const collision={rule:"text-overlap",severity:"warning",selector:"#second",element:"Second",message:"Visible text fragments intersect",rect:{x:10,y:15,width:20,height:10},evidence:{first:"First",second:"Second"}};
 const bad=report({textLineBoxes:4,textOverlapTruncated:false},[collision]);
 assert.equal(bad.summary.pass,0);
 assert.ok(bad.groups.some(g=>g.rule.id==="fixture-overlap"&&g.occurrences[0].outcome==="warning"));
});

test("quality comparisons stay unknown when the reference observation budget runs out",()=>{
 const {reportQuality,targetsFor}=require("../apps/desktop/ux-quality.cjs");
 const target={role:"button",name:"Save"},reference={role:"button",name:"Reset"};
 const records=[
  {kind:"geometry",target,reference,relation:"alignTop",tolerance:1},
  {kind:"matchProperty",target,reference,property:"width",relation:"same"},
 ].map(assertion=>({id:assertion.kind,revision:"1",rule:{severity:"error",assertion}}));
 const {indices}=targetsFor(records,{});
 const inspection={coverage:{truncated:false},findings:[],quality:[
  {supported:true,count:1,matches:[{...target,rect:{x:1,y:1,width:90,height:30},properties:{width:90}}]},
  {supported:true,count:1,matches:[],truncated:true,searchTruncated:false},
 ]};
 const result=reportQuality({},inspection,records,indices);
 assert.equal(result.summary.unknown,2);
 assert.equal(result.summary.pass+result.summary.fail,0);
 assert.equal(result.coverage.authored.truncated,true);
 assert.equal(result.coverage.authored.observed,0);
});

test("computed colors match equivalent literals, distinguish alpha and preserve the missing target",()=>{
 const {reportQuality,targetsFor}=require("../apps/desktop/ux-quality.cjs");
 const target={name:"Save",role:"button"},missing={role:"button",name:"Save draft"};
 const records=[
  {kind:"property",target,property:"color",allowed:["#fff"]},
  {kind:"property",target,property:"backgroundColor",allowed:["#12345680"]},
  {kind:"property",target,property:"backgroundColor",allowed:["#123456"]},
  {kind:"exists",target:missing},
 ].map((assertion,i)=>({id:String(i),revision:"1",rule:{severity:"error",assertion}}));
 const {indices}=targetsFor(records,{});
 const properties={color:"rgb(255, 255, 255)",backgroundColor:"rgba(18, 52, 86, 0.5)"};
 const inspection={coverage:{},findings:[],quality:[
  {supported:true,count:1,matches:[{...target,properties}]},
  {supported:true,count:0,matches:[]},
 ]};
 const result=reportQuality({},inspection,records,indices);
 assert.equal(result.summary.pass,2);
 assert.equal(result.summary.fail,2);
 assert.deepEqual(result.groups.map(g=>g.rule.id),["2","3"]);
 assert.deepEqual(result.groups[1].occurrences[0].target,missing);
});

test("compact summaries and escaped evidence pages respect the complete MCP byte budget",()=>{
 const {inspectQuality,inspectSweep}=require("../apps/desktop/ux-quality.cjs");
 const bytes=value=>Buffer.byteLength(JSON.stringify({resultType:"complete",content:[{type:"text",text:JSON.stringify(value)}],isError:false}));
 const context={projectId:"project",scenario:"schermata".repeat(24),theme:"dark",state:"default",viewport:{width:1320,height:850},rulesAccessible:true};
 const coverage={domNodes:1350,inspectedNodes:400,controls:100,visibleControls:85,truncated:true,findingsTruncated:true,textOverlapTruncated:true,contrastUnknown:3,
  authored:{active:1,eligible:1,observed:0,unknown:1,truncated:true,skipped:0,notApplicable:0}};
 const summary={pass:0,fail:0,unknown:1,warning:0,observation:0,notApplicable:0,error:0};
 const occurrences=Array.from({length:112},(_,i)=>({outcome:"unknown",reason:'Più "dettagli" \\ 日本語\n'+i}));
 const rule={id:"rule",revision:"1"};
 const capture={id:"capture",scenario:"fixture",quality:{context,summary,coverage,rules:[rule],interactions:[],groups:[{key:"group",rule,occurrences}]}};
 const full=inspectQuality(capture,{view:"summary"}),compact=inspectQuality(capture,{view:"summary",budgetBytes:1024});
 assert.deepEqual(full.coverage,coverage);
 assert.equal(compact.compact,true);
 assert.ok(bytes(compact)<=1024);
 assert.equal(compact.context.projectId,context.projectId);
 assert.equal(compact.ruleSnapshot,full.ruleSnapshot);
 assert.deepEqual(compact.summary,summary);
 assert.deepEqual(compact.coverage.authored,coverage.authored);
 assert.ok(compact.coverage.truncated&&compact.coverage.findingsTruncated&&compact.coverage.textOverlapTruncated);
 for(const budgetBytes of [1024,1800,4096,32768]){
  let offset=0;
  const items=[];
  do{
   const page=inspectQuality(capture,{view:"findings",group:"group",budgetBytes,offset});
   assert.ok(bytes(page)<=budgetBytes);
   assert.ok(page.items.length);
   items.push(...page.items);
   offset=page.nextOffset;
   assert.ok(offset===null||offset===items.length);
  }while(offset!==null);
  assert.deepEqual(items,occurrences.map(o=>({...o,screenshotId:capture.id})));
 }
 const captures=new Map([["a",capture],["b",{...capture,id:"other"}]]);
 const job={id:"job",context:{projectId:"project"},status:"completed",rules:[rule],captures:["a","b"],completed:2,total:2,errors:[]};
 const sweep=inspectSweep(job,captures,{view:"summary",budgetBytes:1024});
 assert.equal(sweep.groupCount,1);
 assert.equal(sweep.summary.unknown,2);
 const detail=inspectSweep(job,captures,{view:"findings",group:"group",offset:112,budgetBytes:1024});
 assert.equal(detail.total,224);
 assert.equal(detail.items[0].screenshotId,"other");
});
