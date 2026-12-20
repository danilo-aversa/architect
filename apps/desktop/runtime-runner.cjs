"use strict";
// Profiles are local, explicitly approved capabilities. Host services execute trusted
// project code with the user's privileges. Only the container profile confines it.
const fs=require("node:fs/promises"),path=require("node:path"),http=require("node:http"),net=require("node:net");
const {spawn,execFile}=require("node:child_process"),{randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const win=process.platform==="win32";
function check(ok,message){if(!ok)throw Error(message);}
function number(value,min,max,defaultValue){
 if(value==null)return defaultValue;
 check(Number.isInteger(value)&&value>=min&&value<=max,"Runtime value outside "+min+".."+max);
 return value;
}
function inside(root,target){
 const rel=path.relative(root,target);
 return rel!==".."&&!rel.startsWith(".."+path.sep)&&!path.isAbsolute(rel);
}
async function local(root,name){
 check(typeof name==="string"&&name.length>0&&!path.isAbsolute(name)&&!name.includes(":")&&!name.split(/[\\/]/).includes(".."),"Expected a project-relative path");
 const target=await fs.realpath(path.join(root,name));
 check(inside(root,target),"Path escapes project");
 return target;
}
async function limitedFile(root,name,limit=262144){
 const file=await fs.open(await local(root,name),"r");
 try{
  const stat=await file.stat();
  check(stat.isFile()&&stat.size<=limit,"Runtime file too large or not a regular file");
  const buffer=Buffer.alloc(stat.size);
  await file.read(buffer,0,buffer.length,0);
  return buffer;
 }finally{await file.close();}
}
// Do not invoke git with repository-specific configuration during discovery.
async function revision(root){
 try{
  root=await fs.realpath(root);
  const read=async file=>(await limitedFile(root,".git/"+file)).toString().trim();
  const head=await read("HEAD");
  let hash=head;
  if(head.startsWith("ref: refs/")){
   const ref=head.slice(5);
   try{hash=await read(ref);}catch{
    hash=(await read("packed-refs")).split(/\r?\n/).find(s=>s.endsWith(" "+ref))?.split(" ")[0];
   }
  }
  return /^[a-f\d]{40,64}$/i.test(hash)?hash:null;
 }catch{return null;}
}
async function discover(root){
 root=await fs.realpath(root);
 const profiles=[],files=new Set();
 const dir=await fs.opendir(root);
 for await(const entry of dir){
  if(entry.isFile()||entry.isDirectory())files.add(entry.name);
  if(files.size>=2048)break;
 }
 function add(id,name,program,args,port){
  const service={id,program,args};
  const profile={id,name,services:[service]};
  if(port!=null){service.port=port;profile.url="http://127.0.0.1:"+port+"/";}
  profiles.push(profile);
 }
 if(files.has("package.json")){
  let pkg;
  try{pkg=JSON.parse((await limitedFile(root,"package.json")).toString());}catch{}
  const deps={...pkg?.dependencies,...pkg?.devDependencies};
  for(const key of ["dev","start","serve","preview","tauri"]){
   const script=pkg?.scripts?.[key];
   if(typeof script!=="string")continue;
   const desktop=/\b(electron|tauri)\b/.test(script)||!!deps.electron;
   const vite=!!deps.vite||/\bvite\b/.test(script);
   const args=["run",key];
   if(key==="tauri"&&script.trim()==="tauri")args.push("--","dev");
   const configured=script.match(/(?:--port[ =]|-p |PORT=)(\d{1,5})\b/)?.[1];
   const port=configured!=null?Number(configured):
    (desktop?undefined:vite||deps.next||deps["react-scripts"]?0:undefined);
   if(!desktop&&/^vite(?: preview)?$/.test(script.trim()))args.push("--","--host","127.0.0.1","--port","0");
   add("npm-"+key,(desktop?"Desktop":deps.next?"Next.js":vite?"Vite":"Node.js")+" / "+key,"npm",args,port);
  }
 }
 if(files.has("index.html"))add("static","Static web","static",["index.html"],0);
 const js=["server.js","index.js","app.js","server.mjs","index.mjs","server.cjs"].find(n=>files.has(n));
 if(js)add("node","Node.js","node",[js]);
 const py=["main.py","app.py","server.py","manage.py"].find(n=>files.has(n));
 if(py)add("python","Python","python",py==="manage.py"?[py,"runserver","127.0.0.1:8000"]:[py],py==="manage.py"?8000:undefined);
 if(files.has("Cargo.toml"))add("rust","Rust","cargo",["run"]);
 if(files.has("src-tauri")&&!profiles.some(v=>v.id==="npm-tauri"))add("tauri","Tauri","cargo",["tauri","dev"]);
 const project=[...files].find(n=>/\.(cs|fs|vb)proj$/i.test(n));
 if(project)add("dotnet",".NET","dotnet",["run","--project",project,"--no-launch-profile"]);
 if(files.has("main.cpp")){
  const output="${WORK}"+"/main"+(win?".exe":"");
  const msvc=win&&!await resolveTool("g++").catch(()=>false);
  const compiler=msvc?{program:"cl",args:["/nologo","/EHsc","/Fo${WORK}/main.obj","/Fe"+output,"main.cpp"]}:{program:"g++",args:["main.cpp","-o",output]};
  profiles.push({id:"cpp",name:"C++",services:[{id:"compile",...compiler,once:true},{id:"app",program:output,args:[],dependsOn:["compile"]}]});
 }
 if(files.has("CMakeLists.txt")){
  const build="${WORK}"+"/build";
  profiles.push({id:"cmake",name:"CMake / build",services:[{id:"configure",program:"cmake",args:["-S",".","-B",build],once:true},{id:"build",program:"cmake",args:["--build",build],once:true,dependsOn:["configure"]}]});
 }
 const compose=["compose.yaml","compose.yml","docker-compose.yml","docker-compose.yaml"].find(n=>files.has(n));
 if(compose)add("compose","Docker Compose","docker",["compose","-f",compose,"up"]);
 return profiles;
}
async function seedData(root,name,dest,signal){
 let bytes=0,count=0;
 async function copy(source,target,depth){
  check(depth<24,"Fixture nesting exceeds limit");
  await fs.mkdir(target,{recursive:true});
  for await(const entry of await fs.opendir(source)){
   signal.throwIfAborted();
   check(++count<=2048&&!entry.isSymbolicLink()&&!entry.name.startsWith("."),"Invalid or oversized fixture");
   const from=path.join(source,entry.name),to=path.join(target,entry.name);
   if(entry.isDirectory())await copy(from,to,depth+1);
   else{
    check(entry.isFile(),"Expected regular fixture file");
    const data=await limitedFile(root,path.relative(root,from),Math.min(16*1024*1024,64*1024*1024-bytes));
    bytes+=data.length;await fs.writeFile(to,data,{flag:"wx"});
   }
  }
 }
 await copy(await local(root,name),dest,0);
}
// Supply an ephemeral PORT hint for frameworks that require a positive integer.
// Binding the actual listener is always the child application's responsibility.
async function suggestPort(){
 const server=net.createServer();
 await new Promise((ok,fail)=>server.once("error",fail).listen(0,"127.0.0.1",ok));
 const port=server.address().port;
 await new Promise(ok=>server.close(ok));
 return port;
}
function accepting(port){
 return new Promise(resolve=>{
  const socket=net.connect({host:"127.0.0.1",port});
  const done=ok=>{socket.destroy();resolve(ok);};
  socket.once("connect",()=>done(true)).once("error",()=>done(false)).setTimeout(250,()=>done(false));
 });
}
const types={html:"text/html",js:"text/javascript",mjs:"text/javascript",css:"text/css",json:"application/json",map:"application/json",svg:"image/svg+xml",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",ico:"image/x-icon",woff:"font/woff",woff2:"font/woff2",ttf:"font/ttf",wasm:"application/wasm",mp3:"audio/mpeg",mp4:"video/mp4"};
async function website(cwd,entry,port){
 let base;
 const server=http.createServer(async(req,res)=>{
  try{
   check(req.headers.host===base&&["GET","HEAD"].includes(req.method),"Invalid request");
   const url=new URL(req.url,"http://"+base);
   const file=decodeURIComponent(url.pathname.slice(1))||entry;
   const ext=path.extname(file).toLowerCase().slice(1);
   check(Object.hasOwn(types,ext)&&!file.split(/[\\/]/).some(p=>p.startsWith(".")||p==="node_modules"),"Unavailable asset");
   const data=await limitedFile(cwd,file,16*1024*1024);
   res.writeHead(200,{"content-type":types[ext],"X-Content-Type-Options":"nosniff","Cache-Control":"no-store"});
   res.end(req.method==="HEAD"?undefined:data);
  }catch{res.writeHead(404);res.end();}
 });
 server.maxConnections=32;
 await new Promise((ok,fail)=>server.once("error",fail).listen(port,"127.0.0.1",ok));
 base="127.0.0.1:"+server.address().port;
 return server;
}

// The Windows supervisor owns the job's only handle. Its children inherit
// membership at creation. Closing the handle also reaps grandchildren. This
// fixed helper receives data over stdin, never as interpolated script text.
const jobHelper=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$req=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())) | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class RuntimeJob {
 [DllImport("kernel32", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
 [DllImport("kernel32", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int type, byte[] info, int size);
 [DllImport("kernel32", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int type, [Out] byte[] info, int size, IntPtr ret);
 [DllImport("kernel32", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
 static IntPtr job;
 static int supervisor;
 static void Check(bool success){if(!success)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());}
 public static void Begin(int cpu,long mb){
  if(IntPtr.Size!=8)throw new InvalidOperationException("64-bit host required");
  job=CreateJobObject(IntPtr.Zero,null); Check(job!=IntPtr.Zero);
  // JOBOBJECT_EXTENDED_LIMIT_INFORMATION (x64)
  byte[] limits=new byte[144];
  BitConverter.GetBytes(0x2008 | (mb>0 ? 0x200 : 0)).CopyTo(limits,16);
  BitConverter.GetBytes(96).CopyTo(limits,40);
  BitConverter.GetBytes(mb*1048576L).CopyTo(limits,120);
  Check(SetInformationJobObject(job,9,limits,limits.Length));
  if(cpu>0){
   byte[] rate=new byte[8]; BitConverter.GetBytes(5).CopyTo(rate,0);
   BitConverter.GetBytes(100*cpu).CopyTo(rate,4);
   Check(SetInformationJobObject(job,15,rate,8));
  }
  using(var self=Process.GetCurrentProcess()){supervisor=self.Id;Check(AssignProcessToJobObject(job,self.Handle));}
 }
 static System.Threading.Thread output,error;
 static System.Threading.Thread Copy(System.IO.TextReader input,System.IO.TextWriter target){
  var thread=new System.Threading.Thread(()=>{
   try{
    char[] buffer=new char[4096];
    int count;
    while((count=input.Read(buffer,0,buffer.Length))>0)target.Write(buffer,0,count);
   }catch(System.IO.IOException){}
  });
  thread.IsBackground=true;
  thread.Start();
  return thread;
 }
 public static void Drain(){output.Join(250);error.Join(250);}
 public static Process Launch(ProcessStartInfo psi){
  var p=new Process();
  psi.RedirectStandardInput=psi.RedirectStandardOutput=psi.RedirectStandardError=true;
  psi.StandardOutputEncoding=psi.StandardErrorEncoding=System.Text.Encoding.UTF8;
  p.StartInfo=psi;
  p.Start();
  p.StandardInput.Close();
  output=Copy(p.StandardOutput,Console.Out);
  error=Copy(p.StandardError,Console.Error);
  return p;
 }
 // TCP_TABLE_OWNER_PID_LISTENER. Only listeners owned by this service's
 // job are candidates. Never forward another process's endpoints to the host.
 [DllImport("iphlpapi.dll")] static extern uint GetExtendedTcpTable([Out] byte[] rows,ref int length,bool sort,int family,int type,uint reserved);
 static void Ports(int af,System.Collections.Generic.HashSet<int> owned,System.Text.StringBuilder ports){
  int size=0;
  if(GetExtendedTcpTable(null,ref size,false,af,3,0)!=122 || size<4 || size>2097152)return;
  byte[] rows=new byte[size];
  if(GetExtendedTcpTable(rows,ref size,false,af,3,0)!=0)return;
  bool v6=af==23;
  int stride=v6?56:24;
  int count=BitConverter.ToInt32(rows,0);
  for(int n=0;n<count&&ports.Length<320;n++){
   int offset=4+stride*n;
   if(offset+stride>rows.Length)return;
   if(!owned.Contains(BitConverter.ToInt32(rows,offset+stride-4)))continue;
   byte[] ip=new byte[v6?16:4];
   Array.Copy(rows,offset+(v6?0:4),ip,0,ip.Length);
   var a=new System.Net.IPAddress(ip);
   if(!a.Equals(System.Net.IPAddress.Loopback)&&!a.Equals(System.Net.IPAddress.IPv6Loopback)&&
      !a.Equals(System.Net.IPAddress.Any)&&!a.Equals(System.Net.IPAddress.IPv6Any))continue;
   int at=offset+(v6?20:8),port=rows[at]*256+rows[at+1];
   if(port>0)ports.Append(" ").Append(v6?-port:port);
  }
 }
 public static string Sample(bool dynamicPort){
  var owned=new System.Collections.Generic.HashSet<int>();
  byte[] list=new byte[8+96*8]; long mem=0,ms=0; int count=0;
  if(QueryInformationJobObject(job,3,list,list.Length,IntPtr.Zero)){
   for(int i=0;i<BitConverter.ToInt32(list,4);i++){
    int pid=BitConverter.ToInt32(list,8+8*i);
    if(pid==supervisor)continue;
    if(dynamicPort)owned.Add(pid);
    try{using(var child=Process.GetProcessById(pid)){
     mem+=child.WorkingSet64; ms+=child.TotalProcessorTime.Ticks/10000; count++;
    }}catch(ArgumentException){}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
   }
  }
  var ports=new System.Text.StringBuilder();
  if(owned.Count>0){
   Ports(2,owned,ports);
   Ports(23,owned,ports);
  }
  return mem+" "+ms+" "+count+ports.ToString();
 }
}
'@
[RuntimeJob]::Begin($req.cpu,$req.mb)
$owner=[Diagnostics.Process]::GetProcessById($req.parent)
$psi=New-Object Diagnostics.ProcessStartInfo
$psi.UseShellExecute=$false
$psi.CreateNoWindow=$true
$psi.WorkingDirectory=$req.cwd
$psi.FileName=$req.exe
$psi.Arguments=$req.args
foreach($item in $req.env.PSObject.Properties){$psi.EnvironmentVariables[$item.Name]=$item.Value}
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$p=[RuntimeJob]::Launch($psi)
$samples=0
$interval=if($req.dynamicPort){250}else{900}
do {
 if($owner.HasExited){exit 1}
 [Console]::Error.WriteLine($req.marker+" "+$p.Id+" "+[RuntimeJob]::Sample([bool]$req.dynamicPort))
 if((++$samples) -ge 20){$interval=900}
}while(!$p.WaitForExit($interval))
[RuntimeJob]::Drain()
exit $p.ExitCode
`;
function winArg(arg){
 return '"'+arg.replace(/(\\*)"/g,'$1$1\\"').replace(/(\\+)$/,'$1$1')+'"';
}
function environment(home){
 const env={};
 for(const k of ["PATH","SystemRoot","WINDIR","ComSpec","PATHEXT","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS","LANG","ProgramFiles","ProgramW6432","ProgramFiles(x86)","ProgramData","CommonProgramFiles","CommonProgramFiles(x86)","SystemDrive"])if(process.env[k])env[k]=process.env[k];
 return {...env,HOME:home,USERPROFILE:home,TEMP:home,TMP:home,TMPDIR:home,APPDATA:home,LOCALAPPDATA:home,
  XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home,XDG_DATA_HOME:home,CI:"1",BROWSER:"none",NO_COLOR:"1",DOTNET_CLI_HOME:home,DOTNET_CLI_TELEMETRY_OPTOUT:"1",DOTNET_GENERATE_ASPNET_CERTIFICATE:"false",DOTNET_NOLOGO:"1"};
}
async function resolveTool(name){
 const file=name+(win?".exe":"");
 for(const folder of (process.env.PATH||"").split(path.delimiter)){
  if(!path.isAbsolute(folder))continue;
  const candidate=path.join(folder,file);
  try{if((await fs.stat(candidate)).isFile())return candidate;}catch{}
 }
 throw Error("Tool unavailable on PATH: "+name);
}
// Obtain the x64 compiler and SDK without evaluating a developer shell or a
// project script. The installer-supplied lookup runs only for an approved build.
async function visualCpp(work,env){
 const base=process.env["ProgramFiles(x86)"];
 check(base,"Missing Windows tool paths");
 const find=path.join(base,"Microsoft Visual Studio","Installer","vswhere.exe");
 const location=await new Promise((ok,fail)=>execFile(find,["-latest","-products","*","-requires","Microsoft.VisualStudio.Component.VC.Tools.x86.x64","-property","installationPath","-utf8"],{cwd:work,env:environment(work),windowsHide:true,timeout:5000},(e,value)=>e?fail(e):ok(value.trim())));
 check(path.isAbsolute(location),"Install Visual C++ x64 tools");
 const newest=async dir=>{
  const versions=(await fs.readdir(dir)).filter(n=>/^\d+(\.\d+)+$/.test(n)).sort((a,b)=>a.localeCompare(b,"en",{numeric:true}));
  check(versions.length,"Missing Visual C++ SDK");
  return versions.at(-1);
 };
 const tools=path.join(location,"VC","Tools","MSVC");
 const vc=path.join(tools,await newest(tools));
 const kit=path.join(base,"Windows Kits","10");
 const sdk=await newest(path.join(kit,"Include"));
 env.INCLUDE=[path.join(vc,"include"),...["shared","um","ucrt","winrt"].map(p=>path.join(kit,"Include",sdk,p))].join(";");
 env.LIB=[path.join(vc,"lib","x64"),...["um","ucrt"].map(p=>path.join(kit,"Lib",sdk,p,"x64"))].join(";");
 return path.join(vc,"bin","Hostx64","x64","cl.exe");
}
const tools=new Set(["cl","node","npm","python","python3","cargo","dotnet","cmake","g++","clang++","docker"]);
function serviceEnv(source){
 check(source&&typeof source==="object"&&!Array.isArray(source)&&Object.keys(source).length<=32,"Invalid service variables");
 const env={};
 for(const [name,value] of Object.entries(source)){
  check(/^[A-Z][A-Z0-9_]{0,62}$/.test(name)&&!(/SECRET|PASSW|TOKEN|KEY|AUTH|COOKIE|CREDENTIAL|CONNECTION|DATABASE_URL/.test(name))&&!(/^(PATH|HOME|TEMP|TMP|TMPDIR|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|NODE_OPTIONS|NODE_PATH|PYTHONPATH|BASH_ENV|ENV|LD_.*|DYLD_.*|ELECTRON_.*|ARCHITECT_.*|DOCKER_.*|GIT_.*|NPM_.*|PSMODULEPATH)$/.test(name)),"Use non-sensitive application variables");
  check(typeof value==="string"&&value.length<=512&&!/[\0\r\n]/.test(value),"Invalid service variable");
  env[name]=value;
 }
 return env;
}
function validateServices(services){
 check(Array.isArray(services)&&services.length>=1&&services.length<=12,"Expected 1..12 services");
 const queue=services.map((s,i)=>({...s,id:s.id??"service-"+(i+1)})),seen=new Set(),out=[];
 while(queue.length){
  const pos=queue.findIndex(s=>s.dependsOn==null||(Array.isArray(s.dependsOn)&&s.dependsOn.every(id=>seen.has(id))));
  check(pos>=0,"Cyclic or missing service dependency");
  const [s]=queue.splice(pos,1);
  check(typeof s.id==="string"&&/^[a-zA-Z0-9_.-]{1,80}$/.test(s.id)&&!seen.has(s.id),"Missing or duplicate service ID");
  seen.add(s.id);
  check(typeof s.program==="string"&&s.program.length>0&&s.program.length<512&&!/[\r\n\0]/.test(s.program),"Invalid program");
  if(s.cwd!==undefined)check(typeof s.cwd==="string"&&s.cwd.length<=1024&&!/[\r\n:\0]/.test(s.cwd)&&!path.isAbsolute(s.cwd)&&!s.cwd.split(/[\\/]/).includes(".."),"Expected project-relative working directory");
  if(s.image!==undefined)check(typeof s.image==="string"&&/^[a-z0-9][a-zA-Z0-9._:/@-]{0,199}$/.test(s.image),"Expected local image name");
  if(s.once!==undefined)check(typeof s.once==="boolean","Expected a boolean for once");
  if(s.env!==undefined)serviceEnv(s.env);
  if(s.dependsOn!==undefined)check(Array.isArray(s.dependsOn)&&s.dependsOn.length<=12&&s.dependsOn.every(id=>typeof id==="string"),"Invalid dependencies");
  if(s.args===undefined)s.args=[];
  check(Array.isArray(s.args)&&s.args.length<=64&&s.args.every(a=>typeof a==="string"&&a.length<=2048&&!/[\r\n\0]/.test(a)),"Invalid arguments");
  s.port=number(s.port,0,65535,undefined);
  check(!s.once||s.port==null,"Build steps cannot listen on a port");
  out.push(s);
 }
 return out;
}
function expand(arg,work){return arg.replaceAll("${WORK}",work);}
async function hostCommand(s,root,work,cwd,env){
 let program=s.program,args=s.args.map(v=>expand(v,work));
 if(!tools.has(program)){
  const file=program.startsWith("${WORK}/")?await local(work,program.slice(8)):await local(root,program);
  check((await fs.stat(file)).isFile()&&(!win||/\.exe$/i.test(file)),"Expected a project executable");
  return {exe:file,args,env};
 }
 if(win&&program==="cl")return {exe:await visualCpp(work,env),args,env};
 if(program==="npm"){
  check(args[0]==="run"&&/^[a-zA-Z0-9][a-zA-Z0-9:_.-]{0,79}$/.test(args[1]||"")&&(args.length===2||args[2]==="--"),"Expected npm run <script>");
  if(win){
   const node=await resolveTool("node");
   const cli=path.join(path.dirname(node),"node_modules","npm","bin","npm-cli.js");
   await fs.access(cli);
   return {exe:node,args:[cli,...args],env};
  }
 }
 if(program==="node"||program.startsWith("python")){
  check(args[0]&&!args[0].startsWith("-"),"Expected an entry file");
  args[0]=await local(cwd,args[0]);
 }
 if(program==="cargo"){
  if(process.env.RUSTUP_HOME||process.env.USERPROFILE||process.env.HOME)
   env.RUSTUP_HOME=process.env.RUSTUP_HOME||path.join(process.env.USERPROFILE||process.env.HOME,".rustup");
  env.CARGO_TARGET_DIR=path.join(work,"target");
 }
 if(program==="docker"){
  check(args.length===4&&args[0]==="compose"&&args[1]==="-f"&&args[3]==="up","Use docker compose -f <file> up");
  const name="architect-"+randomUUID(),file=await local(cwd,args[2]);
  const base=["compose","-p",name,"-f",file];
  return {exe:await resolveTool("docker"),args:[...base,"up"],env,cleanup:[...base,"down","--timeout","3"]};
 }
 return {exe:await resolveTool(program),args,env};
}
async function containerCommand(s,root,cwd,profile,env){
 check(s.port==null&&!profile.seed&&!/[,"\r\n]/.test(root)&&typeof s.image==="string"&&/^[a-z0-9][a-zA-Z0-9._:/@-]{0,199}$/.test(s.image),"Container requires a local image, no network ports or host fixtures");
 const name="architect-"+randomUUID();
 const args=["run","--name",name,"--rm","--pull=never","--network=none","--read-only","--cap-drop=ALL","--security-opt=no-new-privileges","--pids-limit=96","--user=65534:65534",
  "--memory="+(profile.memoryMB||512)+"m","--cpus="+((profile.cpuPercent||100)/100),"--tmpfs","/tmp:rw,nosuid,nodev,size=128m",
  "--mount","type=bind,source="+root+",target=/project,readonly","--workdir","/project/"+path.relative(root,cwd).split(path.sep).join("/"),
  "--env","HOME=/tmp","--env","ARCHITECT_RUNTIME_DATA=/tmp"];
 for(const [name,value] of Object.entries(env))args.push("--env",name+"="+value);
 args.push("--entrypoint",s.program,s.image,...s.args.map(v=>expand(v,"/tmp")));
 return {exe:await resolveTool("docker"),args,env:{},cleanup:["rm","-f",name]};
}
function monitor(item,stream,kind,log,marker){
 let pending="",last=Date.now(),lines=0;
 stream.setEncoding("utf8");
 function receive(line){
  if(marker&&line.includes(marker)){
   const sample=line.split(marker).pop().trim().split(" ").map(Number);
   if(sample.length>=4&&sample.every(Number.isFinite)){
    item.listeners=sample.slice(4);
    const [pid,bytes,ms,processes]=sample;
    const sampleAt=Date.now();
    const elapsed=sampleAt-item.lastSample;
    if(elapsed>0&&ms>=item.lastCpu)item.stats.cpuPercent=Math.round((ms-item.lastCpu)*1000/elapsed/require("node:os").availableParallelism())/10;
    item.lastSample=sampleAt;item.lastCpu=ms;
    Object.assign(item.stats,{pid,memoryMB:Math.round(bytes/104857.6)/10,cpuSeconds:ms/1000,processes});
   }
   line=line.split(marker)[0];
  }
  if(Date.now()-last>1000){last=Date.now();lines=0;}
  if(!line||lines++>=80)return;
  const clean=line.slice(0,2000).replace(/\x1b\[[\d;]*m/g,"");
  if(item.dynamic){
   // A log line is only a preference among independently verified job ports.
   const pref=clean.match(/(https?):\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})\b/i);
   const debug=clean.match(/(?:Debugger|DevTools) listening on wss?:\/\/[^/]+:(\d{1,5})\b/i);
   if(debug)item.debugPorts.add(Number(debug[1]));
   if(pref)item.preferred={scheme:pref[1].toLowerCase(),port:Number(pref[3])};
  }
  const text=clean.replace(/(https?:\/\/[^\s/?#]+)[/?#]\S*/gi,"$1/[redacted]")
   .replace(/((?:bearer|password|token|key|secret|cookie|authorization|credential|ticket|session)["'\s:=]+).+/ig,"$1[redacted]")
   .replace(/(https?:\/\/)[^\s\/@]+@/gi,"$1[redacted]@");
  log(kind,item.stats.id+" | "+text);
 }
 stream.on("data",chunk=>{
  const parts=(pending+chunk).split(/\r?\n/);
  pending=parts.pop().slice(0,4096);
  for(const line of parts)receive(line);
 });
 stream.on("end",()=>receive(pending));
}
function launch(item,command,cwd,home,profile,log,onExit){
 const {exe,args,env}=command;
 const base=environment(home);
 let child,marker;
 if(win){
  marker=randomUUID();
  const script=Buffer.from(jobHelper,"utf16le").toString("base64");
  child=spawn(path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe"),["-NoLogo","-NoProfile","-NonInteractive","-OutputFormat","Text","-EncodedCommand",script],
   {cwd:home,windowsHide:true,env:base,stdio:"pipe"});
  const data={marker,exe,cwd,dynamicPort:item.dynamic,args:args.map(winArg).join(" "),env,parent:process.pid,
   cpu:profile.isolation==="container"?0:profile.cpuPercent||0,mb:profile.isolation==="container"?0:profile.memoryMB||0};
  child.stdin.on("error",()=>{});
  child.stdin.end(Buffer.from(JSON.stringify(data)).toString("base64")+"\n");
 }else{
  child=spawn(exe,args,{cwd,detached:true,env:{...base,...env},stdio:["ignore","pipe","pipe"]});
  item.stats.pid=child.pid;
 }
 item.child=child;
 item.done=new Promise(resolve=>{
  child.once("error",e=>{item.error=e;resolve();});
  child.once("close",(code,signal)=>{
   const stopped=item.stats.status==="stopped";
   if(!stopped){
    Object.assign(item.stats,{exitCode:code,signal,endedAt:new Date().toISOString(),status:code===0?"exited":"failed"});
    Promise.resolve().then(()=>onExit({...item.stats})).catch(()=>log("error","Failed to notify after exit"));
    log(code===0?"process":"error",item.stats.id+" exited ("+code+")");
   }
   resolve();
  });
 });
 monitor(item,child.stdout,"stdout",log);
 monitor(item,child.stderr,"stderr",log,marker);
 if(command.cleanup)item.cleanup=()=>new Promise(resolve=>execFile(exe,command.cleanup,{cwd,env:base,windowsHide:true,timeout:15000,maxBuffer:64000},err=>{
  if(err)log("error",item.stats.id+" container cleanup was not confirmed");
  resolve();
 }));
}
async function terminate(item){
 const {child,server}=item;
 if(["running","starting"].includes(item.stats.status))item.stats.status="stopped";
 if(server){
  const closing=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await closing;
 }
 if(child?.pid){
  if(win){if(child.exitCode===null&&child.signalCode===null)child.kill();}
  else try{process.kill(-child.pid,"SIGKILL");}catch{}
  await Promise.race([item.done,delay(5000,undefined,{ref:false})]);
  await item.cleanup?.();
 }
}
// Linux runners use the same ownership rule as Windows jobs. A negative port
// denotes IPv6. Ignore any ports that only appear in the application's output.
async function linuxListeners(pid){
 const sockets=new Set(),pending=[pid],ports=[];
 for(let i=0;i<Math.min(pending.length,96);i++){
  const dir="/proc/"+pending[i];
  try{
   const children=await fs.readFile(dir+"/task/"+pending[i]+"/children","utf8");
   pending.push(...children.trim().split(/\s+/).filter(Boolean));
   const files=await fs.readdir(dir+"/fd");
   await Promise.all(files.slice(0,512).map(async fd=>{
    const ref=await fs.readlink(dir+"/fd/"+fd).catch(()=>"");
    const inode=ref.match(/^socket:\[(\d+)\]$/);
    if(inode)sockets.add(inode[1]);
   }));
  }catch{/* Child exited. */}
 }
 if(sockets.size)for(const family of ["tcp","tcp6"]){
  const table=await fs.readFile("/proc/net/"+family,"utf8").catch(()=>"");
  for(const row of table.split("\n")){
   const fields=row.trim().split(/\s+/);
   if(fields[3]!=="0A"||!sockets.has(fields[9]))continue;
   const [host,port]=fields[1].split(":");
   if(/^0+$/.test(host)||host==="0100007F"||host==="00000000000000000000000001000000")
    ports.push(parseInt(port,16)*(family==="tcp"?1:-1));
  }
 }
 return ports;
}
function webReady(origin){
 return new Promise(resolve=>{
  const client=origin.startsWith("https:")?require("node:https"):http;
  const req=client.request(origin,{method:"HEAD",agent:false},res=>{
   res.destroy();
   resolve(true);
  });
  const timer=setTimeout(()=>req.destroy(),800);
  req.on("close",()=>clearTimeout(timer)).on("error",()=>resolve(false)).end();
 });
}
async function detect(item){
 if(!item.dynamic||!item.stats.pid||item.probing||!["running","starting"].includes(item.stats.status))return;
 item.probing=true;
 try{
  if(process.platform==="linux")item.listeners=await linuxListeners(item.stats.pid);
  if(item.detected&&item.listeners.includes(item.detected))return;
  delete item.stats.origin;
  delete item.stats.port;
  item.detected=undefined;
  const ports=[...new Set(item.listeners)].filter(n=>!item.debugPorts.has(Math.abs(n)));
  const selected=[item.preferred?.port,item.suggested].find(n=>ports.some(p=>Math.abs(p)===n));
  // Do not guess between multiple servers (e.g. admin and public interfaces).
  if(!selected&&new Set(ports.map(Math.abs)).size!==1)return;
  for(const listener of ports){
   const port=Math.abs(listener);
   if(selected&&selected!==port)continue;
   const scheme=item.preferred?.port===port?item.preferred.scheme:"http";
   const origin=scheme+"://"+(listener<0?"[::1]":"127.0.0.1")+":"+port;
   if(await webReady(origin)&&item.listeners.includes(listener)){
    item.detected=listener;
    Object.assign(item.stats,{port,origin,dynamic:true});
    break;
   }
  }
 }finally{item.probing=false;}
}
class Runner{
 constructor({root,work,log=()=>{},onTimeout=()=>{},onExit=()=>{}}){
  check(path.isAbsolute(root)&&path.isAbsolute(work),"Explicit project and work paths required");
  this.onTimeout=onTimeout;this.root=root;this.work=work;this.onExit=onExit;
  this.log=(kind,message)=>{try{log(kind,message);}catch{/* Storage loss must not prevent service shutdown. */}};
  this.items=[];this.controller=new AbortController();
 }
 async start(profile){
  check(!this.starting&&!this.stopping,"Runner already started or stopped");
  this.starting=this.run(profile);
  try{await this.starting;}catch(error){await this.stop();throw error;}
 }
 async run(profile){
  const signal=this.controller.signal;
  const services=validateServices(profile.services);
  check(["host","container"].includes(profile.isolation??"host"),"Unknown runtime isolation");
  const isolated=profile.isolation==="container";
  number(profile.cpuPercent,1,100,0);number(profile.memoryMB,128,65536,0);
  check(win||isolated||(!profile.cpuPercent&&!profile.memoryMB),"Host quotas require Windows");
  const ttl=number(profile.timeoutSeconds,1,86400,3600);
  const timeout=number(profile.readyTimeoutSeconds,1,1800,90)*1000;
  this.timer=setTimeout(()=>{this.log("process","Runtime timeout");void this.stop();Promise.resolve().then(()=>this.onTimeout()).catch(()=>this.log("error","Failed to notify after timeout"));},ttl*1000);
  this.timer.unref();
  const root=await fs.realpath(this.root);
  await fs.mkdir(this.work,{recursive:true});
  const work=await fs.realpath(this.work);
  check(!inside(root,work)&&!inside(work,root),"Run data must be separate from the repository");
  const data=path.join(work,"data");
  await fs.mkdir(data);
  if(profile.seed)await seedData(root,profile.seed,data,signal);
  for(const s of services){
   signal.throwIfAborted();
   const cwd=await local(root,s.cwd||".");
   if(s.port)check(!await accepting(s.port),"Port already in use: "+s.port);
   const dynamic=!isolated&&!s.once&&s.program!=="docker"&&(s.port===0||s.port==null);
   const item={dynamic,listeners:[],debugPorts:new Set(),stats:{id:s.id,program:s.program,status:"starting",port:s.port,startedAt:new Date().toISOString()}};
   this.items.push(item);
   this.log("process","Starting "+s.id);
   if(!isolated&&s.program==="static"){
    check(s.port!=null,"Static service requires a port");
    if(!s.args.length)s.args=["index.html"];
    await local(cwd,s.args[0]);
    signal.throwIfAborted();
    item.server=await website(cwd,s.args[0],s.port);
    if(dynamic){
     const port=item.server.address().port;
     Object.assign(item.stats,{port,origin:"http://127.0.0.1:"+port,dynamic:true});
    }
   }else{
    const home=await fs.mkdtemp(path.join(work,"home-"));
    const env=serviceEnv(s.env||{});
    item.suggested=dynamic&&s.port===0?await suggestPort():s.port;
    const command=isolated?await containerCommand(s,root,cwd,profile,env):await hostCommand(s,root,work,cwd,{...env,ARCHITECT_RUNTIME_DATA:data,...(item.suggested?{PORT:String(item.suggested)}:{})});
    signal.throwIfAborted();
    launch(item,command,cwd,home,profile,this.log,this.onExit);
    const deadline=Date.now()+timeout;
    let implicitDeadline;
    for(;;){
     signal.throwIfAborted();
     if(item.error)throw item.error;
     if(dynamic&&s.port==null&&item.stats.pid&&["failed","exited"].includes(item.stats.status))break;
     check(item.stats.status!=="failed",s.id+" failed to start. Check console.");
     if(s.once&&item.stats.status==="exited")break;
     if(!s.once&&s.port&&item.stats.pid&&await accepting(s.port)){
      check(item.stats.status==="starting","Service exited during startup");
      break;
     }
     if(!s.once&&!s.port&&item.stats.pid){
      if(!dynamic)break;
      implicitDeadline??=Math.min(Date.now()+1800,deadline);
      await detect(item);
      if(item.stats.origin||s.port==null&&Date.now()>=implicitDeadline)break;
     }
     check(item.stats.status!=="exited"&&Date.now()<=deadline,s.id+" exited or timed out before ready");
     await delay(100,undefined,{signal});
    }
   }
   signal.throwIfAborted();
   if(item.stats.status==="starting")item.stats.status="running";
  }
 }
 async stats(){
  await Promise.all(this.items.filter(v=>v.stats.status==="running").map(detect));
  return this.items.map(v=>({...v.stats}));
 }
 async endpoints(){
  return (await this.stats()).filter(v=>v.status==="running"&&v.dynamic&&v.origin).map(({id,port,origin})=>({id,port,origin}));
 }
 stop(){
  if(!this.stopping){
   this.controller.abort();clearTimeout(this.timer);
   this.stopping=(async()=>{
    await this.starting?.catch(()=>{});
    await Promise.allSettled([...this.items].reverse().map(terminate));
   })();
  }
  return this.stopping;
 }
}
module.exports={Runner,discover,revision,validateServices};
