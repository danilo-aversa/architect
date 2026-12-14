// Local, derived gallery images. No saved evidence is attached and no
// capture is shared. Only the selected project's current saved source can
// enter this isolated, serial renderer.
const fs=require("node:fs/promises");
const {join,resolve}=require("node:path");
const {createHash,randomUUID}=require("node:crypto");
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,REV=/^[1-9]\d{0,18}$/,HASH=/^[a-f0-9]{64}$/;
const CACHE_FILE=/^architect-thumbnail-[a-f0-9]{64}\.json$/;
const MAX_FILE=1024*1024,MAX_ENTRIES=128,MAX_CACHE=64*1024*1024;
const hash=value=>createHash("sha256").update(value).digest("hex");
const samePath=(a,b)=>process.platform==="win32"?a.toLowerCase()===b.toLowerCase():a===b;
function request(p){
 if(!p||!UUID.test(p.projectId)||!UUID.test(p.id)||typeof p.revision!=="string"||!REV.test(p.revision)||!["dark","light"].includes(p.theme))throw Error("Invalid thumbnail request");
 return {projectId:p.projectId,id:p.id,revision:p.revision,theme:p.theme};
}
function scopeKey(p){return hash(JSON.stringify([p.projectId,p.id,p.theme]));}
function imageValid(v){return typeof v?.hex==="string"&&v.hex.length<=MAX_FILE-4096&&v.hex.length%2===0&&v.hex.startsWith("89504e470d0a1a0a")&&/^[a-f0-9]+$/.test(v.hex)&&hash(Buffer.from(v.hex,"hex"))===v.sha256;}
class ThumbnailCache{
 constructor(root){this.root=resolve(root);this.memory=new Map();}
 async directory(){
  const s=await fs.lstat(this.root);
  if(!s.isDirectory()||s.isSymbolicLink()||!samePath(await fs.realpath(this.root),this.root))throw Error("Thumbnail cache directory unavailable");
  return this.root;
 }
 remember(key,value){
  this.memory.delete(key);this.memory.set(key,value);
  while(this.memory.size>48)this.memory.delete(this.memory.keys().next().value);
 }
 async get(p){
  const key=scopeKey(p),memory=this.memory.get(key);
  if(memory){this.remember(key,memory);return memory;}
  try{
   const file=join(await this.directory(),"architect-thumbnail-"+key+".json");
   const s=await fs.lstat(file);
   if(!s.isFile()||s.isSymbolicLink()||s.size>MAX_FILE||!samePath(await fs.realpath(file),file))return null;
   const value=JSON.parse(await fs.readFile(file,"utf8"));
   if(value.version!==1||value.projectId!==p.projectId||value.id!==p.id||value.theme!==p.theme||!HASH.test(value.rootHash)||!REV.test(value.renderedRevision)||!imageValid(value))return null;
   this.remember(key,value);return value;
  }catch{return null;}
 }
 async put(p,value){
  const key=scopeKey(p);this.remember(key,value);
  let temp;
  try{
   const dir=await this.directory(),file=join(dir,"architect-thumbnail-"+key+".json");
   const old=await fs.lstat(file).catch(e=>{if(e.code!=="ENOENT")throw e;return null;});
   if(old&&(!old.isFile()||old.isSymbolicLink()||!samePath(await fs.realpath(file),file)))return;
   const data=JSON.stringify(value);if(Buffer.byteLength(data)>MAX_FILE)return;
   temp=join(dir,"architect-thumbnail-"+randomUUID()+".tmp");
   await fs.writeFile(temp,data,{flag:"wx",mode:0o600});await this.directory();
   await fs.rename(temp,file);await this.prune(dir);
  }catch{/* Cache failure must not hide a successful render. */}
  finally{if(temp)await fs.rm(temp,{force:true}).catch(()=>{});}
 }
 async prune(dir){
  const candidates=[];
  for(const name of await fs.readdir(dir)){
   if(!CACHE_FILE.test(name))continue;
   const file=join(dir,name);
   try{const s=await fs.lstat(file);if(s.isFile()&&!s.isSymbolicLink()&&samePath(await fs.realpath(file),file))candidates.push({file,size:s.size,at:s.mtimeMs});}catch{}
  }
  candidates.sort((a,b)=>b.at-a.at);
  let bytes=0;
  for(const [index,c] of candidates.entries()){
   bytes+=c.size;
   if(index<MAX_ENTRIES&&bytes<=MAX_CACHE)continue;
   try{await this.directory();const s=await fs.lstat(c.file);if(s.isFile()&&!s.isSymbolicLink()&&s.mtimeMs===c.at&&samePath(await fs.realpath(c.file),c.file))await fs.unlink(c.file);}catch{}
  }
 }
 async forget(projectId,id){
  for(const theme of ["dark","light"]){
   const key=scopeKey({projectId,id,theme});this.memory.delete(key);
   try{const file=join(await this.directory(),"architect-thumbnail-"+key+".json"),s=await fs.lstat(file);if(s.isFile()&&!s.isSymbolicLink()&&samePath(await fs.realpath(file),file))await fs.unlink(file);}catch{}
  }
 }
}

class PrototypeThumbnails{
 constructor({runtime,cache,isActive,rendererKey,render}){
  this.runtime=runtime;this.cache=new ThumbnailCache(cache);this.isActive=isActive;this.rendererKey=rendererKey;
  this.render=render||((p,source,check)=>this.capture(p,source,check));
  this.pending=new Map();this.tail=Promise.resolve();this.mounts=new Map();
 }
 get(input){
  const p=request(input);this.runtime.guard(p);
  if(!this.isActive(p.projectId))return Promise.reject(Error("Thumbnail project unavailable"));
  const key=JSON.stringify([p.projectId,p.id,p.revision,p.theme]);
  if(this.pending.has(key))return this.pending.get(key);
  if(this.pending.size>=8)return Promise.reject(Error("Thumbnail queue is full"));
  const job=this.tail.then(()=>this.load(p));
  this.pending.set(key,job);this.tail=job.catch(()=>{});
  void job.finally(()=>this.pending.delete(key)).catch(()=>{});
  return job;
 }
 async load(p){
  const check=()=>{this.runtime.guard(p);if(!this.isActive(p.projectId))throw Error("Thumbnail project changed");};
  const current=async()=>{
   check();const e=await this.runtime.core.call("architecture.get",{projectId:p.projectId,id:p.id});check();
   const source=e.model?.ui?.source;
   if(e.archived||String(e.revision)!==p.revision||source?.format!=="architect-source-v1"||!HASH.test(source.rootHash))throw Error("Thumbnail source changed");
   return source;
  };
  const source=await current(),prior=await this.cache.get(p);check();
  const result=(image,status,cached)=>({status,revision:p.revision,theme:p.theme,rootHash:source.rootHash,cached,
   ...(image?{mime:"image/png",hex:image.hex,renderedRevision:image.renderedRevision,imageRootHash:image.rootHash}:{})});
  if(prior?.rootHash===source.rootHash&&prior.rendererKey===this.rendererKey){
   if((await current()).rootHash!==source.rootHash)throw Error("Thumbnail source changed");
   return result(prior,"ready",true);
  }
  let image;
  try{
   const bytes=await this.render(p,source,check);check();
   image={version:1,projectId:p.projectId,id:p.id,theme:p.theme,rootHash:source.rootHash,renderedRevision:p.revision,rendererKey:this.rendererKey,hex:bytes.toString("hex"),sha256:hash(bytes)};
   if(!imageValid(image))throw Error("Invalid generated thumbnail");
  }catch{
   if((await current()).rootHash!==source.rootHash)throw Error("Thumbnail source changed");
   return result(prior,prior?"stale":"unavailable",false);
  }
  if((await current()).rootHash!==source.rootHash)throw Error("Thumbnail source changed");
  await this.cache.put(p,image);
  if((await current()).rootHash!==source.rootHash)throw Error("Thumbnail source changed");
  return result(image,"ready",false);
 }
 async capture(p,source,assertActive){
  const {BrowserWindow,session,nativeImage}=require("electron");
  const {safePrefs,inspectWorld,timed,originFor}=require("./prototype-runtime.cjs");
  const {settleAcquisition}=require("./prototype-quality.cjs");
  const {resolveScenario}=require("./lab-source-interactions.cjs");
  const partition="architect-source-thumbnails";
  if(!this.session){this.session=session.fromPartition(partition,{cache:false});this.runtime.configureSession(this.session,this.mounts);}
  const ses=this.session,abort=new AbortController();let win;
  const check=()=>{assertActive();if(abort.signal.aborted)throw Error("Thumbnail cancelled");};
  const stop=()=>{abort.abort();if(win&&!win.isDestroyed())win.destroy();};
  const work=async()=>{
   check();await ses.clearStorageData();check();
   const dep=await this.runtime.build(p,{mounts:this.mounts,partition,check,signal:abort.signal});check();
   if(dep.rootHash!==source.rootHash)throw Error("Thumbnail source changed");
   const built=this.mounts.get(originFor(p.projectId,p.id))?.revisions.get(p.revision);
   if(!built)throw Error("Thumbnail source unavailable");
   const profile=resolveScenario(built.catalogue,{});
   const fixed=built.manifest.viewport==="fixed";
   const width=fixed?built.manifest.width:1320,height=fixed?built.manifest.height:850;
   if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>4096||height>4096||width*height>8_000_000)throw Error("Thumbnail artboard exceeds preview budget");
   win=new BrowserWindow({width,height,useContentSize:true,frame:false,show:false,skipTaskbar:true,focusable:false,paintWhenInitiallyHidden:true,webPreferences:{...safePrefs,session:ses,backgroundThrottling:false,spellcheck:false,offscreen:{deviceScaleFactor:1}}});
   const wc=win.webContents;this.runtime.protect(wc,this.mounts);
   let failed=false;wc.on("console-message",details=>{if(details.level==="error")failed=true;});wc.on("render-process-gone",()=>{failed=true;});
   const url=new URL(dep.src);for(const [key,value] of Object.entries(profile.resolved))url.searchParams.set("architect."+key,value);
   if(built.manifest.provenance?.acquisition==="repository-v1"&&!url.searchParams.has("architect.theme"))url.searchParams.set("architect.theme",p.theme);
   await win.loadURL("about:blank");check();
   const channel=wc.debugger;channel.attach("1.3");
   await channel.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:p.theme}]});
   await channel.sendCommand("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
   check();await win.loadURL(url.href);check();
   const ready=await inspectWorld(wc,settleAcquisition,{freeze:true});check();
   if(failed||ready.status!=="settled")throw Error("Thumbnail did not render");
   const shot=await channel.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,clip:{x:0,y:0,width,height,scale:1}});check();
   const full=nativeImage.createFromBuffer(Buffer.from(shot.data,"base64"));
   if(full.isEmpty()||full.getSize().width!==width||full.getSize().height!==height)throw Error("Invalid thumbnail capture");
   const scale=Math.min(1,480/width,320/height);
   let image=full.resize({width:Math.max(1,Math.floor(width*scale))}),bytes=image.toPNG();
   while(bytes.length>(MAX_FILE-4096)/2&&image.getSize().width>80){image=image.resize({width:Math.floor(image.getSize().width*.8)});bytes=image.toPNG();}
   return bytes;
  };
  try{return await timed(work(),45000,"Thumbnail timed out",stop);}
  finally{stop();this.mounts.clear();await ses.clearStorageData();}
 }
 forget(projectId,id){return this.cache.forget(projectId,id);}
}
module.exports={PrototypeThumbnails,ThumbnailCache};
