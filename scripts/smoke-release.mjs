// Intentionally small distribution smoke: actual installed Electron executable,
// real local Core + SQLite over IPC, and clean shutdown. No feature journeys,
// remote connections, screenshots, benchmarks or unrelated test suites.
import {_electron as electron} from "playwright";
import desktopTest from "./desktop-test.cjs";
const {desktopTestEnvironment}=desktopTest;
import {mkdtemp,rm,readdir} from "node:fs/promises";
import asar from "@electron/asar";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {spawnSync} from "node:child_process";
import {once} from "node:events";
import assert from "node:assert/strict";
import storageApi from "../apps/desktop/storage.cjs";

const started=Date.now();
let app;
const deadline=setTimeout(()=>{
 console.error("RELEASE SMOKE TIMEOUT: startup/Core/shutdown exceeded 50 seconds");
 const pid=app?.process()?.pid;
 if(pid&&process.platform==="win32"){
  try{spawnSync(join(process.env.SystemRoot||"C:\\Windows","System32","taskkill.exe"),["/PID",String(pid),"/T","/F"],{windowsHide:true,stdio:"ignore",timeout:3000});}catch{}
 }
 process.exit(1);
},50000);
let data;
try{
 const applicationDir=resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked");
 // Verify the exact installed archive before launch; source-mode checks alone
 // cannot detect an omitted main-process module in the distribution.
 const packaged=new Set(asar.listPackage(join(applicationDir,"resources","app.asar")).map(path=>path.replaceAll("\\","/").replace(/^\/+/, "")));
 const runtime=(await readdir(new URL("../apps/desktop/",import.meta.url),{withFileTypes:true}))
  .filter(entry=>entry.isFile()&&entry.name.endsWith(".cjs"))
  .map(entry=>"apps/desktop/"+entry.name);
 const missing=runtime.filter(path=>!packaged.has(path));
 assert.deepEqual(missing,[],"Installed ASAR missing desktop runtime modules");
 console.log("RELEASE SMOKE: installed ASAR contains all "+runtime.length+" desktop modules");
 data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-release-smoke-"));
 const locator=join(data,"Architect.storage.json");
 const cfg=storageApi.ensureDirs(storageApi.defaults(join(data,"Storage")));
 storageApi.saveConfig(locator,cfg,{create:true});
 console.log("RELEASE SMOKE: launching installed Architect");
 app=await electron.launch({executablePath:join(applicationDir,"Architect.exe"),timeout:15000,env:desktopTestEnvironment({locator})});
 const page=await app.firstWindow({timeout:10000});
 await page.getByText("Online",{exact:true}).waitFor({timeout:10000});
 const result=await page.evaluate(async()=>{
  const api=window.architect;
  await api.call("ping");
  const project=await api.call("project.create",{name:"Release smoke fixture",root:null});
  const list=await api.call("project.list",{limit:10});
  return {id:project.id,found:list.items.some(p=>p.id===project.id&&p.name==="Release smoke fixture"),dataPath:await api.dataPath()};
 });
 assert.ok(result.id&&result.found,"Real installed Core must create and read a project");
 assert.equal(result.dataPath,cfg.paths.data);
 console.log("RELEASE SMOKE: installed app online, Core IPC and SQLite create/read PASS");
 const secondaryHidden=await app.evaluate(({BrowserWindow})=>{
  globalThis.__releaseSmokeSecondary=new BrowserWindow({show:false});
  return !globalThis.__releaseSmokeSecondary.isVisible();
 });
 assert.equal(secondaryHidden,true);
 const exited=once(app.process(),"exit",{signal:AbortSignal.timeout(10000)});
 const close=page.evaluate(()=>window.architect.windowAction("close")).catch(error=>{
  if(!/closed|destroyed/i.test(String(error)))throw error;
 });
 const [[exitCode]]=await Promise.all([exited,close]);
 assert.equal(exitCode,0);
 app=undefined;
 await rm(data,{recursive:true,force:true,maxRetries:3,retryDelay:200});data=undefined;
 console.log("RELEASE SMOKE PASS in "+((Date.now()-started)/1000).toFixed(2)+" seconds");
}catch(e){
 console.error("RELEASE SMOKE FAILED:",e);
 process.exitCode=1;
}finally{
 try{if(app)await app.close();if(data)await rm(data,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
 catch(e){console.error("RELEASE SMOKE cleanup failed:",e);process.exitCode=1;}
 clearTimeout(deadline);
}
