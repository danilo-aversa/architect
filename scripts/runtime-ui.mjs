// Exercise the real renderer and navigation with a synthetic Runtime IPC bridge.
// The Electron integration script covers the native views, server and MCP routes.
import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {chromium} from "playwright";
import {installFixture} from "./ux-fixture.mjs";
import {join,resolve,sep} from "node:path";
import assert from "node:assert/strict";
const root=resolve("build/renderer"),out=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-runtime-ui-")),errors=[];
const theme=process.argv[2]||"dark";
assert.ok(["dark","light"].includes(theme));
console.log("Runtime UI captures",out);
const browser=await chromium.launch({headless:true,executablePath:process.env.UX_BROWSER_EXECUTABLE});
const page=await browser.newPage({viewport:{width:1280,height:800}});
const snap=name=>page.screenshot({path:join(out,"rt-"+name+"-"+theme+".png")});
const btn=name=>page.getByRole("button",{name,exact:true});
const click=name=>btn(name).first().click();
try{
 page.setDefaultTimeout(4500);
 page.on("pageerror",err=>{errors.push(err.message);console.error(err.message)});
 await page.route("**/*",route=>{
  const url=new URL(route.request().url()),file=resolve(root,"."+url.pathname);
  return url.origin==="http://localhost"&&file.startsWith(root+sep)?route.fulfill({path:file}):route.abort();
 });
 await page.addInitScript(installFixture,{theme});
 await page.addInitScript(()=>window.addEventListener("DOMContentLoaded",()=>{
  const state={running:false,rootAvailable:true,profiles:[],scenarios:[],reports:[],proposals:[],logs:[],instances:[],permissions:{local:false,remote:false}};
  const profile={id:"npm-dev",name:"Vite / dev",services:[{program:"npm",args:["run","dev"],port:5173,id:"web"}],url:"http://127.0.0.1:5173/",instances:["Host","Player"]};
  window.architect.runtime=async(p,a,v)=>{
   if(a==="status")return structuredClone(state);
   if(a==="discover")return [profile];
   if(a==="save")state.profiles=[v.profile];
   if(a==="start"){state.running=true;state.profileId=v.profileId;state.instances=profile.instances;state.logs=[{time:new Date().toISOString(),type:"process",message:"Web service ready"}];}
   if(a==="bounds")window._bounds=v;
   if(a==="metrics")return {fps:60,loadMs:240};
   if(a==="record"){state.recording=v.enabled?v.id:undefined;return {recording:v.enabled,steps:[{type:"click",selector:".btn"}]}}
   if(a==="saveScenario")state.scenarios=[v.scenario];
   if(a==="replay")return {name:"Check",id:"a",success:true,time:new Date().toISOString(),results:[{type:"click"}]};
   if(a==="links")return {tasks:[],criteria:[]};
   if(a==="stop"){state.running=false;state.instances=[];delete state.profileId}
   return {};
  };
 }));
 await page.goto("http://localhost/index.html");
 await click("Lab");await page.getByRole("tab",{name:"Runtime"}).click();
 await click("Discover profiles");await page.getByText("Vite / dev",{exact:true}).click();
 assert.ok(await btn("Save profile").isDisabled());
 await snap("profile");await page.getByLabel("Approve this profile").check();await click("Save profile");
 await btn("Start runtime").waitFor();await page.waitForTimeout(300);await snap("idle");await click("Start runtime");
 await click("Tile instances");await page.waitForFunction(()=>window._bounds?.tiles?.length===2);
 await click("Open inspector");await page.getByLabel("Diagnostic tool").selectOption("simulate");
 await page.waitForTimeout(300);await snap("inspector");
 await click("Record scenario");await click("Stop recording");await click("Save scenario");await click("Run scenario");await snap("evidence");await click("Save evidence");
 await page.setViewportSize({width:850,height:580});await page.waitForTimeout(400);assert.equal(await page.locator(".rt-body").evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
 await snap("small");
 await click("Stop runtime");await page.waitForTimeout(200);await btn("Start runtime").waitFor();
 await snap("stopped");
 assert.deepEqual(errors,[]);console.log("PASS Runtime UI",theme);
} catch(e){await snap("failure");throw e} finally{await browser.close()}
