"use strict";
const assert=require("node:assert/strict"),{randomUUID}=require("node:crypto"),{spawnSync}=require("node:child_process"),{join}=require("node:path"),{mkdtempSync,writeFileSync,rmSync}=require("node:fs"),{tmpdir}=require("node:os");
if(!process.versions.electron){const result=spawnSync(require("electron"),[__filename],{stdio:"inherit",windowsHide:true,timeout:150000});if(result.error)throw result.error;process.exitCode=result.status??1;}else{
 const {app,BrowserWindow}=require("electron"),{StarterPreviewClient,standaloneHtml,importStandaloneHtml}=require("../apps/desktop/ucs-web-starter.cjs");
 app.on("window-all-closed",()=>{});
 async function authorInStudio(dir){
  const {chromium}=require("playwright"),{createServer}=require("node:http"),{resolve,sep,extname}=require("node:path"),{readFileSync}=require("node:fs"),{installFixture}=require("../apps/desktop/ux-lab-preload.cjs");
  const {validateManifest,validateComposition}=require("../apps/desktop/external-preview.cjs");
  const projectId="00000000-0000-4000-8000-000000000001",client=new StarterPreviewClient(),output=join(dir,"authored-screen.html"),root=resolve("build/renderer");
  const mime={".html":"text/html",".js":"application/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".woff2":"font/woff2"};
  const server=createServer((req,res)=>{try{const pathname=new URL(req.url,"http://localhost").pathname,path=resolve(root,"."+(pathname==="/"?"/index.html":pathname));if(!path.startsWith(root+sep))throw Error("Invalid file");const bytes=readFileSync(path);res.writeHead(200,{"Content-Type":mime[extname(path)]||"application/octet-stream","Cache-Control":"no-store"});res.end(bytes);}catch{if(!res.headersSent)res.writeHead(404);res.end();}});
  await new Promise(r=>server.listen(0,"127.0.0.1",r));let browser;
  try{
   browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined,headless:true});
   const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});page.setDefaultTimeout(18000);
   const errors=[];page.on("pageerror",e=>errors.push(String(e)));
   const methods={importSource:(p,m)=>importStandaloneHtml(p,readFileSync(output,"utf8")),starter:p=>client.connect(p),starterExport:(p,c,s)=>{writeFileSync(output,standaloneHtml(p,c,s));return {saved:true};},manifest:(p,m)=>validateManifest(m,p),status:p=>client.status(p),disconnect:p=>{assert.equal(p,projectId);client.disconnect();return true;},validate:(p,m,c)=>validateComposition(validateManifest(m,p),c),render:(p,c,s)=>client.render(p,c,s),interact:(p,id,i)=>client.interact(p,id,i)};
   for(const [name,fn] of Object.entries(methods))await page.exposeFunction("__starter_"+name,fn);
   await page.addInitScript("("+installFixture.toString()+")({theme:'light'});Object.assign(window.architect,{"+Object.keys(methods).map(name=>"externalPreview"+name[0].toUpperCase()+name.slice(1)+":(...a)=>window.__starter_"+name+"(...a)").join(",")+"});");
   await page.goto("http://127.0.0.1:"+server.address().port+"/");
   const click=(p,name)=>p.getByRole("button",{name,exact:true}).click(),field=(p,name)=>p.getByRole("textbox",{name,exact:true});
   await page.getByText("Online",{exact:true}).waitFor();await click(page,"UI/UX");await click(page,"New entity");
   await field(page,"Architecture name").fill("Greenfield web study");await page.getByRole("combobox",{name:"UI/UX subtype",exact:true}).selectOption("Prototype");await field(page,"Canonical key").fill("prototype.starter.greenfield");
   await click(page,"Concept");await click(page,"Use project library");const studio=page.getByRole("dialog",{name:"Prototype Studio",exact:true}),rail=studio.locator(".studio-rail"),inspector=studio.locator(".studio-inspector");await studio.waitFor();
   await click(studio,"Create web starter library");await click(studio,"Register project library");await studio.getByText("Project library registered",{exact:true}).waitFor();
   await click(rail,"Stack");await click(rail,"Heading");await field(inspector,"text").fill("My new application");await click(inspector,"Stack");await click(rail,"Button");await field(inspector,"label").fill("Start now");await inspector.getByRole("combobox",{name:"variant",exact:true}).selectOption("outline");
   const image=studio.getByRole("img",{name:"Actual project renderer output"});await image.waitFor();
   await click(studio,"Export web page");await studio.getByText("Web page exported",{exact:true}).waitFor();
   const authored=readFileSync(output,"utf8");assert.ok(authored.includes("My new application")&&authored.includes("Start now"));
   const production=await browser.newPage({viewport:{width:800,height:500},deviceScaleFactor:1});await production.goto(require("node:url").pathToFileURL(output).href);await production.getByRole("heading",{name:"My new application"}).waitFor();assert.equal(await production.getByRole("button",{name:"Start now"}).getAttribute("data-variant"),"outline");await production.close();
   await click(studio,"Acquire composition file");await studio.getByText("Composition file acquired",{exact:true}).waitFor();await click(inspector,"↳ Heading");assert.equal(await field(inspector,"text").inputValue(),"My new application");await field(inspector,"text").fill("Refactored standalone page");await click(studio,"Export web page");await studio.getByText("Web page exported",{exact:true}).waitFor();const reapplied=await browser.newPage({viewport:{width:800,height:500},deviceScaleFactor:1});await reapplied.goto(require("node:url").pathToFileURL(output).href);await reapplied.getByRole("heading",{name:"Refactored standalone page"}).waitFor();await reapplied.close();console.log("UCS_WEB_FILE_ROUNDTRIP PASS");
   await click(studio,"Close Prototype Studio");await click(page,"Save entity");await page.getByText("Architecture saved",{exact:true}).waitFor();
   await page.locator(".arch-list").getByRole("button").filter({hasText:"Project UI library — web.starter"}).first().click();
   await page.getByRole("combobox",{name:"Project library component",exact:true}).selectOption("web.starter.button");
   const specimen=page.getByRole("img",{name:"Actual project renderer output"}),library=client.status(projectId),component=library.components.find(c=>c.key==="web.starter.button"),rootId=randomUUID();const node={id:rootId,componentKey:component.key,componentRevision:component.revision,props:Object.fromEntries(component.props.map(p=>[p.name,p.default])),slots:{}};const graph={format:"architect-project-composition-v1",projectId,libraryId:library.libraryId,libraryRevision:library.revision,rootId,nodes:[node]};const scenario={width:800,height:500,theme:"light"};const initial=await client.render(projectId,graph,scenario);await page.waitForFunction(src=>document.querySelector('img[alt="Actual project renderer output"]')?.src===src,"data:image/png;base64,"+initial.pngBase64);
   await page.getByRole("combobox",{name:"Preview variant",exact:true}).selectOption("danger");
   graph.nodes[0].props.variant="danger";const changed=await client.render(projectId,graph,scenario);assert.notEqual(changed.pngBase64,initial.pngBase64);await page.waitForFunction(src=>document.querySelector('img[alt="Actual project renderer output"]')?.src===src,"data:image/png;base64,"+changed.pngBase64);
   assert.deepEqual(errors,[]);console.log("UCS_WEB_STUDIO PASS",JSON.stringify({createdLibrary:true,registered:true,authoredScreen:true,exportedHtmlExecuted:true,visualVariant:true}));
  }finally{client.disconnect();if(browser)await browser.close();await new Promise(r=>server.close(r));}
 }
 app.whenReady().then(async()=>{
  const client=new StarterPreviewClient(),projectId=randomUUID(),m=client.connect(projectId),ids=Array.from({length:5},()=>randomUUID()),scenario={width:800,height:500,theme:"light"},node=(i,key,props,slots={})=>({id:ids[i],componentKey:"web.starter."+key,componentRevision:m.revision,props,slots});
  const composition={format:"architect-project-composition-v1",projectId,libraryId:m.libraryId,libraryRevision:m.revision,rootId:ids[0],nodes:[node(0,"stack",{direction:"column"},{body:ids.slice(1)}),node(1,"heading",{text:"New project"}),node(2,"button",{label:"Continue",variant:"outline",toggle:true}),node(3,"input",{label:"Name",value:"Initial"}),node(4,"counter",{label:"Count",initial:2})]};
  const dir=mkdtempSync(join(tmpdir(),"ucs-web-"));let production;
  try{
   assert.equal(m.components.length,10);
   const preview=await client.render(projectId,composition,scenario);assert.equal(preview.geometry.length,5);
   const html=standaloneHtml(projectId,composition,scenario),file=join(dir,"screen.html");writeFileSync(file,html);
   production=new BrowserWindow({show:false,frame:false,useContentSize:true,width:800,height:500,paintWhenInitiallyHidden:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,offscreen:{deviceScaleFactor:1},backgroundThrottling:false}});
   await production.loadFile(file);const dbg=production.webContents.debugger;dbg.attach("1.3");await dbg.sendCommand("Emulation.setDeviceMetricsOverride",{width:800,height:500,deviceScaleFactor:1,mobile:false,screenWidth:800,screenHeight:500});
   await production.webContents.executeJavaScript("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
   const actual=await dbg.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip:{x:0,y:0,width:800,height:500,scale:1}});
   assert.equal(preview.pngBase64,actual.data,"Exported HTML must render exactly as preview");
   const counter=await client.interact(projectId,preview.sessionId,{nodeId:ids[4],event:"activate"});assert.notEqual(counter.pngBase64,preview.pngBase64);
   const changed=await client.interact(projectId,preview.sessionId,{nodeId:ids[3],event:"change",value:"Edited"});assert.notEqual(counter.pngBase64,changed.pngBase64);
   const dark=await client.render(projectId,composition,{...scenario,theme:"dark"});assert.notEqual(dark.pngBase64,preview.pngBase64);
   const hostile=structuredClone(composition);hostile.nodes[1].props.text="</script><script>window.injected=true</script>";const safe=standaloneHtml(projectId,hostile,scenario);assert.ok(!safe.includes("</script><script>window.injected=true"));assert.deepEqual(importStandaloneHtml(projectId,safe).composition.nodes[1].props.text,hostile.nodes[1].props.text);assert.throws(()=>importStandaloneHtml(projectId,safe.replace("Project screen","Modified implementation")),/differs/);assert.throws(()=>importStandaloneHtml(randomUUID(),safe));
   await assert.rejects(client.render(randomUUID(),composition,scenario));client.disconnect();assert.equal(client.status(projectId),null);
   console.log("UCS_WEB_STARTER PASS",JSON.stringify({components:m.components.length,standaloneHtmlExact:true,interaction:true,dark:true,scope:true}));
   await authorInStudio(dir);
  }finally{if(production&&!production.isDestroyed())production.destroy();client.disconnect();rmSync(dir,{recursive:true,force:true});}
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
 setTimeout(()=>app.exit(1),150000).unref();
}
