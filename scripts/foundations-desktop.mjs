// Exercise the built renderer through the real project design system.
// The shell fixture substitutes only unrelated services and the Electron IPC transport.
import {LocalAccess} from "../apps/desktop/local-access.cjs";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdir,mkdtemp,rm} from "node:fs/promises";
import {join,resolve,sep} from "node:path";
import {tmpdir} from "node:os";
import {chromium} from "playwright";
import client from "../apps/desktop/core-client.cjs";
import {installFixture} from "./ux-fixture.mjs";

const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-style-"));
const core=new client.CoreClient(resolve(process.argv[2]||"target/debug/architect-core"),join(data,"project.db"));
const root=resolve("build/renderer");
let browser,page,grant,mcp;const errors=[];
try{
 const {id:projectId}=await core.call("project.create",{name:"Timetable"});
 const component=randomUUID();
 const specimens=["markdown-editor-layout","record-index-region","design-surface","design-color","design-file","design-download"];
 for(const name of specimens)await core.call("architecture.save",{projectId,id:randomUUID(),name,description:"Fixture",kind:"UI pattern",status:"Planned",model:{ui:{key:"component."+name,subtype:"Component",provenance:"Declared"}}});
 await core.call("architecture.save",{projectId,id:component,name:"Example button",description:"Fixture",kind:"UI pattern",status:"Planned",model:{ui:{key:"component.button",subtype:"Component",provenance:"Declared"}}});
 await core.call("architecture.save",{projectId,id:randomUUID(),name:"Example screen",description:"Fixture",kind:"UI pattern",status:"Planned",model:{ui:{
  key:"prototype.example",subtype:"Prototype",provenance:"Declared",initialScreen:"Concept",
  nodes:[{id:randomUUID(),kind:"Heading",label:"Saved concept preview",value:"",screen:"Concept",targetScreen:"",variant:"secondary",state:"Default"}]
 }}});
 browser=await chromium.launch({headless:true,...(process.env.UX_BROWSER_EXECUTABLE?{executablePath:process.env.UX_BROWSER_EXECUTABLE}:{})});
 page=await browser.newPage({viewport:{width:1440,height:790}});
 page.setDefaultTimeout(7500);
 page.on("pageerror",err=>errors.push(err.message));
 await page.route("**/*",route=>{
  const url=new URL(route.request().url());
  const file=resolve(root,"."+url.pathname);
  return url.origin==="http://localhost"&&file.startsWith(root+sep)?route.fulfill({path:file}):route.abort();
 });
 await page.exposeFunction("foundationCall",(method,params)=>{
  if(method==="project.query"||method==="project.edit")return core.call(method,{...params,projectId,_grant:{transport:"desktop",direction:true,write:true,architecture:true,architectureWrite:true,collaboration:true,plan:true}});
  assert.match(method,/^(architecture\.(list|get|edges))$/);
  return core.call(method,{...params,projectId});
 });
 await page.addInitScript(installFixture,{theme:"dark"});
 await page.addInitScript(()=>{
  window.addEventListener("DOMContentLoaded",()=>{
   const fallback=window.architect.call;
   const listeners=new Set();
   window.architect.onArchitectureChanged=fn=>{listeners.add(fn);return()=>listeners.delete(fn);};
   window.notifyDesign=event=>listeners.forEach(fn=>fn({...event,projectId:"00000000-0000-4000-8000-000000000001"}));
   window.architect.call=(method,args)=>/^(project\.(query|edit)|architecture\.(list|get|edges)$)/.test(method)?window.foundationCall(method,args):fallback(method,args);
  },{once:true});
 });
 await page.goto("http://localhost/index.html");
 const click=name=>page.getByRole("button",{name,exact:true}).first().click();
 await page.getByRole("button",{name:"Lab",exact:true}).click();
 const tab=name=>page.getByRole("tab",{name,exact:true}).click();
 await tab("Foundations");
 const field=name=>page.getByLabel(name,{exact:true});
 const section=name=>page.locator(".fd-nav").getByRole("button",{name,exact:true}).click();
 const snap=async name=>{if(process.argv[3]){await mkdir(process.argv[3],{recursive:true});await page.screenshot({path:join(process.argv[3],name+".png")});}};
 await field("Design principles").fill("Simple surfaces with visible actions");
 await section("Colors");
 await field("Active theme").selectOption("Light");
 await field("brand").fill("#8034cd");

 await page.waitForFunction(()=>getComputedStyle(document.querySelector(".fd-card .wb-button[data-variant=primary]")).backgroundColor==="rgb(128, 52, 205)",null,{timeout:3000});
 await snap("colors");
 await field("Compare styles").selectOption("Before / After");
 assert.equal(await page.locator(".fd-card").count(),2);
 await field("Compare styles").selectOption("Preview");
 await field("Preview target").selectOption(component);
 await page.locator(".native-specimen-canvas").first().waitFor();
 assert.equal(await page.locator(".native-specimen-canvas").first().evaluate(e=>getComputedStyle(e).getPropertyValue("--color-accent").trim()),"#8034cd");
 await field("Preview target").selectOption("");
 await section("Typography");
 await click("Local font files");await click("Generate type scale");
 await page.waitForTimeout(300);
 await page.locator(".fd-editor").evaluate(el=>el.parentElement.scrollTop=0);
 await snap("typography");
 assert.equal(await field("Local font family").evaluate(el=>getComputedStyle(el).borderTopColor),"rgba(0, 0, 0, 0)");
 const index=await page.locator(".fd-page>.spatial-index").boundingBox();
 const body=await page.locator(".ar-page-body:has(>.fd-page)").boundingBox();
 assert.equal(index.x,body.x);
 const headers=await page.locator(".fd-page>.spatial-index>.spatial-header,.fd-page>.spatial-detail>.spatial-header").evaluateAll(els=>els.map(el=>el.offsetHeight));
 assert.equal(headers[0],headers[1]);
 const base=await field("Base size (px)").boundingBox(),ratio=await field("Ratio").boundingBox();
 assert.equal(base.y,ratio.y);
 await click("Hide foundations index");await click("Show foundations index");
 await click("Create system");
 await page.getByText("Revision 1",{exact:true}).first().waitFor();
 await section("Themes");
 await field("Theme name").fill("Sunrise");
 await click("Create theme");
 await section("Variables");
 await field("Filter foundations").fill("brand");
 await click("Configure brand");
 await field("Rename brand").fill("brand.main");
 await click("Rename");
 await page.getByLabel("brand.main",{exact:true}).waitFor();
 await click("Save");
 await page.getByText("Revision 2",{exact:true}).first().waitFor();
 await section("Audit");
 await page.getByText(/Normal text/).first().waitFor();
 await field("Audit category").selectOption("Accessibility");
 assert.equal(await page.getByText(/Normal text/).count(),7);
 await snap("audit");
 await page.getByRole("button",{name:/color.text \/ color.background/}).first().click();
 assert.equal(await field("Filter foundations").inputValue(),"color.text");
 await section("Versions");
 await page.getByRole("button",{name:/Revision 1 ·/}).first().click();
 await page.getByText(/Preview updated/).waitFor();
 await click("Discard");await click("Confirm discard");
 await section("Import & export");
 await field("File format").selectOption("markdown");await click("Generate documentation");
 assert.match(await field("Export preview").inputValue(),/brand\.main/);
 await page.setViewportSize({width:720,height:790});await click("Show foundations index");await section("Direction");
 await snap("direction");
 const style=await field("Design principles").evaluate(el=>[getComputedStyle(el).resize,getComputedStyle(el).borderTopColor]);
 assert.deepEqual(style,["none","rgba(0, 0, 0, 0)"]);
 assert.ok(await page.locator(".fd-page").evaluate(el=>[el,...el.querySelectorAll(".fd-main,.fd-editor,.fd-preview")].every(e=>e.scrollWidth<=e.clientWidth+2)));
 await page.setViewportSize({width:1280,height:840});
 await tab("Library");
 await page.getByRole("button",{name:/Example button/}).first().click();
 await field("Specimen theme").selectOption("light");
 await page.waitForFunction(()=>getComputedStyle(document.querySelector(".lab-showcase .wb-button[data-variant=primary]")).backgroundColor==="rgb(128, 52, 205)");
 await snap("library");
 const bridge=resolve(process.argv[2]||"target/debug/architect-core","../architect-mcp"+(process.platform==="win32"?".exe":""));
 const events=[];
 grant=new LocalAccess(core,data,bridge,()=>{},event=>events.push(event),"remote");
 await grant.enable(projectId,true,{architectureShared:true,architectureWrite:true,remoteAcknowledged:true});
 mcp=openPrototypeMcp(bridge,grant.path);
 await mcp.start();await mcp.call("project_overview",{});
 const query=(profile,extra={})=>mcp.call("project_query",{view:"foundations",profile,budgetBytes:32768,...extra});
 const summary=await query("summary");
 let offset=0;const tokens={};
 do{
  const result=await query("tokens",{detail:true,offset,limit:40});
  for(const entry of result.items)tokens[entry.name]=entry.token;
  offset=result.nextOffset;
 }while(offset!=null);
 assert.equal(Object.keys(tokens).length,summary.variables);
 const change=async patch=>{
  const {revision,id}=await query("summary");
  await mcp.call("project_edit",{requestId:randomUUID(),operations:[{op:"foundation.update",id,revision,...patch}]});
  const event=events.shift();assert.equal(event.type,"architecture");assert.equal(event.id,id);
  await page.evaluate(e=>window.notifyDesign(e),event);
 };
 for(const t of Object.values(tokens))t.description="Remote "+t.category;
 tokens["type.h2.size"].values.Sunrise="31";
 tokens["radius.medium"].values.Light="13";
 tokens["brand.main"].values.Light="#117799";
 tokens["brand.main"].values.Sunrise="#117799";
 await change({tokens,direction:{ai:"Remote style guide"}});
 assert.equal((await query("tokens",{detail:true,limit:1})).items[0].token.description.startsWith("Remote "),true);
 await page.waitForFunction(()=>getComputedStyle(document.querySelector(".lab-showcase .wb-button[data-variant=primary]")).backgroundColor==="rgb(17, 119, 153)");
 assert.equal(await page.locator(".lab-showcase .wb-button[data-variant=primary]").first().evaluate(el=>getComputedStyle(el).borderTopLeftRadius),"13px");
 console.log("Remote MCP updated",summary.variables,"tokens and Library");

 for(const name of specimens){
  await field("Search Lab").fill("component."+name);
  await page.locator(".lab-library-groups").getByRole("button",{name,exact:true}).click();
  await page.locator('[data-native-component="component.'+name+'"]').waitFor();
 }
 await field("Search Lab").fill("");
 await tab("Designs");
 await page.getByRole("button",{name:/^Example screen/}).first().click();
 await page.getByRole("heading",{name:"Saved concept preview"}).first().waitFor();
 await field("Design theme").selectOption("Sunrise");
 await page.waitForFunction(()=>getComputedStyle(document.querySelector(".studio-frame")).getPropertyValue("--color-accent").trim()==="#117799");
 const heading=page.getByRole("heading",{name:"Saved concept preview"}).first();
 assert.equal(await heading.evaluate(el=>getComputedStyle(el).fontSize),"31px");
 await change({overrides:{[(await core.call("architecture.list",{projectId,domain:"ui",subtype:"Prototype"})).items[0].id]:{"color.accent":"#226633"}}});
 await page.waitForFunction(()=>getComputedStyle(document.querySelector(".studio-frame")).getPropertyValue("--color-accent").trim()==="#226633");
 await snap("design");
 assert.deepEqual(errors,[]);
 console.log("PASS Foundations · project styles, light and dark, preview, versions, exports, Library and Designs");
}catch(error){
 console.error(errors);
 await page?.screenshot({path:join(process.argv[3]||data,"failure.png")}).catch(()=>{});
 throw error;
}finally{
 await mcp?.close();grant?.disable();
 await browser?.close();
 core.stop();
 await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
