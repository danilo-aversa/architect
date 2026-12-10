"use strict";
const assert=require("node:assert/strict"),path=require("node:path"),fs=require("node:fs"),{spawnSync}=require("node:child_process"),{randomUUID}=require("node:crypto"),{tmpdir}=require("node:os");
if(!process.versions.electron){const result=spawnSync(require("electron"),[__filename],{stdio:"inherit",windowsHide:true,env:process.env,timeout:600000});if(result.error)throw result.error;process.exitCode=result.status??1;}else{
 const {app}=require("electron"),{AutomaticPreviewClient}=require("../apps/desktop/ucs-auto-client.cjs"),{CoreClient}=require("../apps/desktop/core-client.cjs"),{validateComposition}=require("../apps/desktop/external-preview.cjs");
 app.on("window-all-closed",()=>{});
 async function serveFiles(root,prefix="/"){
  const http=require("node:http"),mime={".html":"text/html",".js":"application/javascript",".mjs":"application/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".json":"application/json",".woff2":"font/woff2"};
  const server=http.createServer((req,res)=>{try{const url=new URL(req.url,"http://127.0.0.1");if(!url.pathname.startsWith(prefix))throw Error("Path");const relative=decodeURIComponent(url.pathname.slice(prefix.length))||"index.html",file=path.resolve(root,relative);if(!file.startsWith(root+path.sep))throw Error("Path");const bytes=fs.readFileSync(file);res.writeHead(200,{"Content-Type":mime[path.extname(file)]||"application/octet-stream","Cache-Control":"no-store"});res.end(bytes);}catch{if(!res.headersSent)res.writeHead(404);res.end();}});
  await new Promise(r=>server.listen(0,"127.0.0.1",r));return {url:"http://127.0.0.1:"+server.address().port+prefix,close:()=>new Promise(r=>server.close(r))};
 }
 async function studioJourney(core,client,projectId){
  const {chromium}=require("playwright"),{installFixture}=require("../apps/desktop/ux-lab-preload.cjs"),{validateManifest,validateComposition}=require("../apps/desktop/external-preview.cjs");
  const server=await serveFiles(path.resolve("build/renderer"));let browser;
  try{
   browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined,headless:true});const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});page.setDefaultTimeout(90000);const errors=[];page.on("pageerror",e=>errors.push(String(e)));
   const methods={discover:async p=>{try{const m=await client.connect(p);console.log("UCS_AUA_UI_DISCOVERED",p,m.components.length);return m;}catch(e){console.error("UCS_AUA_UI_DISCOVER_ERROR",String(e));throw e;}},status:p=>client.status(p),screens:p=>client.screens(p),acquire:(p,k)=>client.acquire(p,k),render:(p,c,s)=>client.render(p,c,s),interact:(p,i,e)=>client.interact(p,i,e),validate:(p,m,c)=>validateComposition(validateManifest(m,p),c),plan:(p,i)=>client.plan(p,i),apply:(p,i)=>client.apply(p,i)};
   for(const [name,fn] of Object.entries(methods))await page.exposeFunction("__aua_"+name,fn);
   await page.exposeFunction("__realCore",async(m,a)=>{try{return await core.call(m,a);}catch(e){console.error("UCS_AUA_CORE",m,String(e));throw e;}});
   await page.addInitScript("("+installFixture.toString()+")("+JSON.stringify({theme:"light",projectId})+");const oldCall=window.architect.call;window.architect.call=(m,a)=>['architecture.list','architecture.get','architecture.save','architecture.revision','architecture.edges','architecture.history'].includes(m)?window.__realCore(m,a):oldCall(m,a);Object.assign(window.architect,{"+Object.keys(methods).map(name=>"externalPreview"+name[0].toUpperCase()+name.slice(1)+":(...a)=>window.__aua_"+name+"(...a)").join(",")+"});");
   await page.goto(server.url);const click=(p,n)=>p.getByRole("button",{name:n,exact:true}).click();
   await page.getByText("Online",{exact:true}).waitFor();await click(page,"UI/UX");await click(page,"Discover UI");await page.getByRole("button",{name:"Open Prototype Studio",exact:true}).waitFor({timeout:45000}).catch(async e=>{console.error("UCS_AUA_UI_STATE",await page.locator("body").innerText(),errors);throw e;});
   const manifest=client.status(projectId);assert.ok(manifest);const record=(await core.call("architecture.list",{projectId,domain:"ui",query:"library.external",limit:30})).items.find(x=>x.uiKey==="library.external");assert.ok(record);
   await click(page,"Open Prototype Studio");const studio=page.getByRole("dialog",{name:"Prototype Studio",exact:true});await studio.waitFor();const rail=studio.locator(".studio-rail"),inspector=studio.locator(".studio-inspector");await click(rail,"Button");await inspector.getByRole("textbox",{name:"childrenText",exact:true}).fill("Actual Studio acquisition");await inspector.getByRole("combobox",{name:"variant",exact:true}).selectOption("primary");await studio.getByRole("img",{name:"Actual project renderer output"}).waitFor();
   await click(studio,"Close Prototype Studio");await click(page,"Save entity");await page.getByText("Architecture saved",{exact:true}).waitFor();const saved=(await core.call("architecture.list",{projectId,domain:"ui",query:"Discovered project UI"})).items.find(x=>x.name==="Discovered project UI");assert.ok(saved);const full=await core.call("architecture.get",{projectId,id:saved.id});assert.equal(full.model.ui.externalComposition.screens[0].composition.nodes[0].props.childrenText,"Actual Studio acquisition");
   assert.deepEqual(errors,[]);console.log("UCS_AUA_STUDIO_DISCOVERY PASS");return manifest;
  }finally{if(browser)await browser.close();await server.close();}
 }
 async function productionJourney(root){
  const build=spawnSync(process.platform==="win32"?process.env.ComSpec:"npm",process.platform==="win32"?["/d","/s","/c","npm run build"]:["run","build"],{cwd:root,stdio:"inherit",windowsHide:true,timeout:180000});
  if(build.error)throw build.error;assert.equal(build.status,0,"Actual target application's own build failed");
  const {chromium}=require("playwright"),server=await serveFiles(path.join(root,"dist"),"/session-companion/");let browser;
  try{browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined,headless:true});const page=await browser.newPage({viewport:{width:800,height:500},deviceScaleFactor:1});page.setDefaultTimeout(20000);
   await page.goto(server.url+"#/ucs-new-page");await page.getByRole("button",{name:"New project route",exact:true}).waitFor();assert.equal(await page.getByRole("button",{name:"New project route",exact:true}).evaluate(el=>el.classList.contains("sc-button--primary")),true);
   await page.goto(server.url+"#/settings");await page.getByText("Interface palette",{exact:true}).waitFor();assert.ok(await page.locator(".sc-preferences").evaluate(el=>el.firstElementChild.classList.contains("sc-preferences-content")));console.log("UCS_AUA_ACTUAL_PRODUCTION PASS");
  }finally{if(browser)await browser.close();await server.close();}
 }
 async function htmlJourney(core,dir){
  const root=path.join(dir,"ordinary-html");fs.mkdirSync(root);fs.writeFileSync(path.join(root,"index.html"),'<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><main id="content"><h1 id="heading">Existing site</h1><p id="copy">Original content</p><button id="action">Continue</button></main></body></html>');fs.writeFileSync(path.join(root,"style.css"),'body{margin:0;background:#e6e9f1;color:#18233a}main{display:flex;flex-direction:column;gap:12px;padding:24px}button{background:#4367a5;color:#fff;padding:12px}');
  const project=await core.call("project.create",{name:"Ordinary static HTML site",root}),p=project.id,c=new AutomaticPreviewClient({cache:dir,core:(m,a)=>core.call(m,a),rootFor:async()=>root});
  try{const m=await c.connect(p);assert.equal(m.libraryId,"auto.html");const acquired=await c.acquire(p,"index"),frame=await c.render(p,acquired.composition,{width:800,height:500,theme:"light"});assert.ok(frame.geometry.length>=4);const win=c.state.sessions.get(frame.sessionId).window;assert.equal(await win.webContents.executeJavaScript("document.querySelector('#heading').textContent"),"Existing site");assert.equal(await win.webContents.executeJavaScript("getComputedStyle(document.querySelector('#action')).backgroundColor"),"rgb(67, 103, 165)");
   const graph=structuredClone(acquired.composition),heading=graph.nodes.find(n=>n.props.id==="heading"),main=graph.nodes.find(n=>n.props.id==="content");heading.props.text="Updated static page";[main.slots.body[0],main.slots.body[1]]=[main.slots.body[1],main.slots.body[0]];const payload={key:"index",label:acquired.label,expectedRevision:acquired.revision,composition:graph,scenario:{width:800,height:500,theme:"light"}};const plan=await c.plan(p,payload);assert.equal(plan.length,1);const applied=await c.apply(p,payload);assert.ok(fs.readFileSync(path.join(root,"index.html"),"utf8").includes("Updated static page"));const after=await c.render(p,applied.composition,payload.scenario),w=c.state.sessions.get(after.sessionId).window;assert.equal(await w.webContents.executeJavaScript("document.querySelector('#content').firstElementChild.id"),"copy");assert.equal(await w.webContents.executeJavaScript("document.querySelector('#heading').textContent"),"Updated static page");
   const newGraph=structuredClone(applied.composition);const map=new Map(newGraph.nodes.map(n=>[n.id,randomUUID()]));newGraph.rootId=map.get(newGraph.rootId);newGraph.nodes=newGraph.nodes.map(n=>({...n,id:map.get(n.id),slots:Object.fromEntries(Object.entries(n.slots).map(([k,v])=>[k,v.map(x=>map.get(x))]))}));const created=await c.apply(p,{key:"new-page",label:"New page",expectedRevision:null,composition:newGraph,scenario:payload.scenario});assert.ok(fs.existsSync(path.join(root,"new-page.html")));const preview=await c.render(p,created.composition,payload.scenario);assert.ok(preview.geometry.length>=4);console.log("UCS_AUA_HTML_ROUNDTRIP PASS");
  }finally{c.disconnect();}
 }

 app.whenReady().then(async()=>{
  const root=fs.realpathSync(process.env.UCS_TARGET_ROOT),dir=fs.mkdtempSync(path.join(tmpdir(),"architect-aua-")),core=new CoreClient(path.resolve(process.env.UCS_CORE_EXE),path.join(dir,"db.sqlite"),path.join(dir,"core-cache"));
  let client,original,sourcePath,appOriginal,appPath;
  try{
   const project=await core.call("project.create",{name:"Unmodified Session Companion",root}),p=project.id;
   client=new AutomaticPreviewClient({cache:dir,core:(m,a)=>core.call(m,a),rootFor:async()=>root});
   const manifest=await studioJourney(core,client,p);const button=manifest.components.find(x=>x.label==="Button"),icon=manifest.components.find(x=>x.label==="IconButton");
   assert.ok(button&&icon,"Real public component exports missing: "+manifest.components.map(c=>c.label).join(", "));
   assert.ok(button.props.find(x=>x.name==="variant")?.options.includes("primary"));assert.ok(icon.props.find(x=>x.name==="icon")?.options.length>1);
   console.log("UCS_AUA_DISCOVERY",JSON.stringify({components:manifest.components.length,button:button.key,icon:icon.key,screens:(await client.screens(p)).map(x=>x.key)}));
   const graph=(component,props)=>{const id=randomUUID();return validateComposition(manifest,{format:"architect-project-composition-v1",projectId:p,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId:id,nodes:[{id,componentKey:component.key,componentRevision:component.revision,props,slots:Object.fromEntries(component.slots.map(s=>[s.name,[]]))}]});};
   const scenario={width:800,height:500,theme:"light"},primary=await client.render(p,graph(button,{variant:"primary",childrenText:"Real project button"}),scenario);
   const buttonWindow=client.state.sessions.get(primary.sessionId).window;
   assert.equal(await buttonWindow.webContents.executeJavaScript("document.querySelector('.sc-button')?.classList.contains('sc-button--primary')"),true);
   const secondary=await client.render(p,graph(button,{variant:"secondary",childrenText:"Real project button"}),scenario);
   assert.notEqual(primary.pngBase64,secondary.pngBase64);
   const iconFrame=await client.render(p,graph(icon,{label:"Real icon",icon:icon.props.find(x=>x.name==="icon").options[0]}),scenario);
   assert.equal(await client.state.sessions.get(iconFrame.sessionId).window.webContents.executeJavaScript("!!document.querySelector('.sc-icon-button svg')"),true);
   console.log("UCS_AUA_REAL_COMPONENTS PASS");
   const screens=await client.screens(p),route=screens.find(r=>r.key==="settings");assert.ok(route,"Actual settings route not discovered");
   const acquired=await client.acquire(p,route.key),frame=await client.render(p,acquired.composition,acquired.scenario),state=client.state.sessions.get(frame.sessionId);
   for(let i=0;i<80;i++){if(await state.window.webContents.executeJavaScript("document.body.innerText.includes('Color theme')"))break;if(i===79)throw Error("Actual settings screen failed: "+await state.window.webContents.executeJavaScript("document.body.innerText.slice(0,600)"));await new Promise(r=>setTimeout(r,150));}
   console.log("UCS_AUA_REAL_ROUTE PASS");
   const ui={subtype:"Design system",key:"library.external",provenance:"Declared",externalLibrary:manifest};
   const libraries=await core.call("architecture.list",{projectId:p,domain:"ui",query:"library.external"});if(!libraries.items.some(x=>x.uiKey==="library.external"))await core.call("architecture.save",{projectId:p,id:randomUUID(),name:"Discovered library",kind:"UI pattern",status:"Implemented",description:"",model:{ui}});
   const design={format:"architect-project-design-v1",manifest,screens:[{id:randomUUID(),name:acquired.label,scenario:acquired.scenario,composition:acquired.composition,baseline:acquired.composition,source:{key:acquired.key,revision:acquired.revision,label:acquired.label,scenario:acquired.scenario}}]};design.initialScreen=design.screens[0].id;
   const record=await core.call("architecture.save",{projectId:p,id:randomUUID(),name:"Ordinary source screen",kind:"UI pattern",status:"Planned",description:"",model:{ui:{subtype:"Prototype",key:"prototype.aua.test",provenance:"Declared",externalComposition:design}}});
   assert.deepEqual((await core.call("architecture.get",{projectId:p,id:record.id})).model.ui.externalComposition,design);
   const edited=structuredClone(acquired.composition),node=edited.nodes[0],textKey=Object.keys(node.props).find(k=>node.props[k]==="Color theme");assert.ok(textKey,"Missing source-linked text");
   node.props[textKey]="Interface palette";const orderKey=Object.keys(node.props).find(k=>k.startsWith("order_"));assert.ok(orderKey,"Missing static sibling reorder");node.props[orderKey]="reversed";
   const payload={key:acquired.key,label:acquired.label,expectedRevision:acquired.revision,composition:edited,scenario:acquired.scenario};
   const plan=await client.plan(p,payload);assert.equal(plan.length,1);assert.ok(plan[0].after.includes("Interface palette"));
   sourcePath=path.join(root,plan[0].path);original=fs.readFileSync(sourcePath);
   const editedFrame=await client.render(p,edited,acquired.scenario),editedWindow=client.state.sessions.get(editedFrame.sessionId).window;
   for(let i=0;i<80;i++){if(await editedWindow.webContents.executeJavaScript("document.body.innerText.includes('Interface palette')"))break;if(i===79)throw Error("Edited real source did not render");await new Promise(r=>setTimeout(r,150));}
   fs.appendFileSync(sourcePath,"\n// concurrent source edit\n");await assert.rejects(client.apply(p,payload),/conflict|changed/i);fs.writeFileSync(sourcePath,original);
   const applied=await client.apply(p,payload);assert.notEqual(applied.revision,acquired.revision);assert.ok(fs.readFileSync(sourcePath,"utf8").includes("Interface palette"));assert.ok(Object.values(applied.composition.nodes[0].props).includes("Interface palette"));assert.ok(fs.readFileSync(sourcePath,"utf8").indexOf('<section className="sc-preferences-content"')<fs.readFileSync(sourcePath,"utf8").indexOf('<nav className="sc-preferences-nav"'));
   const result=await client.render(p,applied.composition,applied.scenario),final=client.state.sessions.get(result.sessionId).window;
   for(let i=0;i<80;i++){if(await final.webContents.executeJavaScript("document.body.innerText.includes('Interface palette')"))break;if(i===79)throw Error("Applied actual route did not render");await new Promise(r=>setTimeout(r,150));}
   console.log("UCS_AUA_SOURCE_ROUNDTRIP PASS",JSON.stringify({actualRepository:true,actualCore:true,realComponentVariants:true,realRoute:true,sourceConflictRejected:true,sourceApplied:true,reacquired:true}));
   const newGraph=graph(button,{variant:"primary",childrenText:"New project route"}),newPayload={key:"ucs-new-page",label:"New project route",expectedRevision:null,composition:newGraph,scenario};
   const newPlan=await client.plan(p,newPayload);assert.equal(newPlan.length,1);appPath=path.join(root,newPlan[0].path);appOriginal=fs.readFileSync(appPath);
   const newScreen=await client.apply(p,newPayload);assert.equal(newScreen.key,"ucs-new-page");assert.deepEqual(newScreen.composition,newGraph);const newFrame=await client.render(p,newScreen.composition,scenario);const newWindow=client.state.sessions.get(newFrame.sessionId).window;assert.equal(await newWindow.webContents.executeJavaScript("!!document.querySelector('.sc-button--primary')"),true);
   assert.ok(fs.readFileSync(appPath,"utf8").includes("ArchitectUcsOriginalApp"));console.log("UCS_AUA_GREENFIELD PASS");
   await productionJourney(root);await htmlJourney(core,dir);
  }finally{if(appOriginal&&appPath)fs.writeFileSync(appPath,appOriginal);if(original&&sourcePath)fs.writeFileSync(sourcePath,original);client?.disconnect();core.stop();await new Promise(r=>setTimeout(r,1200));fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});}
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
}
