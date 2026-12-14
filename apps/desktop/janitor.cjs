// Architect-only housekeeping. Never delete repository, database, backups,
// exports, plugins or user configuration. Unknown files and links are retained.
const fs=require("node:fs"),fsp=fs.promises,path=require("node:path"),{randomUUID}=require("node:crypto");
const DAY=86400000,MB=1024*1024;
const DEFAULTS=Object.freeze({cacheMB:512,logDays:14,crashDays:7});
const POLICY_WARNING="Invalid saved maintenance policy; defaults used.";
const SESSION=/^architect-session-([0-9]+)-([0-9a-f-]{36})$/;
const MCP_TMP=/^(?:mcp-(?:local|remote|chat-[0-9a-f-]{36})\.json\.[0-9a-f]{16}|(?:managed-tunnel\.enc|architect-managed-tunnel\.yaml)\.[0-9a-f-]{36}\.tmp)$/;
const LOG=/^(?:architect|main|renderer|electron|chrome_debug|debug|tunnel-client|tunnel)(?:[-_.][a-z0-9_-]+)*\.log(?:\.\d+|\.gz)?$/i;
const DUMP=/^[0-9a-f-]{16,64}\.dmp$/i;
function sane(v){if(!v||typeof v!=="object")throw Error("Invalid maintenance policy");const out={};for(const [k,min,max] of [["cacheMB",64,8192],["logDays",1,365],["crashDays",1,365]]){const n=v[k];if(!Number.isInteger(n)||n<min||n>max)throw Error("Invalid maintenance limit: "+k);out[k]=n;}return out;}
function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e.code!=="ESRCH";}}
function same(a,b){return process.platform==="win32"?a.toLowerCase()===b.toLowerCase():a===b;}
// Canonicalize the configured root once, including Windows 8.3 aliases.
// Descendant checks compare the same native representation and reject links.
function canonicalRoot(p){const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink())throw Error("Unsafe maintenance root");return fs.realpathSync.native(p);}
function realDir(p){const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink()||!same(fs.realpathSync.native(p),path.resolve(p)))throw Error("Unsafe maintenance directory");return p;}
function safeChild(dir,name){if(name!==path.basename(name)||name==="."||name==="..")throw Error("Invalid maintenance entry");realDir(dir);return path.join(dir,name);}
async function scan(dir,limit=8000,stopped=()=>false){
 let bytes=0,files=0,skipped=0,remaining=limit,stack=[dir];
 while(stack.length&&remaining>0&&!stopped()){
  const at=stack.pop();let entries;
  try{realDir(at);entries=await fsp.readdir(at,{withFileTypes:true});}catch{skipped++;continue;}
  for(const entry of entries){if(stopped()||remaining--<=0){skipped++;break;}try{const p=path.join(at,entry.name),s=await fsp.lstat(p);if(s.isSymbolicLink()||!same(fs.realpathSync.native(p),p)){skipped++;continue;}if(s.isDirectory())stack.push(p);else if(s.isFile()){bytes+=s.size;files++;}else skipped++;}catch{skipped++;}}
 }
 return {bytes,files,partial:skipped>0||stack.length>0,skipped};
}
function sessionMarker(dir){try{const file=safeChild(dir,".architect-session.json"),s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.size>1024)return null;return JSON.parse(fs.readFileSync(file,"utf8"));}catch{return null;}}
function createSession(root){
 root=canonicalRoot(root);realDir(root);const name="architect-session-"+process.pid+"-"+randomUUID(),dir=safeChild(root,name);
 fs.mkdirSync(dir,{mode:0o700});fs.writeFileSync(path.join(dir,".architect-session.json"),JSON.stringify({version:1,name,pid:process.pid}),{flag:"wx",mode:0o600});return dir;
}
class Janitor{
 constructor({paths,activeTemp,now=()=>Date.now(),isAlive=alive,cache=null,cleanSources=null}){
  this.paths=Object.fromEntries(Object.entries(paths).map(([k,p])=>[k,canonicalRoot(p)]));this.activeTemp=canonicalRoot(activeTemp);this.now=now;this.isAlive=isAlive;this.cache=cache;this.busy=null;this.timer=null;this.closed=false;this.last=null;this.policy={...DEFAULTS};this.cleanSources=cleanSources;this.warning="";this.policyWarning="";
  this.policyFile=path.join(this.paths.configuration,"janitor-policy.json");
  try{const s=fs.lstatSync(this.policyFile);if(!s.isFile()||s.isSymbolicLink()||s.size>4096)throw Error();this.policy=sane(JSON.parse(fs.readFileSync(this.policyFile,"utf8")));}catch(e){if(e.code!=="ENOENT")this.policyWarning=POLICY_WARNING;}
 }
 configure(value){const next=sane(value);realDir(this.paths.configuration);const temp=this.policyFile+"."+randomUUID()+".tmp";
  try{fs.writeFileSync(temp,JSON.stringify(next),{flag:"wx",mode:0o600});fs.renameSync(temp,this.policyFile);}finally{fs.rmSync(temp,{force:true});}
  this.policy=next;this.policyWarning="";return this.status();
 }
 status(){return {policy:{...this.policy},last:this.last,activeTemp:this.activeTemp,busy:!!this.busy,warning:this.warning||this.policyWarning};}
 async inventory(){const categories={};for(const key of Object.keys(this.paths)){categories[key]=await scan(this.paths[key]);}return {...this.status(),categories};}
 start(){if(this.closed)return;void this.run("startup");this.timer=setInterval(()=>void this.run("periodic"),30*60*1000);this.timer.unref?.();}
 stop(){this.closed=true;if(this.timer)clearInterval(this.timer);this.timer=null;}
 run(reason="manual"){
  if(this.closed)return Promise.resolve(this.status());
  if(this.busy)return this.busy;
  this.busy=this.clean(reason).catch(()=>{this.warning="Maintenance was interrupted; remaining files were preserved.";return {...this.status(),busy:false};}).finally(()=>{this.busy=null;});
  return this.busy;
 }
 async clean(reason){
  const r={reason,at:new Date(this.now()).toISOString(),removedBytes:0,removedFiles:0,skipped:0,cacheBefore:null,cacheAfter:null};
  const policy={...this.policy},cutoff=this.now();
  const expired=async(dir,match,age)=>{
   if(this.closed)return;
   let names;try{realDir(dir);names=await fsp.readdir(dir);}catch(e){if(e.code!=="ENOENT")r.skipped++;return;}
   for(const name of names){if(this.closed)break;if(!match.test(name))continue;
    try{const p=safeChild(dir,name),s=await fsp.lstat(p);if(this.closed)break;
     if(!s.isFile()||s.isSymbolicLink()||!same(fs.realpathSync.native(p),p)){r.skipped++;continue;}
     if(cutoff-s.mtimeMs<age)continue;
     // Recheck identity immediately before deleting; never follow links.
     realDir(dir);const current=fs.lstatSync(p);if(!current.isFile()||current.isSymbolicLink()||current.ino!==s.ino||current.mtimeMs!==s.mtimeMs){r.skipped++;continue;}
     fs.unlinkSync(p);r.removedBytes+=s.size;r.removedFiles++;
    }catch{r.skipped++;}
   }
  };
  // Only marker-bearing application sessions with a dead owning PID and a
  // grace period. No unknown legacy temp dirs or current process files.
  try{
   realDir(this.paths.temp);
   for(const name of await fsp.readdir(this.paths.temp)){
    if(this.closed)break;const match=SESSION.exec(name);if(!match)continue;
    const dir=safeChild(this.paths.temp,name);if(same(dir,this.activeTemp))continue;
    try{realDir(dir);const marker=sessionMarker(dir);const pid=Number(match[1]);if(!marker||marker.version!==1||marker.name!==name||marker.pid!==pid||!Number.isSafeInteger(pid)||pid<=0||this.isAlive(pid))continue;
     const st=await fsp.stat(dir);if(cutoff-st.mtimeMs<DAY)continue;
     const info=await scan(dir,100000,()=>this.closed);if(this.closed)break;if(info.partial){r.skipped++;continue;}
     // Preserve the ownership marker until all other entries are removed.
     // A locked file, cancellation or partial cleanup must remain recoverable.
     const remove=async(at,root=false)=>{
      if(this.closed)throw Error("stopped");realDir(at);
      for(const n of await fsp.readdir(at)){
       if(this.closed)throw Error("stopped");
       if(root&&n===".architect-session.json")continue;
       const p=safeChild(at,n),s=fs.lstatSync(p);
       if(s.isSymbolicLink()||!same(fs.realpathSync.native(p),p))throw Error("unsafe");
       if(s.isDirectory())await remove(p);
       else if(s.isFile()){fs.unlinkSync(p);r.removedBytes+=s.size;r.removedFiles++;}
       else throw Error("unsafe");
      }
      if(!root&&!this.closed)fs.rmdirSync(at);
     };
     await remove(dir,true);
     if(this.closed)throw Error("stopped");
     realDir(dir);
     const finalMarker=safeChild(dir,".architect-session.json");
     const remaining=fs.readdirSync(dir);
     if(remaining.length!==1||remaining[0]!==".architect-session.json")throw Error("session changed during maintenance");
     const markerStat=fs.lstatSync(finalMarker);
     if(!markerStat.isFile()||markerStat.isSymbolicLink()||!same(fs.realpathSync.native(finalMarker),finalMarker))throw Error("unsafe marker");
     fs.unlinkSync(finalMarker);
     try{fs.rmdirSync(dir);}catch(e){
      // A late entry or Windows sharing violation must not orphan the session.
      realDir(dir);
      fs.writeFileSync(finalMarker,JSON.stringify(marker),{flag:"wx",mode:0o600});
      throw e;
     }
     r.removedBytes+=markerStat.size;r.removedFiles++;
    }catch{r.skipped++;}
   }
  }catch{r.skipped++;}
  // Exact legacy capture-only layout. Never recursively delete an unknown dir.
  try{realDir(this.paths.temp);for(const n of await fsp.readdir(this.paths.temp)){
    if(this.closed)break;if(!/^ux-capture-[a-zA-Z0-9]{6}$/.test(n))continue;
    try{const dir=safeChild(this.paths.temp,n);realDir(dir);const st=fs.statSync(dir);if(cutoff-st.mtimeMs<DAY)continue;const names=fs.readdirSync(dir);if(names.length!==1||names[0]!=="capture.png")continue;const file=safeChild(dir,"capture.png"),s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||!same(fs.realpathSync.native(file),file))continue;fs.unlinkSync(file);fs.rmdirSync(dir);r.removedBytes+=s.size;r.removedFiles++;}catch{r.skipped++;}
   }}catch{r.skipped++;}
  await expired(this.paths.logs,LOG,policy.logDays*DAY);
  await expired(this.paths.crashes,DUMP,policy.crashDays*DAY);
  for(const name of ["completed","reports"]){try{const dir=safeChild(this.paths.crashes,name);await expired(dir,DUMP,policy.crashDays*DAY);}catch{r.skipped++;}}
  await expired(this.paths.mcp,MCP_TMP,DAY);
  await expired(this.paths.cache,/^architect-repository-(?:[0-9a-f]{64}-[0-3]\.json|[0-9a-f-]{36}\.tmp)$/,7*DAY);
  await expired(this.paths.cache,/^architect-implementation-diff-(?:[0-9a-f]{64}\.json|[0-9a-f-]{36}\.tmp)$/,7*DAY);
  await expired(this.paths.cache,/^architect-thumbnail-(?:[0-9a-f]{64}\.json|[0-9a-f-]{36}\.tmp)$/,7*DAY);
  if(!this.closed&&this.cache){
   try{
    r.cacheBefore=await this.cache.getCacheSize();
    if(r.cacheBefore<=policy.cacheMB*MB)r.cacheAfter=r.cacheBefore;
    else if(!this.closed){
     await this.cache.clearCache();
     if(!this.closed){
      r.cacheAfter=await this.cache.getCacheSize();
      r.removedBytes+=Math.max(0,r.cacheBefore-r.cacheAfter);
     }
    }
   }catch{r.skipped++;}
  }
  if(!this.closed&&this.cleanSources){try{const result=await this.cleanSources();r.prunedSourceRevisions=result?.prunedSourceRevisions||0;}catch{r.skipped++;}}
  this.last=r;this.warning="";return {...this.status(),busy:false};
 }
}
module.exports={Janitor,createSession,DEFAULTS,sane};
