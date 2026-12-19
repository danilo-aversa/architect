import {chromium} from "playwright";
import {createServer} from "node:http";
import {readFile,mkdir,stat,writeFile,mkdtemp,rm} from "node:fs/promises";
import {build as buildVite} from "vite";
import ts from "typescript";
import {resolve,join,extname,sep} from "node:path";
import {performance} from "node:perf_hooks";
import assert from "node:assert/strict";
import {AuditReport,inspect,compareBaseline} from "./ux-audit.mjs";
import {verifyQualityFixture} from "./ux-quality-fixture.mjs";
import {installFixture} from "./ux-fixture.mjs";
import prototypeDocument from "../apps/desktop/prototype-document.cjs";
import {changeAppearance,openReaderIndex,openWorkspace} from "./ui-navigation.mjs";
import reconstruction from "../apps/desktop/ux-reconstruct.cjs";
const pack=process.argv.includes("--prototype-pack");

const deep=process.argv.includes("--deep"),strict=process.argv.includes("--strict");
const arg=key=>process.argv.find(v=>v.startsWith(key+"="))?.slice(key.length+1);
const output=arg("--out")||"artifacts/ux/"+(deep?"deep":"quick");
const baseline=arg("--baseline"),axePath=process.env.UX_AXE_SOURCE;
const axeSource=deep&&axePath?await readFile(axePath,"utf8"):null;
const report=new AuditReport(output,{profile:deep?"deep":"quick",source:"renderer-fixture"});
const root=resolve("build/renderer");await stat(join(root,"index.html"));
const mime={".html":"text/html; charset=utf-8",".js":"application/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".png":"image/png",".svg":"image/svg+xml",".woff2":"font/woff2",".jpg":"image/jpeg"};
const server=createServer(async(req,res)=>{
 try{
  const path=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
  const target=resolve(root,"."+ (path==="/"?"/index.html":path));
  if(!target.startsWith(root+sep)){res.writeHead(403).end();return;}
  const bytes=await readFile(target);res.writeHead(200,{"content-type":mime[extname(target)]||"application/octet-stream","cache-control":"no-store"});res.end(bytes);
 }catch{res.writeHead(404).end();}
});
await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
const url="http://127.0.0.1:"+server.address().port+"/";
let browser;

const workspaceActions=new Set(["Archive","Knowledge","Overview","Settings","Chronology","Repository","GitHub","Work items","Chat Coordinator","Registers","Documents","Architecture","Lab","AI context"]);
async function click(page,name){
 const button=page.getByRole("button",{name,exact:true});
 if(workspaceActions.has(name))return openWorkspace(page,name);
 const tab=page.locator(".ar-workspace-page:visible").getByRole("tab",{name,exact:true});
 if(await tab.isVisible())return tab.click();
 if(name==="New project"){await click(page,"Select project");return page.getByRole("menuitem",{name,exact:true}).click();}
 if(name==="Project settings"&&!await button.first().isVisible()){await click(page,"Settings");return click(page,name);}
 if(name==="History"&&!await button.first().isVisible())await editRecord(page);
 if(name==="New map node"&&!await button.first().isVisible())await click(page,"Edit map");
 if(name==="New entity"&&!await button.first().isVisible()){
  const library=page.getByRole("tab",{name:"Library",exact:true});
  const records=page.getByRole("tablist",{name:"Architecture views"}).getByRole("tab",{name:"Records",exact:true});
  if(await library.isVisible()&&await library.getAttribute("aria-selected")==="false")await library.click();
  else if(await records.isVisible())await records.click();
 }
 return button.first().click();
}
async function editRecord(page){
 const actions=page.getByRole("button",{name:"Record actions",exact:true});
 if(await actions.isVisible()){await actions.click();await page.getByRole("menuitem",{name:"Edit or view details",exact:true}).click();}
}
const field=(page,name)=>page.getByRole("textbox",{name,exact:true});
/** Build the actual exported module in a separate external fixture. This
 * exercises the public project library, not the Studio's own preview path. */
async function runExportedScreen(moduleText,expected){
 const fixture=await mkdtemp(join(resolve("build"),"ucs-integration-"));let localServer,context;
 try{
  const diagnostics=ts.transpileModule(moduleText,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true}).diagnostics||[];
  assert.deepEqual(diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);
  await mkdir(join(fixture,"ui"));
  await writeFile(join(fixture,"ui/index.ts"),'export * from "../../../apps/desktop/renderer/ui/index.js";\n');
  await writeFile(join(fixture,"screen.tsx"),moduleText);
  await writeFile(join(fixture,"index.html"),'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\'; img-src \'self\' data:; connect-src \'none\'; object-src \'none\'; base-uri \'none\'; frame-src \'none\'"></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>');
  const button=expected.nodes.find(n=>n.componentKey==="component.button");
  assert.ok(button);
  await writeFile(join(fixture,"main.tsx"),[
   'import {createRoot} from "react-dom/client";',
   'import {useState} from "react";',
   'import {ShellSurface,Text} from "./ui/index.js";',
   'import {Screen,composition,type Bindings,type ActionId} from "./screen.js";',
   'const root=document.getElementById("root")!;',
   'function App(){const [bindings,setBindings]=useState<Bindings>({});const [action,setAction]=useState("");return <ShellSurface fullLayout appearance={{theme:"dark",density:"comfortable",accent:"blue",scale:{heading:1,description:1,detail:1}}}><div id="integration-screen"><Screen bindings={bindings} onAction={(id:ActionId)=>{setAction(id);setBindings({['+JSON.stringify(button.id)+']:{label:"Controller updated"}});}}/></div>{action&&<Text role="status">{action}</Text>}</ShellSurface>;}',
   'createRoot(root).render(<App/>);'
  ].join("\n"));
  // Typecheck the generated module in the same project TypeScript environment,
  // then build the complete isolated app using the installed actual library.
  const program=ts.createProgram([join(fixture,"main.tsx"),join(fixture,"screen.tsx")],{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,jsx:ts.JsxEmit.ReactJSX,strict:true,skipLibCheck:true,noEmit:true,allowSyntheticDefaultImports:true,resolveJsonModule:true});
  // The trusted shared library also references host globals declared by its
  // main application; limit this standalone check to the generated/consumer modules.
  const problems=ts.getPreEmitDiagnostics(program).filter(d=>d.category===ts.DiagnosticCategory.Error&&d.file&&d.file.fileName.startsWith(fixture)&&!d.file.fileName.includes("ui/index.ts"));
  assert.deepEqual(problems.map(d=>ts.flattenDiagnosticMessageText(d.messageText,"\n")),[]);
  await buildVite({configFile:false,root:fixture,base:"./",logLevel:"error",build:{outDir:join(fixture,"dist"),emptyOutDir:true}});
  const dist=join(fixture,"dist");
  localServer=createServer(async(req,res)=>{try{const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);const target=resolve(dist,"."+(pathname==="/"?"/index.html":pathname));if(!target.startsWith(dist+sep)){res.writeHead(403).end();return;}res.writeHead(200,{"content-type":mime[extname(target)]||"application/octet-stream"});res.end(await readFile(target));}catch{res.end();}});
  await new Promise((ok,fail)=>{localServer.once("error",fail);localServer.listen(0,"127.0.0.1",ok);});
  const address="http://127.0.0.1:"+localServer.address().port+"/";
  context=await browser.newContext({viewport:{width:expected.frame.width,height:expected.frame.height},deviceScaleFactor:1,reducedMotion:"reduce"});
  await context.route("**/*",route=>route.request().url().startsWith(address)?route.continue():route.abort());
  const p=await context.newPage();p.setDefaultTimeout(7500);const errors=[];p.on("pageerror",error=>errors.push(String(error)));
  await p.goto(address);
  const control=p.locator("#integration-screen").getByRole("button",{name:button.label,exact:true});
  await control.waitFor();
  assert.equal(await control.getAttribute("data-composition-id"),button.id);
  assert.equal(await control.getAttribute("data-variant"),button.variant);
  const rule={id:"exported-action-label",revision:"1",rule:{severity:"error",assertion:{kind:"exists",target:{role:"button",name:"Controller updated"}}}};
  const before=await report.capture(p,"exported-web-before-action",{source:"local-exported-web",qualityRecords:[rule]});
  assert.ok(before.quality.groups.some(g=>g.rule.id===rule.id&&g.occurrences[0].outcome==="fail"));
  await control.click();
  await p.getByRole("status").filter({hasText:button.actionLabel||button.label}).waitFor();
  await p.locator("#integration-screen").getByRole("button",{name:"Controller updated",exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  const after=await report.capture(p,"exported-web-after-action",{source:"local-exported-web",qualityRecords:[rule]});
  assert.equal(after.quality.summary.pass,1);
  report.journeys.push({name:"Project rule observes the built isolated web screen before and after the real action",status:"PASS",source:"local-exported-web"});
  await p.locator("#integration-screen").screenshot({path:join(output,"ucs-exported-screen.png"),animations:"disabled",caret:"hide"});
 }finally{if(context)await context.close();if(localServer)await new Promise(ok=>localServer.close(ok));await rm(fixture,{recursive:true,force:true});}
}
async function pick(page,pattern){
 const target=page.getByRole("button",{name:pattern}).and(page.locator("button:not(.wb-accordion-trigger)")).first();
 if(!await target.isVisible()){
  await openReaderIndex(page,"Record index");
  await openReaderIndex(page,"Document index");
 }
 await target.click();
}
const settle=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function selftest(){
 const p=await browser.newPage({viewport:{width:640,height:480}});
 try{
  await p.setContent('<!doctype html><html lang="en"><style>body{background:white;color:black}button{position:absolute;width:100px;height:30px}#one{left:10px;top:10px}#two{left:30px;top:12px}#bad{left:10px;top:65px;width:10px;height:10px}#clip{width:50px;overflow:hidden;white-space:nowrap}#clip span{display:inline-block;width:300px}#contrast{color:#aaa;font-size:12px}#covered{left:10px;top:220px}#mask{position:absolute;left:8px;top:218px;width:110px;height:35px;background:white;z-index:10}</style><button id="one">First</button><button id="two">Second</button><button id="bad"></button><p id="contrast" style="margin-top:110px">Low contrast</p><div id="clip"><span>Some text that cannot possibly fit</span></div><button id="covered">Covered</button><div id="mask"></div></html>');
  const bad=await inspect(p,{deep:true}),rules=new Set(bad.findings.map(x=>x.rule));
  for(const id of ["control-name","target-size","control-overlap","text-contrast","covered-control"])assert.ok(rules.has(id),"Audit self-test did not detect "+id+": "+[...rules].join(", "));
  await p.setContent('<!doctype html><html lang="en"><style>body{background:#fff;color:#111;font:16px sans-serif}button,input{min-height:32px;margin:6px;border:1px solid #444;color:#111;background:#fff}</style><label>Project<input></label><label style="display:inline-flex;align-items:center;min-height:30px"><input type="checkbox" style="min-height:0;width:16px;height:16px"> Larger associated target</label><details><summary>Advanced</summary><button style="width:2px;height:2px"></button><p style="color:#aaa">Hidden low contrast</p></details><button>Save project</button><p>Clear text</p></html>');
  const good=await inspect(p,{deep:true});assert.ok(!good.findings.some(x=>x.severity==="error"),"Clean fixture must not produce error findings: "+JSON.stringify(good.findings));
  assert.ok(!good.findings.some(x=>x.rule==="target-size"&&x.element.includes("Larger associated target")),"Native checkbox label must count as hit target");
  report.journeys.push({name:"Detector negative and positive browser fixtures",status:"PASS",rules:[...rules]});
  await p.setContent('<!doctype html><html lang="en"><style>body{font:16px sans-serif;color:#111;background:#fff}.row{height:20px;overflow:visible}.row p{margin:0;line-height:24px} .row span{display:block;line-height:24px}</style><div class="row"><p>First event title</p><span>First event description extending below the next title</span></div><div class="row"><p>Second event title</p><span>Second event description</span></div></html>');
  const collision=await inspect(p,{deep:true});
  assert.ok(collision.findings.some(f=>f.rule==="text-overlap"),"Populated chronology-like fixture must detect overlapping static text: "+JSON.stringify(collision.findings));
  await p.addStyleTag({content:".row{height:auto;margin-bottom:12px}"});
  const separated=await inspect(p,{deep:true});
  assert.ok(!separated.findings.some(f=>f.rule==="text-overlap"),"Separated text should not produce text overlap warnings");
  report.journeys.push({name:"Static text overlap and separation",status:"PASS"});
  await p.setContent(`<!doctype html><html lang="en"><style>
   body{font:16px/24px sans-serif;color:#111;background:white}
   #clamp{width:120px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
   .selection{display:flex;gap:12px;margin-top:24px}
   #caption{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:106px}
  </style><div id="clamp">North terminal depot approach with a long title</div><div>Adjacent row</div>
  <div class="selection"><div id="caption">North terminal depot on the outer approach road</div><div>Open entity</div></div></html>`);
  const clipped=await inspect(p,{deep:true});
  assert.ok(!clipped.findings.some(f=>f.rule==="text-overlap"),"Hidden fragments of clamped and ellipsized labels must not intersect adjacent text");
  await p.addStyleTag({content:".selection>div+div{margin-left:-72px}"});
  const visibleCollision=await inspect(p,{deep:true});
  assert.ok(visibleCollision.findings.some(f=>f.rule==="text-overlap"&&[f.selector,f.evidence.other].includes("#caption")),"A collision inside a clipped label must remain visible");
  report.journeys.push({name:"Clipped labels and visible text collisions",status:"PASS"});
  const qualityRules=await verifyQualityFixture(p,inspect);
  report.journeys.push({name:"Typed UI rules against positive and negative local web renders",status:"PASS",rules:qualityRules});
 }finally{await p.close();}
}


async function openStudioFixture(page,{withAction=false,extraNodes=[]}={}){
 const nodes=withAction?[{id:"00000000-0000-4000-8000-000000000910",kind:"Button",label:"Action",value:"",screen:"Main",targetScreen:"",variant:"primary",state:"Default",rect:{x:16,y:24,width:128,height:44}}]:[];
 await page.evaluate(nodes=>window.__uxFixture.setPrototype({revision:"1",model:{ui:{key:"prototype.fixture.editor",subtype:"Prototype",provenance:"Declared",initialScreen:"Main",nodes,scenarios:[]}}}),[...nodes,...extraNodes]);
 await click(page,"Chronology");
 const rowInTimeline=page.locator('[data-architect-id="chronology.row"]:visible').first();
 const design=page.getByRole("button",{name:"Design chronology from source",exact:true});
 await design.or(rowInTimeline).first().waitFor();
 if(!await design.isVisible())await rowInTimeline.click();
 await click(page,"Design chronology from source");
 const row=page.locator(".arch-list").getByRole("button",{name:"Prototype capture",exact:true});
 page.once("dialog",dialog=>dialog.accept());
 await row.click();
 await click(page,"Concept");await click(page,"Open Prototype Studio");
}

async function openFixtureGallery(page){
 await page.evaluate(()=>window.__uxFixture.setPrototype({revision:"1",model:{ui:{
  key:"prototype.fixture.read-first",subtype:"Prototype",provenance:"Declared",initialScreen:"Concept",
  nodes:[{id:"00000000-0000-4000-8000-000000000900",kind:"Heading",label:"Saved concept preview",value:"",screen:"Concept",targetScreen:"",variant:"secondary",state:"Default"}]
 }}}));
 await page.getByRole("button",{name:"Lab",exact:true}).click();
 await page.getByRole("tab",{name:"Library",exact:true}).waitFor();
}
const scenarios=[
 {id:"overview",nav:"Overview",prepare:async p=>{await p.getByRole("heading",{name:"Overview",exact:true}).waitFor();await p.getByRole("heading",{name:"Current work"}).waitFor();}},

 {id:"design-gallery",nav:"Overview",prepare:async p=>{await openFixtureGallery(p);await p.getByRole("button",{name:/^Prototype capture/}).waitFor();}},
 {id:"design-viewer",nav:"Overview",prepare:async p=>{
   await openFixtureGallery(p);await pick(p,/^Prototype capture/);
   const viewer=p.getByLabel("Design presentation",{exact:true});
   await viewer.getByRole("heading",{name:"Saved concept preview"}).waitFor();
   await viewer.getByRole("button",{name:"Information",exact:true}).click();
   const inspector=viewer.getByLabel("Design information");
   await inspector.waitFor();
   if((await viewer.boundingBox()).width>=1080){
    const resize=inspector.getByRole("separator",{name:"Resize workspace inspector"});
    await resize.waitFor();
    const previous=Number(await resize.getAttribute("aria-valuenow"));
    await resize.press("ArrowRight");
    assert.equal(Number(await resize.getAttribute("aria-valuenow")),previous-20);
    await inspector.getByRole("button",{name:"Expand inspector"}).click();
    await inspector.getByRole("button",{name:"Dock inspector"}).click();
   }else assert.equal(await inspector.getAttribute("data-full"),"true");
   await inspector.getByRole("button",{name:"Close inspector"}).click();
   await inspector.waitFor({state:"detached"});
   assert.equal(await p.getByRole("button",{name:"Save entity",exact:true}).count(),0);
   assert.equal(await p.getByRole("button",{name:"Open Prototype Studio",exact:true}).count(),0);
 }},
 {id:"knowledge",nav:"Knowledge",prepare:async p=>{await pick(p,/Fixture decision/);await p.getByRole("button",{name:"Record actions",exact:true}).waitFor();const reader=p.getByRole("region",{name:"Record content",exact:true});await reader.waitFor();assert.ok(await reader.getByRole("heading").count());}},
 {id:"documents",nav:"Documents",prepare:async p=>{await pick(p,/Fixture design document/);await pick(p,/Fixture section/);await p.getByLabel("Section content").waitFor();}},
 {id:"architecture",nav:"Architecture",prepare:async p=>{
   const graph=p.getByRole("region",{name:"Architecture graph canvas"});await graph.waitFor();
   await graph.getByRole("button",{name:/^Fixture data entity/}).click();
   await click(p,"Expand group");
   await graph.getByRole("button",{name:"Fixture related component · Component",exact:true}).click();
   await p.getByRole("button",{name:"Open entity",exact:true}).waitFor();
   await click(p,"Zoom in");
   const previousZoom=await p.getByRole("group",{name:"Architecture map navigation"}).getByText(/^\d+%$/).textContent();
   await click(p,"Open entity");await click(p,"Edit entity");await field(p,"Architecture name").waitFor();await click(p,"Show map");
   await p.getByLabel("Current relationship neighborhood").waitFor();
   await p.getByRole("tablist",{name:"Architecture views"}).getByRole("tab",{name:"Map",exact:true}).click();await graph.waitFor();
   await p.getByRole("group",{name:"Architecture map navigation"}).getByText(previousZoom,{exact:true}).waitFor();
   await graph.getByRole("button",{name:"Fixture related component · Component",exact:true}).waitFor();
   await click(p,"Fit to view");
 }},
 {id:"foundations",nav:"Lab",prepare:async p=>{
  await p.getByRole("tab",{name:"Foundations",exact:true}).click();
  await p.getByLabel("Design principles",{exact:true}).fill("Readable controls with clear hierarchy");
  await p.getByText("A clear starting point",{exact:true}).waitFor();
 }},
 {id:"ui-ux",nav:"Lab",prepare:async p=>{const show=p.getByRole("button",{name:"Show library index"});if(await show.isVisible())await show.click();await pick(p,/Native Button/);await p.getByRole("heading",{name:"Variants and states"}).waitFor();}},
 {id:"registers",nav:"Registers",prepare:async p=>{await pick(p,/Fixture release register/);await p.locator(".ar-editable-grid").waitFor();await pick(p,/Fixture release register/);await p.locator(".ar-editable-grid").waitFor({timeout:3000});}},
 {id:"repository",nav:"Repository",prepare:async p=>{await pick(p,/VeryLongComponentNameWithoutWordBreaks/);await p.locator(".source-code").waitFor();const git=p.getByRole("group",{name:"Local Git HEAD"});await git.getByText("aaaaaaaaaaaa",{exact:true}).waitFor();await click(p,"Refresh Git HEAD");await git.getByText("main",{exact:true}).waitFor();await click(p,"Git history");const history=p.getByRole("dialog",{name:"Local Git history"});await history.getByRole("button",{name:"All parents",exact:true}).click();await history.getByRole("button",{name:/^Fixture Git history/}).click();await history.getByLabel("Commit message",{exact:true}).waitFor();await history.getByRole("button",{name:"Changed files",exact:true}).click();await history.getByRole("button",{name:/^src\/fixture.ts/}).click();await history.getByLabel("Local commit diff",{exact:true}).waitFor();await p.keyboard.press("Escape");await history.waitFor({state:"detached"});}},
 {id:"work-items",nav:"Work items",prepare:async p=>{await pick(p,/Fixture work item/);await p.locator('[data-architect-id="tasks.edit"]').click();await field(p,"Task title").waitFor();}},
 {id:"chat-coordinator",nav:"Chat Coordinator",prepare:async p=>{await pick(p,/Fixture development slot/);await click(p,"History");await p.locator('[data-architect-id="coordinator.history.event"]').first().waitFor();}},
 {id:"github",nav:"GitHub",prepare:async p=>{await pick(p,/Fixture observed issue/);await p.getByRole("button",{name:"Copy GitHub link",exact:true}).waitFor();await click(p,"Read full description");await p.getByText("Fixture live issue description",{exact:true}).waitFor();await click(p,"Read comments");await p.getByText("Fixture live comment page 1",{exact:true}).waitFor();await click(p,"Next detail page");await p.getByText("Fixture live comment page 2",{exact:true}).waitFor();await click(p,"Previous detail page");await p.getByText("Fixture live comment page 1",{exact:true}).waitFor();await pick(p,/Fixture evidence PR/);await click(p,"Refresh cached evidence");await p.getByText("Editor tests · skipped",{exact:true}).waitFor();}},
 {id:"chronology",nav:"Chronology",prepare:async p=>{await pick(p,/Fixture decision/);await click(p,"Open in Knowledge");await editRecord(p);await field(p,"Record title").waitFor();await click(p,"Chronology");await p.getByRole("button",{name:/Fixture decision/}).waitFor();}},
 {id:"ai-local",nav:"AI context",prepare:async p=>{await click(p,"Local connection");await p.getByRole("combobox",{name:"Shared register"}).waitFor();}},
 {id:"ai-remote",nav:"AI context",prepare:async p=>{await click(p,"Remote connection");await p.getByRole("combobox",{name:"Shared document"}).waitFor();}},
 {id:"ai-inspector",nav:"AI context",prepare:async p=>{await click(p,"Context inspector");await field(p,"Context query").fill("fixture");await click(p,"Search");await p.getByRole("button",{name:"Details",exact:true}).first().waitFor();}},
 {id:"settings",nav:"Settings",prepare:async p=>{await field(p,"Storage root directory").waitFor();await p.getByRole("button",{name:"Advanced storage locations",exact:true}).click();await field(p,"MCP directory").waitFor();}},
 {id:"archive",nav:"Archive",prepare:async p=>{await pick(p,/Fixture archived decision/);await field(p,"Record title").waitFor();}}
];
const selected=arg("--scenario"),selectedTheme=arg("--theme"),selectedSize=arg("--viewport");
if(selected&&selected!=="native-catalogue"&&!scenarios.some(s=>s.id===selected))throw Error("Unknown UX scenario");
if(selectedTheme&&!["dark","light"].includes(selectedTheme))throw Error("Unknown UX theme");
if(selectedSize&&!/^(850x580|1024x640|1320x850|1920x1080)$/.test(selectedSize))throw Error("Unknown UX viewport");
const sizes=selectedSize?[{width:Number(selectedSize.split("x")[0]),height:Number(selectedSize.split("x")[1])}]:deep?[{width:850,height:580},{width:1024,height:640},{width:1320,height:850},{width:1920,height:1080}]:[{width:1320,height:850},{width:850,height:580}];
const quickIds=new Set(["overview","design-gallery","design-viewer","knowledge","documents","architecture","foundations","ui-ux","registers","ai-remote","settings"]);
const foundations=JSON.parse(await readFile("crates/core/src/intelligence/foundations/default.json","utf8"));
async function contextFor(viewport,theme,empty=false,variant="normal",motion="reduce"){
 const context=await browser.newContext({viewport,deviceScaleFactor:1,locale:"en-US",timezoneId:"UTC",reducedMotion:motion,bypassCSP:!!axeSource});
 await context.route("**/*",route=>route.request().url().startsWith(url)?route.continue():route.abort());
 await context.addInitScript(installFixture,{empty,theme,variant,foundations});
 const p=await context.newPage();p.setDefaultTimeout(7500);const errors=[];
 p.on("pageerror",e=>errors.push(String(e)));
 p.on("console",m=>{
  if(m.type()!=="error")return;
  // addInitScript is registered for every frame by Playwright, including
  // the deliberately scriptless UCS iframe. Chromium's security rejection
  // of that fixture injection is expected; never grant allow-scripts.
  if(["about:blank","about:srcdoc"].some(url=>m.text()===`Blocked script execution in '${url}' because the document's frame is sandboxed and the 'allow-scripts' permission is not set.`)){
   console.log("UX_SCRIPTLESS_FRAME_FIXTURE_BLOCKED");return;
  }
  errors.push(m.text());
 });
 p.on("response",response=>{if(response.status()>=400&&response.url().startsWith(url))errors.push("HTTP "+response.status()+" "+response.url());});
 return{context,p,errors};
}
async function boot(p){await p.goto(url);await p.getByText("Online",{exact:true}).waitFor();await settle(p);}
async function capture(p,label,options={}){
 const actual=await p.evaluate(()=>window.__uxFixture.errors.slice());
 if(actual.length)throw Error(actual.join("; "));
 const state=await report.capture(p,label,{deep,axeSource:options.axe?axeSource:null,keyboard:options.keyboard,latencyMs:options.latencyMs});
 console.log("UX_STATE "+label+" "+state.findings.length+" findings ("+state.durationMs+" ms)");
 return state;
}
async function scrollStates(p,label,scenario,viewport,theme){
 // Sample nested scroll panes independently, not only the first screenful.
 // No artificial scrolling of hidden/collapsed controls.
 const selectors=[".editor-scroll",".ar-record-body",".notes-list",".arch-detail",".docs-detail",".register-main",".register-scroll",".collab-detail",".repository-preview",".source-code",".ar-page-body"];
 const candidates=await p.evaluate(selectors=>selectors.flatMap(selector=>[...document.querySelectorAll(selector)].map((e,index)=>({selector,index,top:e.scrollTop,left:e.scrollLeft,maxY:e.scrollHeight-e.clientHeight,maxX:e.scrollWidth-e.clientWidth,visible:e.getBoundingClientRect().width>80&&e.getBoundingClientRect().height>40&&!e.closest("[hidden]"),scrollY:["auto","scroll"].includes(getComputedStyle(e).overflowY),scrollX:["auto","scroll"].includes(getComputedStyle(e).overflowX)}))).filter(v=>v.visible&&(v.scrollY&&v.maxY>80||v.scrollX&&v.maxX>80)),selectors);
 for(const c of candidates.slice(0,3)){
  const loc=p.locator(c.selector).nth(c.index);
  try{
   for(const fraction of [.5,1]){
    await loc.evaluate((e,{c,fraction})=>{e.scrollTop=c.scrollY?Math.round(c.maxY*fraction):c.top;e.scrollLeft=c.scrollX?Math.round(c.maxX*fraction):c.left;},{c,fraction});
    await settle(p);await capture(p,label+"-scroll-"+c.selector.slice(1)+"-"+Math.round(fraction*100),{});
   }
  }finally{await loc.evaluate((e,c)=>{e.scrollTop=c.top;e.scrollLeft=c.left;},c);}
 }
}
// Release-time authored reconstruction derived from actual renderer layout and pixels.
async function buildPrototypePack(){
 const directory=join(root,"architect-design-pack");await mkdir(directory,{recursive:true});
 const extra=[
  {id:"project-settings",nav:"Knowledge",prepare:async p=>{await click(p,"Project settings");await p.getByRole("dialog",{name:"Project settings",exact:true}).waitFor();}},
  {id:"new-project",nav:"Knowledge",prepare:async p=>{await click(p,"New project");await p.getByRole("dialog",{name:"New project",exact:true}).waitFor();}},
  {id:"maintenance",nav:"Settings",prepare:async p=>{await p.getByText("Maintenance policy",{exact:true}).waitFor();await click(p,"Maintenance policy");await p.getByText("HTTP cache limit (MB)",{exact:true}).waitFor();}},
  {id:"prototype-studio",nav:"Lab",prepare:async p=>{await openStudioFixture(p);await p.getByRole("dialog",{name:"Prototype Studio",exact:true}).waitFor();}}
 ];
 const all=[...scenarios,...extra],layouts=[];
 for(const theme of ["dark","light"]){
  const {context,p,errors}=await contextFor({width:1320,height:850},theme);
  try{
   for(const scenario of all){
    await boot(p);await click(p,scenario.nav);
    await scenario.prepare(p);await settle(p);
    const calls=await p.evaluate(()=>window.__uxFixture.errors.slice());if(calls.length)throw Error(scenario.id+": "+calls.join("; "));
    const geometry=await p.evaluate(reconstruction.captureLayout);
    assert.ok(geometry.nodes.length>10,"Empty editable layout: "+scenario.id);
    assert.ok(geometry.nodes.every(n=>n.rect.width>=1&&n.rect.height>=1&&n.rect.x+n.rect.width<=geometry.width&&n.rect.y+n.rect.height<=geometry.height),"Invalid geometry "+scenario.id);
    const file=theme+"-"+scenario.id+".png";await p.screenshot({path:join(directory,file),animations:"disabled"});
    layouts.push({id:scenario.id,theme,file,...geometry});
    console.log("PROTOTYPE_PACK "+theme+" "+scenario.id+" "+geometry.nodes.length+" editable layers");
   }
   assert.deepEqual(errors,[]);
  }finally{await context.close();}
 }
 const pkg=JSON.parse(await readFile("package.json","utf8"));
 await writeFile(join(directory,"pack.json"),JSON.stringify({format:"architect-design-pack",version:1,appVersion:pkg.version,sourceCommit:process.env.GITHUB_SHA||"local-build",layouts}));
 assert.equal(layouts.length,all.length*2);
 console.log("PROTOTYPE_PACK_COMPLETE "+layouts.length+" observed screen states");
}
async function scanMatrix(){
 for(const viewport of sizes)for(const theme of selectedTheme?[selectedTheme]:deep?["dark","light"]:[viewport.width===850?"light":"dark"]){
  const variant=deep&&viewport.width===850?"stress":"normal";
  const {context,p,errors}=await contextFor(viewport,theme,false,variant);
  try{
   for(const scenario of scenarios.filter(s=>selected?s.id===selected:deep||quickIds.has(s.id))){
    const label=scenario.id+"-"+theme+"-"+viewport.width+"x"+viewport.height;
    try{
     await boot(p);const t=performance.now();
     await click(p,scenario.nav);
     await scenario.prepare(p);
     await settle(p);
     // Report-only audit observations; scenario execution is asserted separately.
     await capture(p,label,{latencyMs:Math.round(performance.now()-t),keyboard:deep&&viewport.width===1320&&theme==="dark"&&["knowledge","architecture","registers","settings","ai-remote"].includes(scenario.id),axe:deep&&viewport.width===1320});
     if(deep&&viewport.width===850&&theme==="dark"&&["knowledge","architecture","documents","registers","repository","work-items","ai-remote","settings"].includes(scenario.id))await scrollStates(p,label,scenario,viewport,theme);
    }catch(e){report.errors.push({state:label,stage:"scenario",message:String(e).slice(0,1600)});console.error("UX_SCENARIO_FAILED "+label+" "+String(e).slice(0,300));await report.write();}
   }
   for(const error of [...new Set(errors)])report.errors.push({state:theme+"-"+viewport.width,stage:"renderer",message:error.slice(0,1000)});
  }finally{await context.close();}
 }
}

async function themeAndMenus(){
 const {context,p,errors}=await contextFor({width:850,height:580},"dark",false,"normal","no-preference");
 try{
  await boot(p);await click(p,"AI context");await click(p,"Remote connection");await p.getByRole("combobox",{name:"Shared document"}).waitFor();
  for(const theme of ["light","dark"]){
   await changeAppearance(p,theme);
   const immediate=await inspect(p,{deep:false});
   assert.ok(!immediate.findings.some(f=>f.rule==="text-contrast"),"Theme toggle immediate contrast: "+JSON.stringify(immediate.findings.filter(f=>f.rule==="text-contrast")));
   await capture(p,"theme-switch-appearance-"+theme+"-850x580");
   await click(p,"AI context");await click(p,"Remote connection");await p.getByRole("combobox",{name:"Shared document"}).waitFor();
  }
  await click(p,"Registers");await pick(p,/Fixture release register/);await p.locator(".ar-editable-grid").waitFor();
  await click(p,"Export register");await p.getByRole("menuitem",{name:"Export entire CSV",exact:true}).waitFor();
  await p.keyboard.press("Escape");assert.equal(await p.getByRole("button",{name:"Export register",exact:true}).getAttribute("aria-expanded"),"false");
  assert.equal(await p.locator(".register-scroll input").count(),0,"Register starts in read mode");
  await click(p,"Manage registers");
  // Exercise actual keyboard traversal in the horizontally and vertically scrollable grid.
  const grid=p.locator(".register-scroll");await grid.evaluate(e=>{e.scrollTop=Math.min(170,e.scrollHeight-e.clientHeight);e.scrollLeft=0;});
  const firstCell=grid.getByRole("textbox",{name:"Name row 1",exact:true});await firstCell.focus();await p.keyboard.press("Tab");
  const focus=await p.evaluate(()=>{const e=document.activeElement,r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);return{label:e.getAttribute("aria-label"),insideGrid:!!e.closest(".register-scroll"),visible:!!hit&&(hit===e||e.contains(hit)||hit.contains(e))};});
  assert.ok(focus.insideGrid&&focus.visible,"Register keyboard target must be visible past the sticky header: "+JSON.stringify(focus));
  await click(p,"Work items");await click(p,"Chat Coordinator");await pick(p,/Fixture development slot/);
  await click(p,"Chat actions");await p.getByRole("menuitem",{name:"Suspend",exact:true}).waitFor();await p.getByRole("menuitem",{name:"Edit chat",exact:true}).waitFor();
  await p.getByRole("menuitem",{name:"Edit chat",exact:true}).click();await field(p,"Name").waitFor();
  report.journeys.push({name:"Actual theme transitions, register export menu keyboard dismissal, slot action menu",status:"PASS",source:"renderer-fixture"});
  for(const error of [...new Set(errors)])report.errors.push({state:"theme-and-menus",stage:"renderer",message:error.slice(0,1000)});
 }catch(e){report.errors.push({state:"theme-and-menus",stage:"interaction",message:String(e).slice(0,2000)});}
 finally{await context.close();}
}


async function checkOutlineToggle(p){
 const panel=p.locator('.ar-document-page:visible>.ar-reader-pane[data-side="outline"]');
 const width=await panel.evaluate(el=>el.clientWidth);
 await panel.getByRole("button",{name:"Hide On this page",exact:true}).click();
 const show=panel.getByRole("button",{name:"Show On this page",exact:true});
 await show.waitFor();
 assert.ok(await panel.evaluate(el=>el.clientWidth<=34));
 await show.click();
 assert.equal(await panel.evaluate(el=>el.clientWidth),width);
}
async function readerAudit(){
 const errorsBefore=report.errors.length;
 for(const [theme,width,height] of [["dark",1320,850],["light",850,580]]){
  const {context,p,errors}=await contextFor({width,height},theme,false,"reader");
  try{
   await boot(p);await click(p,"Documents");await pick(p,/Fixture design document/);await pick(p,/Fixture section/);
   const reading=p.getByRole("region",{name:"Section content",exact:true});
   const outline=p.getByRole("navigation",{name:"On this page",exact:true});
   await reading.waitFor();
   const compact=width<1200;
   if(compact){
    const show=p.getByRole("button",{name:"On this page",exact:true});
    assert.ok(!await outline.isVisible());
    await show.focus();await show.press("Enter");
    await outline.waitFor();await p.waitForFunction(()=>document.querySelector('.ar-reader-pane[data-side="outline"] button')?.getAttribute("aria-expanded")==="true");
    await outline.getByRole("button",{name:"Expand Design notes",exact:true}).last().click();
    const drawer=await outline.evaluate(nav=>{const panel=nav.parentElement,box=panel.getBoundingClientRect();return {bottom:box.bottom,viewport:innerHeight,height:panel.clientHeight,scroll:panel.scrollHeight};});
    assert.ok(drawer.bottom<=drawer.viewport-28,"The compact outline stays above the status bar");
    assert.ok(drawer.scroll>drawer.height,"A long outline scrolls independently");
   }else{
    assert.ok(await outline.isVisible());
    await checkOutlineToggle(p);
    const expand=outline.getByRole("button",{name:"Expand Design notes",exact:true});
    assert.equal(await expand.count(),2);
    await expand.first().click();
    await outline.getByRole("link",{name:"Nested detail"}).waitFor();
    await outline.getByRole("button",{name:"Collapse Design notes"}).click();
    assert.equal(await outline.getByRole("link",{name:"Nested detail"}).count(),0);
   }
   const repeated=outline.getByRole("link",{name:"Repeated heading",exact:true});
   assert.equal(await repeated.count(),2);
   assert.notEqual(await repeated.first().getAttribute("href"),await repeated.last().getAttribute("href"));
   await repeated.last().focus();await repeated.last().press("Enter");
   console.log("READER_AUDIT jump "+theme+" "+width);
   if(compact)await outline.waitFor({state:"hidden"});
   await p.waitForFunction(()=>document.activeElement?.textContent==="Repeated heading");
   const second=reading.getByRole("heading",{name:"Repeated heading",exact:true}).last();
   assert.equal(await second.evaluate(e=>document.activeElement===e),true);
   if(!compact){
    await p.waitForFunction(()=>[...document.querySelectorAll('.ar-reader-outline a[aria-current="location"]')].some(a=>a.textContent==="Repeated heading"));
    await reading.evaluate(e=>{e.scrollTop=e.scrollHeight;});
    await p.waitForFunction(()=>document.querySelector('.ar-reader-outline a[aria-current="location"]')?.textContent==="Closing notes");
   }
   await reading.evaluate(e=>{e.scrollTop=0;});await reading.getByRole("link",{name:"Go to the second repeated heading",exact:true}).click();
   await p.waitForFunction(()=>document.activeElement?.textContent==="Repeated heading");
   assert.equal(await second.evaluate(e=>document.activeElement===e),true);
   const next=reading.getByRole("navigation",{name:"Adjacent pages"}).getByRole("button",{name:/^Next page/});
   await next.click();await reading.getByRole("navigation",{name:"Adjacent pages"}).getByRole("button",{name:/^Previous page/}).waitFor();
   assert.deepEqual(errors,[]);
   await capture(p,"reader-outline-"+theme+"-"+width+"x"+height);
  }catch(e){console.error("READER_AUDIT_FAILURE "+theme+" "+width+" "+String(e));report.errors.push({state:"reader-outline-"+theme,stage:"interaction",message:String(e).slice(0,2000)});}
  finally{await context.close();}
 }
 if(report.errors.length===errorsBefore)report.journeys.push({name:"Document index, responsive TOC, duplicate anchors, scrollspy, keyboard focus and real section order",status:"PASS",source:"renderer-fixture"});
}

async function readerListStates(){
 const sample=await contextFor({width:1320,height:850},"light",false,"record-tree");
 try{
  const {p}=sample;
  await boot(p);await click(p,"Knowledge");
  const tree=p.getByRole("navigation",{name:"Record index",exact:true});
  const folder=name=>tree.getByRole("button",{name,exact:true});
  const record=pattern=>tree.getByRole("button",{name:pattern});
  await folder("Operations").click();await folder("Research").click();
  assert.equal(await tree.locator('[data-icon-name="folderOpen"]').count(),3);
  await folder("Operations").click();
  assert.equal(await folder("Research").getAttribute("aria-expanded"),"true");
  await folder("Operations").click();
  const decision=record(/Fixture decision/);
  await record(/Fixture record 02/).dragTo(decision,{targetPosition:{x:30,y:4}});
  assert.match(await tree.locator("ul ul button").first().innerText(),/Fixture record 02/);
  await p.reload();await click(p,"Knowledge");
  await decision.waitFor();
  assert.match(await tree.locator("ul ul button").first().innerText(),/Fixture record 02/);
  await decision.dragTo(folder("Research"));
  await folder("Operations").click();
  await decision.waitFor();
  await record(/Fixture record 08/).dragTo(folder("Research"));
  await folder("Unfiled").waitFor({state:"detached"});
  await folder("Research").click();
  assert.equal(await record(/Fixture record 08/).count(),0);
  assert.deepEqual(sample.errors,[]);
 }catch(e){report.errors.push({state:"record-tree",stage:"interaction",message:String(e).slice(0,2000)});}
 finally{await sample.context.close();}

 const search=await contextFor({width:1320,height:850},"dark");
 try{
  await boot(search.p);await click(search.p,"Knowledge");await pick(search.p,/Fixture decision/);
  await click(search.p,"Knowledge actions");
  const manage=search.p.getByRole("menuitem",{name:"Manage collections"});
  await manage.waitFor();
  assert.ok(await manage.evaluate(el=>el.scrollHeight<=el.clientHeight+1&&el.scrollWidth<=el.clientWidth+1));
  await search.p.evaluate(()=>{
   window.architect.recordsZip=async action=>action==="export"?{exported:9}:{changed:2,created:1,unchanged:8};
  });
  await search.p.getByRole("menuitem",{name:"Export records ZIP…",exact:true}).click();
  await search.p.getByText(/9 records exported/).waitFor();
  await click(search.p,"Knowledge actions");
  await search.p.getByRole("menuitem",{name:"Import records ZIP…",exact:true}).click();
  await search.p.getByText("Created: 1 · Updated: 1 · Unchanged: 8",{exact:true}).waitFor();
  await search.p.evaluate(()=>{
   window.architect.copyText=async text=>{window.__copy=text;return true;};
   window.architect.recordMarkdown=async(action,title,text)=>{
    if(action==="export"){window.__export={title,text};return true;}
    return "## Replacement";
   };
   window.confirm=()=>true;
  });
  const entry=search.p.getByRole("button",{name:/^Fixture record 02/});
  await search.p.evaluate(()=>{
   window.__archives=[];
   window.architect.recordsZip=async(action,project,file)=>{
    window.__archives.push([action,file.name]);return null;
   };
  });
  for(const target of [search.p.locator(".knowledge-index .notes-list"),entry]){
   await target.evaluate(el=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File(["test"],"Changes.ZIP",{type:"application/x-zip-compressed"}));
    for(const type of ["dragover","drop"])el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
   });
   await settle(search.p);
  }
  assert.deepEqual(await search.p.evaluate(()=>window.__archives),[["import","Changes.ZIP"],["import","Changes.ZIP"]]);
  async function markdown(name){
   await entry.click({button:"right"});
   await search.p.getByRole("menuitem",{name}).click();
  }
  await markdown("Copy Markdown");
  await search.p.waitForFunction(()=>window.__copy);
  await markdown("Export Markdown…");
  await search.p.waitForFunction(()=>window.__export);
  const exported=await search.p.evaluate(()=>window.__export);
  assert.match(exported.title,/^Fixture record 02/);
  assert.equal(exported.text,await search.p.evaluate(()=>window.__copy));
  await markdown("Import Markdown…");
  await search.p.getByText("Markdown imported",{exact:true}).waitFor();
  await markdown("Copy Markdown");
  await search.p.waitForFunction(()=>window.__copy==="## Replacement");
  async function dropMarkdown(accept){
   await entry.evaluate((el,accept)=>{
    window.__question="";
    window.confirm=message=>{window.__question=message;return accept;};
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File(["## Dropped"],"outline.md",{type:"text/markdown"}));
    for(const type of ["dragover","drop"])el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
   },accept);
   await search.p.waitForFunction(()=>window.__question.includes("outline.md")&&window.__question.includes("Fixture record 02"));
   await search.p.evaluate(()=>{window.__copy=null;});
   await markdown("Copy Markdown");
   await search.p.waitForFunction(()=>window.__copy);
   assert.equal(await search.p.evaluate(()=>window.__copy),accept?"## Dropped":"## Replacement");
  }
  await dropMarkdown(false);
  await dropMarkdown(true);
  await click(search.p,"Hide Record index");
  assert.equal(await search.p.locator(".ar-reader-pane[data-side=index]:has(.knowledge-index)").evaluate(el=>el.clientWidth),0);
  await click(search.p,"Show Record index");
  const tree=search.p.getByRole("navigation",{name:"Record index",exact:true});
  assert.equal(await tree.getByRole("button",{name:/^(All records|Unfiled)$/}).count(),0);
  const handle=search.p.getByRole("separator",{name:"Resize table of contents"});
  await handle.press("ArrowLeft");
  assert.equal(await handle.getAttribute("aria-valuenow"),"228");
  await handle.press("Enter");
  const box=await handle.boundingBox();assert.ok(box);
  await search.p.mouse.move(box.x+3,box.y+60);
  await search.p.mouse.down();await search.p.mouse.move(box.x-47,box.y+60,{steps:5});await search.p.mouse.up();
  assert.equal(await handle.getAttribute("aria-valuenow"),"270");
  await handle.press("Enter");
  assert.ok(await search.p.locator(".ar-reader-outline a").first().evaluate(el=>{
   const style=getComputedStyle(el);
   return style.whiteSpace==="nowrap"&&style.textOverflow==="ellipsis"&&style.overflow==="hidden";
  }));
  assert.ok(await tree.locator(".wb-tree-label").evaluateAll(labels=>labels.length>0&&labels.every(el=>{
   const style=getComputedStyle(el);
   return style.whiteSpace==="nowrap"&&style.textOverflow==="ellipsis"&&el.scrollWidth>=el.clientWidth;
  })));
  await click(search.p,"Search knowledge");await field(search.p,"Search knowledge").fill("Fixture standing rule");
  const result=search.p.getByRole("navigation",{name:"Record index",exact:true}).getByRole("button",{name:"Fixture standing rule",exact:true});
  await result.waitFor();await result.click();
  await search.p.getByRole("region",{name:"Record content",exact:true}).getByRole("heading",{name:"Fixture standing rule",exact:true}).waitFor();
  await editRecord(search.p);
  const input=field(search.p,"Content");
  const source="## Topic\n\n~~~\n## Ignore\n~~~\n"+"Long line of text. ".repeat(600)+"\n### Topic\n\nBody";
  await input.fill(source);
  const outline=search.p.locator(".ar-edit-page .ar-reader-outline");
  const links=outline.getByRole("link");
  assert.deepEqual(await links.allTextContents(),["Topic"]);
  await outline.getByRole("button",{name:"Expand Topic"}).click();
  await checkOutlineToggle(search.p);
  assert.deepEqual(await links.allTextContents(),["Topic","Topic"]);
  await links.last().click();await settle(search.p);
  assert.ok(await input.evaluate((el,offset)=>el===document.activeElement&&el.selectionStart===offset&&el.scrollTop>0,source.lastIndexOf("Topic")));
  await input.pressSequentially("New ");
  assert.deepEqual(await links.allTextContents(),["Topic","New Topic"]);
  await links.first().click();await settle(search.p);
  assert.equal(await input.evaluate(el=>el.selectionStart),3);
  await input.fill("# One\n## Two\n### Three\n#### Four\n# Other");
  await outline.getByRole("button",{name:"Collapse One"}).click();
  assert.deepEqual(await links.allTextContents(),["One","Other"]);
  for(const name of ["One","Two","Three"])await outline.getByRole("button",{name:"Expand "+name,exact:true}).click();
  assert.deepEqual(await links.allTextContents(),["One","Two","Three","Four","Other"]);
  await input.fill("No headings");
  assert.equal(await links.count(),0);
  assert.deepEqual(search.errors,[]);
 }catch(e){report.errors.push({state:"record-index-search",stage:"interaction",message:String(e).slice(0,2000)});}
 finally{await search.context.close();}

 for(const variant of ["reader-loading","reader-error"]){
  const {context,p,errors}=await contextFor({width:850,height:580},"dark",false,variant);
  try{
   await boot(p);await click(p,"Documents");
   if(variant==="reader-loading"){
    await p.getByRole("status").filter({hasText:"Loading documents"}).waitFor();
    assert.equal(await p.getByText("No documents",{exact:true}).count(),0);
   }else{
    const alert=p.getByRole("alert").filter({hasText:"Documents unavailable"});
    await alert.waitFor();await alert.getByRole("button",{name:"Retry",exact:true}).click();
    await openReaderIndex(p,"Document index");await p.getByRole("navigation",{name:"Document index",exact:true}).getByRole("button",{name:/^Fixture design document/}).waitFor();
    assert.equal(await alert.count(),0);
   }
   assert.deepEqual(errors,[]);
  }catch(e){report.errors.push({state:variant,stage:"interaction",message:String(e).slice(0,2000)});}
  finally{await context.close();}
 }
}

async function workspaceTabsAudit(){
 for(const theme of ["light","dark"]){
  const {context,p,errors}=await contextFor({width:850,height:580},theme);
  try{
   await boot(p);await click(p,"Knowledge");
   const list=p.getByRole("tablist",{name:"Knowledge views"}),records=list.getByRole("tab",{name:"Records"}),documents=list.getByRole("tab",{name:"Documents"}),registers=list.getByRole("tab",{name:"Registers"});
   await records.focus();await records.press("ArrowRight");
   assert.equal(await documents.evaluate(e=>document.activeElement===e),true);
   assert.equal(await records.getAttribute("aria-selected"),"true","Arrows move focus before committing a workspace switch");
   assert.equal(await documents.evaluate(e=>getComputedStyle(e).outlineStyle),"solid");
   await documents.press("Enter");
   assert.equal(await documents.getAttribute("aria-selected"),"true");
   await registers.click();
   assert.equal(await registers.getAttribute("aria-selected"),"true");
   const panel=p.getByRole("tabpanel",{name:"Registers"});
   assert.equal(await registers.getAttribute("aria-controls"),await panel.getAttribute("id"));
   const visual=await registers.evaluate(tab=>{
    const cap=tab.parentElement,track=cap.closest(".wb-browser-tabstrip"),panel=document.getElementById(tab.getAttribute("aria-controls"));
    const corner=getComputedStyle(cap,"::before");
    return {active:getComputedStyle(cap).backgroundColor,body:getComputedStyle(panel).backgroundColor,track:getComputedStyle(track).backgroundColor,radius:getComputedStyle(cap).borderStartStartRadius,corner:corner.visibility,aligned:Math.abs(cap.getBoundingClientRect().bottom-panel.getBoundingClientRect().top)<1.5};
   });
   assert.equal(visual.active,visual.body,"The active tab meets the same surface as the content");
   assert.notEqual(visual.track,visual.body);
   assert.equal(visual.corner,"visible");
   assert.ok(parseFloat(visual.radius)>=8&&visual.aligned);
   await p.emulateMedia({reducedMotion:"reduce"});
   assert.equal(await registers.evaluate(e=>getComputedStyle(e.parentElement).animationName),"none");
   await records.click();assert.equal(await records.getAttribute("aria-selected"),"true");
   for(const width of [390,320,430]){
    await p.setViewportSize({width,height:844});
    const fit=await list.evaluate(tabs=>{
     const top=document.querySelector("header.top");
     return [top,tabs,...top.querySelectorAll(".window-controls button"),...tabs.querySelectorAll("[role=tab]")].every(el=>{
      const rect=el.getBoundingClientRect();
      return rect.width>0&&rect.left>=0&&rect.right<=innerWidth+0.5&&el.scrollWidth<=el.clientWidth+1;
     });
    });
    assert.ok(fit,"Window buttons and Knowledge tabs must fit at "+width);
    await registers.click();assert.equal(await registers.getAttribute("aria-selected"),"true");
    await records.click();
   }
   assert.deepEqual(errors,[]);
  }finally{await context.close();}
 }
 report.journeys.push({name:"Chrome-style Knowledge tabs, keyboard focus, panel seam and reduced motion in both themes",status:"PASS",source:"renderer-fixture"});
}

async function checkFormAndCanvas(){
 const page=await browser.newPage();
 try{
  for(const [css,expected] of [["",true],["body{background:#324365;color:white}",false],["body{background:transparent;color:white}",false]]){
   await page.setContent("<!doctype html><style>"+css+"</style><p>Handbook</p>");
   assert.equal((await page.evaluate(prototypeDocument.presentation)).lightCanvas,expected);
  }
 }finally{await page.close();}
 const {context,p,errors}=await contextFor({width:1320,height:850},"dark");
 try{
  await boot(p);
  const node=(key,label,y,parentId)=>({id:crypto.randomUUID(),componentKey:"component."+key,componentRevision:"1",
   label,kind:key==="button"?"Button":"Frame",variant:"secondary",state:"Default",screen:"Main",value:"",targetScreen:"",
   rect:{x:12,y,width:parentId?240:440,height:parentId?48:170},...(parentId?{parentId,slot:"body"}:{})});
  const form=node("form","Order",10),child=node("button","Send order",12,form.id),empty=node("form","Example",210);
  await openStudioFixture(p,{extraNodes:[form,child,empty]});
  const dialog=p.getByRole("dialog",{name:"Prototype Studio",exact:true});
  await dialog.getByRole("button",{name:"Select Send order",exact:true}).click();
  assert.equal(await dialog.getByRole("textbox",{name:"Element label",exact:true}).inputValue(),"Send order");
  assert.equal(await dialog.locator('[data-node-id="'+form.id+'"] form [data-node-id="'+child.id+'"]').count(),1);
  assert.equal(await dialog.locator('[data-node-id="'+empty.id+'"] form button[type=submit]').count(),1);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
}

async function compositionAudit(){
 await checkFormAndCanvas();
 const {context,p,errors}=await contextFor({width:1320,height:850},"dark",false,"empty-project");
 try{
  await boot(p);
  const pages=["Knowledge","Documents","Architecture","Lab","Registers","Work items","Chat Coordinator","Repository","GitHub"];
  const geometryByLayout=new Map();
  for(const name of pages){
   await click(p,name);
   const knowledgeView=name==="Documents"||name==="Registers";
   if(knowledgeView){
    assert.equal(await p.locator(".sidebar").getByRole("button",{name,exact:true}).count(),0);
    assert.equal(await p.getByRole("tablist",{name:"Knowledge views"}).getByRole("tab",{name,exact:true}).getAttribute("aria-selected"),"true");
   }
   const pane=p.locator(".ar-workspace-page:visible");await pane.getByRole("heading",{level:1,name:knowledgeView?"Knowledge":name==="Work items"?"Tasks":name==="Chat Coordinator"?"Coordinator":name,exact:true}).waitFor();await settle(p);
   const result=await p.evaluate(()=>{
    const page=document.querySelector(".ar-workspace-page:not([hidden])"),header=page.querySelector(".ar-page-header,.ar-tab-chrome"),h=header.querySelector("h1"),rail=page.querySelector(".collection,.docs-list,.arch-list,.register-list,.collab-list,.repository-list"),collection=rail?.querySelector(".ar-collection-header"),empty=page.querySelector(".ar-workspace-empty"),sidebar=document.querySelector(".sidebar"),bottom=document.querySelector(".status");
    const box=e=>{const b=e.getBoundingClientRect();return{x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)};};
    const style=e=>{const s=getComputedStyle(e);return[s.fontSize,s.fontWeight,s.lineHeight];};
    return{header:box(header),heading:box(h),headingStyle:style(h),rail:rail?box(rail):null,collection:collection?box(collection):null,collectionStyle:collection?style(collection.querySelector(".ar-collection-label")):null,add:!!collection?.querySelector('button[aria-label^="New"] svg[data-icon-name="add"]'),addText:collection?.querySelector('button[aria-label^="New"]')?.textContent?.trim()||"",closeButtons:header.querySelectorAll('button[aria-label^="Close"],button[title^="Close"]').length,empty:!!empty||!!page.querySelector(".task-detail-empty,.lab-library-shared .lab-showcase"),emptyStyle:empty?style(empty.querySelector("strong")||empty):null,tabbed:header.classList.contains("ar-tab-chrome"),sidebarWidth:box(sidebar).w,compact:sidebar.classList.contains("sidebar-compact"),windowControls:["Minimize window","Maximize or restore window","Close application"].every(label=>!!document.querySelector('.top [aria-label="'+label+'"]'))&&!bottom.querySelector('button[aria-label$="window"],button[aria-label="Close application"],[role=switch]'),legacyDisclosure:page.querySelectorAll("details.ar-disclosure").length};
   });
   assert.equal(result.closeButtons,0,name+": page close action");if(result.add)assert.equal(result.addText,"",name+": immediate creation must be icon-only");assert.ok(result.empty,name+": common empty state missing");assert.ok(result.compact&&result.sidebarWidth<=64,name+": default compact navigation");assert.ok(result.windowControls,name+": topbar window controls and status-only footer");assert.equal(result.legacyDisclosure,0,name+": legacy disclosure");
   const invariant={header:result.header,heading:[result.heading.x,result.heading.y,result.heading.h],headingStyle:result.headingStyle,emptyStyle:result.emptyStyle};
   const family=result.tabbed?"tabs":"header";
   if(!result.emptyStyle)delete invariant.emptyStyle;
   const reference=geometryByLayout.get(family);
   if(!reference)geometryByLayout.set(family,invariant);
   else {const expected={...reference};if(!result.emptyStyle)delete expected.emptyStyle;assert.deepEqual(invariant,expected,name+": shared page geometry");}
   if(deep||["Documents","Architecture"].includes(name))await capture(p,"composition-empty-"+name.toLowerCase().replaceAll(" ","-"));
  }
  await openStudioFixture(p,{withAction:true});const studio=p.getByRole("dialog",{name:"Prototype Studio",exact:true});await studio.waitFor();
  await studio.getByRole("button",{name:"Select Action",exact:true}).click();
  assert.equal(await studio.getByRole("button",{name:"Select Action",exact:true}).getAttribute("aria-pressed"),"true");
  assert.ok(await studio.getByRole("button",{name:"Undo studio edit",exact:true}).isDisabled(),"Selecting a canvas element must not create an edit");
  const first=await studio.getByRole("button",{name:"Select Action",exact:true}).boundingBox();assert.ok(first);
  await p.mouse.move(first.x+first.width/2,first.y+first.height/2);await p.mouse.down();await p.mouse.move(first.x+first.width/2+30,first.y+first.height/2+25,{steps:5});await p.mouse.up();
  assert.ok(Number(await studio.getByRole("spinbutton",{name:"Element x",exact:true}).inputValue())>16);
  const target=studio.getByRole("button",{name:"Select Action",exact:true}),sizeField=studio.getByRole("spinbutton",{name:"Element width",exact:true}),posField=studio.getByRole("spinbutton",{name:"Element x",exact:true});
  const beforeWidth=Number(await sizeField.inputValue()),beforeX=await posField.inputValue(),corner=await target.boundingBox();assert.ok(corner);
  await p.mouse.move(corner.x+corner.width-3,corner.y+corner.height-3);await p.mouse.down();await p.mouse.move(corner.x+corner.width+21,corner.y+corner.height+12,{steps:5});await p.mouse.up();
  assert.ok(Number(await sizeField.inputValue())>beforeWidth,"Pointer corner must resize");assert.equal(await posField.inputValue(),beforeX,"Resize must not move the element");
  const widthAfter=Number(await sizeField.inputValue());await target.focus();await p.keyboard.press("Alt+ArrowRight");assert.ok(Number(await sizeField.inputValue())>widthAfter,"Keyboard resize must work");
  await studio.getByRole("button",{name:"Add screen",exact:true}).click();assert.equal(await studio.getByRole("button",{name:"Insert Heading",exact:true}).count(),0);await studio.getByRole("button",{name:"Concept shapes",exact:true}).click();await studio.getByRole("button",{name:"Insert Heading",exact:true}).click();await studio.getByRole("textbox",{name:"Element label",exact:true}).fill("Destination");
  await studio.getByRole("button",{name:"Main · Start",exact:true}).click();await studio.getByRole("button",{name:"Select Action",exact:true}).click();await studio.getByRole("combobox",{name:"Navigate to screen",exact:true}).selectOption("Screen 2");
  await capture(p,"prototype-studio-editor");
  await studio.getByRole("button",{name:"Preview full screen",exact:true}).click();const preview=p.getByRole("dialog",{name:"Full screen prototype",exact:true});await preview.getByRole("button",{name:"Action",exact:true}).click();await preview.getByRole("heading",{name:"Destination",exact:true}).waitFor();await capture(p,"prototype-studio-presentation");await p.keyboard.press("Escape");await preview.waitFor({state:"detached"});
  await studio.getByRole("button",{name:"Close Prototype Studio",exact:true}).click();p.once("dialog",d=>d.accept());await click(p,"Architecture");
  await click(p,"Expand sidebar");assert.ok(await p.locator(".sidebar-expanded").isVisible());assert.ok(await p.locator(".sidebar-expanded .nav-item-label").first().isVisible());await capture(p,"composition-expanded-sidebar");await click(p,"Collapse sidebar");assert.ok(await p.locator(".sidebar-compact").isVisible());
  await click(p,"GitHub");assert.ok(await p.locator(".wb-accordion").first().isVisible());assert.equal(await p.locator("details.ar-disclosure:visible").count(),0);
  await click(p,"Repository");assert.ok(await p.getByRole("group",{name:"Repository index",exact:true}).isVisible());
  const secondary=await p.evaluate(()=>[...document.querySelectorAll(".ar-workspace-page:not([hidden]) button[data-variant=secondary]:not(.wb-list-row,.wb-accordion-trigger)")].filter(e=>e.getClientRects().length&&!e.disabled).map(e=>({label:e.textContent.trim()||e.getAttribute("aria-label"),background:getComputedStyle(e).backgroundColor})));assert.ok(secondary.length>0&&secondary.every(x=>x.background!=="rgba(0, 0, 0, 0)"&&x.background!=="transparent"),"Operational secondary buttons must not be ghost buttons: "+JSON.stringify(secondary));
  for(const name of ["Minimize window","Maximize or restore window"])await click(p,name);
  await p.keyboard.press("F11");
  assert.deepEqual(await p.evaluate(()=>window.__uxFixture.calls.filter(x=>x.startsWith("window:"))),["window:minimize","window:maximize","window:fullscreen"]);
  report.journeys.push({name:"Cross-page composition compared to Knowledge, empty project, icon-only creation, rail toggle, topbar controls, canonical Accordion and metric cards",status:"PASS",source:"renderer-fixture",pages});
  for(const error of [...new Set(errors)])report.errors.push({state:"composition",stage:"renderer",message:error.slice(0,1000)});
 }catch(e){report.errors.push({state:"composition",stage:"interaction",message:String(e).slice(0,2200)});}
 finally{await context.close();}
}

async function openSourceCatalogue(page){
 await page.getByRole("button",{name:"Library actions",exact:true}).click();
 await page.getByRole("menuitem",{name:"Source catalogue",exact:true}).click();
 await page.locator(".arch-list").waitFor();
}
async function nativeCatalogueAudit(){
 const signature=locator=>locator.evaluate(el=>{const css=getComputedStyle(el);return {width:el.offsetWidth,height:el.offsetHeight,...Object.fromEntries(["fontFamily","fontSize","fontWeight","lineHeight","backgroundColor","color","borderTopWidth","borderTopStyle","borderTopColor","borderTopLeftRadius","paddingTop","paddingRight","paddingBottom","paddingLeft","boxShadow","gap"].map(k=>[k,css[k]])),icons:el.querySelectorAll("svg").length};});
 let parityDark,parityLight;
 const source=await readFile("crates/core/src/architecture.rs","utf8");
 const start=source.indexOf('("system.architect"'),end=source.indexOf("    ];",start);
 const rows=[...source.slice(start,end).matchAll(/\("([^"]*)","([^"]*)","([^"]*)","([^"]*)","([^"]*)","([^"]*)","([^"]*)"\)/g)].map(m=>m.slice(1));
 const specimens=rows.filter(([key,name])=>(key.startsWith("component.")||key==="layout.workspace-page")&&!["Disclosure","DisclosureTitle"].includes(name));
 assert.ok(specimens.length>=98,"Expected full native component inventory");
 const records=specimens.map(([key,name,subtype,description])=>({name,uiKey:key,uiSubtype:subtype,description,model:{ui:{key,subtype,provenance:"Declared",nodes:[],scenarios:[]}}}));
 const contentVisuals={"component.mermaid-image":"Review flow","component.plotted-chart":"Recorded values","component.vector-image":"Vector sample"};
 const {context,p,errors}=await contextFor({width:1320,height:850},"dark");
 try{
  await boot(p);await p.evaluate(records=>window.__uxFixture.setCatalogue(records),records);await click(p,"Lab");
  for(const [key,name] of specimens){
   await field(p,"Search Lab").fill(key);
   const item=p.locator(".lab-library-groups").getByRole("button",{name,exact:true}).first();
   await item.waitFor();await item.click();
   const specimen=p.locator('[data-native-component="'+key+'"]');await specimen.waitFor();
   assert.ok(await specimen.evaluate(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&e.childElementCount>0),"Empty native specimen "+key);
   if(contentVisuals[key]){
    const visual=specimen.getByRole("img",{name:contentVisuals[key],exact:true});
    // The Mermaid sandbox starts its 10 s render deadline after the iframe loads.
    if(key==="component.mermaid-image"){
     await visual.waitFor({timeout:15000});
     assert.ok(await visual.evaluate(async image=>{await image.decode();return image.naturalWidth>0&&image.naturalHeight>0;}),"Mermaid preview did not decode");
    }else await visual.waitFor();
   }
   assert.equal(await field(p,"Canonical key").count(),0,key+" exposed metadata by default");
   assert.equal(await p.getByRole("button",{name:"Visual",exact:true}).count(),0);
   if(key==="component.button"){
    const primary=specimen.locator('button[data-variant=primary]').filter({hasText:/^Button$/}).first();
    await primary.click();await specimen.getByText("Action: primary",{exact:true}).waitFor();
    assert.equal(await specimen.locator('button[data-variant=primary][disabled]').count(),1);
    assert.ok(await specimen.locator('button[data-variant=primary][aria-busy=true]').count()>=1);
    await capture(p,"native-button-dark");
    const save=specimen.locator("button[data-variant=primary][data-size=medium]").filter({hasText:/^Save$/}).first();parityDark=await signature(save);
    await changeAppearance(p,"light");await click(p,"Lab");await field(p,"Search Lab").fill(key);await p.locator(".lab-library-groups").getByRole("button",{name,exact:true}).click();
    await specimen.waitFor();await capture(p,"native-button-light");parityLight=await signature(save);
    assert.equal(await p.getByRole("button",{name:"Details",exact:true}).count(),0);await changeAppearance(p,"dark");await click(p,"Lab");
   }
   if(key==="component.architecture-graph"){
    const graph=specimen.getByRole("region",{name:"Architecture graph canvas"});await graph.waitFor();
    await graph.getByRole("button",{name:/^Renderer · /}).click();
    await graph.getByRole("button",{name:/^Core · /}).waitFor();await capture(p,"native-architecture-graph");
   }
   if(key==="component.modal"){await specimen.getByRole("button",{name:"Open modal specimen",exact:true}).click();await p.getByRole("dialog",{name:"Edit record",exact:true}).waitFor();await p.keyboard.press("Escape");await p.getByRole("dialog",{name:"Edit record",exact:true}).waitFor({state:"hidden"});}
   if(key==="component.checkbox"){const ck=specimen.getByRole("checkbox",{name:"Checked",exact:true});assert.equal(await ck.isChecked(),true);await ck.uncheck();assert.equal(await ck.isChecked(),false);}
  }
  // Insert the actual FieldSelect from the catalogue rather than a generic text input.
  await openStudioFixture(p);
  const editor=p.getByRole("dialog",{name:"Prototype Studio",exact:true});await editor.waitFor();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.field-select");
  await editor.getByRole("button",{name:"FieldSelect",exact:true}).click();
  const bound=editor.locator('[data-native-binding="component.field-select"]');await bound.locator("select").waitFor();
  assert.equal(await bound.locator('input[type=text]').count(),0,"Catalogue select must not be a generic input");
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();const player=p.getByRole("dialog",{name:"Full screen prototype",exact:true});
  await player.getByRole("combobox",{name:"FieldSelect",exact:true}).selectOption("1");
  assert.equal(await player.getByRole("combobox",{name:"FieldSelect",exact:true}).inputValue(),"1");
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.button");
  await editor.getByRole("button",{name:"Button",exact:true}).click();
  await editor.getByRole("textbox",{name:"Element label",exact:true}).fill("Save");
  await editor.getByRole("combobox",{name:"Instance size",exact:true}).selectOption("medium");
  await editor.getByRole("combobox",{name:"Instance icon",exact:true}).selectOption("save");
  assert.equal(await editor.getByLabel("Element background",{exact:true}).count(),0);
  const instance=editor.locator('[data-native-binding="component.button"] button');
  await instance.waitFor();assert.equal(await instance.getAttribute("data-size"),"medium");assert.equal(await instance.locator("svg").count(),1);
  await editor.getByRole("combobox",{name:"Studio theme",exact:true}).selectOption("Dark");assert.deepEqual(await signature(instance),parityDark,"Dark native Button must match catalogue pixels/style at intrinsic size");await capture(p,"native-button-studio-dark");
  await editor.getByRole("combobox",{name:"Studio theme",exact:true}).selectOption("Light");assert.deepEqual(await signature(instance),parityLight,"Light native Button must match catalogue pixels/style at intrinsic size");await capture(p,"native-button-studio-light");
  await editor.getByRole("combobox",{name:"Instance size",exact:true}).selectOption("large");
  assert.equal(await instance.evaluate(e=>e.closest(".studio-node").hasAttribute("data-native-instance")),true);
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  await player.locator('[data-native-binding="component.button"] button[data-size=large]').waitFor();
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  // Exercise every actual catalogue-bound authoring adapter through the same
  // insertion UI used by the user. Remove each probe to avoid overlap.
  let authorable=0,unavailable=0;
  const registry=await readFile(resolve("apps/desktop/renderer/ui/NativeInstances.tsx"),"utf8");
  const supported=JSON.parse(registry.match(/const kinds:Readonly<Record<string,string>>=(\{[^\n]+\});/)[1]);
  for(const [key,name] of specimens){
   await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill(key);
   const item=editor.locator(".studio-rail").getByRole("button",{name:supported[key]?name:name+" · Unavailable",exact:true});
   await item.waitFor();assert.equal(await item.isEnabled(),!!supported[key],"Incorrect authoring availability "+key);
   if(!supported[key]){unavailable++;continue;}
   await item.click();const binding=editor.locator('[data-native-binding="'+key+'"]').last();await binding.waitFor();
   assert.ok(await binding.evaluate(e=>e.childElementCount>0&&e.getBoundingClientRect().width>0),"Empty instance "+key);
   assert.equal(await binding.getByText(/^Unavailable native instance:/).count(),0);
   await editor.getByRole("button",{name:"Remove selected elements",exact:true}).click();
   authorable++;
  }
  assert.equal(authorable,Object.keys(supported).length,"Every registered adapter must be exercised through the real catalogue");
  report.journeys.push({name:"Native Studio insertion and explicit unavailable classification",status:"PASS",source:"renderer-fixture",authorable,unavailable});
  // Real editor: native production shell + native Panel with nested Save.
  // Remove earlier standalone probes so the shell is the sole root.
  await editor.locator('.studio-inspector').getByRole("button",{name:"Input · FieldSelect",exact:true}).click();await editor.getByRole("button",{name:"Remove selected elements",exact:true}).click();
  await editor.locator('.studio-inspector').getByRole("button",{name:"Button · Save",exact:true}).click();await editor.getByRole("button",{name:"Remove selected elements",exact:true}).click();
  await editor.getByRole("combobox",{name:"Screen layout",exact:true}).selectOption("column");
  await editor.getByRole("combobox",{name:"Screen layout padding",exact:true}).selectOption("0");
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.architect-shell");
  await editor.locator(".studio-rail").getByRole("button",{name:"ArchitectShell",exact:true}).click();
  await editor.getByRole("combobox",{name:"Width sizing",exact:true}).selectOption("fill");
  await editor.getByRole("combobox",{name:"Height sizing",exact:true}).selectOption("fill");
  const shell=editor.locator('[data-native-binding="component.architect-shell"]');await shell.locator(".sidebar").waitFor();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.panel");
  await editor.locator(".studio-rail").getByRole("button",{name:"Panel",exact:true}).click();
  await editor.getByRole("combobox",{name:"Parent container",exact:true}).selectOption({label:"ArchitectShell"});
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.button");
  await editor.locator(".studio-rail").getByRole("button",{name:"Button",exact:true}).click();
  await editor.getByRole("combobox",{name:"Parent container",exact:true}).selectOption({label:"Panel"});
  await editor.getByRole("textbox",{name:"Element label",exact:true}).fill("Composed Save");
  await shell.locator('[data-native-binding="component.panel"] [data-native-binding="component.button"]').waitFor();
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  const composed=player.locator('[data-native-binding="component.architect-shell"]');
  await composed.getByRole("button",{name:"Composed Save",exact:true}).waitFor();await composed.getByRole("button",{name:"Composed Save",exact:true}).click();
  const frameSize=await player.locator(".studio-frame").evaluate(e=>({width:e.clientWidth,host:e.closest(".studio-stage-scroll").clientWidth}));assert.equal(frameSize.width,frameSize.host,"Adaptive presentation must use the viewport without zooming the components");
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  // UCS uses a single editor for source acquisition and greenfield creation.
  await editor.getByRole("button",{name:"Import Workspace source",exact:true}).click();
  const canonical=editor.frameLocator('iframe[title="Composition viewport"]').locator(".composition-preview-root");
  await canonical.getByRole("heading",{name:"Overview",exact:true}).waitFor();
  await canonical.getByText("No project selected",{exact:true}).waitFor();
  assert.equal(await canonical.locator(".studio-node,.studio-native-binding").count(),0);
  // Compare the unmodified imported source against the actual no-project
  // production page at identical geometry and theme, not a second specimen.
  const baseline=await contextFor({width:1320,height:850},"dark",true);
  try{
   await boot(baseline.p);const production=baseline.p.locator(".app");await production.getByRole("heading",{name:"Overview",exact:true}).waitFor();
   const dimensions=await production.boundingBox();assert.ok(dimensions);
   await editor.getByRole("spinbutton",{name:"Screen width",exact:true}).fill(String(Math.round(dimensions.width)));
   await editor.getByRole("spinbutton",{name:"Screen height",exact:true}).fill(String(Math.round(dimensions.height)));
   await editor.getByRole("combobox",{name:"Studio theme",exact:true}).selectOption("Dark");
   await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
   await player.getByRole("button",{name:"100%",exact:true}).click();
   const mirror=player.frameLocator('iframe[title="Composition viewport"]').locator(".composition-preview-root>.app");await mirror.getByRole("heading",{name:"Overview",exact:true}).waitFor();await settle(p);
   const shape=e=>{const r=e.getBoundingClientRect();return [e,...e.querySelectorAll("*")].map(n=>{const b=n.getBoundingClientRect(),s=getComputedStyle(n);return{tag:n.tagName,cls:n.getAttribute("class"),role:n.getAttribute("role"),text:n.childElementCount?null:n.textContent,rect:[b.x-r.x,b.y-r.y,b.width,b.height].map(v=>Math.round(v*10)/10),style:[s.color,s.backgroundColor,s.fontFamily,s.fontSize,s.fontWeight,s.borderColor,s.padding,s.display,s.flexDirection]};});};
   assert.deepEqual(await mirror.evaluate(shape),await production.evaluate(shape),"Unmodified imported Workspace including native chrome must match production DOM, geometry and styles");
   await production.screenshot({path:join(output,"ucs-workspace-production.png"),animations:"disabled",caret:"hide"});
   // The outer player controls are editor UI, not part of the authored screen.
   // Hide only those controls during evidence capture; all iframe pixels remain tested.
   const controls=player.locator(".studio-player-sizing,.studio-monitor,.studio-exit");
   const controlStyles=await controls.evaluateAll(elements=>elements.map(e=>{const before=e.getAttribute("style");e.style.setProperty("visibility","hidden","important");return before;}));
   try{
    assert.ok((await controls.evaluateAll(elements=>elements.map(e=>getComputedStyle(e).visibility))).every(v=>v==="hidden"),"Only external preview controls must be hidden during comparison");
    await mirror.screenshot({path:join(output,"ucs-workspace-import.png"),animations:"disabled",caret:"hide"});
   }finally{await controls.evaluateAll((elements,styles)=>elements.forEach((e,i)=>{if(styles[i]===null)e.removeAttribute("style");else e.setAttribute("style",styles[i]);}),controlStyles);}
   const captures=await Promise.all(["ucs-workspace-production.png","ucs-workspace-import.png"].map(async name=>(await readFile(join(output,name))).toString("base64")));
   const pixelDiff=await p.evaluate(async captures=>{
    const images=await Promise.all(captures.map(async data=>{const image=new Image();image.src="data:image/png;base64,"+data;await image.decode();return image;}));
    if(images[0].width!==images[1].width||images[0].height!==images[1].height)return -1;
    const canvas=document.createElement("canvas");canvas.width=images[0].width;canvas.height=images[0].height;
    const ctx=canvas.getContext("2d");const bytes=images.map(image=>{ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0);return ctx.getImageData(0,0,canvas.width,canvas.height).data;});
    let pixels=0,maxDelta=0,minX=canvas.width,minY=canvas.height,maxX=-1,maxY=-1;for(let i=0;i<bytes[0].length;i+=4)if(bytes[0][i]!==bytes[1][i]||bytes[0][i+1]!==bytes[1][i+1]||bytes[0][i+2]!==bytes[1][i+2]||bytes[0][i+3]!==bytes[1][i+3]){pixels++;for(let channel=0;channel<4;channel++)maxDelta=Math.max(maxDelta,Math.abs(bytes[0][i+channel]-bytes[1][i+channel]));const x=(i/4)%canvas.width,y=Math.floor(i/4/canvas.width);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
    return {pixels,maxDelta,bounds:[minX,minY,maxX,maxY]};
   },captures);
   assert.equal(pixelDiff.pixels,0,"Imported full Workspace must match actual application pixels: "+JSON.stringify(pixelDiff));
   assert.deepEqual(await mirror.evaluate(e=>[e.ownerDocument.defaultView.innerWidth,e.ownerDocument.defaultView.innerHeight]),[1320,850],"Composition must have its own viewport");
   assert.deepEqual(baseline.errors,[]);
   await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  }finally{await baseline.context.close();}
  await editor.getByRole("button",{name:"Composition source",exact:true}).click();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const source=editor.getByRole("textbox",{name:"Composition source JSON",exact:true});
  const exported=JSON.parse(await source.inputValue());
  assert.equal(exported.format,"architect-composition-v1");assert.equal(exported.library,"architect.native.v1");
  assert.equal(exported.nodes.length,4);assert.equal(exported.nodes[0].componentKey,"component.architect-shell");
  assert.equal(exported.frame.compositionVersion,1);
  await editor.getByRole("button",{name:"Import composition JSON",exact:true}).click();
  await canonical.getByText("No project selected",{exact:true}).waitFor();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const reimported=JSON.parse(await source.inputValue());
  assert.deepEqual(reimported.nodes.map(n=>[n.componentKey,n.label,n.slot]),exported.nodes.map(n=>[n.componentKey,n.label,n.slot]));
  // Import duplicates with remapped local instance IDs; reconcile a change
  // from the original source without creating a third screen or losing IDs.
  const emptyLabel=reimported.nodes.find(n=>n.componentKey==="component.workspace-empty");
  const originalEmpty=exported.nodes.find(n=>n.componentKey==="component.workspace-empty");
  assert.notEqual(emptyLabel.id,originalEmpty.id);
  await source.fill(JSON.stringify({...exported,nodes:exported.nodes.map(n=>n.id===originalEmpty.id?{...n,label:"Source updated workspace"}:n)}));
  await editor.getByRole("button",{name:"Merge incoming source",exact:true}).click();
  await editor.getByText("Source merged; review and export the result",{exact:true}).waitFor();
  await canonical.getByText("Source updated workspace",{exact:true}).waitFor();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const linked=JSON.parse(await source.inputValue());assert.equal(linked.nodes.find(n=>n.componentKey==="component.workspace-empty").id,emptyLabel.id);
  assert.equal(linked.frame.name,reimported.frame.name);

  await editor.getByRole("button",{name:"New composition",exact:true}).click();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.panel");
  await editor.locator(".studio-rail").getByRole("button",{name:"Panel",exact:true}).click();
  await editor.getByRole("textbox",{name:"Element label",exact:true}).fill("Greenfield");
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.button");
  await editor.locator(".studio-rail").getByRole("button",{name:"Button",exact:true}).click();
  await editor.getByRole("textbox",{name:"Element label",exact:true}).fill("Greenfield save");
  await canonical.getByRole("button",{name:"Greenfield save",exact:true}).waitFor();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const greenfield=JSON.parse(await source.inputValue());
  assert.equal(greenfield.nodes[1].parentId,greenfield.nodes[0].id);
  // Both edits use exactly the same canonical source contract. A changed
  // action and independently changed variant must merge without loss.
  await editor.getByRole("button",{name:"Use current as merge base",exact:true}).click();
  await editor.getByRole("textbox",{name:"Composition action ID",exact:true}).fill("design-save");
  await source.fill(JSON.stringify({...greenfield,nodes:greenfield.nodes.map((n,i)=>i===1?{...n,variant:"primary"}:n)}));
  await editor.getByRole("button",{name:"Merge incoming source",exact:true}).click();
  await editor.getByText("Source merged; review and export the result",{exact:true}).waitFor();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const combined=JSON.parse(await source.inputValue());
  assert.equal(combined.nodes[1].actionLabel,"design-save");
  assert.equal(combined.nodes[1].variant,"primary");
  assert.equal(combined.nodes[1].id,greenfield.nodes[1].id);
  assert.deepEqual(combined.nodes[0],greenfield.nodes[0]);
  // An overlapping edit cannot overwrite the design or create a history revision.
  await source.fill(JSON.stringify({...greenfield,nodes:greenfield.nodes.map((n,i)=>i===1?{...n,actionLabel:"source-save"}:n)}));
  await editor.getByRole("button",{name:"Merge incoming source",exact:true}).click();
  await editor.getByText(/Source conflict: .*actionLabel/).waitFor();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  assert.deepEqual(JSON.parse(await source.inputValue()),combined);
  await editor.getByRole("button",{name:"Undo studio edit",exact:true}).click();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  assert.equal(JSON.parse(await source.inputValue()).nodes[1].variant,greenfield.nodes[1].variant);
  await editor.getByRole("button",{name:"Redo studio edit",exact:true}).click();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  assert.deepEqual(JSON.parse(await source.inputValue()),combined);
  report.journeys.push({name:"UCS source reconciliation of independent edits, explicit conflict, stable IDs and undo/redo",status:"PASS",source:"renderer-fixture"});
  await editor.getByRole("button",{name:"Export TypeScript integration",exact:true}).click();
  const moduleField=editor.getByRole("textbox",{name:"Integration module",exact:true});
  const moduleText=await moduleField.inputValue();
  assert.ok(moduleText.includes('export type ActionId = "design-save"'));
  await editor.getByRole("button",{name:"Export TypeScript integration",exact:true}).click();
  assert.equal(await moduleField.inputValue(),moduleText);
  await runExportedScreen(moduleText,combined);
  report.journeys.push({name:"UCS deterministic TypeScript export, external build, native instance and controller binding",status:"PASS",source:"external-built-renderer-fixture"});
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  await player.frameLocator('iframe[title="Composition viewport"]').getByRole("button",{name:"Greenfield save",exact:true}).click();
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  await source.fill(JSON.stringify({...greenfield,nodes:greenfield.nodes.map((n,i)=>i===1?{...n,componentKey:"component.unknown"}:n)}));
  await editor.getByRole("button",{name:"Import composition JSON",exact:true}).click();
  await editor.getByText(/Unsupported UCS instance/).waitFor();
  report.journeys.push({name:"UCS source acquisition, shared renderer, greenfield authoring and explicit unknown component rejection",status:"PASS",source:"renderer-fixture"});
  // Acquire the actual source-defined catalogue state, not a reconstruction.
  const acquire=editor.getByRole("button",{name:"Import Lab catalogue source",exact:true});
  await acquire.click();await canonical.getByRole("heading",{name:"Lab",exact:true}).waitFor();await canonical.getByText("Select a component",{exact:true}).or(canonical.getByText("No matching components",{exact:true})).waitFor();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const catalogueSource=JSON.parse(await source.inputValue());
  assert.equal(catalogueSource.nodes[0].componentKey,"component.architect-shell");
  assert.ok(catalogueSource.nodes[0].shellChrome.projects.length>0);
  assert.ok(catalogueSource.nodes.some(n=>n.actionLabel==="query"));
  assert.ok(!catalogueSource.nodes.some(n=>n.componentKey==="component.action-menu"));
  assert.ok(catalogueSource.nodes.every(n=>n.componentKey&&!n.appearance&&!n.visual));
  const baselineCatalogue=await contextFor({width:1320,height:850},"dark");
  try{
   await boot(baselineCatalogue.p);await baselineCatalogue.p.evaluate(records=>{window.__uxFixture.setCatalogue(records);window.__uxFixture.setPrototype({revision:"1",model:{ui:{key:"prototype.fixture.editor",subtype:"Prototype",provenance:"Declared",nodes:[],scenarios:[]}}});},records);await click(baselineCatalogue.p,"Lab");await openSourceCatalogue(baselineCatalogue.p);
   const q=catalogueSource.nodes.find(n=>n.actionLabel==="query").value;
   await field(baselineCatalogue.p,"Search Lab").fill(q);
   await settle(baselineCatalogue.p);
   const production=baselineCatalogue.p.locator(".app");
   const expectedRows=catalogueSource.nodes.filter(n=>n.componentKey==="component.list-row").map(n=>n.label);
   await baselineCatalogue.p.waitForFunction(expected=>JSON.stringify([...document.querySelectorAll(".arch-list .wb-list-row strong")].map(e=>e.textContent))===JSON.stringify(expected),expectedRows);
   await baselineCatalogue.p.evaluate(()=>document.activeElement?.blur());
   await baselineCatalogue.p.mouse.move(0,0);await settle(baselineCatalogue.p);
   const actualRows=await production.locator(".arch-list .wb-list-row strong").allTextContents();
   assert.deepEqual(actualRows,expectedRows,"Source must include the same live visible catalogue rows");
   await editor.getByRole("combobox",{name:"Studio theme",exact:true}).selectOption("Dark");
   await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
   await player.getByRole("button",{name:"100%",exact:true}).click();
   const mirror=player.frameLocator('iframe[title="Composition viewport"]').locator(".composition-preview-root>.app");
   await mirror.getByRole("heading",{name:"Lab",exact:true}).waitFor();await settle(p);
   const shape=e=>{const r=e.getBoundingClientRect();return [e,...e.querySelectorAll("*")].filter(n=>!n.closest("[hidden]")&&n.getClientRects().length).map(n=>{const b=n.getBoundingClientRect(),s=getComputedStyle(n);return{tag:n.tagName,cls:n.getAttribute("class"),role:n.getAttribute("role"),text:n.childElementCount?null:n.textContent,rect:[b.x-r.x,b.y-r.y,b.width,b.height].map(v=>Math.round(v*10)/10),style:[s.color,s.backgroundColor,s.fontFamily,s.fontSize,s.fontWeight,s.borderColor,s.padding,s.display,s.flexDirection]};});};
   assert.deepEqual(await mirror.evaluate(shape),await production.evaluate(shape),"Imported Lab catalogue must match actual visible DOM and geometry");
   await production.screenshot({path:join(output,"ucs-catalogue-production.png"),animations:"disabled",caret:"hide"});
   const controls=player.locator(".studio-player-sizing,.studio-monitor,.studio-exit");
   const before=await controls.evaluateAll(elements=>elements.map(e=>{const value=e.getAttribute("style");e.style.setProperty("visibility","hidden","important");return value;}));
   try{await mirror.screenshot({path:join(output,"ucs-catalogue-import.png"),animations:"disabled",caret:"hide"});}
   finally{await controls.evaluateAll((elements,styles)=>elements.forEach((e,i)=>{if(styles[i]===null)e.removeAttribute("style");else e.setAttribute("style",styles[i]);}),before);}
   const captures=await Promise.all(["ucs-catalogue-production.png","ucs-catalogue-import.png"].map(async name=>(await readFile(join(output,name))).toString("base64")));
   const galleryButton=await production.getByRole("tab",{name:"Designs",exact:true}).evaluate(e=>{const b=e.getBoundingClientRect(),r=e.closest(".app").getBoundingClientRect();return [b.x-r.x,b.y-r.y,b.width,b.height];});
   // Hosted Edge rounds up to 14 bottom-edge pixels of the same rounded button by up to two RGB levels.
   const comparePixels=async inject=>p.evaluate(async ({captures,galleryBox,inject})=>{
    const images=await Promise.all(captures.map(async data=>{const image=new Image();image.src="data:image/png;base64,"+data;await image.decode();return image;}));
    if(images[0].width!==images[1].width||images[0].height!==images[1].height)return {pixels:-1,outside:1,maxDelta:255};
    const canvas=document.createElement("canvas");canvas.width=images[0].width;canvas.height=images[0].height;const ctx=canvas.getContext("2d");
    const bytes=images.map(image=>{ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0);return ctx.getImageData(0,0,canvas.width,canvas.height).data;});
    if(inject)bytes[1][0]=bytes[0][0]^255; // negative control outside both measured edges

    const [gx,gy,gw,gh]=galleryBox;
    let pixels=0,outside=0,switchPixels=0,galleryPixels=0,maxDelta=0;
    for(let i=0;i<bytes[0].length;i+=4){
     const delta=Math.max(...[0,1,2,3].map(c=>Math.abs(bytes[0][i+c]-bytes[1][i+c])));
     if(!delta)continue;
     pixels++;maxDelta=Math.max(maxDelta,delta);
     const px=(i/4)%canvas.width,py=Math.floor(i/4/canvas.width);
     if(delta<=2&&px>=Math.floor(gx)&&px<Math.ceil(gx+gw)&&py>=Math.floor(gy+gh-5)&&py<Math.ceil(gy+gh))galleryPixels++;
     else outside++;
    }
    return {pixels,outside,switchPixels,galleryPixels,maxDelta};
   },{captures,galleryBox:galleryButton,inject});
   const pixelResult=await comparePixels(false);
   console.log("UCS_CATALOGUE_PIXEL_DIFF "+JSON.stringify(pixelResult));
   assert.equal(pixelResult.outside,0,"Pixel difference outside measured antialiasing edges");
   assert.ok(pixelResult.pixels>=0&&pixelResult.switchPixels<=2&&pixelResult.galleryPixels<=14,"Rasterization rounding exceeds observed bounds: "+JSON.stringify(pixelResult));
   assert.ok((await comparePixels(true)).outside>0,"Pixel comparator must reject a deliberate unrelated difference");
   const search=mirror.getByRole("textbox",{name:"Search Lab",exact:true});await search.fill("button");assert.equal(await search.inputValue(),"button");
   await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
   assert.deepEqual(baselineCatalogue.errors,[]);
  }finally{await baselineCatalogue.context.close();}
  report.journeys.push({name:"UCS actual Lab catalogue acquisition, native source controls and exact screen parity",status:"PASS",source:"renderer-fixture"});
  {
  // Exercise the new native registry entries as a real authored document,
  // not a gallery screenshot. Each instance must render on its real root.
  const registry=JSON.parse(await readFile("apps/desktop/renderer/ui/ucs-registry.json","utf8"));
  const screenName="UCS control coverage",frame={name:screenName,width:1320,height:850,background:"",compositionVersion:1};
  const instances=[];
  function make(key,label,parent,props={}){const id="72500000-2026-4dec-8000-"+String(instances.length+1).padStart(12,"0");const node={id,componentKey:key,componentRevision:"1",kind:registry.components[key].kind,label,value:"",variant:"secondary",state:"Default",screen:screenName,rect:{x:0,y:0,width:1,height:1},targetScreen:"",...(parent?{parentId:parent,slot:"body"}:{}),...props};instances.push(node);return id;}
  const root=make("component.layout","Controls",null,{layout:{direction:"column",gap:2,padding:2,align:"stretch",columns:3}});
  const form=make("component.panel","Native controls",root);
  make("component.checkbox","Notifications",form,{selected:true,actionLabel:"notifications"});
  make("component.radio-group","Mode",form,{value:"one",choices:[{value:"one",label:"First mode"},{value:"two",label:"Second mode"}]});
  make("component.dropdown","Choice",form,{value:"one",expanded:true,choices:[{value:"one",label:"First choice"},{value:"two",label:"Second choice"}]});
  make("component.number-field","Quantity",form,{value:"3",range:{min:0,max:10,step:1}});
  make("component.search-field","Search projects",form,{value:"",filterValue:"one",choices:[{value:"one",label:"All"},{value:"two",label:"Active"}]});
  make("component.password-field","Sample password",form);
  make("component.record-title-input","Record name",form,{value:"Initial record"});
  make("component.field-counter","Characters",form,{value:"12",range:{min:0,max:100,step:1}});
  make("component.pagination","Results pages",form,{value:"1",range:{min:0,max:3,step:1}});
  make("component.icon-button","Add item",form,{icon:"add"});
  make("component.filter-chip","Active filter",form);
  make("component.connection-dot","Connected",form,{selected:true});
  const tip=make("component.tooltip","Tooltip",form,{value:"Native tooltip text"});make("component.button","Tooltip trigger",tip);
  const rich=make("component.rich-tooltip","Rich information",form,{value:"Details",choices:[{value:"A",label:"Field"}]});make("component.text","Rich anchor",rich);
  const pop=make("component.interactive-popover","More details",form);make("component.text","Popover body content",pop);
  make("component.armed-action","Remove sample",form);
  const splitAction=make("component.split-button","Save sample",form,{variant:"primary",icon:"save"});make("component.button","Save copy",splitAction,{icon:"copy"});
  const crumb=make("component.breadcrumb","Path",form);make("component.button","Root path",crumb);make("component.button","Current path",crumb);
  const secondary=make("component.secondary-navigation","Sub navigation",form);make("component.button","First route",secondary);make("component.button","Second route",secondary);
  const overflow=make("component.overflow-toolbar","Overflow controls",form);make("component.button","Toolbar item",overflow);
  const contextMenu=make("component.context-menu","Context operations",form);make("component.button","Context action",contextMenu);
  make("component.markdown-view","Document sample",form,{value:"## Example heading\n\nExample paragraph."});
  const nativeForm=make("component.form","Form",form),group=make("component.field-group","Field group",nativeForm);
  const scrollable=make("component.scrollable-content","Text region",group);make("component.text","Nested content",scrollable);
  make("component.switch","Enabled",form,{selected:false,actionLabel:"enabled"});
  make("component.toggle-button","Pin",form,{selected:false,actionLabel:"pin",variant:"primary"});
  make("component.nav-button","Overview",form,{selected:true,icon:"library",actionLabel:"overview"});
  make("component.text-field","Title",form,{value:"Initial"});
  make("component.field-text-area","Description",form,{value:"Draft"});
  make("component.text-area","Notes",form,{value:"Note"});
  make("component.slider","Progress",form,{value:"25"});
  make("component.status-badge","Ready",form,{tone:"success"});
  make("component.tag","Category",form);
  make("component.progress-bar","Completion",form,{value:"75"});
  make("component.read-only-value","Reference",form,{value:"A-01"});
  const row=make("component.setting-row","Setting",form);make("component.text","Current value",row);
  make("component.banner","Saved",form,{value:"Saved successfully",tone:"success"});
  make("component.empty-state","Empty section",form,{value:"No results",icon:"folder"});
  make("component.loading-badge","Loading",form,{value:"25"});
  make("component.loading-state","Waiting",form,{value:"skeleton"});
  const split=make("component.split-pane","Panels",root,{expanded:true});
  make("component.text","First panel",split,{slot:"first"});
  const scroll=make("component.scroll-region","Second panel",split,{slot:"second"});make("component.text","Scrollable content",scroll);
  const card=make("component.selectable-card","Select me",root,{selected:false});make("component.text","Description",card,{textRole:"span"});
  const tableData={columns:[{id:"name",label:"Name"},{id:"status",label:"Status"}],rows:[{id:"a",name:"Alpha",status:"Ready",category:"",reference:"",progress:0,updated:0},{id:"b",name:"Beta",status:"Blocked",category:"",reference:"",progress:0,updated:0}]};
  const table=make("component.data-table","Project records",root,{tableData});
  const modalId=make("component.modal","Native dialog",root,{expanded:false,actionLabel:"close-dialog"});
  make("component.text","Native modal body",modalId);make("component.button","Confirm",modalId,{slot:"actions",variant:"primary"});
  assert.ok(instances.every(n=>registry.components[n.componentKey]));
  await source.fill(JSON.stringify({format:registry.format,library:registry.library,frame,nodes:instances}));
  await editor.getByRole("button",{name:"Import composition JSON",exact:true}).click();
  await editor.getByText("Imported source composition",{exact:true}).waitFor().catch(async e=>{throw Error("Import status: "+JSON.stringify(await editor.locator('[role=status]').allTextContents())+" | "+String(e));});
  await canonical.getByRole("checkbox",{name:"Notifications",exact:true}).waitFor().catch(async e=>{throw Error("Composition: "+(await canonical.innerText()).slice(0,2000)+" | "+String(e));});
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const native=JSON.parse(await source.inputValue());
  assert.equal(native.nodes.length,instances.length);assert.deepEqual(native.nodes.find(n=>n.id===table).tableData,tableData);
  assert.ok(await canonical.locator('[data-composition-id="'+table+'"]').count());
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  const view=player.frameLocator('iframe[title="Composition viewport"]');
  const check=view.getByRole("checkbox",{name:"Notifications",exact:true});assert.equal(await check.isChecked(),true);await check.uncheck();assert.equal(await check.isChecked(),false);
  const sw=view.getByRole("switch",{name:"Enabled",exact:true});await sw.check();assert.equal(await sw.isChecked(),true);
  const toggle=view.getByRole("button",{name:"Pin",exact:true});await toggle.click();assert.equal(await toggle.getAttribute("aria-pressed"),"true");
  await view.getByRole("textbox",{name:"Title",exact:true}).fill("Changed");
  await view.getByRole("textbox",{name:"Notes",exact:true}).fill("Updated");
  await view.getByRole("radio",{name:"Second mode",exact:true}).check();
  await view.getByRole("button",{name:"Choice: First choice",exact:true}).click();await view.getByRole("button",{name:"Second choice",exact:true}).click();await view.getByRole("button",{name:"Choice: Second choice",exact:true}).waitFor();
  await view.getByRole("button",{name:"Increase Quantity",exact:true}).click();assert.equal(await view.getByRole("spinbutton",{name:"Quantity",exact:true}).inputValue(),"4");
  await view.getByRole("navigation",{name:"Results pages",exact:true}).getByRole("button",{name:"Next",exact:true}).click();await view.getByText("Page 2 of 3",{exact:true}).waitFor();
  await view.getByLabel("Sample password",{exact:true}).fill("temporary fixture");assert.equal(await view.getByLabel("Sample password",{exact:true}).inputValue(),"temporary fixture");
  await view.getByRole("textbox",{name:"Record name",exact:true}).fill("New record");
  await view.getByRole("textbox",{name:"Search projects",exact:true}).fill("search query");
  await view.getByRole("button",{name:"Filter: All",exact:true}).click();await view.getByRole("button",{name:"Active",exact:true}).click();await view.getByRole("button",{name:"Filter: Active",exact:true}).waitFor();
  await view.getByRole("button",{name:"More details",exact:true}).click();await view.getByText("Popover body content",{exact:true}).waitFor();
  await view.getByRole("button",{name:"Remove sample",exact:true}).click();await view.getByRole("button",{name:"Confirm Remove sample",exact:true}).click();
  await view.getByRole("button",{name:"Save sample options",exact:true}).click();await view.getByRole("button",{name:"Save copy",exact:true}).click();
  await view.getByRole("button",{name:"Tooltip trigger",exact:true}).hover();await view.getByRole("tooltip").filter({hasText:"Native tooltip text"}).waitFor();
  await view.getByRole("button",{name:"Second route",exact:true}).click();assert.equal(await view.getByRole("button",{name:"Second route",exact:true}).getAttribute("aria-pressed"),"true");
  await view.getByRole("heading",{name:"Example heading",exact:true}).waitFor();
  await view.getByRole("textbox",{name:"Search all rows",exact:true}).fill("Alpha");
  await view.getByText("Alpha",{exact:true}).first().waitFor();
  assert.equal(await view.getByText("Beta",{exact:true}).count(),0);
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  await source.fill(JSON.stringify({...native,frame:{...native.frame,name:"Modal test"},nodes:native.nodes.map(n=>({...n,screen:"Modal test",...(n.id===modalId?{expanded:true}:{})}))}));
  await editor.getByRole("button",{name:"Import composition JSON",exact:true}).click();
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  const dialog=player.frameLocator('iframe[title="Composition viewport"]').getByRole("dialog",{name:"Native dialog",exact:true});
  await dialog.getByText("Native modal body",{exact:true}).waitFor();await dialog.getByRole("button",{name:"Confirm",exact:true}).waitFor();
  await dialog.getByRole("button",{name:"Close Native dialog",exact:true}).click();await dialog.waitFor({state:"hidden"});
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  report.journeys.push({name:"UCS expanded native registry: typed data, checkbox, switch, text, table search, modal, layout and slot interactions",status:"PASS",source:"renderer-fixture",components:new Set(instances.map(n=>n.componentKey)).size});
  // Both screens are authored with canonical native components; the same
  // source document contains their transition and is exported as one flow.
  const flowScreens=["Flow start","Flow end"].map((name,i)=>{
    const id="72500000-2026-4dec-8100-"+String(i+1).padStart(12,"0");
    return {format:registry.format,library:registry.library,frame:{...frame,name},nodes:[{id,kind:"Button",label:i?"Back":"Continue",value:"",variant:"primary",state:"Default",screen:name,componentKey:"component.button",componentRevision:"1",targetScreen:i?"Flow start":"Flow end",rect:{x:0,y:0,width:1,height:1}}]};
  });
  const flow={format:"architect-composition-flow-v1",library:registry.library,initialScreen:"Flow start",screens:flowScreens};
  await source.fill(JSON.stringify(flow));await editor.getByRole("button",{name:"Import canonical flow",exact:true}).click();
  await editor.getByText("Imported canonical flow",{exact:true}).waitFor();
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  const flowView=player.frameLocator('iframe[title="Composition viewport"]');
  await flowView.getByRole("button",{name:"Continue",exact:true}).click();
  await flowView.getByRole("button",{name:"Back",exact:true}).click();
  await flowView.getByRole("button",{name:"Continue",exact:true}).waitFor();
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  await editor.getByRole("button",{name:"Export canonical screens",exact:true}).click();
  const flowOut=JSON.parse(await source.inputValue());assert.ok(flowOut.screens.some(s=>s.frame.name==="Flow end"&&s.nodes[0].targetScreen==="Flow start"));
  await editor.getByRole("button",{name:"Export flow integration",exact:true}).click();
  assert.ok((await editor.getByRole("textbox",{name:"Integration module",exact:true}).inputValue()).includes("export function Flow"));
  report.journeys.push({name:"UCS multi-screen canonical flow import, navigation and deterministic integration export",status:"PASS",source:"renderer-fixture"});
  await editor.getByRole("button",{name:"New composition",exact:true}).click();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.panel");
  await editor.getByRole("button",{name:"Panel",exact:true}).click();
  await editor.getByRole("textbox",{name:"Reusable component name",exact:true}).fill("Shared panel QA");
  await editor.getByRole("button",{name:"Publish selected subtree",exact:true}).click();
  await editor.getByText("Reusable component saved in project library",{exact:true}).waitFor();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("Shared panel QA");
  await editor.getByRole("button",{name:"Shared panel QA",exact:true}).click();
  await editor.getByRole("button",{name:"Shared panel QA",exact:true}).click();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const composed=JSON.parse(await source.inputValue()),reuses=composed.nodes.filter(n=>n.componentKey==="component.composed");
  assert.equal(reuses.length,2);assert.notEqual(reuses[0].id,reuses[1].id);assert.deepEqual(reuses[0].definition,reuses[1].definition);
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  const shared=player.frameLocator('iframe[title="Composition viewport"]');
  for(const instance of reuses)await shared.locator('[data-composition-id="'+instance.id+'"]').waitFor();
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  report.journeys.push({name:"UCS reusable project definition publication, two pinned instances, canonical export and shared native rendering",status:"PASS",source:"renderer-fixture"});
  // Publish a native parent that contains two pinned reusable children, then
  // instantiate the parent twice in a fresh greenfield composition.
  await editor.getByRole("button",{name:"Close Prototype Studio",exact:true}).isEnabled();
  await editor.getByRole("button",{name:"New composition",exact:true}).click();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.panel");
  await editor.getByRole("button",{name:"Panel",exact:true}).click();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("Shared panel QA");
  await editor.getByRole("button",{name:"Shared panel QA",exact:true}).click();
  await editor.getByRole("button",{name:"Shared panel QA",exact:true}).click();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const nestedBase=JSON.parse(await source.inputValue());
  const nestedRoot=nestedBase.nodes.find(n=>!n.parentId);
  await editor.getByRole("button",{name:nestedRoot.kind+" · "+nestedRoot.label,exact:true}).click();
  await editor.getByRole("textbox",{name:"Reusable component name",exact:true}).fill("Nested panel QA");
  await editor.getByRole("button",{name:"Publish selected subtree",exact:true}).click();
  await editor.getByText("Reusable component saved in project library",{exact:true}).waitFor();
  await editor.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("Nested panel QA");
  await editor.getByRole("button",{name:"Nested panel QA",exact:true}).click();
  await editor.getByRole("button",{name:"Export composition JSON",exact:true}).click();
  const nestedExport=JSON.parse(await source.inputValue()),nestedInstance=nestedExport.nodes.find(n=>n.definition&&JSON.parse(n.definition.source).nodes.some(child=>child.definition));
  assert.ok(nestedInstance,"Nested definition is included in canonical export");
  await editor.getByRole("button",{name:"Preview full screen",exact:true}).click();
  await player.frameLocator('iframe[title="Composition viewport"]').locator('[data-composition-id="'+nestedInstance.id+'"]').waitFor();
  await p.keyboard.press("Escape");await player.waitFor({state:"detached"});
  report.journeys.push({name:"UCS nested registered composition publication and shared native rendering",status:"PASS",source:"renderer-fixture"});



  }
  await editor.getByRole("button",{name:"Close Prototype Studio",exact:true}).click();
  assert.deepEqual(errors,[],"Native component specimen console errors");
  assert.deepEqual(await p.evaluate(()=>window.__uxFixture.errors.slice()),[],"Native component specimen fixture errors");
  report.journeys.push({name:"All active source-defined native component specimens, actual Button variants, themes, interaction and metadata isolation",status:"PASS",source:"renderer-fixture",components:specimens.length});
  // Real selected record acquisition: same native library, same full route.
  // Run at two different viewports/themes, with no second hand-built screen.
  for(const scenario of [{key:"component.button",name:"Button",theme:"dark",width:1320,height:850},{key:"component.data-table",name:"DataTable",theme:"light",width:850,height:580}]){
   const isolated=await contextFor({width:scenario.width,height:scenario.height},scenario.theme);
   try{
    const page=isolated.p;await boot(page);await page.evaluate(records=>{window.__uxFixture.setCatalogue(records);window.__uxLabFixture={catalogueSource:source=>{window.__uxFixture.catalogueSource=source;}};},records);await click(page,"Lab");await openSourceCatalogue(page);
    await field(page,"Search Lab").fill(scenario.key);
    await page.waitForFunction(name=>document.querySelector(".arch-list .wb-list-row strong")?.textContent===name,scenario.name);
    await page.locator(".arch-list").getByRole("button",{name:scenario.name,exact:true}).first().click();
    await page.locator('[data-native-component="'+scenario.key+'"]').waitFor();assert.equal(await page.getByRole("button",{name:"Design from source",exact:true}).count(),0);
    await page.evaluate(()=>document.activeElement?.blur());await page.mouse.move(0,0);await settle(page);
    const production=page.locator(".app");
    const shape=e=>{const r=e.getBoundingClientRect();return [e,...e.querySelectorAll("*")].filter(n=>!n.closest("[hidden]")&&n.getClientRects().length).map(n=>{const b=n.getBoundingClientRect(),s=getComputedStyle(n);return{tag:n.tagName,cls:n.getAttribute("class"),role:n.getAttribute("role"),text:n.childElementCount?null:n.textContent,rect:[b.x-r.x,b.y-r.y,b.width,b.height].map(v=>Math.round(v*10)/10),style:[s.color,s.backgroundColor,s.fontFamily,s.fontSize,s.fontWeight,s.borderColor,s.padding,s.display,s.flexDirection]};});};
    const expected=await production.evaluate(shape);
    await production.screenshot({path:join(output,"ucs-selected-"+scenario.name+"-production.png"),animations:"disabled",caret:"hide"});
    const capturedSource=await page.evaluate(()=>window.__uxFixture.catalogueSource);await openStudioFixture(page);
    const studio=page.getByRole("dialog",{name:"Prototype Studio",exact:true});
    await studio.getByRole("button",{name:"Composition source",exact:true}).click();
    await studio.getByRole("textbox",{name:"Composition source JSON",exact:true}).fill(capturedSource);await studio.getByRole("button",{name:"Import composition JSON",exact:true}).click();
    await studio.getByRole("button",{name:"Export composition JSON",exact:true}).click();
    const exported=JSON.parse(await studio.getByRole("textbox",{name:"Composition source JSON",exact:true}).inputValue());
    assert.equal(exported.frame.width,scenario.width);assert.equal(exported.frame.height,scenario.height);
    assert.ok(!exported.nodes.some(n=>n.componentKey==="component.record-toolbar"));
    assert.ok(exported.nodes.some(n=>n.componentKey==="component.native-component-preview"&&n.value===scenario.key));
    assert.ok(exported.nodes.every(n=>n.componentKey&&!n.appearance&&!n.visual));
    await studio.getByRole("combobox",{name:"Studio theme",exact:true}).selectOption(scenario.theme==="dark"?"Dark":"Light");
    await studio.getByRole("button",{name:"Preview full screen",exact:true}).click();
    const full=page.getByRole("dialog",{name:"Full screen prototype",exact:true});await full.getByRole("button",{name:"100%",exact:true}).click();
    const mirror=full.frameLocator('iframe[title="Composition viewport"]').locator(".composition-preview-root>.app");
    await mirror.locator('[data-native-component="'+scenario.key+'"]').waitFor();await settle(page);
    assert.deepEqual(await mirror.evaluate(shape),expected,"Selected native "+scenario.name+" must match production DOM, geometry and styles at "+scenario.width+"x"+scenario.height);
    const controls=full.locator(".studio-player-sizing,.studio-monitor,.studio-exit");
    const before=await controls.evaluateAll(elements=>elements.map(e=>{const s=e.getAttribute("style");e.style.setProperty("visibility","hidden","important");return s;}));
    try{await mirror.screenshot({path:join(output,"ucs-selected-"+scenario.name+"-import.png"),animations:"disabled",caret:"hide"});}
    finally{await controls.evaluateAll((elements,styles)=>elements.forEach((e,i)=>{if(styles[i]===null)e.removeAttribute("style");else e.setAttribute("style",styles[i]);}),before);}
    await page.keyboard.press("Escape");await full.waitFor({state:"detached"});
    await studio.getByRole("button",{name:"Close Prototype Studio",exact:true}).click();
    assert.deepEqual(isolated.errors,[]);
    report.journeys.push({name:"UCS actual selected "+scenario.name+" full screen acquisition and matching layout at "+scenario.width+"x"+scenario.height+" "+scenario.theme,status:"PASS",source:"renderer-fixture"});
   }finally{await isolated.context.close();}
  }

 }catch(e){report.errors.push({state:"native-catalogue",stage:"interaction",message:String(e).slice(0,2000)});}
 finally{await context.close();}
}
async function sourceReviewChoices(p){
 await p.evaluate(()=>{
  const call=window.architect.call;
  const source={name:"Ledger",path:"ledger.ts",startByte:13,endByte:20,state:"Verified",revision:"1"};
  const items=[
   {...source,id:"first",choiceGroup:"first",attachment:"1",rationale:"Original balance"},
   {...source,id:"second",choiceGroup:"first",attachment:"2",rationale:"Updated balance"},
   {...source,id:"total",startByte:39,endByte:44}
  ];
  window.__reconnectBatches=[];
  window.architect.call=async(method,args)=>{
   if(method==="architecture.source.review")return {items,next:null};
   if(method==="architecture.source.reconnect"){
    window.__reconnectBatches.push(args.links);
    if(window.__reconnectBatches.length===1)throw Error("Error invoking remote method 'architect:call': Error: Source link changed. Review the links again.");
    return {reconnected:args.links.length};
   }
   return call(method,args);
  };
 });
 await p.getByText("Index details",{exact:true}).click();
 await p.getByRole("button",{name:"Review source links",exact:true}).click();
 const dialog=p.getByRole("dialog",{name:"Review source links",exact:true});
 const bulk=dialog.getByRole("checkbox",{name:/^Select all without alternatives/});
 const first=dialog.getByRole("checkbox",{name:/Original balance/});
 const second=dialog.getByRole("checkbox",{name:/Updated balance/});
 const reconnect=dialog.getByRole("button",{name:"Reconnect selected (2)",exact:true});
 await bulk.check();
 assert.equal(await first.isChecked()||await second.isChecked(),false);
 await first.check();await second.check();
 assert.equal(await first.isChecked(),false);
 await bulk.uncheck();assert.equal(await second.isChecked(),true);await bulk.check();
 await reconnect.click();
 await dialog.getByText("Source link changed. Review the links again.",{exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Review again",exact:true}).click();
 await dialog.getByRole("button",{name:"Reconnect selected (0)",exact:true}).waitFor();
 await first.check();await bulk.check();await reconnect.click();
 await dialog.getByText("Reconnected 2 source links. History preserved.",{exact:true}).waitFor();
 assert.equal(await dialog.getByText("Already linked",{exact:true}).count(),1);
 assert.equal(await dialog.getByRole("checkbox").count(),0);
 const batches=await p.evaluate(()=>window.__reconnectBatches);
 assert.deepEqual(batches,[["second","total"],["first","total"]].map(batch=>batch.map(id=>({id,revision:"1"}))));
 await dialog.getByRole("button",{name:"Close",exact:true}).click();
 report.journeys.push({name:"Choose source attachment history, recheck after conflict and reconnect the independent range",status:"PASS",source:"renderer-fixture"});
}

async function journeys(){
 // Separate bounded keyboard/data-interaction scenarios on fixtures.
 const {context,p,errors}=await contextFor({width:1320,height:850},"dark");
 try{
  await boot(p);await click(p,"Knowledge");await pick(p,/Fixture decision/);await editRecord(p);
  const title=field(p,"Record title");await title.waitFor();const before=await title.inputValue();
  const wraps=await title.evaluate(e=>({h:e.clientHeight,scroll:e.scrollHeight,overflow:e.scrollWidth-e.clientWidth}));assert.ok(wraps.overflow<=2&&wraps.scroll<=wraps.h+3,"Long record title must wrap rather than clip: "+JSON.stringify(wraps));
  await title.fill(before+" — draft");
  // Knowledge intentionally stays mounted while a different module is open.
  // Check that the draft survives, then check the destructive record switch guard.
  await click(p,"Architecture");await p.locator(".ar-workspace-page[aria-label=Architecture]").waitFor();
  await click(p,"Knowledge");assert.equal(await title.inputValue(),before+" — draft");
  const rejected=p.waitForEvent("dialog");const attempt=pick(p,/Fixture standing rule/);const dialog=await rejected;await dialog.dismiss();await attempt;
  assert.equal(await title.inputValue(),before+" — draft");
  await click(p,"Save");await p.getByText("Saved locally",{exact:true}).waitFor();
  await click(p,"Architecture");await p.locator(".ar-workspace-page[aria-label=Architecture]").waitFor();
  await click(p,"Knowledge");assert.equal(await title.inputValue(),before+" — draft");
  report.journeys.push({name:"Edit → switch module → return with draft → reject destructive record switch → save → navigate → return",status:"PASS",source:"renderer-fixture",actions:8});
  await click(p,"History");await p.getByText("REVISION HISTORY",{exact:true}).waitFor();
  const history=await capture(p,"knowledge-history-guard-dark-1320x850",{keyboard:deep,axe:deep});
  assert.ok(!history.findings.some(f=>["covered-control","control-overlap","focus-obscured"].includes(f.rule)),"Revision panel must not cover editor controls or obscure focus");
  await click(p,"Close history");
  await click(p,"Documents");await p.locator(".documents-dialog[aria-label=Knowledge]").waitFor();await pick(p,/Fixture design document/);await pick(p,/Fixture section/);await click(p,"Document details");await field(p,"Section Markdown").fill("Unsaved document draft");
  p.once("dialog",d=>d.dismiss());await click(p,"Records");assert.equal(await field(p,"Section Markdown").inputValue(),"Unsaved document draft");
  p.once("dialog",d=>d.accept());await click(p,"Records");assert.equal(await title.inputValue(),before+" — draft");
  assert.equal(await p.locator(".sidebar").getByRole("button",{name:"Documents",exact:true}).count(),0);
  report.journeys.push({name:"Unified Knowledge views, document draft guard and preserved record selection",status:"PASS",source:"renderer-fixture"});
  await click(p,"Repository");
  const sourceRow=p.getByRole("button",{name:/VeryLongComponentNameWithoutWordBreaks/}).first();
  await sourceRow.waitFor();
  await p.evaluate(()=>{
   const call=window.architect.call;
   let generation;
   let delayPreview=true;
   window.architect.call=async(method,args)=>{
    const result=await call(method,args);
    if(method==="repository.status"||method==="repository.list"){
     return generation?{...result,generation}:result;
    }
    if(method==="repository.preview"){
     if(delayPreview){
      delayPreview=false;
      await new Promise(resolve=>{window.__releaseRepositoryPreview=resolve;generation="updated-snapshot";});
     }else return {...result,generation,text:"Current source"};
    }
    return result;
   };
  });
  await sourceRow.click();
  await p.waitForFunction(()=>window.__releaseRepositoryPreview);
  await p.waitForFunction(()=>!document.querySelector('[aria-label="Indexed files and symbols"] strong'));
  await sourceRow.waitFor();
  await p.evaluate(()=>window.__releaseRepositoryPreview());
  await settle(p);
  assert.equal(await p.locator(".source-code").count(),0,"A delayed preview must not reopen an obsolete snapshot");
  await sourceRow.click();
  await p.getByText("Current source",{exact:true}).waitFor();
  report.journeys.push({name:"Discard delayed source preview after repository snapshot changes",status:"PASS",source:"renderer-fixture"});
  await sourceReviewChoices(p);
  if(deep){
   await boot(p);await click(p,"Knowledge");await click(p,"Search knowledge");await field(p,"Search knowledge").fill("not-a-matching-record");await p.locator(".notes-list .wb-tree-leaf").first().waitFor({state:"detached"});await capture(p,"knowledge-no-results-dark-1320x850",{axe:true});
   await field(p,"Search knowledge").fill("");await pick(p,/Fixture decision/);await click(p,"History");await p.getByText("REVISION HISTORY",{exact:true}).waitFor();await capture(p,"knowledge-history-dark-1320x850",{keyboard:true,axe:true});
   await boot(p);await click(p,"New project");await field(p,"Project name").waitFor();await capture(p,"new-project-dialog-dark-1320x850",{keyboard:true,axe:true});
   await click(p,"Close dialog");
   await boot(p);await click(p,"Architecture");await click(p,"New entity");await field(p,"Architecture name").fill("Draft lifecycle machine");
   await p.getByRole("combobox",{name:"Architecture type"}).selectOption("State machine");
   await click(p,"Add state");await field(p,"State name").first().fill("Initial");await click(p,"Add state");await field(p,"State name").last().fill("Complete");await click(p,"Add transition");
   await capture(p,"architecture-state-machine-draft-dark-1320x850",{axe:true});
   p.once("dialog",d=>d.accept());await click(p,"Knowledge");await click(p,"Documents");await p.locator(".documents-dialog[aria-label=Knowledge]").waitFor();
   report.journeys.push({name:"Search empty state, history, modal and unsaved state-machine draft",status:"PASS",source:"renderer-fixture"});
  }
  for(const error of [...new Set(errors)])report.errors.push({state:"journeys",stage:"renderer",message:error.slice(0,1000)});
 }catch(e){report.errors.push({state:"journeys",stage:"interaction",message:String(e).slice(0,1600)});}finally{await context.close();}
 if(deep){const {context,p}=await contextFor({width:850,height:580},"light",true);try{await boot(p);await capture(p,"empty-workspace-light-850x580",{axe:true});}catch(e){report.errors.push({state:"empty-workspace",stage:"scenario",message:String(e)});}finally{await context.close();}}
}

async function graphJourneys(){
 const {context,p,errors}=await contextFor({width:1320,height:850},"dark");
 const graph=p.getByRole("region",{name:"Architecture graph canvas"});
 const parent=graph.getByRole("button",{name:/^Fixture data entity/}),child=graph.getByRole("button",{name:/^Fixture related component/});
 const status=()=>p.getByText("2/2 entities · 1 links",{exact:true});
 try{
  await boot(p);await click(p,"Architecture");await graph.waitFor();
  await parent.click();await click(p,"Expand group");await status().waitFor();await child.click();
  await child.press("ArrowRight");await graph.click({button:"right",position:{x:12,y:12}});
  assert.equal(await p.getByRole("button",{name:"New map node",exact:true}).count(),0);
  assert.deepEqual(await p.evaluate(()=>window.__uxFixture.calls.filter(m=>m==="architecture.map.layout"||m==="architecture.map.node.create")),[]);
  await click(p,"Edit map");await status().waitFor();
  console.log("GRAPH_JOURNEY collapse");await parent.click();await click(p,"Collapse group");await p.getByText("1/2 entities · 1 links · 1 hidden",{exact:true}).waitFor();assert.equal(await child.count(),0);
  await click(p,"Expand group");await status().waitFor();await child.waitFor();
  console.log("GRAPH_JOURNEY multiselect");await parent.click();await child.click({modifiers:["Control"]});await p.getByText("2 selected",{exact:true}).waitFor();
  await click(p,"Connect nodes");const dialog=p.getByRole("dialog",{name:"Connect map nodes",exact:true});await dialog.waitFor();
  await dialog.getByRole("combobox",{name:"Map link type"}).selectOption("uses");
  await dialog.getByRole("textbox",{name:"Map link rationale"}).fill("Graph fixture direct creation");
  await dialog.getByRole("button",{name:"Save relationship",exact:true}).click();
  await p.getByText("2/2 entities · 2 links",{exact:true}).waitFor();await click(p,"Edit relationship");
  const edit=p.getByRole("dialog",{name:"Edit map relationship",exact:true});await edit.waitFor();
  assert.equal(await edit.getByRole("textbox",{name:"Map link rationale"}).inputValue(),"Graph fixture direct creation");
  await edit.getByRole("combobox",{name:"Map link type"}).selectOption("depends-on");
  await edit.getByRole("button",{name:"Save relationship",exact:true}).click();await edit.waitFor({state:"hidden"});
  await click(p,"Edit relationship");await edit.waitFor();assert.equal(await edit.getByRole("combobox",{name:"Map link type"}).inputValue(),"depends-on");
  p.once("dialog",d=>d.accept());await edit.getByRole("button",{name:"Archive relationship",exact:true}).click();await status().waitFor();
  console.log("GRAPH_JOURNEY drag");await click(p,"Clear selection");await child.click();await click(p,"Map layout");await p.getByRole("menuitem",{name:"Snap to grid",exact:true}).click();
  const before=await child.boundingBox();assert.ok(before);
  await p.mouse.move(before.x+before.width/2,before.y+before.height/2);await p.mouse.down();await p.mouse.move(before.x+before.width/2+40,before.y+before.height/2+65,{steps:8});await p.mouse.up();
  await p.waitForFunction(()=>window.__uxFixture.calls.filter(m=>m==="architecture.map.layout").length>=3);
  await status().waitFor();await settle(p);
  const moved=await p.evaluate(async()=>{const v=await window.architect.call("architecture.map",{projectId:"00000000-0000-4000-8000-000000000001"});return v.nodes.find(n=>n.name==="Fixture related component");});
  assert.equal(moved.manual,true);assert.equal(moved.x%16,0);assert.equal(moved.y%16,0);
  await click(p,"Records");await p.getByRole("tablist",{name:"Architecture views"}).getByRole("tab",{name:"Map",exact:true}).click();await click(p,"Edit map");await status().waitFor();
  const retained=await p.evaluate(async()=>{const v=await window.architect.call("architecture.map",{projectId:"00000000-0000-4000-8000-000000000001"});return v.nodes.find(n=>n.name==="Fixture related component");});
  assert.equal(retained.x,moved.x);assert.equal(retained.y,moved.y);
  await click(p,"Map layout");p.once("dialog",d=>d.accept());await p.getByRole("menuitem",{name:"Reset automatic layout",exact:true}).click();await status().waitFor();
  console.log("GRAPH_JOURNEY direct entity");await click(p,"New map node");
  const create=p.getByRole("dialog",{name:"New map entity",exact:true});await create.waitFor();
  await create.getByRole("textbox",{name:"Map entity name"}).fill("New graph component");
  await create.getByRole("button",{name:"Create entity",exact:true}).click();await p.getByText("3/3 entities · 1 links",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Archive map entity",exact:true}).waitFor();p.once("dialog",d=>d.accept());await click(p,"Archive map entity");await status().waitFor();
  if(await p.getByRole("button",{name:"Hide entity list",exact:true}).isVisible())await click(p,"Hide entity list");await field(p,"Search architecture").fill("Fixture related");await p.getByText("1/2 entities · 1 links",{exact:true}).waitFor();await field(p,"Search architecture").fill("");await status().waitFor();await click(p,"Show entity list");
  console.log("GRAPH_JOURNEY marquee and grouped motion");
  const mapSnapshot=()=>p.evaluate(()=>window.architect.call("architecture.map",{projectId:"00000000-0000-4000-8000-000000000001"}));
  const moveCount=()=>p.evaluate(()=>window.__uxFixture.calls.filter(m=>m==="architecture.map.layout").length);
  const waitMove=async prev=>{await p.waitForFunction(n=>window.__uxFixture.calls.filter(m=>m==="architecture.map.layout").length>n,prev);await p.getByRole("button",{name:"Map layout",exact:true}).isEnabled();await settle(p);};
  const moveCard=async(card,dx,dy)=>{const b=await card.boundingBox();assert.ok(b);const previous=await moveCount();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.mouse.move(b.x+b.width/2+dx,b.y+b.height/2+dy,{steps:10});await p.mouse.up();await waitMove(previous);};
  const position=(m,name)=>m.nodes.find(n=>n.name===name);
  const assertTranslated=(a,b)=>{const one="Fixture data entity",two="Fixture related component";const a1=a.nodes.find(n=>n.name.startsWith(one)),a2=position(a,two),b1=b.nodes.find(n=>n.name.startsWith(one)),b2=position(b,two);assert.ok(a1&&a2&&b1&&b2);const d=[b1.x-a1.x,b1.y-a1.y];assert.ok(d[0]||d[1],"Move must translate the group");assert.deepEqual([b2.x-a2.x,b2.y-a2.y],d,"Group must preserve relative geometry");};
  await click(p,"Fit to view");await settle(p);
  const viewport=await graph.boundingBox(),pb=await parent.boundingBox(),cb=await child.boundingBox();assert.ok(viewport&&pb&&cb);
  const x1=Math.max(viewport.x+3,Math.min(pb.x,cb.x)-8),y1=Math.max(viewport.y+3,Math.min(pb.y,cb.y)-8);
  const x2=Math.min(viewport.x+viewport.width-3,Math.max(pb.x+pb.width,cb.x+cb.width)+8),y2=Math.min(viewport.y+viewport.height-3,Math.max(pb.y+pb.height,cb.y+cb.height)+8);
  await p.keyboard.down("Shift");await p.mouse.move(x1,y1);await p.mouse.down();await p.mouse.move(x2,y2,{steps:12});await p.mouse.up();await p.keyboard.up("Shift");await p.getByText("2 selected",{exact:true}).waitFor();
  const multiBefore=await mapSnapshot();await moveCard(parent,30,35);const multiAfter=await mapSnapshot();assertTranslated(multiBefore,multiAfter);
  await parent.click();await click(p,"Collapse group");await p.getByText("1/2 entities · 1 links · 1 hidden",{exact:true}).waitFor();await click(p,"Fit to view");await settle(p);
  const collapsedBefore=await mapSnapshot();await moveCard(parent,34,32);const collapsedAfter=await mapSnapshot();assertTranslated(collapsedBefore,collapsedAfter);
  await click(p,"Expand group");await status().waitFor();await click(p,"Fit to view");await settle(p);
  console.log("GRAPH_JOURNEY keyboard and pan");
  await parent.click();const keyboardBefore=await mapSnapshot(),previous=await moveCount();await parent.focus();await p.keyboard.press("ArrowRight");await waitMove(previous);const keyboardAfter=await mapSnapshot();
  assert.ok(keyboardAfter.nodes.find(n=>n.name.startsWith("Fixture data entity")).x>keyboardBefore.nodes.find(n=>n.name.startsWith("Fixture data entity")).x);
  await click(p,"Fit to view");await settle(p);const panBefore=await parent.boundingBox(),panViewport=await graph.boundingBox(),savedBeforePan=await moveCount();assert.ok(panBefore&&panViewport);
  await p.mouse.move(panViewport.x+panViewport.width/2,panViewport.y+panViewport.height/2);await p.mouse.down({button:"middle"});await p.mouse.move(panViewport.x+panViewport.width/2+40,panViewport.y+panViewport.height/2+30,{steps:8});await p.mouse.up({button:"middle"});await settle(p);const panAfter=await parent.boundingBox();assert.ok(panAfter);assert.ok(Math.abs(panAfter.x-panBefore.x-40)<2);assert.ok(Math.abs(panAfter.y-panBefore.y-30)<2);assert.equal(await moveCount(),savedBeforePan);
  await click(p,"Fit to view");await settle(p);
  await capture(p,"architecture-map-interactions");
  report.journeys.push({name:"Collapse/expand, links and entities, snapped drag and persistence, marquee, multi-node and collapsed-group movement, keyboard and pan",status:"PASS",source:"renderer-fixture"});
  for(const error of [...new Set(errors)])report.errors.push({state:"architecture-map",stage:"renderer",message:error.slice(0,1000)});
 }catch(e){report.errors.push({state:"architecture-map",stage:"interaction",message:String(e).slice(0,2000)});}finally{await context.close();}
}
async function graphBenchmark(){
 for(const n of [100,1000,10000]){
  const {context,p,errors}=await contextFor({width:1320,height:850},"dark",false,"map-"+n);
  try{
   await boot(p);const t=performance.now();await click(p,"Architecture");
   const graph=p.getByRole("region",{name:"Architecture graph canvas"});await graph.waitFor({timeout:30000});
   await click(p,"Show full graph");
   await p.getByText(n+"/"+n+" entities · "+(2*(n-1))+" links",{exact:true}).waitFor({timeout:30000});
   await p.waitForFunction(()=>Number(document.querySelector(".ar-graph-viewport")?.dataset.graphPaintCount)>0);
   const initialMs=performance.now()-t;
   const timing=await p.evaluate(async()=>{
    const el=document.querySelector(".ar-graph-viewport"),rect=el.getBoundingClientRect(),frames=[],paint=[];
    for(let i=0;i<32;i++){
     const count=Number(el.dataset.graphPaintCount),start=performance.now();
     el.dispatchEvent(new WheelEvent("wheel",{deltaY:i%2===0?-90:90,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,bubbles:true,cancelable:true}));
     let spins=0;while(Number(el.dataset.graphPaintCount)<=count&&spins++<40)await new Promise(r=>requestAnimationFrame(r));
     if(Number(el.dataset.graphPaintCount)<=count)throw Error("No graph repaint after wheel");
     frames.push(performance.now()-start);paint.push(Number(el.dataset.graphRenderMs));
    }
    const percentile=(a,p)=>[...a].sort((a,b)=>a-b)[Math.min(a.length-1,Math.ceil(a.length*p)-1)];
    const summary=()=>({samples:frames.length,frameP50:percentile(frames,.5),frameP95:percentile(frames,.95),drawP50:percentile(paint,.5),drawP95:percentile(paint,.95),domCards:el.querySelectorAll(".wb-graph-node").length,visibleNodes:Number(el.dataset.graphVisibleNodes),visibleEdges:Number(el.dataset.graphVisibleEdges)});
    const overview=summary();frames.length=0;paint.length=0;
    const count=Number(el.dataset.graphPaintCount),scale=Number(el.dataset.graphScale);
    el.dispatchEvent(new WheelEvent("wheel",{deltaY:-Math.log(.8/scale)/.0015,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,bubbles:true,cancelable:true}));
    for(let i=0;i<60&&Number(el.dataset.graphPaintCount)<=count;i++)await new Promise(r=>requestAnimationFrame(r));
    if(Number(el.dataset.graphScale)<.52)throw Error("Detailed zoom not reached");
    for(let i=0;i<24;i++){
     const count=Number(el.dataset.graphPaintCount),start=performance.now();
     el.dispatchEvent(new WheelEvent("wheel",{deltaY:i%2===0?-65:65,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,bubbles:true,cancelable:true}));
     let spins=0;while(Number(el.dataset.graphPaintCount)<=count&&spins++<40)await new Promise(r=>requestAnimationFrame(r));
     if(Number(el.dataset.graphPaintCount)<=count)throw Error("No detailed graph repaint");
     frames.push(performance.now()-start);paint.push(Number(el.dataset.graphRenderMs));
    }
    return{...overview,detailed:summary()};
   });
   assert.equal(timing.samples,32);assert.ok(Number.isFinite(timing.drawP95));
   console.log("GRAPH_RENDER_BENCHMARK "+JSON.stringify({nodes:n,edges:2*(n-1),initialMs,...timing,environment:"headless renderer fixture; IPC simulated"}));
   if(errors.length)throw Error(errors.join("; "));
  }catch(e){report.errors.push({state:"graph-benchmark-"+n,stage:"renderer",message:String(e).slice(0,2000)});}
  finally{await context.close();}
 }
}

try{
 const channel=process.env.UX_BROWSER_CHANNEL||(process.platform==="win32"?"msedge":undefined);
 browser=await chromium.launch({headless:true,...(channel?{channel}:{}),...(process.env.UX_BROWSER_EXECUTABLE?{executablePath:process.env.UX_BROWSER_EXECUTABLE}:{})});
 if(pack){await buildPrototypePack();}else if(selected==="native-catalogue"){await nativeCatalogueAudit();}else{
 if(!selected)await selftest();await scanMatrix();if(!selected){await journeys();await themeAndMenus();await readerAudit();await readerListStates();await workspaceTabsAudit();await compositionAudit();await nativeCatalogueAudit();await graphJourneys();if(process.argv.includes("--graph-benchmark"))await graphBenchmark();}
 if(baseline)await compareBaseline(report,browser,resolve(baseline));
 }
}catch(e){report.errors.push({state:"harness",stage:"execution",message:String(e).slice(0,2000)});}
finally{if(browser)await browser.close();await new Promise(ok=>server.close(ok));const summary=await report.write();console.log("UX_SUMMARY "+JSON.stringify(summary));if(report.errors.length){for(const e of report.errors)console.error("UX_EXECUTION_ERROR "+JSON.stringify(e));}if(report.errors.length||(!pack&&!report.states.length)||strict&&summary.findings.error)process.exitCode=1;}
