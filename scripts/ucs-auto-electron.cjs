"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto"),{spawnSync,execFileSync}=require("node:child_process"),{tmpdir}=require("node:os");
if(!process.versions.electron){const result=spawnSync(require("electron"),[__filename],{stdio:"inherit",windowsHide:true,timeout:660000});if(result.error)throw result.error;process.exitCode=result.status??1;}else{
 const {app}=require("electron"),{AutomaticPreviewClient}=require("../apps/desktop/ucs-auto-preview.cjs"),{hash,TEXT}=require("../apps/desktop/ucs-auto-analysis.cjs");
 const sourceRoot=path.resolve(process.env.UCS_SESSION_COMPANION_ROOT||"");assert.ok(process.env.UCS_SESSION_COMPANION_ROOT,"Real Session Companion checkout required");
 let projectId=randomUUID();const cache=fs.mkdtempSync(path.join(tmpdir(),"architect-auto-")),files=execFileSync("git",["ls-files","-z"],{cwd:sourceRoot,encoding:"utf8"}).split("\0").filter(Boolean).filter(rel=>fs.statSync(path.join(sourceRoot,rel)).isFile()).map(rel=>({path:rel,hash:hash(fs.readFileSync(path.join(sourceRoot,rel))),size:fs.statSync(path.join(sourceRoot,rel)).size}));
 let core={async call(method,args){assert.equal(args.projectId||projectId,projectId);if(method==="project.list")return {items:[{id:projectId,root:sourceRoot}],nextOffset:null};if(method==="repository.status")return {hasSnapshot:true,partial:false,generation:"test-index"};if(method==="repository.list")return {items:files.slice(args.offset,args.offset+args.limit),nextOffset:args.offset+args.limit<files.length?args.offset+args.limit:null,generation:"test-index",partial:false};throw Error("Unexpected core call "+method);}};


 async function interfaceJourney(client,manifest){
  const {chromium}=require("playwright"),{createServer}=require("node:http"),{installFixture}=require("../apps/desktop/ux-lab-preload.cjs"),{validateManifest,validateComposition}=require("../apps/desktop/external-preview.cjs");
  const root=path.resolve("build/renderer"),mime={".html":"text/html",".js":"application/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".woff2":"font/woff2"};
  const server=createServer((req,res)=>{try{const pathname=new URL(req.url,"http://localhost").pathname,file=path.resolve(root,"."+(pathname==="/"?"/index.html":pathname));if(!file.startsWith(root+path.sep))throw Error("Path");const data=fs.readFileSync(file);res.writeHead(200,{"Content-Type":mime[path.extname(file)]||"application/octet-stream","Cache-Control":"no-store"});res.end(data);}catch{if(!res.headersSent)res.writeHead(404);res.end();}});
  await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
  try{
   browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined,headless:true});
   const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});page.setDefaultTimeout(45000);
   const errors=[];page.on("pageerror",e=>errors.push(String(e)));
   const methods={discover:p=>client.discover(p),status:p=>client.status(p),disconnect:p=>{assert.equal(p,projectId);client.disconnect();return true;},manifest:(p,m)=>validateManifest(m,p),validate:(p,m,c)=>validateComposition(validateManifest(m,p),c),screens:p=>client.screens(p),acquire:(p,k)=>client.acquire(p,k),render:(p,c,s)=>client.render(p,c,s),interact:(p,id,i)=>client.interact(p,id,i),plan:(p,i)=>client.plan(p,i)};
   for(const [name,fn] of Object.entries(methods))await page.exposeFunction("__automatic_"+name,fn);
   const useRealCore=!!process.env.UCS_CORE_EXE;if(useRealCore)await page.exposeFunction("__realArchitecture",(method,args)=>core.call(method,args));
   const install="("+installFixture.toString().replaceAll("00000000-0000-4000-8000-000000000001",projectId)+")({theme:'light'});Object.assign(window.architect,{"+Object.keys(methods).map(name=>"externalPreview"+name[0].toUpperCase()+name.slice(1)+":(...a)=>window.__automatic_"+name+"(...a)").join(",")+"});";
   await page.addInitScript(install+(useRealCore?"const fixtureCall=window.architect.call;window.architect.call=(m,a)=>m.startsWith('architecture.')?window.__realArchitecture(m,a):fixtureCall(m,a);":""));
   await page.goto("http://127.0.0.1:"+server.address().port+"/");
   const click=(p,name)=>p.getByRole("button",{name,exact:true}).click(),field=(p,name)=>p.getByRole("textbox",{name,exact:true});
   await page.getByText("Online",{exact:true}).waitFor();await click(page,"UI/UX");client.disconnect();await click(page,"Discover UI");
   const studio=page.getByRole("dialog",{name:"Prototype Studio",exact:true}),rail=studio.locator(".studio-rail"),inspector=studio.locator(".studio-inspector");await studio.waitFor();
   await click(studio,"Register project library");await studio.getByText("Project library registered",{exact:true}).waitFor();
   const routes=await client.screens(projectId),workspace=routes.find(r=>r.label==="Workspace");assert.ok(workspace);
   await studio.getByRole("combobox",{name:"Existing project screen",exact:true}).selectOption(workspace.key);await click(studio,"Acquire project screen");await studio.getByText("Project screen acquired",{exact:true}).waitFor();
   const acquired=await client.acquire(projectId,workspace.key),expected=await client.render(projectId,acquired.composition,acquired.scenario);
   await page.waitForFunction(src=>[...document.querySelectorAll("dialog[open] img")].some(i=>i.src===src),"data:image/png;base64,"+expected.pngBase64);
   await click(studio,"View source changes");await field(studio,"Source changes").waitFor();
   await click(studio,"Close Prototype Studio");await click(page,"Save entity");await page.getByText("Architecture saved",{exact:true}).waitFor();
   await click(page,"New entity");await field(page,"Architecture name").fill("Independent discovered library study");await page.getByRole("combobox",{name:"UI/UX subtype",exact:true}).selectOption("Prototype");await field(page,"Canonical key").fill("prototype.auto.second");await click(page,"Concept");client.disconnect();await click(page,"Use project library");await studio.waitFor();await click(studio,"Use saved project library");await click(rail,"Button");await field(inspector,"content").fill("Reusable real component");
   await click(studio,"Export composition JSON");await studio.getByText("Canonical source ready",{exact:true}).waitFor();const result=JSON.parse(await field(studio,"External composition JSON").inputValue());assert.equal(result.libraryRevision,manifest.revision);assert.equal(result.nodes[0].props.content,"Reusable real component");
   await click(studio,"Close Prototype Studio");await click(page,"Save entity");await page.getByText("Architecture saved",{exact:true}).waitFor();
   if(useRealCore){const list=await core.call("architecture.list",{projectId,domain:"ui",query:"library.external",limit:30,offset:0}),lib=list.items.find(i=>i.uiKey==="library.external");assert.ok(lib);const record=await core.call("architecture.get",{projectId,id:lib.id});assert.deepEqual(record.model.ui.externalLibrary,manifest);const second=await core.call("architecture.list",{projectId,domain:"ui",query:"prototype.auto.second",limit:30,offset:0}),saved=await core.call("architecture.get",{projectId,id:second.items.find(i=>i.uiKey==="prototype.auto.second").id});assert.equal(saved.model.ui.externalComposition.screens[0].composition.nodes[0].props.content,"Reusable real component");}
   assert.deepEqual(errors,[]);console.log("AUA_DISCOVER_UI PASS",JSON.stringify({catalogueCommand:true,realProjectPreview:true,sourceDiff:true,registeredLibrary:true,independentSavedStudy:true,realCore:useRealCore}));
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
 }

 async function staticHtmlJourney(){
  const root=fs.mkdtempSync(path.join(tmpdir(),"ordinary-html-")),projectId=randomUUID();
  const original='<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Existing ordinary page</title><link rel="stylesheet" href="style.css"></head><body class="dashboard"><header><h1>Ordinary dashboard</h1></header><main><section class="cards"><article><h2>First card</h2><p>Real &amp; original content.</p></article><article><h2>Second card</h2><button class="primary">Open</button></article></section></main></body></html>\n';
  const css='body{margin:0;background:#111b2b;color:#eff4ff;font:18px Arial}header{padding:24px;background:#1f3a5b}.cards{display:flex;gap:24px;padding:24px}article{padding:24px;background:#344563;border-radius:12px}button.primary{background:#3388cc;color:white;padding:12px 24px;border:0;border-radius:8px}';
  fs.writeFileSync(path.join(root,"index.html"),original);fs.writeFileSync(path.join(root,"style.css"),css);
  const localCore={async call(method,args){if(method==="project.list")return {items:[{id:projectId,root}],nextOffset:null};if(method==="repository.status")return {hasSnapshot:true,partial:false,generation:"html-index"};if(method==="repository.list")return {items:["index.html","style.css"].map(p=>({path:p,hash:hash(fs.readFileSync(path.join(root,p))),size:fs.statSync(path.join(root,p)).size})),nextOffset:null,generation:"html-index",partial:false};throw Error("Unexpected core call "+method);}};
  const client=new AutomaticPreviewClient({core:localCore,cache,compilerPath:require.resolve("typescript"),approve:async()=>true});
  try{
   const m=await client.discover(projectId);assert.equal(client.current.analysis.framework,"static-html");const listed=await client.screens(projectId);assert.equal(listed.length,1);const originalRoute=await client.acquire(projectId,listed[0].key),scenario={width:800,height:500,theme:"light"};
   const frame=await client.render(projectId,originalRoute.composition,scenario),window=client.states.get(frame.sessionId).window;assert.equal(await window.webContents.executeJavaScript("getComputedStyle(document.body).backgroundColor"),"rgb(17, 27, 43)");assert.ok((await window.webContents.executeJavaScript("document.body.innerText")).includes("Real & original content."));
   const direct=await client.mount(client.current,originalRoute.composition,scenario,client.current.analysis.routes[0],client.epoch,false);try{const exact=await client.capture(client.current,direct,randomUUID());assert.equal(exact.pngBase64,frame.pngBase64);}finally{await client.release(direct);}
   const edited=structuredClone(originalRoute.composition),text=edited.nodes.find(n=>n.componentKey===TEXT&&n.props.text==="First card");text.props.text="Updated card";const section=edited.nodes.find(n=>n.componentKey==="auto.project.native-section");section.slots.body.reverse();
   const req={key:listed[0].key,label:listed[0].label,expectedRevision:listed[0].revision,composition:edited,scenario};const plan=await client.plan(projectId,req);assert.ok(plan.after.includes("Updated card"));assert.equal(fs.readFileSync(path.join(root,"index.html"),"utf8"),original);
   const applied=await client.apply(projectId,req),again=await client.acquire(projectId,req.key);assert.deepEqual(applied.composition,again.composition);assert.equal(fs.readFileSync(path.join(root,"style.css"),"utf8"),css);await assert.rejects(client.apply(projectId,req),/conflict/i);
   const updated=await client.render(projectId,again.composition,scenario),updatedWindow=client.states.get(updated.sessionId).window;assert.equal(await updatedWindow.webContents.executeJavaScript("document.querySelector('.cards article h2').textContent"),"Second card");assert.equal(await updatedWindow.webContents.executeJavaScript("document.querySelector('.cards article:last-child h2').textContent"),"Updated card");
   const id=randomUUID(),child=randomUUID(),def=m.components.find(c=>c.key==="auto.project.native-button"),txt=m.components.find(c=>c.key===TEXT),graph={format:"architect-project-composition-v1",projectId,libraryId:m.libraryId,libraryRevision:m.revision,rootId:id,nodes:[{id,componentKey:def.key,componentRevision:def.revision,props:{className:"primary"},slots:{body:[child]}},{id:child,componentKey:TEXT,componentRevision:txt.revision,props:{text:"New page button"},slots:{}}]};
   const created=await client.apply(projectId,{key:"new-page",label:"New page",expectedRevision:null,composition:graph,scenario});assert.ok(fs.existsSync(path.join(root,"new-page.html")));const reopened=await client.acquire(projectId,created.key),newFrame=await client.render(projectId,reopened.composition,scenario);assert.equal(await client.states.get(newFrame.sessionId).window.webContents.executeJavaScript("document.querySelector('button').textContent"),"New page button");
   console.log("AUA_STATIC_HTML PASS",JSON.stringify({ordinarySource:true,realCss:true,exactPng:true,sourceEdit:true,childReorder:true,reacquired:true,newPage:true}));
  }finally{client.disconnect();fs.rmSync(root,{recursive:true,force:true});}
 }

 app.on("window-all-closed",()=>{});
 app.whenReady().then(async()=>{
  let realCore;if(process.env.UCS_CORE_EXE){const {CoreClient}=require("../apps/desktop/core-client.cjs");realCore=new CoreClient(process.env.UCS_CORE_EXE,path.join(cache,"real-project.sqlite"),path.join(cache,"core-cache"));core=realCore;const created=await core.call("project.create",{name:"Automatic UI real source",root:sourceRoot});projectId=created.id;}
  const client=new AutomaticPreviewClient({core,cache,compilerPath:require.resolve("typescript"),approve:async root=>root===sourceRoot});
  try{
   console.log("AUA_DISCOVERY_START",sourceRoot,files.length);
   const manifest=await client.discover(projectId),component=name=>manifest.components.find(c=>c.label===name&&c.key.startsWith("auto.project.component-")),button=component("Button"),icon=component("IconButton");
   assert.ok(button&&icon,"Original Button and IconButton must be discovered");assert.ok(button.props.find(p=>p.name==="variant")?.options?.includes("primary"));assert.ok(button.props.find(p=>p.name==="variant")?.options?.includes("secondary"));
   console.log("AUA_DISCOVERY",JSON.stringify({components:manifest.components.length,button:button.key,icon:icon.key,routes:await client.screens(projectId),diagnostics:client.current.analysis.diagnostics.slice(0,12)}));
   const graph=(c,props)=>{const id=randomUUID();return {format:"architect-project-composition-v1",projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId:id,nodes:[{id,componentKey:c.key,componentRevision:c.revision,props,slots:c.slots.length?{body:[]}:{} }]};};
   const light={width:800,height:500,theme:"light"},first=await client.render(projectId,graph(button,{variant:"primary",content:"Actual project button"}),light),second=await client.render(projectId,graph(button,{variant:"secondary",content:"Actual project button"}),light);assert.notEqual(first.pngBase64,second.pngBase64);
   const buttonState=client.states.get(second.sessionId);assert.equal(await buttonState.window.webContents.executeJavaScript("document.querySelector('button').className.includes('sc-button--secondary')"),true);
   const glyph=await client.render(projectId,graph(icon,{label:"Actual icon"}),light);assert.equal(await client.states.get(glyph.sessionId).window.webContents.executeJavaScript("!!document.querySelector('button.sc-icon-button svg')"),true);
   const route=(await client.screens(projectId)).find(r=>r.label==="Workspace");assert.ok(route,"Actual Workspace source view must be discovered");
   const acquired=await client.acquire(projectId,route.key),preview=await client.render(projectId,acquired.composition,acquired.scenario),state=client.states.get(preview.sessionId);
   const actualText=await state.window.webContents.executeJavaScript("document.body.innerText");assert.ok(actualText.includes("Legacy library"),actualText);assert.ok(actualText.includes("Local storage could not be opened"),actualText);
   const mapped=client.current.analysis.routes.find(r=>r.key===route.key);
   const direct=await client.mount(client.current,acquired.composition,acquired.scenario,mapped,client.epoch,false);try{const parity=await client.capture(client.current,direct,randomUUID());assert.equal(parity.pngBase64,preview.pngBase64,"Instrumented acquisition must preserve actual pixels");}finally{await client.release(direct);}
   console.log("AUA_2A_REAL_PROJECT PASS",JSON.stringify({components:manifest.components.length,variantPixelsDiffer:true,actualButton:true,actualIcon:true,actualWorkspace:true,exactPng:true}));
   await interfaceJourney(client,manifest);await client.discover(projectId);
   const changed=structuredClone(acquired.composition),text=changed.nodes.find(n=>n.componentKey===TEXT&&n.props.text.includes("Local storage could not be opened"));assert.ok(text,"Expected editable actual view text");text.props.text="Storage preview: changed through Architect.";
   const parent=changed.nodes.find(n=>n.slots.body?.includes(text.id));assert.ok(parent);
   const section=changed.nodes.find(n=>n.slots.body?.includes(parent.id));assert.ok(section&&section.slots.body.length>=2);
   const index=section.slots.body.indexOf(parent.id);assert.ok(index>=0);section.slots.body.splice(index,1);section.slots.body.push(parent.id);
   const before=fs.readFileSync(path.join(sourceRoot,mapped.path),"utf8"),request={key:route.key,label:route.label,expectedRevision:route.revision,composition:changed,scenario:acquired.scenario};
   const plan=await client.plan(projectId,request);assert.equal(plan.before,before);assert.ok(plan.after.includes("Storage preview: changed through Architect."));assert.ok(plan.after.includes("async function refresh(target: LibraryStore)"));assert.ok(plan.after.includes("onClick={() => window.location.reload()}"));assert.equal(fs.readFileSync(path.join(sourceRoot,mapped.path),"utf8"),before);
   const applied=await client.apply(projectId,request);assert.notEqual(applied.revision,acquired.revision);const restored=await client.acquire(projectId,route.key);assert.deepEqual(restored.composition,applied.composition);assert.equal(fs.readFileSync(path.join(sourceRoot,mapped.path),"utf8"),plan.after);await assert.rejects(client.apply(projectId,request),/conflict/i);
   const final=await client.render(projectId,restored.composition,restored.scenario),w=client.states.get(final.sessionId).window;assert.equal(await w.webContents.executeJavaScript("document.querySelector('.sc-recovery').lastElementChild.tagName"),"P");assert.ok((await w.webContents.executeJavaScript("document.body.innerText")).includes("Storage preview: changed through Architect."));
   const newGraph=graph(button,{variant:"primary",content:"New actual view"}),newRequest={key:"new-project-view",label:"New project view",expectedRevision:null,composition:newGraph,scenario:light};const newPlan=await client.plan(projectId,newRequest);assert.ok(newPlan.after.includes("UcsComponent0"));const created=await client.apply(projectId,newRequest);assert.ok(fs.existsSync(path.join(sourceRoot,newPlan.path)));assert.equal(created.key,newRequest.key);const reopened=await client.acquire(projectId,created.key),createdFrame=await client.render(projectId,reopened.composition,light);assert.ok((await client.states.get(createdFrame.sessionId).window.webContents.executeJavaScript("document.body.innerText")).includes("New actual view"));
   console.log("AUA_2B_REAL_PROJECT PASS",JSON.stringify({appliedLiteral:true,staticChildReorder:true,controllerPreserved:true,staleRevisionRejected:true,reacquired:true,newViewSource:true}));
   await staticHtmlJourney();
  }finally{client.disconnect();if(realCore)realCore.stop();try{fs.rmSync(cache,{recursive:true,force:true});}catch{}}
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
 setTimeout(()=>app.exit(1),650000).unref();
}
