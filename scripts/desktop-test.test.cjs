const assert=require("node:assert/strict");
const test=require("node:test");
const {mkdtemp,readFile,rm}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {runBoundedDesktopTest}=require("./desktop-test.cjs");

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
   const marker=join(dir,"children.json");
   const script=[
    'const {spawn}=require("node:child_process");',
    'const child=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore",windowsHide:true});',
    'require("node:fs").writeFileSync(process.argv[1],JSON.stringify([process.pid,child.pid]));',
    'setInterval(()=>{},1000);'
   ].join("\n");
   const exitCode=await runBoundedDesktopTest(["-e",script,marker],{timeoutMs:2000});
   assert.equal(exitCode,1);
   const pids=JSON.parse(await readFile(marker,"utf8"));
   for(let i=0;i<30&&pids.some(isRunning);i++)await delay(100);
   assert.deepEqual(pids.filter(isRunning),[]);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
