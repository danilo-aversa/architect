"use strict";
const assert=require("node:assert/strict"),{spawn}=require("node:child_process"),{randomUUID,randomBytes}=require("node:crypto"),{mkdtempSync,readFileSync,writeFileSync,rmSync}=require("node:fs"),{tmpdir}=require("node:os"),{join}=require("node:path");
const electron=require("electron"),{ExternalPreviewClient,validateComposition}=require("../apps/desktop/external-preview.cjs");
const projectId="00000000-0000-4000-8000-000000000001",token=randomBytes(32).toString("hex"),runner=join(__dirname,"../examples/external-ucs/runner.cjs"),env={...process.env,UCS_PROJECT_ID:projectId,UCS_RUNNER_TOKEN:token,UCS_RUNNER_PORT:"0"};
function launch(temp,extra={}){
 const profile=mkdtempSync(join(temp,"profile-"));
 return spawn(electron,["--user-data-dir="+profile,runner],{
  env:{...require("./desktop-test.cjs").desktopTestEnvironment(),...env,...extra},stdio:["ignore","pipe","pipe"],windowsHide:true
 });
}
async function stopRunner(child){if(child&&child.exitCode===null&&child.signalCode===null){const exited=require("node:events").once(child,"exit");child.kill();await exited;}}
function ready(child){return new Promise((resolve,reject)=>{let output="",error="";const timer=setTimeout(()=>reject(Error("External runner timeout "+error)),45000);child.stderr.on("data",b=>error+=b);child.stdout.on("data",b=>{output+=b;const match=output.match(/UCS_EXTERNAL_READY (\d+)/);if(match){clearTimeout(timer);resolve(Number(match[1]));}});child.on("exit",code=>{clearTimeout(timer);reject(Error("External runner exited "+code+" "+error));});});}
function completed(child){return new Promise((resolve,reject)=>{let error="";child.stderr.on("data",b=>error+=b);child.on("exit",code=>code===0?resolve():reject(Error("Production fixture failed "+code+" "+error)));});}

async function studioJourney(port,manifest,temp,sourceFile){
 const {chromium}=require("playwright"),{createServer}=require("node:http"),{resolve,sep,extname}=require("node:path"),{installFixture}=require("../apps/desktop/ux-lab-preload.cjs");
 const {validateManifest}=require("../apps/desktop/external-preview.cjs"),uiClient=new ExternalPreviewClient();
 const root=resolve("build/renderer"),mime={".html":"text/html",".js":"application/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".woff2":"font/woff2"};
 const server=createServer((req,res)=>{try{const pathname=new URL(req.url,"http://localhost").pathname,path=resolve(root,"."+ (pathname==="/"?"/index.html":pathname));if(!path.startsWith(root+sep))throw Error("path");const bytes=readFileSync(path);res.writeHead(200,{"Content-Type":mime[extname(path)]||"application/octet-stream","Cache-Control":"no-store"});res.end(bytes);}catch{if(!res.headersSent)res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
 try{
  browser=await chromium.launch(require("./desktop-test.cjs").headlessBrowserOptions());
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});page.setDefaultTimeout(15000);
  const errors=[];page.on("pageerror",e=>errors.push(String(e)));
  const methods={importSource:(p,m)=>({composition:validateComposition(validateManifest(m,p),JSON.parse(readFileSync(join(temp,"exported-source.json"),"utf8")))}),screens:p=>uiClient.screens(p),acquire:(p,key)=>uiClient.acquire(p,key),apply:(p,input)=>uiClient.apply(p,input),exportSource:(p,m,c)=>{writeFileSync(join(temp,"exported-source.json"),JSON.stringify(validateComposition(validateManifest(m,p),c)));return {saved:true};},manifest:(p,m)=>validateManifest(m,p),status:p=>uiClient.status(p),connect:(p,o)=>uiClient.connect({projectId:p,...o}),disconnect:p=>{assert.equal(p,projectId);uiClient.disconnect();return true;},validate:(p,m,c)=>validateComposition(validateManifest(m,p),c),render:(p,c,s)=>uiClient.render(p,c,s),interact:(p,id,i)=>uiClient.interact(p,id,i)};
  for(const [name,fn] of Object.entries(methods))await page.exposeFunction("__external_"+name,fn);
  await page.addInitScript("("+installFixture.toString()+")({theme:'light'});Object.assign(window.architect,{"+Object.keys(methods).map(name=>"externalPreview"+name[0].toUpperCase()+name.slice(1)+":(...a)=>window.__external_"+name+"(...a)").join(",")+"});");
  await page.goto("http://127.0.0.1:"+server.address().port+"/");
  const click=(p,name)=>p.getByRole("button",{name,exact:true}).click();
  const field=(p,name)=>p.getByRole("textbox",{name,exact:true});
  console.log("UCS_EXTERNAL_STUDIO_BOOT");await page.getByText("Online",{exact:true}).waitFor();await require("./desktop-test.cjs").openDesignLibrary(page);await click(page,"New entity");
  await field(page,"Architecture name").fill("External authoring fixture");
  await page.getByRole("combobox",{name:"UI/UX subtype",exact:true}).selectOption("Prototype");await field(page,"Canonical key").fill("prototype.external.authoring");
  await click(page,"Concept");await click(page,"Use project library");
  const studio=page.getByRole("dialog",{name:"Prototype Studio",exact:true}),rail=studio.locator(".studio-rail"),inspector=studio.locator(".studio-inspector");await studio.waitFor();
  await studio.getByRole("spinbutton",{name:"External runner port"}).fill(String(port));
  await studio.locator('[aria-label="External runner token"]').fill(token);await click(studio,"Connect project renderer");
  console.log("UCS_EXTERNAL_STUDIO_CONNECTED");await click(studio,"Register project library");await studio.getByText("Project library registered",{exact:true}).waitFor();await click(rail,"Project panel");await field(inspector,"title").fill("Authored from zero");
  await click(rail,"Project counter");await field(inspector,"label").fill("Count");
  await inspector.getByRole("spinbutton",{name:"initial",exact:true}).fill("2");
  await click(inspector,"Project panel");await click(rail,"Project text");await field(inspector,"text").fill("Original copy");await click(inspector,"Project panel");await field(rail,"Reusable component name").fill("Counter panel");await click(rail,"Save selection as reusable component");await rail.getByText("Reusable component saved",{exact:true}).waitFor();
  const image=studio.getByRole("img",{name:"Actual project renderer output"});await image.waitFor();
  const sourceBox=field(studio,"External composition JSON");
  await click(studio,"Export composition JSON");await studio.getByText("Canonical source ready",{exact:true}).waitFor();
  const exported=JSON.parse(await sourceBox.inputValue());assert.equal(exported.nodes.length,3);assert.equal(exported.libraryRevision,manifest.revision);
  const sourceCopy=JSON.stringify(exported),output=join(temp,"authored-production.png");
  const expected=await uiClient.render(projectId,exported,{width:800,height:500,theme:"light"});
  await page.waitForFunction(src=>[...document.querySelectorAll('dialog[open] img')].some(i=>i.src===src),"data:image/png;base64,"+expected.pngBase64);
  await completed(launch(temp,{UCS_PRODUCTION_COMPOSITION:sourceCopy,UCS_PRODUCTION_SCENARIO:JSON.stringify({width:800,height:500,theme:"light"}),UCS_PRODUCTION_OUTPUT:output}));
  assert.deepEqual(Buffer.from(expected.pngBase64,"base64"),readFileSync(output));
  console.log("UCS_EXTERNAL_STUDIO_GREENFIELD");await click(studio,"Preview full screen");const full=page.getByRole("dialog",{name:"Full screen project preview",exact:true});await full.waitFor();const fullImage=full.getByRole("img",{name:"Actual project renderer output"});await fullImage.waitFor();
  const before=await fullImage.getAttribute("src");await click(full,"Interact with Project counter");
  await page.waitForFunction(before=>{const d=[...document.querySelectorAll("dialog[open]")].find(d=>d.getAttribute("aria-label")==="Full screen project preview");return !!d?.querySelector("img")&&d.querySelector("img").src!==before;},before);
  await page.keyboard.press("Escape");await full.waitFor({state:"detached"});
  console.log("UCS_EXTERNAL_STUDIO_INTERACTION");await sourceBox.fill(sourceCopy);await click(studio,"Import composition JSON");await studio.getByText("Canonical source imported",{exact:true}).waitFor();
  await click(inspector,"↳ Project text");await field(inspector,"text").fill("Local edit");
  const incoming=structuredClone(exported);incoming.nodes.find(n=>n.componentKey==="sample.project.counter").props.label="Incoming label";
  await sourceBox.fill(JSON.stringify(incoming));await click(studio,"Merge incoming source");await studio.getByText("Source reconciled",{exact:true}).waitFor();
  await click(studio,"Export composition JSON");await studio.getByText("Canonical source ready",{exact:true}).waitFor();
  const merged=JSON.parse(await sourceBox.inputValue());
  assert.equal(merged.nodes.find(n=>n.componentKey==="sample.project.text").props.text,"Local edit");
  assert.equal(merged.nodes.find(n=>n.componentKey==="sample.project.counter").props.label,"Incoming label");
  await click(studio,"Undo");await click(studio,"Redo");
  console.log("UCS_EXTERNAL_STUDIO_MERGE");await click(studio,"Close Prototype Studio");await click(page,"Save entity");await page.getByText("Architecture saved",{exact:true}).waitFor();
  const stored=await page.evaluate(async p=>{const list=await window.architect.call("architecture.list",{projectId:p,domain:"ui",query:"External authoring fixture"});return list.items.find(i=>i.name==="External authoring fixture");},projectId);
  assert.equal(stored.model.ui.externalComposition.screens.length,2);
  assert.equal(stored.model.ui.externalComposition.screens[1].composition.nodes.find(n=>n.componentKey==="sample.project.text").props.text,"Local edit");
  await click(page,"Open Prototype Studio");await studio.waitFor();await click(rail,"Imported screen");await click(inspector,"↳ Project text");assert.equal(await field(inspector,"text").inputValue(),"Local edit");
  await click(studio,"Close Prototype Studio");await click(page,"New entity");
  await field(page,"Architecture name").fill("Second independent external study");await page.getByRole("combobox",{name:"UI/UX subtype",exact:true}).selectOption("Prototype");await field(page,"Canonical key").fill("prototype.external.second");await click(page,"Concept");
  uiClient.disconnect();await click(page,"Use project library");await studio.waitFor();await click(studio,"Use saved project library");await click(rail,"Counter panel");await click(inspector,"↳ Project counter");await field(inspector,"label").fill("Second study");
  await click(studio,"Export composition JSON");await studio.getByText("Canonical source ready",{exact:true}).waitFor();const second=JSON.parse(await field(studio,"External composition JSON").inputValue());assert.equal(second.libraryRevision,exported.libraryRevision);assert.equal(second.nodes.length,3);assert.equal(second.nodes[0].componentKey,"sample.project.panel");assert.equal(second.nodes.find(n=>n.componentKey==="sample.project.counter").props.label,"Second study");assert.ok(second.nodes.every(n=>!exported.nodes.some(old=>old.id===n.id)));
  await click(studio,"Close Prototype Studio");await click(page,"Save entity");await page.getByText("Architecture saved",{exact:true}).waitFor();console.log("UCS_PROJECT_LIBRARY_REUSE PASS");console.log("UCS_REUSABLE_COMPONENT PASS");
  await click(page,"New entity");await field(page,"Architecture name").fill("Production refactoring study");await page.getByRole("combobox",{name:"UI/UX subtype",exact:true}).selectOption("Prototype");await field(page,"Canonical key").fill("prototype.external.refactor");await click(page,"Concept");await click(page,"Use project library");await studio.waitFor();await click(studio,"Use saved project library");
  await studio.getByRole("spinbutton",{name:"External runner port"}).fill(String(port));await studio.locator('[aria-label="External runner token"]').fill(token);await click(studio,"Connect project renderer");
  const existing=await uiClient.acquire(projectId,"dashboard"),beforeProduction=join(temp,"existing-dashboard.png");
  await completed(launch(temp,{UCS_PROJECT_SCREENS:sourceFile,UCS_PRODUCTION_SCREEN:"dashboard",UCS_PRODUCTION_OUTPUT:beforeProduction}));
  await studio.getByRole("combobox",{name:"Existing project screen",exact:true}).selectOption("dashboard");await click(studio,"Acquire project screen");await studio.getByText("Project screen acquired",{exact:true}).waitFor();
  await page.waitForFunction(src=>[...document.querySelectorAll("dialog[open] img")].some(i=>i.src===src),"data:image/png;base64,"+readFileSync(beforeProduction).toString("base64"));
  await click(inspector,"↳ Project text");await field(inspector,"text").fill("Refactored production content");
  const changed=structuredClone(existing.composition);changed.nodes.find(n=>n.componentKey==="sample.project.counter").props.label="Live source change";
  const updated=await uiClient.apply(projectId,{key:"dashboard",label:existing.label,expectedRevision:existing.revision,composition:changed,scenario:existing.scenario});
  await click(studio,"Apply linked screen");await studio.getByText(/HTTP 400/).waitFor();assert.equal((await uiClient.acquire(projectId,"dashboard")).revision,updated.revision);
  await click(studio,"Refresh linked source");await studio.getByText("Source refreshed",{exact:true}).waitFor();
  await click(studio,"Apply linked screen");await studio.getByText("Project source applied",{exact:true}).waitFor();const result=await uiClient.acquire(projectId,"dashboard");assert.equal(result.composition.nodes.find(n=>n.componentKey==="sample.project.text").props.text,"Refactored production content");assert.equal(result.composition.nodes.find(n=>n.componentKey==="sample.project.counter").props.label,"Live source change");
  const appliedPng=join(temp,"applied-dashboard.png");await completed(launch(temp,{UCS_PROJECT_SCREENS:sourceFile,UCS_PRODUCTION_SCREEN:"dashboard",UCS_PRODUCTION_OUTPUT:appliedPng}));
  await page.waitForFunction(src=>[...document.querySelectorAll("dialog[open] img")].some(i=>i.src===src),"data:image/png;base64,"+readFileSync(appliedPng).toString("base64"));
  await click(studio,"Export composition file");await studio.getByText("Composition file exported",{exact:true}).waitFor();assert.deepEqual(JSON.parse(readFileSync(join(temp,"exported-source.json"),"utf8")),result.composition);
  await click(studio,"Acquire composition file");await studio.getByText("Composition file acquired",{exact:true}).waitFor();await click(inspector,"↳ Project text");assert.equal(await field(inspector,"text").inputValue(),"Refactored production content");
  await click(studio,"Acquire project screen");await studio.getByText("Project screen acquired",{exact:true}).waitFor();await click(inspector,"↳ Project text");assert.equal(await field(inspector,"text").inputValue(),"Refactored production content");
  await studio.getByRole("button",{name:"Add screen",exact:true}).click();await click(rail,"Project text");await field(inspector,"text").fill("New production page");await field(studio,"New project screen key").fill("new-page");await click(studio,"Create project screen");await studio.getByText("Project source applied",{exact:true}).waitFor();
  const created=await uiClient.acquire(projectId,"new-page");assert.equal(created.composition.nodes[0].props.text,"New production page");const createdPng=join(temp,"created-page.png");await completed(launch(temp,{UCS_PROJECT_SCREENS:sourceFile,UCS_PRODUCTION_SCREEN:"new-page",UCS_PRODUCTION_OUTPUT:createdPng}));await page.waitForFunction(src=>[...document.querySelectorAll("dialog[open] img")].some(i=>i.src===src),"data:image/png;base64,"+readFileSync(createdPng).toString("base64"));
  await click(studio,"Close Prototype Studio");await click(page,"Save entity");await page.getByText("Architecture saved",{exact:true}).waitFor();assert.deepEqual(errors,[]);
  console.log("UCS_PROJECT_SOURCE_ROUNDTRIP PASS",JSON.stringify({acquiredProduction:true,sourceConflictRejected:true,mergedIndependentChanges:true,appliedProduction:true,exactPng:true,fileExport:true,reacquired:true,createdProductionScreen:true}));
  console.log("UCS_EXTERNAL_STUDIO PASS",JSON.stringify({greenfield:true,exactProductionPng:true,interaction:true,import:true,threeWayMerge:true,undoRedo:true,saveReopen:true,scope:"real external Electron renderer; browser fixture for Architecture storage"}));
 }finally{uiClient.disconnect();if(browser)await browser.close();await new Promise(r=>server.close(r));}
}

(async()=>{const temp=mkdtempSync(join(tmpdir(),"architect-external-")),sourceFile=join(temp,"project-screens.json"),child=launch(temp,{UCS_PROJECT_SCREENS:sourceFile}),lostProjects=[],client=new ExternalPreviewClient(project=>lostProjects.push(project));let replacement;
 try{
  const port=await ready(child);
  child.stderr.on("data",b=>process.stderr.write(b));
  console.log("UCS_EXTERNAL_CONNECTED",port);
  await assert.rejects(client.connect({projectId:randomUUID(),port,token}));
  await assert.rejects(client.connect({projectId,port,token:randomBytes(32).toString("hex")}));
  const manifest=await client.connect({projectId,port,token});
  console.log("UCS_EXTERNAL_MANIFEST_OK");
  assert.equal(manifest.libraryId,"sample.project");assert.equal(manifest.components.length,3);
  const rootId=randomUUID(),counterId=randomUUID(),textId=randomUUID(),node=(id,key,props,slots={})=>({id,componentKey:manifest.libraryId+"."+key,componentRevision:manifest.revision,props,slots});
  const composition={format:"architect-project-composition-v1",projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId,nodes:[node(rootId,"panel",{title:"External project native library"},{body:[counterId,textId]}),node(counterId,"counter",{label:"Count",initial:2}),node(textId,"text",{text:"Rendered by the actual project library."})]};
  const scenario={width:800,height:500,theme:"light"};
  assert.throws(()=>validateComposition(manifest,{...composition,libraryRevision:"0".repeat(64)}));
  assert.throws(()=>validateComposition(manifest,{...composition,nodes:composition.nodes.map(n=>n.id===rootId?{...n,slots:{body:[counterId,counterId]}}:n)}));
  console.log("UCS_EXTERNAL_RENDER_START");const preview=await client.render(projectId,composition,scenario);assert.equal(preview.geometry.length,3);
  console.log("UCS_EXTERNAL_RENDER_OK");const output=join(temp,"production.png");
  await completed(launch(temp,{UCS_PRODUCTION_COMPOSITION:JSON.stringify(composition),UCS_PRODUCTION_SCENARIO:JSON.stringify(scenario),UCS_PRODUCTION_OUTPUT:output}));
  // Both independent processes use the actual project library and same data.
  assert.deepEqual(Buffer.from(preview.pngBase64,"base64"),readFileSync(output));
  const clicked=await client.interact(projectId,preview.sessionId,{nodeId:counterId,event:"activate"});
  assert.notEqual(clicked.pngBase64,preview.pngBase64);
  await assert.rejects(client.interact(projectId,preview.sessionId,{nodeId:textId,event:"activate"}));
  client.disconnect();await assert.rejects(client.render(projectId,composition,scenario));
  console.log("UCS_EXTERNAL_NATIVE PASS",JSON.stringify({components:manifest.components.length,geometry:preview.geometry.length,exactPng:true,interactionChangedPixels:true,scopeNegativeControls:true}));
  await studioJourney(port,manifest,temp,sourceFile);
  await client.connect({projectId,port,token});
  await assert.rejects(client.acquire(projectId,"qa-missing-screen"),/HTTP/);
  assert.deepEqual(client.status(projectId),manifest);assert.deepEqual(lostProjects,[]);
  await stopRunner(child);
  const failures=await Promise.allSettled([client.screens(projectId),client.screens(projectId)]);
  assert.ok(failures.every(result=>result.status==="rejected"&&/project runner unavailable/i.test(result.reason.message)));
  assert.equal(client.status(projectId),null);assert.deepEqual(lostProjects,[projectId]);
  replacement=launch(temp,{UCS_PROJECT_SCREENS:sourceFile});
  const recovered=await client.connect({projectId,port:await ready(replacement),token});
  assert.deepEqual(recovered,manifest);assert.ok((await client.screens(projectId)).length>0);
  console.log("UCS_EXTERNAL_LIFECYCLE PASS stopped runner detected and matching renderer reconnected");
 }finally{client.disconnect();await stopRunner(replacement);await stopRunner(child);rmSync(temp,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
})().catch(error=>{console.error(error);process.exitCode=1;});
