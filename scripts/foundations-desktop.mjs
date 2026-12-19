// Exercise the built renderer through the real project design system.
// The shell fixture substitutes only unrelated services and the Electron IPC transport.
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
let browser,page;const errors=[];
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
 await snap("typography");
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
 await page.setViewportSize({width:720,height:790});await field("Foundations section").selectOption("Direction");
 await snap("direction");
 assert.ok(await page.locator(".fd-page").evaluate(el=>[el,...el.querySelectorAll(".fd-main,.fd-editor,.fd-preview")].every(e=>e.scrollWidth<=e.clientWidth+2)));
 await page.setViewportSize({width:1280,height:840});
 await tab("Library");
 await page.getByRole("button",{name:/Example button/}).first().click();
 await field("Specimen theme").selectOption("light");
 await page.waitForFunction(()=>getComputedStyle(document.querySelector(".lab-showcase .wb-button[data-variant=primary]")).backgroundColor==="rgb(128, 52, 205)");
 await snap("library");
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
 await page.waitForFunction(()=>getComputedStyle(document.querySelector(".studio-frame")).getPropertyValue("--color-accent").trim()==="#8034cd");
 await snap("design");
 assert.deepEqual(errors,[]);
 console.log("PASS Foundations · project styles, light and dark, preview, versions, exports, Library and Designs");
}catch(error){
 console.error(errors);
 await page?.screenshot({path:join(process.argv[3]||data,"failure.png")}).catch(()=>{});
 throw error;
}finally{
 await browser?.close();
 core.stop();
 await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
