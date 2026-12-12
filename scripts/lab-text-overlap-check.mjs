// Real installed-desktop regression for the failure reported by Remote MCP.
// The two clients use a disposable project; never modify a user's design.
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import dom from "../apps/desktop/ux-dom.cjs";

export async function verifyTextOverlap({author,reviewer,edit,preview,screenshot}){
 const runtime=(await reviewer.call("ui_list",{})).diagnosticRuntime;
 assert.ok(runtime?.rules.includes("text-overlap"),"Connected Lab does not advertise text overlap");
 assert.equal(runtime.fingerprint,createHash("sha256").update(dom.analyzeDom.toString()).digest("hex"),"Installed diagnostic implementation must match candidate source");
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
