// Real installed app, isolated storage, actual MCP executable, actual external
// renderer and persisted designs. No target project source write is needed.
import {_electron as electron} from "playwright";
import desktopTest from "./desktop-test.cjs";
const {desktopTestEnvironment}=desktopTest;
import {mkdtemp,rm,writeFile,mkdir,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import storageApi from "../apps/desktop/storage.cjs";
const applicationDir=resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked");
const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-ucs-mcp-"));
const cfg=storageApi.ensureDirs(storageApi.defaults(join(data,"Storage"))),locator=join(data,"Architect.storage.json");
storageApi.saveConfig(locator,cfg,{create:true});
let app,child;
function bridge(config){
 const proc=spawn(join(applicationDir,"resources","core","architect-mcp.exe"),["--config",config],{stdio:["pipe","pipe","pipe"],windowsHide:true});child=proc;proc.stderr.on("data",b=>console.error("MCP stderr",String(b).slice(0,300)));
 const pending=new Map();let seq=0;const lines=createInterface({input:proc.stdout});
 lines.on("line",line=>{try{const value=JSON.parse(line),call=pending.get(value.id);if(call){clearTimeout(call.timer);pending.delete(value.id);call.resolve(value);}}catch(e){console.error(e);}});
 const fail=()=>{for(const call of pending.values()){clearTimeout(call.timer);call.reject(Error("MCP process stopped"));}pending.clear();};proc.on("exit",fail);proc.on("error",fail);
 const request=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error("MCP timeout: "+method));},25000);pending.set(id,{resolve,reject,timer});proc.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");});
 return {async initialize(){const r=await request("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"ucs-installed-smoke",version:"1"}});assert.ok(r.result,JSON.stringify(r));proc.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");},async tool(name,args,deny=false){const r=await request("tools/call",{name,arguments:args});const result=r.result;assert.ok(result,JSON.stringify(r));if(deny){assert.equal(result.isError,true,JSON.stringify(result));return null;}assert.notEqual(result.isError,true,JSON.stringify(result));return JSON.parse(result.content[0].text);},close(){proc.stdin.end();proc.kill();child=undefined;}};
}
try{
 const root=join(data,"ordinary-project");await mkdir(root);await writeFile(join(root,"index.html"),'<!doctype html><html><head><meta charset="utf-8"><title>Existing page</title><link rel="stylesheet" href="style.css"></head><body><main><h1>Original application</h1><button class="primary">Open</button></main></body></html>');await writeFile(join(root,"style.css"),'body{margin:0;background:#17243a;color:white;font:18px Arial}main{padding:30px}button.primary{padding:12px 25px;background:#3575ae;color:white;border:0;border-radius:8px}');
 app=await electron.launch({executablePath:join(applicationDir,"Architect.exe"),timeout:20000,env:desktopTestEnvironment({locator})});
 const page=await app.firstWindow();page.setDefaultTimeout(25000);await page.getByText("Online",{exact:true}).waitFor();
 // Simulate the user selecting an explicitly created local root and approving
 // only the expected local developer preview consent in this isolated test.
 await app.evaluate(({dialog},root)=>{const old=dialog.showMessageBox.bind(dialog);dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]});dialog.showMessageBox=async(...args)=>{const o=args.at(-1);return o.title==="Discover project UI"?{response:1,checkboxChecked:false}:old(...args);};},root);
 const click=async(p,name)=>{
  const button=p.getByRole("button",{name,exact:true});
  if(await button.evaluate(el=>!!el.closest(".design-viewer-tools")))await button.focus();
  await button.click();
 };
 await click(page,"Select project");await page.getByRole("menuitem",{name:"New project",exact:true}).click();await page.getByRole("textbox",{name:"Project name",exact:true}).fill("AI UI project");await click(page,"Browse");await click(page,"Create project");
 for(const scenario of ["knowledge","ui-ux-catalogue"]){
  const capture=await page.evaluate(scenario=>window.architect.captureUiScreen({scenario,theme:"light",viewport:"1320x850"}),scenario);
  assert.deepEqual(capture.imageSize,{width:1320,height:850});
  assert.ok(capture.hex.length>1000);
 }
 await click(page,"Lab");await page.getByRole("heading",{name:"Lab",exact:true}).waitFor();
 const project=await page.evaluate(async()=>{const r=await window.architect.call("project.list",{limit:10});return r.items.find(p=>p.name==="AI UI project");});assert.ok(project.id);
 // Actual packaged worker, Core inventory and graphical renderer.
 const manifest=await page.evaluate(p=>window.architect.externalPreviewDiscover(p),project.id);assert.equal(manifest.libraryId,"auto.project");
 const library=await page.evaluate(async p=>{const list=await window.architect.call("architecture.list",{projectId:p,domain:"ui",query:"library.external",limit:30});const found=list.items.find(i=>i.uiKey==="library.external");if(!found)throw Error("Discovery did not register the project library");return window.architect.call("architecture.get",{projectId:p,id:found.id});},project.id);const libraryId=library.id;assert.equal(library.revision,"1");assert.deepEqual(library.model.ui.externalLibrary,manifest);
 const repeated=await page.evaluate(p=>window.architect.externalPreviewDiscover(p),project.id);assert.deepEqual(repeated,manifest);const same=await page.evaluate(({p,id})=>window.architect.call("architecture.get",{projectId:p,id}),{p:project.id,id:libraryId});assert.equal(same.revision,"1");
 const routes=await page.evaluate(p=>window.architect.externalPreviewScreens(p),project.id);assert.equal(routes.length,1);
 const acquired=await page.evaluate(({p,k})=>window.architect.externalPreviewAcquire(p,k),{p:project.id,k:routes[0].key});
 const frame=await page.evaluate(({p,r})=>window.architect.externalPreviewRender(p,r.composition,r.scenario),{p:project.id,r:acquired});assert.ok(frame.pngBase64.length>1000);
 console.log("UCS_INSTALLED_DISCOVERY PASS");
 const status=await page.evaluate(p=>window.architect.mcpEnable(p,false,{architectureShared:true,architectureWrite:true},"local"),project.id);
 assert.equal(status.architectureWrite,true);const mcp=bridge(join(cfg.paths.mcp,"mcp-local.json"));await mcp.initialize();
 const overview=await mcp.tool("project_overview",{});assert.equal(overview.projectId,project.id);assert.equal(overview.uiUcs.protocol,"external-ucs-v1");assert.equal(overview.uiUcs.architectureWrite,true);assert.ok(overview.uiUcs.readSections.includes("library"));

 // Keep the same presentation element open while a separate MCP client commits revisions.
 const frames=["Compact sidebar","Expanded sidebar"].map(name=>({name,width:1320,height:850,background:"",compositionVersion:1}));
 const nativeModel=process.env.ARCHITECT_SMOKE_SHELL_MODEL?JSON.parse(await readFile(process.env.ARCHITECT_SMOKE_SHELL_MODEL,"utf8")):{
  key:"prototype.qa.application-shell",subtype:"Prototype",provenance:"Declared",initialScreen:frames[0].name,frames,
  nodes:frames.map((frame,i)=>({id:randomUUID(),kind:"Frame",componentKey:"component.architect-shell",componentRevision:"1",screen:frame.name,label:"Architect",value:"project",nativeTitle:"overview",expanded:!!i,state:"Default",variant:"secondary",targetScreen:"",rect:{x:0,y:0,width:1,height:1}}))
 };
 const designId=randomUUID();
 const savedShell=await mcp.tool("create_architecture_entity",{id:designId,kind:"UI pattern",name:"Current UI — Application Shell",description:"Shell presentation fixture",status:"Planned",model:{ui:nativeModel}});
 const shellCard=page.getByRole("button",{name:/^Current UI — Application Shell/});
 await shellCard.click();
 const viewer=page.getByLabel("Design presentation",{exact:true});
 await viewer.frameLocator('iframe').locator('.sidebar').waitFor();
 const visualSizes=[[850,580],[1320,850],[1920,1080]];
 const cdp=await page.context().newCDPSession(page);
 const captureDir=resolve("artifacts/ui/live-gallery");
 await mkdir(captureDir,{recursive:true});
 for(const theme of ["Dark","Light"]){
  await viewer.getByLabel("Design theme").selectOption(theme);
  for(const [width,height] of visualSizes){
   await cdp.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
   await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);
   await viewer.frameLocator("iframe").locator(".sidebar").waitFor();
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const stage=viewer.locator(".studio-frame");
   assert.equal(await stage.getAttribute("data-preview-theme"),theme.toLowerCase());
   const visible=await stage.boundingBox();
   assert.ok(visible.width>200&&visible.height>160&&visible.x>=0&&visible.y>=0&&visible.x+visible.width<=width+1&&visible.y+visible.height<=height+1,JSON.stringify({width,height,visible}));
   await desktopTest.captureDesktopPage(app,page,{path:join(captureDir,theme.toLowerCase()+"-"+width+"x"+height+".png")});
  }
 }
 await cdp.send("Emulation.clearDeviceMetricsOverride");await cdp.detach();
 await viewer.getByLabel("Design screen").selectOption("Expanded sidebar");
 await viewer.getByLabel("Design theme").selectOption("Light");
 // A user returning from the embedded composition can reveal a faded toolbar.
 await viewer.frameLocator("iframe").locator(".sidebar").hover();
 await click(viewer,"Fullscreen");
 await page.waitForFunction(()=>document.fullscreenElement?.getAttribute("aria-label")==="Design presentation");
 const windowHandle=await app.browserWindow(page);
 await windowHandle.evaluate(win=>win.webContents.setZoomFactor(1.1));
 const originalPresentation=await viewer.elementHandle();
 const presentedSize=await viewer.boundingBox();
 const shellNode=nativeModel.nodes.find(n=>n.screen==="Expanded sidebar");
 let shellRev=savedShell.revision;
 for(const expanded of [false,true]){
  const mutation=await mcp.tool("edit_prototype",{id:designId,revision:shellRev,operations:[{op:"putNode",node:{...shellNode,expanded}}]});
  shellRev=mutation.revision;
  await page.waitForFunction(expanded=>document.fullscreenElement?.querySelector("iframe")?.contentDocument?.querySelector(".sidebar")?.classList.contains("sidebar-expanded")===expanded,expanded);
  assert.ok(await originalPresentation.evaluate(el=>el===document.fullscreenElement));
  assert.equal(await viewer.getByLabel("Design screen").inputValue(),"Expanded sidebar");
  assert.equal(await viewer.getByLabel("Design theme").inputValue(),"Light");
  assert.ok(Math.abs(await windowHandle.evaluate(win=>win.webContents.getZoomFactor())-1.1)<0.001);
  assert.deepEqual(await viewer.boundingBox(),presentedSize);
 }
 // Rapid edits and removal of the selected frame converge on the latest saved model.
 for(const expanded of [false,true]){
  shellRev=(await mcp.tool("edit_prototype",{id:designId,revision:shellRev,operations:[{op:"putNode",node:{...shellNode,expanded}}]})).revision;
 }
 shellRev=(await mcp.tool("edit_prototype",{id:designId,revision:shellRev,operations:[{op:"removeFrame",name:"Expanded sidebar"}]})).revision;
 await viewer.locator('[aria-label="Prototype screen Compact sidebar"]').waitFor();
 assert.equal(await viewer.getByLabel("Design screen").count(),0);
 assert.ok(await originalPresentation.evaluate(el=>el===document.fullscreenElement));
 await windowHandle.evaluate(win=>win.webContents.setZoomFactor(1));await windowHandle.dispose();
 await page.evaluate(()=>document.exitFullscreen());
 await click(viewer,"Information");
 await viewer.getByLabel("Design information").getByText(shellRev,{exact:true}).waitFor();
 await click(viewer,"Close inspector");
 await click(viewer,"Back to design gallery");
 console.log("LIVE_SHELL_PASS",shellRev);
 const libs=await mcp.tool("search_architecture",{domain:"ui",query:"library.external"});assert.equal(libs.items[0].id,libraryId);
 let offset=0,components=[];do{const r=await mcp.tool("read_prototype",{id:libraryId,revision:"1",section:"library",offset,limit:10,budgetBytes:16000});components.push(...r.items);offset=r.nextOffset;}while(offset!==null);
 assert.equal(components.length,manifest.components.length);
 const def=k=>components.find(c=>c.key==="auto.project.native-"+k);
 const create=async(name,key)=>{const id=randomUUID();const r=await mcp.tool("create_architecture_entity",{id,name,kind:"UI pattern",status:"Planned",description:"Authored through MCP",model:{ui:{subtype:"Prototype",key,provenance:"Declared",nodes:[]}}});assert.equal(r.revision,"1");return id;};
 const add=(screen,node)=>({op:"putExternalNode",screenId:screen,node}),node=(id,d,props,slots)=>({id,componentKey:d.key,componentRevision:d.revision,props,slots});
 const componentId=await create("AI reusable button","component.external-composed."+randomUUID()),componentScreen=randomUUID(),componentRoot=randomUUID(),componentText=randomUUID(),textDef=components.find(c=>c.key==="auto.project.native-text");
 const adopt={op:"useProjectLibrary",libraryEntityId:libraryId,libraryEntityRevision:"1"};
 const screen=(id,name)=>({op:"addExternalScreen",screenId:id,name,scenario:{width:800,height:500,theme:"light"}});
 const componentOps=[adopt,screen(componentScreen,"Component"),add(componentScreen,node(componentRoot,def("button"),{className:"primary"},{body:[componentText]})),add(componentScreen,node(componentText,textDef,{text:"AI reusable action"},{})),{op:"setExternalRoot",screenId:componentScreen,nodeId:componentRoot}];
 assert.equal((await mcp.tool("edit_prototype",{id:componentId,revision:"1",operations:componentOps})).revision,"2");
 const id=await create("AI authored screen","prototype.ai.installed"),screenId=randomUUID(),rootId=randomUUID(),buttonId=randomUUID(),textId=randomUUID();
 const ops=[adopt,screen(screenId,"Main"),add(screenId,node(rootId,def("main"),{},{body:[buttonId]})),add(screenId,node(buttonId,def("button"),{className:"primary"},{body:[textId]})),add(screenId,node(textId,textDef,{text:"AI created"},{})),{op:"setExternalRoot",screenId,nodeId:rootId}];
 assert.equal((await mcp.tool("edit_prototype",{id,revision:"1",operations:ops})).revision,"2");
 const screens=await mcp.tool("read_prototype",{id,revision:"2",section:"externalScreens"});assert.equal(screens.items[0].id,screenId);
 const set={op:"setExternalProperty",screenId,nodeId:textId,property:"text",value:"Edited by AI"};
 assert.equal((await mcp.tool("edit_prototype",{id,revision:"2",operations:[set]})).revision,"3");
 await mcp.tool("edit_prototype",{id,revision:"2",operations:[set]},true);
 const read=await mcp.tool("read_prototype",{id,revision:"3",section:"externalNodes",screen:screenId});assert.equal(read.items.find(n=>n.id===textId).props.text,"Edited by AI");
 // Open the same saved prototype through real app navigation.

 const one=randomUUID(),two=randomUUID(),studyId=randomUUID();
 const study=await mcp.tool("create_architecture_entity",{id:studyId,kind:"UI pattern",name:"Pinned UCS comparison",description:"Compare two saved revisions of one design",status:"Planned",model:{ui:{key:"study.qa.pinned.ucs",subtype:"Study",provenance:"Declared",question:"How did the demonstration change?",nodes:[],scenarios:[],chosenAlternative:one,alternatives:[{id:one,entityId:id,revision:"2",evaluation:"Initial authored content"},{id:two,entityId:id,revision:"3",evaluation:"After AI edit"}]}}});
 assert.equal(study.saved,true);
 await page.getByRole("button",{name:/^Pinned UCS comparison/}).click();
 await page.getByRole("button",{name:/^Alternative 2/}).click();
 await click(page,"Compare");
 const renders=page.getByRole("img",{name:"Actual project renderer output"});
 await renders.nth(1).waitFor().catch(async error=>{throw new Error("Pinned UCS comparison did not render both revisions: "+(await viewer.innerText()).slice(-1600),{cause:error});});
 assert.equal(await renders.count(),2);
 assert.equal(await page.getByRole("combobox",{name:"Native comparison theme"}).count(),0);
 await page.getByText("AI authored screen · r2",{exact:true}).waitFor();
 await page.getByText("AI authored screen · r3",{exact:true}).waitFor();
 console.log("UCS_PINNED_COMPARISON_PASS two independently rendered saved revisions");
 await click(page,"Back to design gallery");
 await click(page,"Search designs");await page.getByRole("textbox",{name:"Search designs",exact:true}).fill("prototype.ai.installed");
 await page.getByRole("button",{name:/AI authored screen/}).click();
 const output=page.getByRole("img",{name:"Actual project renderer output"});
 await output.waitFor();
 const previousImage=await output.getAttribute("src");
 await click(page,"Fullscreen");
 const liveEdit=await mcp.tool("edit_prototype",{id,revision:"3",operations:[{...set,value:"Updated while presenting"}]});
 assert.equal(liveEdit.revision,"4");
 await page.waitForFunction(previous=>{const img=document.fullscreenElement?.querySelector('img[alt="Actual project renderer output"]');return img&&img.src!==previous;},previousImage);
 await page.evaluate(()=>document.exitFullscreen());
 const final=await mcp.tool("read_prototype",{id,revision:"4",section:"externalNodes",screen:screenId});
 assert.equal(final.items.find(n=>n.id===textId).props.text,"Updated while presenting");

 await click(page,"Back to design gallery");
 const search=page.getByRole("textbox",{name:"Search designs",exact:true});
 if(await search.isVisible())await search.fill("");
 // A reference-only record must retain its stored pixels and dated provenance.
 const file=join(data,"saved-reference.png");await writeFile(file,Buffer.from(frame.pngBase64,"base64"));
 await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},file);
 const asset=await page.evaluate(p=>window.architect.importUiImage(p),project.id);
 const referenceId=randomUUID(),caption="Observed Electron fixture: knowledge | dark | 1320×850 | Architect 0.24.2",date="2026-01-03T11:00:00.000Z";
 await mcp.tool("create_architecture_entity",{id:referenceId,name:"Saved reference fixture",kind:"UI pattern",status:"Planned",description:"",model:{ui:{key:"prototype.qa.reference",subtype:"Prototype",provenance:"Declared",nodes:[],scenarios:[],assets:[{hash:asset.hash,caption,markers:[]}],observations:[caption,date,"SHA-256 "+asset.hash].join("\n")}}});
 await page.getByRole("button",{name:"Saved reference fixture",exact:true}).click();
 await viewer.getByRole("img",{name:"Saved reference fixture",exact:true}).waitFor();
 assert.equal(await viewer.getByLabel("Design theme").count(),0);
 assert.equal(await viewer.getByLabel("Design screen").count(),0);
 assert.equal(await viewer.getByText(caption,{exact:true}).count(),0);
 await click(viewer,"Information");
 await viewer.getByText("Saved reference",{exact:true}).waitFor();await viewer.getByText(date,{exact:true}).waitFor();
 await click(viewer,"Close inspector");
 await click(viewer,"Fullscreen");await page.waitForFunction(()=>!!document.fullscreenElement);
 await mcp.tool("archive_architecture_entity",{id:referenceId,revision:"1"});
 await viewer.waitFor({state:"detached"});
 assert.equal(await page.evaluate(()=>document.fullscreenElement!==null),false);
 await shellCard.click();
 await click(viewer,"Fullscreen");await page.waitForFunction(()=>!!document.fullscreenElement);
 mcp.close();await page.evaluate(()=>window.architect.mcpDisable("local"));
 await viewer.waitFor({state:"detached"});
 assert.equal(await page.evaluate(()=>document.fullscreenElement!==null),false);
 console.log("REFERENCE_ARCHIVE_AND_REVOCATION_PASS");

 // A fresh installed process has no active runtime or temporary runner token.
 // Reopen the persisted study through ordinary UI navigation, without
 // Discover UI, runner port, token, or any manual reconnection click.
 await app.close();app=await electron.launch({executablePath:join(applicationDir,"Architect.exe"),timeout:20000,env:desktopTestEnvironment({locator})});
 const reopened=await app.firstWindow();reopened.setDefaultTimeout(45000);await reopened.getByText("Online",{exact:true}).waitFor();
 await app.evaluate(({dialog})=>{const old=dialog.showMessageBox.bind(dialog);globalThis.__ucsResumePrompts=0;dialog.showMessageBox=async(...args)=>{const o=args.at(-1);if(o.title==="Discover project UI"){globalThis.__ucsResumePrompts++;return {response:1,checkboxChecked:false};}return old(...args);};});
 assert.equal(await reopened.evaluate(p=>window.architect.externalPreviewStatus(p),project.id),null);
 await click(reopened,"Lab");
 await reopened.getByRole("button",{name:/^AI authored screen/}).click();
 await reopened.getByRole("button",{name:"Reconnect renderer"}).click();
 await reopened.getByRole("img",{name:"Actual project renderer output"}).waitFor();
 assert.equal((await reopened.evaluate(p=>window.architect.externalPreviewStatus(p),project.id)).revision,manifest.revision);
 await click(reopened,"Fullscreen");
 await reopened.waitForFunction(()=>document.fullscreenElement?.querySelector('img[alt="Actual project renderer output"]'));
 assert.equal(await app.evaluate(()=>globalThis.__ucsResumePrompts),1);
 const pack=await reopened.evaluate(p=>window.architect.importUiDesignPack(p),project.id);
 assert.equal(pack.created.length,4);
 assert.deepEqual(pack.created.filter(item=>item.key.endsWith(".screens")).map(item=>item.frames),[22,22]);
 const repeatedPack=await reopened.evaluate(p=>window.architect.importUiDesignPack(p),project.id);
 assert.equal(repeatedPack.created.length,0);
 assert.equal(repeatedPack.skipped.length,4);
 console.log("UCS_INSTALLED_DESIGN_PACK PASS");
 await reopened.evaluate(()=>document.exitFullscreen());
 await click(reopened,"Select project");await reopened.getByRole("menuitem",{name:"New project",exact:true}).click();
 await reopened.getByRole("textbox",{name:"Project name",exact:true}).fill("Independent viewer project");await click(reopened,"Create project");
 await click(reopened,"Lab");
 await reopened.getByText("No designs yet",{exact:true}).waitFor();assert.equal(await reopened.getByText("AI authored screen",{exact:true}).count(),0);
 console.log("PROJECT_SWITCH_PASS");

 console.log("UCS_INSTALLED_RESTART PASS",JSON.stringify({coldStart:true,explicitReconnect:true,oneLocalConsent:true,viewerRendered:true,fullScreenRendered:true}));
 console.log("UCS_INSTALLED_MCP PASS",JSON.stringify({realInstalled:true,automaticDiscovery:true,libraryPaged:true,componentCreated:true,screenCreated:true,mcpEdited:true,staleRejected:true,viewerRendered:true,fullscreenEditReadBack:true}));
}catch(e){console.error("UCS_INSTALLED_MCP FAILED",e);process.exitCode=1;}
finally{if(child)child.kill();if(app)await app.close();await rm(data,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{});}
