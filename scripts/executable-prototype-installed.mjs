// End-to-end Windows acceptance. Only the installed desktop and its supplied
// Core/MCP binaries participate; the test process drives actual Chromium input.
import assert from "node:assert/strict";
import {randomUUID, createHash} from "node:crypto";
import {mkdtemp, mkdir, readdir, writeFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {spawnSync} from "node:child_process";
import {_electron as electron} from "playwright";
import storage from "../apps/desktop/storage.cjs";
import desktop from "./desktop-test.cjs";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import {verifyPresentation} from "./prototype-presentation-checks.mjs";
import {verifyTextOverlap,verifySourceQuality} from "./lab-text-overlap-check.mjs";

const installation=resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked");
const artifactDir=resolve("artifacts/ui/executable-prototypes");
await mkdir(artifactDir,{recursive:true});
const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-source-installed-"));
const configured=storage.defaults(join(data,"Storage"));
if(process.platform==="win32"){
 // Exercise IndexedDB at the cache path length that reproduced the Windows failure.
 const padding=Math.max(0,103-configured.paths.cache.length);
 configured.paths.cache+="x".repeat(padding);
}
const config=storage.ensureDirs(configured);
const locator=join(data,"Architect.storage.json");
storage.saveConfig(locator,config,{create:true});
const systemPaste=process.env.GITHUB_ACTIONS==="true"&&process.env.ARCHITECT_QA_SYSTEM_PASTE==="1";
const env={...desktop.desktopTestEnvironment({locator}),ARCHITECT_TEST_WINDOW_MODE:"background"};
const click=async(p,name)=>{const button=p.getByRole("button",{name,exact:true});await button.focus();await button.click();};
const ids={dice:randomUUID(),shell:randomUUID(),notes:randomUUID(),component:randomUUID(),one:randomUUID(),two:randomUUID()};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let app,page,viewer,project,author,reviewer,stopper;
async function until(fn,message,ms=25000){
 const stop=Date.now()+ms; let last;
 while(Date.now()<stop){try{last=await fn();if(last)return last;}catch(e){last=e.message;}await pause(100);}
 throw Error(message+" (last observation: "+String(last).slice(0,200)+")");
}
async function launch(){
 app=await electron.launch({executablePath:join(installation,"Architect.exe"),env,timeout:25000});
 page=await app.firstWindow();page.setDefaultTimeout(20000);
 await page.getByText("Online",{exact:true}).waitFor();
 if(!systemPaste)await app.evaluate(({clipboard})=>{clipboard.writeText=value=>{globalThis.testPrototypeClipboard=value;};});
 viewer=page.getByLabel("Design presentation",{exact:true});
}
async function connect(){
 const grant=await page.evaluate(async p=>{
  const scope={architectureShared:true,architectureWrite:true,uiLab:true};
  const local=await window.architect.mcpEnable(p,false,scope,"local");
  const remote=await window.architect.mcpEnable(p,false,{...scope,remoteAcknowledged:true},"remote");
  return {local:local.configPath,remote:remote.configPath};
 },project.id);
 const exe=join(installation,"resources/core/architect-mcp.exe");
 author=openPrototypeMcp(exe,grant.local);reviewer=openPrototypeMcp(exe,grant.remote);
 for(const client of [author,reviewer]){
  const tools=await client.start();assert.ok(tools.some(t=>t.name==="resolve_prototype_element"));
  const v=await client.call("project_overview",{});assert.equal(v.projectId,project.id);assert.equal(v.prototypeSource.preview,true);
  const schema=tools.find(t=>t.name==="ui_source_preview").inputSchema;
  for(const key of ["parameters","steps","element"])assert.ok(schema.properties[key]);
  assert.equal(v.lab.schemaSha256,createHash("sha256").update(JSON.stringify(schema)).digest("hex"));
  assert.equal(v.lab.status,"enabled");assert.equal(v.lab.bridgeContract,v.lab.version);
  const list=await client.call("ui_list",{});assert.deepEqual(list.lab,v.lab);
  assert.equal(list.diagnosticRuntime.fingerprint,v.lab.analyzer);
 }
}
async function within(label,work,ms){
 let timer;
 try{return await Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+" exceeded "+ms+" ms")),ms);})]);}
 finally{clearTimeout(timer);}
}
async function close(){
 const errors=[];
 // Close each resource even when a previous cleanup fails. Log before awaiting
 // so a timeout identifies the exact owner rather than hiding behind the last PASS.
 const step=async(label,work)=>{
  console.log("LAB_TEARDOWN_BEGIN "+label);
  try{const receipt=await work();console.log("LAB_TEARDOWN_DONE "+label+(receipt?.forced?" (owned MCP terminated after EOF deadline)":""));}
  catch(error){console.error("LAB_TEARDOWN_FAILED "+label,error);errors.push(error);}
 };
 const handles=[["MCP stopper",stopper],["MCP author",author],["MCP reviewer",reviewer]];
 stopper=author=reviewer=null;
 for(const [label,handle] of handles)if(handle)await step(label,()=>handle.close());
 const owned=app;app=null;
 if(owned)await step("Electron",async()=>{
  const processHandle=owned.process();
  try{
   console.log("LAB_NATIVE_CLOSE_REQUEST pid="+processHandle.pid);
   const receipt=await desktop.closeDesktopWindow(processHandle,()=>page.evaluate(()=>window.architect.windowAction("close")),{timeoutMs:10000});
   console.log("LAB_NATIVE_EXIT_PASS pid="+processHandle.pid+" code="+receipt.code+" signal="+receipt.signal);
  }
  catch(error){
   console.error("LAB_NATIVE_EXIT_FAILED pid="+processHandle.pid+" code="+processHandle.exitCode+" signal="+processHandle.signalCode,error);
   // Do not turn an actual app shutdown failure into PASS. Kill only this
   // isolated test application's process tree; the outer watchdog is a fallback.
   if(processHandle.pid&&processHandle.exitCode===null&&processHandle.signalCode===null){
    if(process.platform==="win32")spawnSync(join(process.env.SystemRoot||"C:\\Windows","System32","taskkill.exe"),["/PID",String(processHandle.pid),"/T","/F"],{windowsHide:true,stdio:"ignore",timeout:4000});
    else processHandle.kill("SIGKILL");
   }
   throw error;
  }
 });
 if(errors.length)throw new AggregateError(errors,"Executable Lab cleanup failed");
}
const edit=(id,revision,changes,client=author)=>client.call("edit_prototype_source",{id,revision,requestId:randomUUID(),...changes});
async function open(name){
 await page.getByRole("button",{name,exact:true}).click();
 try{await viewer.locator("webview").waitFor();}
 catch(error){throw new Error("Cannot open "+name+": "+(await page.locator("body").innerText()).slice(-900),{cause:error});}
}
async function back(){
 if(await page.evaluate(()=>!!document.fullscreenElement))await page.evaluate(()=>document.exitFullscreen());
 await viewer.getByRole("button",{name:"Back to design gallery",exact:true}).focus();await click(viewer,"Back to design gallery");
}
async function file(id,revision,path){
 let text="",offset=0,hash;
 do{
  const part=await reviewer.call("read_prototype_source",{id,revision,path,offset,budgetBytes:16000});
  if(hash)assert.equal(part.hash,hash);hash=part.hash;text+=part.text;offset=part.nextOffset;
 }while(offset!=null);
 return {text,hash};
}
async function guestId(){
 return viewer.locator("webview").evaluate(el=>el.getWebContentsId());
}
async function observe(expression){
 const id=await guestId();
 return app.evaluate(({webContents},{id,expression})=>webContents.fromId(id).executeJavaScript(expression),{id,expression});
}
async function storedDatabaseFiles(origin){
 const location=await app.evaluate(({webContents},id)=>webContents.fromId(id).session.getStoragePath(),await guestId());
 const hostname=new URL(origin).hostname;
 return (await readdir(join(location,"IndexedDB"))).filter(entry=>entry.includes(hostname));
}
async function input(commands){
 const id=await guestId();
 await app.evaluate(async({webContents},{id,commands})=>{
  const wc=webContents.fromId(id),cdp=wc.debugger,attach=!cdp.isAttached();
  if(attach)cdp.attach("1.3");
  try{for(const [method,params] of commands)await cdp.sendCommand(method,params);}
  finally{if(attach&&cdp.isAttached())cdp.detach();}
 },{id,commands});
}
async function point(selector){
 return observe("(()=>{const el=document.querySelector("+JSON.stringify(selector)+");if(!el)return null;const r=el.getBoundingClientRect();return r.width&&r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()");
}
async function guestClick(selector){
 const p=await until(()=>point(selector),"visible control "+selector);
 await input([["Input.dispatchMouseEvent",{type:"mouseMoved",...p}],["Input.dispatchMouseEvent",{type:"mousePressed",...p,button:"left",clickCount:1}],["Input.dispatchMouseEvent",{type:"mouseReleased",...p,button:"left",clickCount:1}]]);
}
async function guestKey(key){
 const id=await guestId();
 await app.evaluate(({webContents},{id,key})=>{const wc=webContents.fromId(id);wc.focus();wc.sendInputEvent({type:"keyDown",keyCode:key});wc.sendInputEvent({type:"keyUp",keyCode:key});},{id,key});
}
async function onRevision(r){await until(()=>observe("location.pathname.startsWith('/.architect/r/"+r+"/')"),"display source revision "+r);}
async function pasted(){
 if(!systemPaste)return app.evaluate(()=>globalThis.testPrototypeClipboard);
 const popupPromise=app.waitForEvent("window",{timeout:10000});
 await app.evaluate(({BrowserWindow})=>{
  const w=new BrowserWindow({show:false,skipTaskbar:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
  return w.loadURL('data:text/html,<textarea aria-label="Reference"></textarea>');
 });
 const popup=await popupPromise;
 try{
  const target=popup.getByRole("textbox",{name:"Reference"});await target.focus();await target.press("Control+v");
  return await until(()=>target.inputValue(),"system Ctrl+V in separate receiving window");
 }finally{const win=await app.browserWindow(popup);await win.evaluate(w=>w.destroy());await win.dispose();}
}
async function pick(selector,key="F1"){
 const shield=viewer.getByRole("group",{name:"Select a design element"}),p=await until(()=>point(selector),"picker target bounds");
 await guestKey(key);await shield.waitFor();
 const bounds=await shield.boundingBox();await page.mouse.move(bounds.x+p.x,bounds.y+p.y);
 await viewer.locator(".prototype-pick-outline").waitFor();
 await page.mouse.click(bounds.x+p.x,bounds.y+p.y);await shield.waitFor({state:"detached"});
 return pasted();
}
async function verifyLiveCaptureCancellation(id,revision){
 const input={projectId:project.id,id,revision,mode:"remote",guestId:await guestId()};
 const captures=async()=>(await reviewer.call("ui_list",{})).captures.map(c=>c.id);
 const before=await captures();
 // Hold a real frame between Electron capture and publication to the grant.
 const gate=await app.evaluateHandle(({webContents},guestId)=>{
  const wc=webContents.fromId(guestId),original=wc.capturePage;
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const probe={ready:false,restore(){wc.capturePage=original;release();}};
  wc.capturePage=async(...args)=>{
   const image=await original.apply(wc,args);
   probe.ready=!image.isEmpty();
   await wait;
   return image;
  };
  return probe;
 },input.guestId);
 try{
  const pending=page.evaluate(input=>window.architect.prototypeShareCapture(input)
   .then(result=>({id:result.id}),error=>({error:String(error)})),input);
  await until(()=>gate.evaluate(probe=>probe.ready),"Pending live frame",8000);
  assert.equal((await reviewer.call("ui_cancel",{})).cancelled,true);
  const result=await Promise.race([pending,pause(3500).then(()=>null)]);
  assert.match(result?.error||"",/cancelled/i,"Cancellation must reach the caller while the frame is pending");
 }finally{
  await gate.evaluate(probe=>probe.restore());
  await gate.dispose();
 }
 assert.deepEqual(await captures(),before,"A cancelled live frame must not enter this grant");
 assert.equal(await guestId(),input.guestId);
 console.log("LAB_LIVE_CANCEL_PASS pending frame discarded and presentation retained");
}
async function screenshot(capture,name){
 const r=await reviewer.raw("ui_screenshot",{id:capture.id});assert.notEqual(r.isError,true,JSON.stringify(r.content[0]));
 const block=r.content.find(b=>b.type==="image");assert.equal(block?.mimeType,"image/png");
 const bytes=Buffer.from(block.data,"base64");assert.equal(bytes.subarray(1,4).toString(),"PNG");
 assert.equal(createHash("sha256").update(bytes).digest("hex"),capture.sha256);
 await writeFile(join(artifactDir,name+".png"),bytes);
}
const preview=(id,revision,operation="capture",more={})=>reviewer.call("ui_source_preview",{id,revision,operation,theme:"dark",viewport:"850x580",...more});

try{
 await launch();
 await click(page,"Select project");await page.getByRole("menuitem",{name:"New project",exact:true}).click();
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Architect");await click(page,"Create project");
 project=await page.evaluate(async()=>(await window.architect.call("project.list",{})).items.find(p=>p.name==="Architect"));assert.ok(project.id);
 await click(page,"Lab");await connect();
 await verifyTextOverlap({author,reviewer,edit,preview,screenshot});
 await verifySourceQuality({author,reviewer,edit,preview,screenshot});
 const dice=await edit(ids.dice,null,{template:"dice-roller",key:"prototype.qa.dice",name:"QA Dice Roller"});
 await open("QA Dice Roller");await onRevision(dice.revision);
 await until(()=>observe('document.querySelector("img")?.naturalWidth>0'),"dice SVG asset");
 for(let i=0;i<5;i++)await guestClick("#roll");
 const rolls=await observe('JSON.parse(localStorage.getItem("rolls"))');assert.equal(rolls.length,5);assert.ok(rolls.every(n=>Number.isInteger(n)&&n>=1&&n<=6));
 assert.equal(await observe("document.querySelector('#history').children.length"),5);
 assert.notEqual(await observe("getComputedStyle(document.querySelector('#die')).animationName"),"none");
 const diePage=await file(ids.dice,dice.revision,"index.html");
 const dice2=await edit(ids.dice,dice.revision,{operations:[{op:"put",path:"index.html",expectedHash:diePage.hash,text:diePage.text.replace("Roll dice","Roll again")}]});
 await onRevision(dice2.revision);await until(()=>observe("document.querySelector('#roll')?.innerText==='Roll again'"),"updated dice label");
 assert.deepEqual(await observe('JSON.parse(localStorage.getItem("rolls"))'),rolls);
 await close();await launch();await click(page,"Lab");await connect();await open("QA Dice Roller");await onRevision(dice2.revision);
 assert.deepEqual(await observe('JSON.parse(localStorage.getItem("rolls"))'),rolls);await back();
 console.log("P01_PASS real MCP, HTML/CSS/JS and SVG, random history, revised label and cold restart");
 // Independently authored source, not a hardcoded Architect-specific profile.
 const scenarioId=randomUUID();
 const scenarioSource=await edit(scenarioId,null,{name:"QA Named Scenarios",key:"prototype.qa.scenarios",manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},operations:[
  {op:"put",path:"index.html",text:'<!doctype html><html lang="en"><meta charset="utf-8"><title>Scenario test</title><body><h1 data-architect-id="fixture-count"></h1><button data-architect-id="twice">Select</button><input data-architect-id="redirect"><input data-architect-id="other"><input data-architect-id="locked" disabled><input type="password" data-architect-id="sensitive"><script src="./fixture.js"></script></body></html>'},
  {op:"put",path:"fixture.js",text:'const mode=new URLSearchParams(location.search).get("architect.scenario")||"normal";document.querySelector("h1").textContent=mode==="empty"?"0 records":"24 records";document.querySelector("button").ondblclick=e=>e.target.textContent="Selected twice";document.querySelector("input").onfocus=e=>e.target.nextElementSibling.focus();'},
  {op:"put",path:"architect-preview.json",text:JSON.stringify({scenarios:[{id:"normal",label:"Normal",parameters:{scenario:"normal"}},{id:"empty",label:"Empty",parameters:{scenario:"empty"}}]})}
 ]});
 await open("QA Named Scenarios");await onRevision(scenarioSource.revision);
 await viewer.getByRole("combobox",{name:"Design scenario"}).selectOption("empty");
 await until(()=>observe('document.querySelector("h1").textContent==="0 records"'),"empty live fixture");
 assert.ok(await observe("location.pathname.startsWith('/.architect/r/"+scenarioSource.revision+"/')"));
 await viewer.getByRole("combobox",{name:"Design scenario"}).selectOption("normal");
 await until(()=>observe('document.querySelector("h1").textContent==="24 records"'),"normal live fixture");
 const isolatedScenario=await preview(scenarioId,scenarioSource.revision,"capture",{parameters:{scenario:"empty"},element:{anchor:"fixture-count"}});
 assert.equal(isolatedScenario.element.text,"0 records");assert.equal(isolatedScenario.revision,scenarioSource.revision);
 const selected=await preview(scenarioId,scenarioSource.revision,"inspect",{scenario:"empty",discover:{limit:1},element:{anchor:"fixture-count"}});
 assert.equal(selected.discover.items[0].anchor,"fixture-count");
 assert.equal(selected.conditions.profile.resolved.scenario,"empty");
 assert.equal(selected.conditions.readiness.status,"settled");
 assert.equal(selected.element.source.path,"index.html");
 assert.equal((await reviewer.call("ui_compare",{baselineId:isolatedScenario.id,id:selected.id})).exactChangedPixels,0);
 const doubled=await preview(scenarioId,scenarioSource.revision,"inspect",{steps:[{action:"doubleClick",anchor:"twice"},{action:"waitFor",anchor:"twice",condition:"text",text:"Selected twice"}],element:{anchor:"locked"}});
 assert.deepEqual(doubled.interactions.map(s=>s.outcome),["pass","pass"]);
 assert.equal(doubled.element.disabled,true);
 for(const anchor of ["redirect","sensitive"]){
  const stopped=await preview(scenarioId,scenarioSource.revision,"inspect",{steps:[{action:"fill",anchor,text:"DO-NOT-INSERT"},{action:"press",key:"Enter"}]});
  assert.equal(stopped.interactions.length,1);assert.equal(stopped.interactions[0].outcome,"error");
  assert.ok(!JSON.stringify(stopped).includes("DO-NOT-INSERT"));
 }
 const missing=await preview(scenarioId,scenarioSource.revision,"capture",{steps:[{action:"waitFor",anchor:"no-target",condition:"visible",timeoutMs:100},{action:"press",key:"Tab"}]});
 assert.equal(missing.interactions.length,1);assert.equal(missing.interactions[0].observed.status,"missing");
 assert.equal(missing.conditions.readiness.status,"unstable");
 assert.equal((await reviewer.raw("ui_source_preview",{id:scenarioId,revision:scenarioSource.revision,operation:"capture",scenario:"absent"})).isError,true);
 for(const client of [author,reviewer]){
  const check=await client.call("ui_source_preview",{id:scenarioId,revision:scenarioSource.revision,operation:"inspect",parameters:{scenario:"empty"},steps:[{action:"assertText",anchor:"fixture-count",text:"0 records"}],element:{anchor:"fixture-count"}});
  assert.equal(check.interactions[0].outcome,"pass");assert.equal(check.element.text,"0 records");assert.ok(check.previewState);
  const result=await client.raw("ui_screenshot",{id:check.id});
  assert.ok(result.content.some(x=>x.type==="image"&&x.mimeType==="image/png"&&Buffer.from(x.data,"base64").subarray(1,4).toString()==="PNG"));
 }
 assert.equal(await observe('document.querySelector("h1").textContent'),"24 records");
 await back();console.log("LAB_SCENARIO_PASS live and isolated profiles, unchanged source revision");

 // Regression: the mounted screen and target identity must follow actual input.
 const navId=randomUUID();
 const nav=await edit(navId,null,{name:"QA Capture Navigation",key:"prototype.qa.capture-navigation",manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},operations:[
  {op:"put",path:"index.html",text:'<!doctype html><html lang="en"><meta charset="utf-8"><title>Navigation regression</title><body><main data-architect-screen="overview"><h1>Overview</h1><button data-architect-id="go">Go to tasks</button><button data-architect-id="shared" data-architect-instance="primary">Overview action</button><button data-architect-id="obsolete">Overview only</button></main><main hidden data-architect-screen="tasks"><h1>Tasks</h1><button data-architect-id="shared" data-architect-instance="primary">Tasks action</button><button data-architect-id="task-only">Task only</button><button style="display:block;margin-top:1200px" data-architect-id="far-away">Offscreen task</button></main><script src="./nav.js"></script></body></html>'},
  {op:"put",path:"nav.js",text:'document.querySelector("[data-architect-id=go]").onclick=()=>{document.querySelector("[data-architect-screen=overview]").hidden=true;document.querySelector("[data-architect-id=obsolete]").remove();document.querySelector("[data-architect-screen=tasks]").hidden=false;location.hash="/tasks";};'}
 ]});
 const beforeNav=await preview(navId,nav.revision);
 assert.equal(beforeNav.screen,"overview");assert.equal(beforeNav.screenObservation.source,"marker");
 const navSteps=[{action:"assertText",anchor:"shared",instance:"primary",text:"Overview action"},{action:"click",anchor:"go"},{action:"assertText",anchor:"shared",instance:"primary",text:"Tasks action"}];
 const afterNav=await preview(navId,nav.revision,"inspect",{steps:navSteps,checkpoints:[1,2],element:{anchor:"shared",instance:"primary"},budgetBytes:32768});
 assert.deepEqual(afterNav.interactions.map(s=>s.outcome),["pass","pass","pass"]);
 assert.equal(afterNav.screen,"tasks");assert.match(afterNav.screenObservation.route,/#\/tasks$/);
 assert.equal(afterNav.launchScreen,beforeNav.launchScreen);assert.equal(afterNav.element.text,"Tasks action");
 assert.deepEqual(afterNav.checkpoints.map(c=>c.screen),["overview","tasks"]);
 assert.equal(afterNav.conditions.readiness.status,"settled",afterNav.conditions.readiness.reason);
 for(const cp of afterNav.checkpoints){
  const details=await reviewer.call("ui_inspect",{id:cp.id});assert.equal(details.screen,cp.screen);
 }
 assert.equal((await reviewer.call("ui_compare",{id:afterNav.id,baselineId:beforeNav.id})).status,"incomparable");
 const stale=await preview(navId,nav.revision,"inspect",{steps:[{action:"click",anchor:"go"},{action:"click",anchor:"obsolete"},{action:"click",anchor:"task-only"}],budgetBytes:32768});
 assert.deepEqual(stale.interactions.map(s=>s.outcome),["pass","error"]);
 assert.equal(stale.screen,"tasks");assert.equal(stale.interactions[1].observed.status,"missing");
 assert.ok(stale.interactions[1].observed.alternatives.some(x=>x.anchor==="task-only"));
 assert.ok(!stale.interactions[1].observed.alternatives.some(x=>x.anchor==="far-away"),"Rediscovery must not scroll an offscreen control into the viewport");
 // Purge through one grant and verify every capture of that prototype disappears
 // from both independent grants, including checkpoints, without deleting others.
 const localNav=await author.call("ui_source_preview",{id:navId,revision:nav.revision,operation:"capture",theme:"dark",viewport:"850x580"});
 const control=await preview(scenarioId,scenarioSource.revision);
 await author.call("purge_prototype_source",{id:navId,revision:nav.revision,confirm:true});
 for(const client of [author,reviewer]){
  const list=await client.call("ui_list",{});assert.ok(!list.captures.some(c=>c.prototypeId===navId));
 }
 for(const id of [beforeNav.id,afterNav.id,stale.id,...afterNav.checkpoints.map(c=>c.id)]){
  assert.equal((await reviewer.raw("ui_screenshot",{id})).isError,true);
  assert.equal((await reviewer.raw("ui_inspect",{id})).isError,true);
 }
 assert.equal((await author.raw("ui_screenshot",{id:localNav.id})).isError,true);
 assert.equal((await reviewer.raw("ui_compare",{id:control.id,baselineId:afterNav.id})).isError,true);
 assert.ok((await reviewer.raw("ui_screenshot",{id:control.id})).content.some(x=>x.type==="image"));
 console.log("LAB_CAPTURE_NAVIGATION_PASS observed screens, checkpoint metadata, stable visible targets, stale target recovery and cross-grant purge");



 const shell=await edit(ids.shell,null,{template:"architect-shell",key:"prototype.qa.shell",name:"QA Application Shell"});
 await open("QA Application Shell");await onRevision(shell.revision);
 const sel='[data-architect-id="project-selector"]';
 await until(()=>point(sel),"real shell selector");await click(viewer,"Fullscreen");await page.waitForFunction(()=>!!document.fullscreenElement);
 const presentation=await viewer.elementHandle();
 await verifyPresentation({app,page,id:ids.shell,revision:shell.revision,artifactDir});
 assert.ok(await presentation.evaluate(el=>document.fullscreenElement===el));
 // The isolated app uses descriptors for both profiles. No cloud tunnel or live user data is involved.
 const ruleId=randomUUID();
 await author.call("create_architecture_entity",{id:ruleId,kind:"UI pattern",name:"Choose workspace control",description:"",status:"Implemented",model:{ui:{provenance:"Declared",subtype:"Guideline",key:"guideline.qa.choose-workspace",qualityRule:{version:1,severity:"error",scope:{designKey:"prototype.qa.shell"},assertion:{kind:"exists",target:{role:"button",name:"Choose workspace"}}}}}});
 const baseline=await preview(ids.shell,"1");assert.equal(baseline.revision,"1");assert.equal(baseline.source,"electron-executable-prototype");
 const negative=await reviewer.call("ui_inspect",{id:baseline.id,view:"findings",rule:ruleId});assert.equal(negative.items[0]?.outcome,"fail");
 await screenshot(baseline,"shell-r1");
 const ref=await pick(sel+" svg");assert.equal(ref,"architect:element/"+ids.shell+"/project-selector?r=1");
 assert.equal(await observe("document.querySelector('[data-architect-id=project-selector]').getAttribute('aria-expanded')"),"false");
 const resolved=await reviewer.call("resolve_prototype_element",{reference:ref});assert.equal(resolved.status,"resolved");assert.equal(resolved.path,"ui/ProjectSelector.tsx");assert.equal(resolved.revision,"1");
 const selector=await file(ids.shell,resolved.revision,resolved.path);
 const selectorRange=Buffer.from(selector.text).subarray(resolved.startByte,resolved.endByte).toString();assert.ok(selectorRange.includes("project-selector"));assert.equal(selector.hash,resolved.hash);
 const styles=await file(ids.shell,"1","styles/project-selector.css");
 const jsx=`import {useState} from "react";
import {RecentChoices} from "./RecentChoices.js";
import type {NavAction} from "./Navigation.js";
export function ProjectSelector({actions,triggerLabel,disabled}:{label:string,actions:readonly NavAction[],triggerLabel?:string,disabled?:boolean}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState("");
 const recent=JSON.parse(localStorage.getItem("recent-workspaces")||"[]");
 return <div className="qa-switcher"><button className="wb-button" data-architect-id="project-selector" aria-label="Choose workspace" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(!open)}>{triggerLabel} ▾</button>
 {open&&<div role="menu" data-architect-id="project-menu"><input data-architect-id="project-search" aria-label="Filter workspaces" value={query} onChange={e=>setQuery(e.target.value)}/>
 <RecentChoices recent={recent}/>{actions.filter(a=>a.label.toLowerCase().includes(query.toLowerCase())).map(a=><button key={a.id} role="menuitem" data-architect-id="project-choice" data-architect-instance={a.id} onClick={()=>{a.run();localStorage.setItem("recent-workspaces",JSON.stringify([a.label]));setOpen(false);setQuery("");}}>{a.label}</button>)}</div>}</div>
}`;
 const recent='export function RecentChoices({recent}:{recent:string[]}){return <small data-architect-id="recent-workspaces">{recent.length?"Recent: "+recent.join(", "):"Recent workspaces"}</small>}';
 const css=styles.text+'\n.top .qa-switcher{position:relative}.qa-switcher [role=menu]{position:absolute;z-index:5;display:grid;min-width:220px;background:#1a2934;color:white;padding:8px}.top .qa-switcher button[data-architect-id="project-selector"]{background:rgb(37,89,112);border-radius:11px;color:white}';
 const changed=await edit(ids.shell,resolved.revision,{operations:[{op:"put",path:resolved.path,expectedHash:resolved.hash,text:jsx},{op:"put",path:"ui/RecentChoices.tsx",text:recent},{op:"put",path:"styles/project-selector.css",expectedHash:styles.hash,text:css}]},reviewer);
 await onRevision(changed.revision);
 await until(()=>observe("document.querySelector('[aria-label=\"Choose workspace\"]')&&getComputedStyle(document.querySelector('[aria-label=\"Choose workspace\"]')).borderRadius==='11px'"),"live JSX and CSS change");
 assert.ok(await presentation.evaluate(el=>document.fullscreenElement===el));
 await guestClick(sel);await guestClick('input[aria-label="Filter workspaces"]');await input([["Input.insertText",{text:"Field"}]]);
 await until(()=>observe("document.querySelectorAll('[role=menuitem]').length===1"),"real filter");
 await guestClick('[role=menuitem]');await until(()=>observe('localStorage.getItem("project")==="field-notes"'),"new selector action");
 const after=await preview(ids.shell,changed.revision,"journey",{journey:"keyboard-navigation"});assert.equal(after.revision,changed.revision);
 assert.ok(after.interactions.length);assert.ok(after.interactions.every(v=>v.outcome==="pass"),JSON.stringify(after.interactions));
 const positive=await reviewer.call("ui_inspect",{id:after.id,view:"findings",rule:ruleId});assert.equal(positive.total,0);
 assert.equal((await reviewer.call("ui_compare",{id:after.id,baselineId:baseline.id})).status,"incomparable");
 const aligned=await preview(ids.shell,changed.revision);
 const compare=await reviewer.call("ui_compare",{id:aligned.id,baselineId:baseline.id});assert.ok(compare.changedPixels>0,JSON.stringify(compare));
 const overlay=await reviewer.raw("ui_compare",{id:aligned.id,baselineId:baseline.id,includeDiff:true});
 assert.ok(overlay.content.some(x=>x.type==="image"&&x.mimeType==="image/png"));
 // Replay an actual separate guest at the identical source revision. The
 // open user presentation must not be changed by this isolated inspection.
 const recipe=[{action:"click",anchor:"project-selector"},{action:"assertVisible",anchor:"project-menu"},{action:"fill",anchor:"project-search",text:"Field"},{action:"assertVisible",anchor:"project-choice",instance:"field-notes"},{action:"click",anchor:"project-choice",instance:"field-notes"},{action:"assertText",anchor:"project-selector",text:"Field"}];
 const replay=await preview(ids.shell,changed.revision,"capture",{steps:recipe,element:{anchor:"project-selector"}});
 assert.equal(replay.revision,changed.revision);assert.equal(replay.interactions.length,recipe.length);
 assert.ok(replay.interactions.every(v=>v.outcome==="pass"),JSON.stringify(replay.interactions));
 assert.equal(replay.element.status,"found");assert.equal(replay.element.styles.borderRadius,"11px");
 assert.equal(replay.element.captureId,replay.id);assert.equal(replay.element.source.path,resolved.path);
 assert.equal(replay.element.source.hash,(await file(ids.shell,changed.revision,resolved.path)).hash);
 const expanded=await preview(ids.shell,changed.revision,"inspect",{steps:[{action:"hover",anchor:"project-selector"},...recipe.slice(0,2)],checkpoints:[1],element:{anchor:"project-selector"}});
 assert.equal(expanded.checkpoints.length,1);assert.equal(expanded.interactions.length,3);
 assert.ok(expanded.interactions.every(v=>v.outcome==="pass"));
 assert.ok((await reviewer.raw("ui_screenshot",{id:expanded.checkpoints[0].id})).content.some(x=>x.type==="image"));
 assert.equal(replay.element.label,"Choose workspace");assert.ok(replay.element.rect.width>0);
 const otherState=await preview(ids.shell,changed.revision,"capture",{steps:[{action:"click",anchor:"project-selector"},{action:"assertVisible",anchor:"project-menu"}]});
 assert.notEqual(otherState.previewState,replay.previewState);
 assert.equal((await reviewer.call("ui_compare",{id:otherState.id,baselineId:replay.id})).status,"incomparable");
 const rerun=await preview(ids.shell,changed.revision,"capture",{steps:recipe});
 assert.equal(rerun.previewState,replay.previewState);
 assert.equal((await reviewer.call("ui_compare",{id:rerun.id,baselineId:replay.id})).status,"compared");
 assert.ok(await presentation.evaluate(el=>document.fullscreenElement===el));
 console.log("LAB_RECIPE_PASS real isolated pointer and keyboard input, anchor styles, deterministic state identity and comparable captures");
 await guestClick(sel);await until(()=>point('[data-architect-id="project-menu"]'),"open live project menu");
 await click(viewer,"Information");await click(viewer,"Copy remote live capture");
 await viewer.getByText("Capture ID copied",{exact:true}).waitFor();
 const captureId=await pasted();const liveCapture=(await reviewer.call("ui_list",{})).captures.find(c=>c.id===captureId);
 assert.equal(liveCapture?.captureMode,"live");assert.equal(liveCapture?.revision,changed.revision);
 await screenshot(liveCapture,"shell-live-menu");
 await verifyLiveCaptureCancellation(ids.shell,changed.revision);
 assert.equal((await author.raw("ui_screenshot",{id:captureId})).isError,true,"Capture must be grant-local");
 assert.equal(await observe("!!document.querySelector('[data-architect-id=project-menu]')"),true);
 await click(viewer,"Information");await guestClick(sel);
 await click(viewer,"Visual diagnostics");await viewer.locator(".prototype-diagnostics-overlay").waitFor();await click(viewer,"Visual diagnostics");
 await click(viewer,"Compare revisions");await viewer.getByRole("combobox",{name:"Earlier source revision"}).selectOption("1");
 await click(viewer,"Compare with r"+changed.revision);await viewer.getByRole("group",{name:"Prototype comparison"}).waitFor();
 assert.equal(await viewer.getByRole("group",{name:"Prototype comparison"}).locator("img").count(),2);
 await click(viewer,"Close revision comparison");assert.ok(await presentation.evaluate(el=>document.fullscreenElement===el));
 // Explicit local recorder opt-in; fixture contains no private data.
 await page.evaluate(()=>{window.confirm=()=>true;});
 await click(viewer,"Record interactions");await viewer.getByRole("button",{name:"Stop recording and copy recipe"}).waitFor();
 await guestClick(sel);await guestClick('[data-architect-id="project-search"]');
 await input([["Input.insertText",{text:"Field"}]]);await guestClick('[data-architect-id="project-choice"][data-architect-instance="field-notes"]');
 await click(viewer,"Stop recording and copy recipe");await viewer.getByText(/Recipe copied/).waitFor();
 const recorded=JSON.parse(await pasted());assert.equal(recorded.id,ids.shell);assert.equal(recorded.revision,changed.revision);
 assert.ok(recorded.steps.some(v=>v.action==="fill"&&v.anchor==="project-search"&&v.text==="Field"));
 const recordedReplay=await preview(ids.shell,changed.revision,"capture",{steps:recorded.steps});
 assert.ok(recordedReplay.interactions.every(v=>v.outcome==="pass"),JSON.stringify(recordedReplay.interactions));
 await click(viewer,"Information");console.log("LAB_VIEWER_PASS local opt-in capture, grant isolation, diagnostic overlay, revision comparison and recorded replay");

 await screenshot(after,"shell-r2");console.log("P02_P03_PASS separate MCP resolved pasted reference, real JSX/CSS revision, fullscreen and functional selector");
 const failed=await edit(ids.shell,changed.revision,{operations:[{op:"put",path:"ui/RecentChoices.tsx",text:"export const Broken = <"}]});
 const failure=await preview(ids.shell,failed.revision,"status");assert.equal(failure.state,"failed");assert.ok(failure.message);
 await viewer.getByRole("alert").waitFor();await onRevision(changed.revision);assert.ok(await presentation.evaluate(el=>document.fullscreenElement===el));
 const fixed=await edit(ids.shell,failed.revision,{operations:[{op:"put",path:"ui/RecentChoices.tsx",text:recent}]});
 const final=await edit(ids.shell,fixed.revision,{operations:[{op:"put",path:"styles/project-selector.css",text:css+'\n.qa-switcher{--qa-revision:final}'}]});
 await onRevision(final.revision);await until(()=>observe("getComputedStyle(document.querySelector('.qa-switcher')).getPropertyValue('--qa-revision')==='final'"),"recover latest build");
 assert.ok(await presentation.evaluate(el=>document.fullscreenElement===el));await viewer.getByRole("alert").waitFor({state:"detached"});
 const priorRef=await reviewer.call("resolve_prototype_element",{reference:ref});assert.equal(priorRef.status,"historical");assert.equal(priorRef.path,resolved.path);
 // The ordinary source runtime has no access to the privileged desktop bridge.
 const boundary=await observe("({host:typeof window.architect,node:typeof require,process:typeof process,clipboard:document.permissionsPolicy?.allowsFeature('clipboard-read')??document.featurePolicy?.allowsFeature('clipboard-read')})");
 assert.equal(boundary.host,"undefined");assert.equal(boundary.node,"undefined");assert.equal(boundary.process,"undefined");assert.equal(boundary.clipboard,false);
 const request=await observe('fetch("http://127.0.0.1:9/",{signal:AbortSignal.timeout(1000)}).then(()=>"allowed",()=>"denied")');assert.equal(request,"denied");
 await back();console.log("P04_PASS geometry and toolbar; last valid render, real build error, recovery and host boundary");

 const notes=await edit(ids.notes,null,{template:"field-notes",key:"prototype.qa.notes",name:"QA Field Notes"});
 await open("QA Field Notes");await onRevision(notes.revision);
 await until(()=>point('[data-architect-instance="coast"]'),"survey card");
 assert.ok(await observe('document.fonts.load(\'12px "Field Mono"\').then(faces=>faces.some(face=>face.status==="loaded")&&getComputedStyle(document.querySelector("small")).fontFamily.includes("Field Mono"))'),"embedded Field Mono font");
 const cardRef=await pick('[data-architect-instance="coast"] strong');assert.ok(cardRef.includes("field-card?r=1&i=coast"),cardRef);
 assert.equal((await reviewer.call("resolve_prototype_element",{reference:cardRef})).instance,"coast");
 assert.equal(await observe("location.hash"),"");
 await guestClick('[data-architect-instance="coast"]');await guestClick('[data-architect-id="save-note"]');
 assert.equal(await observe('JSON.parse(localStorage.getItem("saved"))[0]'),"coast");
 assert.equal(await observe("location.hash"),"#coast");await back();
 const deps={react:"19.1.1","react-dom":"19.1.1"};
 const entry='<meta charset="utf-8"><div id="root"></div><script type="module" src="./main.tsx"></script>';
 const widget=`import {useState} from "react";
import "./badge.css";
export function Signal(){
 const [count,setCount]=useState(0);
 function click(){
  setCount(count+1);
  localStorage.setItem("signal-clicked","yes");
  const request=indexedDB.open("signal-state",1);
  request.onupgradeneeded=()=>request.result.createObjectStore("history");
  request.onsuccess=()=>{
   const db=request.result,transaction=db.transaction("history","readwrite");
   transaction.objectStore("history").put(new Uint8Array(4096),"clicked");
   transaction.oncomplete=()=>{db.close();document.documentElement.dataset.stored="true";};
  };
 }
 return <button data-architect-id="signal" onClick={click}>Signal {count}</button>;
}`;
 const demo='import {createRoot} from "react-dom/client";import {Signal} from "./Signal";createRoot(document.querySelector("#root")!).render(<Signal/>);';
 await edit(ids.component,null,{name:"QA Signal",key:"component.qa.signal",manifest:{kind:"web-module",entry:"index.html",dependencies:deps,component:{properties:[],events:["change"],variants:["default"]}},operations:[
  {op:"put",path:"index.html",text:entry},{op:"put",path:"main.tsx",text:demo},{op:"put",path:"Signal.tsx",text:widget},{op:"put",path:"badge.css",text:"button{padding:10px;color:rgb(24,56,89)}"}
 ]});
 for(const [id,name] of [[ids.one,"QA First consumer"],[ids.two,"QA Second consumer"]]){
  await edit(id,null,{name,key:"prototype.qa."+id,manifest:{kind:"web-module",entry:"index.html",dependencies:deps,...(id===ids.two?{viewport:"fixed",width:640,height:360}:{})},operations:[
   {op:"put",path:"index.html",text:entry},{op:"put",path:"main.tsx",text:demo.replace('"./Signal"','"./vendor/signal/Signal"')},{op:"import",fromId:ids.component,fromRevision:"1",into:"vendor/signal"}
  ]});
  const tree=await reviewer.call("read_prototype_source",{id,revision:"1"});assert.equal(tree.manifest.libraryPins[0].revision,"1");
 }
 await edit(ids.component,"1",{operations:[{op:"put",path:"Signal.tsx",text:widget.replace('>Signal {count}', '>Updated signal {count}')}]});
 for(const name of ["QA First consumer","QA Second consumer"]){
  await open(name);await onRevision("1");await guestClick('[data-architect-id="signal"]');
  assert.equal(await observe("document.querySelector('button').innerText"),"Signal 1");
  await until(()=>observe('document.documentElement.dataset.stored==="true"'),"consumer IndexedDB transaction committed");await back();
 }
 await open("QA Field Notes");await onRevision("1");
 await guestClick('[data-architect-instance="coast"]');await until(()=>observe("document.querySelector('[data-architect-id=save-note]')?.innerText==='Remove bookmark'"),"record saved across reopen");await back();
 await click(page,"Settings");const shortcut=page.getByRole("combobox",{name:"Select design element shortcut"});await shortcut.selectOption("F2");
 assert.equal(await shortcut.locator("option[value=Escape],option[value=F11]").count(),0);
 await close();await launch();await click(page,"Settings");assert.equal(await page.getByRole("combobox",{name:"Select design element shortcut"}).inputValue(),"F2");
 await click(page,"Lab");await connect();await open("QA Field Notes");await onRevision("1");
 await guestClick('[data-architect-instance="ridge"]');await guestKey("F2");const shield=viewer.getByRole("group",{name:"Select a design element"});await shield.waitFor();
 await page.keyboard.press("Escape");await shield.waitFor({state:"detached"});
 const noteRef=await pick('[data-architect-id="save-note"]',"F2");assert.ok(noteRef.includes("/save-note?r=1"));assert.equal(await observe('JSON.parse(localStorage.getItem("saved")).includes("ridge")'),false);
 console.log("P05_PASS published source imported by two consumers, independent pinned revisions, local component, real routing and bookmark state; configured F2 survived restart");

 // A real renderer crash affects its guest only. A later source revision reloads it.
 const oldId=await guestId();
 await app.evaluate(({webContents},id)=>webContents.fromId(id).forcefullyCrashRenderer(),oldId);
 await viewer.getByRole("alert").waitFor();
 const crashRecovery=await edit(ids.notes,"1",{operations:[{op:"put",path:"recovered.json",text:"true"}]});
 await onRevision(crashRecovery.revision);await until(()=>observe("!!document.querySelector('main')"),"new revision after guest crash");
 // The request and cancel use the same grant-local Lab so revoked work cannot publish evidence.
 stopper=openPrototypeMcp(join(installation,"resources/core/architect-mcp.exe"),join(config.paths.mcp,"mcp-remote.json"));await stopper.start();await stopper.call("project_overview",{});
 const activeCapture=reviewer.raw("ui_source_preview",{id:ids.shell,revision:final.revision,operation:"capture",theme:"dark",viewport:"1320x850"});
 await until(async()=>{
  const active=(await stopper.call("ui_list",{})).sourcePreview;
  return active?.id===ids.shell&&active.revision===final.revision&&active.operation==="capture";
 },"active capture in grant-local Lab",5000);
 await stopper.call("ui_cancel",{});assert.equal((await activeCapture).isError,true);
 assert.equal((await preview(ids.notes,crashRecovery.revision,"status")).state,"built");
 await page.evaluate(()=>window.architect.mcpDisable("remote"));await viewer.waitFor({state:"detached"});
 assert.equal((await reviewer.raw("read_prototype_source",{id:ids.notes})).isError,true);
 await open("QA First consumer");await onRevision("1");
 const purgedOrigin=await observe("location.origin");assert.ok((await storedDatabaseFiles(purgedOrigin)).length,"persistent IndexedDB files before purge");
 await edit(ids.one,"1",{operations:[{op:"put",path:"purge-fixture.txt",text:"purge fixture"}]});
 await onRevision("2");await click(viewer,"Information");
 const del=viewer.getByRole("button",{name:"Delete prototype",exact:true});
 await desktop.confirmDesktopAction(page,()=>del.click(),true,/delete|permanent/i);
 await viewer.waitFor({state:"detached"});assert.equal((await author.raw("read_prototype_source",{id:ids.one,revision:"1"})).isError,true);
 await open("QA Second consumer");await onRevision("1");assert.ok(await point("[data-architect-id=signal]"));
 assert.equal(await observe('localStorage.getItem("signal-clicked")'),"yes");
 assert.ok((await storedDatabaseFiles(await observe("location.origin"))).length);
 await click(viewer,"Fullscreen");await page.waitForFunction(()=>!!document.fullscreenElement);
 assert.deepEqual(await observe("[innerWidth,innerHeight]"),[640,360]);
 await until(()=>viewer.locator(".prototype-stage").evaluate(el=>{
  const surface=el.parentElement.getBoundingClientRect(),box=el.getBoundingClientRect();
  const scale=Math.min(surface.width/640,surface.height/360);
  return Math.abs(box.width-640*scale)<1&&Math.abs(box.height-360*scale)<1
   &&Math.abs(box.left+(box.width/2)-surface.left-(surface.width/2))<1
   &&Math.abs(box.top+(box.height/2)-surface.top-(surface.height/2))<1;
 }),"centered, fitted 640×360 artboard");
 await page.evaluate(()=>document.exitFullscreen());
 await until(async()=>(await storedDatabaseFiles(purgedOrigin)).length===0,"per-origin IndexedDB cleanup");
 await click(page,"Select project");await page.getByRole("menuitem",{name:"New project",exact:true}).click();
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Other project");await click(page,"Create project");
 await viewer.waitFor({state:"detached"});assert.equal((await author.raw("resolve_prototype_element",{reference:ref})).isError,true);
 console.log("P06_PASS exact-revision DOM quality findings, screenshot comparison, guest crash recovery, capture cancellation, project switch, scope revocation and purge");
 console.log(systemPaste?"PICKER_SYSTEM_CTRL_V_PASS":"PICKER_ISOLATED_CLIPBOARD_PASS");
}catch(error){
 console.error("LAB_EXECUTABLE_FAILED",error);
 throw error;
}finally{
 try{await close();}
 finally{
  console.log("LAB_TEARDOWN_BEGIN temporary workspace");
  await within("Temporary workspace removal",()=>rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:200}),8000);
  console.log("LAB_TEARDOWN_DONE temporary workspace");
 }
 console.log("LAB_TEARDOWN_PASS all test-owned resources closed");
}
