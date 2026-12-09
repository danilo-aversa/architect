// Real release-core measurements, not certification thresholds.
import {spawn,execFileSync} from "node:child_process";
import {createInterface} from "node:readline";
import {mkdtemp,mkdir,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {performance} from "node:perf_hooks";
import assert from "node:assert/strict";
import {setTimeout as delay} from "node:timers/promises";

const directory=await mkdtemp(join(tmpdir(),"architect-benchmark-"));
const exe=resolve("target","release","architect-core"+(process.platform==="win32"?".exe":""));
const started=performance.now();
const child=spawn(exe,["--db",join(directory,"benchmark.sqlite")],{stdio:["pipe","pipe","pipe"],windowsHide:true,shell:false});
const pending=new Map();let sequence=0,stopped=false;
function failAll(e){stopped=true;for(const p of pending.values()){clearTimeout(p.timer);p.reject(e);}pending.clear();}
child.on("error",failAll);child.on("exit",(code,signal)=>failAll(Error("Core stopped: "+code+" "+signal)));child.stdin.on("error",failAll);child.stderr.resume();
createInterface({input:child.stdout}).on("line",line=>{
 try{
  const reply=JSON.parse(line),entry=pending.get(reply.id);if(!entry)return;
  pending.delete(reply.id);clearTimeout(entry.timer);
  if(reply.ok)entry.resolve(reply.result);else entry.reject(Error(reply.error));
 }catch(e){failAll(e);}
});
function call(method,params={}){
 if(stopped)return Promise.reject(Error("Core unavailable"));
 const id=String(++sequence);
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(Error("Timed out: "+method));},20000);
  pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+"\n",e=>{if(e){clearTimeout(timer);pending.delete(id);reject(e);}});
 });
}
const round=n=>Math.round(n*100)/100;
function stats(values){const a=[...values].sort((a,b)=>a-b);const percentile=p=>round(a[Math.max(0,Math.ceil(a.length*p)-1)]);return {samples:a.length,p50Ms:percentile(.5),p95Ms:percentile(.95),maxMs:round(a.at(-1))};}
async function scan(projectId,full=false){
 const at=performance.now();await call("repository.scan",{projectId,full});
 while(performance.now()-at<120000){
  const s=await call("repository.status",{projectId});
  if(s.status==="ready")return {wallMs:round(performance.now()-at),coreMs:s.elapsedMs,files:s.files,syntaxFacts:s.semanticFacts,incompleteSyntaxFiles:s.semanticPartialFiles,partial:s.partial,readBytes:s.readBytes,changed:s.changed,removed:s.removed,generation:s.generation};
  if(s.status!=="scanning")throw Error("Scan did not complete: "+s.status);
  await delay(50);
 }
 throw Error("Scan timed out");
}
async function queries(projectId,generation,kind,terms,method){
 const times=[];let hits=0;
 for(let i=0;i<60;i++){
  const at=performance.now();const r=await call(method,{projectId,generation,kind,query:terms[i%terms.length],limit:5});times.push(performance.now()-at);hits+=r.items.length;
 }
 assert.ok(hits>0,"Benchmark query corpus had no results");return {...stats(times),returnedHits:hits};
}
function memory(){
 try{
  if(process.platform==="win32"){
   const raw=execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command","$p=Get-Process -Id "+child.pid+"; \"$($p.WorkingSet64),$($p.PeakWorkingSet64)\""],{encoding:"utf8",timeout:10000}).trim();
   const [working,peak]=raw.split(",").map(Number);if(Number.isFinite(working)&&Number.isFinite(peak))return {workingSetMiB:round(working/1048576),peakWorkingSetMiB:round(peak/1048576)};
  }
 }catch{}
 return null;
}
try{
 const version=await call("ping");const result={version:version.version,platform:process.platform,startupMs:round(performance.now()-started)};
 const actual=await call("project.create",{name:"Architect real source benchmark",root:resolve(".")});
 const first=await scan(actual.id,true);assert.ok(first.files>0&&first.syntaxFacts>0);
 const actualFiles=await queries(actual.id,first.generation,"files",["crates/core","desktop","Cargo"],"repository.list");
 const actualSymbols=await queries(actual.id,first.generation,"symbols",["dispatch","migrate","context","repository","architecture","document"],"repository.semantic.search");
 const unchanged=await scan(actual.id);result.realRepository={initial:first,unchanged,paths:actualFiles,symbols:actualSymbols,memory:memory()};
 const corpus=join(directory,"synthetic");await mkdir(corpus);
 const count=Number(process.env.ARCHITECT_BENCHMARK_FILES??2000);
 if(!Number.isInteger(count)||count<2000||count>10000)throw Error("ARCHITECT_BENCHMARK_FILES must be between 2000 and 10000");
 const last=String(count-1).padStart(4,"0"),middle=String(Math.floor(count/2)).padStart(4,"0");
 for(let start=0;start<count;start+=64){
  await Promise.all(Array.from({length:Math.min(64,count-start)},(_,k)=>{
   const i=start+k,n=String(i).padStart(4,"0"),dep=String(Math.max(0,i-1)).padStart(4,"0");
   const body="import './module"+dep+"';\n"+Array.from({length:8},(_,j)=>"export function marker_"+n+"_"+j+"(){return "+j+";}\n").join("");
   return writeFile(join(corpus,"module"+n+".ts"),body);
  }));
 }
 const synthetic=await call("project.create",{name:"Synthetic benchmark",root:corpus});
 const initial=await scan(synthetic.id,true);assert.equal(initial.files,count);assert.ok(initial.syntaxFacts>=count*8);assert.equal(initial.partial,false);assert.equal(initial.incompleteSyntaxFiles,0);
 const symbols=await queries(synthetic.id,initial.generation,"symbols",["marker_0001","marker_"+middle,"marker_"+last,"marker_"],"repository.semantic.search");
 const files=await queries(synthetic.id,initial.generation,"files",["module000","module"+middle.slice(0,3),"module"+last.slice(0,3)],"repository.list");
 const idle=await scan(synthetic.id);assert.equal(idle.changed,0);
 await writeFile(join(corpus,"module"+last+".ts"),"export function benchmark_updated_marker() { return 2000; }\n");
 const delta=await scan(synthetic.id);
 const updated=await call("repository.semantic.search",{projectId:synthetic.id,kind:"symbols",query:"benchmark_updated_marker",generation:delta.generation,limit:5});
 assert.equal(updated.items[0]?.name,"benchmark_updated_marker");assert.equal(delta.changed,1);
 result.synthetic={filesGenerated:count,initial,unchanged:idle,oneFileChanged:delta,paths:files,symbols,memory:memory()};
 await writeFile("benchmark-results.json",JSON.stringify(result,null,2)+"\n");
 console.log("ARCHITECT_BENCHMARK "+JSON.stringify(result));
}finally{
 child.stdin.end();
 if(child.exitCode===null){await Promise.race([new Promise(resolve=>child.once("exit",resolve)),delay(2000)]);if(child.exitCode===null)child.kill();}
 await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
