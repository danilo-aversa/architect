// Launch the real main process, preload and built renderer against a disposable project.
import {strict as assert} from "node:assert";
import {mkdtemp,mkdir,cp,readdir,writeFile,rm} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {createServer} from "node:net";
import {_electron as electron} from "playwright";
import storage from "../apps/desktop/storage.cjs";
import desktop from "./desktop-test.cjs";
if(process.env.ARCHITECT_TEST_WINDOW_MODE!=="background")throw Error("Use the background desktop harness");
const temp=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-runtime-desktop-"));
const stage=await mkdtemp(resolve(".runtime-stage-"));
let app,page,activeUrl;
try{
 const config=storage.ensureDirs(storage.defaults(join(temp,"Storage")));
 const locator=join(temp,"Architect.storage.json");storage.saveConfig(locator,config,{create:true});
 const root=join(temp,"repo");await mkdir(root);
 await writeFile(join(root,"index.html"),'<!doctype html><button id="ready" data-architect-component="component.confirm">Runtime online</button>');
 await mkdir(join(stage,"apps/desktop"),{recursive:true});
 for(const name of await readdir("apps/desktop")){
  if(name.endsWith(".cjs"))await cp(join("apps/desktop",name),join(stage,"apps/desktop",name));
 }
 await cp("build/renderer",join(stage,"build/renderer"),{recursive:true});
 await cp("package.json",join(stage,"package.json"));
 for(const name of ["architect-core","architect-mcp"]){
  const filename=name+(process.platform==="win32"?".exe":"");
  await cp(join("target/debug",filename),join(stage,"target/release",filename));
 }
 app=await electron.launch({args:[stage],env:desktop.desktopTestEnvironment({locator}),timeout:25000});
 page=await app.firstWindow();page.setDefaultTimeout(12000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.getByText("Online",{exact:true}).waitFor();
 const click=name=>page.getByRole("button",{name,exact:true}).first().click();
 await click("Select project");await page.getByRole("menuitem",{name:"New project",exact:true}).click();
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Runtime QA");await click("Create project");
 await page.getByText("Runtime QA",{exact:true}).first().waitFor();
 const p=await page.evaluate(async root=>{
  const item=(await window.architect.call("project.list")).items[0];
  await window.architect.call("project.update",{projectId:item.id,name:item.name,root});
  return item.id;
 },root);
 await page.evaluate(projectId=>window.architect.call("architecture.save",{projectId,id:crypto.randomUUID(),name:"Runtime confirmation",description:"Fixture",kind:"UI pattern",status:"Planned",model:{ui:{key:"component.confirm",subtype:"Component",provenance:"Declared"}}}),p);
 const call=(action,args)=>page.evaluate(([id,a,v])=>window.architect.runtime(id,a,v),[p,action,args]);
 await click("Settings");
 await click("MCP diagnostics");
 await page.getByText(/lab_runtime available/).waitFor();
 const access=page.getByRole("switch",{name:"Local MCP access"});
 await access.click();await page.waitForFunction(async p=>(await window.architect.runtime(p,"status")).permissions.local,p);
 await access.click();await page.waitForFunction(async p=>!(await window.architect.runtime(p,"status")).permissions.local,p);
 await click("Profiles and sessions");
 await page.getByRole("button",{name:"Import profile or scenario"}).waitFor();
 await click("Lab");await page.getByRole("tab",{name:"Runtime",exact:true}).click();
 assert.equal(await page.getByRole("button",{name:/Discover profiles|New profile|Runtime access/i}).count(),0);
 const profile=(await call("discover")).find(v=>v.id==="static");
 const srv=createServer();await new Promise(r=>srv.listen(0,"127.0.0.1",r));
 profile.services[0].port=srv.address().port;profile.url="http://127.0.0.1:"+srv.address().port;
 await new Promise(r=>srv.close(r));await call("save",{profile});
 await click("Start runtime");
 for(let i=0;i<100;i++){
  const s=await call("status");
  if(!s.starting&&s.instances.length===1)break;
  if(i===99)throw Error(JSON.stringify(s.logs.slice(-5)));
  await new Promise(r=>setTimeout(r,150));
 }
 assert.equal((await call("inspect",{selector:"#ready"})).text,"Runtime online");
 await click("Open inspector");
 await page.getByLabel("Diagnostic tool").selectOption("inspect");
 await page.getByLabel("CSS selector").fill("#ready");
 await page.locator(".rt-inspector").getByRole("button",{name:"Refresh"}).click();
 await click("Open in Library");
 await page.getByRole("tab",{name:"Library",selected:true,exact:true}).waitFor();
 await page.getByText("Runtime confirmation",{exact:true}).first().waitFor();
 await page.getByRole("tab",{name:"Runtime",exact:true}).click();
 await click("Stop runtime");
 await page.getByRole("button",{name:"Start runtime",exact:true}).first().waitFor();
 assert.equal((await call("status")).running,false);
 await page.getByRole("tab",{name:"Library",exact:true}).click();
 assert.deepEqual(errors,[]);
 await call("start",{profileId:profile.id});activeUrl=profile.url;
 await page.getByRole("tab",{name:"Runtime",exact:true}).click();
 await page.getByRole("button",{name:"Stop runtime",exact:true}).waitFor();
 console.log("PASS Architect main, preload, real project discovery, Runtime UI, start, inspector, stop and navigation");
}catch(e){
 console.error(await page?.locator("body").innerText().then(s=>s.slice(-800)).catch(()=>""));throw e;
}finally{
 if(app){
  const guard=setTimeout(()=>{if(app.process().exitCode===null)app.process().kill();process.exitCode=1;console.error("Desktop shutdown timeout");},15000);
  try{await app.close();}finally{clearTimeout(guard);}
 }
 if(activeUrl){
  await assert.rejects(fetch(activeUrl,{signal:AbortSignal.timeout(3000)}));
  console.log("PASS quitting Architect closes the active runtime service");
 }
 for(const path of [stage,temp])await rm(path,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}