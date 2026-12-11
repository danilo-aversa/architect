// Run existing functional integration journeys against the real unpacked
// executable with extra read-only UX captures. No installer is needed.
import {spawn} from "node:child_process";
import {access} from "node:fs/promises";
import {resolve} from "node:path";
await access(resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked","Architect.exe"));
const child=spawn(process.execPath,["scripts/smoke-desktop.mjs"],{stdio:"inherit",env:{...process.env,ARCHITECT_UX_AUDIT:"1"}});
const result=await new Promise((resolve,reject)=>{child.once("error",reject);child.once("exit",(code,signal)=>resolve({code,signal}));});
if(result.code!==0)process.exitCode=result.code??1;
