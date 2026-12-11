import {_electron as electron} from "playwright";
import desktopTest from "./desktop-test.cjs";
const {desktopTestEnvironment}=desktopTest;
import {mkdtemp,realpath,rm,readFile,mkdir,writeFile,utimes,access,link} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {createInterface} from "node:readline";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import coreClient from "../apps/desktop/core-client.cjs";
import workbookFixture from "./xlsx-fixture.cjs";
import wordFixture from "./word-fixture.cjs";
import {assertSharedUi,assertTokenPropagation} from "./ui-runtime.mjs";
import {changeAppearance,openReaderIndex,openWorkspace} from "./ui-navigation.mjs";
const applicationDir=resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked");
const data=await realpath(await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-smoke-")));let app,client;const bridgeProcesses=new Set();
const workspaceRoutes=new Set(["Archive","Knowledge","Overview","Settings","Chronology","Registers","Work items","Chat Coordinator","Repository","GitHub","Documents","Lab","AI context"]);
const projectMenuItems=new Set(["New project","Import portable project","Smoke project","Destination retained"]);
const ownButton=(page,name)=>page.getByRole("button",{name,exact:true}).first();
async function knowledgeSearch(page){
 if(!await page.getByRole("textbox",{name:"Search knowledge",exact:true}).isVisible()){
  if(!await ownButton(page,"Search knowledge").isVisible())await desktopAction(page,"Knowledge");
  await openReaderIndex(page,"Record index");
  await ownButton(page,"Search knowledge").click();
 }
}
async function recordTools(page,title){
 const region=page.getByRole("region",{name:/^Knowledge$|^Archive$/});
 if(title)await region.getByRole("heading",{name:title,exact:true}).waitFor();
 const actions=region.getByRole("button",{name:"Record actions",exact:true});
 const editor=region.getByRole("textbox",{name:"Record title",exact:true});
 await actions.or(editor).first().waitFor();
 if(await actions.isVisible()){
  await actions.click();
  await page.getByRole("menuitem",{name:"Edit or view details",exact:true}).click();
 }
 await editor.waitFor();
}
async function entityTools(page){
 const action=ownButton(page,"Edit entity");
 const editor=page.getByRole("textbox",{name:"Architecture name",exact:true});
 await action.or(editor).first().waitFor();if(await action.isVisible())await action.click();
}
async function documentTools(page){const details=ownButton(page,"Document details");const editor=page.getByRole("textbox",{name:"Section Markdown",exact:true});await details.or(editor).first().waitFor();if(await details.isVisible())await details.click();}
async function openDraftTable(page){
 await page.getByRole("button",{name:"Insert content block",exact:true}).click();
 await page.getByRole("menuitem",{name:"Table",exact:true}).click();
 const table=page.getByRole("dialog",{name:"Edit table",exact:true});
 await table.getByRole("textbox",{name:"Title",exact:true}).fill("Uncommitted costs");
 const cell=table.getByRole("textbox",{name:"Column 1, row 1",exact:true});
 await cell.fill("0007");
 return {table,cell};
}
async function verifyBlockDraftPreventsNativeClose(app){
 const vetoed=await app.evaluate(({BrowserWindow})=>new Promise(resolve=>{
  const [window]=BrowserWindow.getAllWindows();
  const view=window.webContents;
  const veto=()=>{clearTimeout(timer);resolve(true);};
  const timer=setTimeout(()=>{view.removeListener("will-prevent-unload",veto);resolve(false);},5000);
  view.once("will-prevent-unload",veto);
  window.close();
 }));
 assert.equal(vetoed,true,"The open block draft must veto native window closure");
}
async function deferCoreReply(app,method,expectedInput,revision){
 await app.evaluate(({ipcMain},{method,expectedInput,revision})=>{
  const channel="architect:call",handlers=ipcMain._invokeHandlers,original=handlers.get(channel);
  let deliver;
  const barrier=new Promise(resolve=>{deliver=resolve;});
  const probe=globalThis.__smokeCoreReply={waiting:false,release:()=>{
   handlers.set(channel,original);delete globalThis.__smokeCoreReply;deliver();
  }};
  handlers.set(channel,async(event,calledMethod,input)=>{
   const reply=await original(event,calledMethod,input);
   if(calledMethod===method&&reply?.revision===revision&&!probe.waiting&&
    Object.entries(expectedInput).every(([key,value])=>input?.[key]===value)){
    probe.waiting=true;await barrier;
   }
   return reply;
  });
 },{method,expectedInput,revision});
 return {
  async wait(){
   const deadline=Date.now()+6000;
   while(Date.now()<deadline){
    if(await app.evaluate(()=>globalThis.__smokeCoreReply.waiting))return;
    await new Promise(resolve=>setTimeout(resolve,35));
   }
   assert.fail("The native "+method+" reply did not reach the deferred IPC response");
  },
  release:()=>app.evaluate(()=>globalThis.__smokeCoreReply?.release())
 };
}
async function reopenConfiguration(page){
 await desktopAction(page,"Documents");
 const index=page.getByRole("navigation",{name:"Document index",exact:true});
 await index.getByRole("button",{name:"Smoke manual",exact:true}).click();
 await page.getByRole("region",{name:"Document content",exact:true}).waitFor();
 await openReaderIndex(page,"Document index");
 const expand=index.getByRole("button",{name:"Expand Getting started",exact:true});
 const collapse=index.getByRole("button",{name:"Collapse Getting started",exact:true});
 await expand.or(collapse).first().waitFor();
 if(await expand.isVisible())await expand.click();
 await index.getByRole("button",{name:"Configuration",exact:true}).click();
}
async function desktopAction(page,name){
 const action=ownButton(page,name);
 if(workspaceRoutes.has(name)){
  await openWorkspace(page,name);
  if(name==="Registers"&&await ownButton(page,"Manage registers").isVisible())await ownButton(page,"Manage registers").click();
  if(name==="Knowledge"||name==="Archive")await openReaderIndex(page,"Record index");
  if(name==="Documents")await openReaderIndex(page,"Document index");
  return;
 }
 if(projectMenuItems.has(name)){
  await ownButton(page,"Select project").click();
  return page.getByRole("menuitem",{name,exact:true}).click();
 }
 if(name==="New record"){
  if(!await ownButton(page,"Knowledge actions").isVisible())await desktopAction(page,"Knowledge");
  await openReaderIndex(page,"Record index");
  await ownButton(page,"Knowledge actions").click();
  return page.getByRole("menuitem",{name,exact:true}).click();
 }
 if(name==="New document"||name==="Import document"){
  await ownButton(page,"Document actions").click();
  return page.getByRole("menuitem",{name,exact:true}).click();
 }
 if(name==="Project settings"&&!await action.isVisible())await ownButton(page,"Settings").click();
 if(name==="New entity"&&!await action.isVisible()){
  const records=page.getByRole("tablist",{name:"Architecture views"}).getByRole("tab",{name:"Records",exact:true});
  if(await records.isVisible())await records.click();
 }
 await action.click();
 if(name==="Architecture")await page.getByRole("tablist",{name:"Architecture views"}).getByRole("tab",{name:"Records",exact:true}).click();

}

try{
 const storageRoot=join(data,"Storage"),locator=join(data,"Architect.storage.json");
 const storageApi=(await import("../apps/desktop/storage.cjs")).default;
 const initialStorage=storageApi.ensureDirs(storageApi.defaults(storageRoot));
 storageApi.saveConfig(locator,initialStorage,{create:true});
 const mcpData=initialStorage.paths.mcp;
 const staleLog=join(initialStorage.paths.logs,"architect.log.1"),keepFile=join(initialStorage.paths.logs,"personal.txt");await writeFile(staleLog,"old log");await writeFile(keepFile,"keep");const oldDate=new Date(Date.now()-40*86400000);await utimes(staleLog,oldDate,oldDate);await utimes(keepFile,oldDate,oldDate);
 const {ARCHITECT_TEST_WINDOW_MODE:testMode}=desktopTestEnvironment();
 const interactive=testMode==="interactive";
 const launch=(windowed=true,args=[])=>electron.launch({executablePath:join(applicationDir,"Architect.exe"),args,env:desktopTestEnvironment({locator,windowed})});

 app=await launch(!interactive);let page=await app.firstWindow();page.setDefaultTimeout(20000);await page.getByText("Online",{exact:true}).waitFor({timeout:30000});
 let startupJanitor;for(let i=0;i<80;i++){startupJanitor=await page.evaluate(()=>window.architect.janitorStatus());if(startupJanitor.last)break;await new Promise(r=>setTimeout(r,100));}assert.equal(startupJanitor.last?.reason,"startup");await assert.rejects(access(staleLog));await access(keepFile);console.log("JANITOR STARTUP PASS automatic cleanup before any manual action");
 if(interactive){
  const nativeState=()=>app.evaluate(({BrowserWindow,Menu})=>{const w=BrowserWindow.getAllWindows()[0];return{fullscreen:w.isFullScreen(),maximized:w.isMaximized(),minimized:w.isMinimized(),menu:Menu.getApplicationMenu()!==null};});
  async function waitNative(test,label){for(let i=0;i<80;i++){if(test(await nativeState()))return;await new Promise(r=>setTimeout(r,50));}throw Error(label+" "+JSON.stringify(await nativeState()));}
  await waitNative(v=>v.fullscreen&&!v.menu,"First launch fullscreen without application menu");
  await page.keyboard.press("F11");await waitNative(v=>!v.fullscreen,"F11 exits fullscreen");
  await page.getByRole("button",{name:"Maximize or restore window",exact:true}).click();await waitNative(v=>v.maximized,"Maximize control");
  await page.getByRole("button",{name:"Maximize or restore window",exact:true}).click();await waitNative(v=>!v.maximized,"Restore control");
  await page.getByRole("button",{name:"Minimize window",exact:true}).click();await waitNative(v=>v.minimized,"Minimize control");
  await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.restore();w.setSize(1320,850);});await waitNative(v=>!v.minimized,"Restore native window");
  console.log("NATIVE_CHROME PASS default fullscreen, no menu, F11, maximize/restore and minimize");
 }else{
  const state=await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return {visible:w.isVisible(),focused:w.isFocused(),fullscreen:w.isFullScreen()};});
  assert.deepEqual(state,{visible:testMode==="inactive",focused:false,fullscreen:false});
  console.log("NATIVE_CHROME requires interactive mode; passive startup state verified");
 }
 await desktopAction(page,"Settings");
 await page.getByRole("region",{name:"Settings",exact:true}).getByRole("button",{name:"Open existing workspace",exact:true}).waitFor();
 await desktopAction(page,"Overview");
 await desktopAction(page,"New project");await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Smoke project");await page.getByRole("button",{name:"Create project",exact:true}).click();
 await desktopAction(page,"Overview");await assertTokenPropagation(page);
 await desktopAction(page,"New record");await page.getByRole("textbox",{name:"Record title",exact:true}).fill("Repository decision");
 await page.getByRole("textbox",{name:"Summary",exact:true}).fill("Use incremental scanning");await page.getByRole("combobox",{name:"Visibility",exact:true}).selectOption("AI");await page.getByRole("textbox",{name:"Content",exact:true}).fill("A persistent delta and UTF-8 🌊");
 await page.getByRole("button",{name:"Save",exact:true}).click();await page.getByText("Saved locally",{exact:true}).waitFor();
 await assertSharedUi(page,"knowledge-dark",{snapshot:true,app});
 await changeAppearance(page,"light");await desktopAction(page,"Knowledge");
 await recordTools(page);await assertSharedUi(page,"knowledge-light",{snapshot:true,app});
 await desktopAction(page,"Overview");await assertTokenPropagation(page);
 await changeAppearance(page,"dark");await desktopAction(page,"Knowledge");
 await page.getByRole("navigation",{name:"Record index",exact:true}).getByRole("button",{name:"Repository decision",exact:true}).click();
 // Actual direct navigation between full-height pages must honor the original draft guard.
 await desktopAction(page,"Architecture");
 await desktopAction(page,"New entity");
 await page.getByRole("textbox",{name:"Architecture name",exact:true}).fill("Discard guard fixture");
 const openKnowledge=()=>page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopTest.confirmDesktopAction(page,openKnowledge,false,/Discard unsaved .*changes/);
 assert.equal(await page.getByRole("textbox",{name:"Architecture name",exact:true}).inputValue(),"Discard guard fixture");
 await desktopTest.confirmDesktopAction(page,openKnowledge,true,/Discard unsaved .*changes/);
 await desktopAction(page,"Documents");
 await page.locator(".documents-dialog[aria-label=Knowledge]").waitFor();
 assert.equal(await page.locator(".sidebar").getByRole("button",{name:"Documents",exact:true}).count(),0);
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await recordTools(page);assert.equal(await page.getByRole("textbox",{name:"Content",exact:true}).inputValue(),"A persistent delta and UTF-8 🌊");
 console.log("UI_NAVIGATION PASS direct page switch, rejected/accepted draft discard, preserved Knowledge selection");
 await knowledgeSearch(page);await page.getByRole("textbox",{name:"Search knowledge",exact:true}).fill("delta");await page.getByRole("button",{name:/Repository decision/}).waitFor();
 await app.close();app=undefined;app=await launch();page=await app.firstWindow();page.setDefaultTimeout(20000);await desktopAction(page,"Knowledge");await page.getByRole("button",{name:/Repository decision/}).click();
 await recordTools(page);assert.equal(await page.getByRole("textbox",{name:"Content",exact:true}).inputValue(),"A persistent delta and UTF-8 🌊");
 await recordTools(page);await page.getByRole("button",{name:"History",exact:true}).click();await page.getByRole("button",{name:/Revision 1/}).waitFor();
 await desktopAction(page,"AI context");await page.getByRole("tab",{name:"Context inspector",exact:true}).click();await page.getByRole("textbox",{name:"Context query",exact:true}).fill("delta");await page.getByRole("button",{name:"Search",exact:true}).click();await page.getByRole("button",{name:"Details",exact:true}).click();await page.getByRole("button",{name:"Read content",exact:true}).click();await page.locator(".context-output").filter({hasText:"persistent delta"}).waitFor();await assertSharedUi(page,"context-inspector",{snapshot:true,app});
 console.log("Packaged desktop: create, save, search, restart, history, bounded AI context PASS");
 await page.getByRole("tab",{name:"Local connection",exact:true}).click();
 await page.getByRole("button",{name:"Enable local MCP",exact:true}).click();
 await page.getByRole("button",{name:"Disable MCP",exact:true}).waitFor();
 let config=join(mcpData,"mcp-local.json");const cfg=JSON.parse(await readFile(config,"utf8"));
 assert.equal(cfg.token.length,64);
 function createBridge(configPath,executablePath=join(applicationDir,"resources","core","architect-mcp.exe")){
  const child=spawn(executablePath,["--config",configPath],
   {stdio:["pipe","pipe","pipe"],windowsHide:true});
  bridgeProcesses.add(child);
  child.stderr.resume();
  const lines=createInterface({input:child.stdout}),pending=new Map();
  let seq=0,stopped=false;
  function stop(error){
   if(stopped)return;
   stopped=true;
   bridgeProcesses.delete(child);
   for(const call of pending.values()){clearTimeout(call.timer);call.reject(error);}
   pending.clear();
  }
  child.on("exit",()=>stop(Error("MCP process exited")));
  child.on("error",stop);
  child.stdin.on("error",stop);
  lines.on("line",line=>{
   const value=JSON.parse(line),call=pending.get(value.id);
   if(!call)return;
   clearTimeout(call.timer);pending.delete(value.id);call.resolve(value);
  });
  const request=(method,params={})=>new Promise((resolve,reject)=>{
   if(stopped){reject(Error("MCP process unavailable"));return;}
   const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error("MCP timeout: "+method));},25000);
   pending.set(id,{timer,resolve,reject});
   child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");
  });
  async function initialize(){
   const result=await request("initialize",{protocolVersion:"2025-11-25",capabilities:{},
    clientInfo:{name:"architect-smoke",version:"1"}});
   assert.ok(result.result,JSON.stringify(result));
   child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
  }
  async function tool(name,args){
   const value=await request("tools/call",{name,arguments:args});
   assert.ok(value.result,JSON.stringify(value));
   return value.result;
  }
  return {child,request,initialize,tool};
 }
 let activeBridge;
 function connect(){activeBridge=createBridge(config);client=activeBridge.child;}
 const request=(...args)=>activeBridge.request(...args);
 const initialize=()=>activeBridge.initialize();
 const tool=(...args)=>activeBridge.tool(...args);
 connect();
 await initialize();
 const list=await request("tools/list");assert.ok(list.result?.tools.some(t=>t.name==="search_knowledge"),JSON.stringify(list));
 assert.equal((await tool("document_outline",{})).isError,true);
 assert.equal((await tool("search_project",{query:"Smoke",domains:["architecture"]})).isError,true);
 for(const domain of ["references","text"]) assert.equal((await tool("search_project",{query:"Smoke",domains:[domain]})).isError,true);
 assert.equal((await tool("repository_overview",{})).isError,true);assert.equal((await tool("repository_changes",{})).isError,true);assert.equal((await tool("search_architecture",{query:"Smoke"})).isError,true);
 assert.equal((await tool("list_work_items",{})).isError,true);assert.equal((await tool("shared_register_info",{})).isError,true);
 const overview=await tool("project_overview",{});assert.equal(JSON.parse(overview.content[0].text).projectId,cfg.projectId);
 const search=await tool("search_knowledge",{query:"delta",budgetBytes:1024});assert.equal(JSON.parse(search.content[0].text).items.length,1);
 const smallBudget=384;
 const compactSearch=await tool("search_knowledge",{query:"delta",budgetBytes:smallBudget});
 assert.equal(compactSearch.isError,false);
 assert.equal(JSON.parse(compactSearch.content[0].text).items.length,1);
 assert.ok(Buffer.byteLength(JSON.stringify(compactSearch))<=smallBudget);
 const tinyBudget=180;
 const tooSmall=await tool("search_knowledge",{query:"delta",budgetBytes:tinyBudget});
 assert.equal(tooSmall.isError,true);
 assert.match(tooSmall.content[0].text,/budget too small/i);
 assert.ok(Buffer.byteLength(JSON.stringify(tooSmall))<=tinyBudget);
 console.log("Local MCP response budget: serialized result respects 384 bytes and impossible 180-byte search is rejected PASS");
 const id=randomUUID(),create={id,title:"MCP record",kind:"Note",summary:"Shared",body:"Persisted through the real stdio client",provenance:"Declared"};
 assert.equal((await tool("create_knowledge",create)).isError,true);
 await page.getByRole("button",{name:"Disable MCP",exact:true}).click();await page.getByRole("button",{name:"Enable local MCP",exact:true}).waitFor();
 assert.equal((await tool("project_overview",{})).isError,true);
 await page.getByRole("checkbox",{name:"Allow creating and updating AI-visible records"}).check();
 await page.getByRole("button",{name:"Enable local MCP",exact:true}).click();await page.getByRole("button",{name:"Disable MCP",exact:true}).waitFor();
 assert.equal((await tool("project_overview",{})).isError,false); // same client, new active grant
 const created=await tool("create_knowledge",create);assert.equal(JSON.parse(created.content[0].text).saved,true);
 const update=await tool("update_knowledge",{id,revision:"1",patch:{summary:"Updated via MCP"}});assert.equal(JSON.parse(update.content[0].text).revision,"2");
 assert.equal((await tool("update_knowledge",{id,revision:"1",patch:{summary:"stale"}})).isError,true);
 await desktopAction(page,"Knowledge");
 await knowledgeSearch(page);await page.getByRole("textbox",{name:"Search knowledge",exact:true}).fill("MCP record");
 const mcpRecord=page.getByRole("button",{name:"MCP record",exact:true});
 await mcpRecord.click();await page.getByText("Updated via MCP",{exact:true}).waitFor();
 await recordTools(page,"MCP record");
 const knowledgeEditor=page.getByRole("textbox",{name:"Content",exact:true});
 const knowledgeDraft="Desktop draft started during the Knowledge refresh.";
 const refreshedBody="MCP updated the Knowledge body during a deferred refresh.";
 const knowledgeRefresh=await deferCoreReply(app,"note.get",{id},"3");
 try{
  const result=await tool("update_knowledge",{id,revision:"2",patch:{body:refreshedBody}});
  assert.equal(result.isError,false,result.content[0]?.text);
  await knowledgeRefresh.wait();
  await knowledgeEditor.fill(knowledgeDraft);
  await knowledgeRefresh.release();
  await page.getByText("AI updated this record. Reload before saving; your draft is preserved.",{exact:true}).waitFor();
  assert.equal(await knowledgeEditor.inputValue(),knowledgeDraft);
 }finally{await knowledgeRefresh.release();}
 await desktopTest.confirmRendererAction(page,()=>mcpRecord.click(),true,/Discard unsaved changes/);
 await page.getByText(refreshedBody,{exact:true}).waitFor();
 console.log("MCP KNOWLEDGE DRAFT PASS delayed refresh kept new desktop input");
 await recordTools(page,"MCP record");
 const updatedWithOpenBlock="MCP updated Knowledge while a table editor was opening.";
 const blockRefresh=await deferCoreReply(app,"note.get",{id},"4");
 try{
  const result=await tool("update_knowledge",{id,revision:"3",patch:{body:updatedWithOpenBlock}});
  assert.equal(result.isError,false,result.content[0]?.text);
  await blockRefresh.wait();
  const {table,cell}=await openDraftTable(page);
  await blockRefresh.release();
  await page.getByText("AI updated this record. Reload before saving; your draft is preserved.",{exact:true}).waitFor();
  await verifyBlockDraftPreventsNativeClose(app);
  assert.equal(await cell.inputValue(),"0007");
  await table.getByRole("button",{name:"Close table editor",exact:true}).click();
 }finally{await blockRefresh.release();}
 await mcpRecord.click();
 await page.getByText(updatedWithOpenBlock,{exact:true}).waitFor();
 console.log("MCP KNOWLEDGE BLOCK DRAFT PASS delayed refresh and native close kept open table input");
 await desktopAction(page,"AI context");
 await page.getByRole("button",{name:"Disable MCP",exact:true}).click();
 await assertSharedUi(page,"ai-context",{snapshot:true,app});
 await desktopAction(page,"Knowledge");
 console.log("Local MCP real stdio: scope, compact reads, read-only denial, revocation, create/update, conflict, desktop visibility PASS");
 await desktopAction(page,"Work items");
 await page.getByRole("button",{name:"New work item",exact:true}).click();
 await page.getByRole("textbox",{name:"Work title",exact:true}).fill("Smoke implementation");
 await page.getByRole("textbox",{name:"Objective",exact:true}).fill("Implement the UI");
 await page.getByRole("button",{name:"Save work item",exact:true}).click();await page.getByText("Work item saved",{exact:true}).waitFor();
 await desktopAction(page,"Chat Coordinator");await page.getByRole("button",{name:"New chat slot",exact:true}).click();
 await page.getByRole("textbox",{name:"Slot label",exact:true}).fill("UI development");
 await page.getByRole("textbox",{name:"Role",exact:true}).fill("Development");
 await page.getByRole("button",{name:"Save chat slot",exact:true}).click();await page.getByText("Chat state saved",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Reserve slot",exact:true}).click();
 await page.getByRole("checkbox",{name:/Smoke implementation/}).check();
 await page.getByRole("textbox",{name:"Assignment brief",exact:true}).fill("Implement selection");
 await page.getByRole("button",{name:"Confirm assignment",exact:true}).click();
 await page.getByRole("button",{name:"Start assignment",exact:true}).click();
 await page.getByRole("button",{name:"Handoff",exact:true}).click();await page.getByRole("textbox",{name:"Handoff note",exact:true}).fill("Continue existing assignment");
 await page.getByRole("button",{name:"Create successor",exact:true}).click();await page.getByText("Current assignment",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Finish assignment",exact:true}).click();await page.getByRole("combobox",{name:"Outcome",exact:true}).selectOption("Partial");
 await page.getByRole("textbox",{name:"Delivery result",exact:true}).fill("UI implemented");
 await page.getByRole("button",{name:"Save delivery and release",exact:true}).click();await page.getByText("Latest delivery · Partial",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Chat history",exact:true}).click();await page.getByText(/^Handoff ·/).waitFor();
 console.log("Collaboration: work item, persistent slot, reserve/start, handoff, partial delivery, history PASS");
 await assertSharedUi(page,"collaboration",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Registers");
 await page.getByRole("button",{name:"New register",exact:true}).click();
 await page.getByRole("textbox",{name:"Register or column name"}).fill("Technology register");
 await page.getByRole("button",{name:"Save register",exact:true}).click();
 await page.getByRole("button",{name:"Add column",exact:true}).click();
 await page.getByRole("textbox",{name:"Register or column name"}).fill("Technology");
 await page.getByRole("button",{name:"Save register",exact:true}).click();
 await page.getByRole("button",{name:"Add row",exact:true}).click();
 await page.getByRole("textbox",{name:"Technology row 1",exact:true}).fill("Rust");
 await page.getByRole("button",{name:"Save Technology row 1",exact:true}).click();
 await page.getByRole("button",{name:"Save Technology row 1",exact:true}).waitFor({state:"hidden"});
 await page.getByRole("button",{name:"Refresh",exact:true}).click();
 await assertSharedUi(page,"registers",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Registers");
 await page.getByRole("button",{name:"Technology register",exact:true}).click();
 await page.getByRole("textbox",{name:"Technology row 1",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Technology row 1",exact:true}).inputValue(),"Rust");
 console.log("Registers: create table, add typed column/row, edit cell, reopen PASS");
 const csvInput=join(data,"Imported data.csv"),csvOutput=join(data,"exported-register.csv");
 await writeFile(csvInput,"Code,Description\r\n001,\"hello, world\"\r\n002,=1+1\r\n");
 await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});dialog.showMessageBox=async()=>({response:1});},csvInput);
 await page.getByRole("button",{name:"Import data",exact:true}).click();
 await page.getByRole("button",{name:"Import CSV / TSV",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Imported 2 rows as text"}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Code row 1",exact:true}).inputValue(),"001");
 assert.equal(await page.getByRole("textbox",{name:"Description row 2",exact:true}).inputValue(),"=1+1");
 await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},csvOutput);
 await page.getByRole("button",{name:"Export register",exact:true}).click();await page.getByRole("menuitem",{name:"Export entire CSV",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Exported 2 rows"}).waitFor();
 assert.ok((await readFile(csvOutput,"utf8")).includes("\"'=1+1\""));
 console.log("Register CSV: real import and export, text preservation and spreadsheet formula protection PASS (picker stubbed)");
 const pasteDialog=page.getByRole("dialog",{name:"Paste TSV",exact:true});
 const openPaste=async()=>{
  await page.getByRole("button",{name:"Paste TSV",exact:true}).click();
  await pasteDialog.getByRole("textbox",{name:"Tab-separated cells",exact:true}).fill('007\t"hello ""world"""\n008\t');
  await pasteDialog.getByRole("button",{name:"Preview paste",exact:true}).click();
  await pasteDialog.getByText("4 cells · 2 rows · 2 columns",{exact:true}).waitFor();
 };
 const registerProject=await page.evaluate(async()=>(await window.architect.call("project.list",{})).items[0].id);
 await openPaste();
 await page.evaluate(async projectId=>{
  const list=await window.architect.call("register.list",{projectId,limit:40});
  const registerId=list.items.find(table=>table.name==="Imported data").id;
  const state=await window.architect.call("register.query",{projectId,registerId});
  const row=state.items[1],columnId=state.register.columns[1].id;
  await window.architect.call("register.cell.set",{projectId,registerId,rowId:row.id,columnId,value:"Concurrent edit",revision:row.cells[columnId].revision});
 },registerProject);
 await pasteDialog.getByRole("button",{name:"Apply paste",exact:true}).click();
 await pasteDialog.getByRole("alert").filter({hasText:"Cell changed"}).waitFor();
 await pasteDialog.getByRole("button",{name:"Cancel",exact:true}).click();
 assert.equal(await page.getByRole("textbox",{name:"Code row 1",exact:true}).inputValue(),"001");
 await page.getByRole("button",{name:"Refresh",exact:true}).click();
 await page.getByRole("textbox",{name:"Description row 2",exact:true}).waitFor();
 await openPaste();
 await pasteDialog.getByRole("button",{name:"Apply paste",exact:true}).click();
 await page.getByText("Pasted 4 cells",{exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Code row 1",exact:true}).inputValue(),"007");
 assert.equal(await page.getByRole("textbox",{name:"Description row 1",exact:true}).inputValue(),'hello "world"');
 assert.equal(await page.getByRole("textbox",{name:"Description row 2",exact:true}).inputValue(),"");
 console.log("Register TSV: preview, conflict rollback, atomic paste and empty cell clearing PASS");
 await page.getByRole("textbox",{name:"Search rows",exact:true}).fill("007");
 await page.getByRole("textbox",{name:"Code row 2",exact:true}).waitFor({state:"detached"});
 assert.equal(await page.getByRole("textbox",{name:"Code row 1",exact:true}).inputValue(),"007");
 await page.getByRole("button",{name:"Saved views",exact:true}).click();
 await page.getByRole("menuitem",{name:"Save as new view",exact:true}).click();
 const savedViewDialog=page.getByRole("dialog",{name:"Save register view",exact:true});
 await savedViewDialog.getByRole("textbox",{name:"View name",exact:true}).fill("Filtered fixture");
 await savedViewDialog.getByRole("button",{name:"Move Description up",exact:true}).click();
 await savedViewDialog.getByRole("spinbutton",{name:"Description width",exact:true}).fill("260");
 await savedViewDialog.getByRole("checkbox",{name:"Show Code",exact:true}).uncheck();
 await savedViewDialog.getByRole("button",{name:"Save view",exact:true}).click();
 await page.getByText("Register view saved",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Registers");
 await page.getByRole("button",{name:"Technology register",exact:true}).click();
 await page.getByRole("textbox",{name:"Technology row 1",exact:true}).waitFor();
 await page.getByRole("button",{name:"Imported data",exact:true}).click();
 await page.getByRole("button",{name:"Saved views",exact:true}).click();
 await page.getByRole("menuitem",{name:"Filtered fixture",exact:true}).click();
 await page.getByRole("textbox",{name:"Description row 2",exact:true}).waitFor({state:"detached"});
 await page.getByRole("textbox",{name:"Description row 1",exact:true}).waitFor();
 const descriptionHeader=page.getByRole("columnheader",{name:/^Description/});
 await descriptionHeader.waitFor();
 assert.equal(await descriptionHeader.evaluate(header=>header.style.width),"260px");
 assert.equal(await page.getByRole("columnheader",{name:/^Code/}).count(),0);
 assert.equal(await page.getByRole("textbox",{name:"Search rows",exact:true}).inputValue(),"007");
 await page.getByRole("button",{name:"Import data",exact:true}).click();
 console.log("Register views: persisted query, column visibility and width after reopening PASS");
 const xlsxInput=join(data,"Workbook fixture.xlsx");await writeFile(xlsxInput,workbookFixture.zip(workbookFixture.linkedFixture()));
 await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});dialog.showMessageBox=async()=>({response:1});},xlsxInput);
 await page.getByRole("button",{name:"Import Excel workbook",exact:true}).click();
 await page.getByRole("button",{name:/^First$/}).waitFor();await page.getByRole("button",{name:/^Second$/}).waitFor();
 await page.getByRole("button",{name:"First",exact:true}).click();
 await page.getByRole("textbox",{name:"ID row 1",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"ID row 1",exact:true}).inputValue(),"007");
 assert.equal(await page.getByRole("textbox",{name:"Expression row 1",exact:true}).inputValue(),"=1+2");
 await app.evaluate(({clipboard})=>{
  globalThis.originalRegisterClipboardWrite=clipboard.writeText;
  clipboard.writeText=value=>{globalThis.copiedRegisterSource=value;};
 });
 try{
  await page.getByRole("button",{name:"Copy source link for ID row 1",exact:true}).click();
  await page.getByText("Source link copied",{exact:true}).waitFor();
  assert.equal(await app.evaluate(()=>globalThis.copiedRegisterSource),"https://example.test/record/007");
  await page.getByRole("button",{name:"Copy source link for ID header",exact:true}).click();
  for(let retry=0;retry<30&&await app.evaluate(()=>globalThis.copiedRegisterSource)!=="https://example.test/columns";retry++)
   await page.waitForTimeout(35);
  assert.equal(await app.evaluate(()=>globalThis.copiedRegisterSource),"https://example.test/columns");
 }finally{
  await app.evaluate(({clipboard})=>{clipboard.writeText=globalThis.originalRegisterClipboardWrite;});
 }
 await page.getByRole("button",{name:"Second",exact:true}).click();
 await page.getByRole("textbox",{name:"Name row 1",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Name row 1",exact:true}).inputValue(),"R&D");
 console.log("Packaged XLSX: multi-sheet transactional import and literal formula and source hyperlink preservation PASS");
 const columnInput=join(data,"Column conversion.csv");
 await writeFile(columnInput,"Cost,Code\n12,007\n0,000\n");
 await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},columnInput);
 await page.getByRole("button",{name:"Import CSV / TSV",exact:true}).click();
 await page.getByRole("textbox",{name:"Cost row 1",exact:true}).waitFor();
 await page.getByRole("button",{name:"Edit column",exact:true}).click();
 const columnDialog=page.getByRole("dialog",{name:"Edit register column",exact:true});
 await columnDialog.getByRole("combobox",{name:"Column to edit",exact:true}).selectOption({label:"Code"});
 await columnDialog.getByRole("combobox",{name:"New column type",exact:true}).selectOption({label:"Number"});
 await columnDialog.getByRole("button",{name:"Preview changes",exact:true}).click();
 await columnDialog.getByRole("status").filter({hasText:"2 incompatible"}).waitFor();
 assert.equal(await columnDialog.getByRole("button",{name:"Apply column change",exact:true}).isEnabled(),false);
 await columnDialog.getByRole("combobox",{name:"Column to edit",exact:true}).selectOption({label:"Cost"});
 await columnDialog.getByRole("textbox",{name:"Column name",exact:true}).fill("Total");
 await columnDialog.getByRole("combobox",{name:"New column type",exact:true}).selectOption({label:"Number"});
 await columnDialog.getByRole("button",{name:"Preview changes",exact:true}).click();
 await columnDialog.getByRole("status").filter({hasText:"2 cells to convert · 0 incompatible"}).waitFor();
 await columnDialog.getByRole("button",{name:"Apply column change",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Column updated"}).waitFor();
 await page.getByRole("textbox",{name:"Total row 1",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Total row 1",exact:true}).inputValue(),"12");
 const convertedCells=await page.evaluate(async projectId=>{
  const list=await window.architect.call("register.list",{projectId,limit:40});
  const reg=list.items.find(table=>table.name==="Column conversion");
  const state=await window.architect.call("register.query",{projectId,registerId:reg.id});
  const [left,right]=state.register.columns;
  return {kind:left.kind,costs:state.items.map(row=>row.cells[left.id].value),codes:state.items.map(row=>row.cells[right.id].value)};
 },registerProject);
 assert.deepEqual(convertedCells,{kind:"Number",costs:[12,0],codes:["007","000"]});
 console.log("Register column conversion: preview, canonical typed values, zero and preservation of leading-zero identifiers PASS");
 await page.getByRole("button",{name:"Filters",exact:true}).click();
 const conditionDialog=page.getByRole("dialog",{name:"Filter register rows",exact:true});
 await conditionDialog.getByRole("button",{name:"Add condition",exact:true}).click();
 await conditionDialog.getByRole("combobox",{name:"Condition 1 column",exact:true}).selectOption({label:"Total"});
 await conditionDialog.getByRole("textbox",{name:"Condition 1 value",exact:true}).fill("0");
 await conditionDialog.getByRole("button",{name:"Add condition",exact:true}).click();
 await conditionDialog.getByRole("combobox",{name:"Condition 2 column",exact:true}).selectOption({label:"Code"});
 await conditionDialog.getByRole("combobox",{name:"Condition 2 operation",exact:true}).selectOption("notNull");
 await conditionDialog.getByRole("button",{name:"Apply filters",exact:true}).click();
 await page.getByRole("textbox",{name:"Total row 1",exact:true}).waitFor({state:"detached"});
 assert.equal(await page.getByRole("textbox",{name:"Total row 2",exact:true}).inputValue(),"0");
 await page.getByRole("button",{name:"Saved views",exact:true}).click();
 await page.getByRole("menuitem",{name:"Save as new view",exact:true}).click();
 await savedViewDialog.getByRole("textbox",{name:"View name",exact:true}).fill("Only zero");
 await savedViewDialog.getByRole("checkbox",{name:"Show Total",exact:true}).uncheck();
 await savedViewDialog.getByRole("button",{name:"Save view",exact:true}).click();
 await page.getByText("Register view saved",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Registers");
 await page.getByRole("button",{name:"Column conversion",exact:true}).click();
 await page.getByRole("button",{name:"Saved views",exact:true}).click();
 await page.getByRole("menuitem",{name:"Only zero",exact:true}).click();
 await page.getByRole("button",{name:"Filters (2)",exact:true}).waitFor();
 await page.getByRole("textbox",{name:"Code row 2",exact:true}).waitFor();
 await page.getByRole("textbox",{name:"Code row 1",exact:true}).waitFor({state:"detached"});
 assert.equal(await page.getByRole("textbox",{name:"Code row 2",exact:true}).inputValue(),"000");
 assert.equal(await page.getByRole("columnheader",{name:/^Total/}).count(),0);
 console.log("Register typed filters: combined conditions, hidden filter column and saved view restored after reopening PASS");
 await page.getByRole("button",{name:"New register",exact:true}).click();
 await page.getByRole("textbox",{name:"Register or column name",exact:true}).fill("Default fixture");
 await page.getByRole("button",{name:"Save register",exact:true}).click();
 await page.getByRole("button",{name:"Add column",exact:true}).click();
 await page.getByRole("textbox",{name:"Register or column name",exact:true}).fill("Quantity");
 await page.getByRole("combobox",{name:"Column type",exact:true}).selectOption("Number");
 await page.getByRole("checkbox",{name:"Use a default for new rows",exact:true}).check();
 await page.getByRole("textbox",{name:"Default value",exact:true}).fill("0");
 await page.getByRole("button",{name:"Save register",exact:true}).click();
 await page.getByRole("columnheader",{name:/^Quantity/}).waitFor();
 await page.getByRole("button",{name:"Add row",exact:true}).click();
 assert.equal(await page.getByRole("textbox",{name:"Quantity row 1",exact:true}).inputValue(),"0");
 await page.getByRole("button",{name:"Edit column",exact:true}).click();
 await columnDialog.getByRole("textbox",{name:"Default value",exact:true}).fill("8");
 await columnDialog.getByRole("button",{name:"Preview changes",exact:true}).click();
 await columnDialog.getByRole("status").filter({hasText:"0 cells to convert · 0 incompatible"}).waitFor();
 await columnDialog.getByRole("button",{name:"Apply column change",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Column updated"}).waitFor();
 await page.getByRole("button",{name:"Add row",exact:true}).click();
 assert.equal(await page.getByRole("textbox",{name:"Quantity row 2",exact:true}).inputValue(),"8");
 const defaultsRead=await page.evaluate(async projectId=>{
  const list=await window.architect.call("register.list",{projectId,limit:40});
  const reg=list.items.find(table=>table.name==="Default fixture");
  const state=await window.architect.call("register.query",{projectId,registerId:reg.id});
  const column=state.register.columns[0];
  return {defaultValue:column.defaultValue,values:state.items.map(row=>row.cells[column.id].value)};
 },registerProject);
 assert.deepEqual(defaultsRead,{defaultValue:8,values:[0,8]});
 console.log("Register column defaults: zero and changed default apply only to new rows PASS");
 await page.getByRole("button",{name:"Add column",exact:true}).click();
 await page.getByRole("textbox",{name:"Register or column name",exact:true}).fill("Evidence");
 await page.getByRole("combobox",{name:"Column type",exact:true}).selectOption("Record reference");
 await page.getByRole("button",{name:"Save register",exact:true}).click();
 await page.getByRole("button",{name:"Choose reference for Evidence row 2",exact:true}).click();
 const referenceDialog=page.getByRole("dialog",{name:"Choose record reference",exact:true});
 await referenceDialog.getByRole("textbox",{name:"Find a reference",exact:true}).fill("Repository decision");
 await referenceDialog.getByRole("button",{name:/^Repository decision/}).click();
 await referenceDialog.getByRole("button",{name:"Set reference",exact:true}).click();
 await page.getByRole("button",{name:"Repository decision",exact:true}).click();
 await recordTools(page,"Repository decision");
 assert.equal(await page.getByRole("textbox",{name:"Record title",exact:true}).inputValue(),"Repository decision");
 await desktopAction(page,"Registers");
 await page.getByRole("button",{name:"Default fixture",exact:true}).click();
 await page.getByRole("button",{name:"Repository decision",exact:true}).waitFor();
 console.log("Register references: scoped Knowledge picker, native navigation and row persistence PASS");
 await page.getByRole("button",{name:"Choose reference for Evidence row 1",exact:true}).click();
 await referenceDialog.getByRole("combobox",{name:"Reference type",exact:true}).selectOption("chat");
 await referenceDialog.getByRole("textbox",{name:"Find a reference",exact:true}).fill("UI development");
 await referenceDialog.getByRole("button",{name:/^UI development/}).click();
 await referenceDialog.getByRole("button",{name:"Set reference",exact:true}).click();
 const registerChatHandoff=await page.evaluate(async projectId=>{
  const list=await window.architect.call("chat.list",{projectId,limit:40});
  const slot=list.items.find(item=>item.label==="UI development");
  const successor=await window.architect.call("chat.handoff",{projectId,id:slot.id,conversationId:slot.conversationId,
   revision:slot.revision,requestId:crypto.randomUUID(),note:"Continue from the register reference",provider:"ChatGPT",link:""});
  return {slot:slot.id,previous:slot.conversationId,current:successor.conversationId};
 },registerProject);
 assert.notEqual(registerChatHandoff.current,registerChatHandoff.previous);
 await page.getByRole("button",{name:"UI development",exact:true}).click();
 await page.getByRole("heading",{name:"UI development",exact:true}).waitFor();
 await page.getByText("Latest delivery · Partial",{exact:true}).waitFor();
 assert.ok(await page.getByText("Conversation "+registerChatHandoff.current,{exact:false}).isVisible());
 await desktopAction(page,"Registers");
 await page.getByRole("button",{name:"Default fixture",exact:true}).click();
 await page.getByRole("button",{name:"UI development",exact:true}).waitFor();
 console.log("Register chat reference: stable slot navigation after handoff PASS");
 await assertSharedUi(page,"registers",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 const source=join(data,"source-fixture");await mkdir(source);await writeFile(join(source,"example.rs"),"fn smoke() {}\n");
 await writeFile(join(source,"retired-source.rs"),"fn retired_source() {}\n");
 await writeFile(join(source,"concealed.rs"),"fn concealed_source() {}\n");
 const git=(...args)=>execFileSync("git",["-C",source,"-c","user.name=Architect Fixture","-c","user.email=fixture@example.invalid","-c","commit.gpgsign=false","-c","core.hooksPath=disabled-hooks",...args],{encoding:"utf8",windowsHide:true}).trim();
 git("init","-b","main","--object-format=sha256");await writeFile(join(source,"history.txt"),"old\n");git("add","history.txt");git("commit","-m","Initial history fixture");const firstGit=git("rev-parse","HEAD");
 await writeFile(join(source,"history.txt"),"new\n");git("add","history.txt");git("commit","-m","Second history fixture");const secondGit=git("rev-parse","HEAD");git("gc","--prune=now");
 await writeFile(join(source,".env"),"DO_NOT_INDEX=1");
 await writeFile(join(source,"main.ts"),"import {helper} from './helper';\nimport '@fixture/helper';\nexport const run=()=>helper();\n");await writeFile(join(source,"helper.ts"),"export function helper(){return 1;}\n");
 await writeFile(join(source,"settings.yml"),"🌊 ÉnergieCircuit\n");
 await mkdir(join(source,"src"));
 await writeFile(join(source,"Cargo.toml"),'[package]\nname="smoke"\nversion="0.1.0"\n');
 await writeFile(join(source,"src","lib.rs"),"mod store;\nuse crate::store::StoreEntry;\npub fn entry() -> StoreEntry { StoreEntry {} }\n");
 await writeFile(join(source,"src","store.rs"),"pub struct StoreEntry {}\n");
 await writeFile(join(source,"view.tsx"),"export interface RecordView { id: string }\nexport function render(row: RecordView) { return <span>{row.id}</span>; }\n");
 await writeFile(join(source,"broken.ts"),"export function incomplete( {\n");
 await writeFile(join(source,"tsconfig.json"),'{ "extends": "./alias-base.json" }');
 await writeFile(join(source,"alias-base.json"),'{ "compilerOptions": { "paths": { "@fixture/*": ["./*"] }, }, }');
 // Use the real Electron IPC contract to attach the fixture; the native folder picker is not automated.
 const project=await page.evaluate(async()=>{const r=await window.architect.call("project.list",{});return r.items[0];});
 await page.evaluate(async({project,source})=>{await window.architect.call("project.update",{projectId:project.id,name:project.name,root:source});},{project,source});
 await desktopAction(page,"Repository");
 await page.getByRole("button",{name:"Scan repository",exact:true}).click();
 await page.getByRole("button",{name:/example.rs/}).click();
 await page.locator(".source-code").filter({hasText:"fn smoke()"}).waitFor();
 assert.equal(await page.getByRole("button",{name:/\.env/}).count(),0);
 await page.getByText("Index details",{exact:true}).click();
 await page.getByRole("button",{name:"Incomplete syntax (1)",exact:true}).click();
 await page.getByRole("button",{name:/broken\.ts.*Syntax errors/}).waitFor();
 assert.equal(await page.getByRole("button",{name:/example\.rs/}).count(),0);
 await page.getByRole("button",{name:"Incomplete syntax (1)",exact:true}).click();
 await page.getByRole("button",{name:/example\.rs/}).waitFor();
 console.log("Repository syntax coverage: incomplete files and diagnostic reason PASS");
 await page.getByRole("tab",{name:"Text",exact:true}).click();
 await page.getByRole("textbox",{name:"Search text terms",exact:true}).fill("énergie circuit");
 await page.getByRole("button",{name:/^ÉnergieCircuit.*settings\.yml/}).click();
 await page.locator(".source-highlight").filter({hasText:"ÉnergieCircuit"}).waitFor();
 await page.getByRole("tab",{name:"Imports",exact:true}).click();
 await page.getByRole("textbox",{name:"Search syntax observations",exact:true}).fill("crate::store::StoreEntry");
 await page.getByRole("button",{name:/^crate::store::StoreEntry/}).click();
 await page.getByRole("button",{name:"src/store.rs",exact:true}).click();
 await page.locator(".source-code").filter({hasText:"pub struct StoreEntry"}).waitFor();
 console.log("Repository Rust modules: candidate from declared mod and native source navigation PASS");
 await page.getByRole("tab",{name:"Type uses",exact:true}).click();
 await page.getByRole("textbox",{name:"Search syntax observations",exact:true}).fill("store entry");
 await page.getByRole("button",{name:/^StoreEntry.*struct construction/}).click();
 await page.locator(".source-highlight").filter({hasText:"StoreEntry"}).waitFor();
 await page.getByText("struct construction · StoreEntry",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Find declarations by name",exact:true}).click();
 await page.getByRole("button",{name:/^StoreEntry.*struct.*store\.rs/}).click();
 await page.locator(".source-highlight").filter({hasText:"StoreEntry"}).waitFor();
 console.log("Repository Rust uses: indexed construction and exact source highlight PASS");
 await page.getByRole("tab",{name:"Type uses",exact:true}).click();
 await page.getByRole("textbox",{name:"Search syntax observations",exact:true}).fill("record view");
 await page.getByRole("button",{name:/^RecordView.*type use.*view[.]tsx/}).click();
 await page.locator(".source-highlight").filter({hasText:"RecordView"}).waitFor();
 await page.getByText("type use · RecordView",{exact:true}).waitFor();
 console.log("Repository TypeScript uses: observed TSX type and exact source highlight PASS");
 await page.getByRole("tab",{name:"Files",exact:true}).click();
 await page.getByRole("button",{name:/example.rs/}).click();
 console.log("Repository text terms: case-insensitive Unicode match with exact source navigation PASS");
 await writeFile(join(source,"example.rs"),"fn changed_smoke() {}\n");
 await page.getByRole("button",{name:"Reload file",exact:true}).click();
 await page.locator(".source-code").filter({hasText:"fn changed_smoke()"}).waitFor();
 console.log("Repository: background scan, excluded secret, read-only UTF-8 preview, changed file PASS");
 const gitHead=page.getByRole("group",{name:"Local Git HEAD",exact:true});await gitHead.getByText(secondGit.slice(0,12),{exact:true}).waitFor();await gitHead.getByText("main",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Git history",exact:true}).click();const historyDialog=page.getByRole("dialog",{name:"Local Git history",exact:true});await historyDialog.getByRole("button",{name:/^Second history fixture/}).click();await historyDialog.getByLabel("Commit message",{exact:true}).waitFor();
 await historyDialog.getByRole("button",{name:"Changed files",exact:true}).click();await historyDialog.getByRole("button",{name:/^history.txt modified/}).click();const patch=historyDialog.getByLabel("Local commit diff",{exact:true});await patch.waitFor();assert.ok((await patch.innerText()).includes("-old"));assert.ok((await patch.innerText()).includes("+new"));
 await page.keyboard.press("Escape");await historyDialog.waitFor({state:"detached"});
 const nativeChanges=await page.evaluate(({p,head})=>window.architect.call("repository.git.changes",{projectId:p,head,sha:head}),{p:project.id,head:secondGit});assert.equal(nativeChanges.items.length,1);assert.equal(nativeChanges.items[0].path,"history.txt");
 git("switch","-c","fixture-side",firstGit);
 await writeFile(join(source,"side.txt"),"from side branch\n");
 git("add","side.txt");git("commit","-m","Side history fixture");const sideGit=git("rev-parse","HEAD");
 git("switch","main");git("merge","--no-ff","fixture-side","-m","Merge history fixture");const mergeGit=git("rev-parse","HEAD");
 await page.getByRole("button",{name:"Refresh Git HEAD",exact:true}).click();await gitHead.getByText(mergeGit.slice(0,12),{exact:true}).waitFor();
 await page.getByRole("button",{name:"Git history",exact:true}).click();
 await historyDialog.getByRole("button",{name:/^Merge history fixture/}).waitFor();
 assert.equal(await historyDialog.getByRole("button",{name:/^Side history fixture/}).count(),0);
 await historyDialog.getByRole("button",{name:"All parents",exact:true}).click();
 await historyDialog.getByRole("button",{name:/^Side history fixture/}).waitFor();
 await historyDialog.getByRole("button",{name:/^Merge history fixture/}).click();
 await historyDialog.getByRole("button",{name:"Changed files",exact:true}).click();
 await historyDialog.getByRole("button",{name:/^side.txt added/}).waitFor();
 await historyDialog.getByRole("button",{name:/^Parent 2/}).click();
 await historyDialog.getByRole("button",{name:"Changed files",exact:true}).click();
 await historyDialog.getByRole("button",{name:/^history.txt modified/}).click();
 await patch.waitFor();assert.ok((await patch.innerText()).includes("+new"));
 const mergePages=await page.evaluate(async({projectId,head})=>{
  const seed={projectId,head,order:"all-parents",limit:1};
  const items=[];
  for(let offset=0;offset!==null;){
   const response=await window.architect.call("repository.git.history",{...seed,offset});
   items.push(...response.items.map(v=>v.sha));offset=response.nextOffset;
   if(items.length>8)throw Error("Git pagination did not end");
  }
  return items;
 },{projectId:project.id,head:mergeGit});
 assert.deepEqual(mergePages,[mergeGit,secondGit,sideGit,firstGit]);
 await assert.rejects(page.evaluate(({projectId,head,sha})=>window.architect.call("repository.git.changes",{projectId,head,sha}),{projectId:project.id,head:mergeGit,sha:sideGit}),/not in the selected bounded history/);
 await page.keyboard.press("Escape");await historyDialog.waitFor({state:"detached"});
 console.log("Local Git merge history: all parents, distinct parent comparisons, pagination and history scope PASS");

 git("config","core.autocrlf","false");
 await writeFile(join(source,"history.txt"),"staged content\n");
 git("add","history.txt");
 await writeFile(join(source,"history.txt"),"working content\n");
 await page.getByRole("button",{name:"Git changes",exact:true}).click();
 const localChanges=page.getByRole("dialog",{name:"Local Git changes",exact:true});
 await localChanges.getByRole("button",{name:/^history.txt modified/}).click();
 const localPatch=localChanges.getByLabel("Local file diff",{exact:true});
 await localPatch.waitFor();assert.equal((await localPatch.innerText()).trim(),"-new\n+staged content");
 await localChanges.getByRole("button",{name:"Working tree",exact:true}).click();
 await localChanges.getByRole("button",{name:/^history.txt modified/}).click();
 await localPatch.waitFor();assert.equal((await localPatch.innerText()).trim(),"-staged content\n+working content");
 await page.keyboard.press("Escape");await localChanges.waitFor({state:"detached"});
 assert.equal(await readFile(join(source,"history.txt"),"utf8"),"working content\n");
 git("restore","--staged","--worktree","--","history.txt");
 console.log("Local Git changes: independent staged and working text comparison, untouched working file PASS");
 await writeFile(join(source,".git","HEAD"),firstGit+"\n");await page.getByRole("button",{name:"Refresh Git HEAD",exact:true}).click();await gitHead.getByText(firstGit.slice(0,12),{exact:true}).waitFor();await gitHead.getByText("Detached HEAD",{exact:true}).waitFor();
 assert.equal(await page.evaluate(async p=>(await window.architect.call("repository.git.head",{projectId:p})).commit,project.id),firstGit);
 console.log("Local Git history and diff: packed SHA-256 commits, actual native object tree, desktop history and text comparison PASS");
 assert.equal(await page.getByRole("button",{name:/\.git\/HEAD/}).count(),0);console.log("Local Git HEAD: real Core metadata, explicit desktop refresh, detached SHA-256 and excluded .git PASS");
 await page.getByRole("tab",{name:"Symbols",exact:true}).click();
 await page.getByRole("textbox",{name:"Search syntax observations"}).fill("smoke");
 await page.getByRole("button",{name:/^smoke function/}).click();
 await page.getByRole("status").filter({hasText:"File changed; reopen preview"}).waitFor();
 await page.getByRole("button",{name:"Scan repository",exact:true}).click();
 await page.getByRole("button",{name:/^changed_smoke function/}).click();
 await page.locator(".source-highlight").filter({hasText:"fn changed_smoke()"}).waitFor();
 await page.getByRole("tab",{name:"Imports",exact:true}).click();
 await page.getByRole("button",{name:/^\.\/helper import/}).click();
 await page.locator(".syntax-evidence").filter({hasText:"Module path: candidate"}).waitFor();
 await page.locator(".syntax-evidence").getByRole("button",{name:"helper.ts",exact:true}).click();
 await page.locator(".source-code").filter({hasText:"export function helper()"}).waitFor();
 await page.getByRole("button",{name:/^@fixture\/helper import/}).click();
 await page.locator(".syntax-evidence").getByText("Module path: candidate. Configured in alias-base.json",{exact:true}).waitFor();
 await page.locator(".syntax-evidence").getByRole("button",{name:"helper.ts",exact:true}).click();
 await page.locator(".source-code").filter({hasText:"export function helper()"}).waitFor();
 await page.getByRole("tab",{name:"Calls",exact:true}).click();
 await page.getByRole("textbox",{name:"Search syntax observations"}).fill("helper");
 await page.getByRole("button",{name:"Exact name",exact:true}).click();
 await page.getByRole("button",{name:/^helper call.*main.ts/}).click();
 await page.locator(".source-highlight").filter({hasText:"helper()"}).waitFor();
 console.log("Semantic repository: real Rust/TS parser, stale source rejection, rescan, symbol navigation, import candidate PASS");
 await page.getByRole("button",{name:"Enable auto refresh",exact:true}).click();
 await page.getByRole("button",{name:"Disable auto refresh",exact:true}).waitFor();
 await writeFile(join(source,"watched.ts"),"export function watchedSymbol() {}\n");
 await page.getByRole("tab",{name:"Symbols",exact:true}).click();
 await page.getByRole("textbox",{name:"Search syntax observations"}).fill("watchedSymbol");
 await page.getByRole("button",{name:/^watchedSymbol function/}).waitFor({timeout:30000});
 const beforeDelete=await page.evaluate(async p=>(await window.architect.call("repository.status",{projectId:p})).generation,project.id);
 await rm(join(source,"watched.ts"));
 await page.waitForFunction(async({p,before})=>{const s=await window.architect.call("repository.status",{projectId:p});if(s.generation===before||s.status!=="ready")return false;const list=await window.architect.call("repository.list",{projectId:p,query:"watched.ts",generation:s.generation});return list.items.length===0;},{p:project.id,before:beforeDelete},{timeout:30000});
 await page.getByRole("button",{name:"Disable auto refresh",exact:true}).click();
 const enableWatch=page.getByRole("button",{name:"Enable auto refresh",exact:true});
 await enableWatch.waitFor();
 const watchedChanges=await page.evaluate(p=>window.architect.call("repository.changes",{projectId:p}),project.id);
 await enableWatch.click();
 await page.getByRole("button",{name:"Disable auto refresh",exact:true}).waitFor();
 await page.waitForFunction(async p=>{
  const status=await window.architect.call("repository.status",{projectId:p});
  return status.status==="ready"&&status.watchEnabled&&!status.watchPending;
 },project.id,{timeout:15000});
 const afterWatch=await page.evaluate(p=>window.architect.call("repository.changes",{projectId:p}),project.id);
 assert.deepEqual(afterWatch,watchedChanges);
 await page.getByRole("button",{name:"Disable auto refresh",exact:true}).click();
 await enableWatch.waitFor();
 console.log("Repository notifications: real file creation, syntax refresh, deletion and stable unchanged reconciliation PASS");
 await assertSharedUi(page,"repository",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Architecture");
 await desktopAction(page,"New entity");
 await page.getByRole("textbox",{name:"Architecture name",exact:true}).fill("Smoke core");
 await page.getByRole("textbox",{name:"Architecture description",exact:true}).fill("Declared core component");
 await page.getByRole("button",{name:"Save entity",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Architecture saved"}).waitFor();
 await desktopAction(page,"New entity");
 await page.getByRole("textbox",{name:"Architecture name",exact:true}).fill("Smoke API");
 await page.getByRole("combobox",{name:"Architecture type"}).selectOption("Interface");
 await page.getByRole("button",{name:"Save entity",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Architecture saved"}).waitFor();
 await page.getByRole("button",{name:"Add relationship",exact:true}).click();
 await page.getByRole("combobox",{name:"Relationship type"}).selectOption("depends-on");
 await page.getByRole("textbox",{name:"Find relationship target"}).fill("Smoke core");
 await page.locator(".arch-picker").getByRole("button",{name:/^Smoke core Component/}).click();
 await page.getByRole("button",{name:"Save relationship",exact:true}).click();
 await page.locator(".arch-edge").filter({hasText:"Smoke core"}).waitFor();
 await page.getByRole("button",{name:"Add relationship",exact:true}).click();
 await page.getByRole("combobox",{name:"Relationship target type"}).selectOption("source");
 await page.getByRole("textbox",{name:"Find relationship target"}).fill("changed_smoke");
 await page.getByRole("button",{name:/^changed_smoke function/}).click();
 await page.getByRole("button",{name:"Save relationship",exact:true}).click();
 await page.getByRole("button",{name:"Verify source",exact:true}).click();
 await page.locator(".arch-source").filter({hasText:"fn changed_smoke()"}).waitFor();
 await assertSharedUi(page,"architecture",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Architecture");
 await page.locator(".arch-list").getByRole("button",{name:/^Smoke API Interface/}).click();await entityTools(page);
 await page.locator(".arch-edge").filter({hasText:"Smoke core"}).waitFor();
 await page.getByRole("button",{name:"Show map",exact:true}).click();await page.locator(".arch-map").getByRole("button",{name:/Smoke core/}).waitFor();
 await assertSharedUi(page,"architecture-graph",{snapshot:true,app});
 await page.getByRole("button",{name:"Entity history",exact:true}).click();
 await page.getByText("r1 · Smoke API · Planned",{exact:true}).waitFor();
 await assertSharedUi(page,"architecture",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Architecture");
 await page.locator(".arch-list").getByRole("button",{name:/^Smoke core Component/}).click();await entityTools(page);
 await page.getByRole("button",{name:"Add relationship",exact:true}).click();
 await page.getByRole("combobox",{name:"Relationship target type"}).selectOption("note");
 await page.getByRole("combobox",{name:"Relationship type"}).selectOption("justified-by");
 await page.getByRole("textbox",{name:"Find relationship target"}).fill("Repository decision");
 await page.locator(".arch-picker").getByRole("button",{name:/^Repository decision/}).click();
 await page.getByRole("button",{name:"Save relationship",exact:true}).click();
 await page.locator(".arch-edge").filter({hasText:"Repository decision"}).waitFor();
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await knowledgeSearch(page);await page.getByRole("textbox",{name:"Search knowledge",exact:true}).fill("Repository decision");
 await page.getByRole("button",{name:/Repository decision/}).click();
 await page.getByRole("heading",{name:"Repository decision",level:2,exact:true}).waitFor();
 if(!await ownButton(page,"Architecture links").isVisible())await recordTools(page);
 await page.getByRole("button",{name:"Architecture links",exact:true}).click();
 await page.getByRole("button",{name:/Smoke core.*justified-by/}).click();
 await entityTools(page);await page.getByRole("textbox",{name:"Architecture name",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Architecture name",exact:true}).inputValue(),"Smoke core");
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 console.log("Architecture: authored entity, relationship, source fingerprint, persistent history and reverse Knowledge navigation PASS");
 await desktopAction(page,"Architecture");
 await desktopAction(page,"New entity");
 await page.getByRole("textbox",{name:"Architecture name",exact:true}).fill("Smoke data model");
 await page.getByRole("combobox",{name:"Architecture type"}).selectOption("Data entity");
 await page.getByRole("button",{name:"Add field",exact:true}).click();
 await page.getByRole("textbox",{name:"Field name",exact:true}).fill("identifier");
 await page.getByRole("textbox",{name:"Field type",exact:true}).fill("UUID");
 await page.getByRole("button",{name:"Save entity",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Architecture saved"}).waitFor();
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Architecture");
 await page.locator(".arch-list").getByRole("button",{name:/^Smoke data model Data entity/}).click();await entityTools(page);
 await page.getByRole("textbox",{name:"Field name",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Field type",exact:true}).inputValue(),"UUID");
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 console.log("Architecture model: authored field persisted and reopened PASS");
 // Use the real Rust store, renderer IPC, and native picker seam for Lab.
 await desktopAction(page,"Lab");
 await page.getByRole("heading",{name:"Lab",exact:true}).waitFor();
 assert.equal(await page.getByRole("tablist",{name:"Architecture views"}).count(),0);
 await page.evaluate(projectId=>window.architect.call("architecture.ui.seed",{projectId}),project.id);
 await page.getByRole("textbox",{name:"Search Lab",exact:true}).fill("component.button");
 await page.getByRole("button",{name:"Button",exact:true}).click();
 await page.locator('[data-native-component="component.button"]').waitFor();
 for(const name of ["Open design tools","Design from source","Save entity","Visual","Details"]){
  assert.equal(await page.getByRole("button",{name,exact:true}).count(),0);
 }
 await mkdir("artifacts/ui",{recursive:true});await desktopTest.captureDesktopPage(app,page,{path:"artifacts/ui/visual-first-button.png"});
 await page.getByRole("textbox",{name:"Search Lab",exact:true}).fill("layout.knowledge");
 await page.getByRole("button",{name:"Knowledge workspace",exact:true}).click();
 const image=page.getByRole("img",{name:"Knowledge workspace",exact:true});
 await image.waitFor({timeout:30000});await image.evaluate(el=>el.decode());
 assert.equal(await image.evaluate(el=>el.naturalWidth),1320);
 await desktopTest.captureDesktopPage(app,page,{path:"artifacts/ui/visual-first-native-screen.png"});
 const assertPassiveGalleryWindow=async()=>{
  if(testMode==="interactive")return;
  const state=await app.evaluate(({BrowserWindow})=>{
   const window=BrowserWindow.getAllWindows()[0];
   return {visible:window.isVisible(),focused:window.isFocused(),fullscreen:window.isFullScreen()};
  });
  assert.deepEqual(state,{visible:testMode==="inactive",focused:false,fullscreen:false});
 };
 // Pointer movement reveals the auto-hidden presentation toolbar.
 await image.hover();
 await page.getByRole("button",{name:"Fullscreen",exact:true}).click();
 await page.waitForFunction(()=>!!document.fullscreenElement?.querySelector("img"));
 await assertPassiveGalleryWindow();
 await desktopTest.captureDesktopPage(app,page,{path:"artifacts/ui/visual-first-native-fullscreen.png"});
 await page.evaluate(()=>document.exitFullscreen());
 await assertPassiveGalleryWindow();
 // Interactive fixture isolation remains available through the existing desktop API.
 const newWindow=app.waitForEvent("window",{timeout:30000});
 await page.evaluate(()=>window.architect.captureUiScreen({scenario:"knowledge",theme:"dark",viewport:"1320x850",interactive:true}));
 const refWindow=await newWindow;
 await refWindow.getByRole("heading",{name:"Knowledge",exact:true}).waitFor();
 assert.equal(await refWindow.evaluate(()=>typeof window.architect.captureUiScreen),"undefined");
 const fixtureProjects=await refWindow.evaluate(()=>window.architect.call("project.list",{}));
 assert.ok(fixtureProjects.items.every(p=>p.name.startsWith("Fixture")));
 const referenceHandle=await app.browserWindow(refWindow);
 const nativeRef=await referenceHandle.evaluate(w=>({parent:w.getParentWindow()?.id,visible:w.isVisible(),focused:w.isFocused()}));
 const ownerHandle=await app.browserWindow(page);assert.equal(nativeRef.parent,await ownerHandle.evaluate(w=>w.id));await ownerHandle.dispose();
 assert.equal(nativeRef.visible,testMode!=="background");if(!interactive)assert.equal(nativeRef.focused,false);
 const closed=refWindow.waitForEvent("close",{timeout:10000});
 await referenceHandle.evaluate(w=>w.close());await closed;await referenceHandle.dispose();
 const scenarios=["knowledge","documents","architecture","ui-ux","registers","repository","work-items","chat-coordinator","github","chronology","ai-local","ai-remote","ai-inspector","settings","archive"];
 for(const scenario of scenarios){
   const installed=await page.evaluate(scenario=>window.architect.captureUiScreen({scenario,theme:"dark",viewport:"1320x850"}),scenario);
   assert.equal(installed.source,"electron-renderer-fixture");assert.equal(installed.scenario,scenario);assert.equal(installed.imageSize.width,1320);assert.equal(installed.imageSize.height,850);assert.ok(installed.hex.startsWith("89504e470d0a1a0a"));
   await writeFile("artifacts/ui/native-reference-"+scenario+".png",Buffer.from(installed.hex,"hex"));
 }
 const light=await page.evaluate(()=>window.architect.captureUiScreen({scenario:"ui-ux",theme:"light",viewport:"850x580"}));assert.equal(light.theme,"light");assert.ok(light.hex.startsWith("89504e470d0a1a0a"));await writeFile("artifacts/ui/native-reference-ui-ux-light.png",Buffer.from(light.hex,"hex"));
 assert.equal(await page.evaluate(async()=>{try{await window.architect.captureUiScreen({scenario:"file:///C:/Windows/win.ini",theme:"dark",viewport:"1320x850"});return false;}catch{return true;}}),true);
 console.log("NATIVE_REFERENCE PASS fifteen actual Electron screens, light compact view, fullscreen and interactive navigation, separate fixture API");
 // Authoring regressions use the existing source-acquisition entry point.
 await page.evaluate(projectId=>window.architect.call("architecture.save",{projectId,id:crypto.randomUUID(),revision:null,name:"Smoke UI prototype",kind:"UI pattern",status:"Planned",description:"",model:{ui:{key:"prototype.smoke",subtype:"Prototype",provenance:"Declared",initialScreen:"Main",scenarios:[],nodes:[{id:crypto.randomUUID(),kind:"Button",label:"Action",value:"",screen:"Main",targetScreen:"",variant:"primary",state:"Default"}]}}}),project.id);
 async function inspectStudioFixture(){
  await desktopAction(page,"Chronology");
  await page.getByRole("button",{name:"Design chronology from source",exact:true}).click();
  await page.getByRole("textbox",{name:"Search Lab",exact:true}).fill("prototype.smoke");
  await desktopTest.confirmRendererAction(page,()=>page.locator(".arch-list").getByRole("button",{name:"Smoke UI prototype",exact:true}).click(),true,/Discard unsaved architecture changes/);
  await page.getByRole("button",{name:"Concept",exact:true}).click();
 }
 await inspectStudioFixture();
 await page.getByRole("button",{name:"Open Prototype Studio",exact:true}).click();
 const studio=page.getByRole("dialog",{name:"Prototype Studio",exact:true});
 await studio.waitFor();
 await studio.getByRole("button",{name:"Add screen",exact:true}).click();
 await studio.getByRole("button",{name:"Concept shapes",exact:true}).click();
 await studio.getByRole("button",{name:"Insert Heading",exact:true}).click();
 await studio.getByRole("textbox",{name:"Element label",exact:true}).fill("Destination screen");
 await studio.getByRole("button",{name:"Main · Start",exact:true}).click();
 await studio.getByRole("button",{name:"Library",exact:true}).click();
 await studio.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.button");
 await studio.locator(".studio-rail").getByRole("button",{name:"Button",exact:true}).click();
 await studio.getByRole("textbox",{name:"Element label",exact:true}).fill("Native saved Button");
 await studio.getByRole("combobox",{name:"Instance size",exact:true}).selectOption("large");
 await studio.getByRole("combobox",{name:"Instance icon",exact:true}).selectOption("save");
 await studio.locator('[data-native-binding="component.button"] button[data-size=large]').waitFor();
 await studio.getByRole("button",{name:"Select Action",exact:true}).click();
 await studio.getByRole("spinbutton",{name:"Element x",exact:true}).fill("120");
 const initialWidth=Number(await studio.getByRole("spinbutton",{name:"Element width",exact:true}).inputValue());
 await studio.getByRole("button",{name:"Select Action",exact:true}).focus();await page.keyboard.press("Alt+ArrowRight");
 assert.ok(Number(await studio.getByRole("spinbutton",{name:"Element width",exact:true}).inputValue())>initialWidth);
 await studio.getByRole("combobox",{name:"Navigate to screen",exact:true}).selectOption("Screen 2");
 await studio.getByRole("button",{name:"Preview full screen",exact:true}).click();
 const presentation=page.getByRole("dialog",{name:"Full screen prototype",exact:true});
 await presentation.getByRole("button",{name:"Action",exact:true}).click();
 await presentation.getByRole("heading",{name:"Destination screen",exact:true}).waitFor();
 await page.keyboard.press("Escape");await presentation.waitFor({state:"detached"});
 // A separate screen exercises real Core persistence of native composition.
 await studio.getByRole("button",{name:"Add screen",exact:true}).click();
 await studio.getByRole("combobox",{name:"Screen layout",exact:true}).selectOption("column");
 await studio.getByRole("combobox",{name:"Screen layout padding",exact:true}).selectOption("0");
 await studio.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.architect-shell");
 await studio.locator(".studio-rail").getByRole("button",{name:"ArchitectShell",exact:true}).click();
 await studio.getByRole("combobox",{name:"Width sizing",exact:true}).selectOption("fill");
 await studio.getByRole("combobox",{name:"Height sizing",exact:true}).selectOption("fill");
 await studio.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("layout.workspace-page");
 await studio.locator(".studio-rail").getByRole("button",{name:"WorkspacePage",exact:true}).click();
 await studio.getByRole("combobox",{name:"Parent container",exact:true}).selectOption({label:"ArchitectShell"});
 await studio.getByRole("combobox",{name:"Height sizing",exact:true}).selectOption("fill");
 await studio.getByRole("textbox",{name:"Element label",exact:true}).fill("Composed workspace");
 await studio.getByRole("textbox",{name:"Find catalogue component",exact:true}).fill("component.button");
 await studio.locator(".studio-rail").getByRole("button",{name:"Button",exact:true}).click();
 await studio.getByRole("combobox",{name:"Parent container",exact:true}).selectOption({label:"Composed workspace"});
 await studio.getByRole("textbox",{name:"Element label",exact:true}).fill("Native composed action");
 await studio.locator('[data-native-binding="component.architect-shell"] [data-native-binding="layout.workspace-page"] [data-native-binding="component.button"]').waitFor();
 await studio.getByRole("button",{name:"Close Prototype Studio",exact:true}).click();
 await page.getByRole("button",{name:"Save entity",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Architecture saved"}).waitFor();
 await desktopAction(page,"Architecture");
 await page.getByRole("heading",{name:"Architecture",exact:true}).waitFor();
 assert.equal(await page.getByRole("combobox",{name:"Lab subtype filter"}).count(),0);
 await inspectStudioFixture();
 await page.getByRole("button",{name:"Open Prototype Studio",exact:true}).click();
 await page.getByRole("dialog",{name:"Prototype Studio",exact:true}).getByRole("button",{name:"Main · Start",exact:true}).click();
 await page.getByRole("dialog",{name:"Prototype Studio",exact:true}).getByRole("button",{name:"Select Action",exact:true}).click();
 assert.equal(await page.getByRole("dialog",{name:"Prototype Studio",exact:true}).getByRole("spinbutton",{name:"Element x",exact:true}).inputValue(),"120");
 const nativeSaved=page.getByRole("dialog",{name:"Prototype Studio",exact:true}).locator('[data-native-binding="component.button"] button[data-size=large]');await nativeSaved.waitFor();assert.equal(await nativeSaved.locator("svg").count(),1);
 await page.getByRole("dialog",{name:"Prototype Studio",exact:true}).getByRole("button",{name:"Screen 3",exact:true}).click();
 const persistedShell=page.getByRole("dialog",{name:"Prototype Studio",exact:true}).locator('[data-native-binding="component.architect-shell"]');
 await persistedShell.locator('[data-native-binding="layout.workspace-page"] [data-native-binding="component.button"]').waitFor();
 assert.ok(await persistedShell.locator(".sidebar").count());
 console.log("COMPOSED_STUDIO PASS native shared shell, nested page and action persisted through Core save/reopen");
 await page.getByRole("button",{name:"Close Prototype Studio",exact:true}).click();
 console.log("PROTOTYPE_STUDIO PASS screen creation, geometry, interactive fullscreen navigation and persisted reopen");
 console.log("Lab: independent navigation, imported catalogue, exact key, native composer and persisted preview PASS");
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();

 await desktopAction(page,"New record");
 await page.getByRole("textbox",{name:"Record title",exact:true}).fill("Initial design choice");
 await page.getByRole("combobox",{name:"Type",exact:true}).selectOption("Decision");
 await page.getByRole("button",{name:"Save",exact:true}).click();await page.getByText("Saved locally",{exact:true}).waitFor();
 await desktopAction(page,"New record");
 await page.getByRole("textbox",{name:"Record title",exact:true}).fill("Replacement design choice");
 await page.getByRole("combobox",{name:"Type",exact:true}).selectOption("Decision");
 await page.getByRole("button",{name:"Save",exact:true}).click();await page.getByText("Saved locally",{exact:true}).waitFor();
 await knowledgeSearch(page);await page.getByRole("textbox",{name:"Search knowledge",exact:true}).fill("Initial design choice");
 await page.getByRole("button",{name:/Initial design choice/}).click();
 await page.getByRole("heading",{name:"Initial design choice",level:2,exact:true}).waitFor();
 await recordTools(page);
 if(!await ownButton(page,"Choose successor").waitFor({timeout:1500}).then(()=>true,()=>false))await page.getByRole("button",{name:"Decision links",exact:true}).click();
 await page.getByRole("button",{name:"Choose successor",exact:true}).click();
 await page.getByRole("textbox",{name:"Find successor",exact:true}).fill("Replacement design choice");
 await page.getByRole("button",{name:"Search decisions",exact:true}).click();
 await page.getByRole("button",{name:/Replacement design choice/}).click();
 await page.getByRole("textbox",{name:"Supersession rationale",exact:true}).fill("Simpler persistence");
 await page.getByRole("button",{name:"Save supersession",exact:true}).click();
 await page.getByText("Decision relationship saved",{exact:true}).waitFor();
 await ownButton(page,"Read").click();
 await page.getByText("Superseded decision",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Replacement design choice",exact:true}).waitFor();
 await recordTools(page);if(!await ownButton(page,"Correct link").isVisible())await page.getByRole("button",{name:"Decision links",exact:true}).click();
 await page.getByRole("button",{name:"Correct link",exact:true}).click();
 await page.getByRole("textbox",{name:"Correction reason",exact:true}).fill("Correction preserves history");
 await page.getByRole("button",{name:"Save correction",exact:true}).click();
 await recordTools(page);await page.getByRole("button",{name:"Decision links",exact:true}).click();
 await page.getByText("Current decision",{exact:true}).waitFor();
 await page.getByText("Correction preserves history",{exact:true}).waitFor();
 await desktopAction(page,"Chronology");
 await page.getByRole("button",{name:"New event",exact:true}).click();
 await page.getByRole("textbox",{name:"Record title",exact:true}).fill("Editorial milestone");
 await page.getByLabel("Event date",{exact:true}).fill("2026-01-15");
 await page.getByRole("button",{name:"Save",exact:true}).click();await page.getByText("Saved locally",{exact:true}).waitFor();
 await desktopAction(page,"Chronology");
 await page.getByRole("button",{name:/Editorial milestone.*2026-01-15/}).waitFor();
 await assertSharedUi(page,"chronology",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 console.log("Editorial chronology and decision supersession: persisted links, actual navigation and dated event PASS");
 await desktopAction(page,"Documents");
 await desktopAction(page,"New document");
 await page.getByRole("textbox",{name:"Document title",exact:true}).fill("Smoke manual");
 await page.getByRole("button",{name:"Save document",exact:true}).click();
 await page.getByRole("button",{name:"Add root section",exact:true}).click();
 await page.getByRole("textbox",{name:"Section title",exact:true}).fill("Getting started");
 await documentTools(page);await page.getByRole("textbox",{name:"Section Markdown",exact:true}).fill("Welcome to the manual.");
 await page.getByRole("button",{name:"Save section",exact:true}).click();
 await page.getByRole("button",{name:"Add child section",exact:true}).click();
 await page.getByRole("textbox",{name:"Section title",exact:true}).fill("Configuration");
 await documentTools(page);await page.getByRole("textbox",{name:"Section Markdown",exact:true}).fill("First version.");
 await page.getByRole("button",{name:"Save section",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Section saved"}).waitFor();
 await documentTools(page);await page.getByRole("textbox",{name:"Section Markdown",exact:true}).fill("Revised configuration.");
 await page.getByRole("button",{name:"Save section",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Section saved"}).waitFor();
 await page.getByRole("button",{name:"Section history",exact:true}).click();
 await page.getByText("r1 · Configuration",{exact:true}).waitFor();
 await assertSharedUi(page,"documents",{snapshot:true,app});
 await documentTools(page);await page.getByRole("textbox",{name:"Section Markdown",exact:true}).fill("Discardable document draft");
 // Native message boxes were stubbed earlier for file import; exercise the
 // actual renderer guard with deterministic confirm responses, not a second
 // competing CDP dialog handler.
 await page.evaluate(()=>{window.__originalConfirm=window.confirm;window.__guardPrompts=[];window.confirm=m=>{window.__guardPrompts.push(m);return false;};});
 await page.getByRole("tab",{name:"Records",exact:true}).click();
 await documentTools(page);assert.equal(await page.getByRole("textbox",{name:"Section Markdown",exact:true}).inputValue(),"Discardable document draft");
 assert.ok((await page.evaluate(()=>window.__guardPrompts)).some(m=>m.includes("unsaved document")));
 await page.evaluate(()=>{window.confirm=m=>{window.__guardPrompts.push(m);return true;};});
 await page.getByRole("tab",{name:"Records",exact:true}).click();
 await page.evaluate(()=>{window.confirm=window.__originalConfirm;delete window.__originalConfirm;delete window.__guardPrompts;});
 await reopenConfiguration(page);
 await documentTools(page);assert.equal(await page.getByRole("textbox",{name:"Section Markdown",exact:true}).inputValue(),"Revised configuration.");
 await assertSharedUi(page,"documents",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 console.log("Documents: hierarchy, section editing, revisions and reopen PASS");
 await desktopAction(page,"Architecture");
 await page.locator(".arch-list").getByRole("button",{name:/^Smoke core Component/}).click();await entityTools(page);
 for(const [kind,query,relation] of [["document","Smoke manual","documents"],["section","Configuration","documents"],["work","Smoke implementation","implements"]]){
   await page.getByRole("button",{name:"Add relationship",exact:true}).click();
   await page.getByRole("combobox",{name:"Relationship target type"}).selectOption(kind);
   await page.getByRole("combobox",{name:"Relationship type"}).selectOption(relation);
   await page.getByRole("textbox",{name:"Find relationship target"}).fill(query);
   await page.locator(".arch-picker").getByRole("button",{name:new RegExp("^"+query)}).click();
   await page.getByRole("button",{name:"Save relationship",exact:true}).click();
   await page.locator(".arch-edge").filter({hasText:query}).waitFor();
 }
 await page.getByRole("button",{name:"Open section",exact:true}).click();
 await documentTools(page);assert.equal(await page.getByRole("textbox",{name:"Section Markdown",exact:true}).inputValue(),"Revised configuration.");
 await page.getByRole("button",{name:"Show architecture links",exact:true}).last().click();
 await page.getByRole("button",{name:/Smoke core.*documents/}).click();
 await page.getByRole("button",{name:/^Smoke implementation.*implements/}).click();
 await page.getByRole("textbox",{name:"Work title",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Work title",exact:true}).inputValue(),"Smoke implementation");
 await page.getByRole("button",{name:"Show architecture links",exact:true}).click();
 await page.getByRole("button",{name:/Smoke core.*implements/}).click();
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 console.log("Architecture: actual section and Work Item navigation in both directions PASS");
 await desktopAction(page,"AI context");
 await page.getByRole("checkbox",{name:"Share Work Items and current chat coordination (read only)"}).check();
 await page.getByRole("checkbox",{name:"Share indexed repository source (read only)"}).check();
 await page.getByRole("checkbox",{name:"Share authored architecture",exact:true}).check();
 await page.getByRole("combobox",{name:"Shared document"}).selectOption({label:"Smoke manual"});
 await page.getByRole("checkbox",{name:"Allow creating and updating sections in this document"}).check();
 await page.getByRole("combobox",{name:"Shared register"}).selectOption({label:"Technology register"});
 await page.getByRole("checkbox",{name:"Allow updating cells in this register"}).check();
 await page.getByRole("button",{name:"Enable local MCP",exact:true}).click();await page.getByRole("button",{name:"Disable MCP",exact:true}).waitFor();
 assert.equal((await tool("project_overview",{})).isError,false); // same client, new active grant
 const outline=JSON.parse((await tool("document_outline",{query:"Configuration",budgetBytes:1024})).content[0].text);
 assert.equal(outline.items[0].title,"Configuration");
 const section=outline.items[0];
 const sectionBody=JSON.parse((await tool("get_document_section",{documentId:outline.documentId,id:section.id,revision:section.revision,bodyOffset:0,budgetBytes:1024})).content[0].text);
 assert.equal(sectionBody.value,"Revised configuration.");
 assert.equal((await tool("document_outline",{documentId:randomUUID()})).isError,true);
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await reopenConfiguration(page);
 await documentTools(page);
 const updateArgs={documentId:outline.documentId,id:section.id,revision:section.revision,body:"MCP updated configuration."};
 const savedSection=JSON.parse((await tool("update_document_section",updateArgs)).content[0].text);
 assert.equal(savedSection.saved,true);assert.notEqual(savedSection.revision,section.revision);
 assert.equal((await tool("update_document_section",updateArgs)).isError,true);
 assert.equal((await tool("update_document_section",{...updateArgs,documentId:randomUUID()})).isError,true);
 const editedSection=JSON.parse((await tool("get_document_section",{documentId:outline.documentId,id:section.id,revision:savedSection.revision,bodyOffset:0})).content[0].text);
 assert.equal(editedSection.value,"MCP updated configuration.");
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Section Markdown"]')?.value==="MCP updated configuration.");
 await documentTools(page);await page.getByRole("textbox",{name:"Section Markdown",exact:true}).fill("Unsaved desktop draft.");
 const restoredSection=JSON.parse((await tool("update_document_section",{...updateArgs,revision:savedSection.revision,body:"Revised configuration."})).content[0].text);
 assert.equal(restoredSection.saved,true);
 await page.getByText("AI updated this section. Your draft is preserved; reload before saving.",{exact:true}).waitFor();
 await documentTools(page);assert.equal(await page.getByRole("textbox",{name:"Section Markdown",exact:true}).inputValue(),"Unsaved desktop draft.");
 await page.evaluate(()=>{window.__documentConfirm=window.confirm;window.confirm=()=>true;});
 await page.getByRole("navigation",{name:"Document index"}).getByRole("button",{name:/^Configuration$/}).click();
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Section Markdown"]')?.value==="Revised configuration.");
 await page.evaluate(()=>{window.confirm=window.__documentConfirm;delete window.__documentConfirm;});
 const freshOutline=JSON.parse((await tool("document_outline",{documentId:outline.documentId})).content[0].text);
 const createArgs={documentId:outline.documentId,id:randomUUID(),outlineRevision:freshOutline.outlineRevision,parentId:section.id,title:"MCP authored child",body:"New section from MCP."};
 const newSection=JSON.parse((await tool("create_document_section",createArgs)).content[0].text);assert.equal(newSection.saved,true);assert.equal(newSection.revision,"1");
 await page.getByRole("navigation",{name:"Document index"}).getByRole("button",{name:/^MCP authored child$/}).waitFor();
 assert.deepEqual(JSON.parse((await tool("create_document_section",createArgs)).content[0].text),newSection);
 assert.equal((await tool("create_document_section",{...createArgs,id:randomUUID()})).isError,true);
 assert.equal((await tool("create_document_section",{...createArgs,documentId:randomUUID()})).isError,true);
 const createdBody=JSON.parse((await tool("get_document_section",{documentId:outline.documentId,id:newSection.id,revision:"1",bodyOffset:0})).content[0].text);assert.equal(createdBody.value,"New section from MCP.");
 const authoredChild=page.getByRole("navigation",{name:"Document index"}).getByRole("button",{name:"MCP authored child",exact:true});
 await authoredChild.click();
 const childEditor=page.getByRole("textbox",{name:"Section Markdown",exact:true});
 const childBody="MCP updated child during the deferred refresh.";
 const newDraft="Desktop draft started during the refresh.";
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Section Markdown"]')?.value==="New section from MCP.");
 const sectionRefresh=await deferCoreReply(app,"document.section.get",{documentId:outline.documentId,id:newSection.id},"2");
 try{
  const replay=await tool("update_document_section",{documentId:outline.documentId,id:newSection.id,revision:"1",body:childBody});
  assert.equal(replay.isError,false,replay.content[0]?.text);
  await sectionRefresh.wait();
  await childEditor.fill(newDraft);
  await sectionRefresh.release();
  await page.getByText("AI updated this section. Your draft is preserved; reload before saving.",{exact:true}).waitFor();
  assert.equal(await childEditor.inputValue(),newDraft);
 }finally{await sectionRefresh.release();}
 await desktopTest.confirmRendererAction(page,()=>authoredChild.click(),true,/Discard unsaved section changes/);
 await page.waitForFunction(expected=>document.querySelector('textarea[aria-label="Section Markdown"]')?.value===expected,childBody);
 console.log("MCP DOCUMENT DRAFT PASS delayed refresh kept new desktop input");
 await page.getByRole("button",{name:"Section history",exact:true}).click();
 const firstChildRevision=page.getByRole("button",{name:"r1 · MCP authored child",exact:true});
 await firstChildRevision.click();
 const useHistoricalDraft=page.locator(".wb-accordion-item").filter({has:firstChildRevision}).getByRole("button",{name:"Use as draft",exact:true});
 await useHistoricalDraft.waitFor();
 const peerChildBody="MCP updated child while its historical revision was open.";
 const historyRefresh=await deferCoreReply(app,"document.section.get",{documentId:outline.documentId,id:newSection.id},"3");
 try{
  const replay=await tool("update_document_section",{documentId:outline.documentId,id:newSection.id,revision:"2",body:peerChildBody});
  assert.equal(replay.isError,false,replay.content[0]?.text);
  await historyRefresh.wait();
  await useHistoricalDraft.click();
  await historyRefresh.release();
  await page.getByText("AI updated this section. Your draft is preserved; reload before saving.",{exact:true}).waitFor();
  assert.equal(await childEditor.inputValue(),"New section from MCP.");
 }finally{await historyRefresh.release();}
 await desktopTest.confirmRendererAction(page,()=>authoredChild.click(),true,/Discard unsaved section changes/);
 await page.waitForFunction(expected=>document.querySelector('textarea[aria-label="Section Markdown"]')?.value===expected,peerChildBody);
 console.log("MCP DOCUMENT HISTORY DRAFT PASS delayed refresh kept the historical revision");
 const {table:documentBlockTable,cell:documentBlockCell}=await openDraftTable(page);
 const updatedWithBlockOpen="MCP updated child while the table editor was open.";
 const replay=await tool("update_document_section",{documentId:outline.documentId,id:newSection.id,revision:"3",body:updatedWithBlockOpen});
 assert.equal(replay.isError,false,replay.content[0]?.text);
 await page.getByText("AI updated this section. Your draft is preserved; reload before saving.",{exact:true}).waitFor();
 await verifyBlockDraftPreventsNativeClose(app);
 assert.equal(await documentBlockCell.inputValue(),"0007");
 await documentBlockTable.getByRole("button",{name:"Close table editor",exact:true}).click();
 await authoredChild.click();
 await page.waitForFunction(expected=>document.querySelector('textarea[aria-label="Section Markdown"]')?.value===expected,updatedWithBlockOpen);
 console.log("MCP DOCUMENT BLOCK DRAFT PASS live refresh and native close kept open table input");
 console.log("MCP document section creation: native persistence, hierarchy, UI refresh, safe retry, stale and foreign scope denial PASS");
 await desktopAction(page,"AI context");
 console.log("Documents MCP: scoped outline, exact revision body window, authorized section update, stale and foreign-document denial PASS");
 const unified=JSON.parse((await tool("search_project",{query:"Smoke",domains:["architecture","work"],budgetBytes:2048})).content[0].text);
 assert.ok(unified.items.some(v=>v.domain==="architecture"&&v.title==="Smoke API"));
 assert.ok(unified.items.some(v=>v.domain==="work"&&v.title==="Smoke implementation"));
 console.log("Unified context: grant-filtered multi-domain discovery and single response budget PASS");
 const index=JSON.parse((await tool("repository_overview",{})).content[0].text);assert.ok(index.generation);
 const arch=JSON.parse((await tool("search_architecture",{query:"Smoke API"})).content[0].text);assert.equal(arch.items[0].name,"Smoke API");
 const archId=arch.items[0].id;
 const archRelated=JSON.parse((await tool("architecture_relationships",{id:archId})).content[0].text);assert.equal(archRelated.items[0].target.name,"Smoke core");
 const archSources=JSON.parse((await tool("architecture_relationships",{id:archId,targetKind:"source"})).content[0].text);assert.equal(archSources.items[0].source.symbol,"changed_smoke");
 const anchor=archSources.items[0].source;const anchorText=JSON.parse((await tool("read_source",{path:anchor.path,hash:anchor.hash,generation:anchor.generation,startByte:anchor.startByte,endByte:anchor.endByte})).content[0].text);
 assert.equal(anchorText.text,"fn changed_smoke() {}");
 console.log("Architecture MCP: declared entity, bounded related graph and explicitly scoped source anchor PASS");
 const symbols=JSON.parse((await tool("search_repository",{query:"changed_smoke",kind:"symbols",budgetBytes:1024})).content[0].text);assert.equal(symbols.items[0].name,"changed_smoke");
 const lexicalReply=await tool("search_repository",{query:"énergiecircuit",kind:"text",budgetBytes:1024});
 assert.equal(lexicalReply.isError,false);
 const lexical=JSON.parse(lexicalReply.content[0].text),termHit=lexical.items[0];
 assert.equal(termHit.evidence,"lexical");
 const termSource=await tool("read_source",{path:termHit.path,hash:termHit.hash,generation:lexical.generation,
  startByte:termHit.range.startByte,endByte:termHit.range.endByte});
 assert.equal(JSON.parse(termSource.content[0].text).text,"ÉnergieCircuit");
 console.log("MCP text terms: scoped lexical search and exact UTF-8 read PASS");
 const rustUseReply=await tool("search_repository",{query:"crate::store::StoreEntry",kind:"imports",matchMode:"exact",path:"src/lib.rs",budgetBytes:4096});
 assert.equal(rustUseReply.isError,false,rustUseReply.content[0]?.text);
 const rustUse=JSON.parse(rustUseReply.content[0].text).items[0];
 assert.deepEqual(rustUse.resolution.candidates,["src/store.rs"]);
 assert.equal(rustUse.resolution.status,"candidate");
 console.log("MCP Rust modules: scoped import query returns the declared candidate PASS");
 const rustRefsReply=await tool("search_repository",{query:"StoreEntry",kind:"references",matchMode:"exact",path:"src/lib.rs",budgetBytes:4096});
 assert.equal(rustRefsReply.isError,false,rustRefsReply.content[0]?.text);
 const rustRefs=JSON.parse(rustRefsReply.content[0].text);
 assert.deepEqual(rustRefs.items.map(item=>item.kind),["type use","struct construction"]);
 const rustConstruction=rustRefs.items[1];
 const constructionText=await tool("read_source",{path:rustConstruction.path,hash:rustConstruction.hash,generation:rustRefs.generation,
  startByte:rustConstruction.range.startByte,endByte:rustConstruction.range.endByte});
 assert.equal(JSON.parse(constructionText.content[0].text).text,"StoreEntry");
 const compoundRustReply=await tool("search_repository",{query:"store entry",kind:"references",path:"src/lib.rs",budgetBytes:4096});
 assert.equal(compoundRustReply.isError,false,compoundRustReply.content[0]?.text);
 assert.deepEqual(JSON.parse(compoundRustReply.content[0].text).items,rustRefs.items);
 const literalRustReply=await tool("search_repository",{query:"store entry",kind:"references",matchMode:"exact",path:"src/lib.rs",budgetBytes:4096});
 assert.equal(literalRustReply.isError,false,literalRustReply.content[0]?.text);
 assert.deepEqual(JSON.parse(literalRustReply.content[0].text).items,[]);
 const compoundPathReply=await tool("search_repository",{query:"src store",kind:"files",budgetBytes:2048});
 assert.equal(compoundPathReply.isError,false,compoundPathReply.content[0]?.text);
 assert.deepEqual(JSON.parse(compoundPathReply.content[0].text).items.map(item=>item.path),["src/store.rs"]);
 for(const [domain,query,original,proof] of [["references","store entry","StoreEntry","syntax"],["text","énergie circuit","ÉnergieCircuit","lexical"]]){
  const discoveryReply=await tool("search_project",{query,domains:[domain],budgetBytes:4096});
  assert.equal(discoveryReply.isError,false,discoveryReply.content[0]?.text);
  const discovered=JSON.parse(discoveryReply.content[0].text).items.find(item=>item.title===original);
  assert.equal(discovered?.domain,domain);
  assert.equal(discovered?.evidence,proof);
  const bytes=await tool("read_source",{path:discovered.path,hash:discovered.hash,generation:discovered.generation,
   startByte:discovered.range.startByte,endByte:discovered.range.endByte});
  assert.equal(JSON.parse(bytes.content[0].text).text,original);
 }
 console.log("MCP Rust uses: scoped observations, compound name and path search, exact source read PASS");
 const tsUsesReply=await tool("search_repository",{query:"RecordView",kind:"references",matchMode:"exact",path:"view.tsx",budgetBytes:4096});
 assert.equal(tsUsesReply.isError,false,tsUsesReply.content[0]?.text);
 const tsUses=JSON.parse(tsUsesReply.content[0].text);
 assert.deepEqual(tsUses.items.map(item=>[item.language,item.kind,item.range.line]),[["TSX","type use",2]]);
 const tsType=tsUses.items[0];
 const tsTypeBytes=await tool("read_source",{path:tsType.path,hash:tsType.hash,generation:tsUses.generation,
  startByte:tsType.range.startByte,endByte:tsType.range.endByte});
 assert.equal(JSON.parse(tsTypeBytes.content[0].text).text,"RecordView");
 console.log("MCP TypeScript uses: scoped type observation with exact source read PASS");
 console.log("MCP project discovery: explicitly scoped reference and text domains with exact source read PASS");
 const fact=symbols.items[0],sourceArgs={path:fact.path,hash:fact.hash,generation:symbols.generation,startByte:fact.declarationRange.startByte,endByte:fact.declarationRange.endByte,budgetBytes:1024};
 const evidence=JSON.parse((await tool("read_source",sourceArgs)).content[0].text);assert.equal(evidence.text,"fn changed_smoke() {}");
 assert.equal((await tool("read_source",{...sourceArgs,path:".env"})).isError,true);
 await writeFile(join(source,"example.rs"),"fn stale_smoke() {}\n");
 assert.equal((await tool("read_source",sourceArgs)).isError,true);
 await desktopAction(page,"Repository");
 const completeRepoRescan=async previous=>{
  await page.getByRole("button",{name:"Full rescan",exact:true}).click();
  await page.waitForFunction(async({id,previous})=>{
   const status=await window.architect.call("repository.status",{projectId:id});
   return status.status==="ready"&&status.generation!==previous;
  },{id:project.id,previous});
  await page.locator("button:enabled").filter({hasText:/^Full rescan$/}).waitFor();
  return JSON.parse((await tool("repository_overview",{})).content[0].text).generation;
 };
 // Reconcile edits from the earlier repository journeys before measuring this delta.
 const deltaBase=await completeRepoRescan(JSON.parse((await tool("repository_overview",{})).content[0].text).generation);
 await writeFile(join(source,"example.rs"),"fn stale_smoke() {}\n// delta modification\n");
 await writeFile(join(source,"added-delta.rs"),"pub fn added_delta() {}\n");
 await rm(join(source,"retired-source.rs"));
 await writeFile(join(source,".ignore"),"concealed.rs\n");
 await completeRepoRescan(deltaBase);
 const changesPage=async query=>{
  const result=await tool("repository_changes",query);
  assert.equal(result.isError,false,result.content[0]?.text);
  return JSON.parse(result.content[0].text);
 };
 const deltaStart=await changesPage({sinceGeneration:deltaBase,limit:1,budgetBytes:2048});
 assert.equal(deltaStart.nextOffset,1);
 assert.equal(deltaStart.removed,1,JSON.stringify(deltaStart));
 assert.equal(deltaStart.partial,true);
 assert.equal((await tool("repository_changes",{offset:1})).isError,true);
 const remaining=await changesPage({generation:deltaStart.generation,sinceGeneration:deltaBase,offset:deltaStart.nextOffset});
 const changes=[...deltaStart.items,...remaining.items];
 for(const [path,kind] of [["added-delta.rs","added"],["example.rs","modified"],["retired-source.rs","removed"]]){
  assert.equal(changes.find(item=>item.path===path)?.kind,kind);
 }
 assert.equal(changes.some(item=>item.path==="concealed.rs"),false);
 const findIndexChanges=page.getByRole("button",{name:"Index changes",exact:true});
 if(!await findIndexChanges.isVisible())await page.getByText("Index details",{exact:true}).click();
 await findIndexChanges.click();
 const indexChanges=page.getByRole("dialog",{name:"Index changes",exact:true});
 await indexChanges.getByText("retired-source.rs · Removed",{exact:true}).waitFor();
 await indexChanges.getByRole("button",{name:/^added-delta.rs.*Added/}).click();
 await page.locator(".source-code").filter({hasText:"pub fn added_delta()"}).waitFor();
 await desktopAction(page,"AI context");
 console.log("Repository index changes: paginated scoped delta, hidden path protection and desktop source navigation PASS");
 // Reattaching the same path after a different root cannot resurrect a grant.
 const otherRoot=join(data,"different-root");await mkdir(otherRoot);
 await page.evaluate(async({project,otherRoot,source})=>{await window.architect.call("project.update",{projectId:project.id,name:project.name,root:otherRoot});await window.architect.call("project.update",{projectId:project.id,name:project.name,root:source});},{project,otherRoot,source});
 assert.equal((await tool("repository_overview",{})).isError,true);
 assert.equal((await tool("repository_changes",{generation:deltaStart.generation})).isError,true);
 console.log("MCP source scope: opt-in, bounded syntax search, exact source range, excluded/stale source denial, attachment revocation PASS");
 const work=JSON.parse((await tool("list_work_items",{})).content[0].text);assert.equal(work.items[0].title,"Smoke implementation");
 const coreArch=JSON.parse((await tool("search_architecture",{query:"Smoke core"})).content[0].text).items[0].id;
 const cloudEntity={id:randomUUID(),name:"Cloud prototype",kind:"UI pattern",status:"Planned",description:"MCP smoke",model:{ui:{subtype:"Prototype",key:"prototype.cloud-smoke",provenance:"Declared",frames:[{name:"Main",width:800,height:500,background:"#183048"}],initialScreen:"Main",nodes:[{id:randomUUID(),kind:"Heading",label:"MCP prototype",value:"",variant:"primary",state:"Default",screen:"Main",rect:{x:24,y:24,width:400,height:64},appearance:{color:"#ffffff",fontSize:24}}]}}};
 assert.equal((await tool("create_architecture_entity",cloudEntity)).isError,true);
 const sectionLinks=JSON.parse((await tool("architecture_relationships",{id:coreArch,targetKind:"section"})).content[0].text);assert.equal(sectionLinks.items[0].target.id,section.id);
 const workLinks=JSON.parse((await tool("architecture_relationships",{id:coreArch,targetKind:"work"})).content[0].text);assert.equal(workLinks.items[0].target.id,work.items[0].id);
 const task=JSON.parse((await tool("context_for_task",{id:work.items[0].id,budgetBytes:2048})).content[0].text);assert.equal(task.work.id,work.items[0].id);assert.equal(task.linkedArchitecture[0].id,coreArch);
 const chat=JSON.parse((await tool("list_chat_slots",{})).content[0].text);assert.equal(chat.items[0].availability,"Free");
 const reg=JSON.parse((await tool("shared_register_info",{})).content[0].text);const columnId=reg.items[0].id;
 const rows=JSON.parse((await tool("query_register",{registerId:reg.registerId,columnIds:[columnId]})).content[0].text);const rowId=rows.items[0].rowId;
 assert.equal(rows.items[0].cells[columnId].value,"Rust");
 const filterArgs={registerId:reg.registerId,columnIds:[columnId],budgetBytes:768};
 const matchFilter=await tool("query_register",{...filterArgs,filters:[{columnId,operator:"eq",value:"Rust"},{columnId,operator:"notNull"}]});
 assert.equal(matchFilter.isError,false);
 assert.ok(Buffer.byteLength(JSON.stringify(matchFilter))<=768);
 assert.equal(JSON.parse(matchFilter.content[0].text).items[0].rowId,rowId);
 const noMatch=await tool("query_register",{...filterArgs,filters:[{columnId,operator:"null"}]});
 assert.equal(noMatch.isError,false);
 assert.deepEqual(JSON.parse(noMatch.content[0].text).items,[]);
 assert.equal((await tool("query_register",{...filterArgs,filters:[{columnId,operator:"eq",value:false}]})).isError,true);
 assert.equal((await tool("query_register",{...filterArgs,filters:[{columnId:randomUUID(),operator:"notNull"}]})).isError,true);
 console.log("MCP register filters: typed predicates, bounded output and invalid column/type rejection PASS");
 const denied=await tool("query_register",{registerId:randomUUID(),columnIds:[columnId]});assert.equal(denied.isError,true);
 const cell=JSON.parse((await tool("set_register_cell",{registerId:reg.registerId,rowId,columnId,revision:rows.items[0].cells[columnId].revision,value:"Rust + SQLite"})).content[0].text);assert.equal(cell.saved,true);
 const read=JSON.parse((await tool("get_register_cell",{registerId:reg.registerId,rowId,columnId})).content[0].text);assert.equal(read.value,"Rust + SQLite");
 await page.getByRole("button",{name:"Disable MCP",exact:true}).click();await assertSharedUi(page,"ai-context",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"Registers");await page.getByRole("button",{name:"Technology register",exact:true}).click();
 await page.getByRole("textbox",{name:"Technology row 1",exact:true}).waitFor();
 assert.equal(await page.getByRole("textbox",{name:"Technology row 1",exact:true}).inputValue(),"Rust + SQLite");
 console.log("MCP sharing: default denial, pinned connection, collaboration read, register scope, cell write and UI persistence PASS");
 await assertSharedUi(page,"registers",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await desktopAction(page,"AI context");
 await page.getByRole("button",{name:"Enable local MCP",exact:true}).click();await page.getByRole("button",{name:"Disable MCP",exact:true}).waitFor();
 const localConfig=JSON.parse(await readFile(join(mcpData,"mcp-local.json"),"utf8"));
 await page.getByRole("tab",{name:"Remote connection",exact:true}).click();
 assert.equal(await page.getByRole("button",{name:"Enable remote grant",exact:true}).isEnabled(),false);
 assert.equal(await page.evaluate(async p=>{try{await window.architect.mcpEnable(p,false,{},"remote");return false;}catch{return true;}},project.id),true);
 await assertSharedUi(page,"remote-connection",{snapshot:true,app});
 await page.getByRole("checkbox",{name:"I authorize the selected data for the private remote connection"}).check();
 await page.getByRole("button",{name:"Enable remote grant",exact:true}).click();await page.getByRole("button",{name:"Disable remote grant",exact:true}).waitFor();
 const remoteConfig=JSON.parse(await readFile(join(mcpData,"mcp-remote.json"),"utf8"));
 assert.notEqual(remoteConfig.token,localConfig.token);assert.notEqual(remoteConfig.port,localConfig.port);
 client.stdin.end();client.kill();config=join(mcpData,"mcp-remote.json");connect();await initialize();
 assert.equal(JSON.parse((await tool("project_overview",{})).content[0].text).projectId,remoteConfig.projectId);
 assert.equal((await tool("create_knowledge",create)).isError,true);
 assert.equal((await tool("create_architecture_entity",cloudEntity)).isError,true);
 assert.equal((await tool("ui_list",{})).isError,true);
 await page.getByRole("button",{name:"Disable remote grant",exact:true}).click();
 await page.getByRole("checkbox",{name:"Enable Lab previews and captures",exact:true}).check();
 await page.getByRole("checkbox",{name:"Share authored architecture",exact:true}).check();
 await page.getByRole("checkbox",{name:"Allow creating and updating architecture entities and relationships",exact:true}).check();
 await page.getByRole("button",{name:"Enable remote grant",exact:true}).click();await page.getByRole("button",{name:"Disable remote grant",exact:true}).waitFor();
 client.stdin.end();client.kill();connect();await initialize();
 const readTool=async(name,args)=>{const r=await tool(name,args);assert.equal(r.isError,false,JSON.stringify(r));return JSON.parse(r.content[0].text);};
 const aReceipt=await readTool("create_architecture_entity",cloudEntity);assert.equal(aReceipt.revision,"1");
 const lab=await readTool("ui_list",{});assert.ok(lab.scenarios.includes("knowledge"));
 const rendered=await readTool("ui_capture_prototype",{id:cloudEntity.id,revision:"1",screen:"Main",theme:"dark",viewport:"1320x850"});
 assert.equal(rendered.source,"electron-declarative-prototype");assert.equal(rendered.revision,"1");assert.equal(rendered.screen,"Main");assert.ok(rendered.imageSize.width>=760);
 const renderedPng=await tool("ui_screenshot",{id:rendered.id});assert.equal(renderedPng.isError,false);assert.equal(renderedPng.content[1].mimeType,"image/png");
 await mkdir("artifacts/ui",{recursive:true});await writeFile("artifacts/ui/prototype-studio-mcp.png",Buffer.from(renderedPng.content[1].data,"base64"));
 assert.equal((await tool("ui_capture_prototype",{id:cloudEntity.id,revision:"1",screen:"Missing",theme:"dark",viewport:"1320x850"})).isError,true);
 console.log("PROTOTYPE_STUDIO_MCP PASS exact-revision PNG and missing-screen denial");
 const canonicalEntity={id:randomUUID(),name:"Canonical Lab smoke",kind:"UI pattern",status:"Planned",description:"Inspect native iframe, not editor chrome",model:{ui:{subtype:"Prototype",key:"prototype.cloud-canonical-smoke",provenance:"Declared",frames:[{name:"Main",width:800,height:500,background:"",compositionVersion:1}],initialScreen:"Main",nodes:[{id:randomUUID(),kind:"Button",label:"Canonical Lab button",value:"",variant:"primary",state:"Default",screen:"Main",rect:{x:0,y:0,width:1,height:1},componentKey:"component.button",componentRevision:"1"}]}}};
 const canonicalReceipt=await readTool("create_architecture_entity",canonicalEntity);
 const canonicalCapture=await readTool("ui_capture_prototype",{id:canonicalEntity.id,revision:canonicalReceipt.revision,screen:"Main",theme:"light",viewport:"1320x850"});
 assert.equal(canonicalCapture.imageSize.width,1320);assert.equal(canonicalCapture.imageSize.height,850);
 const canonicalInspection=await readTool("ui_inspect",{id:canonicalCapture.id});assert.equal(canonicalInspection.coverage.controls,1);assert.equal(canonicalInspection.viewport.width,1320);
 const canonicalPng=await tool("ui_screenshot",{id:canonicalCapture.id});assert.equal(canonicalPng.isError,false);await writeFile("artifacts/ui/prototype-ucs-mcp.png",Buffer.from(canonicalPng.content[1].data,"base64"));
 console.log("UCS_LAB_NATIVE PASS exact viewport, actual canonical iframe diagnostics and PNG");
 const capture=await readTool("ui_capture",{scenario:"knowledge",theme:"dark",viewport:"1320x850"});assert.equal(capture.source,"electron-renderer-fixture");
 assert.ok(capture.imageSize.width>800&&capture.imageSize.height>500);
 const screen=await tool("ui_screenshot",{id:capture.id});assert.equal(screen.isError,false,JSON.stringify(screen).slice(0,300));assert.equal(screen.content[1].type,"image");assert.equal(screen.content[1].mimeType,"image/png");
 const pixels=Buffer.from(screen.content[1].data,"base64");assert.ok(pixels.length>10000);assert.equal(pixels.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
 const inspected=await readTool("ui_inspect",{id:capture.id});assert.ok(inspected.coverage.inspectedNodes>10);assert.equal(inspected.activePage,"Knowledge");
 const chatCapture=await readTool("ui_capture",{scenario:"chat-coordinator",theme:"dark",viewport:"1320x850"});const chatInspection=await readTool("ui_inspect",{id:chatCapture.id});assert.equal(chatInspection.activePage,"Chat Coordinator");console.log("LAB ACTIVE PAGE PASS hidden Knowledge is not reported as the visible workspace");
 const same=await readTool("ui_compare",{id:capture.id,baselineId:capture.id});assert.equal(same.changedPixels,0);
 const attached=await readTool("ui_attach_capture",{id:cloudEntity.id,revision:"1",captureId:capture.id});assert.equal(attached.revision,"2");
 assert.equal((await tool("ui_attach_capture",{id:cloudEntity.id,revision:"1",captureId:capture.id})).isError,true);
 const attachedRecord=await page.evaluate(({p,id})=>window.architect.call("architecture.get",{projectId:p,id}),{p:project.id,id:cloudEntity.id});assert.equal(attachedRecord.model.ui.assets[0].hash,capture.sha256);
 await mkdir("artifacts/ui",{recursive:true});await writeFile("artifacts/ui/ux-lab-knowledge.png",pixels);
 console.log("NATIVE_UI_LAB PASS scoped remote stdio, rendered Electron PNG, DOM audit, pixel comparison, exact-revision managed asset attachment");
 const aUpdated=await readTool("update_architecture_entity",{id:cloudEntity.id,revision:"2",patch:{description:"Changed through MCP"}});
 assert.equal(aUpdated.revision,"3");assert.equal((await tool("update_architecture_entity",{id:cloudEntity.id,revision:"1",patch:{description:"Stale"}})).isError,true);
 const rel=await readTool("create_architecture_relationship",{id:randomUUID(),fromId:cloudEntity.id,relation:"uses",targetKind:"entity",targetId:coreArch,rationale:"Smoke"});
 const rel2=await readTool("update_architecture_relationship",{id:rel.id,revision:rel.revision,rationale:"Revised"});
 const rel3=await readTool("archive_architecture_relationship",{id:rel.id,revision:rel2.revision});
 const oldLinks=await readTool("architecture_relationships",{id:cloudEntity.id,archived:true});assert.equal(oldLinks.items[0].id,rel.id);
 await readTool("restore_architecture_relationship",{id:rel.id,revision:rel3.revision});
 const aArchived=await readTool("archive_architecture_entity",{id:cloudEntity.id,revision:aUpdated.revision});
 const oldEntities=await readTool("search_architecture",{query:"prototype.cloud-smoke",archived:true});assert.equal(oldEntities.items[0].id,cloudEntity.id);
 const restored=await readTool("restore_architecture_entity",{id:cloudEntity.id,revision:aArchived.revision});
 const persisted=await page.evaluate(({p,id})=>window.architect.call("architecture.get",{projectId:p,id}),{p:project.id,id:cloudEntity.id});assert.equal(persisted.revision,restored.revision);assert.equal(persisted.description,"Changed through MCP");assert.equal(persisted.model.ui.key,"prototype.cloud-smoke");
 assert.equal((await tool("create_knowledge",create)).isError,true);
 console.log("Architecture MCP write: explicit independent remote grant, create/update/archive/restore entities and edges, stale revision, persisted UI model PASS");
 await page.getByRole("button",{name:"Disable remote grant",exact:true}).click();
 assert.equal((await tool("project_overview",{})).isError,true);
 const localStill=JSON.parse(await readFile(join(mcpData,"mcp-local.json"),"utf8"));assert.equal(localStill.token,localConfig.token);
 client.stdin.end();client.kill();config=join(mcpData,"mcp-local.json");connect();await initialize();assert.equal((await tool("project_overview",{})).isError,false);
 await page.getByRole("tab",{name:"Local connection",exact:true}).click();await page.getByRole("button",{name:"Disable MCP",exact:true}).click();
 console.log("Separate tunnel-facing stdio grant: explicit opt-in, read-only default, distinct tokens, independent revocation PASS (no external tunnel)");
 await page.getByRole("checkbox",{name:"Share Work Items and current chat coordination (read only)"}).check();
 await page.getByRole("checkbox",{name:"Enable Direction delegation and Work Item writes"}).check();
 await page.getByRole("button",{name:"Enable local MCP",exact:true}).click();
 await page.getByRole("button",{name:"Disable MCP",exact:true}).waitFor();
 client.stdin.end();client.kill();connect();await initialize();
 assert.equal((await tool("current_chat",{})).isError,true);
 const coordinatorWorkId=randomUUID();
 const workReceipt=JSON.parse((await tool("save_work_item",{requestId:randomUUID(),id:coordinatorWorkId,title:"Coordinator smoke task",objective:"Implement scoped delivery",status:"Open",nextAction:"",owner:"",area:"",priority:"Normal",links:""})).content[0].text);
 assert.equal(workReceipt.saved,true);
 const slots=JSON.parse((await tool("list_chat_slots",{availability:"Free"})).content[0].text);
 const target=slots.items[0];assert.ok(target);
 const reserveArgs={requestId:randomUUID(),id:target.id,conversationId:target.conversationId,revision:target.revision,workIds:[coordinatorWorkId],brief:"Implement and deliver"};
 const reservation=JSON.parse((await tool("reserve_chat",reserveArgs)).content[0].text);assert.equal(reservation.availability,"Reserved");
 await page.getByRole("button",{name:"New worker grant",exact:true}).click();
 await page.getByRole("combobox",{name:"Worker chat slot"}).selectOption(target.conversationId);
 await page.getByRole("button",{name:"Create worker grant",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Worker grant created"}).waitFor();
 const workerGrants=await page.evaluate(p=>window.architect.workerList(p,"local"),project.id);
 assert.equal(workerGrants.length,1);const workerGrant=workerGrants[0];assert.equal(workerGrant.workerConversationId,target.conversationId);
 const workerCfg=JSON.parse(await readFile(workerGrant.configPath,"utf8"));const directionCfg=JSON.parse(await readFile(join(mcpData,"mcp-local.json"),"utf8"));
 assert.notEqual(workerCfg.token,directionCfg.token);
 const second=await page.evaluate(async({p,id,req})=>window.architect.call("chat.create",{projectId:p,id,requestId:req,label:"Smoke worker 2",role:"QA",area:"Verification",provider:"ChatGPT",link:""}),{p:project.id,id:randomUUID(),req:randomUUID()});
 const secondGrant=await page.evaluate(({p,s})=>window.architect.workerEnable(p,{workerSlotId:s.id,workerConversationId:s.conversationId},"local"),{p:project.id,s:second});
 const secondCfg=JSON.parse(await readFile(secondGrant.configPath,"utf8"));assert.notEqual(secondCfg.token,workerCfg.token);assert.notEqual(secondCfg.port,workerCfg.port);
 const workerBundles=await mkdtemp(resolve(".architect-worker-bundles-"));
 const setup=join(workerBundles,"setup");
 async function bindWorker(grant){
  const suffix=grant.grantId.slice(0,8),name="architect-worker-"+suffix;
  const descriptor=join(workerBundles,name+".json"),archive=join(workerBundles,name+".zip"),expanded=join(workerBundles,name);
  const command={command:grant.bridge,args:["--config",grant.configPath]};
  await writeFile(descriptor,JSON.stringify({mcpServers:{[name]:command}}));
  execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-File",join(setup,"Bind-ArchitectLocal.ps1"),
   "-OutputZip",archive,"-ClientConfigPath",descriptor],{windowsHide:true,stdio:"pipe"});
  await mkdir(expanded);
  execFileSync("tar.exe",["-xf",archive,"-C",expanded],{windowsHide:true,stdio:"pipe"});
  const manifest=JSON.parse(await readFile(join(expanded,"plugin.json"),"utf8"));
  assert.equal(manifest.name,"architect-local-worker-"+grant.grantId);
  const mcp=JSON.parse(await readFile(join(expanded,"mcp.json"),"utf8"));
  assert.deepEqual(mcp.mcpServers,{[name]:{...command,type:"stdio"}});
  return mcp.mcpServers[name];
 }
 let firstBinding,secondBinding;
 try{
  execFileSync(process.execPath,[resolve("scripts/prepare-remote-plugin.mjs"),setup,"local"],{windowsHide:true,stdio:"pipe"});
  firstBinding=await bindWorker(workerGrant);secondBinding=await bindWorker(secondGrant);
 }finally{await rm(workerBundles,{recursive:true,force:true});}
 const firstPeer=createBridge(firstBinding.args[1],firstBinding.command),secondPeer=createBridge(secondBinding.args[1],secondBinding.command);
 try{
  await Promise.all([firstPeer.initialize(),secondPeer.initialize()]);
  const [direction,assigned,other,denied]=await Promise.all([
   tool("project_overview",{}),firstPeer.tool("assigned_work",{id:coordinatorWorkId}),
   secondPeer.tool("current_chat",{}),secondPeer.tool("assigned_work",{id:coordinatorWorkId})
  ]);
  assert.equal(direction.isError,false);
  assert.equal(JSON.parse(assigned.content[0].text).record.id,coordinatorWorkId);
  assert.equal(JSON.parse(other.content[0].text).record.id,second.id);
  assert.equal(denied.isError,true);
  console.log("Coordinator MCP: Direction and two Worker processes from distinct bound archives served concurrently with isolated scopes PASS");
 }finally{
  firstPeer.child.stdin.end();firstPeer.child.kill();
  secondPeer.child.stdin.end();secondPeer.child.kill();
 }
 client.stdin.end();client.kill();config=workerGrant.configPath;connect();await initialize();
 assert.equal((await tool("reserve_chat",reserveArgs)).isError,true);
 const own=JSON.parse((await tool("current_chat",{})).content[0].text);assert.equal(own.record.availability,"Reserved");
 assert.equal((await tool("assigned_work",{id:randomUUID()})).isError,true);
 assert.equal((await tool("context_for_task",{id:randomUUID()})).isError,true);
 const workerTask=JSON.parse((await tool("context_for_task",{id:coordinatorWorkId,budgetBytes:2048})).content[0].text);assert.equal(workerTask.work.id,coordinatorWorkId);assert.equal(workerTask.chat.slotId,own.record.id);
 assert.equal(JSON.parse((await tool("assigned_work",{id:coordinatorWorkId})).content[0].text).record.title,"Coordinator smoke task");
 const startArgs={requestId:randomUUID(),revision:reservation.revision};
 const started=JSON.parse((await tool("start_assignment",startArgs)).content[0].text);assert.equal(started.availability,"Busy");
 assert.deepEqual(JSON.parse((await tool("start_assignment",startArgs)).content[0].text),started);
 const delivered=JSON.parse((await tool("deliver_assignment",{requestId:randomUUID(),revision:started.revision,outcome:"Partial",result:"Finished first increment",nextAction:"Continue later",links:""})).content[0].text);assert.equal(delivered.availability,"Free");
 const retiredRemote=await page.evaluate(({p,s})=>window.architect.workerEnable(p,{
  workerSlotId:s.id,workerConversationId:s.conversationId,remoteAcknowledged:true
 },"remote"),{p:project.id,s:target});
 await access(retiredRemote.configPath);
 await page.getByRole("button",{name:"New worker grant",exact:true}).click();
 const pendingGrantPicker=page.getByRole("combobox",{name:"Worker chat slot"});
 await pendingGrantPicker.selectOption(target.conversationId);
 const handoffArgs={projectId:project.id,id:target.id,conversationId:target.conversationId,revision:delivered.revision,
  requestId:randomUUID(),provider:"ChatGPT",link:"",note:"Successor"};
 const doHandoff=args=>page.evaluate(a=>window.architect.call("chat.handoff",a),args);
 const successor=await doHandoff(handoffArgs);
 assert.equal((await tool("current_chat",{})).isError,true);assert.equal((await tool("project_overview",{})).isError,true);
 await assert.rejects(access(workerGrant.configPath),{code:"ENOENT"});
 await assert.rejects(access(retiredRemote.configPath),{code:"ENOENT"});
 assert.deepEqual(await page.evaluate(p=>window.architect.workerList(p,"remote"),project.id),[]);
 const remainingAfterHandoff=await page.evaluate(p=>window.architect.workerList(p,"local"),project.id);
 assert.deepEqual(remainingAfterHandoff.map(grant=>grant.grantId),[secondGrant.grantId]);
 await page.getByText("Conversation grants (1)",{exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('[aria-label="Worker chat slot"]')?.value==="");
 const confirmWorkerGrant=page.getByRole("button",{name:"Create worker grant",exact:true});
 assert.equal(await confirmWorkerGrant.isEnabled(),false,"Retired conversation must clear the pending grant selection");
 await pendingGrantPicker.selectOption(successor.conversationId);
 await confirmWorkerGrant.click();
 await page.getByText("Worker grant created",{exact:true}).waitFor();
 const intermediateGrant=(await page.evaluate(p=>window.architect.workerList(p,"local"),project.id))
  .find(grant=>grant.workerConversationId===successor.conversationId);
 assert.ok(intermediateGrant);
 const authorizeSuccessor=slot=>page.evaluate(({p,s})=>window.architect.workerEnable(p,{
  workerSlotId:s.id,workerConversationId:s.conversationId
 },"local"),{p:project.id,s:slot});
 const latestSlot=await doHandoff({...handoffArgs,conversationId:successor.conversationId,revision:successor.revision,requestId:randomUUID()});
 await assert.rejects(access(intermediateGrant.configPath),{code:"ENOENT"});
 const latestGrant=await authorizeSuccessor(latestSlot);
 const replayed=await doHandoff(handoffArgs);
 assert.equal(replayed.conversationId,successor.conversationId);
 const freshWorker=createBridge(latestGrant.configPath);
 try{
  await freshWorker.initialize();
  const current=await freshWorker.tool("current_chat",{});
  assert.equal(current.isError,false);
  assert.equal(JSON.parse(current.content[0].text).record.conversationId,latestSlot.conversationId);
 }finally{
  freshWorker.child.stdin.end();
  freshWorker.child.kill();
  await page.evaluate(id=>window.architect.workerDisable(id),latestGrant.grantId);
 }
 await page.getByRole("button",{name:"Refresh worker grants",exact:true}).click();
 client.stdin.end();client.kill();config=secondGrant.configPath;connect();await initialize();
 assert.equal(JSON.parse((await tool("current_chat",{})).content[0].text).record.id,second.id);
 assert.equal((await tool("assigned_work",{id:coordinatorWorkId})).isError,true);
 const secondGrantRow=page.locator(".worker-grant").filter({has:page.getByText(second.conversationId,{exact:true})});
 await secondGrantRow.getByRole("button",{name:"Revoke worker grant",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Worker grant revoked"}).waitFor();
 await assert.rejects(access(secondGrant.configPath));
 assert.equal((await tool("current_chat",{})).isError,true);
 client.stdin.end();client.kill();config=join(mcpData,"mcp-local.json");connect();await initialize();assert.equal((await tool("project_overview",{})).isError,false);
 await page.getByRole("button",{name:"Disable MCP",exact:true}).click();
 console.log("Coordinator MCP: Direction work/reserve, independent concurrent worker grants, scoped start/delivery, replay, retired local and tunnel-facing descriptors removed, successor preserved PASS");
 await assertSharedUi(page,"ai-context",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 // Stub HTTP responses, not the application transport, cache or IPC.
 await app.evaluate(()=>{const original=globalThis.fetch;globalThis.__architectOriginalFetch=original;globalThis.fetch=async(url,options)=>{
   const u=new URL(String(url));if(u.origin!=="https://api.github.com")return original(url,options);
   if(u.pathname==="/repos/fixture/project")return Response.json({id:12345,full_name:"fixture/project",private:false,default_branch:"main"});
   if(u.pathname.endsWith("/issues")){
    const page=u.searchParams.get("page");
    if(page==="1"&&options.headers["If-None-Match"]==="issue-tag")return new Response(null,{status:304});
    const v=page==="1"?{id:101,number:1,title:"Observed smoke issue",body:"Issue excerpt",state:"open",updated_at:"2026-12-01T10:00:00Z",user:{login:"fixture"}}:{id:102,number:2,title:"Observed smoke PR",body:"PR excerpt",state:"closed",updated_at:"2026-12-02T10:00:00Z",user:{login:"fixture"},pull_request:{}};
    return Response.json([v],{headers:page==="1"?{etag:"issue-tag",link:'<https://api.github.com/repos/fixture/project/issues?page=2>; rel="next"'}:{etag:"page-two"}});
   }
   if(u.pathname.endsWith("/commits"))return Response.json([{sha:"a".repeat(40),commit:{message:"Observed smoke commit",committer:{date:"2026-12-03T10:00:00Z"},author:{name:"fixture"}}}]);
   return new Response(null,{status:404});
 };});
 await desktopAction(page,"GitHub");
 await page.getByRole("textbox",{name:"GitHub repository",exact:true}).fill("fixture/project");
 await page.getByRole("button",{name:"Connect repository",exact:true}).click();
 await page.getByRole("button",{name:/Observed smoke issue/}).waitFor();
 await page.getByRole("button",{name:"Refresh latest",exact:true}).click();
 await page.getByRole("status").filter({hasText:"GitHub cache updated"}).waitFor();
 await page.getByRole("button",{name:/Observed smoke issue/}).waitFor();
 assert.equal(await page.getByRole("button",{name:/Observed smoke issue/}).count(),1);
 await page.getByRole("button",{name:"Fetch next GitHub page",exact:true}).click();
 await page.getByRole("button",{name:/Observed smoke PR/}).waitFor();
 await page.getByRole("tab",{name:/^Commits \(/}).click();
 await page.getByRole("button",{name:"Refresh latest",exact:true}).click();
 await page.getByRole("button",{name:/Observed smoke commit/}).waitFor();
 await app.evaluate(()=>{globalThis.fetch=async()=>new Response(null,{status:429,headers:{"retry-after":"60"}});});
 await page.getByRole("button",{name:"Refresh latest",exact:true}).click();
 await page.getByRole("status").filter({hasText:"GitHub rate limit reached"}).waitFor();
 assert.equal(await page.getByRole("button",{name:/Observed smoke commit/}).count(),1);
 await app.evaluate(()=>{globalThis.fetch=globalThis.__architectOriginalFetch;delete globalThis.__architectOriginalFetch;});
 await page.getByRole("button",{name:/Observed smoke commit/}).click();
 await page.getByRole("textbox",{name:"Find GitHub work item",exact:true}).fill("Smoke implementation");
 await page.getByRole("button",{name:"Find work items",exact:true}).click();
 await page.getByRole("button",{name:/Smoke implementation/}).click();
 await page.getByRole("button",{name:"Link selected work item",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Work Item linked"}).waitFor();
 await page.locator(".arch-edge").filter({hasText:"Smoke implementation"}).waitFor();
 await page.getByRole("button",{name:"Add to chronology",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Event added to chronology"}).waitFor();
 await page.getByRole("button",{name:"Add to chronology",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Event already in chronology"}).waitFor();
 await assertSharedUi(page,"github",{snapshot:true,app});
 await desktopAction(page,"Chronology");
 const importedEvent=page.getByRole("button",{name:/^Observed smoke commit.*Event.*Observed.*GitHub/});
 await importedEvent.waitFor();
 assert.equal(await importedEvent.count(),1);
 await importedEvent.click();
 await recordTools(page,"Observed smoke commit");
 assert.equal(await page.getByRole("textbox",{name:"Record title",exact:true}).inputValue(),"Observed smoke commit");
 assert.equal(await page.getByRole("combobox",{name:"Visibility",exact:true}).inputValue(),"Local");
 console.log("GitHub chronology: cached commit imported once as a local event, visible and editable in Knowledge PASS");
 await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 console.log("GitHub: real IPC and persistent cache, pagination, conditional 304, commit view, durable Work Item link and rate-limit preservation PASS (HTTP fixture)");
 await desktopAction(page,"New record");
 await page.getByRole("textbox",{name:"Record title",exact:true}).fill("Smoke standing rule");
 await page.getByRole("combobox",{name:"Type",exact:true}).selectOption("Rule");
 await page.getByRole("combobox",{name:"Visibility",exact:true}).selectOption("AI");
 await page.getByRole("textbox",{name:"Content",exact:true}).fill("Use incremental scanning.");
 await page.getByRole("button",{name:"Save",exact:true}).click();
 await page.getByText("Saved locally",{exact:true}).waitFor();
 await desktopAction(page,"AI context");
 await page.getByRole("checkbox",{name:"Share cached GitHub observations (read only)",exact:true}).check();
 await page.getByRole("button",{name:"Enable local MCP",exact:true}).click();await page.getByRole("button",{name:"Disable MCP",exact:true}).waitFor();
 client.stdin.end();client.kill();connect();await initialize();
 const rules=JSON.parse((await tool("standing_rules",{})).content[0].text);assert.ok(rules.items.some(v=>v.title==="Smoke standing rule"));
 const cachedGitHub=JSON.parse((await tool("github_cache_status",{})).content[0].text);assert.equal(cachedGitHub.fullName,"fixture/project");
 const issues=JSON.parse((await tool("search_github_cache",{kind:"issues",query:"smoke issue",budgetBytes:1024})).content[0].text);assert.equal(issues.items[0].key,"1");
 const observation=JSON.parse((await tool("get_github_observation",{kind:"issues",key:"1"})).content[0].text);assert.equal(observation.excerpt,"Issue excerpt");
 const ghDiscovery=JSON.parse((await tool("search_project",{query:"smoke issue",domains:["githubIssues"]})).content[0].text);assert.equal(ghDiscovery.items[0].key,"1");
 await page.getByRole("button",{name:"Disable MCP",exact:true}).click();await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 console.log("GitHub MCP: explicit cache grant, bounded observations and cross-domain search PASS");
 const portableFile=join(data,"portable-project.sqlite");
 await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});dialog.showMessageBox=async()=>({response:1});},portableFile);
 await desktopAction(page,"Project settings");
 await page.getByRole("button",{name:"Export portable project",exact:true}).click();
 await page.getByText(/Portable project exported/).waitFor();
 await access(portableFile);

 await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},portableFile);
 await desktopAction(page,"Import portable project");
 await page.getByText(/Project already exists/).waitFor();
 await page.getByRole("button",{name:"Dismiss",exact:true}).click();
 const backupFile=join(data,"smoke-backup.sqlite"),restoreDirectory=join(data,"restored-workspace");await mkdir(restoreDirectory);
 // Stub native file selection only. All SQLite backup/restore operations,
 // IPC and the subsequent launch of the copied workspace are real.
 await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},backupFile);
 await page.getByRole("button",{name:"Settings",exact:true}).click();
 const manualLog=join(initialStorage.paths.logs,"architect.log.2");await writeFile(manualLog,"manual cleanup fixture");await utimes(manualLog,oldDate,oldDate);
 await page.getByRole("button",{name:"Clean now",exact:true}).click();
 const janitor=await page.evaluate(()=>window.architect.janitorRun());assert.ok(janitor.last);assert.ok(janitor.activeTemp.startsWith(initialStorage.paths.temp));await assert.rejects(access(staleLog));await assert.rejects(access(manualLog));await access(keepFile);assert.ok(janitor.categories.data.bytes>0);console.log("JANITOR PASS installed executable automatic cleanup, manual cleanup, protected unknown file and storage inventory");
 await assertSharedUi(page,"settings",{snapshot:true,app});
 // Bound the multi-process restart journey even if a native dialog blocks Electron.
 const restoreDeadline=setTimeout(()=>{console.error("Restore fixture did not finish within three minutes");process.exit(1);},180000);
 restoreDeadline.unref();
 console.log("Restore fixture: verify that a hard link to the live database is refused");
 const liveAlias=join(data,"live-database-alias.sqlite");
 await link(join(initialStorage.paths.data,"architect.sqlite"),liveAlias);
 await app.evaluate(({dialog},alias)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[alias]});},liveAlias);
 await page.getByRole("button",{name:"Restore backup to new directory",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Choose a backup, not the current workspace database"}).waitFor();
 await page.getByRole("button",{name:"Back up database",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Backup saved"}).waitFor();
 await page.evaluate(async p=>window.architect.call("project.update",{projectId:p,name:"Changed after backup",root:null}),project.id);
 client.stdin.end();client.kill();client=undefined;
 console.log("Restore fixture: verified backup, shutting down the original workspace");
 await app.close();app=undefined;

 const damagedDirectory=join(data,"damaged-workspace");await mkdir(damagedDirectory);
 const damagedDb=join(damagedDirectory,"architect.sqlite"),damaged=Buffer.from((await readFile(backupFile)).subarray(0,115));
 await writeFile(damagedDb,damaged);
 storageApi.saveConfig(locator,{...initialStorage,paths:{...initialStorage.paths,data:damagedDirectory}});
 app=await launch();page=await app.firstWindow();page.setDefaultTimeout(20000);
 await page.getByText(/Core disconnected|core stopped/i).first().waitFor();
 console.log("Restore fixture: damaged workspace opened in recovery mode");
 await page.getByRole("button",{name:"Settings",exact:true}).click();
 await app.evaluate(({app,dialog},paths)=>{
  let i=0;dialog.showOpenDialog=async()=>({canceled:false,filePaths:[paths[i++]]});
  dialog.showMessageBox=async()=>({response:1});app.relaunch=({args})=>{globalThis.__restoreArgs=args;};
  globalThis.__originalArchitectQuit=app.quit.bind(app);app.quit=()=>{};
 },[backupFile,restoreDirectory]);
 await page.getByRole("button",{name:"Restore backup to new directory",exact:true}).click();
 await page.getByRole("status").filter({hasText:"Restored copy created"}).waitFor();
 assert.equal((await readFile(join(restoreDirectory,"architect.sqlite"))).subarray(0,16).toString(),"SQLite format 3\0");
 assert.deepEqual(await readFile(damagedDb),damaged);
 console.log("Restore fixture: independent copy recovered with the original database preserved");
 const openRestored=page.getByRole("button",{name:"Open restored copy",exact:true});
 const owner=new coreClient.CoreClient(join(applicationDir,"resources","core","architect-core.exe"),join(restoreDirectory,"architect.sqlite"));
 async function whileTargetOpen(test){
  try{await owner.call("ping");await test();}
  finally{if(owner.child){const closed=once(owner.child,"close",{signal:AbortSignal.timeout(6000)});owner.stop();await closed;}}
 }
 await whileTargetOpen(async()=>{
  await openRestored.click();
  await page.getByRole("status").filter({hasText:"Workspace already open in another Architect process"}).waitFor();
  assert.equal(JSON.parse(await readFile(locator,"utf8")).paths.data,damagedDirectory);
 });
 console.log("Restore fixture: second owner refused, switch after the lock is released");
 assert.equal((await page.evaluate(()=>window.architect.openRestored())).opened,true);
 const [restartArgument]=await app.evaluate(()=>globalThis.__restoreArgs.filter(arg=>arg.startsWith("--architect-open-workspace=")));
 assert.ok(restartArgument);
 assert.equal(JSON.parse(await readFile(locator,"utf8")).paths.data,damagedDirectory);
 await app.evaluate(({app})=>{app.quit=globalThis.__originalArchitectQuit;});
 await app.close();app=undefined;
 await whileTargetOpen(async()=>{
  console.log("Restore fixture: relaunch with the destination locked");
  app=await launch(true,[restartArgument]);
  page=await app.firstWindow({timeout:20000});page.setDefaultTimeout(20000);
  await page.getByText(/Core disconnected|core stopped/i).first().waitFor();
  console.log("Restore fixture: fallback recovery screen loaded");
  const fallback=await page.evaluate(()=>window.architect.storageInfo());
  assert.equal(fallback.paths.data,damagedDirectory);
  assert.match(fallback.notice,/kept the previous workspace/);
  assert.equal(JSON.parse(await readFile(locator,"utf8")).paths.data,damagedDirectory);
  await app.close();app=undefined;
 });
 app=await launch(true,[restartArgument]);
 page=await app.firstWindow();page.setDefaultTimeout(20000);
 await page.getByRole("button",{name:"Select project",exact:true}).filter({hasText:"Smoke project"}).waitFor();
 assert.equal(JSON.parse(await readFile(locator,"utf8")).paths.data,restoreDirectory);
 assert.equal(await page.evaluate(()=>window.architect.dataPath()),restoreDirectory);
 await reopenConfiguration(page);
 await documentTools(page);assert.equal(await page.getByRole("textbox",{name:"Section Markdown",exact:true}).inputValue(),"Revised configuration.");
 await assertSharedUi(page,"documents",{snapshot:true,app});await page.getByRole("button",{name:"Knowledge",exact:true}).click();
 await app.close();app=undefined;storageApi.saveConfig(locator,initialStorage);app=await launch();page=await app.firstWindow();page.setDefaultTimeout(20000);
 await page.getByRole("button",{name:"Select project",exact:true}).filter({hasText:"Changed after backup"}).waitFor();
 clearTimeout(restoreDeadline);
 console.log("Backup restoration: real IPC with Core offline, locked workspace rejection, relaunch fallback, verified copy, committed workspace after relaunch and both original files preserved PASS");
 // The original workspace is a new process. Restore its explicitly attached root,
 // then observe real warm syntax reuse without trusting a previous source hash.
 await page.evaluate(({p,root})=>window.architect.call("project.update",{projectId:p,name:"Changed after backup",root}),{p:project.id,root:source});
 const cold=await page.evaluate(p=>window.architect.call("repository.status",{projectId:p}),project.id);assert.equal(cold.hasSnapshot,false);
 await page.evaluate(p=>window.architect.call("repository.scan",{projectId:p,full:false}),project.id);
 let warm;for(let i=0;i<100;i++){warm=await page.evaluate(p=>window.architect.call("repository.status",{projectId:p}),project.id);if(warm.status!=="scanning")break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(warm.status,"ready");assert.ok(warm.warmCacheHits>0,"Expected real cache reuse after original workspace relaunch");assert.ok(warm.readBytes>0);
 const fresh=await page.evaluate(p=>window.architect.call("repository.semantic.search",{projectId:p,query:"stale_smoke",kind:"symbols",limit:5}),project.id);assert.ok(fresh.items.some(v=>v.name==="stale_smoke"));
 console.log("Repository warm cache: installed application restart, same workspace/root, fresh source hash and current syntax evidence PASS");
 const configured=await page.evaluate(()=>window.architect.storageInfo());assert.equal(configured.locator,locator);assert.deepEqual(configured.paths,initialStorage.paths);
 const effective=await app.evaluate(({app})=>({appData:app.getPath("appData"),userData:app.getPath("userData"),sessionData:app.getPath("sessionData"),temp:app.getPath("temp"),crashes:app.getPath("crashDumps"),logs:app.getPath("logs")}));
 const activeJanitor=await page.evaluate(()=>window.architect.janitorStatus());assert.ok(activeJanitor.activeTemp.startsWith(initialStorage.paths.temp));
 assert.deepEqual(effective,{appData:initialStorage.paths.configuration,userData:initialStorage.paths.configuration,sessionData:initialStorage.paths.cache,temp:activeJanitor.activeTemp,crashes:initialStorage.paths.crashes,logs:initialStorage.paths.logs});
 // Exercise actual relocation; stub only picker/confirmation/relaunch.
 const moved=join(data,"Moved Database");await mkdir(moved);
 await app.evaluate(({app,dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});dialog.showMessageBox=async()=>({response:1});app.relaunch=()=>{};globalThis.__originalArchitectQuit=app.quit.bind(app);app.quit=()=>{};},moved);
 await page.evaluate(()=>window.architect.storageChange("data"));
 await app.evaluate(({app})=>{app.quit=globalThis.__originalArchitectQuit;});
 await app.close().catch(()=>{});app=undefined;
 const saved=JSON.parse(await readFile(locator,"utf8"));assert.equal(saved.paths.data,moved);
 app=await launch();page=await app.firstWindow();page.setDefaultTimeout(20000);
 await page.getByRole("button",{name:"Select project",exact:true}).filter({hasText:"Changed after backup"}).waitFor();
 assert.equal(await page.evaluate(()=>window.architect.dataPath()),moved);
 assert.ok((await readFile(join(initialStorage.paths.data,"architect.sqlite"))).length>0);
 console.log("Storage: configured Electron paths, persisted locator, SQLite copy, normal relaunch and original preservation PASS");

 const markdownPath=join(data,"Renamed exported guide.md");
 const transferredDoc=randomUUID(),transferredSection=randomUUID();
 const transferredBody="## Heading inside the section\r\nText with Unicode 🌊";
 await page.evaluate(async({projectId,documentId,sectionId,body})=>{
  await window.architect.call("document.save",{projectId,id:documentId,title:"Markdown transfer fixture",summary:"Stable outline"});
  await window.architect.call("document.section.save",{projectId,documentId,id:sectionId,title:"Original section #",body});
 },{projectId:project.id,documentId:transferredDoc,sectionId:transferredSection,body:transferredBody});
 await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},markdownPath);
 assert.equal((await page.evaluate(({projectId,documentId})=>window.architect.exportDocument(projectId,documentId),
  {projectId:project.id,documentId:transferredDoc})).exported,true);
 const separate=join(data,"portable-target");await mkdir(separate);
 await app.close();app=undefined;
 storageApi.saveConfig(locator,{...initialStorage,paths:{...initialStorage.paths,data:separate}});
 app=await launch();page=await app.firstWindow();page.setDefaultTimeout(20000);await page.getByText("Online",{exact:true}).waitFor();
 await desktopAction(page,"New project");await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Destination retained");await page.getByRole("button",{name:"Create project",exact:true}).click();
 await page.getByRole("button",{name:"Select project",exact:true}).filter({hasText:"Destination retained"}).waitFor();
 const destination=await page.evaluate(async()=>(await window.architect.call("project.list",{limit:40})).items.find(v=>v.name==="Destination retained"));
 assert.ok(destination);
 await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},markdownPath);
 await desktopAction(page,"Documents");
 await desktopAction(page,"Import document");
 await page.getByText("Document imported · 1 sections",{exact:true}).waitFor();
 const stableMarkdown=await page.evaluate(({projectId,documentId,id})=>window.architect.call("document.section.get",{projectId,documentId,id}),
  {projectId:destination.id,documentId:transferredDoc,id:transferredSection});
 assert.equal(stableMarkdown.body,transferredBody);
 assert.equal(stableMarkdown.title,"Original section #");
 console.log("Markdown round trip: installed IPC export and UI import, stable section IDs and exact bodies PASS");
 {
 const wordPath=join(data,"Imported field guide.docx");
 await writeFile(wordPath,wordFixture.zip(wordFixture.fixture()));
 await app.evaluate(({dialog},path)=>{
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
  dialog.showMessageBox=async(_window,options)=>{
   if(options.title!=="Preview Word import"||!options.message.includes("3 sections"))throw Error("Missing Word preview");
   return {response:0};
  };
 },wordPath);
 const wordResult=()=>page.evaluate(async projectId=>{
  const list=await window.architect.call("document.list",{projectId,limit:40});
  return list.items.filter(item=>item.title==="Imported field guide");
 },destination.id);
 const cancelled=await page.evaluate(projectId=>window.architect.importDocument(projectId),destination.id);
 assert.equal(cancelled,null);
 assert.equal((await wordResult()).length,0);
 await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});
 await desktopAction(page,"Import document");
 await page.getByText("Document imported · 3 sections",{exact:true}).waitFor();
 const [wordDocument]=await wordResult();
 assert.equal(wordDocument.origin,"Imported field guide.docx");
 const wordOutline=await page.evaluate(({projectId,documentId})=>window.architect.call("document.sections",{projectId,documentId}),{projectId:destination.id,documentId:wordDocument.id});
 const overview=wordOutline.items.find(item=>item.title==="Overview");
 const details=wordOutline.items.find(item=>item.title==="Details");
 assert.equal(details.parentId,overview.id);
 const wordBody=await page.evaluate(({projectId,documentId,id})=>window.architect.call("document.section.get",{projectId,documentId,id}),{projectId:destination.id,documentId:wordDocument.id,id:overview.id});
 assert.match(wordBody.body,/https:\/\/example\.test\/guide%28a%29/);
 assert.ok(wordBody.body.includes("local label")&&!wordBody.body.includes("file:///"));
 await desktopAction(page,"Import document");
 await page.getByText("Identical document already imported",{exact:true}).waitFor();
 assert.deepEqual((await wordResult()).map(item=>item.id),[wordDocument.id]);
 console.log("Word import: preview cancellation, hierarchy, safe link, source filename and deduplication PASS");
 }
 await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},portableFile);
 await desktopAction(page,"Import portable project");await page.getByText(/Project imported · Smoke project/).waitFor();
 const importedNotes=await page.evaluate(projectId=>window.architect.call("note.list",{projectId,limit:40}),project.id);
 assert.ok(importedNotes.items.some(note=>note.title==="Repository decision"),"Portable import must persist the original note");
 const indexedNotes=await page.evaluate(projectId=>window.architect.call("note.list",{projectId,query:"delta",limit:40}),project.id);
 assert.ok(indexedNotes.items.some(note=>note.title==="Repository decision"),"Portable import must update the Knowledge search index");
 await desktopAction(page,"Smoke project");await desktopAction(page,"Knowledge");
 await page.locator(".notes-list").getByRole("button").filter({has:page.getByText("Repository decision",{exact:true})}).click();
 await recordTools(page);assert.equal(await page.getByRole("textbox",{name:"Content",exact:true}).inputValue(),"A persistent delta and UTF-8 🌊");
 await reopenConfiguration(page);
 await documentTools(page);assert.equal(await page.getByRole("textbox",{name:"Section Markdown",exact:true}).inputValue(),"Revised configuration.");
 const imported=await page.evaluate(p=>window.architect.call("project.list",{limit:40}),project.id);
 assert.equal(imported.items.length,2);assert.equal(imported.items.find(v=>v.id===project.id).root,null);
 const importedGitHub=await page.evaluate(p=>window.architect.call("github.status",{projectId:p}),project.id);assert.equal(importedGitHub.link,null);assert.deepEqual(importedGitHub.pages,[]);assert.equal(importedGitHub.counts.issues,0);assert.equal(importedGitHub.counts.commits,0);
 const carriedReference=await page.evaluate(async projectId=>{
  const list=await window.architect.call("register.list",{projectId,limit:40});
  const reg=list.items.find(table=>table.name==="Default fixture");
  const state=await window.architect.call("register.query",{projectId,registerId:reg.id});
  const evidence=state.register.columns.find(col=>col.name==="Evidence");
  return {note:state.items[1].cells[evidence.id].reference,chat:state.items[0].cells[evidence.id].reference};
 },project.id);
 assert.equal(carriedReference.note.name,"Repository decision");
 assert.equal(carriedReference.note.targetKind,"note");
 assert.equal(carriedReference.chat.id,registerChatHandoff.slot);
 assert.equal(carriedReference.chat.targetKind,"chat");
 const carriedSheetLink=await page.evaluate(async projectId=>{
  const list=await window.architect.call("register.list",{projectId,limit:40});
  const reg=list.items.find(table=>table.name==="First");
  const sheet=await window.architect.call("register.query",{projectId,registerId:reg.id});
  const column=sheet.register.columns.find(col=>col.name==="ID");
  return [column.sourceLink,sheet.items[0].cells[column.id].sourceLink];
 },project.id);
 assert.deepEqual(carriedSheetLink,["https://example.test/columns","https://example.test/record/007"]);
 console.log("Portable project: real export, duplicate refusal, new workspace import, notes/documents and register references retained, existing destination preserved, root and GitHub cache excluded PASS");

 await desktopAction(page,"Lab");
 const importPack=()=>page.evaluate(p=>window.architect.importUiDesignPack(p),project.id);
 assert.equal((await importPack()).created.length,4);
 const library=await page.evaluate(async projectId=>{
  const list=await window.architect.call("architecture.list",{projectId,domain:"ui",subtype:"Prototype",query:"prototype.architect.",limit:30});
  const imported=list.items.filter(record=>record.uiKey?.startsWith("prototype.architect."));
  return await Promise.all(imported.map(async record=>{
   const full=await window.architect.call("architecture.get",{projectId,id:record.id});
   const ui=full.model.ui;
   return {key:ui.key,frames:ui.frames?.length??0,images:ui.assets?.length??0};
  }));
 },project.id);
 assert.equal(library.length,4);
 assert.equal(library.filter(item=>item.key.endsWith(".screens")&&item.frames===22&&item.images===22).length,2);
 assert.equal(library.filter(item=>item.key.endsWith(".elements")&&item.frames>80).length,2);
 assert.equal((await importPack()).skipped.length,4);
 console.log("Bundled Architect design library: installed UI import, both themes, image evidence and repeat import PASS");
 const linkedRoot=join(data,"linked-git-worktree");
 git("worktree","add","-b","smoke-linked-review",linkedRoot,secondGit);
 await writeFile(join(linkedRoot,"history.txt"),"linked staged\n");
 git("-C",linkedRoot,"add","history.txt");
 await writeFile(join(linkedRoot,"history.txt"),"linked unstaged\n");
 await desktopAction(page,"New project");
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Git worktree scope");
 await page.getByRole("button",{name:"Create project",exact:true}).click();
 await page.getByRole("button",{name:"Select project",exact:true}).filter({hasText:"Git worktree scope"}).waitFor();
 const linkedProject=await page.evaluate(async({linkedRoot})=>{
  const list=await window.architect.call("project.list",{limit:40});
  const projectId=list.items.find(record=>record.name==="Git worktree scope").id;
  await window.architect.call("project.update",{projectId,name:"Git worktree scope",root:linkedRoot});
  return projectId;
 },{linkedRoot});
 await desktopAction(page,"Repository");
 const approveGit=page.getByRole("button",{name:"Approve main repository",exact:true});
 await approveGit.waitFor();
 await assert.rejects(page.evaluate(projectId=>window.architect.call("repository.git.metadata.approve",{projectId}),linkedProject),/unavailable|unknown|not allowed|not available|unsupported/i);
 await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},data);
 await approveGit.click();
 await page.getByText(/does not belong to the approved main repository/).waitFor();
 await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},source);
 await approveGit.click();
 await page.getByRole("group",{name:"Local Git HEAD",exact:true}).getByText("smoke-linked-review",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Git history",exact:true}).click();
 const linkedHistory=page.getByRole("dialog",{name:"Local Git history",exact:true});
 await linkedHistory.getByRole("button",{name:/^Second history fixture/}).waitFor();
 await page.keyboard.press("Escape");await linkedHistory.waitFor({state:"detached"});
 await page.getByRole("button",{name:"Git changes",exact:true}).click();
 const linkedChanges=page.getByRole("dialog",{name:"Local Git changes",exact:true});
 await linkedChanges.getByRole("button",{name:/^history.txt modified/}).click();
 const linkedPatch=linkedChanges.getByLabel("Local file diff",{exact:true});
 await linkedPatch.waitFor();assert.ok((await linkedPatch.innerText()).includes("+linked staged"));
 await linkedChanges.getByRole("button",{name:"Working tree",exact:true}).click();
 await linkedChanges.getByRole("button",{name:/^history.txt modified/}).click();
 await linkedPatch.waitFor();assert.ok((await linkedPatch.innerText()).includes("+linked unstaged"));
 await page.keyboard.press("Escape");await linkedChanges.waitFor({state:"detached"});
 await page.getByRole("button",{name:"Revoke Git metadata access",exact:true}).click();
 await approveGit.waitFor();
 assert.equal(await page.getByRole("button",{name:"Git history",exact:true}).count(),0);
 console.log("Linked Git worktree: explicit picker approval, wrong repository and generic IPC denial, private index and revocation PASS");
}catch(error){
 console.error("Desktop smoke failed",error);
 // An unsaved fixture can prevent Electron from quitting and hide the failed step.
 if(app)await app.evaluate(({BrowserWindow})=>{for(const win of BrowserWindow.getAllWindows())win.destroy();}).catch(()=>{});
 throw error;
}finally{for(const bridge of bridgeProcesses){bridge.stdin.end();bridge.kill();}if(app)await app.close();await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
