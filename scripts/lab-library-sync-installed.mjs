// Fast real installed acceptance of coordinated source imports. Use isolated
// project/storage and the same grant, renderer and Lab as the desktop user.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {once} from "node:events";
import {_electron as electron} from "playwright";
import storage from "../apps/desktop/storage.cjs";
import desktop from "./desktop-test.cjs";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";

const installation=resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked");
const temp=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-library-installed-"));
const config=storage.ensureDirs(storage.defaults(join(temp,"Storage")));
const locator=join(temp,"Architect.storage.json");
storage.saveConfig(locator,config,{create:true});
let app,page,client;
try{
 app=await electron.launch({executablePath:join(installation,"Architect.exe"),env:desktop.desktopTestEnvironment({locator}),timeout:20000});
 page=await app.firstWindow();page.setDefaultTimeout(10000);
 await page.getByText("Online",{exact:true}).waitFor();
 const click=name=>page.getByRole("button",{name,exact:true}).click();
 await click("Select project");await page.getByRole("menuitem",{name:"New project",exact:true}).click();
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Library lifecycle fixture");await click("Create project");
 const project=await page.evaluate(async()=>(await window.architect.call("project.list",{})).items.find(p=>p.name==="Library lifecycle fixture"));
 assert.ok(project?.id);
 await click("Lab");
 const grant=await page.evaluate(p=>window.architect.mcpEnable(p,false,{architectureShared:true,architectureWrite:true,uiLab:true},"local"),project.id);
 client=openPrototypeMcp(join(installation,"resources/core/architect-mcp.exe"),grant.configPath);
 await client.start();
 const library=randomUUID(),consumers=[randomUUID(),randomUUID()],libraryName="Shared controls lifecycle fixture";
 const manifest={kind:"web-static",entry:"index.html",viewport:"responsive",component:{autoUpdateConsumers:true}};
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><title>Shared controls</title><body><main><h1 data-architect-id="label">Loading</h1></main><script src="./widget.js"></script></body></html>';
 const widget=label=>'document.querySelector("[data-architect-id=label]").textContent='+JSON.stringify(label)+';';
 const edit=(id,revision,more)=>client.call("edit_prototype_source",{id,...(revision?{revision}:{}),requestId:randomUUID(),...more});
 await edit(library,null,{name:libraryName,key:"component.qa.library-lifecycle",manifest,operations:[{op:"put",path:"index.html",text:html},{op:"put",path:"widget.js",text:widget("Original")}]});
 for(const [index,id] of consumers.entries()){
  await edit(id,null,{name:"Section "+index,key:"prototype.qa.library-section-"+index,manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},operations:[{op:"put",path:"index.html",text:html.replace("./widget.js","./shared/widget.js")},{op:"import",fromId:library,fromRevision:"1",into:"shared"}]});
 }
 const capture=async(id,revision,label)=>{
  const result=await client.call("ui_source_preview",{id,revision,operation:"inspect",theme:"dark",viewport:"850x580",element:{anchor:"label"}});
  assert.equal(result.conditions.readiness.status,"settled");assert.equal(result.element.status,"found");assert.equal(result.element.text,label);
 };
 await capture(consumers[0],"1","Original");
 const second=await edit(library,"1",{operations:[{op:"put",path:"widget.js",text:widget("Automatic")}]});
 assert.equal(second.updatedConsumerCount,2);
 for(const id of consumers)await capture(id,"2","Automatic");
 await capture(consumers[0],"1","Original");
 console.log("LIBRARY_INSTALLED_AUTO_PASS both consumers rendered the new library and historical source still renders");
 await edit(library,"2",{manifest:{...manifest,component:{autoUpdateConsumers:false}},syncConsumers:false,operations:[{op:"put",path:"widget.js",text:widget("Coordinated")}]});
 await capture(consumers[0],"2","Automatic");
 await page.getByRole("tab",{name:"Design library",exact:true}).click();
 await page.locator(".lab-library-shared").waitFor();
 const showIndex=page.getByRole("button",{name:"Show library index",exact:true});if(await showIndex.isVisible())await showIndex.click();
 await page.getByRole("textbox",{name:"Search Lab",exact:true}).fill(libraryName);
 await page.locator(".lab-library-groups").getByRole("button",{name:libraryName,exact:true}).click();
 const viewer=page.getByLabel("Design presentation",{exact:true});
 // The auto-hiding toolbar reveals on keyboard focus, even in a passive
 // hidden runner. Exercise its real accessible action rather than clicking
 // through the sleeping toolbar's pointer-events:none layer.
 const info=viewer.getByRole("button",{name:"Information",exact:true});
 await info.focus();await info.press("Enter");
 await viewer.getByLabel("Design information",{exact:true}).waitFor();
 const update=viewer.getByRole("button",{name:"Update dependent designs",exact:true});
 await desktop.confirmRendererAction(page,()=>update.click(),true,/Update all dependent designs/);
 await viewer.getByText("2 dependent designs updated",{exact:true}).waitFor();
 for(const id of consumers)await capture(id,"3","Coordinated");
 const toggle=viewer.getByRole("button",{name:"Automatic updates: Off",exact:true});
 await desktop.confirmRendererAction(page,()=>toggle.click(),true,/Automatically update dependent designs/);
 await viewer.getByRole("button",{name:"Automatic updates: On",exact:true}).waitFor();
 assert.equal((await client.call("read_prototype_source",{id:library,limit:1})).manifest.component.autoUpdateConsumers,true);
 console.log("LIBRARY_INSTALLED_MANUAL_PASS actual Design Library controls, both rendered consumers, persistent opt-in");
 // Real shared-shell and screen templates, with different local chrome props.
 const shell=randomUUID(),sectionA=randomUUID(),sectionB=randomUUID();
 await edit(shell,null,{template:"shared-shell"});
 await edit(sectionA,null,{template:"shared-screen"});
 await edit(sectionB,null,{template:"shared-screen"});
 const localSource=await client.call("read_prototype_source",{id:sectionB,path:"src/screen.tsx"});
 const override=localSource.text.replace("ShellOverrides={}","ShellOverrides={tabHeight:48}");
 assert.notEqual(override,localSource.text);
 await edit(sectionB,"1",{operations:[{op:"put",path:"src/screen.tsx",text:override}]});
 const measure=async(id,revision)=>{
  const result=await client.call("ui_source_preview",{id,revision,operation:"inspect",theme:"dark",viewport:"1320x850",element:{anchor:"shell-tabs"}});
  assert.equal(result.conditions.readiness.status,"settled");assert.equal(result.element.status,"found");
  return result.element.rect.height;
 };
 const beforeA=await measure(sectionA,"1"),beforeB=await measure(sectionB,"2");
 assert.ok(beforeB>beforeA,"Local tab height should affect only the second screen");
 const css=await client.call("read_prototype_source",{id:shell,path:"styles/shared-shell.css"});
 const nextCss=css.text.replace("--shell-tab-height:38px","--shell-tab-height:44px");
 assert.notEqual(css.text,nextCss);
 const shellUpdate=await edit(shell,"1",{operations:[{op:"put",path:"styles/shared-shell.css",text:nextCss}]});
 assert.equal(shellUpdate.updatedConsumerCount,2);
 assert.ok(await measure(sectionA,"2")>beforeA);
 assert.equal(await measure(sectionB,"3"),beforeB);
 assert.equal(await measure(sectionA,"1"),beforeA);
 const ownership=await client.call("resolve_prototype_element",{reference:"architect:element/"+sectionA+"/shell-tabs?r=2"});
 assert.equal(ownership.sourceOwner.id,shell);assert.equal(ownership.sourceOwner.locked,true);
 assert.equal((await client.raw("edit_prototype_source",{id:sectionA,revision:"2",requestId:randomUUID(),
  operations:[{op:"put",path:"shared/shell/styles/shared-shell.css",text:"invalid"}]})).isError,true);
 assert.equal((await client.call("read_prototype_source",{id:sectionB,path:"src/screen.tsx"})).text,override);
 console.log("SHARED_SHELL_INSTALLED_PASS real two-screen composition, local override, owner reference, locked edit rejection and historical rendering");
 const history=randomUUID();
 await edit(history,null,{name:"Retention fixture",key:"prototype.qa.retention",manifest:{kind:"web-static",entry:"index.html"},operations:[{op:"put",path:"index.html",text:"Revision 1"}]});
 for(let r=1;r<24;r++)await edit(history,String(r),{operations:[{op:"put",path:"index.html",text:"Revision "+(r+1)}]});
 assert.equal((await client.call("read_prototype_source",{id:history,revision:"1",path:"index.html"})).text,"Revision 1");
 assert.equal((await client.raw("read_prototype_source",{id:history,revision:"2",path:"index.html"})).isError,true);
 assert.equal((await client.call("read_prototype_source",{id:history,revision:"24",path:"index.html"})).text,"Revision 24");
 const revisions=await page.evaluate(async({projectId,id})=>{
  const all=[];let offset=0;
  do{const p=await window.architect.call("architecture.history",{projectId,id,entityType:"entity",limit:10,offset});all.push(...p.items.map(x=>x.revision));offset=p.nextOffset;}while(offset!==null);
  return all;
 },{projectId:project.id,id:history});
 assert.equal(revisions.length,21);
 console.log("LIBRARY_INSTALLED_RETENTION_PASS 20 recent source snapshots + first baseline, old unreferenced revisions unavailable");
 await client.close();client=null;
 const child=app.process();
 const exited=once(child,"exit",{signal:AbortSignal.timeout(10000)});
 const request=page.evaluate(()=>window.architect.windowAction("close")).catch(e=>{if(!/closed|destroyed/i.test(String(e)))throw e;});
 const [[code,signal]]=await Promise.all([exited,request]);assert.equal(code,0);assert.equal(signal,null);
 app=null;
 console.log("LIBRARY_INSTALLED_PASS real installed Electron and MCP lifecycle");
}catch(error){console.error("LIBRARY_INSTALLED_FAILED",error);process.exitCode=1;}
finally{try{if(client)await client.close();if(app)await app.close();}finally{await rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:200});}}
