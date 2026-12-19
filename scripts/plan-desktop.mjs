// Exercise the built renderer through the real Rust plan and Work APIs.
// The shell fixture substitutes only unrelated services and the Electron IPC transport.
import {openWorkspace} from "./ui-navigation.mjs";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdir,mkdtemp,rm} from "node:fs/promises";
import {join,resolve,sep} from "node:path";
import {tmpdir} from "node:os";
import {chromium} from "playwright";
import client from "../apps/desktop/core-client.cjs";
import {installFixture} from "./ux-fixture.mjs";

const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-plan-"));
const core=new client.CoreClient(resolve(process.argv[2]||"target/debug/architect-core"),join(data,"project.db"));
const root=resolve("build/renderer");
let browser,page;
try{
 const {id:projectId}=await core.call("project.create",{name:"Timetable"});
 const task=await core.call("work.save",{projectId,requestId:randomUUID(),id:randomUUID(),title:"Persist departures",objective:"Save departures locally",owner:"",status:"Open",priority:"Normal",links:"",nextAction:"",area:""});
 browser=await chromium.launch({headless:true,...(process.env.UX_BROWSER_EXECUTABLE?{executablePath:process.env.UX_BROWSER_EXECUTABLE}:{})});
 page=await browser.newPage({viewport:{width:1180,height:790}});
 page.setDefaultTimeout(7500);
 const errors=[];
 page.on("pageerror",err=>errors.push(err.message));
 await page.route("**/*",route=>{
  const url=new URL(route.request().url());
  const file=resolve(root,"."+url.pathname);
  return url.origin==="http://localhost"&&file.startsWith(root+sep)?route.fulfill({path:file}):route.abort();
 });
 await page.exposeFunction("planCall",(method,params)=>{
  if(method==="project.query"||method==="project.edit")return core.call(method,{...params,projectId,_grant:{transport:"desktop",direction:true,write:true,architecture:true,architectureWrite:true,collaboration:true,plan:true}});
  assert.match(method,/^(execution\.(status|update|result|next)|work\.(list|get|save))$/);
  return core.call(method,{...params,projectId});
 });
 await page.addInitScript(installFixture,{theme:"dark"});
 await page.addInitScript(()=>{
  window.addEventListener("DOMContentLoaded",()=>{
   const fallback=window.architect.call;
   window.architect.call=(method,args)=>/^(project\.(query|edit)|execution\.|work\.(list|get|save)$)/.test(method)?window.planCall(method,args):fallback(method,args);
  },{once:true});
 });
 await page.goto("http://localhost/index.html");
 const button=name=>page.getByRole("button",{name,exact:true});
 const click=name=>button(name).click();
 const field=name=>page.getByLabel(name,{exact:true});
 const save=async()=>{
  await page.locator('[data-architect-id="plan.save"]').click();
  await page.locator('[data-architect-id="plan.save"]').waitFor({state:"detached"});
  await button("Refresh plan").waitFor();
 };
 const summary=()=>core.call("execution.status",{view:"summary",projectId});
 const plan=async()=>{
  const tab=page.getByRole("tab",{name:"Plan",exact:true});
  if(!await tab.isVisible())await click("Overview");
  await tab.click();
 };
 await plan();await click("Create plan");
 await field("Product goal").fill("Offline timetable · Plan a complete journey across multiple networks and keep saved departures available after a restart");
 await field("Delivery target").fill("Windows release");
 await save();
 await click("Scope outcome");
 await field("Title").fill("Daily timetable with offline access to departures across all regional networks");
 await field("Intent").fill("Keep departure times");
 await save();
 await click("Add criterion");
 await field("Observable criterion").fill("Departure survives restart");
 await field("Scope (component, version, environment or dataset)").fill("Local storage");
 await save();
 await click("Increment");
 await field("Title").fill("Storage");
 await field("Usable outcome").fill("Saved data");
 await save();
 await page.locator(".collab-detail").getByRole("button",{name:"Link task",exact:true}).click();
 await field("Existing task").selectOption(task.id);
 await field("Task acceptance").fill("Departures are restored");
 await field("Departure survives restart").check();
 await save();
 const overview=async()=>page.locator(".collab-list").getByRole("button",{name:/Plan overview/}).click();
 await overview();
 await click("Hide plan index");await click("Show plan index");
 await field("Plan section").selectOption("Tasks");
 await field("Plan section").selectOption("");
 if(process.argv[3]){
  await mkdir(process.argv[3],{recursive:true});
  await page.setViewportSize({width:1550,height:940});
  await page.screenshot({path:join(process.argv[3],"draft.png")});
 }
 await click("Adopt scope");await field("Reason").fill("Agreed target");await save();
 assert.equal((await summary()).plan.scopeState,"Active");
 await click("Take next task");await field("Claim ID for resuming").waitFor();
 await click("Report result");await field("Result summary").fill("Saved and reopened the file");await save();
 assert.equal((await core.call("work.get",{id:task.id,projectId})).status,"Done");
 assert.equal((await summary()).completion.complete,false);
 await overview();await click("Select candidate");
 await field("Immutable identity (commit or digest)").fill("build-123");
 await field("Artifact reference").fill("release archive");await save();
 await page.locator(".collab-detail").getByRole("button",{name:/Departure survives restart/}).click();
 await click("Record evidence");await field("Observed behavior").fill("Reopened build 123 and read the same time");
 await field("Reproducible reference").fill("Replay a save, quit and relaunch");await save();
 await overview();await page.getByText("All criteria verified",{exact:true}).waitFor();
 assert.equal((await summary()).completion.complete,true);
 for(const width of [1180,720]){
  await page.setViewportSize({width,height:790});
  const pane=page.getByRole("region",{name:"Plan",exact:true});
  await pane.waitFor();
  assert.ok(await pane.evaluate(el=>[el,...el.querySelectorAll(".collab-detail,.collab-list")].every(node=>node.scrollWidth<=node.clientWidth+2)),"Plan overflows at "+width);
  if(process.argv[3]){await mkdir(process.argv[3],{recursive:true});await page.screenshot({path:join(process.argv[3],"plan-"+width+".png")});}
 }
 await page.evaluate(async()=>{
  const api=window.architect;
  const {items}=await api.call("project.list",{});
  const inactive=await api.mcpStatus("local");
  api.mcpStatus=async mode=>({...inactive,mode,active:true,projectId:items[0].id,collaboration:true,planShared:true,direction:true});
 });
 await openWorkspace(page,"AI context");
 await page.getByRole("tab",{name:"Local connection"}).click();
 await click("Plan and register access");
 for(const width of [1280,720]){
  await page.setViewportSize({width,height:790});
  const editor=page.locator(".access-editor");
  await editor.waitFor();
  const columns=await editor.locator(".grant-group").evaluateAll(groups=>groups.map(g=>g.getBoundingClientRect().x));
  assert.equal(columns.length,2);
  assert.equal(columns[0]===columns[1],width===720);
  assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.ok(await field("Shared register").locator("option").count()>1);
  if(process.argv[3])await page.screenshot({path:join(process.argv[3],"settings-"+width+".png")});
 }
 await page.getByRole("tab",{name:"Project intelligence"}).click();
 await field("Search project model").fill("Persist departures");
 await page.locator(".explorer-index").getByRole("button",{name:/Persist departures/}).click();
 await click("Classification");
 await field("Logical ID").fill("DATA-001");
 await field("Tags (comma separated)").fill("Storage");
 await click("Save classification");
 await page.locator(".explorer-detail").getByText(/DATA-001/).waitFor();
 await click("Engineering");
 await field("Engineering profile").selectOption("risk");
 await field("Probability").fill("3");
 await field("Impact").fill("5");
 if(process.argv[3])await page.screenshot({path:join(process.argv[3],"engineering.png")});
 await click("Save profile");
 await page.getByRole("button",{name:"Engineering · 1"}).waitFor();
 await field("Project view").selectOption("specs");
 await page.locator(".engineering-result").getByText(/Score 15/).first().waitFor();
 await field("Project view").selectOption("health");
 await page.getByText(/Use Check model/).waitFor();
 await core.call("project.edit",{projectId,requestId:crypto.randomUUID(),_grant:{transport:"desktop",write:true,collaboration:true,plan:true},operations:[{op:"classify",id:task.id,revision:"2",domain:"work",specs:{requirement:{acceptance:"Survives restart"}}}]});
 await field("Project view").selectOption("trace");
 await field("Requirements traceability").waitFor();
 await page.locator(".engineering-matrix").getByText("1 / 1").first().waitFor();
 if(process.argv[3])await page.screenshot({path:join(process.argv[3],"trace.png")});
 await field("Project view").selectOption("versions");
 await click("New baseline or proposal");
 await field("Version name").fill("Proof snapshot");
 await click("Capture baseline");
 await page.getByText("Changed items · 0",{exact:true}).first().waitFor();
 await field("Project view").selectOption("detail");
 await click("Explore impact");
 await page.locator(".explorer-detail").getByText("Departure survives restart").first().waitFor();
 for(const width of [1240,720]){
  await page.setViewportSize({width,height:790});
  assert.ok(await page.locator(".project-explorer").evaluate(el=>[el,...el.children].every(n=>n.scrollWidth<=n.clientWidth+2)));
  if(process.argv[3])await page.screenshot({path:join(process.argv[3],"explorer-"+width+".png")});
 }
 await page.locator(".explorer-detail").getByRole("button",{name:/Departure survives restart/}).first().click();
 await page.locator(".explorer-detail").getByRole("heading",{name:"Departure survives restart",exact:true}).waitFor();
 const path=join(data,"review.zip");
 await core.call("review.export",{projectId,path});
 assert.equal((await core.call("review.preview",{projectId,path})).changed,0);
 assert.ok((await core.call("knowledge.zip.preview",{projectId,path})).reviewZip);
 await openWorkspace(page,"Settings");
 const drop=page.getByRole("button",{name:/Import review ZIP/});
 await drop.waitFor();
 await page.evaluate(()=>{
  window.architect.reviewZip=async(action,id,file)=>{window.reviewDrop=[action,file.name];return null};
 });
 const transfer=await page.evaluateHandle(()=>{const t=new DataTransfer();t.items.add(new File(["fixture"],"review.zip",{type:"application/zip"}));return t});
 await drop.dispatchEvent("dragover",{dataTransfer:transfer});
 await drop.dispatchEvent("drop",{dataTransfer:transfer});
 assert.deepEqual(await page.evaluate(()=>window.reviewDrop),["import","review.zip"]);
 assert.deepEqual(errors,[]);
 console.log("PASS Plan renderer and real Core: scope, task attachment, take, delivery, candidate, proof and completion");
}catch(error){
 if(page)console.error((await page.locator(".collab-detail").innerText({timeout:1500}).catch(()=>"")).slice(0,800));
 throw error;
}finally{
 await browser?.close();
 core.stop();
 await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
