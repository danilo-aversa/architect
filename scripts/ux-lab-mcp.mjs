// Separate developer-owned stdio MCP. No connection to Architect project storage.
// Reports are explicitly selected by the operator. Execution is opt-in and fixture-only.
import {createInterface} from "node:readline";
import {resolve,dirname,join,basename} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {mkdir,realpath,unlink} from "node:fs/promises";
import evidence from "../apps/desktop/ux-evidence.cjs";
import quality from "../apps/desktop/ux-quality.cjs";
const args=process.argv.slice(2);
const option=key=>args.find(a=>a.startsWith(key+"="))?.slice(key.length+1);
const reports=option("--reports");
if(!reports)throw Error("Specify --reports=<explicit audit directory>");
const root=resolve(reports),repo=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const allowRun=args.includes("--allow-run"),baseline=option("--baseline");
const scenarios=["knowledge","documents","architecture","ui-ux","registers","repository","work-items","chat-coordinator","github","chronology","ai-local","ai-remote","ai-inspector","settings","archive"];
const themes=["dark","light"],viewports=["850x580","1024x640","1320x850","1920x1080"];
const schema=(properties={},required=[])=>({type:"object",properties,required,additionalProperties:false});
const enumSchema=values=>({type:"string",enum:values});
const stateSchema=schema({id:{type:"string",maxLength:150}},["id"]);
const tools=[
 {name:"ui_list",description:"List captured fixture or desktop states and exact report provenance. No live screen access.",inputSchema:schema({offset:{type:"integer",minimum:0},limit:{type:"integer",minimum:1,maximum:30}})},
 {name:"ui_inspect",description:"Read bounded browser evidence. Quality views apply to reports that include rule results.",inputSchema:schema({
  ...stateSchema.properties,view:enumSchema(["summary","findings","rules","interactions"]),
  offset:{type:"integer",minimum:0},budgetBytes:{type:"integer",minimum:1024,maximum:32768},
  group:{type:"string",maxLength:40},rule:{type:"string",maxLength:128},
 },["id"])},
 {name:"ui_screenshot",description:"Return the actual captured PNG as MCP image content, after checking its fingerprint.",inputSchema:stateSchema},
 {name:"ui_compare",description:"Read an existing explicit-baseline pixel comparison for a captured state; does not certify design quality.",inputSchema:stateSchema}
];
if(allowRun)tools.push(
 {name:"ui_capture",description:"Launch the built renderer with synthetic fixture data, navigate to one predefined scenario and capture it. Replaces the selected report.",inputSchema:schema({scenario:enumSchema(scenarios),theme:enumSchema(themes),viewport:enumSchema(viewports)},["scenario","theme","viewport"])},
 {name:"ui_run_tests",description:"Run the predefined quick or deep fixture audit. Replaces the selected report. No arbitrary commands or private data.",inputSchema:schema({profile:enumSchema(["quick","deep"])},["profile"])}
);
const output=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,result})+"\n");
const error=(id,code,message)=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,error:{code,message}})+"\n");
const result=value=>({content:[{type:"text",text:JSON.stringify(value)}]});
const cap=(s,n)=>String(s??"").slice(0,n);
const validName=name=>typeof name==="string"&&/^[a-zA-Z0-9._-]{1,150}$/.test(name)&&name!=="."&&name!=="..";
async function report(){
 const directory=await realpath(root);
 const file=join(directory,"report.json");
 if(await realpath(file)!==file)throw Error("Invalid report reference");
 const r=JSON.parse((await evidence.boundedFile(file,24*1024*1024)).toString("utf8"));
 if(r.version!==1||!Array.isArray(r.states)||r.states.length>3000)throw Error("Unsupported audit report");
 return r;
}
const meta=r=>({source:cap(r.source,80),profile:cap(r.profile,80),commit:cap(r.commit,128),createdAt:cap(r.createdAt,50)});
const stateMeta=s=>({id:s.id,label:cap(s.label,180),theme:cap(s.theme,64),...(s.source?{source:cap(s.source,80)}:{}),...(s.quality?{quality:true}:{}),viewport:s.viewport,findings:Array.isArray(s.findings)?s.findings.length:0});
async function runAudit(extra){
 await mkdir(root,{recursive:true});
 // Never return a stale report when a fresh audit fails before capture.
 await unlink(join(root,"report.json")).catch(e=>{if(e.code!=="ENOENT")throw e;});
 // Only this repository's preconfigured fixture harness is executed. No shell or caller paths.
 const argv=[join(repo,"scripts/ux-browser.mjs"),"--out="+root,...extra,...(baseline?["--baseline="+resolve(baseline)]:[])];
 const child=spawn(process.execPath,argv,{cwd:repo,stdio:["ignore","ignore","inherit"],windowsHide:true});
 const code=await new Promise((ok,fail)=>{
   const timer=setTimeout(()=>{child.kill();fail(Error("Audit timeout"));},20*60*1000);
   child.once("error",e=>{clearTimeout(timer);fail(e);});
   child.once("exit",c=>{clearTimeout(timer);ok(c);});
 });
 const r=await report();
 return result({exitCode:code,...meta(r),summary:r.summary,note:"Review actual findings; exit code alone is not aesthetic approval."});
}
async function call(name,a){
 if(!tools.some(t=>t.name===name))throw Error("Unknown or disabled tool");
 if(name==="ui_capture"){
  if(!scenarios.includes(a.scenario)||!themes.includes(a.theme)||!viewports.includes(a.viewport))throw Error("Invalid fixture capture configuration");
  return runAudit(["--scenario="+a.scenario,"--theme="+a.theme,"--viewport="+a.viewport]);
 }
 if(name==="ui_run_tests"){
  if(!["quick","deep"].includes(a.profile))throw Error("Invalid audit profile");
  return runAudit(a.profile==="deep"?["--deep"]:[]);
 }
 const r=await report();
 if(name==="ui_list"){
  const offset=a.offset??0,limit=a.limit??20;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>30)throw Error("Invalid paging");
  return result({...meta(r),summary:r.summary,states:r.states.slice(offset,offset+limit).map(stateMeta),nextOffset:offset+limit<r.states.length?offset+limit:null});
 }
 if(!validName(a.id))throw Error("Invalid state ID");
 const s=r.states.find(v=>v.id===a.id);
 if(!s)throw Error("State not present in the selected report");
 if(name==="ui_inspect"&&a.view){
  if(!["summary","findings","rules","interactions"].includes(a.view))throw Error("Unknown evidence view");
  return result(quality.inspectQuality(s,a));
 }
 if(name==="ui_inspect")return result({...meta(r),...stateMeta(s),findings:(s.findings||[]).slice(0,30).map(f=>({severity:cap(f.severity,16),rule:cap(f.rule,64),selector:cap(f.selector,200),message:cap(f.message,300),rect:f.rect})),truncated:(s.findings||[]).length>30});
 if(name==="ui_compare")return result({...meta(r),...stateMeta(s),comparison:s.diff?{status:cap(s.diff.status,100),changedPixels:s.diff.changedPixels,ratio:s.diff.ratio}:null});
 if(name==="ui_screenshot"){
  if(s.screenshot!==s.id+".png"||basename(s.screenshot)!==s.screenshot)throw Error("Invalid screenshot reference");
  const directory=await realpath(root);
  const v=await evidence.readEvidence(join(directory,s.id+".evidence.json"));
  if(v.sha256===undefined||v.imagePath!==join(directory,s.screenshot)||v.commit!==r.commit||v.createdAt!==r.createdAt||v.source!==(s.source||r.source)||v.label!==s.label)throw Error("Invalid capture fingerprint");
  return {content:[{type:"text",text:JSON.stringify({...meta(r),...stateMeta(s),sha256:v.sha256})},{type:"image",mimeType:"image/png",data:v.bytes.toString("base64")}]};
 }
 throw Error("Unknown tool");
}
const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
for await(const line of lines){
 let q;
 try{q=JSON.parse(line);}catch{error(null,-32700,"Invalid JSON");continue;}
 if(q?.jsonrpc!=="2.0"||typeof q.method!=="string"){error(q?.id??null,-32600,"Invalid request");continue;}
 if(q.id===undefined)continue;
 try{
  if(q.method==="initialize"){
   const requested=q.params?.protocolVersion;
   output(q.id,{protocolVersion:["2024-11-05","2025-03-26","2025-06-18","2025-11-25"].includes(requested)?requested:"2025-03-26",capabilities:{tools:{}},serverInfo:{name:"architect-ui-ux-lab",version:"0.1.0"}});
  }else if(q.method==="ping")output(q.id,{});
  else if(q.method==="tools/list")output(q.id,{tools});
  else if(q.method==="tools/call"){try{output(q.id,await call(q.params?.name,q.params?.arguments??{}));}catch(e){output(q.id,{isError:true,content:[{type:"text",text:cap(e.message,500)}]});}}
  else error(q.id,-32601,"Unknown method");
 }catch(e){error(q.id,-32603,cap(e.message,500));}
}
