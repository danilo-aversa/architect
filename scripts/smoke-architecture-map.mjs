// Targeted integrated smoke for the isolated Architecture Map branch.
import {_electron as electron} from "playwright";
import desktopTest from "./desktop-test.cjs";
const {desktopTestEnvironment}=desktopTest;
import {mkdtemp,rm,mkdir,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import assert from "node:assert/strict";
import storageApi from "../apps/desktop/storage.cjs";
const dir=resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked");
const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-map-native-"));
const output=resolve("artifacts/architecture-map");await mkdir(output,{recursive:true});
const locator=join(data,"Architect.storage.json");
const cfg=storageApi.ensureDirs(storageApi.defaults(join(data,"Storage")));
storageApi.saveConfig(locator,cfg,{create:true});
let app,page,client;
const findings=[],errors=[];
const click=name=>page.getByRole("button",{name,exact:true}).click();
const call=(method,args)=>page.evaluate(({method,args})=>window.architect.call(method,args),{method,args});
const count=(n,e,h=0)=>page.getByText((n-h)+"/"+n+" entities · "+e+" links"+(h?" · "+h+" hidden":""),{exact:true}).waitFor();
const graph=()=>page.getByRole("region",{name:"Architecture graph canvas"});
const node=name=>graph().getByRole("button",{name:new RegExp("^"+name+" · ")});
const readMap=p=>call("architecture.map",{projectId:p,limit:256});
const waitStable=()=>page.waitForFunction(()=>{const b=document.querySelector('button[aria-label="Map layout"]');return b&&!b.disabled;});
async function start(){
 app=await electron.launch({executablePath:join(dir,"Architect.exe"),timeout:20000,env:desktopTestEnvironment({locator})});
 page=await app.firstWindow();page.setDefaultTimeout(15000);
 page.on("pageerror",e=>errors.push(String(e)));page.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
 await page.getByText("Online",{exact:true}).waitFor();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1320,850));
}
async function project(name){
 await click("Select project");
 await page.getByRole("menuitem",{name:"New project",exact:true}).click();
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill(name);
 await click("Create project");
 await page.getByText(name,{exact:true}).first().waitFor();
 const list=await call("project.list",{limit:40});return list.items.find(p=>p.name===name).id;
}
async function editMap(){
 const edit=page.getByRole("button",{name:"Edit map",exact:true});
 await edit.or(page.getByRole("button",{name:"Explore map",exact:true})).waitFor();
 if(await edit.isVisible())await edit.click();
}
function passed(name){findings.push(name);console.log("MAP_NATIVE PASS "+name);}
try{
 await start();const p=await project("Map integration fixture");
 const parent=randomUUID(),child=randomUUID(),containment=randomUUID();
 for(const [id,name] of [[parent,"Map parent"],[child,"Map child"]])await call("architecture.save",{projectId:p,id,name,kind:"Component",status:"Implemented",description:"Isolated map test",model:{}});
 await call("architecture.edge.create",{projectId:p,id:containment,fromId:parent,targetId:child,targetKind:"entity",relation:"contains",rationale:"Containment fixture"});
 await click("Architecture");await graph().waitFor();await count(2,1,1);await editMap();await count(2,1);await node("Map parent").waitFor();await node("Map child").waitFor();
 await desktopTest.captureDesktopPage(app,page,{path:join(output,"01-global-map.png")});
 passed("real project entities and directed edge rendered from SQLite over IPC");
 await node("Map parent").click();await click("Collapse group");await count(2,1,1);
 let map=await readMap(p);assert.equal(map.nodes.find(n=>n.id===parent).collapsed,true);assert.equal(await node("Map child").count(),0);
 await click("Expand group");await count(2,1);await node("Map child").waitFor();
 passed("containment collapse and expand persisted");
 await node("Map parent").click();await node("Map child").click({modifiers:["Control"]});await page.getByText("2 selected",{exact:true}).waitFor();
 await click("Connect nodes");let modal=page.getByRole("dialog",{name:"Connect map nodes",exact:true});await modal.waitFor();
 await modal.getByRole("combobox",{name:"Map link type"}).selectOption("uses");
 await modal.getByRole("textbox",{name:"Map link rationale"}).fill("Native direct link");
 await modal.getByRole("button",{name:"Save relationship",exact:true}).click();await count(2,2);
 map=await readMap(p);const edge=map.edges.find(e=>e.relation==="uses");assert.ok(edge);assert.equal(edge.fromId,parent);assert.equal(edge.targetId,child);
 await click("Edit relationship");modal=page.getByRole("dialog",{name:"Edit map relationship",exact:true});await modal.waitFor();
 await modal.getByRole("combobox",{name:"Map link type"}).selectOption("depends-on");
 await modal.getByRole("textbox",{name:"Map link rationale"}).fill("Native revised link");
 await modal.getByRole("button",{name:"Save relationship",exact:true}).click();await modal.waitFor({state:"hidden"});await count(2,2);
 const edited=await call("architecture.map.edge.get",{projectId:p,id:edge.id});assert.equal(edited.relation,"depends-on");assert.equal(edited.revision,"2");assert.equal(edited.rationale,"Native revised link");
 await click("Edit relationship");await modal.waitFor();await desktopTest.confirmDesktopAction(page,()=>modal.getByRole("button",{name:"Archive relationship",exact:true}).click(),true,/Archive this relationship/);await count(2,1);
 assert.equal((await readMap(p)).edges.some(e=>e.id===edge.id),false);
 passed("two-node selection, direct creation, revision edit and non-destructive archive");
 await click("Clear selection");await node("Map child").click();await click("Map layout");await page.getByRole("menuitem",{name:"Snap to grid",exact:true}).click();
 map=await readMap(p);const previous=map.nodes.find(n=>n.id===child),oldRev=Number(map.layoutRevision);
 const box=await node("Map child").boundingBox();assert.ok(box);
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+50,box.y+box.height/2+64,{steps:10});
 assert.equal(Number((await readMap(p)).layoutRevision),oldRev,"Pointer moves must not persist intermediate positions");
 await page.mouse.up();
 await page.waitForFunction(async({p,oldRev})=>Number((await window.architect.call("architecture.map",{projectId:p})).layoutRevision)===oldRev+1,{p,oldRev});
 await count(2,1);await waitStable();
 map=await readMap(p);const moved=map.nodes.find(n=>n.id===child);assert.equal(moved.manual,true);assert.equal(moved.x%16,0);assert.equal(moved.y%16,0);assert.notDeepEqual([moved.x,moved.y],[previous.x,previous.y]);assert.equal(moved.revision,previous.revision);
 passed("live drag, snap and one atomic saved position without changing authored revision");
 await click("New map node");modal=page.getByRole("dialog",{name:"New map entity",exact:true});await modal.waitFor();await modal.getByRole("textbox",{name:"Map entity name"}).fill("Map direct component");
 await modal.getByRole("button",{name:"Create entity",exact:true}).click();await count(3,1);
 const direct=(await readMap(p)).nodes.find(n=>n.name==="Map direct component");assert.ok(direct?.manual);assert.equal(direct.revision,"1");
 await desktopTest.confirmDesktopAction(page,()=>click("Archive map entity"),true,/Archive this entity/);await count(2,1);assert.equal((await readMap(p)).nodes.some(n=>n.id===direct.id),false);
 passed("atomic direct node creation at map position and archival");
 await node("Map parent").click();await click("Collapse group");await count(2,1,1);
 await app.close();app=undefined;await start();await click("Architecture");await editMap();await count(2,1,1);
 const restored=await readMap(p);assert.equal(restored.nodes.find(n=>n.id===parent).collapsed,true);assert.equal(restored.nodes.find(n=>n.id===child).x,moved.x);assert.equal(restored.nodes.find(n=>n.id===child).y,moved.y);
 await node("Map parent").click();await click("Expand group");await count(2,1);
 passed("real desktop restart restores manual positions and collapsed groups");
 const grant=await page.evaluate(p=>window.architect.mcpEnable(p,false,{architectureShared:true,architectureWrite:true,collaboration:false,registerId:null,registerWrite:false},"local"),p);
 assert.equal(grant.active,true);assert.equal(grant.projectId,p);
 client=spawn(join(dir,"resources","core","architect-mcp.exe"),["--config",grant.configPath],{stdio:["pipe","pipe","pipe"],windowsHide:true});
 client.stderr.on("data",()=>{});
 const lines=createInterface({input:client.stdout}),pending=new Map();let seq=0;
 lines.on("line",line=>{const v=JSON.parse(line),entry=pending.get(v.id);if(entry){clearTimeout(entry.timer);pending.delete(v.id);entry.resolve(v);}});
 function request(method,params={}){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error("MCP timeout "+method));},15000);pending.set(id,{timer,resolve});client.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");});}
 assert.ok((await request("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"map-native-smoke",version:"1"}})).result);
 client.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
 const overview=await request("tools/call",{name:"project_overview",arguments:{}});assert.equal(JSON.parse(overview.result.content[0].text).projectId,p);
 const live=randomUUID(),created=await request("tools/call",{name:"create_architecture_entity",arguments:{id:live,name:"Live MCP component",kind:"Component",status:"Implemented",description:"Isolated native test",model:{}}});
 assert.equal(JSON.parse(created.result.content[0].text).saved,true);await count(3,1);
 await page.evaluate(()=>window.architect.mcpDisable("local"));client.stdin.end();client.kill();client=undefined;
 passed("real local MCP mutation refreshes mounted architecture map");
 await click("Knowledge");const other=await project("Other map fixture");await call("architecture.save",{projectId:other,id:randomUUID(),name:"Other private component",kind:"Component",status:"Planned",description:"",model:{}});
 await click("Architecture");await count(1,0);assert.equal((await readMap(other)).nodes[0].name,"Other private component");
 await click("Select project");await page.getByRole("menuitem",{name:"Map integration fixture",exact:true}).click();await click("Architecture");await editMap();await count(3,1);assert.equal((await readMap(p)).nodes.some(n=>n.name==="Other private component"),false);
 passed("project switching isolates map data and saved layout");
 await click("Map layout");await desktopTest.confirmDesktopAction(page,()=>page.getByRole("menuitem",{name:"Reset automatic layout",exact:true}).click(),true,/Reset all manual node positions/);await count(3,1);await waitStable();assert.ok((await readMap(p)).nodes.every(n=>!n.manual));
 if(await page.locator(".wb-shell[data-wb-theme=dark]").count())await page.getByRole("switch",{name:"Dark theme",exact:true}).click();
 await page.locator(".wb-shell[data-wb-theme=light]").waitFor();
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(850,580));await page.waitForTimeout(100);
 await desktopTest.captureDesktopPage(app,page,{path:join(output,"02-compact-light.png")});
 assert.equal(errors.length,0,errors.join("\n"));passed("automatic reset and compact light-theme rendering");
 await writeFile(join(output,"results.json"),JSON.stringify({result:"PASS",checks:findings,rendererErrors:errors},null,2));
 await app.close();app=undefined;
}catch(e){
 console.error("MAP_NATIVE FAIL",e);process.exitCode=1;
 try{if(page)await desktopTest.captureDesktopPage(app,page,{path:join(output,"failure.png")});}catch{}
 await writeFile(join(output,"results.json"),JSON.stringify({result:"FAIL",checks:findings,rendererErrors:errors,error:String(e)},null,2));
}finally{
 if(client){try{client.kill();}catch{}}
 if(app)await app.close().catch(()=>{});
 await rm(data,{recursive:true,force:true,maxRetries:3,retryDelay:200});
}
