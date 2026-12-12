// Run against the checkout or a packaged installation. The chosen repository
// is read-only. Everything else belongs to this disposable workspace.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {mkdtemp,rm,mkdir,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {_electron as electron} from "playwright";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import storage from "../apps/desktop/storage.cjs";
import {comparePixels} from "../apps/desktop/ux-visual-comparison.cjs";
import desktop from "./desktop-test.cjs";

const installation=process.env.ARCHITECT_SMOKE_APP_DIR;
const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-import-"));
const example=process.argv[2]==="--browser-example"?await import("./acquisition-browser-example.mjs"):
 process.argv[2]==="--css-example"?await import("./acquisition-css-example.mjs"):
 process.argv[2]==="--glob-example"?await import("./acquisition-glob-example.mjs"):null;
const root=example?await example.makeBrowserExample(data):resolve(process.argv[2]||".");
const locator=join(data,"storage.json");
storage.saveConfig(locator,storage.ensureDirs(storage.defaults(join(data,"Storage"))),{create:true});
const env={...desktop.desktopTestEnvironment({locator}),ARCHITECT_TEST_WINDOW_MODE:"background"};
let app,client;
async function until(fn,label,ms=35000){
 const deadline=Date.now()+ms;let error;
 while(Date.now()<deadline){
  try{const v=await fn();if(v)return v;}catch(e){error=e;}
  await new Promise(r=>setTimeout(r,150));
 }
 throw Error("Timeout: "+label,{cause:error});
}

async function verifyVisualLibrary(acquire,preview){
 const entry="apps/desktop/renderer/ui/ContentVisuals.tsx";
 for(const component of ["VectorImage","MermaidImage"]){
  const id=randomUUID(),consumer=randomUUID();
  const published=await acquire("publish",{id,entry,name:component,component,requestId:randomUUID()});
  assert.equal(published.acquisition.missing,0);
  const a=await preview("1",{id});
  assert.equal(a.conditions.readiness.status,"settled");
  assert.equal(a.conditions.readiness.images,1);
  await client.call("edit_prototype_source",{id:consumer,name:component+" copy",key:"prototype.test."+consumer,requestId:randomUUID(),
   manifest:{kind:"web-module",entry:"shared/architect-component.tsx"},
   operations:[{op:"import",fromId:id,fromRevision:"1",into:"shared"}]});
  const tree=await client.call("read_prototype_source",{id:consumer,revision:"1"});
  assert.deepEqual(tree.manifest.libraryPins[0].imageLayouts,["drawing-layout.html","mermaid-layout.html"]);
  const b=await preview("1",{id:consumer});
  assert.equal(b.conditions.readiness.status,"settled");assert.equal(b.conditions.readiness.images,1);
  assert.equal(a.sha256,b.sha256,"A pinned preview should render the same pixels");
 }
 console.log("PASS published both visual components and rendered matching pinned copies");
}

async function checkLayoutIsolation(observe){
 // Even a manually created frame without a sandbox attribute receives an
 // opaque response. The page cannot read the engine or load other HTML.
 const evidence=await observe(`(async()=>{
  const inline=document.createElement("iframe");
  inline.sandbox="allow-same-origin";
  inline.srcdoc="<!doctype html><body>Composition</body>";
  const ready=new Promise(r=>{inline.onload=r;setTimeout(r,1500)});
  document.body.append(inline);await ready;
  const content=inline.contentDocument?.body.textContent;
  inline.remove();
  const read=await fetch("./drawing-layout.html").then(r=>r.ok,()=>false);
  const load=async path=>{
   const frame=document.createElement("iframe");
   frame.hidden=true;frame.src=path;
   const reply=await new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(false),1300);
    frame.onload=()=>{
     const channel=new MessageChannel();
     channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(!!e.data.image)};
     frame.contentWindow.postMessage('<svg xmlns="http://www.w3.org/2000/svg"/>',"*",[channel.port2]);
    };
    document.body.append(frame);
   });
   const opaque=!frame.contentDocument;
   const loaded=!!frame.contentDocument?.querySelector("#root");
   frame.remove();
   return {reply,opaque,loaded};
  };
  return {read,content,layout:await load("./drawing-layout.html"),query:await load("./drawing-layout.html?other"),other:await load("./index.html")};
 })()`);
 assert.equal(evidence.content,"Composition");assert.equal(evidence.read,false);
 assert.equal(evidence.layout.reply,true);assert.equal(evidence.layout.opaque,true);
 assert.equal(evidence.query.reply,false);assert.equal(evidence.other.loaded,false);
}

async function verifyOverview(preview,baseline){
 for(const theme of ["dark","light"])for(const viewport of ["1320x850","850x580"]){
  const native=await client.call("ui_capture",{scenario:"overview",theme,viewport});
  const imported=theme==="dark"&&viewport==="1320x850"?baseline:await preview("1",{theme,viewport});
  const result=await client.call("ui_compare",{id:imported.id,baselineId:native.id});
  assert.equal(result.status,"compared");
  console.log("Overview",theme,viewport,result.exactChangedPixels,"different pixels out of",result.comparedPixels);
  assert.equal(result.exactChangedPixels,0,"Acquired overview differs from the native fixture");
 }
}

async function verifyPortrait(){
 const {viewports,sourceViewports}=await client.call("ui_list",{});
 const viewport="390x844";
 assert.ok(!viewports.includes(viewport)&&sourceViewports.includes(viewport));
 const id=randomUUID();
 const html=`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
 <style>body{margin:0}main{display:flex}@media(max-width:420px){main{display:block}}</style>
 <main data-architect-id="card">
  <button data-architect-id="confirm">Confirm</button>
  <button data-architect-id="clear">Withdraw</button>
  <output data-architect-id="message">Pending</output>
 </main>
 <script>
  document.querySelector("main").setAttribute("aria-label",innerWidth+" "+(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"));
  const output=document.querySelector("output");
  document.querySelectorAll("button").forEach((button,index)=>{
   button.onclick=()=>{output.textContent=index===0?"Confirmed":"";};
  });
 </script>`;
 const {revision}=await client.call("edit_prototype_source",{id,revision:null,requestId:randomUUID(),
  name:"Portrait test",key:"prototype.qa.portrait",manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},
  operations:[{op:"put",path:"index.html",text:html}]});
 const capture=(element,steps=[],size=viewport)=>client.call("ui_source_preview",
  {id,revision,operation:"capture",theme:"light",viewport:size,element:{anchor:element},steps});
 const phone=await capture("card");
 assert.equal(phone.element.label,"390 light");
 assert.equal(phone.element.styles.display,"block");
 assert.deepEqual(phone.viewport,{width:390,height:844});assert.equal(phone.element.rect.width,390);
 const wide=await capture("card",[],"850x580");
 assert.equal(wide.element.label,"850 light");
 assert.equal(wide.element.styles.display,"flex");
 const comparison=await client.call("ui_compare",{id:phone.id,baselineId:wide.id});
 assert.equal(comparison.status,"incomparable");
 const confirm={action:"click",anchor:"confirm"},clear={action:"click",anchor:"clear"};
 for(const [steps,expected] of [[[],"Pending"],[[confirm],"Confirmed"],[[confirm,clear],""]]){
  const state=await capture("message",steps);
  assert.equal(state.element.status,"found");assert.equal(state.element.text,expected);
  assert.ok((state.interactions||[]).every(v=>v.outcome==="pass"));
 }
 console.log("PASS portrait CSS, desktop comparison boundary and pending, confirmed, cleared states");
}

try {
 app=await electron.launch({...installation?{executablePath:join(installation,"Architect.exe")}:{args:["."]},env,timeout:25000});
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 await page.getByText("Online",{exact:true}).waitFor();
 await app.evaluate(({clipboard})=>{clipboard.writeText=value=>{globalThis.acquisitionClipboard=value;};});
 const pasted=()=>app.evaluate(()=>globalThis.acquisitionClipboard);
 const click=name=>page.getByRole("button",{name,exact:true}).click();
 await click("Select project");await page.getByRole("menuitem",{name:"New project",exact:true}).click();
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Acquisition");await click("Create project");
 const projectId=await until(()=>page.evaluate(async()=>(await window.architect.call("project.list",{})).items[0]?.id),"project");
 const call=(method,params={})=>page.evaluate(({method,params})=>window.architect.call(method,params),{method,params:{projectId,...params}});
 await call("project.update",{root,name:"Acquisition"});
 await call("repository.scan");
 await until(async()=> (await call("repository.status")).status==="ready","repository index",95000);
 const {scopeId}=await call("repository.share.info");
 const grant=await page.evaluate(({projectId,scopeId})=>window.architect.mcpEnable(projectId,false,{architectureShared:true,architectureWrite:true,repositoryScope:scopeId,uiLab:true},"local"),{projectId,scopeId});
 client=openPrototypeMcp(installation?join(installation,"resources/core/architect-mcp.exe"):resolve("target/release/architect-mcp.exe"),grant.configPath);
 assert.ok((await client.start()).some(tool=>tool.name==="acquire_prototype"));
 const {generation}=await client.call("repository_overview",{});
 const acquire=(operation,args={})=>client.call("acquire_prototype",{operation,generation,...args});
 const id=randomUUID(),requestId=randomUUID(),name="Imported application";
 const discovered=await acquire("discover");
 console.log("Entry",discovered.entries[0]);
 if(root===resolve("."))assert.equal(discovered.entries[0],"apps/desktop/renderer/index.html");
 const result=await acquire("import",{id,requestId,name});
 const {adapter}=result.acquisition;
 console.log(adapter,result.acquisition);
 assert.equal(result.revision,"1");
 assert.deepEqual(await acquire("import",{id,requestId,name}),result);
 const preview=(revision,more={})=>client.call("ui_source_preview",{id,revision,operation:"capture",theme:"dark",viewport:"1320x850",...more});
 if(adapter==="architect")await verifyPortrait();
 const status=await preview("1",{operation:"status"});
 assert.equal(status.state,"built",status.message);
 await click("Lab");await click(name);
 const viewer=page.getByLabel("Design presentation",{exact:true});
 const guest=viewer.locator("webview");
 const guestId=await until(()=>guest.evaluate(el=>el.getWebContentsId()),"executable guest");
 const observe=expression=>app.evaluate(({webContents},{guestId,expression})=>webContents.fromId(guestId).executeJavaScript(expression),{guestId,expression});
 await until(()=>observe("document.body.innerText.trim().length>20"),"rendered application");
 const out=resolve("build/acquisition-checks");await mkdir(out,{recursive:true});
 const snapshot=async suffix=>{
  const png=await app.evaluate(async({webContents},id)=>(await webContents.fromId(id).capturePage()).toPNG().toString("base64"),guestId);
  await writeFile(join(out,adapter+"-"+suffix+".png"),Buffer.from(png,"base64"));
 };
 await page.waitForTimeout(600);
 console.log("Rendered",await observe("document.body.innerText.slice(0,250)"));
 await snapshot("start");
 const baseline=await preview("1");assert.ok(baseline.quality);
 console.log("Quality",baseline.viewport);
 const screen=async text=>until(()=>observe("document.body.innerText.includes("+JSON.stringify(text)+")"),text);
 const select=async value=>viewer.getByRole("combobox",{name:"Design scenario"}).selectOption(value);
 const button=async name=>{const el=viewer.getByRole("button",{name,exact:true});await el.focus();await el.click();};
 async function pickElement(selector){
  if(!await page.evaluate(()=>!!document.fullscreenElement))await button("Fullscreen");
 await page.waitForFunction(()=>!!document.fullscreenElement);
  const shield=viewer.getByRole("group",{name:"Select a design element"});
  await app.evaluate(({webContents},id)=>{
   const wc=webContents.fromId(id);wc.focus();
   for(const type of ["keyDown","keyUp"])wc.sendInputEvent({type,keyCode:"F1"});
  },guestId);
  await shield.waitFor();const bounds=await shield.boundingBox();
  // Measure after entering fullscreen. The guest has its own responsive layout.
  const point=await until(()=>observe(`(()=>{
   const el=document.querySelector(${JSON.stringify(selector)});
   if (!el || !el.getClientRects().length) return null;
   const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
   return el.contains(document.elementFromPoint(x,y))?{x,y}:null;
  })()`),selector);
  await page.mouse.move(bounds.x+point.x,bounds.y+point.y);
  await viewer.locator(".prototype-pick-outline").waitFor();
  await page.mouse.click(bounds.x+point.x,bounds.y+point.y);await shield.waitFor({state:"detached"});
  const reference=await pasted();
  return client.call("resolve_prototype_element",{reference});
 }
 const screenshot=async (capture,suffix)=>{
  const response=await client.raw("ui_screenshot",{id:capture.id});
  const png=response.content.find(v=>v.type==="image");
  await writeFile(join(out,adapter+"-"+suffix+".png"),Buffer.from(png.data,"base64"));
  return png.data;
 };
 if(example){
  const rescan=async()=>{
   const previous=(await call("repository.status")).generation;
   await call("repository.scan",{full:true});
   const state=await until(async()=>{
    const result=await call("repository.status");
    return result.status==="ready"&&result.generation!==previous?result:null;
   },"fixture change");
   return state.generation;
  };
  await example.verifyBrowserExample({root,rescan,client,id,preview,select,screen,observe,snapshot,pickElement,until,report:result.acquisition});
 }else if(adapter==="architect"){
  assert.equal(result.acquisition.missing,0);
  await verifyOverview(preview,baseline);
  await screen("Current work");
  const resolved=await pickElement('button[aria-label="Knowledge"]');
  assert.equal(resolved.status,"resolved");assert.match(resolved.path,/ArchitectShell.tsx$/);
  assert.equal(resolved.instance,"Knowledge");
  const target={anchor:resolved.anchor,instance:resolved.instance};
  const inspected=await preview("1",{element:target,steps:[{action:"click",...target}],viewport:"850x580"});

  await screenshot(baseline,"baseline");await screenshot(inspected,"inspected");
  assert.equal(inspected.element.status,"found");assert.ok(inspected.interactions.every(v=>v.outcome==="pass"));
  console.log("F1 and inspector",resolved.path,inspected.element.label);
  const routed=await preview("1",{parameters:{scenario:"documents"},theme:"light"});
  assert.ok(routed.previewState&&routed.quality);
  await screenshot(routed,"documents");
  await select("knowledge");await screen("Fixture decision");await snapshot("knowledge");

  await button("Information");await button("Copy local live capture");
  await viewer.getByText("Capture ID copied",{exact:true}).waitFor();
  const captureId=await pasted();
  const live=(await client.call("ui_list",{})).captures.find(c=>c.id===captureId);
  assert.equal(live?.captureMode,"live");assert.equal(live.revision,"1");
  await button("Information");
  for(const [scenario,text] of [["documents","Fixture design document"],["registers","Fixture release register"],["work","Fixture work item"],["chat","Fixture development slot"],["github","Fixture observed issue"]]){
   await select(scenario);await screen(text);
  }
  await select("visuals");await screen("Release flow");
  await until(()=>observe("document.querySelectorAll('img.ar-content-visual').length===2 && !document.querySelector('iframe.ar-mermaid-layout')"),"completed layouts",14000);
  const pictures=await observe(`[...document.querySelectorAll("img.ar-content-visual")].map(i=>({
   label:i.alt,instance:i.dataset.architectInstance,anchor:i.dataset.architectId,
   decoded:i.complete&&i.naturalWidth>0&&i.naturalHeight>0&&i.src.startsWith("data:image/svg+xml;charset=utf-8,"),
   content:decodeURIComponent(i.src).includes(i.alt==="Release flow"?"Prototype":"Week 5")
  }))`);
  assert.deepEqual(pictures.map(p=>p.instance),["Release flow","Rollout by week"]);
  assert.ok(pictures.every(p=>p.anchor&&p.decoded&&p.content&&p.label===p.instance));
  assert.equal(pictures[0].anchor,pictures[1].anchor);
  const diagram=await pickElement('img[alt="Release flow"]');
  assert.equal(diagram.status,"resolved");assert.match(diagram.path,/ContentVisuals.tsx$/);
  assert.equal(diagram.instance,"Release flow");assert.equal(diagram.anchor,pictures[0].anchor);
  for(const [theme,viewport] of [["dark","1320x850"],["light","850x580"],["light","390x844"]]){
   const capture=await preview("1",{scenario:"visuals",theme,viewport,element:{anchor:diagram.anchor,instance:diagram.instance}});
   assert.equal(capture.conditions.readiness.status,"settled",capture.conditions.readiness.reason);
   assert.equal(capture.element.status,"found");assert.ok(capture.quality);
   await screenshot(capture,"visuals-"+viewport);
  }
  await observe("document.querySelector('[aria-label=\"Expand diagram\"]').click()");
  await until(()=>observe("document.querySelectorAll('img[alt=\"Release flow\"]').length===2"),"expanded diagram");
  await observe("document.querySelector('[aria-label=\"Close expanded diagram\"]').click()");
  await until(()=>observe("document.querySelectorAll('img[alt=\"Release flow\"]').length===1"),"closed diagram");
  await checkLayoutIsolation(observe);
  console.log("PASS drawing and Mermaid, responsive reader, F1 instances, inspector, expansion, frame isolation");
  await select("populated");await screen("Current work");
  const path="apps/desktop/renderer/main.tsx";
  let offset=0,source="",hash;
  do{
   const block=await client.call("read_prototype_source",{id,revision:"1",path,offset,budgetBytes:24000});
   source+=block.text;hash=block.hash;offset=block.nextOffset;
  }while(offset!=null&&!source.includes("Current work"));
  const startByte=Buffer.from(source).indexOf("Current work");
  assert.ok(startByte>=0);
  const edit=await client.call("edit_prototype_source",{id,requestId:randomUUID(),revision:"1",operations:[
   {op:"patch",path,expectedHash:hash,startByte,endByte:startByte+12,text:"Current assignment"}
  ]});
  await screen("Current assignment");
  const after=await preview(edit.revision);
  const compare=await client.call("ui_compare",{id:after.id,baselineId:baseline.id});
  assert.equal(compare.status,"compared");assert.ok(compare.changedPixels>0);
  const diff=await acquire("diff",{id,revision:edit.revision,approvedPaths:[path],budgetBytes:32000});
  assert.match(diff.diff,/Current assignment/);assert.doesNotMatch(diff.diff,/data-architect-id="acq-/);
  assert.equal(diff.nextOffset,null);
  execFileSync("git",["apply","--check","-"],{input:diff.diff,cwd:root,windowsHide:true});
  console.log("PASS live capture, scenario navigation, revision comparison, patch",compare.changedPixels);
  await verifyVisualLibrary(acquire,preview);
 }else if(adapter==="praxis"){
  await screen("Algorithms and data structures");await select("library");await screen("Installed courses");
  await screen("Operating systems");
  const row=await pickElement(".px-course-list li:nth-child(2) button");
  assert.equal(row.status,"resolved");assert.equal(row.instance,"systems");
  const target={anchor:row.anchor,instance:row.instance};
  const inspected=await preview("1",{scenario:"library",element:target});
  assert.equal(inspected.conditions.profile.scenario,"library");
  assert.equal(inspected.element.status,"found");
  assert.match(inspected.element.text,/Operating systems/);
  await screenshot(inspected,"library");
  const clicked=await preview("1",{parameters:{scenario:"library"},steps:[{action:"click",...target}]});
  assert.equal(clicked.interactions[0].outcome,"pass");
  const press=label=>until(()=>observe(`(()=>{
   const el=[...document.querySelectorAll("button,label")].find(e=>e.textContent.trim()===${JSON.stringify(label)}&&!e.disabled&&e.getClientRects().length);
   if(!el)return false;el.click();return true;
  })()`),label);
  await press("Operating systems");await screen("Virtual memory");
  await select("course");await screen("Curriculum");await screen("Binary search");
  await select("lesson");await screen("How it works");await screen("Start task");
  const lesson=await preview("1",{scenario:"lesson"});
  assert.equal(lesson.conditions.profile.scenario,"lesson");
  await screenshot(lesson,"lesson");
  await press("Start task");await press("A sorted list");await press("Submit answers");
  await screen("You applied the lesson correctly.");
  await press("Start Final Assessment");await press("8 and 10");await press("Submit answers");
  await screen("All required and advanced objectives are satisfied.");
  await press("Attempt history");await screen("Final Assessment · Passed · 100%");
  await select("setup");await screen("Choose your data directory");
  console.log("PASS keyed course F1 and inspection, lesson, assessment, history and setup");
 }else if(adapter==="session-companion"){
  // A static bootstrap message may have a stable layout before a lazy
  // workspace loads. Check actual controls from each clean offscreen guest.
  const checkProfile=async(scenario,selector,expected,theme="dark")=>{
   const anchor=await until(()=>observe("document.querySelector("+JSON.stringify(selector)+")?.dataset.architectId"),selector);
   const capture=await preview("1",{scenario,theme,element:{anchor}});
   assert.equal(capture.conditions.profile.scenario,scenario);
   await screenshot(capture,scenario+"-"+theme);
   assert.equal(capture.conditions.readiness.status,"settled",capture.conditions.readiness.reason);
   assert.equal(capture.element.status,"found",scenario+" offscreen");
   assert.match(capture.element.text,expected);
   console.log("PASS offscreen",scenario,theme,capture.element.text.slice(0,60));
   return capture;
  };
  await screen("The glass harbour");await screen("The silent archive");
  await checkProfile("library",".sc-library .sc-count",/2/);
  await select("settings");await screen("Color theme");
  await until(()=>observe("location.hash==='#/settings'"),"settings route");
  const dark=await checkProfile("settings",".sc-preferences-row h3",/Color theme/);
  const light=await checkProfile("settings",".sc-preferences-row h3",/Color theme/,"light");
  assert.notEqual(dark.element.styles.color,light.element.styles.color);
  // A generated archive is outside the text inventory. The original guest
  // should retain its unavailable state without a fake HTTP collection.
  await observe("document.querySelector('.sc-preferences-nav button:last-child').click()");
  await screen("AI Authoring Kit");
  assert.equal(await observe("fetch('/authoring-kit.zip').then(r=>r.status)"),404);
  console.log("PASS missing binary has no simulated service response");
  await select("workspace");await screen("Adventure library");
  await checkProfile("workspace",".sc-meridian-library h1",/Adventure library/);
  await select("adventure");await screen("A lighthouse keeper");
  await checkProfile("adventure",".sc-detail-heading h2",/The glass harbour/);
  await observe("document.querySelector('.sc-list li:first-child button').click()");
  await screen("Investigate the missing letters");
  await select("characters");await screen("No characters imported");
  const heading=await pickElement(".sc-c-heading h1");
  assert.equal(heading.status,"resolved");
  assert.equal(heading.path,"src/views/CharacterLibrary.tsx");
  for(const viewport of ["390x844","850x580","1320x850"]){
   let baseline;
   for(const options of [{scenario:"characters"},{parameters:{acquiredHash:"#/characters"}}]){
    const capture=await preview("1",{...options,element:{anchor:heading.anchor},viewport});
    assert.equal(capture.conditions.readiness.status,"settled",capture.conditions.readiness.reason);
    assert.equal(capture.element.text,"Characters");
    const png=await screenshot(capture,"characters-"+viewport+(baseline?"-direct":""));
    const bytes=await app.evaluate(({nativeImage},data)=>
     nativeImage.createFromBuffer(Buffer.from(data,"base64")).toBitmap().toString("base64"),png);
    const pixels=Buffer.from(bytes,"base64");
    if(baseline){
     // Chromium occasionally rounds a few background pixels by one RGB level.
     const {width,height}=capture.imageSize;
     const comparison=comparePixels(baseline,pixels,width,height);
     console.log("Characters",viewport,comparison.exactChangedPixels,"different pixels, maximum delta",comparison.maxDelta);
     assert.ok(comparison.maxDelta<=1&&comparison.exactRatio<0.0001);
    }
    baseline=pixels;
   }
  }
  await observe(`document.querySelector('button[aria-label="Import options"]').click()`);
  await screen("Import character");
  await observe(`document.querySelector('button[aria-label="Close import"]').click()`);
  await screen("No characters imported");
  console.log("PASS library, detail, themes, workspace, Characters F1, options and matching routes at three widths");
 }
} finally {
 if(client)await client.close();
 if(app)await app.close();
 await rm(data,{recursive:true,force:true,maxRetries:4,retryDelay:300});
}
