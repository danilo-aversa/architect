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
