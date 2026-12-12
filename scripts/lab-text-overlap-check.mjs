// Real installed-desktop regression for the failure reported by Remote MCP.
// The two clients use a disposable project; never modify a user's design.
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import dom from "../apps/desktop/ux-dom.cjs";

export async function verifyTextOverlap({author,reviewer,edit,preview,screenshot}){
 const runtime=(await reviewer.call("ui_list",{})).diagnosticRuntime;
 assert.ok(runtime?.rules.includes("text-overlap"),"Connected Lab does not advertise text overlap");
 // A Windows package and a source checkout can use different Git line endings.
 // Keep the runtime fingerprint exact and accept only the two Git representations.
 const lf=dom.analyzeDom.toString().replaceAll("\r\n","\n");
 const fingerprints=[lf,lf.replaceAll("\n","\r\n")].map(source=>createHash("sha256").update(source).digest("hex"));
 assert.ok(fingerprints.includes(runtime.fingerprint),"Installed diagnostic implementation must match candidate source");
 const id=randomUUID(),ruleId=randomUUID(),key="prototype.qa.overlap";
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Overlap regression</title><link rel="stylesheet" href="style.css"></head><body><main><h1>Overlap regression</h1><div class="row"><p data-architect-id="first-title">First event title</p><span>First event description extending below the next title</span></div><div class="row"><p data-architect-id="second-title">Second event title</p><span>Second event description</span></div><button data-architect-id="action">Continue</button></main></body></html>';
 const css="body{margin:24px;font:16px sans-serif;color:#111;background:#fff}.row{height:20px;overflow:visible}.row p{margin:0;line-height:24px}.row span{display:block;line-height:24px}button{margin-top:60px;min-height:32px}";
 let revision;
 try{
  const created=await edit(id,null,{name:"QA Text overlap",key,manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},operations:[{op:"put",path:"index.html",text:html},{op:"put",path:"style.css",text:css}]});
  revision=created.revision;
  await author.call("create_architecture_entity",{id:ruleId,kind:"UI pattern",name:"No overlapping text",description:"Isolated regression rule",status:"Implemented",model:{ui:{provenance:"Declared",subtype:"Guideline",key:"guideline.qa.overlap",qualityRule:{version:1,severity:"warning",scope:{designKey:key},assertion:{kind:"diagnostics",diagnostic:"text-overlap"}}}}});
  const bad=await preview(id,revision,"capture",{theme:"light",viewport:"850x580"});
  const raw=await reviewer.call("ui_inspect",{id:bad.id});
  assert.ok(raw.coverage.textLineBoxes>=4,JSON.stringify(raw.coverage));
  assert.equal(raw.coverage.textOverlapTruncated,false);
  const collision=raw.findings.find(f=>f.rule==="text-overlap");
  assert.ok(collision?.rect.width>0&&collision.rect.height>0,"The actual screenshot must have corresponding text overlap evidence: "+JSON.stringify(raw.findings));
  assert.ok(collision.evidence.first&&collision.evidence.second&&collision.evidence.firstRect&&collision.evidence.secondRect);
  const report=await reviewer.call("ui_inspect",{id:bad.id,view:"findings",rule:ruleId,budgetBytes:8192});
  assert.ok(report.items.some(item=>item.outcome==="warning"||item.outcome==="fail"),JSON.stringify(report));
  await screenshot(bad,"lab-text-overlap-before");
  const fixed=await edit(id,revision,{operations:[{op:"put",path:"style.css",text:css+"\n.row{height:auto;margin-bottom:12px}"}]});
  revision=fixed.revision;
  const good=await preview(id,revision,"capture",{theme:"light",viewport:"850x580"});
  const clean=await reviewer.call("ui_inspect",{id:good.id});
  assert.ok(clean.coverage.textLineBoxes>=4);
  assert.ok(!clean.findings.some(f=>f.rule==="text-overlap"),JSON.stringify(clean.findings));
  const summary=await reviewer.call("ui_inspect",{id:good.id,view:"summary",budgetBytes:4096});
  assert.ok(summary.summary.pass>=1,"Project text-overlap rule should pass after spacing fix");
  const compared=await reviewer.call("ui_compare",{id:good.id,baselineId:bad.id});
  assert.equal(compared.status,"compared");assert.ok(compared.changedPixels>0);
  await screenshot(good,"lab-text-overlap-after");
  console.log("LAB_TEXT_OVERLAP_PASS exact installed analyser, raw and project findings, corrected fixture and visual comparison");
 }finally{
  if(revision)await author.call("purge_prototype_source",{id,revision,confirm:true});
 }
}

export async function verifySourceQuality({author,reviewer,edit,preview,screenshot}){
 const id=randomUUID(),key="prototype.qa.coverage";
 const html='<!doctype html><html lang="en"><title>Measured controls</title><link rel="stylesheet" href="style.css"><body><main><h1>Review</h1><div class="clip"><button data-architect-id="action" aria-label="Continue">Continue</button></div><button data-architect-id="name"></button><button data-architect-id="zero">Confirm</button><div class="low">Low contrast</div><div class="ellipsis" title="Deliberately abbreviated">Deliberately abbreviated</div><div class="clamp" title="Full label">An intentionally long title with enough lines to extend below the third row</div><div>Separate row below</div><div class="scroll"><button>First</button><button>Second</button></div><div role="menu"><button role="menuitem">Popup</button></div></main></body></html>';
 const css='body{background:white;color:black;font:18px sans-serif}h1{width:1250px}button{height:36px;width:120px;display:block}.clip{width:50px;overflow:clip}.low{color:#efefef}.ellipsis{overflow:hidden;text-overflow:ellipsis;width:90px;white-space:nowrap}.clamp{width:125px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}.scroll{height:40px;overflow:auto}[data-architect-id=zero]{height:0;padding:0;border:0;overflow:hidden}[role=menu]{position:absolute;left:8px;top:185px;background:white}';
 const cases=["horizontal-overflow","control-name","text-contrast","invalid-geometry","unreachable-content"];
 let revision;
 try{
  revision=(await edit(id,null,{name:"QA Measured controls",key,manifest:{kind:"web-static",entry:"index.html"},operations:[{op:"put",path:"index.html",text:html},{op:"put",path:"style.css",text:css}]})).revision;
  for(const diagnostic of cases)await author.call("create_architecture_entity",{id:randomUUID(),kind:"UI pattern",name:"QA "+diagnostic,status:"Implemented",description:"Disposable evidence fixture",model:{ui:{provenance:"Declared",subtype:"Guideline",key:"guideline.qa."+diagnostic,qualityRule:{version:1,severity:"error",scope:{designKey:key},assertion:{kind:"diagnostics",diagnostic}}}}});
  const bad=await preview(id,revision);
  const findings=await reviewer.call("ui_inspect",{id:bad.id,view:"findings",budgetBytes:10000});
  for(const diagnostic of cases)assert.ok(findings.items.some(x=>x.rule.key===diagnostic),diagnostic+" "+JSON.stringify(findings));
  const group=findings.items.find(x=>x.rule.key==="control-name").key;
  const detail=await reviewer.call("ui_inspect",{id:bad.id,view:"findings",group});
  assert.equal(detail.items[0].target.anchor,"name");
  const highlight=await reviewer.raw("ui_screenshot",{id:bad.id,group});
  const metadata=JSON.parse(highlight.content[0].text);
  assert.equal(metadata.baselineSha256,bad.sha256);assert.notEqual(metadata.sha256,bad.sha256);
  assert.ok(highlight.content.some(x=>x.type==="image"));
  await screenshot(bad,"lab-objective-before");
  revision=(await edit(id,revision,{operations:[
   {op:"put",path:"style.css",text:css+' h1,.clip{width:auto}.low{color:#222}[data-architect-id=zero]{height:36px}'},
   {op:"put",path:"index.html",text:html.replace('id="name"','id="name" aria-label="Open"')}
  ]})).revision;
  const good=await preview(id,revision);
  const report=await reviewer.call("ui_inspect",{id:good.id,view:"summary"});
  assert.equal(report.coverage.authored.eligible,cases.length);
  const corrected=await reviewer.call("ui_inspect",{id:good.id,view:"findings",budgetBytes:16000});
  assert.ok(!corrected.items.some(x=>[...cases,"text-overlap","control-overlap","covered-control","clipped-label"].includes(x.rule.key)),JSON.stringify(corrected));
  await screenshot(good,"lab-objective-after");
  const job=await reviewer.call("ui_run_tests",{profile:"source",theme:"dark",viewport:"850x580",cases:[
   {id,revision:"1",operation:"capture"},{id,revision,operation:"capture",theme:"light",viewport:"1024x640"}]});
  const end=Date.now()+95000;
  let current;
  do{await new Promise(r=>setTimeout(r,200));current=(await reviewer.call("ui_list",{})).job;}while(current.status==="running"&&Date.now()<end);
  assert.equal(current?.id,job.id);assert.equal(current.status,"completed",JSON.stringify(current.errors));
  const audit=await reviewer.call("ui_inspect",{id:job.id,view:"summary"});
  assert.equal(audit.coverage.available,2);assert.equal(audit.coverage.authored.eligible,2*cases.length);
  console.log("LAB_QUALITY_PASS real measured controls, highlighted issue, corrected source and two-case source audit");
 }finally{if(revision)await author.call("purge_prototype_source",{id,revision,confirm:true});}
}
