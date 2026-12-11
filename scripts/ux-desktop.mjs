// Run existing functional integration journeys against the real unpacked
// executable with extra read-only UX captures. No installer is needed.
import {spawn,spawnSync} from "node:child_process";
import {access} from "node:fs/promises";
import {resolve} from "node:path";

await access(resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked","Architect.exe"));
const idleLimit=180_000;
const totalLimit=12*60_000;
const child=spawn(process.execPath,["scripts/smoke-desktop.mjs"],{
  stdio:["ignore","pipe","pipe"],
  env:{...process.env,ARCHITECT_UX_AUDIT:"1"},
  detached:process.platform!=="win32",
  windowsHide:true
});
let idleTimer,totalTimer,aborting=false;
let lastOutput=Date.now();
function resetIdle(){
  lastOutput=Date.now();
  clearTimeout(idleTimer);
  idleTimer=setTimeout(()=>abort("no test output for 180 seconds"),idleLimit);
}
function abort(reason){
  if(aborting)return;
  aborting=true;
  clearTimeout(idleTimer);
  clearTimeout(totalTimer);
  console.error(`UX_DESKTOP_TIMEOUT: ${reason}; terminating the test process tree (last output ${Math.round((Date.now()-lastOutput)/1000)}s ago).`);
  if(child.pid){
    if(process.platform==="win32"){
      const killed=spawnSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{
        stdio:"inherit",windowsHide:true,timeout:10_000
      });
      if(killed.error||killed.status!==0)child.kill();
    }else{
      try{process.kill(-child.pid,"SIGKILL");}catch{child.kill("SIGKILL");}
    }
  }
  // Also bound the wait for pipe closure if a descendant retained a handle.
  child.stdout?.destroy();
  child.stderr?.destroy();
  process.exitCode=1;
  process.exit(1);
}
child.stdout.on("data",chunk=>{resetIdle();process.stdout.write(chunk);});
child.stderr.on("data",chunk=>{resetIdle();process.stderr.write(chunk);});
resetIdle();
totalTimer=setTimeout(()=>abort("12 minute execution deadline exceeded"),totalLimit);
const result=await new Promise((resolve,reject)=>{
  child.once("error",reject);
  child.once("close",(code,signal)=>resolve({code,signal}));
}).finally(()=>{clearTimeout(idleTimer);clearTimeout(totalTimer);});
if(result.code!==0)process.exitCode=result.code??1;
