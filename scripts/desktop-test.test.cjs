const assert=require("node:assert/strict");
const test=require("node:test");
const {mkdtemp,readFile,rm}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {runBoundedDesktopTest,closeDesktopWindow}=require("./desktop-test.cjs");
const {spawn}=require("node:child_process");

function isRunning(pid){
 try{process.kill(pid,0);return true;}
 catch(error){if(error.code==="ESRCH")return false;throw error;}
}

test("desktop watchdog preserves exit codes and stops the entire owned Windows process tree",
 {skip:process.platform!=="win32",timeout:14000},async()=>{
  assert.equal(await runBoundedDesktopTest(["-e","process.exit(0)"],{timeoutMs:2000}),0);
  assert.equal(await runBoundedDesktopTest(["-e","process.exit(7)"],{timeoutMs:2000}),7);
  const dir=await mkdtemp(join(tmpdir(),"architect-test-watchdog-"));
  try{
   const logPath=join(dir,"smoke.log");
   const marker=join(dir,"children.json");
   const script=[
    'console.log("desktop audit output");',
    'console.error("desktop audit diagnostic");',
    'const {spawn}=require("node:child_process");',
    'const child=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore",windowsHide:true});',
    'require("node:fs").writeFileSync(process.argv[1],JSON.stringify([process.pid,child.pid]));',
    'setInterval(()=>{},1000);'
   ].join("\n");
   const exitCode=await runBoundedDesktopTest(["-e",script,marker],{timeoutMs:2000,logPath});
   assert.equal(exitCode,1);
   const log=await readFile(logPath,"utf8");
   assert.match(log,/desktop audit output/);
   assert.match(log,/desktop audit diagnostic/);
   assert.match(log,/Desktop test exceeded 2000 ms/);
   const idleLog=join(dir,"idle.log");
   const idleExit=await runBoundedDesktopTest(["-e",'console.log("entered desktop step");setInterval(()=>{},1000);'],{
    timeoutMs:5000,idleTimeoutMs:1000,logPath:idleLog
   });
   assert.equal(idleExit,1);
   const idle=await readFile(idleLog,"utf8");
   assert.match(idle,/entered desktop step/);
   assert.match(idle,/Desktop test had no output for 1000 ms/);
   const pids=JSON.parse(await readFile(marker,"utf8"));
   for(let i=0;i<30&&pids.some(isRunning);i++)await delay(100);
   assert.deepEqual(pids.filter(isRunning),[]);
  }finally{await rm(dir,{recursive:true,force:true});}
 });

test("native shutdown succeeds only on clean owned process exit, independently of a stranded driver response",{timeout:12000},async()=>{
 const childFor=code=>spawn(process.execPath,["-e",'process.stdin.resume();process.stdin.on("end",()=>process.exit('+code+'))'],{stdio:["pipe","ignore","ignore"],windowsHide:true});
 const ok=childFor(0);
 try{
  const receipt=await closeDesktopWindow(ok,()=>{ok.stdin.end();return new Promise(()=>{});},{timeoutMs:3000});
  assert.deepEqual(receipt,{code:0,signal:null});
 }finally{if(ok.exitCode===null&&ok.signalCode===null)ok.kill();}
 const bad=childFor(7);
 try{await assert.rejects(closeDesktopWindow(bad,()=>bad.stdin.end(),{timeoutMs:3000}),/did not exit successfully/);}
 finally{if(bad.exitCode===null&&bad.signalCode===null)bad.kill();}
 const stuck=childFor(0);
 try{await assert.rejects(closeDesktopWindow(stuck,()=>{}, {timeoutMs:250}),/Native desktop exit exceeded/);assert.equal(stuck.exitCode,null);}
 finally{if(stuck.exitCode===null&&stuck.signalCode===null)stuck.kill();}
});
