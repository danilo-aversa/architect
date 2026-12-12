// Rule coverage in the existing Playwright audit. Values here belong only to
// this isolated web fixture and do not become project or application defaults.
import assert from "node:assert/strict";
import quality from "../apps/desktop/ux-quality.cjs";

const key=key=>({key});
const role=(name,role="button")=>({name,role});
const exists=target=>({kind:"exists",target});
const absent=target=>({kind:"absent",target});
const property=(target,property,values)=>({kind:"property",target,property,...values});
const geometry=(target,reference,relation)=>({kind:"geometry",target,reference,relation,tolerance:1});
const match=(target,reference,relation)=>({kind:"matchProperty",target,reference,property:"backgroundColor",relation});
const examples=[
 ["R01","selection-accent",property(key("selection"),"selectionAccent",{allowed:[false]})],
 ["R02","titlebar-count",{kind:"count",target:{key:"window-controls",role:"group"},range:{min:1,max:1}}],
 ["R02","titlebar-position",geometry(key("window-controls"),key("titlebar"),"topRight")],
 ["R02","footer-window-controls",absent(key("footer-window-controls"))],
 ["R03","absent-footer-toggle",absent(key("footer-theme"))],
 ["R03","settings-appearance",exists(key("settings-theme"))],
 ["R04","no-gallery-authoring",absent(key("gallery-authoring"))],
 ["R04","design-visible",exists(key("design-presentation"))],
 ["R04","fullscreen",exists(role("Full screen preview"))],
 ["R05","no-library-authoring",absent(key("library-authoring"))],
 ["R05","compiled-specimen",exists(key("specimen"))],
 ["R06","action-icon",property(role("Synchronize"),"hasIcon",{allowed:[true]})],
 ["R06","icon-name",property(role("Icon example"),"hasAccessibleName",{allowed:[true]})],
 ["R07","component-present",exists({componentKey:"component.button"})],
 ["R07","fixture-width",property(role("Synchronize"),"width",{range:{min:140,max:160}})],
 ["R07","fixture-color",property(role("Synchronize"),"backgroundColor",{allowed:["#fff"]})],
 ["R08","active-fill",match(key("active-tab"),key("tab-content"),"same")],
 ["R08","inactive-fill",match(key("inactive-tab"),key("tab-content"),"different")],
 ["R08","active-seam",geometry(key("active-tab"),key("tab-content"),"seamBelow")],
 ["R09","accessible-name",{kind:"diagnostics",diagnostic:"control-name"}],
];

export async function inspectRules(page,inspect,records,scenario){
 const viewport=page.viewportSize();
 const context={scenario,theme:"dark",state:"default",viewport,adapter:"local-playwright-dom"};
 const {targets,indices}=quality.targetsFor(records,context);
 const observed=await inspect(page,{deep:true,qualityTargets:targets});
 return quality.reportQuality(context,observed,records,indices);
}

export async function verifyQualityFixture(page,inspect){
 const rules=examples.map(([id,key,assertion])=>({
  id:id+"/"+key,key,name:key,revision:"1",rule:{version:1,severity:"error",assertion},
 }));
 const icon='<svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16"><path d="M1 1h14v14H1z" fill="currentColor"/></svg>';
 const html=bad=>`<!doctype html><html lang="en"><style>
  *{box-sizing:border-box}body{margin:0;color:#141414;font:16px sans-serif;background:#fff}
  .wb-app-titlebar{position:relative;height:42px}
  .wb-window-controls{position:absolute;top:0;${bad?"left:0":"right:0"}}
  button{height:36px;color:#141414;background:#fff}
  #selection{position:relative;background:#e8e8e8;border:0;${bad?"border-left:3px solid #125ddd;":""}}
  #synchronize{width:${bad?100:150}px;background:${bad?"#222":"#fff"}}.wb-browser-tabs{display:flex;height:36px}
  .wb-browser-tab[data-active=true]{background:${bad?"rgb(240, 240, 240)":"rgb(250, 250, 250)"}}
  .wb-browser-tab[data-active=false]{background:${bad?"rgb(250, 250, 250)":"rgb(230, 230, 230)"}}
  .wb-browser-tab-content{height:40px;background:rgb(250, 250, 250);margin-top:${bad?8:0}px}
  .intended-scroll{overflow:auto;width:180px;height:40px}.intended-scroll p{min-width:220px}
 </style><div class="wb-shell" data-wb-theme="dark">
  <header class="wb-app-titlebar"><div class="wb-window-controls" role="group" aria-label="Window controls">
  <button>Minimize window</button><button>Maximize window</button><button>Close window</button></div>
  ${bad?'<div class="wb-window-controls" role="group" aria-label="Duplicate controls"><button>Extra controls</button></div>':""}</header>
  <div class="nav-footer"><button>Settings</button>${bad?"<button>Toggle theme</button><button>Close window</button>":""}</div>
  <section class="ar-workspace-page" aria-label="Settings">${bad?"":"<button>Use dark appearance</button>"}</section>
  <section class="gallery-content">
   <div class="ui-design-display">${bad?"<button>Open design tools</button>":"<button>Full screen preview</button>"}</div>
   <button id="selection" aria-current="page">Selected record</button>
   <div ${bad?"":'data-native-component="component.button"'}>Native specimen</div>
   ${bad?'<div data-native-component="component.text">Other specimen</div><div class="ar-workspace-page"><button>Design from source</button></div>':""}
  </section>
  <button id="synchronize">${bad?"":icon}Synchronize</button>
  <button ${bad?'title="Icon example"':'aria-label="Icon example"'}>${icon}</button>
  ${bad?"<button></button>":""}
  <div class="wb-browser-tabs"><div class="wb-browser-tab" data-active="true">Active</div><div class="wb-browser-tab" data-active="false">Inactive</div></div>
  <div class="wb-browser-tab-content">Content</div>
  <div class="intended-scroll"><p>Intentional local scroll region</p></div>
 </div></html>`;

 const outcomes=report=>new Map(report.groups.filter(g=>g.rule.id).map(g=>[g.rule.id,g.occurrences.map(o=>o.outcome)]));
 await page.setContent(html(false));
 const good=await inspectRules(page,inspect,rules,"web-fixture");
 assert.equal(good.summary.pass,rules.length,JSON.stringify([...outcomes(good)]));
 assert.ok(!good.groups.some(group=>["horizontal-overflow","unreachable-content"].includes(group.rule.key)),"Intentional scroll was flagged as unreachable");
 await page.setContent(html(true).replace('<div class="ui-design-display"><button>Open design tools</button></div>','<div class="ar-workspace-page"><button>Open design tools</button></div>'));
 const bad=await inspectRules(page,inspect,rules,"web-fixture");
 const badOutcomes=outcomes(bad);
 for(const id of ["R01","R02","R03","R04","R05","R06","R07","R08","R09"]){
  assert.ok([...badOutcomes].some(([rule,v])=>rule.startsWith(id+"/")&&v.includes("fail")),`Fault fixture did not detect ${id}: ${JSON.stringify([...badOutcomes])}`);
 }
 assert.deepEqual(badOutcomes.get("R07/fixture-color"),["fail"]);
 const unknownRule={id:"unknown/focus",revision:"1",rule:{severity:"error",assertion:{kind:"interaction",journey:"shell-keyboard",step:"tab-focus"}}};
 const unknown=await inspectRules(page,inspect,[unknownRule],"web-fixture");
 assert.equal(outcomes(unknown).get(unknownRule.id)?.[0],"unknown");
 // Counting many controls must not consume all measurements needed by later comparisons.
 const countRules=Array.from({length:12},(_,i)=>({id:"count-"+i,revision:"1",rule:{severity:"error",
  assertion:{kind:"count",target:role("Batch "+i),range:{min:64,max:64}}}}));
 await page.setContent(Array.from({length:768},(_,i)=>'<button aria-label="Batch '+Math.floor(i/64)+'"></button>').join("")+
  '<div><button>Save</button><button>Reset</button></div>');
 const mixed=await inspectRules(page,inspect,[...countRules,
  {id:"exists",revision:"1",rule:{severity:"error",assertion:exists(role("Save"))}},
  {id:"geometry",revision:"1",rule:{severity:"error",assertion:geometry(role("Save"),role("Reset"),"alignTop")}},
 ],"many-controls");
 assert.equal(mixed.coverage.authored.observed,14);
 assert.equal(mixed.summary.pass,14);
 await verifyDiagnosticCoverage(page,inspect);
 return [...new Set(examples.map(([id])=>id))];
}
async function verifyDiagnosticCoverage(page,inspect){
 await page.setContent('<pre tabindex="-1" style="overflow:auto;width:80px;height:40px">Content that scrolls horizontally</pre><button style="position:absolute;top:2000px">Offscreen</button>');
 const rules=["scrollable-region-focus","target-size","covered-control","control-overlap","control-name"].map(diagnostic=>({
  id:"coverage/"+diagnostic,revision:"1",rule:{severity:"error",assertion:{kind:"diagnostics",diagnostic}},
 }));
 for(const deep of [false,true]){
  const observed=await inspect(page,{deep,qualityTargets:[]});
  const result=quality.reportQuality({},observed,rules,new Map());
  const outcome=code=>result.groups.find(g=>g.rule.id==="coverage/"+code)?.occurrences[0].outcome;
  assert.equal(outcome("scrollable-region-focus"),deep?"warning":"unknown");
  for(const code of ["target-size","covered-control","control-overlap"])assert.equal(outcome(code),"notApplicable");
  assert.equal(result.summary.pass,1);
 }
 const controls="<button>Action</button>".repeat(5);
 const surface=content=>'<div class="ar-page-body" style="width:520px;height:350px"><div class="arch-detail" style="height:100%">'+controls+content+'</div></div>';
 await page.setContent(surface(""));
 const sparse=await inspect(page,{deep:true});
 assert.equal(sparse.findings.filter(f=>f.rule==="unused-surface").length,1);
 assert.equal(sparse.metrics.regions.filter(r=>r.type==="surface").length,2);
 await page.setContent(surface('<canvas width="500" height="300"></canvas>'));
 await page.evaluate(()=>document.querySelector("canvas").getContext("2d").fillRect(0,0,500,300));
 const filled=await inspect(page,{deep:true});
 assert.ok(!filled.findings.some(f=>f.rule==="unused-surface"));
}
