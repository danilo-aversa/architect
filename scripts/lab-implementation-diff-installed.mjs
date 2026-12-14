// Packaged executable + real Core/MCP + real isolated captures and viewer.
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
const temp=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-diff-installed-"));
const config=storage.ensureDirs(storage.defaults(join(temp,"Storage")));
const locator=join(temp,"Architect.storage.json");storage.saveConfig(locator,config,{create:true});
let app,page,client;
try{
 app=await electron.launch({executablePath:join(installation,"Architect.exe"),env:desktop.desktopTestEnvironment({locator}),timeout:20000});
 page=await app.firstWindow();page.setDefaultTimeout(15000);
 await page.getByText("Online",{exact:true}).waitFor();
 const click=name=>page.getByRole("button",{name,exact:true}).click();
 await click("Select project");await page.getByRole("menuitem",{name:"New project",exact:true}).click();
 await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Implementation diff QA");await click("Create project");
 const project=await page.evaluate(async()=>(await window.architect.call("project.list",{})).items.find(p=>p.name==="Implementation diff QA"));assert.ok(project?.id);
 const grant=await page.evaluate(p=>window.architect.mcpEnable(p,false,{architectureShared:true,architectureWrite:true,uiLab:true},"local"),project.id);
 client=openPrototypeMcp(join(installation,"resources/core/architect-mcp.exe"),grant.configPath);await client.start();
 const id=randomUUID(),title="Implementation diff fixture";
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><title>Comparison fixture</title><style>*{box-sizing:border-box}body{margin:0;background:#17191e;color:#f0f1f4}header{width:100%;height:100px;background:#783454}</style><body><header data-architect-id="topbar">Target header</header><button data-architect-id="new-action">New control</button></body></html>';
 await client.call("edit_prototype_source",{id,name:title,requestId:randomUUID(),manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},operations:[{op:"put",path:"index.html",text:html}]});
 const request={action:"run",id,revision:"1",productScenario:"overview",theme:"dark",viewport:"1320x850",intent:"implementation",fixtureMatch:true,mappings:[{productAnchor:"qa.absent.action",prototypeAnchor:"new-action"}],limit:16};
 const report=await client.call("ui_implementation_diff",request);assert.equal(report.status,"compared",JSON.stringify(report.reason));assert.equal(report.product.packaged,true);assert.ok(report.product.application.commit);assert.ok(report.target.rootHash);
 const groups=[...report.items];let offset=report.nextOffset;while(offset!=null){const p=await client.call("ui_implementation_diff",{action:"read",reportId:report.id,offset,limit:32});groups.push(...p.items);offset=p.nextOffset;}
 const geometry=groups.find(g=>g.anchor==="topbar"&&g.category==="geometry");assert.ok(geometry);assert.equal(geometry.changes.find(c=>c.property==="height").expected,100);
 assert.ok(groups.some(g=>g.anchor==="new-action"&&g.status==="detected"));
 const image=await client.raw("ui_implementation_diff",{action:"image",reportId:report.id,image:"difference"});assert.notEqual(image.isError,true);assert.ok(image.content.some(v=>v.type==="image"));
 console.log("IMPLEMENTATION_DIFF_INSTALLED_MCP_PASS packaged identity, measured deltas, paged handoff and PNG");
 // Local UI consumes the same stored evidence; no transfer through the live guest.
 await click("Lab");const card=page.getByRole("button",{name:title,exact:true});await card.waitFor();await card.click();
 // The presentation toolbar intentionally sleeps over the executable webview.
 // Reveal and activate its actual accessible control via keyboard, as in the
 // installed library lifecycle test. Do not force a click through the guest.
 const diff=page.getByLabel("Design presentation",{exact:true}).getByRole("button",{name:"Implementation differences",exact:true});
 await diff.waitFor({timeout:30000});await diff.focus();await diff.press("Enter");
 await page.getByLabel("Saved implementation report",{exact:true}).waitFor();
 await page.getByLabel("Saved implementation report",{exact:true}).selectOption(report.id);await click("Open");
 await page.getByRole("button",{name:"Copy MCP handoff",exact:true}).waitFor();
 await page.getByAltText("Prototype",{exact:true}).waitFor({timeout:30000});
 await page.getByRole("button",{name:"Difference",exact:true}).click();await page.getByAltText("Pixel difference",{exact:true}).waitFor({timeout:30000});
 console.log("IMPLEMENTATION_DIFF_INSTALLED_VIEWER_PASS persisted report and actual visual evidence");
 await client.close();client=null;const child=app.process(),exited=once(child,"exit",{signal:AbortSignal.timeout(10000)});
 const close=page.evaluate(()=>window.architect.windowAction("close")).catch(e=>{if(!/closed|destroyed/i.test(String(e)))throw e;});
 const [[code,signal]]=await Promise.all([exited,close]);assert.equal(code,0);assert.equal(signal,null);app=null;
 console.log("IMPLEMENTATION_DIFF_INSTALLED_PASS");
}catch(e){console.error("IMPLEMENTATION_DIFF_INSTALLED_FAILED",e);process.exitCode=1;}
finally{try{if(client)await client.close();if(app)await app.close();}finally{await rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:200});}}
